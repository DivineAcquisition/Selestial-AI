/** Booking deposits in Stripe's test mode, on a real connected test account. Stripe's published test cards; no real money. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { setStripeTransportForTests, signForTests } from "../../convex/lib/finance/stripe";
import { accept, ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, giveDetails, records, saveRules, see, startBooking, toAccepted, type BookingCompany } from "../bookingHarness";
import { start, type T } from "../harness";
import { until, wayOut } from "./provider";

const KEY = process.env.STRIPE_TEST_KEY ?? "sk_test_added_by_the_proxy";
const QUARTER = { id: "quarter", label: "Deposit", kind: "deposit_percent" as const, percent: 25, balanceTerms: "Invoiced after the visit" };
type Intent = { id: string; status: string; amount: number; currency: string; livemode: boolean; client_secret: string; amount_received: number; metadata: Record<string, string>; last_payment_error?: { code?: string } | null; error?: { code?: string; type?: string } };

const out = wayOut("api.stripe.com");
let account = "";
let keys = 0;
const made: string[] = [];

async function stripe<R>(method: string, path: string, params: Record<string, string> = {}, on = account): Promise<R> {
  const form = new URLSearchParams(params).toString();
  const answer = await out.fetch(`https://api.stripe.com${path}${method === "GET" && form ? `?${form}` : ""}`, { method, headers: { Authorization: `Bearer ${KEY}`, ...(on ? { "Stripe-Account": on } : {}), ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, body: method === "POST" ? form : undefined });
  return (await answer.json()) as R;
}

beforeAll(async () => {
  if (!/^(sk|rk)_test_/.test(KEY)) throw new Error("STRIPE_TEST_KEY isn't a test key. Nothing was sent.");
  // What Stripe says, not what the key looks like: a proxy may be adding another one.
  const balance = await stripe<{ livemode?: boolean; error?: { message: string } }>("GET", "/v1/balance", {}, "");
  if (balance.livemode !== false) throw new Error(`Stripe doesn't answer in test mode (${balance.error ? "the key was refused" : "this is a live key"}). Nothing was made.`);
  const accounts = await stripe<{ data: { id: string; charges_enabled: boolean }[] }>("GET", "/v1/accounts", { limit: "50" }, "");
  account = process.env.STRIPE_TEST_ACCOUNT ?? accounts.data.find((row) => row.charges_enabled)?.id ?? "";
  if (!account) throw new Error("No connected test account can take payments. Finish one test onboarding, or set STRIPE_TEST_ACCOUNT.");
});
beforeEach(() => {
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, STRIPE_SECRET_KEY: KEY })) vi.stubEnv(name, value);
  setStripeTransportForTests(out.fetch);
});
afterAll(async () => {
  // The empty accounts this run made. Payments stay in the test account's own history.
  for (const id of made) await stripe("DELETE", `/v1/accounts/${id}`, {}, "");
  setStripeTransportForTests(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Connects through the app's own code (which makes an account at Stripe), then reads the one that finished onboarding. */
async function connected() {
  const t = start();
  const c = await bookingCompany(t, { ...ALPHA, everyDay: true });
  await c.as.mutation(api.financeStripe.connect, { companyId: c.companyId });
  const row = await until(t, "Stripe's onboarding link", () => t.run(async (ctx) => (await ctx.db.query("stripeAccounts").collect()).find((r) => r.onboarding && r.onboarding.state !== "working")));
  if (row.accountId) made.push(row.accountId);
  expect(row.onboarding, JSON.stringify(row.onboarding?.problem)).toMatchObject({ state: "ready", url: expect.stringContaining("https://connect.stripe.com/") });
  await t.run((ctx) => ctx.db.patch(row._id, { accountId: account }));
  await c.as.mutation(api.financeStripe.refreshAccount, { companyId: c.companyId });
  await until(t, "an active account", () => t.run(async (ctx) => (await ctx.db.get(row._id))!.status === "active"));
  await choosePolicy(c, QUARTER);
  return { t, c };
}
/** A new customer of the same company, up to the card form. */
async function customer(t: T, c: BookingCompany, name: string) {
  const token = await startBooking(t, c, "02108", `visitor-${name}`);
  await toAccepted(t, c, token, { email: `${name}@example.com` });
  await giveDetails(t, token);
  return token;
}
const attempt = async (t: T, token: string) => {
  const answer = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `sandbox-key-${(keys += 1)}-0000` });
  if (!("paymentId" in answer)) throw new Error(answer.refused);
  return answer.paymentId;
};
const row = async (t: T, id: Id<"payments">) => (await t.run((ctx) => ctx.db.get(id)))!;
const pay = async (t: T, token: string) => {
  const id = await attempt(t, token);
  const intent = await until(t, "Stripe's payment", async () => (await row(t, id)).stripe?.paymentIntentId);
  return { id, intent };
};
const at = (intent: string) => stripe<Intent>("GET", `/v1/payment_intents/${intent}`);
/** What Stripe's card form does when "Pay" is pressed, with one of Stripe's test cards. */
const card = (intent: string, method: string) => stripe<Intent>("POST", `/v1/payment_intents/${intent}/confirm`, { payment_method: method, return_url: "https://link.selestial.test/b/alpha-clean/home-cleaning" });
const returned = (t: T, token: string, id: Id<"payments">) => t.mutation(api.bookingSessions.paymentReturned, { token, paymentId: id });

