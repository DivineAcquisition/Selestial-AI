/**
 * @vitest-environment edge-runtime
 *
 * One client with several plans, a month billed together, a price nobody agreed to, and two people changing one plan at once
 * (R03, R05, R09, R10; docs/recurring/07-testing.md). What is owed is added up here from the visits done, not read back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refusal } from "../tests/harness";
import { client, clientsPlan, effects, jobsOf, listed, prepared, recurringEnv, salesPlan, settle, shop, type Shop } from "../tests/recurringHarness";
import { homeSpec, republish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

vi.setConfig({ testTimeout: 60_000 });
let restore: () => void;
beforeEach(() => void (restore = recurringEnv()));
afterEach(() => restore());
const DAY = 86_400_000;
const at = (iso: string) => vi.setSystemTime(Date.parse(iso));
const invoices = (s: Shop) => s.t.run((ctx) => ctx.db.query("invoices").collect());
const sweep = async (s: Shop) => {
  await s.t.mutation(internal.plans.sweep, {});
  await s.t.mutation(internal.servicePlans.bookAll, {});
  await settle(s.t);
};
/** The crew reported it and the office closed it. */
async function done(s: Shop, jobId: Id<"jobs">) {
  await s.t.run((ctx) => ctx.db.patch(jobId, { status: "in_progress", completionReportedAt: Date.now() }));
  await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId, decision: "close" });
  await settle(s.t);
}
/** Which invoices have a visit on them, however it got there. */
const billedOn = async (s: Shop, jobId: Id<"jobs">) => (await invoices(s)).filter((invoice) => invoice.status !== "void" && (invoice.jobId === jobId || invoice.coveredJobIds?.includes(jobId)));

describe("R03: several plans at one address", () => {
  it("keeps a Sales plan, one from Clients and one brought in from other software apart, and counts each once", async () => {
    const s = await shop();
    const where = await client(s);
    const sales = `sales:${await salesPlan(s, where)}`;
    const manual = `service:${await clientsPlan(s, where, { cadence: "every_14_days", startsOn: "2027-03-04" })}`;
    const old = await clientsPlan(s, where, { cadence: "once_per_month", startsOn: "2027-03-10", start: false });
    await s.t.run(async (ctx) => ctx.db.patch(old, { migration: { migrationId: await ctx.db.insert("migrations", { companyId: s.companyId, status: "imported", step: "review", source: null, wants: [], timezone: "America/Chicago", timezoneConfirmed: true, dateOrder: null, serviceMap: [], groups: [], notes: [], dirty: false, revision: 1, createdBy: { kind: "system" }, createdAt: Date.now(), updatedAt: Date.now() } as never), held: true } }));
    await settle(s.t);
    await prepared(s);
    const rows = await listed(s);
    expect(rows.map((row) => row.ref).sort()).toEqual([sales, manual, `service:${old}`].sort());
    const first = await s.as.query(api.recurring.plan, { companyId: s.companyId, ref: sales });
    expect(first.others.map((row) => row.ref).sort()).toEqual([manual, `service:${old}`].sort());
    // What was brought in books nothing and bills nothing until a person starts it.
    expect(await jobsOf(s, `service:${old}`)).toEqual([]);
    // Every visit belongs to one plan, and a change to one leaves the others' visits as they were.
    const all = await s.t.run((ctx) => ctx.db.query("jobs").collect());
    expect(all.length).toBe((await jobsOf(s, sales)).length + (await jobsOf(s, manual)).length);
    const other = (await jobsOf(s, sales)).map((job) => [job._id, job.status]);
    const look = await s.as.query(api.recurringChanges.preview, { companyId: s.companyId, ref: manual, change: { kind: "pause", from: "2027-03-04" } });
    await s.as.mutation(api.servicePlans.pause, { companyId: s.companyId, planId: manual.slice(8) as Id<"servicePlans">, expectedRevision: look.count!, from: "2027-03-04", shown: look.visits.map((row) => row.jobId) });
    await settle(s.t);
    expect((await jobsOf(s, sales)).map((job) => [job._id, job.status])).toEqual(other);
    const totals = (await s.as.query(api.recurring.overview, { companyId: s.companyId, asOf: Date.now() })).plans!;
    expect(totals.running + totals.paused + totals.pending + totals.ended).toBe(3);
  });
});

