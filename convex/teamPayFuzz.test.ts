/**
 * @vitest-environment edge-runtime
 *
 * Team Pay under pressure: tips, adjustments, corrected hours, approvals and payments started, confirmed and canceled in any
 * order. A cleaner is never paid more than a job came to, and once everything is paid they have exactly what they earned.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, dispatchJob, dispatchPlace, NOW, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const SECRET = "test-only-secret-for-action-links-0123456789";
const HOUR = 3_600_000;
let stripe = fakeStripe();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  process.env.ACTION_LINK_SECRET = SECRET;
  process.env.LINK_ORIGIN = "https://link.selestial.test";
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  setStripeTransportForTests(null);
  for (const name of ["ACTION_LINK_SECRET", "LINK_ORIGIN", "STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "APP_ORIGIN"]) delete process.env[name];
});

/** A completed job worked by the given cleaners, each with a check-in and a completion time. */
async function workedJob(t: T, as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">, crew: { cleanerId: Id<"cleaners">; minutes?: number | null; offered?: number }[], priceCents = 24000) {
  const place = await dispatchPlace(as, companyId);
  const jobId = await dispatchJob(as, companyId, place, { priceCents });
  await t.run(async (ctx) => {
    const job = (await ctx.db.get(jobId))!;
    await ctx.db.patch(jobId, { status: "completed", requiredCrew: crew.length });
    // Offers Dispatch may have made for this job are not the crew used here.
    for (const a of await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).collect()) await ctx.db.patch(a._id, { status: "cancelled" });
    for (const [i, member] of crew.entries()) {
      const checkIn = job.startsAt + 5 * 60_000;
      await ctx.db.insert("assignments", {
        companyId,
        jobId,
        cleanerId: member.cleanerId,
        status: "accepted",
        scope: "x",
        payCents: member.offered ?? 12000,
        offeredAt: job.startsAt - 48 * HOUR,
        respondBy: job.startsAt - 24 * HOUR,
        respondedAt: job.startsAt - 47 * HOUR + i,
        role: i === 0 ? "lead" : "support",
        ...(member.minutes === null ? {} : { checkIn: { at: checkIn }, completion: { submittedAt: checkIn + (member.minutes ?? 120) * 60_000, incomplete: false } }),
      });
    }
  });
  return jobId;
}

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const rosa = await dispatchCleaner(as, companyId, "Rosa Diaz", { shareBps: 5000 });
  return { t, as, companyId, rosa };
}


const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 60);
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const DAY_PAID = "2027-03-01";

