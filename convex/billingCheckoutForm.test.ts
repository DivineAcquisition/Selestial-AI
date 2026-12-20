/**
 * @vitest-environment edge-runtime
 *
 * A credit pack paid in Stripe's embedded form (convex/billingCheckoutForm.ts, lib/billing/checkoutForm.ts), against
 * stand-ins for Autumn's sandbox and Stripe's test mode (tests/fakeAutumn.ts, tests/fakeStripe.ts). Synthetic
 * companies; nothing reaches a network. Autumn makes the one Checkout Session; Selestial only reads it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { formOutcome, sessionIdOf } from "./lib/billing/checkoutForm";
import { setStripeTransportForTests } from "./lib/finance/stripe";

let stripe = fakeStripe();
const SECRET = "cs_test_fakeform1_secret_abc123";
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
/** What is due in the next half minute only: a form left open for a day is still open. */
async function soon(t: T) {
  for (let step = 0; step < 30; step += 1) {
    vi.advanceTimersByTime(1_000);
    await t.finishInProgressScheduledFunctions();
  }
}
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");

/** An Owner on a paid plan with no card anywhere: Autumn has none on file, and Stripe's customer has none saved. */
async function setup(card = false) {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  const customerId = stripe.platformCustomer(owner.companyId);
  if (card) stripe.addCard(customerId, { brand: "visa", last4: "4242", expMonth: 8, expYear: 2030 });
  billing.seed(owner.companyId, { plan: "operate", grant: 1000, cardOnFile: card, stripeId: customerId });
  await sync(t, owner.companyId);
  return { t, customerId, ...owner };
}
type S = Awaited<ReturnType<typeof setup>>;
const view = async (s: S, intentId: Id<"billingIntents">) => (await s.as.query(api.billing.intent, { companyId: s.companyId, intentId }))!;

async function openPack(s: S) {
  const intentId = await s.as.mutation(api.billing.startTopUp, { companyId: s.companyId, origin: "usage" });
  await soon(s.t);
  return intentId;
}
/** "Continue to payment" with no card on file: the total and method shown, and the choice to pay in the form. */
async function payInForm(s: S, intentId: Id<"billingIntents">) {
  const shown = await view(s, intentId);
  await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: shown.preview!.dueNowCents, expectedMethod: shown.checkout.methodKey, payInForm: true });
  await soon(s.t);
}