describe("R05: a month billed together", () => {
  it("bills each visit done once in the month it was for, through a skip, a day moved into the next month and a late finish", async () => {
    const s = await shop();
    // $185 every other Tuesday at two addresses of one client: March 2, 16 and 30.
    const home = await client(s);
    const cabin = { customerId: home.customerId, propertyId: await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId: home.customerId, kind: "home", address: { line1: "4 Lake Rd", city: "Austin", region: "TX", postalCode: "78701" } }) };
    const options = { cadence: { kind: "every_2_weeks", weekday: 2 } as const, billing: "monthly_consolidated" as const, cents: 18_500 };
    const a = `sales:${await salesPlan(s, home, options)}`;
    const b = `sales:${await salesPlan(s, cabin, options)}`;
    await settle(s.t);
    const visit = async (ref: string, n: number) => (await jobsOf(s, ref))[n]!;
    const [a1, a2, a3, b1, b2, b3] = [await visit(a, 0), await visit(a, 1), await visit(a, 2), await visit(b, 0), await visit(b, 1), await visit(b, 2)];
    at("2027-03-02T20:00:00Z");
    await done(s, a1._id);
    await done(s, b1._id);
    // The cabin skips March 16. Nobody is billed for it.
    const skipped = (await s.as.query(api.recurringChanges.preview, { companyId: s.companyId, ref: b, change: { kind: "skip", jobId: b2._id } })).visits[0]!;
    await s.as.mutation(api.plans.skipVisit, { companyId: s.companyId, visitId: skipped.visitId as Id<"planVisits">, reason: "Away" });
    at("2027-03-16T20:00:00Z");
    await done(s, a2._id);
    // March 30 is moved to April 2, past the end of the month, for the home only.
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: a3._id, startsAt: a3.startsAt + 3 * DAY, endsAt: a3.endsAt + 3 * DAY });
    at("2027-04-01T12:00:00Z");
    await sweep(s);
    await sweep(s);
    const month = async (ref: string) => (await invoices(s)).filter((row) => row.monthly?.planId === ref.slice(6) && row.monthly.month === "2027-03" && row.status !== "void");
    // Two visits at $185 are $370. The moved one isn't done yet.
    expect((await month(a)).map((row) => [row.status, row.totals.totalCents])).toEqual([["draft", 37_000]]);
    expect((await month(b)).map((row) => row.totals.totalCents)).toEqual([18_500]);
    at("2027-04-02T20:00:00Z");
    await done(s, a3._id);
    await sweep(s);
    // Three are $555, on the same draft, because the work was March's.
    expect((await month(a)).map((row) => row.totals.totalCents)).toEqual([55_500]);
    // The cabin's March 30 is closed after the Owner has already sent March's bill: it isn't lost, and the sent bill isn't touched.
    const sent = (await month(b))[0]!;
    await s.t.run((ctx) => ctx.db.patch(sent._id, { status: "open" }));
    await done(s, b3._id);
    await sweep(s);
    expect((await month(b)).map((row) => row.totals.totalCents).sort()).toEqual([18_500, 18_500]);
    expect((await s.t.run((ctx) => ctx.db.get(sent._id)))!.totals.totalCents).toBe(18_500);
    for (const job of [a1, a2, a3, b1, b3]) expect(await billedOn(s, job._id)).toHaveLength(1);
    expect(await billedOn(s, b2._id)).toEqual([]);
    // Five visits done, at $185 each.
    expect((await invoices(s)).filter((row) => row.status !== "void").reduce((sum, row) => sum + row.totals.totalCents, 0)).toBe(5 * 18_500);
  });
});

