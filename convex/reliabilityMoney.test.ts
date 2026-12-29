/**
 * @vitest-environment edge-runtime
 *
 * Money the company handles, where a promise, a record and what the provider did could disagree: notices out of order, an
 * old answer read last, a company with thousands of invoices, an account that can no longer be reached. Stripe is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchJob, dispatchPlace, NOW, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { payToken } from "./lib/finance/payLinks";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";

const WEBHOOK_SECRET = "whsec_test_only_secret";
const DAY = 24 * 60 * 60_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const soon = async (t: T) => {
  for (let i = 0; i < 8; i += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
};
let stripe = fakeStripe();
vi.setConfig({ testTimeout: 60_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  for (const [name, value] of Object.entries({ ACTION_LINK_SECRET: "a".repeat(40), STRIPE_SECRET_KEY: "sk_test_fake", STRIPE_PUBLISHABLE_KEY: "pk_test_fake", STRIPE_CONNECT_WEBHOOK_SECRET: WEBHOOK_SECRET, APP_ORIGIN: "https://app.selestial.test", LINK_ORIGIN: "https://link.selestial.test" })) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

async function connected(t: T, subject = "owner-a", name = "Alpha Cleaning") {
  const { as, companyId } = await company(t, subject, name);
  const place = await dispatchPlace(as, companyId);
  const before = new Set(stripe.state.accounts.keys());
  await as.mutation(api.financeStripe.connect, { companyId });
  await settle(t);
  const accountId = [...stripe.state.accounts.keys()].find((id) => !before.has(id))!;
  stripe.activate(accountId);
  await as.mutation(api.financeStripe.refreshAccount, { companyId });
  await settle(t);
  return { t, as, companyId, place, accountId };
}
type Shop = Awaited<ReturnType<typeof connected>>;

async function issued(s: Shop, priceCents = 24000): Promise<Id<"invoices">> {
  const jobId = await dispatchJob(s.as, s.companyId, s.place, { priceCents });
  await s.t.run((ctx) => ctx.db.patch(jobId, { status: "completed" }));
  const { invoiceId } = await s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId });
  await s.as.mutation(api.finance.issueInvoice, { companyId: s.companyId, invoiceId, revision: 0, dueDate: null });
  return invoiceId;
}

let keys = 0;
/** The customer opens the pay link and the card form: Stripe has the payment, nobody has paid it yet. */
async function opened(s: Shop, invoiceId: Id<"invoices">, amountCents = 24000) {
  const token = (await s.t.run(async (ctx) => payToken((await ctx.db.get(invoiceId))!)))!;
  const { paymentId } = await s.t.mutation(api.pay.start, { token, amountCents, clientKey: `client-key-${(keys += 1)}-0000` });
  await soon(s.t);
  const row = (await s.t.run((ctx) => ctx.db.get(paymentId!)))!;
  return { token, paymentId: paymentId!, intentId: row.stripe!.paymentIntentId! };
}

let events = 0;
async function notice(s: Shop, type: string, object: { id: string; object: string; payment_intent?: string }, id = `evt_${(events += 1)}`) {
  const body = JSON.stringify({ id, type, account: s.accountId, livemode: false, data: { object } });
  const signature = await signForTests(WEBHOOK_SECRET, body, Math.floor(Date.now() / 1000));
  return s.t.fetch("/webhooks/stripe", { method: "POST", headers: { "stripe-signature": signature, "content-type": "application/json" }, body });
}
const money = (s: Shop, invoiceId: Id<"invoices">) => s.t.run(async (ctx) => ({ invoice: (await ctx.db.get(invoiceId))!, payments: await ctx.db.query("payments").collect(), refunds: await ctx.db.query("refunds").collect(), events: (await ctx.db.query("events").collect()).map((e) => e.type) }));

