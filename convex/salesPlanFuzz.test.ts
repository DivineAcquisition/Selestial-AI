/**
 * @vitest-environment edge-runtime
 *
 * A Sales plan over months, billed once a month: visits skipped, cancelled, paused, resumed and changed in any order while days
 * pass, visits are done and the sweep runs. A calendar kept here on its own says which days there should be a visit. At the end
 * every visit that was done is on exactly one monthly invoice, whatever became of the plan.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, NOW, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { homeSpec, publish } from "../tests/salesHarness";

type As = Awaited<ReturnType<typeof company>>["as"];
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const DAY = 24 * 60 * 60 * 1000;
const SEEDS = (process.env.FUZZ_SEEDS ?? "2,4").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 25);
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const HORIZON = 56;
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const weekStart = (day: string) => Date.parse(`${plus(day, -weekday(day))}T12:00:00Z`);

/** A draft for an existing customer's home, ready to book on the seeded Tuesday at 9:00. */
async function readyDraft(as: As, companyId: Id<"companies">, key: string, body: Record<string, unknown> = {}, kind: "one_time" | "recurring" = "one_time") {
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
  const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
  const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: kind });
  const { revision } = await as.mutation(api.sales.saveDraft, {
    companyId,
    draftId,
    revision: 0,
    body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "deposit", depositCents: 5000 }, ...body },
  });
  return { customerId, propertyId, draftId, revision };
}

async function confirmedPlan(cadence: Record<string, unknown> = { kind: "every_2_weeks", weekday: 2 }) {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  const key = await publish(owner.as, owner.companyId, homeSpec({ modifiers: { ...homeSpec().modifiers, recurring: { enabled: true, options: [{ schedule: "every_14_days", discount: { kind: "percent", value: 10 } }] } } }));
  const deepKey = await publish(owner.as, owner.companyId, homeSpec({ name: "Deep clean", pricing: { method: "bed_bath", baseCents: 20000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 3000, perBathroomCents: 3000, perHalfBathCents: 1000, baseLaborMinutes: 200, perBedroomMinutes: 40, perBathroomMinutes: 40, perHalfBathMinutes: 20 } }));
  await dispatchCleaner(owner.as, owner.companyId, "Ana", { shareBps: null });
  await dispatchCleaner(owner.as, owner.companyId, "Bo", { shareBps: null });
  const { draftId, revision } = await readyDraft(owner.as, owner.companyId, key, { payment: { policy: "after_service" }, firstVisit: { mode: "different", service: { key: deepKey, input: { bedrooms: 3, bathrooms: 2 } } }, recurring: { cadence, billing: "monthly_consolidated" } }, "recurring");
  const { bookingId } = await owner.as.mutation(api.bookings.request, { companyId: owner.companyId, draftId, revision, sendLinks: false });
  await owner.as.mutation(api.bookings.confirmNow, { companyId: owner.companyId, bookingId });
  await settle(t);
  const booking = (await owner.as.query(api.bookings.get, { companyId: owner.companyId, bookingId })).booking;
  return { t, ...owner, planId: booking.planId!, bookingId };
}

type Cadence = { kind: "weekly"; weekdays: number[] } | { kind: "every_2_weeks" | "every_4_weeks"; weekday: number };
const falls = (cadence: Cadence, anchor: string, day: string) => {
  if (cadence.kind === "weekly") return cadence.weekdays.includes(weekday(day));
  const weeks = Math.round((weekStart(day) - weekStart(anchor)) / (7 * DAY));
  return weekday(day) === cadence.weekday && weeks % (cadence.kind === "every_2_weeks" ? 2 : 4) === 0;
};

