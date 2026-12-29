/**
 * Payment Protection in Stripe's test mode, on a real connected test account: placing, reading, collecting and releasing a hold
 * through the app's own code, then asking Stripe apart from it what really happened. Stripe's published test cards; no real
 * money. Only what this run made is touched, and it ends by checking that nothing it made is still held.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { setStripeTransportForTests } from "../../convex/lib/finance/stripe";
import { accept, ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, giveDetails, records, saveRules, see, type BookingCompany } from "../bookingHarness";
import { start, type T } from "../harness";
import { chooseOn, flatSpec, openDay, toCalendar } from "../offerHarness";
import { HOLD, ON_FILE, QUARTER } from "../protectionHarness";
import { takesCards, until, wayOut, type TestAccount } from "./provider";

const KEY = process.env.STRIPE_TEST_KEY ?? "sk_test_added_by_the_proxy";
type Intent = { id: string; status: string; amount: number; amount_received: number; amount_capturable: number; currency: string; livemode: boolean; capture_method: string; customer: string; payment_method: string | null; metadata: Record<string, string>; latest_charge?: { payment_method_details?: { card?: { capture_before?: number; brand?: string } } } | null; error?: { code?: string } };

const out = wayOut("api.stripe.com");
let account = "";
let keys = 0;
const accountsMade: string[] = [];
const holdsMade = new Set<string>();
const began = Math.floor(Date.now() / 1000) - 5;

async function stripe<R>(method: string, path: string, params: Record<string, string> = {}, on = account): Promise<R> {
  const form = new URLSearchParams(params).toString();
  const answer = await out.fetch(`https://api.stripe.com${path}${method === "GET" && form ? `?${form}` : ""}`, { method, headers: { Authorization: `Bearer ${KEY}`, ...(on ? { "Stripe-Account": on } : {}), ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, body: method === "POST" ? form : undefined });
  // A failed expectation prints what it was given: nothing that could finish a payment is in it.
  const body = (await answer.json()) as Record<string, unknown>;
  for (const row of [body, ...(Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : [])]) delete row.client_secret;
  if (body.error) body.error = { code: (body.error as { code?: string }).code, decline_code: (body.error as { decline_code?: string }).decline_code };
  return body as R;
}
const env = () => {
  for (const [name, value] of Object.entries({ ...BOOKING_ENV, ACTION_LINK_SECRET: "a".repeat(40), STRIPE_SECRET_KEY: KEY, PAYMENT_HOLDS: "test" })) vi.stubEnv(name, value);
  setStripeTransportForTests(watched);
};
/** Every hold the app makes is noted as Stripe makes it, so one a failed test never saw is released at the end too. */
const watched: typeof fetch = async (input, init) => {
  const answer = await out.fetch(input, init);
  if ((init?.method ?? "GET") === "POST" && new URL(String(input)).pathname === "/v1/payment_intents" && String(init?.body).includes("capture_method=manual")) {
    const made = (await answer.clone().json()) as { id?: string; error?: { payment_intent?: { id?: string } } };
    const id = made.id ?? made.error?.payment_intent?.id;
    if (id) holdsMade.add(id);
  }
  return answer;
};

