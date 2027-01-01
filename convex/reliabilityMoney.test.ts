/**
 * @vitest-environment edge-runtime
 *
 * Money the company handles, where a promise, a record and what the provider did could disagree: notices out of order, an
 * old answer read last, a company with thousands of invoices, an account that can no longer be reached. Stripe is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { inParts } from "../src/lib/app/in-parts";
import { company, dispatchJob, dispatchPlace, NOW, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { agentSetup, agentTestEnv, flush, PROSPECT, quoteLink } from "../tests/salesHarness";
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

const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2").split(",").map(Number);
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

describe("notices repeated and shuffled", () => {
  // Two part payments and three refunds made in Stripe, two of them for the same amount on the same payment: separate events
  // that look alike must both count, and each one however often it is delivered must count once.
  it.each(SEEDS.flatMap((seed) => [1, 10, 100].map((copies) => [seed, copies] as const)))("come to what Stripe has, to the cent (seed %i, each delivered %i times)", async (seed, copies) => {
    const next = random(seed);
    const s = await connected(start());
    await s.t.run(async (ctx) => { const row = await ctx.db.query("financeSettings").first(); if (row) await ctx.db.patch(row._id, { allowPartialPayments: true }); else await ctx.db.insert("financeSettings", { companyId: s.companyId, taxableServiceIds: [], paymentTermsDays: 7, allowPartialPayments: true, nextInvoiceNumber: 1001, invoicePrefix: "INV", revision: 0, updatedAt: NOW }); });
    const invoiceId = await issued(s, 24001);
    const first = await opened(s, invoiceId, 12001);
    stripe.settle(first.intentId, "succeeded");
    await s.t.mutation(api.pay.returned, { token: first.token, paymentId: first.paymentId });
    await soon(s.t);
    const second = await opened(s, invoiceId, 12000);
    stripe.settle(second.intentId, "succeeded");
    const refunds = [stripe.refundInDashboard(first.intentId, 3333), stripe.refundInDashboard(first.intentId, 3333), stripe.refundInDashboard(second.intentId, 1)];
    const on = [first.intentId, first.intentId, second.intentId];
    const wanted: { type: string; object: { id: string; object: string; payment_intent?: string }; id: string }[] = [
      ...[first, second].map((row, i) => ({ type: "payment_intent.succeeded", object: { id: row.intentId, object: "payment_intent" }, id: `evt_paid_${i}` })),
      ...refunds.map((id, i) => ({ type: "refund.created", object: { id, object: "refund", payment_intent: on[i] }, id: `evt_refund_${i}` })),
      ...refunds.map((id, i) => ({ type: "charge.refunded", object: { id: `ch_${on[i]}`, object: "charge", payment_intent: on[i] }, id: `evt_charge_${i}` })),
    ];
    const deliveries = wanted.flatMap((event) => Array.from({ length: copies }, () => event)).map((event) => ({ event, at: next() })).sort((a, b) => a.at - b.at);
    for (const { event } of deliveries) {
      await notice(s, event.type, event.object, event.id);
      if (next() < 0.3) await soon(s.t);
    }
    await soon(s.t);
    const got = await money(s, invoiceId);
    expect(got.payments.map((p) => [p.amountCents, p.status, p.refundedCents]).sort()).toEqual([[12000, "succeeded", 1], [12001, "succeeded", 6666]]);
    expect(got.refunds.map((r) => r.amountCents).sort((a, b) => a - b)).toEqual([1, 3333, 3333]);
    expect(got.invoice.totals).toMatchObject({ paidCents: 24001, refundedCents: 6667, balanceCents: 6667 });
    expect(got.events.filter((type) => type === "payment.succeeded")).toHaveLength(2);
    expect(got.events.filter((type) => type === "refund.succeeded")).toHaveLength(3);
  });
});

/** Many ordinary paid invoices, as a busy company has after a few months. Written straight to the records. */
async function history(s: Shop, count: number, from: number, step: number, over: Record<string, unknown> = {}) {
  const customerId = s.place.customerId;
  await s.t.run(async (ctx) => {
    for (let i = 0; i < count; i += 1) {
      const at = from + i * step;
      await ctx.db.insert("invoices", { companyId: s.companyId, customerId, status: "paid", number: `OLD-${i}`, publicId: `old-${from}-${i}`, lines: [], taxRateBps: 0, totals: { subtotalCents: 10000, discountCents: 0, taxCents: 0, totalCents: 10000, paidCents: 10000, refundedCents: 0, creditedCents: 0, balanceCents: 0, processingCents: 0 }, revision: 1, issuedAt: at, dueAt: at + 7 * DAY, paidAt: at, createdAt: at, updatedAt: at, ...over } as never);
    }
  });
}