describe("a Sales plan, in any order", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => vi.useRealTimers());

  it.each(SEEDS)("has a visit on exactly the days it should, and bills each one done once (seed %i)", async (seed) => {
    const next = random(seed);
    const pick = <V,>(from: readonly V[]): V | undefined => from[Math.floor(next() * from.length)];
    const { t, as, companyId, planId } = await confirmedPlan({ kind: "weekly", weekdays: [2] });
    const today = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
    const mine = { series: [{ from: "2027-03-02", cadence: { kind: "weekly", weekdays: [2] } as Cadence }], skipped: new Set<string>(), pause: null as { from: string; last?: string } | null, last: null as string | null };
    const due = (day: string) => {
      const run = [...mine.series].reverse().find((row) => row.from <= day);
      return Boolean(run) && falls(run!.cadence, run!.from, day) && !mine.skipped.has(day) && !(mine.last && day > mine.last) && !(mine.pause && day >= mine.pause.from && (!mine.pause.last || day <= mine.pause.last));
    };
    const read = () => t.run(async (ctx) => {
      const rows = await ctx.db.query("planVisits").withIndex("by_plan_date", (q) => q.eq("planId", planId)).collect();
      return Promise.all(rows.filter((row) => row.jobId).map(async (row) => ({ row, job: (await ctx.db.get(row.jobId!))! })));
    });
    const sweep = async () => { await t.mutation(internal.plans.sweep, {}); await settle(t); };
    const pass = async (days: number) => {
      for (let i = 0; i < days; i += 1) {
        const day = today();
        for (const { row, job } of await read()) if (row.date === day && job.status === "scheduled") await t.run((ctx) => ctx.db.patch(job._id, { status: "completed" }));
        vi.setSystemTime(Date.now() + DAY);
        if (i % 3 === 0 || i === days - 1) await sweep();
      }
    };
    const done: string[] = [];
    for (let n = 0; n < STEPS && !mine.last; n += 1) {
      const upcoming = (await read()).filter(({ row, job }) => row.date > today() && job.status === "scheduled" && row.state === "scheduled");
      const from = plus(today(), 1 + Math.floor(next() * 80));
      const roll = next();
      const go = async (name: string, work: () => Promise<unknown>, then: () => void) => {
        try { await work(); then(); done.push(name); } catch (error) {
          if ((error as { data?: unknown }).data === undefined) throw new Error(`FAULT at step ${n} (${name}), after ${done.slice(-6).join(" > ")}: ${String(error).slice(0, 500)}`);
        }
      };
      if (roll < 0.15) { const one = pick(upcoming); if (one) await go(`skip ${one.row.date}`, () => as.mutation(api.plans.skipVisit, { companyId, visitId: one.row._id, reason: "Away" }), () => mine.skipped.add(one.row.date)); }
      else if (roll < 0.25) { const one = pick(upcoming); if (one) await go(`client cancels ${one.row.date}`, () => as.mutation(api.jobs.cancel, { companyId, jobId: one.job._id, reason: "Client cancelled" }), () => mine.skipped.add(one.row.date)); }
      else if (roll < 0.43) {
        const last = next() < 0.7 ? plus(from, Math.floor(next() * 25)) : undefined;
        await go(`pause ${from} through ${last ?? "open"}`, () => as.mutation(api.plans.pause, { companyId, planId, from, ...(last ? { until: last } : {}), reason: "Away" }), () => {
          const now = mine.pause && (!mine.pause.last || mine.pause.last >= today()) ? mine.pause : null;
          mine.pause = now ? { from: now.from < from ? now.from : from, last: last && now.last ? (last > now.last ? last : now.last) : undefined } : { from, last };
        });
      } else if (roll < 0.53) await go("resume", () => as.mutation(api.plans.resume, { companyId, planId, from: today() }), () => { mine.pause = null; });
      else if (roll < 0.66) {
        const cadence = pick<Cadence>([{ kind: "weekly", weekdays: [2] }, { kind: "weekly", weekdays: [1, 4] }, { kind: "every_2_weeks", weekday: 2 }, { kind: "every_4_weeks", weekday: 3 }])!;
        await go(`change to ${JSON.stringify(cadence)} from ${from}`, () => as.mutation(api.plans.changeFuture, { companyId, planId, effectiveFrom: from, cadence, reason: "Asked" }), () => { mine.series = [...mine.series.filter((row) => row.from < from), { from, cadence }]; });
      } else if (roll < 0.68) await go(`end after ${from}`, () => as.mutation(api.plans.end, { companyId, planId, lastDate: from, reason: "Moving" }), () => { mine.last = from; });
      else { const days = 1 + Math.floor(next() * 12); await pass(days); done.push(`${days} days pass`); }
      await sweep();
      const where = `seed ${seed}, step ${n}, on ${today()}: ${done.slice(-14).join(" > ")}`;
      const booked = (await read()).filter(({ job }) => job.status === "scheduled").map(({ row }) => row.date).sort();
      const through = plus(today(), HORIZON);
      const wanted: string[] = [];
      for (let day = plus(today(), 1); day <= through; day = plus(day, 1)) if (due(day)) wanted.push(day);
      expect(booked.filter((day) => day > today() && day <= through), `${where}: the days booked aren't the days the client was told`).toEqual(wanted);
    }
    // Two months on, every visit done is billed once.
    await pass(35);
    vi.setSystemTime(Date.now() + 32 * DAY);
    await sweep();
    const finished = (await read()).filter(({ job, row }) => job.status === "completed" && row.date.slice(0, 7) < today().slice(0, 7)).map(({ job }) => job._id as string);
    const billed = (await t.run((ctx) => ctx.db.query("invoices").collect())).filter((invoice) => invoice.monthly?.planId === planId && invoice.status !== "void").flatMap((invoice) => invoice.coveredJobIds ?? []) as string[];
    for (const id of finished) expect(billed.filter((row) => row === id).length, `seed ${seed}: ${done.join(" > ")}: a visit done is on ${billed.filter((row) => row === id).length} monthly invoices`).toBe(1);
  }, 120_000);
});
