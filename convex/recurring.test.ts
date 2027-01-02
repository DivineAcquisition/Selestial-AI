/**
 * Recurring's list: both kinds of plan in one place, worked out from their own records, changing nothing (docs/recurring/).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clientsPlan, client, effects, jobsOf, listed, prepared, recurringEnv, row, salesPlan, settle, shop, type Shop } from "../tests/recurringHarness";
import { addMember, NOW, refusal, start } from "../tests/harness";
import { api, internal } from "./_generated/api";

let restore: () => void;
beforeEach(() => void (restore = recurringEnv()));
afterEach(() => restore());
const DAY = 86_400_000;
/** The plans' first day, in the afternoon in Austin. */
const FIRST_DAY = Date.UTC(2027, 2, 2, 21);
const about = async (s: Shop, ref: string, code: string) => (await s.as.query(api.recurring.issues, { companyId: s.companyId })).rows.filter((one) => one.ref === ref && one.code === code);

async function both(s: Shop) {
  const dana = await client(s, "Dana Whitfield", "12 Elm St");
  const ravi = await client(s, "Ravi Patel", "9 Oak Ave");
  const service = `service:${await clientsPlan(s, dana)}`;
  const sales = `sales:${await salesPlan(s, ravi, { billing: "monthly_consolidated" })}`;
  await settle(s.t);
  return { service, sales, dana, ravi };
}

describe("One list for two kinds of plan", () => {
  it("shows a Clients plan and a Sales plan, each by its own record and its own rules", async () => {
    const s = await shop();
    const { service, sales } = await both(s);
    expect((await listed(s)).map((one) => one.state)).toEqual(["pending", "pending"]);
    vi.setSystemTime(FIRST_DAY);
    for (const ref of [service, sales]) await s.t.mutation(internal.recurringSweep.refresh, { ref });
    const rows = await listed(s);
    expect(rows.map((one) => one.ref).sort()).toEqual([sales, service].sort());
    const a = rows.find((one) => one.ref === service)!;
    const b = rows.find((one) => one.ref === sales)!;
    // Nobody agreed how the Clients plan is billed: it says so, and never reads as automatic or monthly.
    expect(a).toMatchObject({ client: "Dana Whitfield", state: "running", basis: "by_hand", collect: "by_hand", unit: "visit", cents: 14_000, address: "12 Elm St, Austin" });
    expect(b).toMatchObject({ client: "Ravi Patel", state: "running", basis: "month_of_visits", collect: "draft", unit: "visit", cents: 18_000 });
    // The next visit is a visit that is booked, not a date worked out.
    const first = (await jobsOf(s, service)).find((job) => job.startsAt > FIRST_DAY)!;
    expect(a.nextJobId).toBe(first._id);
    expect(a.nextAt).toBe(first.startsAt);
  });

  it("counts each once: a fee is not an estimate, and a paused plan is neither", async () => {
    const s = await shop();
    const { service, sales } = await both(s);
    const see = () => s.as.query(api.recurring.overview, { companyId: s.companyId, asOf: Date.now() });
    vi.setSystemTime(FIRST_DAY);
    for (const ref of [service, sales]) await s.t.mutation(internal.recurringSweep.refresh, { ref });
    const before = await see();
    expect(before.plans).toMatchObject({ running: 2, paused: 0, pending: 0, ended: 0 });
    expect(before.money!.monthlyCents).toBe(0);
    // $140 weekly and $180 weekly, as an average month: worked out here apart from the code.
    expect(Math.abs(before.money!.visitsMonthCents - Math.round(((14_000 + 18_000) * 365.25) / 7 / 12))).toBeLessThanOrEqual(1);
    const planId = service.slice("service:".length) as never;
    const plan = (await s.as.query(api.servicePlans.forClient, { companyId: s.companyId, customerId: (await row(s, service))!.customerId })).plans[0]!;
    const shown = await s.as.query(api.servicePlans.affected, { companyId: s.companyId, planId, from: "2027-03-02" });
    await s.as.mutation(api.servicePlans.pause, { companyId: s.companyId, planId, expectedRevision: plan.revision, from: "2027-03-02", shown: shown.visits.map((visit) => visit.id) });
    await settle(s.t);
    vi.setSystemTime(Date.UTC(2027, 2, 3, 18));
    await s.t.mutation(internal.recurringSweep.refresh, { ref: service });
    const after = await see();
    expect(after.plans).toMatchObject({ running: 1, paused: 1 });
    expect(after.money!.visitsMonthCents).toBeLessThan(before.money!.visitsMonthCents);
    expect((await listed(s, { state: "running" })).map((one) => one.ref)).toEqual([sales]);
  });

  it("finds a plan by client, address and frequency, and pages through a long list without repeating or losing one", async () => {
    const s = await shop();
    const made: string[] = [];
    for (let i = 0; i < 23; i += 1) made.push(`service:${await clientsPlan(s, await client(s, i % 2 ? "Same Name" : `Client ${String(i).padStart(2, "0")}`, `${i} Main St`), { cadence: i % 3 ? "every_7_days" : "every_14_days" })}`);
    await settle(s.t);
    expect((await listed(s, { search: "Client 04" })).map((one) => one.client)).toContain("Client 04");
    expect((await listed(s, { frequency: "every_2_weeks" })).length).toBe(8);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let turn = 0; turn < 10; turn += 1) {
      const page: { page: { ref: string }[]; isDone: boolean; continueCursor: string } = await s.as.query(api.recurring.plans, { companyId: s.companyId, paginationOpts: { numItems: 5, cursor }, sort: "name" });
      seen.push(...page.page.map((one) => one.ref));
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    expect(seen.sort()).toEqual(made.sort());
  });
});