describe("a company with thousands of invoices", () => {
  it("still counts an old unpaid invoice as owed and overdue, however many newer ones were paid since", async () => {
    const s = await connected(start());
    await history(s, 1, NOW - 100 * DAY, 0, { status: "open", number: "INV-OWED", publicId: "owed", dueAt: NOW - 90 * DAY, paidAt: undefined, shared: { how: "marked_sent", at: NOW, by: (await s.t.run((ctx) => ctx.db.query("members").first()))!._id }, totals: { subtotalCents: 45000, discountCents: 0, taxCents: 0, totalCents: 45000, paidCents: 0, refundedCents: 0, creditedCents: 0, balanceCents: 45000, processingCents: 0 } });
    await history(s, 1200, NOW - 80 * DAY, 60 * 60_000);
    const seen = await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_month" });
    expect(seen.metrics.outstanding).toMatchObject({ cents: 45000, count: 1 });
    expect(seen.metrics.overdue).toMatchObject({ cents: 45000, count: 1 });
    expect(seen.findings.map((f) => f.id)).toContain("overdue");
    const list = await s.as.query(api.finance.invoices, { companyId: s.companyId, filter: "overdue" });
    expect(list.rows).toMatchObject([{ number: "INV-OWED", balanceCents: 45000 }]);
    expect(list.counts).toMatchObject({ outstanding: 1, overdue: 1 });
  });

  it("adds up a year of more than two thousand payments and invoices, and says so when it can't", async () => {
    const s = await connected(start());
    const year = Date.UTC(2027, 0, 2, 18);
    const pay = (count: number, from: number, step: number) =>
      s.t.run(async (ctx) => {
        const invoiceId = (await ctx.db.query("invoices").first())!._id;
        for (let i = 0; i < count; i += 1) await ctx.db.insert("payments", { companyId: s.companyId, invoiceId, customerId: s.place.customerId, amountCents: 10000, method: "cash", source: "manual", status: "succeeded", clientKey: `year-${from}-${i}`, refundedCents: 0, succeededAt: from + i * step, createdAt: from + i * step, updatedAt: from + i * step });
      });
    await history(s, 2300, year, 30 * 60_000);
    await pay(2300, year, 30 * 60_000);
    const seen = async () => (await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_year" })).metrics;
    expect((await seen()).collected).toMatchObject({ cents: 2300 * 10000, count: 2300, complete: true });
    expect((await seen()).invoiced).toMatchObject({ cents: 2300 * 10000, count: 2300, complete: true });
    // Past what one page can add up, the newest are counted and the page says it isn't all of them.
    await pay(3000, year + 60_000, 20 * 60_000);
    const { collected } = await seen();
    expect(collected).toMatchObject({ complete: false, count: 5000 });
  });

  it("points at a finished visit nobody invoiced, however many later ones were", async () => {
    const s = await connected(start());
    const jobId = await dispatchJob(s.as, s.companyId, s.place, { priceCents: 31000 });
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...job } = (await ctx.db.get(jobId))!;
      void [_id, _creationTime];
      await ctx.db.patch(_id, { status: "completed", startsAt: NOW - 40 * DAY, endsAt: NOW - 40 * DAY + 7_200_000 });
      for (let i = 0; i < 260; i += 1) {
        const startsAt = NOW - 30 * DAY + i * 2 * 60 * 60_000;
        const later = await ctx.db.insert("jobs", { ...job, status: "completed", startsAt, endsAt: startsAt + 7_200_000 });
        await ctx.db.insert("invoices", { companyId: s.companyId, customerId: job.customerId, jobId: later, status: "paid", number: `N-${i}`, publicId: `n-${i}`, lines: [], taxRateBps: 0, totals: { subtotalCents: 10000, discountCents: 0, taxCents: 0, totalCents: 10000, paidCents: 10000, refundedCents: 0, creditedCents: 0, balanceCents: 0, processingCents: 0 }, revision: 1, issuedAt: startsAt, createdAt: startsAt, updatedAt: startsAt });
      }
    });
    const seen = await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_month" });
    expect(seen.findings.find((f) => f.id === "uninvoiced")).toMatchObject({ totalCents: 31000 });
    expect((await s.as.query(api.finance.invoiceSources, { companyId: s.companyId })).jobs.map((j) => j.id)).toEqual([jobId]);
  });
});

