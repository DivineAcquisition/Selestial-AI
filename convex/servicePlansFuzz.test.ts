/**
 * @vitest-environment edge-runtime
 *
 * Recurring visits over months: skipped, paused, resumed, changed and ended in any order while days pass and visits are booked
 * ahead. A calendar kept here on its own says which days there should be a visit; the booked visits must be exactly those.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, runSteps, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { blankSpec, defaultModifiers, type Spec } from "./lib/services/spec";

const notice = { required: false, note: "" };
const DAY = 24 * 60 * 60 * 1000;
const address = (line1: string, postalCode = "78701") => ({ line1, city: "Austin", region: "TX", postalCode });

/** A home clean: $120 for 1 bed 1 bath, +$20 a bedroom; 10% off every 7 days; the first clean is 25% more and 50% longer. */
function homeSpec(): Spec {
  return {
    ...blankSpec("residential"),
    name: "Standard clean",
    summary: "A full clean.",
    included: [{ id: "counters", label: "Wipe kitchen counters", section: "Kitchen", requiresPhoto: false }],
    pricing: { method: "bed_bath", baseCents: 12000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 },
    modifiers: { ...defaultModifiers(), recurring: { enabled: true, options: [{ schedule: "every_7_days", discount: { kind: "percent", value: 10 } }] }, firstClean: { enabled: true, price: { kind: "percent", value: 25 }, timePercent: 50 } },
  };
}

async function setup() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  return { t, ...owner };
}
type As = Awaited<ReturnType<typeof setup>>["as"];

async function publish(as: As, companyId: Id<"companies">, spec: Spec) {
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec, origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  const change = await as.query(api.services.change, { companyId, changeId });
  await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  return serviceId;
}

async function client(as: As, companyId: Id<"companies">, name = "Dana Whitfield", kind: "home" | "short_term_rental" | "office" = "home") {
  const result = await as.mutation(api.clients.create, { companyId, type: "person", name, kind: kind === "office" ? "commercial" : kind, contact: { name, phone: "512-555-0100" }, property: { address: address("12 Elm St"), kind }, addAnyway: true });
  if (!result.created) throw new Error("not created");
  const profile = await as.query(api.clients.profile, { companyId, customerId: result.customerId });
  return { customerId: result.customerId, propertyId: profile.properties[0].id as Id<"properties"> };
}

async function weekly(as: As, companyId: Id<"companies">, start = true) {
  const serviceId = await publish(as, companyId, homeSpec());
  const where = await client(as, companyId);
  const created = await as.mutation(api.servicePlans.create, { companyId, ...where, serviceId, kind: "recurring", cadence: "every_7_days", startsOn: "2027-03-02", startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: { bedrooms: 2, bathrooms: 1 }, scopeNote: "Use the side door.", start });
  return { serviceId, ...where, planId: created.planId, created };
}


const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 40);
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const HORIZON = 28;
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const STEP: Record<string, number> = { every_7_days: 7, every_14_days: 14, every_28_days: 28 };

