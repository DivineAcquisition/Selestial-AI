/**
 * @vitest-environment edge-runtime
 *
 * Chargebacks on payments to Selestial (convex/billingDisputes.ts), and plan renewals the bank wants the
 * cardholder to approve (convex/billingLock.ts actionRequired). Stripe's signed events arrive at
 * /webhooks/stripe-billing; the dispute itself is read back from the Stripe stand-in (tests/fakeStripe.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";

const SECRET = "whsec_test_only_billing_secret";
const DAY = 86_400_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
let stripe = fakeStripe();
let seq = 0;

async function deliver(t: T, type: string, object: Record<string, unknown>) {
  seq += 1;
  const body = JSON.stringify({ id: `evt_d${seq}`, type, created: Math.floor(Date.now() / 1000), data: { object } });
  const signature = await signForTests(SECRET, body, Math.floor(Date.now() / 1000));
  const response = await t.fetch("/webhooks/stripe-billing", { method: "POST", headers: { "stripe-signature": signature, "content-type": "application/json" }, body });
  await settle(t);
  return { status: response.status, eventId: `evt_d${seq}` };
}

const disputes = (t: T) => t.run((ctx) => ctx.db.query("billingDisputes").collect());
const finding = (t: T, id: Id<"billingDisputes">) =>
  t.run(async (ctx) => {
    const { detectorFor } = await import("./lib/operations/detectors");
    return detectorFor("ai_billing").evaluate(ctx, { table: "billingDisputes", id }, Date.now());
  });

describe("disputes on payments to Selestial", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stripe = fakeStripe();
    process.env.STRIPE_BILLING_WEBHOOK_SECRET = SECRET;
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_BILLING_WEBHOOK_SECRET", "STRIPE_SECRET_KEY"]) delete process.env[name];
  });

  it("records a dispute read back from Stripe, matched to its company, raises a staff incident, and follows it to the outcome once per event", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const customerId = stripe.platformCustomer(companyId);
    const disputeId = stripe.platformDispute(customerId, null, { cents: 29_900, dueBy: NOW + 2 * DAY });

    // The event's own claims are ignored: only the id is used, and the dispute is read from Stripe.
    const first = await deliver(t, "charge.dispute.created", { id: disputeId, status: "won", amount: 1 });
    expect(first.status).toBe(200);
    const [row] = await disputes(t);
    expect(row).toMatchObject({ companyId, disputeId, status: "needs_response", amountCents: 29_900, reason: "fraudulent", evidenceDueBy: NOW + 2 * DAY });
    expect(await finding(t, row._id)).toMatchObject({ kind: "billing_dispute", state: "needs_staff", severity: "critical", companyId });

    // The same delivery again changes nothing.
    const body = JSON.stringify({ id: first.eventId, type: "charge.dispute.created", created: Math.floor(NOW / 1000), data: { object: { id: disputeId } } });
    await t.fetch("/webhooks/stripe-billing", { method: "POST", headers: { "stripe-signature": await signForTests(SECRET, body, Math.floor(Date.now() / 1000)) }, body });
    await settle(t);
    expect((await disputes(t))[0].events).toHaveLength(1);

    stripe.disputeStatus(disputeId, "under_review");
    await deliver(t, "charge.dispute.updated", { id: disputeId });
    expect(await finding(t, row._id)).toMatchObject({ state: "recovering", severity: "medium" });

    stripe.disputeStatus(disputeId, "won");
    await deliver(t, "charge.dispute.closed", { id: disputeId });
    const [closed] = await disputes(t);
    expect(closed).toMatchObject({ status: "won", closedAt: expect.any(Number) });
    expect(await finding(t, row._id)).toBeNull();
    const events = await t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((e) => e.companyId === companyId && e.type.startsWith("billing.")).map((e) => e.type));
    expect(events).toEqual(expect.arrayContaining(["billing.payment_disputed", "billing.dispute_closed"]));
  });

  it("keeps a dispute no company matches, for staff", async () => {
    const t = start();
    const disputeId = stripe.platformDispute("cus_stranger", null, { cents: 1_000 });
    await deliver(t, "charge.dispute.created", { id: disputeId });
    const [row] = await disputes(t);
    expect(row.companyId).toBeUndefined();
    expect(await finding(t, row._id)).toMatchObject({ kind: "billing_dispute", impact: expect.stringMatching(/No company was matched/) });
  });
});

describe("a renewal the bank wants approved", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stripe = fakeStripe();
    process.env.STRIPE_BILLING_WEBHOOK_SECRET = SECRET;
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_BILLING_WEBHOOK_SECRET", "STRIPE_SECRET_KEY"]) delete process.env[name];
  });

  it("tells the Owner once to approve it in Billing, and reads the invoice so it shows under Outstanding", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.action(internal.billing.syncCompany, { companyId });
    const customerId = stripe.platformCustomer(companyId);
    const invoiceId = stripe.platformInvoice(customerId, { status: "open", cents: 29_900, createdAt: NOW, payBehavior: "requires_action" });
    const invoice = { id: invoiceId, customer: customerId, subscription: "sub_plan_1", billing_reason: "subscription_cycle", attempt_count: 1, amount_due: 29_900, amount_remaining: 29_900, currency: "usd", hosted_invoice_url: "https://invoice.stripe.test/x", subscription_details: { metadata: { autumn_customer_id: `company_${companyId}` } } };
    await deliver(t, "invoice.payment_action_required", invoice);
    await deliver(t, "invoice.payment_action_required", invoice);

    const kinds = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.companyId === companyId && row.notice?.event === "plan_access").map((row) => row.notice?.facts?.kind));
    expect(kinds).toEqual(["needs_authentication"]);
    const dunning = await t.run((ctx) => ctx.db.query("billingDunning").collect());
    expect(dunning[0]).toMatchObject({ companyId, actionRequiredAt: expect.any(Number) });
    const outstanding = await t.run(async (ctx) => (await ctx.db.query("billingInvoices").collect()).filter((row) => row.companyId === companyId && row.status === "open"));
    expect(outstanding.map((row) => row.invoiceId)).toEqual([invoiceId]);
  });
});
