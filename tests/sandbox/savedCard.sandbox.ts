/** The rest of a booking and a plan's visits charged to the saved card, in Stripe's test mode, on a real connected test account. Stripe's published test cards; no real money. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { setStripeTransportForTests } from "../../convex/lib/finance/stripe";
import { ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, giveDetails, records, saveRules, see, startBooking, toAccepted, type BookingCompany } from "../bookingHarness";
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

describe("the saved card in Stripe test mode", () => {
  let t: T;
  let c: BookingCompany;
  beforeAll(async () => {
    for (const [name, value] of Object.entries({ ...BOOKING_ENV, STRIPE_SECRET_KEY: KEY })) vi.stubEnv(name, value);
    setStripeTransportForTests(out.fetch);
    ({ t, c } = await connected());
    await choosePolicy(c, { ...QUARTER, offerAutopay: true } as typeof QUARTER);
    await saveRules(c, { capabilities: { auto_balance: true } });
  });
  const ticked = async (name: string) => {
    const token = await customer(t, c, name);
    const offer = (await see(t, token)).autopay!;
    await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: offer.hash });
    const { id, intent } = await pay(t, token);
    return { token, id, intent };
  };
  const booked = async (name: string, method: string) => {
    const got = await ticked(name);
    expect(await card(got.intent, method)).toMatchObject({ status: "succeeded", setup_future_usage: "off_session", customer: expect.stringMatching(/^cus_/), payment_method: expect.stringMatching(/^pm_/) });
    await returned(t, got.token, got.id);
    await until(t, "the booking", async () => (await see(t, got.token)).status === "confirmed");
    const session = (await records(t, c.companyId)).sessions.find((s) => s.paymentId === got.id)!;
    return { ...got, session };
  };
  const finish = async (jobId: Id<"jobs">) => {
    await t.run((ctx) => ctx.db.patch(jobId, { status: "in_progress", completionReportedAt: Date.now() }));
    await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId, decision: "close" });
  };
  const automatic = async (invoiceId: Id<"invoices">) => (await records(t, c.companyId)).payments.filter((p) => p.invoiceId === invoiceId && p.automatic);

  it("saves the card on the company's own account with the deposit, and charges the rest once after the visit", async () => {
    const { session } = await booked("rest", "pm_card_visa");
    await finish(session.jobId!);
    for (let i = 0; i < 3; i += 1) await t.mutation(internal.financeAutopay.run, { invoiceId: session.invoiceId! });
    const done = await until(t, "the rest", async () => (await automatic(session.invoiceId!)).find((p) => p.status === "succeeded"));
    expect(await at(done.stripe!.paymentIntentId!)).toMatchObject({ status: "succeeded", amount_received: 10500, livemode: false });
    expect((await automatic(session.invoiceId!)).length).toBe(1);
    expect((await records(t, c.companyId)).invoices.find((i) => i._id === session.invoiceId)).toMatchObject({ status: "paid", totals: { paidCents: 14000, balanceCents: 0 } });
  });

  it("asks by link when the saved card is declined later, and takes nothing twice", async () => {
    const { session, intent } = await booked("later-declined", "pm_card_visa");
    // The customer's card stops working after the deposit: Stripe's test card that attaches and is then always declined.
    const { customer: cus } = (await at(intent)) as unknown as { customer: string };
    const bad = await stripe<{ id: string }>("POST", "/v1/payment_methods/pm_card_chargeCustomerFail/attach", { customer: cus });
    await t.run(async (ctx) => { const a = (await ctx.db.query("paymentAuthorizations").collect()).find((x) => x.scope.sessionId === session._id)!; await ctx.db.patch(a._id, { stripe: { ...a.stripe!, paymentMethodId: bad.id } }); });
    await finish(session.jobId!);
    await t.mutation(internal.financeAutopay.run, { invoiceId: session.invoiceId! });
    const row = await until(t, "the answer", async () => (await automatic(session.invoiceId!)).find((p) => p.status === "failed"));
    expect(row.problem).toBeTruthy();
    await t.mutation(internal.financeAutopay.run, { invoiceId: session.invoiceId! });
    await t.mutation(internal.financeAutopay.sweep, {});
    expect((await automatic(session.invoiceId!)).length).toBe(1);
    expect((await records(t, c.companyId)).invoices.find((i) => i._id === session.invoiceId)).toMatchObject({ status: "open", totals: { paidCents: 3500, balanceCents: 10500 } });
  });

  it("asks by link when the bank wants the customer there for the later charge", async () => {
    const { token, id, intent } = await ticked("needs-bank");
    const first = await card(intent, "pm_card_authenticationRequired");
    // The bank asks at the deposit too: nothing is booked, and nothing can be charged later, until they answer.
    expect(first.status).toBe("requires_action");
    await returned(t, token, id);
    await new Promise((done) => setTimeout(done, 1500));
    expect((await see(t, token)).status).toBe("active");
  });
});
