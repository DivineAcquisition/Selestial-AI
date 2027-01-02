/**
 * @vitest-environment edge-runtime
 *
 * A $399 membership over two years, and how one ends (R06; docs/recurring/04-memberships.md): each month billed and given once,
 * a pause that gives and bills nothing, an ending, and a refunded month. Months are counted here, not read back.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { refusal } from "../tests/harness";
import { packageSpec } from "../tests/offerHarness";
import { client, jobsOf, recurringEnv, settle, shop, type Shop } from "../tests/recurringHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { free, recount } from "./lib/recurring/benefits";

vi.setConfig({ testTimeout: 120_000 });
let restore: () => void;
beforeEach(() => void (restore = recurringEnv()));
afterEach(() => restore());
const DAY = 86_400_000;

async function member(startsOn = "2027-03-02") {
  const s = await shop(undefined, "owner-a", "Alpha Cleaning", packageSpec({ monthlyCents: 39_900, schedule: "twice_per_month", includedVisits: 2 }));
  const where = await client(s);
  await s.as.mutation(api.recurringControls.set, { companyId: s.companyId, control: "memberships", on: true, reason: "Starting memberships" });
  const terms = { name: "Twice a month", summary: "Two cleans every month.", serviceId: s.serviceId, alsoServiceIds: [], cadence: "twice_per_month" as const, monthlyCents: 39_900, visits: 2, extraVisitDiscountBps: 1000, firstClean: null, propertyKinds: ["home"], rolloverMonths: 0, mostHeld: 0, minimumMonths: 3, cancellation: "Tell us two weeks before your next month begins.", atEnd: "expire" as const };
  const offer = await s.as.mutation(api.memberships.saveOffer, { companyId: s.companyId, terms });
  await s.as.mutation(api.memberships.publishOffer, { companyId: s.companyId, offerId: offer.offerId, expectedRevision: offer.revision });
  const version = (await s.t.run((ctx) => ctx.db.query("membershipVersions").collect()))[0]!;
  const draft = await s.as.mutation(api.recurringEnroll.save, { companyId: s.companyId, step: 4, ...where, serviceId: s.serviceId, cadence: "twice_per_month", startsOn, startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: {}, collect: "draft", offerVersionId: version._id });
  const look = await s.as.query(api.recurringEnroll.get, { companyId: s.companyId, draftId: draft.draftId });
  await s.as.mutation(api.recurringEnroll.review, { companyId: s.companyId, draftId: draft.draftId, hash: look.hash });
  const { planId } = await s.as.mutation(api.recurringEnroll.start, { companyId: s.companyId, draftId: draft.draftId, hash: look.hash });
  await settle(s.t);
  return { s, planId, ref: `service:${planId}`, membership: async () => (await s.as.query(api.memberships.forPlan, { companyId: s.companyId, planId }))!, plan: () => s.t.run(async (ctx) => (await ctx.db.get(planId))!) };
}
async function pass(s: Shop, from: string, days: number, step = 1) {
  for (let day = 0; day < days; day += step) {
    vi.setSystemTime(Date.parse(`${from}T15:00:00Z`) + day * DAY);
    await s.t.mutation(internal.servicePlans.bookAll, {});
    await s.t.mutation(internal.memberships.sweep, {});
    await s.t.mutation(internal.servicePlans.billMonths, {});
    await settle(s.t);
  }
}
const invoices = (s: Shop) => s.t.run(async (ctx) => (await ctx.db.query("invoices").collect()).filter((row) => row.status !== "void"));
const finished = async (s: Shop, ref: string, before: number) => {
  for (const job of (await jobsOf(s, ref)).filter((row) => row.status === "scheduled" && row.startsAt < before)) {
    await s.t.run((ctx) => ctx.db.patch(job._id, { status: "in_progress", completionReportedAt: Date.now() }));
    await s.as.mutation(api.jobs.reviewCompletion, { companyId: s.companyId, jobId: job._id, decision: "close" });
  }
  await settle(s.t);
};
/** Each month's benefits, added up again from every entry made on them: nothing below zero and nothing unexplained. */
const adds = (s: Shop) =>
  s.t.run(async (ctx) => {
    for (const lot of await ctx.db.query("membershipLots").collect()) {
      const entries = await ctx.db.query("membershipEntries").withIndex("by_lot", (q) => q.eq("lotId", lot._id)).collect();
      expect({ given: lot.given, reserved: lot.reserved, spent: lot.spent, expired: lot.expired, adjusted: lot.adjusted }).toEqual(recount(entries));
      expect(Math.min(free(lot), lot.reserved, lot.spent, lot.expired)).toBeGreaterThanOrEqual(0);
    }
  });