describe("the sweep that reads back unfinished payments", () => {
  it("reaches another company's payment, however many are stuck on an account that can no longer be read", async () => {
    const t = start();
    const gone = await connected(t, "owner-b", "Beta Cleaning");
    const stuck = await issued(gone);
    const { paymentId: one } = await opened(gone, stuck);
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(one))!;
      void [_id, _creationTime];
      for (let i = 0; i < 80; i += 1) await ctx.db.insert("payments", { ...row, clientKey: `stuck-${i}`, stripe: { ...row.stripe!, paymentIntentId: `pi_gone_${i}` } });
    });
    // The company ended Selestial's access in Stripe: every question about its payments is refused from now on.
    stripe.state.accounts.delete(gone.accountId);
    vi.setSystemTime(NOW + 5 * 60_000);
    const s = await connected(t, "owner-a", "Alpha Cleaning");
    const invoiceId = await issued(s);
    const { intentId } = await opened(s, invoiceId);
    // The customer paid and Stripe's notice never came. The sweep runs every ten minutes for two hours.
    stripe.settle(intentId, "succeeded");
    for (let i = 0; i < 12; i += 1) {
      vi.setSystemTime(Date.now() + 10 * 60_000);
      await t.mutation(internal.financeStripe.reconcile, {});
      await soon(t);
    }
    expect((await t.run((ctx) => ctx.db.get(invoiceId)))!).toMatchObject({ status: "paid" });
  });
});

