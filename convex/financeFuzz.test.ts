/**
 * @vitest-environment edge-runtime
 *
 * Invoices under pressure: card payments, cash, voids, credits and refunds in any order, with answers lost and old tabs still
 * open. After every step, the invoice, the payment records and Stripe must agree to the cent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchJob, dispatchPlace, NOW, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { payToken } from "./lib/finance/payLinks";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";

const SECRET = "test-only-secret-for-action-links-0123456789";
const WEBHOOK_SECRET = "whsec_test_only_secret";
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
/** Runs only what is already due now, not the retries it schedules for later. */
const runDue = async (t: T) => {
  vi.runOnlyPendingTimers();
  await t.finishInProgressScheduledFunctions();
};
const key = (n: number | string) => `client-key-${n}-0000`;

let stripe = fakeStripe();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  process.env.ACTION_LINK_SECRET = SECRET;
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_fake";
  process.env.STRIPE_CONNECT_WEBHOOK_SECRET = WEBHOOK_SECRET;
  process.env.APP_ORIGIN = "https://app.selestial.test";
  process.env.LINK_ORIGIN = "https://link.selestial.test";
});
afterEach(() => {
  vi.useRealTimers();
  setStripeTransportForTests(null);
  for (const name of ["ACTION_LINK_SECRET", "STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_CONNECT_WEBHOOK_SECRET", "APP_ORIGIN", "LINK_ORIGIN"]) delete process.env[name];
});

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const place = await dispatchPlace(as, companyId);
  const jobId = await dispatchJob(as, companyId, place, { priceCents: 24000 });
  // The visit happened: completed jobs are what invoices start from.
  await t.run(async (ctx) => ctx.db.patch(jobId, { status: "completed" }));
  return { t, as, companyId, place, jobId };
}

async function issued(s: Awaited<ReturnType<typeof setup>>, options: { depositCents?: number } = {}) {
  const { invoiceId } = await s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId: s.jobId });
  let detail = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId });
  if (options.depositCents) {
    await s.as.mutation(api.finance.saveDraft, { companyId: s.companyId, invoiceId, revision: detail.revision, lines: detail.lines, depositCents: options.depositCents, memo: null });
    detail = await s.as.query(api.finance.invoice, { companyId: s.companyId, invoiceId });
  }
  await s.as.mutation(api.finance.issueInvoice, { companyId: s.companyId, invoiceId, revision: detail.revision, dueDate: null });
  return invoiceId;
}

async function tokenOf(t: T, invoiceId: Id<"invoices">) {
  const invoice = await t.run(async (ctx) => ctx.db.get(invoiceId));
  return (await payToken(invoice!))!;
}

/** Connects the company's Stripe account and lets Stripe finish onboarding it. */
async function connectStripe(s: Awaited<ReturnType<typeof setup>>) {
  await s.as.mutation(api.financeStripe.connect, { companyId: s.companyId });
  await settle(s.t);
  const accountId = [...stripe.state.accounts.keys()][0];
  stripe.activate(accountId);
  await s.as.mutation(api.financeStripe.refreshAccount, { companyId: s.companyId });
  await settle(s.t);
  return accountId;
}

async function webhook(t: T, event: Record<string, unknown>) {
  const body = JSON.stringify(event);
  const signature = await signForTests(WEBHOOK_SECRET, body, Math.floor(Date.now() / 1000));
  return t.fetch("/webhooks/stripe", { method: "POST", headers: { "stripe-signature": signature, "content-type": "application/json" }, body });
}


const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 40);
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