beforeAll(async () => {
  if (!/^(sk|rk)_test_/.test(KEY)) throw new Error("STRIPE_TEST_KEY isn't a test key. Nothing was sent.");
  const balance = await stripe<{ livemode?: boolean; error?: unknown }>("GET", "/v1/balance", {}, "");
  if (balance.livemode !== false) throw new Error(`Stripe doesn't answer in test mode (${balance.error ? "the key was refused" : "this is a live key"}). Nothing was made.`);
  const accounts = await stripe<{ data: TestAccount[] }>("GET", "/v1/accounts", { limit: "50" }, "");
  account = process.env.STRIPE_TEST_ACCOUNT ?? accounts.data.find(takesCards)?.id ?? "";
  if (!account) throw new Error("No connected test account can take payments. Finish one test onboarding, or set STRIPE_TEST_ACCOUNT.");
});
beforeEach(env);
afterAll(async () => {
  // Nothing this run reserved may stay reserved, whichever test stopped half way.
  // One whose answer was lost on purpose was never seen here: found by the tag Selestial puts on it.
  const recent = account ? await stripe<{ data?: Intent[] }>("GET", "/v1/payment_intents", { limit: "100", "created[gte]": String(began) }) : { data: [] };
  for (const pi of recent.data ?? []) if (pi.metadata.selestial_hold && pi.status === "requires_capture") holdsMade.add(pi.id);
  const left: string[] = [];
  for (const id of holdsMade) {
    const pi = await stripe<Intent>("GET", `/v1/payment_intents/${id}`);
    if (pi.status === "requires_capture") {
      left.push(id);
      await stripe("POST", `/v1/payment_intents/${id}/cancel`);
    }
  }
  for (const id of accountsMade) await stripe("DELETE", `/v1/accounts/${id}`, {}, "");
  setStripeTransportForTests(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  console.log(`Holds made: ${holdsMade.size}. Still held when the run ended, and released then: ${left.length}.`);
});

const read = (intent: string) => stripe<Intent>("GET", `/v1/payment_intents/${intent}`, { "expand[]": "latest_charge" });

describe("a hold on a real test card", () => {
  let t: T;
  let c: BookingCompany;
  beforeAll(async () => {
    env();
    t = start();
    c = await bookingCompany(t, { ...ALPHA, everyDay: true, spec: flatSpec({ pricing: { method: "fixed", amountCents: 30000, laborMinutes: 120 } }) });
    await c.as.mutation(api.financeStripe.connect, { companyId: c.companyId });
    const row = await until(t, "Stripe's onboarding link", () => t.run(async (ctx) => (await ctx.db.query("stripeAccounts").collect()).find((r) => r.onboarding && r.onboarding.state !== "working")));
    if (row.accountId) accountsMade.push(row.accountId);
    await t.run((ctx) => ctx.db.patch(row._id, { accountId: account }));
    await c.as.mutation(api.financeStripe.refreshAccount, { companyId: c.companyId });
    await until(t, "an active account", () => t.run(async (ctx) => (await ctx.db.get(row._id))!.status === "active"));
    await choosePolicy(c, { ...QUARTER, hold: HOLD });
    await saveRules(c, { capabilities: { holds: true } });
  });

  /** A visit far enough ahead that its hold is planned, not placed at once. */
  async function nextWeek(name: string) {
    const token = await toCalendar(t, c, { visitor: name, email: `${name}@example.com` });
    await chooseOn(t, token, await openDay(t, token, 8));
    await accept(t, token);
    await giveDetails(t, token);
    return token;
  }
  /** Books $300 with the hold ticked and $75 paid by this card, the way the page and Stripe's form do. */
  async function booked(name: string, card = "pm_card_visa") {
    const token = await nextWeek(name);
    await t.mutation(api.bookingSessions.agreeHold, { token, allow: true, hash: (await see(t, token)).hold!.hash });
    const started = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `sandbox-key-${(keys += 1)}-0000` });
    if (!("paymentId" in started)) throw new Error(started.refused);
    const intent = await until(t, "Stripe's payment", () => t.run(async (ctx) => (await ctx.db.get(started.paymentId))!.stripe?.paymentIntentId));
    expect(await stripe<Intent>("POST", `/v1/payment_intents/${intent}/confirm`, { payment_method: card, return_url: "https://link.selestial.test/b/alpha-clean/home-cleaning" })).toMatchObject({ status: "succeeded", amount: 7500, livemode: false });
    await t.mutation(api.bookingSessions.paymentReturned, { token, paymentId: started.paymentId });
    await until(t, "the booking", async () => (await see(t, token)).status === "confirmed");
    return visitOf(token);
  }
  async function visitOf(token: string) {
    const page = await see(t, token);
    const hold = await until(t, "the planned hold", () => t.run(async (ctx) => ctx.db.get(page.confirmation.hold!.id)));
    return { token, holdId: hold._id, jobId: hold.jobId, invoiceId: hold.invoiceId! };
  }
  const holdNow = (id: Id<"paymentHolds">) => t.run(async (ctx) => (await ctx.db.get(id))!);
  /** 48 hours before arrival. The clock here is real, so the visit is brought to it instead: the same row, a few days sooner. */
  async function due(b: { holdId: Id<"paymentHolds"> }, wait: (state: string) => boolean = (state) => state === "authorized") {
    await t.run(async (ctx) => {
      const now = Date.now();
      const times = { startsAt: now + 48 * 3_600_000 - 1000, endsAt: now + 50 * 3_600_000 };
      const hold = (await ctx.db.get(b.holdId))!;
      await ctx.db.patch(hold.jobId, times);
      await ctx.db.patch(hold._id, { visitStartsAt: times.startsAt, visitEndsAt: times.endsAt, dueAt: now - 1000, nextActionAt: now - 1000 });
    });
    await t.mutation(internal.paymentHolds.lookAt, { holdId: b.holdId });
    const hold = await until(t, "the hold's answer", async () => {
      const row = await holdNow(b.holdId);
      return wait(row.state) ? row : null;
    }).catch(async (error: Error) => {
      const row = await holdNow(b.holdId);
      const operations = await t.run(async (ctx) => (await ctx.db.query("holdOperations").collect()).filter((op) => op.holdId === b.holdId).map((op) => `${op.kind} ${op.status} ${op.problem ?? ""}`));
      throw new Error(`${error.message} It is ${row.state} (${row.problem ?? row.refusal ?? "no problem"}), revision ${row.revision}, ${operations.join("; ") || "nothing asked"}. Asked last: ${out.sent.slice(-4).map((x) => `${x.method} ${x.path.replace(/(pi|cus|pm)_\w+/, "$1_…")} ${x.status}`).join(", ")}`);
    });
    if (hold.intentId) holdsMade.add(hold.intentId);
    return hold;
  }
  const finish = async (jobId: Id<"jobs">) => {
    await t.run((ctx) => ctx.db.patch(jobId, { status: "in_progress", completionReportedAt: Date.now() }));
    await c.as.mutation(api.jobs.reviewCompletion, { companyId: c.companyId, jobId, decision: "close" });
  };
  const invoice = async (id: Id<"invoices">) => (await records(t, c.companyId)).invoices.find((row) => row._id === id)!;
  const reach = (b: { holdId: Id<"paymentHolds"> }, state: string) => until(t, state, async () => (await holdNow(b.holdId)).state === state);

  it("reserves $225, shows Stripe's own deadline, and collects it once after the review", async () => {
    const b = await booked("whole");
    const hold = await due(b);
    const held = await read(hold.intentId!);
    expect(held).toMatchObject({ status: "requires_capture", amount: 22500, amount_capturable: 22500, amount_received: 0, currency: "usd", livemode: false, capture_method: "manual" });
    const before = held.latest_charge!.payment_method_details!.card!.capture_before!;
    expect(hold).toMatchObject({ captureBefore: before * 1000, authorizedCents: 22500 });
    console.log(`Stripe's capture_before for an off-session ${held.latest_charge!.payment_method_details!.card!.brand} hold: ${((before * 1000 - Date.now()) / 3_600_000).toFixed(1)} hours from now.`);
    expect(await invoice(b.invoiceId)).toMatchObject({ status: "open", totals: { paidCents: 7500, balanceCents: 22500 } });

    await finish(b.jobId);
    await reach(b, "captured");
    for (let i = 0; i < 3; i += 1) {
      await t.mutation(internal.financeAutopay.run, { invoiceId: b.invoiceId });
      await t.action(internal.paymentHolds.check, { holdId: b.holdId });
    }
    expect(await read(hold.intentId!)).toMatchObject({ status: "succeeded", amount_received: 22500, amount_capturable: 0 });
    expect(await invoice(b.invoiceId)).toMatchObject({ status: "paid", totals: { paidCents: 30000, balanceCents: 0 } });
    // Stripe's own list for this customer: the deposit and the hold, and nothing else.
    const all = await stripe<{ data: Intent[] }>("GET", "/v1/payment_intents", { customer: held.customer, limit: "20" });
    expect(all.data.map((pi) => [pi.status, pi.amount_received]).sort()).toEqual([["succeeded", 22500], ["succeeded", 7500]].sort());
    expect((await stripe<Intent>("POST", `/v1/payment_intents/${hold.intentId}/capture`)).error?.code).toBe("payment_intent_unexpected_state");
  });

  it("collects $185 after a $40 discount, and Stripe lets the other $40 go", async () => {
    const b = await booked("discount");
    const hold = await due(b);
    const preview = await c.as.query(api.finance.creditPreview, { companyId: c.companyId, invoiceId: b.invoiceId, amountCents: 4000 });
    await c.as.mutation(api.finance.addCredit, { companyId: c.companyId, invoiceId: b.invoiceId, amountCents: 4000, reason: "Agreed.", bindsTo: preview.bindsTo });
    await finish(b.jobId);
    await reach(b, "captured");
    expect(await read(hold.intentId!)).toMatchObject({ status: "succeeded", amount: 22500, amount_received: 18500, amount_capturable: 0 });
    expect(await invoice(b.invoiceId)).toMatchObject({ status: "paid", totals: { paidCents: 26000, creditedCents: 4000, balanceCents: 0 } });
  });

  it("releases the hold when the visit is cancelled, and takes nothing", async () => {
    const b = await booked("cancelled");
    const hold = await due(b);
    await c.as.mutation(api.jobs.cancel, { companyId: c.companyId, jobId: b.jobId, reason: "Snow." });
    await reach(b, "released");
    expect(await read(hold.intentId!)).toMatchObject({ status: "canceled", amount_received: 0, amount_capturable: 0 });
    expect(await invoice(b.invoiceId)).toMatchObject({ totals: { paidCents: 7500 } });
  });

  it("finds a hold and a capture again when Stripe's answer was lost, and makes neither twice", async () => {
    const b = await booked("lost");
    out.lose.push(/^POST \/v1\/payment_intents$/);
    await due(b, (state) => state === "reconciliation_required");
    const again = await until(t, "the hold found again", async () => { const row = await holdNow(b.holdId); return row.state === "authorized" ? row : null; }, 60);
    holdsMade.add(again.intentId!);
    expect(again.attempts).toBe(1);
    out.lose.push(/\/capture$/);
    await finish(b.jobId);
    await until(t, "the capture found again", async () => (await holdNow(b.holdId)).state === "captured", 60);
    const all = await stripe<{ data: Intent[] }>("GET", "/v1/payment_intents", { customer: (await read(again.intentId!)).customer, limit: "20" });
    expect(all.data.filter((pi) => pi.capture_method === "manual").map((pi) => [pi.status, pi.amount_received])).toEqual([["succeeded", 22500]]);
    expect(await invoice(b.invoiceId)).toMatchObject({ status: "paid", totals: { paidCents: 30000 } });
  });

  it("reads a real decline and a real bank challenge for what they are, and lets the customer approve another card", async () => {
    const b = await booked("declined");
    const change = async (method: string) => {
      const authorization = await t.run(async (ctx) => (await ctx.db.get((await ctx.db.get(b.holdId))!.authorizationId))!);
      const attached = await stripe<{ id: string }>("POST", `/v1/payment_methods/${method}/attach`, { customer: authorization.stripe!.customerId! });
      await t.run((ctx) => ctx.db.patch(authorization._id, { stripe: { ...authorization.stripe!, paymentMethodId: attached.id } }));
      return authorization.stripe!.customerId!;
    };
    const customer = await change("pm_card_chargeCustomerFail");
    const refused = await due(b, (state) => state === "action_required");
    console.log(`Stripe's always-declined test card reads as "${refused.refusal}": ${refused.problem}`);
    // Stripe's advice with it is "try again later", and the network's advice is followed: planned once more, not repeated now.
    expect(refused).toMatchObject({ attempts: 1, refusal: "temporary", dueAt: refused.visitStartsAt - 24 * 3_600_000 });
    // Inside the lead time the form is the hold itself: they approve it with another card, as Stripe's form would.
    const opened = (await t.mutation(api.bookingSessions.openHoldCard, { token: b.token, clientKey: `sandbox-card-${(keys += 1)}-0000` })) as { formId: Id<"cardForms"> };
    const form = await until(t, "the approval form", async () => { const row = await t.query(api.bookingSessions.cardForm, { token: b.token, formId: opened.formId }); return row?.clientSecret ? row : null; });
    expect(form.kind).toBe("approve");
    expect(await stripe<Intent>("POST", `/v1/payment_intents/${form.clientSecret!.split("_secret_")[0]}/confirm`, { payment_method: "pm_card_mastercard", return_url: "https://link.selestial.test/" })).toMatchObject({ status: "requires_capture" });
    await t.mutation(api.bookingSessions.cardReturned, { token: b.token, formId: opened.formId });
    await reach(b, "authorized");
    expect(await holdNow(b.holdId)).toMatchObject({ attempts: 2, methodLabel: expect.stringMatching(/^Mastercard ending/) });
    // What was refused is closed at Stripe: nothing can finish it later.
    const all = await stripe<{ data: Intent[] }>("GET", "/v1/payment_intents", { customer, limit: "20" });
    expect(all.data.filter((pi) => pi.capture_method === "manual").map((pi) => pi.status).sort()).toEqual(["canceled", "requires_capture"]);
    await c.as.mutation(api.paymentHolds.release, { companyId: c.companyId, holdId: b.holdId, reason: "The test is over.", askByLink: false });
    await reach(b, "released");
  });

  it("asks the customer when their bank wants them, and places the hold once they approve it", async () => {
    const b = await booked("challenge");
    const authorization = await t.run(async (ctx) => (await ctx.db.get((await ctx.db.get(b.holdId))!.authorizationId))!);
    const attached = await stripe<{ id: string }>("POST", "/v1/payment_methods/pm_card_authenticationRequired/attach", { customer: authorization.stripe!.customerId! });
    await t.run((ctx) => ctx.db.patch(authorization._id, { stripe: { ...authorization.stripe!, paymentMethodId: attached.id } }));
    const refused = await due(b, (state) => state === "action_required");
    expect(refused).toMatchObject({ refusal: "authentication", attempts: 1 });
    // Inside the lead time the form is the hold itself.
    const opened = (await t.mutation(api.bookingSessions.openHoldCard, { token: b.token, clientKey: `sandbox-card-${(keys += 1)}-0000` })) as { formId: Id<"cardForms"> };
    const form = await until(t, "the approval form", async () => { const row = await t.query(api.bookingSessions.cardForm, { token: b.token, formId: opened.formId }); return row?.clientSecret ? row : null; });
    expect(form.kind).toBe("approve");
    const intent = form.clientSecret!.split("_secret_")[0]!;
    holdsMade.add(intent);
    expect(await stripe<Intent>("POST", `/v1/payment_intents/${intent}/confirm`, { payment_method: "pm_card_visa", return_url: "https://link.selestial.test/" })).toMatchObject({ status: "requires_capture", amount: 22500 });
    await t.mutation(api.bookingSessions.cardReturned, { token: b.token, formId: opened.formId });
    await reach(b, "authorized");
    expect(await holdNow(b.holdId)).toMatchObject({ attempts: 2, intentId: intent });
    await t.mutation(api.bookingSessions.stopCard, { token: b.token });
    await reach(b, "released");
    expect(await read(intent)).toMatchObject({ status: "canceled", amount_received: 0 });
  });

  it("uses another card the customer saved on their page before the hold was due", async () => {
    const b = await booked("another-card");
    const opened = (await t.mutation(api.bookingSessions.openHoldCard, { token: b.token, clientKey: `sandbox-card-${(keys += 1)}-0000` })) as { formId: Id<"cardForms"> };
    const form = await until(t, "the card form", async () => { const row = await t.query(api.bookingSessions.cardForm, { token: b.token, formId: opened.formId }); return row?.clientSecret ? row : null; });
    expect(form.kind).toBe("save");
    expect(await stripe<{ status: string }>("POST", `/v1/setup_intents/${form.clientSecret!.split("_secret_")[0]}/confirm`, { payment_method: "pm_card_amex", return_url: "https://link.selestial.test/" })).toMatchObject({ status: "succeeded" });
    await t.mutation(api.bookingSessions.cardReturned, { token: b.token, formId: opened.formId });
    await until(t, "the saved card", async () => (await t.query(api.bookingSessions.cardForm, { token: b.token, formId: opened.formId }))?.status === "done");
    const hold = await due(b);
    expect(hold.methodLabel).toMatch(/^American Express ending/);
    await t.mutation(api.bookingSessions.stopCard, { token: b.token });
    await reach(b, "released");
  });

  it("saves a card with nothing paid, then holds and collects the whole $300", async () => {
    await choosePolicy(c, { ...ON_FILE, hold: HOLD });
    const token = await nextWeek("on-file");
    await t.mutation(api.bookingSessions.agreeHold, { token, allow: true, hash: (await see(t, token)).hold!.hash });
    const opened = (await t.mutation(api.bookingSessions.startCardForm, { token, clientKey: `sandbox-card-${(keys += 1)}-0000` })) as { formId: Id<"cardForms"> };
    const form = await until(t, "the card form", async () => { const row = await t.query(api.bookingSessions.cardForm, { token, formId: opened.formId }); return row?.clientSecret ? row : null; });
    expect(await stripe<{ status: string; livemode: boolean }>("POST", `/v1/setup_intents/${form.clientSecret!.split("_secret_")[0]}/confirm`, { payment_method: "pm_card_visa", return_url: "https://link.selestial.test/" })).toMatchObject({ status: "succeeded", livemode: false });
    await t.mutation(api.bookingSessions.cardReturned, { token, formId: opened.formId });
    await until(t, "the booking", async () => (await see(t, token)).status === "confirmed");
    const b = await visitOf(token);
    const hold = await due(b);
    expect(hold.authorizedCents).toBe(30000);
    await finish(b.jobId);
    await reach(b, "captured");
    expect(await read(hold.intentId!)).toMatchObject({ status: "succeeded", amount_received: 30000 });
    expect(await invoice(b.invoiceId)).toMatchObject({ status: "paid", totals: { paidCents: 30000 } });
  });
});
