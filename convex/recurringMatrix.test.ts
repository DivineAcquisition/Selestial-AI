/**
 * @vitest-environment edge-runtime
 *
 * What each way of selling a repeating clean does with money, one row for each (docs/recurring/05-money.md, "What is billed,
 * when and how"): how often × by the visit or the month × what asks for it. Each is set up as the office sets it up, a visit is
 * done and a month begins, and what exists then is what the row says. What can't be agreed there is refused, in words.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refusal } from "../tests/harness";
import { packageSpec } from "../tests/offerHarness";
import { client, jobsOf, recurringEnv, salesPlan, settle, shop } from "../tests/recurringHarness";
import { visitDays } from "../tests/recurringReference";
import { api, internal } from "./_generated/api";
import type { Schedule } from "./lib/services/spec";

vi.setConfig({ testTimeout: 60_000 });
let restore: () => void;
beforeEach(() => void (restore = recurringEnv()));
afterEach(() => restore());

const SCHEDULES: Schedule[] = ["every_7_days", "every_14_days", "every_28_days", "twice_per_month", "once_per_month"];
const COLLECT = ["link", "draft", "by_hand"] as const;
/** What a finished first visit and the start of the second month leave behind. */
const ROWS: { priced: "visit" | "month"; collect: (typeof COLLECT)[number]; basis: string; visit: string[]; month: string[] }[] = [
  { priced: "visit", collect: "link", basis: "per_visit", visit: ["open"], month: [] },
  { priced: "visit", collect: "draft", basis: "by_hand", visit: [], month: [] },
  { priced: "visit", collect: "by_hand", basis: "by_hand", visit: [], month: [] },
  { priced: "month", collect: "link", basis: "monthly_fee", visit: [], month: ["open", "open"] },
  { priced: "month", collect: "draft", basis: "monthly_fee", visit: [], month: ["draft", "draft"] },
];

async function setUp(priced: "visit" | "month", cadence: Schedule, collect: string) {
  const s = priced === "month" ? await shop(undefined, "owner-a", "Alpha Cleaning", packageSpec({ monthlyCents: 39_900, schedule: cadence, includedVisits: 2 })) : await shop();
  const where = await client(s);
  const saved = await s.as.mutation(api.recurringEnroll.save, { companyId: s.companyId, step: 4, ...where, serviceId: s.serviceId, cadence, startsOn: "2027-03-02", startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: priced === "month" ? {} : { bedrooms: 2, bathrooms: 1 }, collect: collect as "link" });
  const look = await s.as.query(api.recurringEnroll.get, { companyId: s.companyId, draftId: saved.draftId });
  const start = async () => {
    await s.as.mutation(api.recurringEnroll.review, { companyId: s.companyId, draftId: saved.draftId, hash: look.hash });
    const made = await s.as.mutation(api.recurringEnroll.start, { companyId: s.companyId, draftId: saved.draftId, hash: look.hash });
    await settle(s.t);
    return `service:${made.planId}`;
  };
  return { s, where, look, start };
}

describe.each(ROWS)("sold by the $priced, $collect", (row) => {
  it.each(SCHEDULES)("%s", async (cadence) => {
    const { s, look, start } = await setUp(row.priced, cadence, row.collect);
    expect(look.work.stops).toEqual([]);
    expect(look.work.billing).toMatchObject({ basis: row.basis, todayCents: 0 });
    const ref = await start();
    const first = (await jobsOf(s, ref))[0]!;
    const cents = first.priceCents!;
    expect(first.planDate).toBe("2027-03-02");
    vi.setSystemTime(Date.UTC(2027, 2, 2, 20));
    await s.t.mutation(internal.servicePlans.billMonths, {});
    await settle(s.t);
    await s.t.run((ctx) => ctx.db.patch(first._id, { status: "in_progress", completionReportedAt: Date.now() }));
    await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId: first._id, decision: "close" });
    await settle(s.t);
    await s.t.mutation(internal.financeAutopay.sweep, { before: Date.now() + 86_400_000 });
    await settle(s.t);
    vi.setSystemTime(Date.UTC(2027, 3, 2, 20));
    for (let i = 0; i < 3; i += 1) await s.t.mutation(internal.servicePlans.billMonths, {});
    await settle(s.t);
    const rows = await s.t.run((ctx) => ctx.db.query("invoices").collect());
    const visits = rows.filter((one) => one.jobId);
    const months = rows.filter((one) => one.servicePlan?.month);
    expect(visits.map((one) => one.status)).toEqual(row.visit);
    expect(visits.map((one) => one.totals.totalCents)).toEqual(row.visit.map(() => cents));
    expect(months.map((one) => one.status)).toEqual(row.month);
    expect(months.map((one) => [one.servicePlan!.month!.from, one.totals.totalCents])).toEqual(row.month.map((_, i) => [["2027-03-02", "2027-04-02"][i], 39_900]));
    expect(rows).toHaveLength(visits.length + months.length);
    // Nobody agreed to a card being charged, so none was, and none was asked for.
    expect(await s.t.run(async (ctx) => [(await ctx.db.query("payments").collect()).length, (await ctx.db.query("paymentAuthorizations").collect()).length])).toEqual([0, 0]);
    const plan = await s.as.query(api.recurring.plan, { companyId: s.companyId, ref });
    expect(plan.basis).toBe(row.basis);
  });
});

