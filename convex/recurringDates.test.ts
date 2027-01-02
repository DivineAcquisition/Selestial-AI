/**
 * @vitest-environment edge-runtime
 *
 * More than two years of visits, booked the way the schedule books them, against a calendar that shares no code with the app
 * (tests/recurringReference.ts): every cadence of both kinds of plan, through February 29, short months, both clock changes in
 * each year and the turn of each year. Each visit must be on its day, once, at the same time on the wall.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { client, clientsPlan, jobsOf, recurringEnv, salesPlan, settle, shop, type Shop } from "../tests/recurringHarness";
import { visitDays, wall, type Rule } from "../tests/recurringReference";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { Cadence } from "./lib/sales/cadence";
import type { Schedule } from "./lib/services/spec";

vi.setConfig({ testTimeout: 120_000 });
let restore: () => void;
// December 1, 2027: two years and a bit on holds February 29, 2028, four clock changes and two new years.
beforeEach(() => void (restore = recurringEnv(Date.UTC(2027, 11, 1, 12))));
afterEach(() => restore());
const DAY = 86_400_000;
const LAST = "2030-01-31";
const zoneOf = (s: Shop) => s.t.run(async (ctx) => (await ctx.db.get(s.companyId))!.timezone);

async function run(s: Shop, until: string, stepDays: number) {
  for (let at = Date.now(); at <= Date.parse(`${until}T18:00:00Z`); at += stepDays * DAY) {
    vi.setSystemTime(at);
    await s.t.mutation(internal.servicePlans.bookAll, {});
    await s.t.mutation(internal.plans.sweep, {});
    await settle(s.t);
  }
}

const CLIENTS: [Schedule, string, Rule][] = [
  ["every_7_days", "2027-12-02", { every: 7 }],
  ["every_14_days", "2027-12-06", { every: 14 }],
  ["every_28_days", "2027-12-07", { every: 28 }],
  ["once_per_month", "2027-12-31", { monthDays: [31] }],
  ["once_per_month", "2027-12-30", { monthDays: [30] }],
  ["twice_per_month", "2027-12-02", { monthDays: [2, 16] }],
];
const SALES: [Cadence, string, Rule][] = [
  [{ kind: "weekly", weekdays: [1, 2, 3, 4, 5] }, "2027-12-02", { weekdays: [1, 2, 3, 4, 5], everyWeeks: 1 }],
  [{ kind: "every_2_weeks", weekday: 4 }, "2027-12-02", { weekdays: [4], everyWeeks: 2 }],
  [{ kind: "every_4_weeks", weekday: 1 }, "2027-12-06", { weekdays: [1], everyWeeks: 4 }],
  [{ kind: "monthly", dayOfMonth: 31 }, "2027-12-31", { monthDays: [31] }],
  [{ kind: "monthly", dayOfMonth: 0 }, "2027-12-31", { monthDays: [31] }],
  [{ kind: "twice_monthly", days: [15, 29] }, "2027-12-15", { monthDays: [15, 29] }],
];

const check = async (s: Shop, ref: string, rule: Rule, start: string, time: string, cents: number) => {
  const zone = await zoneOf(s);
  const jobs = (await jobsOf(s, ref)).map((job) => ({ ...wall(job.startsAt, zone), cents: job.priceCents }));
  const wanted = visitDays(rule, start, LAST);
  expect(jobs.map((job) => job.day).filter((day) => day <= LAST)).toEqual(wanted);
  expect(new Set(jobs.map((job) => job.time))).toEqual(new Set([time]));
  expect(new Set(jobs.map((job) => job.cents))).toEqual(new Set([cents]));
  return wanted;
};

describe("Over two years, each visit is on its day at its time", () => {
  it.each(CLIENTS)("a Clients plan %s from %s", async (cadence, startsOn, rule) => {
    const s = await shop();
    const ref = `service:${await clientsPlan(s, await client(s), { cadence, startsOn })}`;
    await run(s, LAST, 14);
    await check(s, ref, rule, startsOn, "10:00", 14_000);
  });

  it.each(SALES)("a Sales plan %o from %s", async (cadence, startDate, rule) => {
    const s = await shop();
    const ref = `sales:${await salesPlan(s, await client(s), { cadence, startDate })}`;
    await run(s, LAST, 28);
    await check(s, ref, rule, startDate, "09:00", 18_000);
  });

  it("books nothing twice however often the steps run, and the same days when they run late", async () => {
    const s = await shop();
    const often = `service:${await clientsPlan(s, await client(s), { cadence: "every_14_days", startsOn: "2027-12-06" })}`;
    for (let i = 0; i < 5; i += 1) await Promise.all([s.t.mutation(internal.servicePlans.bookAll, {}), s.t.mutation(internal.servicePlans.bookOne, { planId: often.slice(8) as Id<"servicePlans"> })]);
    await settle(s.t);
    // Nothing runs for three weeks, then it all does.
    vi.setSystemTime(Date.now() + 21 * DAY);
    await run(s, "2028-06-30", 21);
    const zone = await zoneOf(s);
    const days = (await jobsOf(s, often)).map((job) => wall(job.startsAt, zone).day).filter((day) => day <= "2028-06-30");
    expect(days).toEqual(visitDays({ every: 14 }, "2027-12-06", "2028-06-30"));
  });
});

describe("Words that sound alike are different plans", () => {
  it("every 4 weeks is 13 visits a year and monthly is 12; every 14 days is 26 and twice a month is 24", () => {
    const year = (rule: Rule) => visitDays(rule, "2028-01-03", "2028-12-31").length;
    expect([year({ every: 28 }), year({ monthDays: [3] }), year({ every: 14 }), year({ monthDays: [3, 17] })]).toEqual([13, 12, 26, 24]);
  });

  it("shows each by its own name and year", async () => {
    const s = await shop();
    const where = await client(s);
    const look = async (cadence: Schedule) => {
      const planId = await clientsPlan(s, where, { cadence, startsOn: "2027-12-06" });
      await settle(s.t);
      return (await s.as.query(api.recurring.plan, { companyId: s.companyId, ref: `service:${planId}` })).frequency;
    };
    const words = [await look("every_28_days"), await look("once_per_month"), await look("every_14_days"), await look("twice_per_month")];
    expect(new Set(words).size).toBe(4);
  });
});