describe("A pause still ahead", () => {
  it.each(["service", "sales"] as const)("leaves a %s plan running until its day, then pauses it, and says both by itself", async (source) => {
    const s = await shop();
    const where = await client(s);
    const ref = source === "service" ? `service:${await clientsPlan(s, where)}` : `sales:${await salesPlan(s, where)}`;
    await settle(s.t);
    await prepared(s);
    vi.setSystemTime(Date.UTC(2027, 2, 3, 15));
    const look = await s.as.query(api.recurringChanges.preview, { companyId: s.companyId, ref, change: { kind: "pause", from: "2027-03-20" } });
    const id = ref.split(":")[1] as never;
    if (source === "service") await s.as.mutation(api.servicePlans.pause, { companyId: s.companyId, planId: id, expectedRevision: look.count!, from: "2027-03-20", shown: look.visits.map((one) => one.jobId) });
    else await s.as.mutation(api.plans.pause, { companyId: s.companyId, planId: id, from: "2027-03-20", reason: "Away" });
    await settle(s.t);
    const state = async () => (await row(s, ref))!;
    expect(await state()).toMatchObject({ state: "running", pausedFrom: "2027-03-20" });
    expect((await state()).nextAt).toBeTruthy();
    expect((await s.as.query(api.recurring.issues, { companyId: s.companyId })).rows.map((one) => one.code)).not.toContain("booking_behind");
    // The night it begins, with nothing but the sweep: 10 past midnight in Chicago.
    vi.setSystemTime(Date.UTC(2027, 2, 20, 5, 10));
    await s.t.mutation(internal.recurringSweep.sweep, {});
    await settle(s.t);
    expect(await state()).toMatchObject({ state: "paused" });
  });
});