describe("What is refused", () => {
  it("a monthly price billed by hand, a monthly price on another schedule, and a card the client never agreed to", async () => {
    expect((await setUp("month", "twice_per_month", "by_hand")).look.work.stops.join(" ")).toMatch(/billed each month/);
    const s = await shop(undefined, "owner-b", "Beta", packageSpec({ monthlyCents: 39_900, schedule: "twice_per_month", includedVisits: 2 }));
    const where = await client(s);
    const base = { companyId: s.companyId, step: 4, ...where, serviceId: s.serviceId, startsOn: "2027-03-02", startTime: "10:00", quoteInput: {} };
    const saved = await s.as.mutation(api.recurringEnroll.save, { ...base, cadence: "every_7_days", collect: "link" });
    const look = await s.as.query(api.recurringEnroll.get, { companyId: s.companyId, draftId: saved.draftId });
    expect(look.work.stops.length).toBeGreaterThan(0);
    expect(await refusal(s.as.mutation(api.recurringEnroll.review, { companyId: s.companyId, draftId: saved.draftId, hash: look.hash }))).toBeTruthy();
    await expect(s.as.mutation(api.recurringEnroll.save, { ...base, cadence: "twice_per_month", collect: "card" } as never)).rejects.toThrow();
  });

  it("says a year is the visits the calendar has, or twelve fees", async () => {
    for (const cadence of SCHEDULES) {
      const { look } = await setUp("visit", cadence, "link");
      const rule = { every_7_days: { every: 7 }, every_14_days: { every: 14 }, every_28_days: { every: 28 }, twice_per_month: { monthDays: [2, 16] }, once_per_month: { monthDays: [2] } }[cadence];
      const count = visitDays(rule, "2027-03-02", "2028-02-29").length;
      expect([cadence, look.work.yearVisits]).toEqual([cadence, count]);
      expect(look.work.yearCents).toBe(look.work.price!.visitCents! * (count - 1) + (look.work.price!.firstCents ?? look.work.price!.visitCents!));
    }
    expect((await setUp("month", "twice_per_month", "link")).look.work.yearCents).toBe(478_800);
  });
});

describe("Plans sold in Sales", () => {
  it.each([["per_visit", "per_visit", 0], ["monthly_consolidated", "month_of_visits", 1]] as const)("%s", async (billing, basis, drafts) => {
    const s = await shop();
    const ref = `sales:${await salesPlan(s, await client(s), { billing, cents: 18_500 })}`;
    await settle(s.t);
    for (const job of (await jobsOf(s, ref)).slice(0, 2)) await s.t.run((ctx) => ctx.db.patch(job._id, { status: "completed" }));
    vi.setSystemTime(Date.UTC(2027, 3, 1, 12));
    await s.t.mutation(internal.plans.sweep, {});
    await settle(s.t);
    const rows = await s.t.run((ctx) => ctx.db.query("invoices").collect());
    expect(rows.map((row) => [row.status, row.totals.totalCents])).toEqual(Array.from({ length: drafts }, () => ["draft", 37_000]));
    await s.t.mutation(internal.recurringSweep.refresh, { ref });
    expect((await s.as.query(api.recurring.plan, { companyId: s.companyId, ref })).basis).toBe(basis);
  });
});