describe("a dispute that is over", () => {
  async function disputed() {
    const s = await connected(start());
    const invoiceId = await issued(s);
    const { paymentId, intentId } = await opened(s, invoiceId);
    stripe.settle(intentId, "succeeded");
    await notice(s, "payment_intent.succeeded", { id: intentId, object: "payment_intent" });
    await soon(s.t);
    const dispute = async (type: string, status: string) => {
      await notice(s, type, { id: "dp_1", object: "dispute", payment_intent: intentId, status, amount: 24000 } as never);
      await soon(s.t);
    };
    const asked = async () => (await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_month" })).findings.some((f) => f.id === "disputes");
    const refund = () => s.as.query(api.finance.refundPreview, { companyId: s.companyId, paymentId, amountCents: 5000, alsoCredit: false });
    const shown = async () => (await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId })).payments[0]!.disputeState;
    return { s, invoiceId, paymentId, dispute, asked, refund, shown };
  }

  it.each(["won", "warning_closed"])("lets the Owner refund, and stops asking them to answer it, once it closed as %s", async (outcome) => {
    const { s, invoiceId, paymentId, dispute, asked, refund, shown } = await disputed();
    await dispute("charge.dispute.created", outcome === "won" ? "needs_response" : "warning_needs_response");
    expect(await asked()).toBe(true);
    expect((await refund()).blocked).toContain("disputed");
    expect(await shown()).toBe("open");
    await dispute("charge.dispute.closed", outcome);
    expect(await asked()).toBe(false);
    expect(await shown()).toBe("kept");
    const plan = await refund();
    expect(plan.blocked).toBeNull();
    await s.as.mutation(api.finance.requestRefund, { companyId: s.companyId, paymentId, amountCents: 5000, reason: "Goodwill.", alsoCredit: false, bindsTo: plan.bindsTo, clientKey: "refund-after-0001" });
    await soon(s.t);
    expect((await money(s, invoiceId)).refunds).toMatchObject([{ amountCents: 5000, status: "succeeded" }]);
  });

  it("is brought to the Owner while it is open, however many payments the month had and however long the bank takes", async () => {
    const { s, invoiceId, dispute, asked } = await disputed();
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 350; i += 1) await ctx.db.insert("payments", { companyId: s.companyId, invoiceId, customerId: s.place.customerId, amountCents: 10000, method: "cash", source: "manual", status: "succeeded", clientKey: `busy-${i}`, refundedCents: 0, succeededAt: NOW - 20 * DAY + i * 60_000, createdAt: NOW - 20 * DAY, updatedAt: NOW - 20 * DAY + i * 60_000 });
    });
    await dispute("charge.dispute.created", "needs_response");
    expect(await asked()).toBe(true);
    // Under review for longer than a month: still the Owner's to know about.
    await dispute("charge.dispute.updated", "under_review");
    vi.setSystemTime(Date.now() + 45 * DAY);
    expect(await asked()).toBe(true);
    await dispute("charge.dispute.closed", "won");
    expect(await asked()).toBe(false);
  });

  // Stripe says "prevented" when the bank blocked the dispute, and also when it was settled by refunding the customer.
  it("doesn't return money for one Stripe prevented, which may have been refunded already, and says where to look", async () => {
    const { s, paymentId, dispute, asked, refund, shown } = await disputed();
    const plan = await refund();
    await dispute("charge.dispute.created", "prevented");
    expect(await asked()).toBe(false);
    expect(await shown()).toBe("prevented");
    expect((await refund()).blocked).toContain("may have refunded the customer");
    await expect(s.as.mutation(api.finance.requestRefund, { companyId: s.companyId, paymentId, amountCents: 5000, reason: "Goodwill.", alsoCredit: false, bindsTo: plan.bindsTo, clientKey: "refund-after-0003" })).rejects.toThrow();
  });

  it("never returns money the bank already took back in a lost one", async () => {
    const { s, paymentId, dispute, asked, refund, shown } = await disputed();
    await dispute("charge.dispute.created", "needs_response");
    const plan = await refund();
    await dispute("charge.dispute.closed", "lost");
    expect(await asked()).toBe(false);
    expect(await shown()).toBe("lost");
    const after = await refund();
    expect(after.blocked).toContain("already took this payment back");
    // Neither one confirmed before the loss, whose amounts have changed since, nor one confirmed after it.
    const ask = (bindsTo: string) => s.as.mutation(api.finance.requestRefund, { companyId: s.companyId, paymentId, amountCents: 5000, reason: "Goodwill.", alsoCredit: false, bindsTo, clientKey: "refund-after-0002" });
    await expect(ask(plan.bindsTo)).rejects.toThrow("Something changed since you reviewed this");
    await expect(ask(after.bindsTo)).rejects.toThrow("already took this payment back");
  });

  it("takes off only what the bank took back, never money already refunded, and puts it back if the loss is overturned", async () => {
    const { s, invoiceId, paymentId, dispute } = await disputed();
    const plan = await s.as.query(api.finance.refundPreview, { companyId: s.companyId, paymentId, amountCents: 5000, alsoCredit: true });
    await s.as.mutation(api.finance.requestRefund, { companyId: s.companyId, paymentId, amountCents: 5000, reason: "Goodwill.", alsoCredit: true, bindsTo: plan.bindsTo, clientKey: "refund-before-002" });
    await soon(s.t);
    const totals = async () => (await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId })).totals;
    expect(await totals()).toMatchObject({ paidCents: 24000, refundedCents: 5000, balanceCents: 0 });
    await dispute("charge.dispute.closed", "lost");
    expect(await totals()).toMatchObject({ paidCents: 5000, refundedCents: 5000, balanceCents: 19000 });
    await dispute("charge.dispute.closed", "won");
    expect(await totals()).toMatchObject({ paidCents: 24000, refundedCents: 5000, balanceCents: 0 });
  });
});