describe("recurring visits, in any order", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => vi.useRealTimers());

  it.each(SEEDS)("has a visit on exactly the days it should (seed %i)", async (seed) => {
    const next = random(seed);
    const pick = <V,>(from: readonly V[]): V | undefined => from[Math.floor(next() * from.length)];
    const { t, as, companyId } = await setup();
    const { planId } = await weekly(as, companyId);
    const today = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
    // The calendar as the client was told it.
    const mine = { start: "2027-03-02", cadence: "every_7_days", skipped: new Set<string>(), pauses: [] as { from: string; until?: string }[], end: null as string | null };
    const wanted = (from: string, through: string) => {
      const days: string[] = [];
      for (let day = mine.start; day <= through; day = plus(day, STEP[mine.cadence])) {
        if (day < from || mine.skipped.has(day) || (mine.end && day >= mine.end)) continue;
        if (mine.pauses.some((p) => day >= p.from && (!p.until || day < p.until))) continue;
        days.push(day);
      }
      return days;
    };
    const read = () => t.run(async (ctx) => ({ plan: (await ctx.db.get(planId))!, jobs: (await ctx.db.query("jobs").collect()).filter((job) => job.planId === planId) }));
    const done: string[] = [];
    for (let n = 0; n < STEPS && !mine.end; n += 1) {
      const now = await read();
      const upcoming = now.jobs.filter((job) => job.status === "scheduled" && (job.planDate ?? "") > today());
      const expectedRevision = now.plan.revision;
      const from = plus(today(), 1 + Math.floor(next() * 45));
      // A pause that is over holds nothing.
      mine.pauses = mine.pauses.filter((p) => !p.until || p.until > today());
      const roll = next();
      let what = "";
      const go = async (name: string, work: () => Promise<unknown>, then: () => void) => {
        what = name;
        try { await work(); then(); } catch (error) {
          if ((error as { data?: unknown }).data === undefined) throw new Error(`FAULT at step ${n} (${name}), after ${done.slice(-6).join(" > ")}: ${String(error).slice(0, 500)}`);
          what += " refused";
        }
      };
      const shown = async (until?: string) => (await as.query(api.servicePlans.affected, { companyId, planId, from, ...(until ? { until } : {}) })).visits.map((row) => row.id);
      if (roll < 0.18) { const job = pick(upcoming); if (job) await go(`skip ${job.planDate}`, () => as.mutation(api.servicePlans.skipVisit, { companyId, planId, expectedRevision, jobId: job._id }), () => mine.skipped.add(job.planDate!)); }
      else if (roll < 0.26) { const job = pick(upcoming); if (job) await go(`client cancels ${job.planDate}`, () => as.mutation(api.jobs.cancel, { companyId, jobId: job._id, reason: "Client cancelled" }), () => mine.skipped.add(job.planDate!)); }
      else if (roll < 0.44) { const until = next() < 0.75 ? plus(from, 3 + Math.floor(next() * 25)) : undefined; const jobs = await shown(until); await go(`pause ${from} to ${until ?? "open"}`, () => as.mutation(api.servicePlans.pause, { companyId, planId, expectedRevision, from, ...(until ? { until } : {}), shown: jobs }), () => {
        const now = mine.pauses[0];
        mine.pauses = [now ? { from: now.from < from ? now.from : from, until: until && now.until ? (until > now.until ? until : now.until) : undefined } : { from, until }];
        for (const job of upcoming) if (jobs.includes(job._id)) mine.skipped.add(job.planDate!);
      }); }
      else if (roll < 0.54) await go("resume", () => as.mutation(api.servicePlans.resume, { companyId, planId, expectedRevision }), () => { mine.pauses = []; });
      else if (roll < 0.66) {
        const cadence = pick(["every_7_days", "every_14_days", "every_28_days"] as const)!;
        const jobs = await shown();
        await go(`change to ${cadence} from ${from}`, () => as.mutation(api.servicePlans.changeSeries, { companyId, planId, expectedRevision, from, shown: jobs, cadence }), () => { if (cadence !== mine.cadence) { mine.start = from; mine.cadence = cadence; } });
      } else if (roll < 0.67) { const jobs = await shown(); await go(`end ${from}`, () => as.mutation(api.servicePlans.end, { companyId, planId, expectedRevision, from, shown: jobs, reason: "Random" }), () => { mine.end = from; }); }
      else {
        const days = 1 + Math.floor(next() * 12);
        what = `${days} days pass`;
        for (let i = 0; i < days; i += 1) { vi.setSystemTime(Date.now() + DAY); await t.mutation(internal.servicePlans.bookAll, {}); await runSteps(t, { "servicePlans:bookAll": internal.servicePlans.bookAll, "servicePlans:bookCompany": internal.servicePlans.bookCompany }); }
      }
      done.push(what || "nothing");
      await t.mutation(internal.servicePlans.bookAll, {});
      const after = await read();
      const where = `seed ${seed}, step ${n}, on ${today()}: ${done.filter((w) => w !== "nothing" && !w.endsWith("refused")).slice(-14).join(" > ")}`;
      const live = after.jobs.filter((job) => job.status !== "cancelled").map((job) => job.planDate!);
      expect(new Set(live).size, `${where}: two visits on one day`).toBe(live.length);
      const ahead = live.filter((day) => day > today()).sort();
      // A change from a later day starts the new series there; until then the old days stand, so they are only compared from it on.
      const since = [plus(today(), 1), mine.start].sort().pop()!;
      const through = plus(today(), HORIZON);
      expect(ahead.filter((day) => day >= since && day <= through), `${where}: the days booked aren't the days the client was told`).toEqual(wanted(since, through));
    }
  }, 120_000);
});