describe("Team Pay, in any order", () => {
  it.each(SEEDS)("pays each cleaner exactly what each job came to (seed %i)", async (seed) => {
    const next = random(seed);
    const pick = <V,>(from: readonly V[]): V | undefined => from[Math.floor(next() * from.length)];
    const s = await setup();
    const { companyId } = s;
    const ana = await dispatchCleaner(s.as, companyId, "Ana Lima", { shareBps: null });
    await s.as.mutation(api.cleaners.setPay, { companyId, cleanerId: ana, pay: { kind: "fixed", perJobCents: 9000 } });
    const eli = await dispatchCleaner(s.as, companyId, "Eli Park", { hourlyCents: 2433 });
    const jobs = [
      await workedJob(s.t, s.as, companyId, [{ cleanerId: s.rosa }, { cleanerId: ana }]),
      await workedJob(s.t, s.as, companyId, [{ cleanerId: s.rosa }, { cleanerId: eli, minutes: 137 }, { cleanerId: ana }], 31700),
      await workedJob(s.t, s.as, companyId, [{ cleanerId: eli, minutes: 95 }], 15100),
    ];
    await s.as.mutation(api.teamPay.refresh, { companyId });
    const read = () => s.t.run(async (ctx) => ({ earnings: await ctx.db.query("earnings").collect(), payments: await ctx.db.query("teamPayments").collect(), tips: await ctx.db.query("tips").collect() }));
    const rows = async () => (await s.as.query(api.teamPay.overview, { companyId, filter: "all" })).rows;
    const done: string[] = [];
    const tally: Record<string, number> = {};
    let n = 0;
    let twice = false;
    const go = async (name: string, work: () => Promise<unknown>) => {
      let what = `${name}${twice ? " x2" : ""}`;
      for (const row of await Promise.allSettled(twice ? [work(), work()] : [work()])) if (row.status === "rejected") {
        if ((row.reason as { data?: unknown }).data === undefined) throw new Error(`FAULT at step ${n} (${name}), after ${done.slice(-6).join(" > ")}: ${String(row.reason).slice(0, 600)}`);
        what += " refused";
      }
      done.push(what);
      tally[what] = (tally[what] ?? 0) + 1;
    };
    const pay = async (cleanerId: Id<"cleaners">, earningIds: Id<"earnings">[], stage: "started" | "paid") => {
      const plan = await s.as.query(api.teamPay.paymentPreview, { companyId, cleanerId, earningIds });
      if (!plan.blocked) await go(`pay ${stage}`, () => s.as.mutation(api.teamPay.recordPayment, { companyId, cleanerId, earningIds, method: "zelle", stage, paidOn: stage === "paid" ? DAY_PAID : null, reference: null, note: null, confirmedPaid: stage === "paid", bindsTo: plan.bindsTo, clientKey: `client-key-${seed}-${n}` }));
    };
    /** What each job came to for each cleaner, from the hours, adjustments and tips themselves; and what they were paid for it. */
    const check = async (settled: boolean) => {
      const now = await read();
      const where = `seed ${seed}, step ${n}: ${done.slice(-9).join(" > ")}`;
      for (const p of now.payments) expect(p.parts.reduce((sum, part) => sum + (part.jobCents || part.tipCents), 0), `${where}: a payment isn't the sum of its jobs`).toBe(p.amountCents);
      for (const e of now.earnings) {
        const tips = now.tips.filter((tip) => tip.jobId === e.jobId && tip.status === "received").flatMap((tip) => tip.allocations).filter((a) => a.cleanerId === e.cleanerId).reduce((sum, a) => sum + a.cents, 0);
        const earned = (e.baseCents ?? 0) + e.adjustments.filter((a) => !a.reversed).reduce((sum, a) => sum + a.cents, 0) + tips;
        const paid = now.payments.filter((p) => p.status !== "canceled").flatMap((p) => p.parts).filter((part) => part.earningId === e._id).reduce((sum, part) => sum + (part.jobCents || part.tipCents), 0);
        expect(paid, `${where}: paid more than the job came to`).toBeLessThanOrEqual(Math.max(0, earned));
        if (settled) expect(paid, `${where}: everything is paid, and a cleaner is short`).toBe(Math.max(0, earned));
      }
    };
    for (; n < STEPS; n += 1) {
      twice = next() < 0.25;
      const now = await read();
      const row = pick(await rows());
      if (!row) break;
      const earning = now.earnings.find((e) => e._id === row.id)!;
      const roll = next();
      if (roll < 0.12) await go("tip", () => s.as.mutation(api.teamPay.recordTip, { companyId, jobId: pick(jobs)!, amountCents: 1 + Math.floor(next() * 5000), note: null, confirmedReceived: true }));
      else if (roll < 0.22) { const cents = Math.round((next() - 0.45) * 4000) || 100; await go("adjust", () => s.as.mutation(api.teamPay.addAdjustment, { companyId, earningId: row.id, cents, reason: "Random" })); }
      else if (roll < 0.27) { const a = pick(earning.adjustments); if (a) await go("reverse", () => s.as.mutation(api.teamPay.reverseAdjustment, { companyId, earningId: row.id, adjustmentId: a.id, reason: "Random" })); }
      else if (roll < 0.33) { const minutes = 30 + Math.floor(next() * 200); await go("hours", () => s.as.mutation(api.teamPay.correctHours, { companyId, earningId: row.id, minutes, reason: "Random" })); }
      else if (roll < 0.58) { if (row.bindsTo) await go("approve", () => s.as.mutation(api.teamPay.approve, { companyId, earningId: row.id, bindsTo: row.bindsTo! })); }
      else if (roll < 0.62) await go("unapprove", () => s.as.mutation(api.teamPay.unapprove, { companyId, earningId: row.id }));
      else if (roll < 0.82) { const mine = now.earnings.filter((e) => e.cleanerId === earning.cleanerId && ["approved", "payment_started", "paid"].includes(e.status) && next() < 0.8).map((e) => e._id); if (mine.length) await pay(earning.cleanerId, mine, next() < 0.6 ? "started" : "paid"); }
      else { const p = pick(now.payments.filter((x) => x.status === "started")); if (p) { if (next() < 0.5) await go("confirm", () => s.as.mutation(api.teamPay.confirmPaid, { companyId, paymentId: p._id, paidOn: DAY_PAID, confirmedPaid: true })); else await go("cancel", () => s.as.mutation(api.teamPay.cancelPayment, { companyId, paymentId: p._id, reason: "Random" })); } }
      vi.advanceTimersByTime(60_000);
      await check(false);
    }
    // Then the Owner finishes: approves what's left and pays everybody, one job at a time.
    twice = false;
    for (let round = 0; round < 3; round += 1) {
      for (const row of await rows()) if (row.bindsTo) await s.as.mutation(api.teamPay.approve, { companyId, earningId: row.id, bindsTo: row.bindsTo });
      for (const e of (await read()).earnings) { n += 1; await pay(e.cleanerId, [e._id], "paid"); }
      for (const p of (await read()).payments.filter((x) => x.status === "started")) await s.as.mutation(api.teamPay.confirmPaid, { companyId, paymentId: p._id, paidOn: DAY_PAID, confirmedPaid: true });
    }
    await check(true);
    if (process.env.FUZZ_OUT) (await import("node:fs")).appendFileSync(process.env.FUZZ_OUT, `${JSON.stringify(tally)}\n`);
  }, 120_000);
});