describe("doing at once everything a page lists", () => {
  it("records every expense offered as ready, and marks every one owed back as paid back, after a large statement import", async () => {
    const s = await connected(start());
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 260; i += 1) await ctx.db.insert("expenses", { companyId: s.companyId, status: "to_review", source: "statement", vendor: `Vendor ${i}`, vendorKey: `vendor ${i}`, spentOn: "2027-02-10", amountCents: 1000 + i, categoryId: "supplies", categoryBy: "rule", paidWith: "personal", revision: 0, createdAt: NOW, updatedAt: NOW });
    });
    const before = await s.as.query(api.expenses.overview, { companyId: s.companyId, period: "last_month", filter: "review" });
    expect(before.readyToRecord).toHaveLength(260);
    expect(await s.as.mutation(api.expenses.recordMany, { companyId: s.companyId, items: before.readyToRecord })).toMatchObject({ recorded: 260, skipped: [] });
    const owed = await s.as.query(api.expenses.overview, { companyId: s.companyId, period: "last_month", filter: "owed_back" });
    expect(owed.rows).toHaveLength(260);
    await s.as.mutation(api.expenses.markRepaid, { companyId: s.companyId, expenseIds: owed.rows.map((row) => row.id), on: "2027-03-01" });
    expect((await s.as.query(api.expenses.overview, { companyId: s.companyId, period: "last_month", filter: "owed_back" })).totals.owedBackCount).toBe(0);
  });

  it("sends every prepared message the queue shows when the Owner approves them all", async () => {
    const s = await connected(start());
    const first = await issued(s);
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...invoice } = (await ctx.db.get(first))!;
      void [_id, _creationTime];
      for (let i = 0; i < 79; i += 1) await ctx.db.insert("invoices", { ...invoice, number: `INV-2${100 + i}`, publicId: `many-${i}` });
    });
    vi.setSystemTime(NOW + 10 * DAY);
    await s.t.mutation(internal.financeMessages.sweep, {});
    const { waiting } = await s.as.query(api.financeMessages.queue, { companyId: s.companyId });
    expect(waiting).toHaveLength(80);
    // As the page sends them (components/app/finance/messages.tsx).
    const parts = await inParts(waiting.map((row) => ({ draftId: row.id, bindsTo: row.bindsTo! })), 50, (items) => s.as.mutation(api.financeMessages.approveAll, { companyId: s.companyId, items }));
    expect(parts.map((part) => part.results.length)).toEqual([50, 30]);
    expect((await s.as.query(api.financeMessages.queue, { companyId: s.companyId })).waiting).toEqual([]);
  });
});