describe("Stripe's embedded form for a credit pack", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Billing tests must use mocked providers; live network is disabled."); }));
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stripe = fakeStripe();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_only_key";
    process.env.BILLING_TOP_UP_PACKS = "on";
    process.env.BILLING_CHECKOUT_FORM = "sandbox";
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "BILLING_CHECKOUT_FORM"]) delete process.env[name];
  });

  it("asks Autumn for its Checkout Session and hands the Owner its form, then counts the credits only once Autumn shows them paid", async () => {
    const s = await setup();
    stripe.checkoutSession(SECRET, s.customerId);
    const intentId = await openPack(s);
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "ready", methodKey: "none", formAvailable: true });
    await payInForm(s, intentId);

    // One attach, made by Autumn as an Elements session: no payment link, no second session or PaymentIntent from Selestial.
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0].body).toMatchObject({ redirect_mode: "elements", plan_id: "credit_pack_50", metadata: { selestial_order: intentId } });
    const open = await view(s, intentId);
    expect(open.checkout.state).toBe("pay_form");
    expect(open.form).toEqual({ clientSecret: SECRET, publishableKey: "pk_test_only_key", submitted: false });
    expect(open.url).toBeNull();

    // The Owner pays in Stripe's form. Stripe completes the session; Autumn applies the purchase from its webhook.
    stripe.completeCheckoutSession(sessionIdOf(SECRET)!);
    billing.payCheckout(s.companyId);
    await s.as.mutation(api.billingCheckoutForm.submitted, { companyId: s.companyId, intentId });
    await soon(s.t);
    const done = await view(s, intentId);
    expect(done.checkout).toMatchObject({ state: "fulfilled", credits: { available: 2000 }, invoice: { status: "paid", cents: 5000 } });
    // The secret is gone once Stripe answered, and was never written to the event log.
    expect(done.form).toBeNull();
    const events = await s.t.run((ctx) => ctx.db.query("events").collect());
    expect(JSON.stringify(events)).not.toContain("_secret_");
    expect(events.map((row) => row.type)).toEqual(expect.arrayContaining(["billing.checkout_form_opened", "billing.checkout_form_submitted", "billing.checkout_fulfilled"]));
    // Selestial only read from Stripe: it created no session, PaymentIntent or SetupIntent of its own.
    expect(stripe.state.calls.every((call) => call.method === "GET")).toBe(true);
    expect(attaches()).toHaveLength(1);
  });

  it("never says paid because the browser said so: an open session stays 'Checking payment', and a paid one waits for Autumn's invoice", async () => {
    const s = await setup();
    stripe.checkoutSession(SECRET, s.customerId);
    const intentId = await openPack(s);
    await payInForm(s, intentId);
    // The browser reports Pay, but Stripe hasn't completed the session (a bank still deciding).
    await s.as.mutation(api.billingCheckoutForm.submitted, { companyId: s.companyId, intentId });
    await soon(s.t);
    let shown = await view(s, intentId);
    expect(shown.checkout.state).toBe("checking");
    expect(shown.checkout.paidAt).toBeNull();
    // Stripe completes it, but Autumn's paid invoice isn't there yet: still checking, never "added".
    stripe.completeCheckoutSession(sessionIdOf(SECRET)!);
    await soon(s.t);
    shown = await view(s, intentId);
    expect(shown.checkout.state).toBe("checking");
    expect(shown.checkout.fulfilledAt).toBeNull();
    billing.payCheckout(s.companyId);
    await sync(s.t, s.companyId);
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
  });

  it("ends a form Stripe expired unpaid with nothing charged, and keeps the purchase open while it can still be paid", async () => {
    const s = await setup();
    stripe.checkoutSession(SECRET, s.customerId);
    const intentId = await openPack(s);
    await payInForm(s, intentId);
    // Left open: it is an open purchase, so a second click shows it instead of buying again.
    expect((await s.as.query(api.billing.openPurchases, { companyId: s.companyId })).map((row) => row.id)).toEqual([intentId]);
    stripe.expireCheckoutSession(sessionIdOf(SECRET)!);
    await settle(s.t);
    const shown = await view(s, intentId);
    expect(shown.checkout.state).toBe("failed");
    expect(shown.problem).toContain("Nothing was charged");
    expect(shown.form).toBeNull();
    expect(billing.customerFor(`company_${s.companyId}`).purchased).toBe(0);
  });

  it("never pays through a session that isn't this purchase's", async () => {
    const s = await setup();
    stripe.checkoutSession(SECRET, "cus_someone_else");
    const intentId = await openPack(s);
    await payInForm(s, intentId);
    stripe.completeCheckoutSession(sessionIdOf(SECRET)!);
    await s.as.mutation(api.billingCheckoutForm.submitted, { companyId: s.companyId, intentId });
    await soon(s.t);
    const shown = await view(s, intentId);
    expect(shown.form).toBeNull();
    expect(shown.checkout.state).toBe("checking");
    const events = await s.t.run((ctx) => ctx.db.query("events").collect());
    expect(events.some((row) => row.type === "billing.checkout_form_mismatch")).toBe(true);
  });

  it("keeps a returning customer on the card they saved: the form is refused when a card is on file", async () => {
    const s = await setup(true);
    const intentId = await openPack(s);
    const shown = await view(s, intentId);
    expect(shown.checkout.methodKey).toBe("visa:4242");
    expect(await refusal(s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: shown.preview!.dueNowCents, expectedMethod: "visa:4242", payInForm: true }))).toContain("isn't available");
    // Paid with the saved card, as before: no form, no re-entry.
    await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: shown.preview!.dueNowCents, expectedMethod: "visa:4242" });
    await settle(s.t);
    expect(attaches()[0].body).toMatchObject({ redirect_mode: "if_required" });
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
  });

  it("is off unless switched on for the sandbox, and off while Stripe's keys are another mode", async () => {
    const s = await setup();
    delete process.env.BILLING_CHECKOUT_FORM;
    const intentId = await openPack(s);
    expect((await view(s, intentId)).checkout.formAvailable).toBe(false);
    const shown = await view(s, intentId);
    expect(await refusal(s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: shown.preview!.dueNowCents, expectedMethod: "none", payInForm: true }))).toContain("isn't available");
    process.env.BILLING_CHECKOUT_FORM = "sandbox";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_live_wrong_mode";
    expect((await view(s, intentId)).checkout.formAvailable).toBe(false);
  });

  it("reads Stripe's session strictly", () => {
    const expected = { sessionId: "cs_test_a", customerIds: ["cus_1"], livemode: false };
    expect(sessionIdOf("cs_test_a1B2_secret_xyz")).toBe("cs_test_a1B2");
    expect(sessionIdOf("pi_123_secret_xyz")).toBeNull();
    expect(formOutcome({ id: "cs_test_a", status: "complete", payment_status: "paid", customer: "cus_1", invoice: "in_9" }, expected)).toEqual({ kind: "complete", stripeInvoiceId: "in_9" });
    // Complete but unpaid (a bank debit settling) is not paid.
    expect(formOutcome({ id: "cs_test_a", status: "complete", payment_status: "unpaid", customer: "cus_1" }, expected).kind).toBe("open");
    expect(formOutcome({ id: "cs_test_a", status: "complete", payment_status: "paid", customer: "cus_2" }, expected).kind).toBe("mismatch");
    expect(formOutcome({ id: "cs_test_a", livemode: true, status: "complete", payment_status: "paid", customer: "cus_1" }, expected).kind).toBe("mismatch");
    expect(formOutcome({ id: "cs_test_a", status: "expired", customer: "cus_1" }, expected).kind).toBe("expired");
  });
});