describe("invoice money, in any order", () => {
  it.each(SEEDS)("always adds up, and matches Stripe (seed %i)", async (seed) => {
    const next = random(seed);
    const pick = <V,>(from: readonly V[]): V | undefined => from[Math.floor(next() * from.length)];
    const s = await setup();
    const accountId = await connectStripe(s);
    const invoiceId = await issued(s);
    const token = await tokenOf(s.t, invoiceId);
    const { companyId } = s;
    await s.t.run(async (ctx) => { const row = await ctx.db.query("financeSettings").first(); if (row) await ctx.db.patch(row._id, { allowPartialPayments: true } as never); });
    const read = () => s.t.run(async (ctx) => ({ invoice: (await ctx.db.get(invoiceId))!, payments: await ctx.db.query("payments").collect(), refunds: await ctx.db.query("refunds").collect(), credits: await ctx.db.query("invoiceCredits").collect() }));
    const done: string[] = [];
    const tally: Record<string, number> = {};
    for (let n = 0; n < STEPS; n += 1) {
      const now = await read();
      const owed = Math.max(0, now.invoice.totals.balanceCents - now.invoice.totals.processingCents);
      const some = () => Math.max(50, Math.round(owed * [1, 0.5, 0.3, 0.15][Math.floor(next() * 4)]));
      const twice = next() < 0.25;
      let what = "";
      const go = async (name: string, work: () => Promise<unknown>) => {
        what = `${name}${twice ? " x2" : ""}`;
        for (const row of await Promise.allSettled(twice ? [work(), work()] : [work()])) if (row.status === "rejected") {
          if ((row.reason as { data?: unknown }).data === undefined) throw new Error(`FAULT at step ${n} (${name}), after ${done.slice(-6).join(" > ")}: ${String(row.reason).slice(0, 600)}`);
          what += " refused";
        }
      };
      if (next() < 0.2) stripe.state.losses.push({ path: /POST \/v1\/(payment_intents|refunds)$/, when: next() < 0.5 ? "before" : "after" });
      const roll = next();
      if (roll < 0.22) { const amountCents = some(); const clientKey = key(`${seed}-${n}`); await go("card start", () => s.t.mutation(api.pay.start, { token, amountCents, clientKey })); }
      else if (roll < 0.44) {
        // Any card form still open anywhere, an old tab's included, is answered.
        const open = pick([...stripe.state.intents.values()].filter((pi) => pi.status === "requires_payment_method" || pi.status === "processing"));
        if (open) {
          const to = next() < 0.75 ? ("succeeded" as const) : pick(["processing", "requires_payment_method"] as const)!;
          stripe.settle(open.id, to as never);
          what = `card ${to}`;
          const event = { id: `evt_${seed}_${n}`, type: to === "succeeded" ? "payment_intent.succeeded" : to === "processing" ? "payment_intent.processing" : "payment_intent.payment_failed", account: accountId, livemode: false, data: { object: { id: open.id, object: "payment_intent" } } };
          await webhook(s.t, event);
          if (twice) await webhook(s.t, event);
        }
      } else if (roll < 0.58) { const amountCents = some(); const clientKey = key(`${seed}-${n}`); await go("cash", () => s.as.mutation(api.finance.recordPayment, { companyId, invoiceId, amountCents, method: "cash", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey })); }
      else if (roll < 0.66) { const row = pick(now.payments); if (row) { const plan = await s.as.query(api.finance.voidPaymentPreview, { companyId, paymentId: row._id }).catch(() => null); if (plan) await go("void payment", () => s.as.mutation(api.finance.voidPayment, { companyId, paymentId: row._id, reason: "Random", bindsTo: plan.bindsTo })); } }
      else if (roll < 0.76) { const amountCents = some(); const plan = await s.as.query(api.finance.creditPreview, { companyId, invoiceId, amountCents }).catch(() => null); if (plan) await go("credit", () => s.as.mutation(api.finance.addCredit, { companyId, invoiceId, amountCents, reason: "Random", bindsTo: plan.bindsTo })); }
      else if (roll < 0.82) { const row = pick(now.credits); if (row) await go("reverse credit", () => s.as.mutation(api.finance.reverseCredit, { companyId, creditId: row._id, reason: "Random" })); }
      else if (roll < 0.97) {
        const row = pick(now.payments.filter((p) => p.status === "succeeded"));
        if (row) {
          const amountCents = Math.max(1, Math.round((row.amountCents - row.refundedCents) * [1, 0.5, 0.3][Math.floor(next() * 3)]));
          const alsoCredit = next() < 0.5;
          const plan = await s.as.query(api.finance.refundPreview, { companyId, paymentId: row._id, amountCents, alsoCredit }).catch(() => null);
          const clientKey = key(`${seed}-${n}`);
          if (plan && !plan.blocked) await go("refund", () => s.as.mutation(api.finance.requestRefund, { companyId, paymentId: row._id, amountCents, reason: "Random", alsoCredit, bindsTo: plan.bindsTo, clientKey, ...(row.source === "manual" ? { confirmedReturned: true } : {}) }));
        }
      } else { const plan = await s.as.query(api.finance.voidPreview, { companyId, invoiceId }).catch(() => null); if (plan && next() < 0.3) await go("void invoice", () => s.as.mutation(api.finance.voidInvoice, { companyId, invoiceId, reason: "Random", bindsTo: plan.bindsTo })); }
      vi.advanceTimersByTime(2 * 60_000);
      await settle(s.t);
      done.push(what || "nothing");
      tally[what || "nothing"] = (tally[what || "nothing"] ?? 0) + 1;

      const after = await read();
      const where = `seed ${seed}, step ${n}: ${done.slice(-9).join(" > ")}`;
      const sum = (rows: readonly { amountCents: number }[]) => rows.reduce((total, row) => total + row.amountCents, 0);
      const paid = after.payments.filter((p) => p.status === "succeeded" || p.status === ("refunded" as never) || p.status === ("partially_refunded" as never));
      const { totals } = after.invoice;
      expect(totals.paidCents, `${where}: paid isn't the sum of its payments`).toBe(sum(paid));
      expect(totals.creditedCents, `${where}: credits don't add up`).toBe(sum(after.credits.filter((c) => !c.reversed)));
      expect(totals.balanceCents, `${where}: balance`).toBe(totals.totalCents - totals.creditedCents - totals.paidCents + totals.refundedCents);
      const atStripe = [...stripe.state.intents.values()].filter((pi) => pi.status === "succeeded");
      expect(sum(paid.filter((p) => p.source !== "manual")), `${where}: card payments here and at Stripe differ`).toBe(atStripe.reduce((total, pi) => total + pi.amount, 0));
      const back = [...stripe.state.refunds.values()].filter((r) => r.status === "succeeded" || r.status === "pending");
      const cards = new Set(after.payments.filter((p) => p.source !== "manual").map((p) => p._id as string));
      expect(sum(after.refunds.filter((r) => cards.has(r.paymentId as string) && r.status === "succeeded")), `${where}: refunds here and at Stripe differ`).toBe(back.reduce((total, r) => total + r.amount, 0));
      for (const p of after.payments) expect(p.refundedCents, `${where}: more refunded than paid`).toBeLessThanOrEqual(p.amountCents);
      if (after.invoice.status === "open") expect(totals.balanceCents, `${where}: open with nothing owed`).toBeGreaterThan(0);
      if (after.invoice.status === "paid") expect(totals.balanceCents, `${where}: called paid while money is owed`).toBeLessThanOrEqual(0);
      const live = [...stripe.state.intents.values()].filter((pi) => pi.status === "requires_payment_method");
      if (after.invoice.status !== "open") expect(live.length, `${where}: a card form still takes money for an invoice that is ${after.invoice.status}`).toBe(0);
      else expect(live.reduce((total, pi) => total + pi.amount, 0), `${where}: open card forms ask for more than is owed`).toBeLessThanOrEqual(totals.balanceCents - totals.processingCents);
      expect(totals.balanceCents, `${where}: the customer was charged more than they owed`).toBeGreaterThanOrEqual(0);
    }
    if (process.env.FUZZ_OUT) (await import("node:fs")).appendFileSync(process.env.FUZZ_OUT, `${JSON.stringify(tally)}\n`);
  }, 120_000);
});