describe("a visit cancelled after its invoice went out", () => {
  const tasks = (s: Shop) => s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.companyId === s.companyId && row.key?.startsWith("visit-money:")));
  async function booked(s: Shop, options: { depositCents?: number } = {}) {
    const jobId = await dispatchJob(s.as, s.companyId, s.place, { priceCents: 24000 });
    const { invoiceId } = await s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId });
    const detail = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId });
    if (options.depositCents) await s.as.mutation(api.finance.saveDraft, { companyId: s.companyId, invoiceId, revision: 0, lines: detail.lines, depositCents: options.depositCents, memo: null });
    await s.as.mutation(api.finance.issueInvoice, { companyId: s.companyId, invoiceId, revision: options.depositCents ? 1 : 0, dueDate: null });
    return { jobId, invoiceId };
  }
  const paid = (s: Shop, invoiceId: Id<"invoices">, amountCents: number) => s.as.mutation(api.finance.recordPayment, { companyId: s.companyId, invoiceId, amountCents, method: "zelle", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: `client-key-${(keys += 1)}-0000` });

  // A visit bought together with another already said this (lib/booking/purchase.ts); one bought alone said nothing to anybody.
  it("tells a person the customer has paid for it, once, and moves no money by itself", async () => {
    const s = await connected(start());
    const { jobId, invoiceId } = await booked(s);
    await paid(s, invoiceId, 24000);
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId, reason: "The client is moving out." });
    await soon(s.t);
    expect(await tasks(s)).toMatchObject([{ title: expect.stringContaining("was cancelled and is paid for"), nextAction: expect.stringMatching(/^They have paid \$240\.00 on invoice .+\. Check your cancellation terms, then refund what you owe them/), about: { table: "jobs", id: jobId } }]);
    expect((await s.t.run((ctx) => ctx.db.get(invoiceId)))!.totals).toMatchObject({ paidCents: 24000, refundedCents: 0, creditedCents: 0 });
  });

  it("tells a person the invoice still asks for the money when only a deposit was paid, or nothing", async () => {
    const s = await connected(start());
    const withDeposit = await booked(s, { depositCents: 8000 });
    await paid(s, withDeposit.invoiceId, 8000);
    const unpaid = await booked(s);
    for (const { jobId } of [withDeposit, unpaid]) await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId, reason: "The client is moving out." });
    expect((await tasks(s)).map((row) => row.nextAction)).toEqual([
      expect.stringMatching(/^They have paid \$80\.00 on invoice .+, and it still shows \$160\.00 left\./),
      expect.stringMatching(/^Invoice .+ still asks for \$240\.00\. Void it/),
    ]);
  });

  it("says nothing when there is no invoice, or everything paid was already returned", async () => {
    const s = await connected(start());
    const bare = await dispatchJob(s.as, s.companyId, s.place, { priceCents: 24000 });
    const voided = await booked(s);
    const { bindsTo } = await s.as.query(api.finance.voidPreview, { companyId: s.companyId, invoiceId: voided.invoiceId });
    await s.as.mutation(api.finance.voidInvoice, { companyId: s.companyId, invoiceId: voided.invoiceId, reason: "Made for the wrong visit.", bindsTo });
    for (const jobId of [bare, voided.jobId]) await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId, reason: "The client is moving out." });
    expect(await tasks(s)).toEqual([]);
  });
});

describe("deposits paid, with the rest not asked for", () => {
  it("puts finished visits first and apart from visits still ahead", async () => {
    const s = await connected(start());
    const made: { jobId: Id<"jobs">; invoiceId: Id<"invoices"> }[] = [];
    for (let i = 0; i < 2; i += 1) {
      const jobId = await dispatchJob(s.as, s.companyId, s.place, { priceCents: 24000 });
      const { invoiceId } = await s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId });
      const detail = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId });
      await s.as.mutation(api.finance.saveDraft, { companyId: s.companyId, invoiceId, revision: 0, lines: detail.lines, depositCents: 8000, memo: null });
      await s.as.mutation(api.finance.issueInvoice, { companyId: s.companyId, invoiceId, revision: 1, dueDate: null });
      await s.as.mutation(api.finance.recordPayment, { companyId: s.companyId, invoiceId, amountCents: 8000, method: "zelle", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: `client-key-${(keys += 1)}-0000` });
      made.push({ jobId, invoiceId });
    }
    const found = async () => (await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_month" })).findings.filter((row) => row.id.startsWith("balance"));
    // Nothing to collect yet: said, and not as something that needs the Owner.
    expect(await found()).toMatchObject([{ id: "balance_ahead", tone: "info", title: "2 deposits paid for visits still ahead" }]);
    await s.t.run((ctx) => ctx.db.patch(made[0]!.jobId, { status: "completed" }));
    expect(await found()).toMatchObject([
      { id: "balance", tone: "warning", title: "1 finished visit with the balance not requested", totalCents: 16000, records: [{ id: made[0]!.invoiceId }] },
      { id: "balance_ahead", title: "1 deposit paid for a visit still ahead", records: [{ id: made[1]!.invoiceId }] },
    ]);
  });
});