describe("Stripe test mode", () => {
  let t: T;
  let c: BookingCompany;
  beforeAll(async () => {
    for (const [name, value] of Object.entries({ ...BOOKING_ENV, STRIPE_SECRET_KEY: KEY })) vi.stubEnv(name, value);
    setStripeTransportForTests(out.fetch);
    ({ t, c } = await connected());
  });

  it("takes 25% of $140 once, on the company's own account, and books one visit", async () => {
    const token = await customer(t, c, "paid");
    const { id, intent } = await pay(t, token);
    expect(await at(intent)).toMatchObject({ amount: 3500, currency: "usd", livemode: false, status: "requires_payment_method", metadata: { selestial_payment: id } });
    expect(await t.query(api.bookingSessions.paymentAttempt, { token, paymentId: id })).toMatchObject({ accountId: account, amountCents: 3500, clientSecret: expect.stringContaining(`${intent}_secret_`) });
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: id })).toEqual({ ok: true });
    expect(await card(intent, "pm_card_visa")).toMatchObject({ status: "succeeded", amount_received: 3500 });
    // Nothing is taken from the page's word: only Stripe's own record confirms it.
    expect((await see(t, token)).status).toBe("active");
    await returned(t, token, id);
    const view = await until(t, "the booking", async () => { const v = await see(t, token); return v.status === "confirmed" && v; });
    expect(view.payment.paidCents).toBe(3500);
    expect((await row(t, id)).status).toBe("succeeded");
    const session = (await records(t, c.companyId)).sessions.find((s) => s.paymentId === id)!;
    const got = await records(t, c.companyId);
    expect(got.jobs.filter((j) => j._id === session.jobId)).toHaveLength(1);
    expect(got.invoices.find((i) => i._id === session.invoiceId)!.totals).toMatchObject({ totalCents: 14000, paidCents: 3500, balanceCents: 10500 });
    // Paying again is refused by Stripe and by Selestial.
    expect((await card(intent, "pm_card_visa")).error?.code).toBe("payment_intent_unexpected_state");
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: id }).catch(() => ({ ok: false }))).toMatchObject({ ok: false });
  });

  it("says a declined card was declined, books nothing, and takes another card on the same payment", async () => {
    const token = await customer(t, c, "declined");
    const { id, intent } = await pay(t, token);
    expect((await card(intent, "pm_card_visa_chargeDeclined")).error).toMatchObject({ code: "card_declined", type: "card_error" });
    await returned(t, token, id);
    await until(t, "the decline", async () => (await row(t, id)).status === "failed");
    expect(await see(t, token)).toMatchObject({ status: "active", payment: { state: "failed", paidCents: 0 } });
    expect(await card(intent, "pm_card_visa")).toMatchObject({ status: "succeeded" });
    await returned(t, token, id);
    await until(t, "the booking", async () => (await see(t, token)).status === "confirmed");
  });

  it("waits while the bank asks the customer to verify, and books nothing until then", async () => {
    const token = await customer(t, c, "verify");
    const { id, intent } = await pay(t, token);
    expect(await card(intent, "pm_card_authenticationRequired")).toMatchObject({ status: "requires_action" });
    await returned(t, token, id);
    await until(t, "Stripe's answer", async () => (await row(t, id)).checkedAt);
    expect(await see(t, token)).toMatchObject({ status: "active", payment: { state: "started", paidCents: 0 } });
  });

  it("closes the old payment at Stripe when the deposit changes, so only the new amount can be paid", async () => {
    const token = await customer(t, c, "changed");
    const old = await pay(t, token);
    await saveRules(c, { paymentPolicies: [{ ...QUARTER, percent: 50 }] });
    try {
      expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: old.id })).toMatchObject({ ok: false, why: expect.stringContaining("amount due today changed") });
      await until(t, "the old payment canceled at Stripe", async () => (await at(old.intent)).status === "canceled");
      expect((await card(old.intent, "pm_card_visa")).error?.code).toBe("payment_intent_unexpected_state");
      await accept(t, token);
      const next = await pay(t, token);
      expect(await at(next.intent)).toMatchObject({ amount: 7000, status: "requires_payment_method" });
    } finally {
      await saveRules(c, { paymentPolicies: [QUARTER] });
    }
  });

  it("closes the newer payment when an older tab's card goes through first", async () => {
    const token = await customer(t, c, "tabs");
    const first = await pay(t, token);
    // The first tab's card is accepted before the second tab starts over.
    expect(await card(first.intent, "pm_card_visa")).toMatchObject({ status: "succeeded" });
    const second = await attempt(t, token);
    await until(t, "the first payment recorded", async () => (await row(t, first.id)).status === "succeeded");
    await until(t, "the second closed", async () => (await row(t, second)).status === "canceled");
    const newer = (await row(t, second)).stripe?.paymentIntentId;
    if (newer) {
      await until(t, "the second canceled at Stripe", async () => (await at(newer)).status === "canceled");
      expect((await card(newer, "pm_card_visa")).error?.code).toBe("payment_intent_unexpected_state");
    }
    await until(t, "the booking", async () => (await see(t, token)).status === "confirmed");
    expect((await records(t, c.companyId)).payments.filter((p) => [first.id, second].includes(p._id) && p.status === "succeeded")).toHaveLength(1);
  });

  it("makes one payment at Stripe when the answer to the first request is lost", async () => {
    const token = await customer(t, c, "lost");
    const began = Math.floor(Date.now() / 1000) - 5;
    out.lose.push(/^POST \/v1\/payment_intents$/);
    const id = await attempt(t, token);
    await until(t, "the unclear answer noted", async () => (await row(t, id)).status === "checking");
    await returned(t, token, id);
    const intent = await until(t, "the same payment found", async () => (await row(t, id)).stripe?.paymentIntentId, 60);
    // Record ids repeat between runs, so only payments made since this one started count.
    const recent = await stripe<{ data: Intent[] }>("GET", "/v1/payment_intents", { limit: "100", "created[gte]": String(began) });
    expect(recent.data.filter((pi) => pi.metadata.selestial_payment === id).map((pi) => pi.id)).toEqual([intent]);
    expect(out.sent.filter((s) => s.method === "POST" && s.path === "/v1/payment_intents" && s.key?.endsWith(id)).map((s) => s.status)).toEqual(["lost", 200]);
  });

  it("understands Stripe's own notice of the payment", async () => {
    const token = await customer(t, c, "notice");
    const { id, intent } = await pay(t, token);
    await card(intent, "pm_card_visa");
    // The event exactly as Stripe wrote it. Its delivery and signature are Stripe's; here it is signed with the test secret.
    const event = await until(t, "Stripe's event", async () => (await stripe<{ data: { data: { object: { id: string } } }[] }>("GET", "/v1/events", { type: "payment_intent.succeeded", limit: "10" })).data.find((e) => e.data.object.id === intent));
    const body = JSON.stringify({ ...event, account });
    const answer = await t.fetch("/webhooks/stripe", { method: "POST", headers: { "stripe-signature": await signForTests(BOOKING_ENV.STRIPE_CONNECT_WEBHOOK_SECRET!, body, Math.floor(Date.now() / 1000)) }, body });
    expect(answer.status).toBe(200);
    await until(t, "the booking", async () => (await see(t, token)).status === "confirmed");
    expect((await row(t, id)).status).toBe("succeeded");
  });
});