it("comes to $9,576 over 24 months, two visits given and used in each", async () => {
  const { s, ref } = await member();
  for (let month = 0; month < 24; month += 1) {
    const from = new Date(Date.UTC(2027, 2 + month, 2)).toISOString().slice(0, 10);
    // The steps run on the day the month begins, again two days later, and twice more in it.
    await pass(s, from, 22, 7);
    await finished(s, ref, Date.now());
  }
  await finished(s, ref, Date.UTC(2029, 2, 1));
  const billed = (await invoices(s)).filter((row) => row.servicePlan?.month && row.servicePlan.month.from < "2029-03-02");
  expect(billed).toHaveLength(24);
  expect(new Set(billed.map((row) => row.servicePlan!.month!.from)).size).toBe(24);
  expect(billed.reduce((sum, row) => sum + row.totals.totalCents, 0)).toBe(957_600);
  const lots = (await s.t.run((ctx) => ctx.db.query("membershipLots").collect())).filter((lot) => lot.periodFrom < "2029-03-02");
  expect(lots).toHaveLength(24);
  expect(lots.reduce((sum, lot) => sum + lot.given, 0)).toBe(48);
  expect(lots.reduce((sum, lot) => sum + lot.spent, 0)).toBe(48);
  // No visit that a month paid for has a bill of its own.
  expect((await invoices(s)).filter((row) => row.jobId)).toEqual([]);
  await adds(s);
});

it("gives and bills nothing for a month in a pause, goes on afterwards, and stops at its end", async () => {
  const { s, planId, ref, membership, plan } = await member();
  await pass(s, "2027-03-02", 28, 7);
  const shown = async (from: string, until?: string) => (await s.as.query(api.servicePlans.affected, { companyId: s.companyId, planId, from, ...(until ? { until } : {}) })).visits.map((row) => row.id);
  await s.as.mutation(api.servicePlans.pause, { companyId: s.companyId, planId, expectedRevision: (await plan()).revision, from: "2027-04-01", until: "2027-05-01", shown: await shown("2027-04-01", "2027-05-01") });
  await pass(s, "2027-03-30", 40, 2);
  expect((await invoices(s)).map((row) => row.servicePlan!.month!.from)).toEqual(["2027-03-02", "2027-05-02"]);
  const from = (await membership()).months.map((lot) => lot.from);
  expect(from).toEqual(["2027-05-02", "2027-03-02"]);
  // Ended from June 2: May is theirs to the end, June is never billed or given, and no visit is booked after it.
  await s.as.mutation(api.servicePlans.end, { companyId: s.companyId, planId, expectedRevision: (await plan()).revision, from: "2027-06-02", shown: await shown("2027-06-02"), reason: "Moving away" });
  await pass(s, "2027-05-10", 70, 3);
  await finished(s, ref, Date.UTC(2027, 5, 2));
  expect((await invoices(s)).map((row) => row.servicePlan!.month!.from)).toEqual(["2027-03-02", "2027-05-02"]);
  expect((await jobsOf(s, ref)).filter((job) => job.status !== "cancelled" && (job.planDate ?? "") >= "2027-06-02")).toEqual([]);
  expect((await membership()).state).toBe("ended");
  expect((await membership()).units.free).toBe(0);
  const last = (await s.t.run((ctx) => ctx.db.query("membershipLots").collect())).at(-1)!;
  expect(await refusal(s.as.mutation(api.memberships.useFor, { companyId: s.companyId, membershipId: last.membershipId, jobId: (await jobsOf(s, ref))[0]!._id }))).toMatch(/has ended/);
  await adds(s);
});

it("asks the Owner what becomes of a refunded month's visits, once, and never refunds by itself", async () => {
  const { s, planId, membership, plan } = await member();
  await pass(s, "2027-03-02", 1);
  const job = (await jobsOf(s, `service:${planId}`))[1]!;
  await s.as.mutation(api.servicePlans.skipVisit, { companyId: s.companyId, planId, expectedRevision: (await plan()).revision, jobId: job._id });
  const invoice = (await invoices(s))[0]!;
  const lot = (await membership()).months[0]!;
  expect(lot).toMatchObject({ free: 1, reserved: 1 });
  const settleIt = () => s.as.mutation(api.memberships.settleRefunded, { companyId: s.companyId, lotId: lot.id as Id<"membershipLots">, invoiceId: invoice._id, keep: false, reason: "We refunded March" });
  expect(await settleIt()).toMatchObject({ taken: 1 });
  expect(await settleIt()).toMatchObject({ taken: 0 });
  expect((await membership()).months[0]).toMatchObject({ free: 0, adjusted: -1 });
  expect(await s.t.run((ctx) => ctx.db.query("refunds").collect())).toEqual([]);
  await adds(s);
});