describe("Stripe's notices out of order", () => {
  it("counts a refund made in Stripe even when its notice arrives before the payment's own", async () => {
    const s = await connected(start());
    const invoiceId = await issued(s);
    const { intentId } = await opened(s, invoiceId);
    // The customer paid and the Owner refunded $90 in Stripe while Selestial could not be reached. The notices then come newest first.
    stripe.settle(intentId, "succeeded");
    const refundId = stripe.refundInDashboard(intentId, 9000);
    await notice(s, "refund.created", { id: refundId, object: "refund", payment_intent: intentId });
    await soon(s.t);
    await notice(s, "payment_intent.succeeded", { id: intentId, object: "payment_intent" });
    await soon(s.t);
    const got = await money(s, invoiceId);
    expect(got.payments).toMatchObject([{ status: "succeeded", amountCents: 24000, refundedCents: 9000 }]);
    expect(got.refunds).toMatchObject([{ amountCents: 9000, status: "succeeded", origin: "stripe_dashboard" }]);
    expect(got.invoice).toMatchObject({ status: "open", totals: { paidCents: 24000, refundedCents: 9000, balanceCents: 9000 } });
  });

  it("keeps a finished refund finished when an older answer from Stripe is read last", async () => {
    const s = await connected(start());
    const invoiceId = await issued(s);
    const { paymentId, intentId } = await opened(s, invoiceId);
    stripe.settle(intentId, "succeeded");
    await notice(s, "payment_intent.succeeded", { id: intentId, object: "payment_intent" });
    await soon(s.t);
    stripe.state.refundStatus = "pending";
    const plan = await s.as.query(api.finance.refundPreview, { companyId: s.companyId, paymentId, amountCents: 9000, alsoCredit: false });
    await s.as.mutation(api.finance.requestRefund, { companyId: s.companyId, paymentId, amountCents: 9000, reason: "Missed the oven.", alsoCredit: false, bindsTo: plan.bindsTo, clientKey: "refund-key-0001" });
    await soon(s.t);
    const [refund] = [...stripe.state.refunds.values()];
    // Two notices are handled at once. The first asks Stripe while the refund is still pending, and its answer is slow.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    setStripeTransportForTests(async (input, init) => {
      const answer = await stripe.fetch(input, init);
      if (String(input).includes("/v1/refunds/") && (asked += 1) === 1) await held;
      return answer;
    });
    const until = async (done: () => boolean | Promise<boolean>) => {
      for (let i = 0; i < 5000 && !(await done()); i += 1) await Promise.resolve();
      expect(await done()).toBe(true);
    };
    await notice(s, "refund.updated", { id: refund!.id, object: "refund", payment_intent: intentId });
    vi.advanceTimersByTime(5);
    await until(() => asked === 1);
    refund!.status = "succeeded";
    await notice(s, "refund.updated", { id: refund!.id, object: "refund", payment_intent: intentId });
    vi.advanceTimersByTime(5);
    await until(async () => (await money(s, invoiceId)).refunds[0]!.status === "succeeded");
    release();
    await soon(s.t);
    const got = await money(s, invoiceId);
    expect(got.refunds).toMatchObject([{ status: "succeeded" }]);
    expect(got.payments).toMatchObject([{ refundedCents: 9000 }]);
    expect(got.events).not.toContain("refund.failed");
  });

  it("never calls a refund refused while Stripe is still working on it, so it isn't sent a second time", async () => {
    const s = await connected(start());
    const invoiceId = await issued(s);
    const { paymentId, intentId } = await opened(s, invoiceId);
    stripe.settle(intentId, "succeeded");
    await notice(s, "payment_intent.succeeded", { id: intentId, object: "payment_intent" });
    await soon(s.t);
    stripe.state.losses.push({ path: /POST \/v1\/refunds$/, when: "after" });
    const plan = await s.as.query(api.finance.refundPreview, { companyId: s.companyId, paymentId, amountCents: 9000, alsoCredit: false });
    const { refundId } = await s.as.mutation(api.finance.requestRefund, { companyId: s.companyId, paymentId, amountCents: 9000, reason: "Missed the oven.", alsoCredit: false, bindsTo: plan.bindsTo, clientKey: "refund-key-0001" });
    await soon(s.t);
    stripe.state.working.add(`selestial-refund-${refundId}`);
    vi.setSystemTime(Date.now() + 31_000);
    vi.advanceTimersByTime(31_000);
    await soon(s.t);
    expect((await money(s, invoiceId)).refunds).toMatchObject([{ status: "checking" }]);
    stripe.state.working.clear();
    await settle(s.t);
    expect((await money(s, invoiceId)).refunds).toMatchObject([{ status: "succeeded" }]);
    expect(stripe.state.refunds.size).toBe(1);
  });
});