describe("R09: two changes at once", () => {
  const upcoming = async (s: Shop, ref: string) => (await jobsOf(s, ref)).filter((job) => job.status === "scheduled");

  it("lets one win between an office change, a skip, an agent's pause and the daily booking, and nothing is half done", async () => {
    const s = await shop();
    const planId = await clientsPlan(s, await client(s));
    const ref = `service:${planId}`;
    await settle(s.t);
    const plan = (await s.t.run((ctx) => ctx.db.get(planId)))!;
    const shown = (await upcoming(s, ref)).map((job) => job._id);
    const answers = await Promise.allSettled([
      s.as.mutation(api.servicePlans.changeSeries, { companyId: s.companyId, planId, expectedRevision: plan.revision, from: "2027-03-02", shown, startTime: "13:00" }),
      s.as.mutation(api.servicePlans.skipVisit, { companyId: s.companyId, planId, expectedRevision: plan.revision, jobId: shown[1]! }),
      s.as.mutation(api.servicePlans.pause, { companyId: s.companyId, planId, expectedRevision: plan.revision, from: "2027-03-08", shown: shown.slice(1) }),
      s.t.mutation(internal.servicePlans.bookAll, {}),
    ]);
    await settle(s.t);
    // One of the three people's changes went through, and the other two were told to look again.
    expect(answers.slice(0, 3).filter((one) => one.status === "fulfilled")).toHaveLength(1);
    for (const one of answers.slice(0, 3)) if (one.status === "rejected") expect((one.reason as { data?: unknown }).data).toBeTruthy();
    const days = (await upcoming(s, ref)).map((job) => job.planDate);
    expect(new Set(days).size).toBe(days.length);
    const now = (await s.t.run((ctx) => ctx.db.get(planId)))!;
    expect(now.revision).toBe(plan.revision + 1);
    expect(now.startTime).toBe("13:00");
    expect(days).toEqual(["2027-03-02", "2027-03-09", "2027-03-16", "2027-03-23"]);
  });

  it("refuses an approval given before somebody else changed the plan", async () => {
    const s = await shop();
    const ref = `service:${await clientsPlan(s, await client(s))}`;
    await settle(s.t);
    const planId = ref.slice(8) as Id<"servicePlans">;
    const before = await s.as.query(api.recurringChanges.preview, { companyId: s.companyId, ref, change: { kind: "end", lastDay: "2027-03-10" } });
    await s.as.mutation(api.servicePlans.skipVisit, { companyId: s.companyId, planId, expectedRevision: before.count!, jobId: before.visits[0]!.jobId });
    const snapshot = await effects(s);
    expect(await refusal(s.as.mutation(api.servicePlans.end, { companyId: s.companyId, planId, expectedRevision: before.count!, from: "2027-03-11", shown: before.visits.map((row) => row.jobId), reason: "Moving" }))).toBeTruthy();
    expect(await effects(s)).toEqual(snapshot);
  });
});

describe("R10: an older plan after the service's price and work changed", () => {
  it("goes on at what was agreed until the client agrees, and asks no card for it", async () => {
    const s = await shop();
    const planId = await clientsPlan(s, await client(s));
    const ref = `service:${planId}`;
    await settle(s.t);
    const agreed = (await jobsOf(s, ref))[0]!;
    await republish(s.as, s.companyId, s.serviceKey, homeSpec({ pricing: { method: "bed_bath", baseCents: 15_000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 240, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 }, excluded: ["Inside the oven"] }));
    for (let week = 1; week <= 6; week += 1) {
      vi.setSystemTime(Date.UTC(2027, 2, 1, 12) + week * 7 * DAY);
      await sweep(s);
    }
    const jobs = await jobsOf(s, ref);
    expect(jobs.length).toBeGreaterThan(8);
    expect(new Set(jobs.map((job) => job.priceCents))).toEqual(new Set([14_000]));
    expect(new Set(jobs.map((job) => job.endsAt - job.startsAt))).toEqual(new Set([agreed.endsAt - agreed.startsAt]));
    // The client was asked and said no: nothing is recorded as agreed, so nothing changes.
    const look = await s.as.query(api.servicePlans.newPrice, { companyId: s.companyId, planId, from: "2027-04-20" });
    expect(await refusal(s.as.mutation(api.servicePlans.changePrice, { companyId: s.companyId, planId, expectedRevision: look.revision, from: "2027-04-20", visitCents: look.next.visitCents!, agreed: "" }))).toMatch(/how the client agreed/);
    expect((await s.t.run((ctx) => ctx.db.get(planId)))!.prices ?? []).toEqual([]);
    // No permission to charge anything was ever made from a plan set up at the office.
    expect(await s.t.run((ctx) => ctx.db.query("paymentAuthorizations").collect())).toEqual([]);
    const plan = await s.as.query(api.recurring.plan, { companyId: s.companyId, ref });
    expect([plan.basis, plan.collect]).toEqual(["by_hand", "by_hand"]);
  });
});