describe("a quote for a service that is taxed", () => {
  // The page said "Total $185.00", the customer accepted it, and the invoice asked for $200.26. The booking page always showed the tax.
  it("shows the customer the tax and the total their invoice will ask for, before they accept", async () => {
    const undo = agentTestEnv();
    vi.setSystemTime(NOW);
    const s = await agentSetup({ autonomous: true, cleaners: 2 });
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { servicesMigratedAt: NOW }));
    const settings = await s.as.query(api.finance.settings, { companyId: s.companyId });
    await s.as.mutation(api.finance.saveSettings, { companyId: s.companyId, revision: settings.settings.revision, taxRateBps: 825, taxLabel: "Sales tax", taxableServiceIds: [s.serviceKey], paymentTermsDays: 7, allowPartialPayments: false, invoiceNote: null, invoicePrefix: "INV" });
    await s.text(PROSPECT.phone, "Hi, a house cleaning please: 3 bedrooms and 2 bathrooms, in 78701.");
    await flush(s.t);
    expect(s.textsTo(PROSPECT.phone).at(-1)).toContain("$185.00 per visit, plus sales tax.");
    const token = quoteLink(PROSPECT.phone);
    const page = (await s.t.query(api.quotePage.view, { token }))!;
    expect(page.quote).toMatchObject({ totalCents: 18500, tax: { label: "Sales tax", cents: 1526, totalCents: 20026 } });
    await s.t.mutation(api.quotePage.accept, { token, hash: page.quote.hash!, name: "Maria Lopez", startsAt: page.times[0]!.startsAt, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" }, access: "Key under the mat." });
    await flush(s.t);
    const job = (await s.t.run((ctx) => ctx.db.query("jobs").first()))!;
    await s.t.run((ctx) => ctx.db.patch(job._id, { status: "completed" }));
    const { invoiceId } = await s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId: job._id });
    expect((await s.t.run((ctx) => ctx.db.get(invoiceId)))!.totals).toMatchObject({ taxCents: 1526, totalCents: 20026 });
    undo();
  });
});

