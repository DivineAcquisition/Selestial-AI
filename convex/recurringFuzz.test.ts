/**
 * @vitest-environment edge-runtime
 *
 * Recurring kept beside both kinds of plan while an office works: visits skipped, cancelled, moved and finished, plans paused,
 * resumed, changed and ended, clients renamed, days passing, in an order only the seed knows. After every step the list must be
 * what it would be if it were made afresh, its totals the sum of its rows, and no plan may have two visits for one day.
 *
 * A failure names its seed and the steps before it. FUZZ_SEEDS=7 has it again; the seeds that ever failed are kept in SEEDS.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { client, clientsPlan, prepared, recurringEnv, salesPlan, settle, shop } from "../tests/recurringHarness";
import { seeded } from "../tests/recurringReference";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { totalsOf } from "./lib/recurring/project";

const SEEDS = (process.env.FUZZ_SEEDS ?? "1,2,3").split(",").map(Number);
const STEPS = Number(process.env.FUZZ_STEPS ?? 45);
const DAY = 86_400_000;
let restore: () => void;
beforeEach(() => void (restore = recurringEnv()));
afterEach(() => restore());
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

it.each(SEEDS)("the list stays true to the plans, whatever happens to them (seed %i)", async (seed) => {
  const next = seeded(seed);
  const pick = <V,>(from: readonly V[]): V | undefined => from[Math.floor(next() * from.length)];
  const s = await shop();
  const [dana, ravi] = [await client(s), await client(s, "Ravi Patel", "90 Oak Ave")];
  const service = [await clientsPlan(s, dana), await clientsPlan(s, ravi, { cadence: "every_14_days", startsOn: "2027-03-04" })];
  const sales = [await salesPlan(s, ravi, { billing: "monthly_consolidated" }), await salesPlan(s, dana, { cadence: { kind: "weekly", weekdays: [1, 4] }, startDate: "2027-03-04" })];
  await settle(s.t);
  await prepared(s);
  const { companyId, as, t } = s;
  const done: string[] = [];
  const today = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
  const read = () =>
    t.run(async (ctx) => ({
      jobs: await ctx.db.query("jobs").collect(),
      visits: await ctx.db.query("planVisits").collect(),
      service: await Promise.all(service.map(async (id) => (await ctx.db.get(id))!)),
      sales: await Promise.all(sales.map(async (id) => (await ctx.db.get(id))!)),
      rows: await ctx.db.query("recurringPlanIndex").collect(),
      issues: await ctx.db.query("recurringIssues").collect(),
      dirty: (await ctx.db.query("recurringDirty").collect()).length,
    }));
  const go = async (name: string, work: () => Promise<unknown>) => {
    try {
      await work();
      done.push(name);
    } catch (error) {
      if ((error as { data?: unknown }).data === undefined) throw new Error(`FAULT, seed ${seed}, ${name}, after ${done.slice(-8).join(" > ")}: ${String(error).slice(0, 400)}`);
    }
  };
  const facts = ({ _id, _creationTime, projectedAt, checkAt, ...row }: Doc<"recurringPlanIndex">) => row as Record<string, unknown>;

  for (let step = 0; step < STEPS; step += 1) {
    const now = await read();
    const coming = now.jobs.filter((job) => job.status === "scheduled" && job.startsAt > Date.now());
    const from = plus(today(), 1 + Math.floor(next() * 40));
    const until = next() < 0.6 ? plus(from, 2 + Math.floor(next() * 25)) : undefined;
    const plan = pick(now.service)!;
    const sold = pick(now.sales)!;
    const roll = next();
    const shown = async (upto?: string) => (await as.query(api.servicePlans.affected, { companyId, planId: plan._id, from, ...(upto ? { until: upto } : {}) })).visits.map((row) => row.id);
    if (roll < 0.1) {
      const job = pick(coming.filter((row) => row.planId === plan._id));
      if (job) await go(`skip ${job.planDate}`, () => as.mutation(api.servicePlans.skipVisit, { companyId, planId: plan._id, expectedRevision: plan.revision, jobId: job._id }));
    } else if (roll < 0.17) {
      const job = pick(coming);
      if (job) await go("cancel a visit", () => as.mutation(api.jobs.cancel, { companyId, jobId: job._id, reason: "Client cancelled" }));
    } else if (roll < 0.25) {
      const job = pick(coming);
      const by = (1 + Math.floor(next() * 3)) * DAY;
      if (job) await go("move a visit", () => as.mutation(api.jobs.reschedule, { companyId, jobId: job._id, startsAt: job.startsAt + by, endsAt: job.endsAt + by }));
    } else if (roll < 0.33) {
      const jobs = await shown(until);
      await go(`pause ${from}`, () => as.mutation(api.servicePlans.pause, { companyId, planId: plan._id, expectedRevision: plan.revision, from, ...(until ? { until } : {}), shown: jobs }));
    } else if (roll < 0.39) await go("resume", () => as.mutation(api.servicePlans.resume, { companyId, planId: plan._id, expectedRevision: plan.revision }));
    else if (roll < 0.46) {
      const jobs = await shown();
      await go(`change from ${from}`, () => as.mutation(api.servicePlans.changeSeries, { companyId, planId: plan._id, expectedRevision: plan.revision, from, shown: jobs, cadence: pick(["every_7_days", "every_14_days", "every_28_days"] as const)!, startTime: pick(["08:00", "10:00", "13:30"])! }));
    } else if (roll < 0.53) await go(`pause a Sales plan ${from}`, () => as.mutation(api.plans.pause, { companyId, planId: sold._id, from, ...(until ? { until } : {}), reason: "Away" }));
    else if (roll < 0.59) await go("resume a Sales plan", () => as.mutation(api.plans.resume, { companyId, planId: sold._id, from: today() }));
    else if (roll < 0.65) await go(`change a Sales plan from ${from}`, () => as.mutation(api.plans.changeFuture, { companyId, planId: sold._id, effectiveFrom: from, arrivalMinute: pick([480, 600, 780])!, cadence: pick([{ kind: "weekly", weekdays: [2] }, { kind: "every_2_weeks", weekday: 3 }, { kind: "monthly", dayOfMonth: 31 }] as const)! as never, reason: "Asked" }));
    else if (roll < 0.67) {
      const jobs = await shown();
      await go(`end ${from}`, () => as.mutation(api.servicePlans.end, { companyId, planId: plan._id, expectedRevision: plan.revision, from, shown: jobs, reason: "Moving" }));
    } else if (roll < 0.69) await go(`end a Sales plan ${from}`, () => as.mutation(api.plans.end, { companyId, planId: sold._id, lastDate: from, reason: "Moving" }));
    else if (roll < 0.74) {
      const who = pick([dana, ravi])!;
      const name = `Client ${step}`;
      await go("rename a client", async () => as.mutation(api.clients.update, { companyId, customerId: who.customerId, expectedRevision: (await t.run(async (ctx) => (await ctx.db.get(who.customerId))!.revision)) ?? 0, name } as never));
    } else {
      const days = 1 + Math.floor(next() * 9);
      for (let i = 0; i < days; i += 1) {
        for (const job of (await read()).jobs) if (job.status === "scheduled" && job.startsAt < Date.now()) await t.run((ctx) => ctx.db.patch(job._id, { status: "completed" }));
        vi.setSystemTime(Date.now() + DAY);
      }
      await t.mutation(internal.servicePlans.bookAll, {});
      await t.mutation(internal.plans.sweep, {});
      done.push(`${days} days pass`);
    }
    await settle(t);
    await t.mutation(internal.recurringSweep.sweep, {});
    await settle(t);

    const where = `seed ${seed}, step ${step}: ${done.slice(-10).join(" > ")}`;
    const seen = await read();
    expect(seen.dirty, `${where}: something is still waiting to be worked out`).toBe(0);
    expect(seen.rows.map((row) => row.ref).sort(), where).toEqual([...service.map((id) => `service:${id}`), ...sales.map((id) => `sales:${id}`)].sort());
    // Each visit says whose it is, and no plan has two for one day.
    const days = new Map<string, number>();
    for (const job of seen.jobs) {
      const visit = seen.visits.find((row) => row.jobId === job._id);
      const ref = job.planId ? `service:${job.planId}` : visit ? `sales:${visit.planId}` : null;
      expect(job.recurring?.ref ?? null, `${where}: a visit names the wrong plan`).toBe(ref);
      if (job.status !== "cancelled" && ref) days.set(`${ref} ${job.planDate ?? visit!.date}`, (days.get(`${ref} ${job.planDate ?? visit!.date}`) ?? 0) + 1);
    }
    expect([...days].filter(([, count]) => count > 1), `${where}: two visits for one day`).toEqual([]);
    // Made again from nothing, every row is the same.
    const fresh = await t.run(async (ctx) => {
      for (const row of await ctx.db.query("recurringPlanIndex").collect()) await ctx.scheduler.runAfter(0, internal.recurringSweep.refresh, { ref: row.ref });
    }).then(() => settle(t)).then(read);
    for (const row of seen.rows) expect(facts(fresh.rows.find((one) => one.ref === row.ref)!), `${where}: ${row.ref} was out of date`).toEqual(facts(row));
    const key = (row: Doc<"recurringIssues">) => `${row.ref} ${row.key} ${row.status}`;
    expect(fresh.issues.map(key).sort(), `${where}: issues changed by looking again`).toEqual(seen.issues.map(key).sort());
    // The company's totals are the rows added up here.
    const totals = await t.run((ctx) => totalsOf(ctx, companyId));
    const live = (state: string) => seen.rows.filter((row) => row.state === state).length;
    expect({ running: totals.running, paused: totals.paused, pending: totals.pending, ended: totals.ended, attention: totals.attention }, where).toEqual({ running: live("running"), paused: live("paused"), pending: live("pending"), ended: live("ended"), attention: seen.rows.filter((row) => row.attention).length });
  }
  expect(done.length).toBeGreaterThan(STEPS / 3);
  void (null as Id<"companies"> | null);
}, 120_000);