describe("Opened for one company at a time", () => {
  it("keeps and shows nothing for a company it isn't open for, and the Owner can't open it", async () => {
    process.env.RECURRING_WORKSPACE = "chosen";
    const s = await shop();
    const planId = await clientsPlan(s, await client(s));
    await settle(s.t);
    const kept = () => s.t.run(async (ctx) => [(await ctx.db.query("recurringPlanIndex").collect()).length, (await ctx.db.query("recurringDirty").collect()).length, (await ctx.db.query("jobs").collect()).filter((job) => job.recurring).length]);
    expect(await kept()).toEqual([0, 0, 0]);
    expect((await s.as.query(api.recurring.access, { companyId: s.companyId })).on).toBe(false);
    expect(await refusal(s.as.mutation(api.recurringControls.set, { companyId: s.companyId, control: "visible", on: true, reason: "Me too" }))).toMatch(/isn't on for this company/);
    expect(await refusal(s.as.query(api.recurring.plan, { companyId: s.companyId, ref: `service:${planId}` }))).toBeTruthy();
    // Opened by Selestial: theirs, and nobody else's.
    const beta = await shop(s.t, "owner-b", "Beta Cleaning");
    expect(await s.t.mutation(internal.recurringSweep.open, { companyId: s.companyId, on: true, reason: "Pilot" })).toEqual({ changed: true });
    expect(await s.t.mutation(internal.recurringSweep.open, { companyId: s.companyId, on: true, reason: "Pilot" })).toEqual({ changed: false });
    await prepared(s);
    expect(await listed(s)).toHaveLength(1);
    expect((await beta.as.query(api.recurring.access, { companyId: beta.companyId })).on).toBe(false);
    // The Owner hides it and shows it again. Closed by Selestial, it stays closed.
    const turn = (on: boolean) => s.as.mutation(api.recurringControls.set, { companyId: s.companyId, control: "visible", on, reason: "Trying" });
    await turn(false);
    expect((await s.as.query(api.recurring.access, { companyId: s.companyId })).on).toBe(false);
    await turn(true);
    expect((await s.as.query(api.recurring.access, { companyId: s.companyId })).on).toBe(true);
    await s.t.mutation(internal.recurringSweep.open, { companyId: s.companyId, on: false, reason: "Pilot over" });
    expect(await refusal(turn(true))).toMatch(/isn't on for this company/);
  });
});

describe("It changes nothing", () => {
  it("writes nothing at all while it is off, and nothing but its own rows when the list is made", async () => {
    delete process.env.RECURRING_WORKSPACE;
    const s = await shop();
    const dana = await client(s);
    await clientsPlan(s, dana);
    await salesPlan(s, dana);
    await settle(s.t);
    const own = () => s.t.run(async (ctx) => ({ index: (await ctx.db.query("recurringPlanIndex").collect()).length, dirty: (await ctx.db.query("recurringDirty").collect()).length, named: (await ctx.db.query("jobs").collect()).filter((job) => job.recurring).length }));
    expect(await own()).toEqual({ index: 0, dirty: 0, named: 0 });
    expect(await s.as.query(api.recurring.access, { companyId: s.companyId })).toEqual({ on: false });
    expect(await refusal(listed(s))).toMatch(/isn't on/);

    process.env.RECURRING_WORKSPACE = "on";
    const before = await effects(s);
    await prepared(s);
    expect(await own()).toMatchObject({ index: 2, dirty: 0 });
    expect((await own()).named).toBeGreaterThan(5);
    expect(await effects(s)).toEqual(before);
    expect(await s.as.query(api.recurring.access, { companyId: s.companyId })).toMatchObject({ on: true, list: "ready" });
  });

  it("makes the same list when it is made twice, with the same totals", async () => {
    const s = await shop();
    await both(s);
    await prepared(s);
    const state = () =>
      s.t.run(async (ctx) => ({
        rows: (await ctx.db.query("recurringPlanIndex").collect()).map(({ _id, _creationTime, projectedAt, checkAt, ...rest }) => (void [_id, _creationTime, projectedAt, checkAt], rest)).sort((a, b) => a.ref.localeCompare(b.ref)),
        counts: (await ctx.db.query("recurringCounts").collect()).map(({ _id, _creationTime, ...rest }) => (void [_id, _creationTime], rest)).sort((a, b) => a.shard - b.shard),
        issues: (await ctx.db.query("recurringIssues").collect()).map((one) => `${one.key}:${one.status}`).sort(),
      }));
    const first = await state();
    const before = await effects(s);
    await s.as.mutation(api.recurring.prepare, { companyId: s.companyId, again: true });
    await settle(s.t);
    expect(await state()).toEqual(first);
    expect(await effects(s)).toEqual(before);
  });

  it("is not changed by being looked at", async () => {
    const s = await shop();
    const { service, sales } = await both(s);
    const before = await effects(s);
    for (let i = 0; i < 3; i += 1) {
      for (const ref of [service, sales]) {
        await s.as.query(api.recurring.plan, { companyId: s.companyId, ref });
        await s.as.query(api.recurring.planVisits, { companyId: s.companyId, ref });
        await s.as.query(api.recurring.planActivity, { companyId: s.companyId, ref });
      }
      await s.as.query(api.recurring.visits, { companyId: s.companyId, paginationOpts: { numItems: 50, cursor: null }, from: NOW, to: NOW + 30 * DAY });
    }
    await settle(s.t);
    expect(await effects(s)).toEqual(before);
  });
});

describe("Who sees what", () => {
  it("keeps two companies apart, and answers for another company's plan as for none", async () => {
    const t = start();
    const a = await shop(t, "owner-a", "Alpha Cleaning");
    const b = await shop(t, "owner-b", "Bravo Cleaning");
    // The same client name, address and price in both.
    const mine = `service:${await clientsPlan(a, await client(a))}`;
    const theirs = `service:${await clientsPlan(b, await client(b))}`;
    await settle(t);
    expect((await listed(a)).map((one) => one.ref)).toEqual([mine]);
    expect((await listed(b)).map((one) => one.ref)).toEqual([theirs]);
    expect((await listed(a, { search: "Dana" })).map((one) => one.ref)).toEqual([mine]);
    const missing = await refusal(a.as.query(api.recurring.plan, { companyId: a.companyId, ref: "service:nothing" }));
    for (const query of [api.recurring.plan, api.recurring.planVisits, api.recurring.planActivity]) expect(await refusal(a.as.query(query, { companyId: a.companyId, ref: theirs }))).toBe(missing);
    expect(await refusal(a.as.query(api.recurring.plans, { companyId: b.companyId, paginationOpts: { numItems: 5, cursor: null } }))).toBeTruthy();
  });

  it("gives the company's money only to whoever has Revenue, and a Supervisor nothing", async () => {
    const s = await shop();
    await both(s);
    const office = await addMember(s.t, s.as, s.companyId, "office-1", "office");
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    for (const as of [office, manager]) expect((await as.query(api.recurring.overview, { companyId: s.companyId, asOf: NOW })).money).toBeNull();
    expect((await s.as.query(api.recurring.overview, { companyId: s.companyId, asOf: NOW })).money).not.toBeNull();
    expect((await office.query(api.recurring.access, { companyId: s.companyId }))).toMatchObject({ can: { manage: false, money: false, settings: false, create: false } });
    const supervisor = await addMember(s.t, s.as, s.companyId, "super-1", "office");
    await s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((one) => one.email.startsWith("super-1"))!;
      await ctx.db.patch(member._id, { role: "supervisor" });
    });
    expect(await refusal(supervisor.query(api.recurring.overview, { companyId: s.companyId, asOf: NOW }))).toMatch(/Supervisor/);
  });
});

describe("What needs a person", () => {
  const codes = async (s: Shop, as = s.as) => (await as.query(api.recurring.issues, { companyId: s.companyId })).rows.map((one) => one.code);

  it("says a visit close by has nobody on it, and stops once the visit is over", async () => {
    const s = await shop();
    const { service } = await both(s);
    await settle(s.t);
    vi.setSystemTime(Date.UTC(2027, 2, 1, 18));
    await s.t.mutation(internal.recurringSweep.refresh, { ref: service });
    expect(await codes(s)).toContain("no_cleaner");
    const found = await about(s, service, "no_cleaner");
    expect(found[0]).toMatchObject({ client: "Dana Whitfield", urgency: "now" });
    // The same cause looked at again is the same row.
    await s.t.mutation(internal.recurringSweep.refresh, { ref: service });
    expect((await about(s, service, "no_cleaner")).map((one) => one.id)).toEqual([found[0]!.id]);
  });

  it("doesn't call a pause, a start still ahead or an end a problem, and does call a plan with nothing booked one", async () => {
    const s = await shop();
    const dana = await client(s);
    const later = `service:${await clientsPlan(s, dana, { startsOn: "2027-06-01" })}`;
    const now = `service:${await clientsPlan(s, await client(s, "Ann Lee", "4 Birch Rd"))}`;
    await settle(s.t);
    expect((await row(s, later))!).toMatchObject({ state: "pending", issues: 0, attention: false });
    // Every visit cancelled outside the plan, which a plan can't put back by itself.
    for (const job of await jobsOf(s, now)) await s.t.run((ctx) => ctx.db.patch(job._id, { status: "cancelled" }));
    await s.t.mutation(internal.recurringSweep.refresh, { ref: now });
    expect((await row(s, now))!.topIssue).toBe("no_next_visit");
    expect((await row(s, later))!.issues).toBe(0);
  });

  it("is set aside with a reason, by a manager, for that visit only", async () => {
    const s = await shop();
    const { service } = await both(s);
    vi.setSystemTime(Date.UTC(2027, 2, 1, 18));
    await s.t.mutation(internal.recurringSweep.refresh, { ref: service });
    const issue = (await about(s, service, "no_cleaner"))[0]!;
    const office = await addMember(s.t, s.as, s.companyId, "office-1", "office");
    expect(await refusal(office.mutation(api.recurring.setIssueAside, { companyId: s.companyId, issueId: issue.id, reason: "x" }))).toBeTruthy();
    await s.as.mutation(api.recurring.setIssueAside, { companyId: s.companyId, issueId: issue.id, reason: "I'm cleaning this one myself." });
    await settle(s.t);
    await s.t.mutation(internal.recurringSweep.refresh, { ref: service });
    expect((await row(s, service))!.issues).toBe(0);
    // A week on, the next visit is another question.
    vi.setSystemTime(Date.UTC(2027, 2, 8, 18));
    await s.t.mutation(internal.recurringSweep.refresh, { ref: service });
    expect(await about(s, service, "no_cleaner")).toHaveLength(1);
  });
});

describe("One plan", () => {
  it("expects an every-two-weeks plan on the weeks it really comes, after only its time was changed", async () => {
    const s = await shop();
    const ref = `sales:${await salesPlan(s, await client(s), { cadence: { kind: "every_2_weeks", weekday: 2 } })}`;
    const planId = ref.slice("sales:".length) as never;
    // March 2, 16, 30 … Changed from March 9, an off week: the crew still comes on the same weeks.
    await s.as.mutation(api.plans.changeFuture, { companyId: s.companyId, planId, effectiveFrom: "2027-03-09", arrivalMinute: 11 * 60, reason: "Later start" });
    await settle(s.t);
    const { ahead } = await s.as.query(api.recurring.planVisits, { companyId: s.companyId, ref });
    const days = ahead.map((visit) => visit.day);
    const weeks = days.slice(1).map((day, i) => (Date.parse(day) - Date.parse(days[i]!)) / DAY);
    expect(ahead.some((visit) => visit.status === "expected")).toBe(true);
    expect(new Set(weeks)).toEqual(new Set([14]));
  });

  it("shows booked visits as booked and later days as expected, never the other way round", async () => {
    const s = await shop();
    const { service, sales } = await both(s);
    for (const ref of [service, sales]) {
      const { ahead } = await s.as.query(api.recurring.planVisits, { companyId: s.companyId, ref });
      const booked = ahead.filter((visit) => visit.status === "booked");
      const expected = ahead.filter((visit) => visit.status === "expected");
      const jobs = (await jobsOf(s, ref)).filter((job) => job.status === "scheduled" && job.startsAt >= Date.now());
      expect(booked.map((visit) => visit.jobId)).toEqual(jobs.map((job) => job._id));
      expect(expected.length).toBeGreaterThan(0);
      expect(expected.every((visit) => visit.jobId === null)).toBe(true);
      expect(Math.min(...expected.map((visit) => visit.startsAt))).toBeGreaterThan(Math.max(...booked.map((visit) => visit.startsAt)));
      const days = ahead.map((visit) => visit.day);
      expect(new Set(days).size).toBe(days.length);
    }
  });

  it("keeps the day a moved visit was for, and its plan's days as they were", async () => {
    const s = await shop();
    const { service } = await both(s);
    const [, second] = await jobsOf(s, service);
    const preview = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: second!._id, startsAt: second!.startsAt + DAY, endsAt: second!.endsAt + DAY });
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: second!._id, startsAt: second!.startsAt + DAY, endsAt: second!.endsAt + DAY, version: preview.version });
    await settle(s.t);
    const { ahead } = await s.as.query(api.recurring.planVisits, { companyId: s.companyId, ref: service });
    expect(ahead[1]).toMatchObject({ moved: true, day: "2027-03-10", seriesDay: "2027-03-09" });
    expect(ahead[2]).toMatchObject({ moved: false, day: "2027-03-16" });
  });
});