// Malik's decision, December 29, 2026: booking pages say "Invoiced after the visit", so closing the visit asks for it.
describe("the rest of a deposit, once the visit is closed", () => {
  async function underway(s: Shop, options: { deposit?: boolean; paid?: boolean } = {}) {
    const jobId = await dispatchJob(s.as, s.companyId, s.place, { priceCents: 24000 });
    const { invoiceId } = await s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId });
    const detail = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId });
    await s.as.mutation(api.finance.saveDraft, { companyId: s.companyId, invoiceId, revision: 0, lines: detail.lines, depositCents: 8000, memo: null });
    await s.as.mutation(api.finance.issueInvoice, { companyId: s.companyId, invoiceId, revision: 1, dueDate: null });
    if (options.paid !== false) await s.as.mutation(api.finance.recordPayment, { companyId: s.companyId, invoiceId, amountCents: 8000, method: "zelle", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: `client-key-${(keys += 1)}-0000` });
    await s.t.run((ctx) => ctx.db.patch(jobId, { status: "in_progress", completionReportedAt: NOW }));
    return { jobId, invoiceId };
  }
  const close = async (s: Shop, jobId: Id<"jobs">) => { await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId, decision: "close" }); await soon(s.t); };
  const state = async (s: Shop, invoiceId: Id<"invoices">) => { const row = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId }); return { state: row.state, asks: row.requestedCents, due: row.dueDate }; };
  const drafts = (s: Shop) => s.t.run((ctx) => ctx.db.query("financeMessages").collect());
  const waiting = { state: "deposit_paid", asks: 0 };

  it("is asked for by the pay link at once, on the company's terms, and the message waits for the Owner", async () => {
    const s = await connected(start());
    const { jobId, invoiceId } = await underway(s);
    expect(await state(s, invoiceId)).toMatchObject(waiting);
    await close(s, jobId);
    expect(await state(s, invoiceId)).toEqual({ state: "partially_paid", asks: 16000, due: "2027-03-08" });
    expect(await drafts(s)).toMatchObject([{ stage: "invoice", status: "draft", preparedBy: { kind: "selestial" }, body: expect.stringContaining("$160.00") }]);
    expect((await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.invoiceId === invoiceId)).toEqual([]);
    const events = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.type === "invoice.balance_requested"));
    expect(events).toMatchObject([{ actor: { kind: "system" }, data: { amountCents: 16000, automatic: true } }]);
    expect((await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_month" })).findings.map((row) => row.id)).not.toContain("balance");
    // Asked for once: nothing left to press.
    await expect(s.as.mutation(api.finance.requestBalance, { companyId: s.companyId, invoiceId, dueDate: null })).rejects.toThrow();
  });

  it("asks for everything when the deposit never came, and when the visit was closed without a review", async () => {
    const s = await connected(start());
    const { jobId, invoiceId } = await underway(s, { paid: false });
    await s.as.mutation(api.jobs.closeWithoutReview, { companyId: s.companyId, jobId, reason: "The crew forgot their phones, I was there." });
    await soon(s.t);
    expect(await state(s, invoiceId)).toMatchObject({ asks: 24000 });
  });

  it("stays with the Owner when they switched it off, and the switch outlives a save from an older page", async () => {
    const s = await connected(start());
    await s.as.mutation(api.financeMessages.saveReminders, { companyId: s.companyId, remindersOn: true, requestBalance: false, replyTo: null });
    await s.as.mutation(api.financeMessages.saveReminders, { companyId: s.companyId, remindersOn: true, replyTo: null });
    const { jobId, invoiceId } = await underway(s);
    await close(s, jobId);
    expect(await state(s, invoiceId)).toMatchObject(waiting);
    expect(await drafts(s)).toEqual([]);
    expect((await s.as.query(api.finance.overview, { companyId: s.companyId, period: "this_month" })).findings.map((row) => row.id)).toContain("balance");
    await s.as.mutation(api.finance.requestBalance, { companyId: s.companyId, invoiceId, dueDate: null });
    expect(await state(s, invoiceId)).toMatchObject({ asks: 16000 });
  });

  it("prepares the message with it when scheduled reminders are off: this has a switch of its own", async () => {
    const s = await connected(start());
    await s.as.mutation(api.financeMessages.saveReminders, { companyId: s.companyId, remindersOn: false, replyTo: null });
    const { jobId, invoiceId } = await underway(s);
    await close(s, jobId);
    expect(await state(s, invoiceId)).toMatchObject({ asks: 16000 });
    expect(await drafts(s)).toMatchObject([{ stage: "invoice", status: "draft" }]);
  });

  it("isn't asked for while there is an open concern about the visit", async () => {
    const s = await connected(start());
    const { jobId, invoiceId } = await underway(s);
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "expand" }));
    await s.as.mutation(api.quality.reportConcern, { companyId: s.companyId, jobId, words: "The oven was left dirty.", origin: "cleaner_report" });
    expect((await s.t.run((ctx) => ctx.db.query("qualityCases").collect())).map((row) => row.stage)).not.toContain("closed");
    await close(s, jobId);
    expect(await state(s, invoiceId)).toMatchObject(waiting);
  });
});
