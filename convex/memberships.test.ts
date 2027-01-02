/**
 * Memberships: a month's visits given once, kept, used and given back once each, and never paid for twice (R06,
 * docs/recurring/04-memberships.md). The $399 membership with two visits a month is the brief's own example.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { client, jobsOf, recurringEnv, settle, shop, type Shop } from "../tests/recurringHarness";
import { packageSpec } from "../tests/offerHarness";
import { addMember, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { free, recount } from "./lib/recurring/benefits";

let restore: () => void;
beforeEach(() => void (restore = recurringEnv()));
afterEach(() => restore());
const DAY = 86_400_000;

async function member(options: { rolloverMonths?: number; mostHeld?: number; startsOn?: string } = {}) {
  const s = await shop(undefined, "owner-a", "Alpha Cleaning", packageSpec({ monthlyCents: 39_900, schedule: "twice_per_month", includedVisits: 2 }));
  const where = await client(s);
  await s.as.mutation(api.recurringControls.set, { companyId: s.companyId, control: "memberships", on: true, reason: "Starting memberships" });
  const terms = { name: "Twice a month", summary: "Two cleans every month.", serviceId: s.serviceId, alsoServiceIds: [], cadence: "twice_per_month" as const, monthlyCents: 39_900, visits: 2, extraVisitDiscountBps: 1000, firstClean: null, propertyKinds: ["home"], rolloverMonths: options.rolloverMonths ?? 0, mostHeld: options.mostHeld ?? 0, minimumMonths: 3, cancellation: "Tell us two weeks before your next month begins.", atEnd: "expire" as const };
  const offer = await s.as.mutation(api.memberships.saveOffer, { companyId: s.companyId, terms });
  await s.as.mutation(api.memberships.publishOffer, { companyId: s.companyId, offerId: offer.offerId, expectedRevision: offer.revision });
  const version = (await s.t.run((ctx) => ctx.db.query("membershipVersions").collect()))[0]!;
  const draft = await s.as.mutation(api.recurringEnroll.save, { companyId: s.companyId, step: 4, ...where, serviceId: s.serviceId, cadence: "twice_per_month", startsOn: options.startsOn ?? "2027-03-02", startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: {}, collect: "draft", offerVersionId: version._id });
  const look = await s.as.query(api.recurringEnroll.get, { companyId: s.companyId, draftId: draft.draftId });
  await s.as.mutation(api.recurringEnroll.review, { companyId: s.companyId, draftId: draft.draftId, hash: look.hash });
  const started = await s.as.mutation(api.recurringEnroll.start, { companyId: s.companyId, draftId: draft.draftId, hash: look.hash });
  await settle(s.t);
  // Benefits come on the day the month begins, not the day they joined.
  if (!options.startsOn) await days(s, Date.UTC(2027, 2, 2, 15), 1);
  const see = async () => (await s.as.query(api.memberships.forPlan, { companyId: s.companyId, planId: started.planId }))!;
  return { s, where, terms, offer, version, draft, look, planId: started.planId, ref: `service:${started.planId}`, see };
}
const plan = (s: Shop, planId: Id<"servicePlans">) => s.t.run(async (ctx) => (await ctx.db.get(planId))!);
/** Each day's own steps, as the schedule runs them. */
async function days(s: Shop, from: number, count: number) {
  for (let day = 0; day < count; day += 1) {
    vi.setSystemTime(from + day * DAY);
    await s.t.mutation(internal.servicePlans.bookAll, {});
    await s.t.mutation(internal.memberships.sweep, {});
    await s.t.mutation(internal.servicePlans.billMonths, {});
    await settle(s.t);
  }
}
/** Every lot's counts, added up again here from its entries, and none below zero. */
async function adds(s: Shop) {
  await s.t.run(async (ctx) => {
    for (const lot of await ctx.db.query("membershipLots").collect()) {
      const again = recount(await ctx.db.query("membershipEntries").withIndex("by_lot", (q) => q.eq("lotId", lot._id)).collect());
      expect({ given: lot.given, reserved: lot.reserved, spent: lot.spent, expired: lot.expired, adjusted: lot.adjusted }).toEqual(again);
      expect(Math.min(free(lot), lot.reserved, lot.spent, lot.expired)).toBeGreaterThanOrEqual(0);
    }
  });
}
const finish = (s: Shop, jobId: Id<"jobs">) =>
  s.t.run(async (ctx) => {
    await ctx.db.patch(jobId, { status: "completed" });
    const { followVisit } = await import("./lib/recurring/benefits");
    await followVisit(ctx, jobId);
  });

describe("A $399 membership with two visits a month", () => {
  it("gives two visits, keeps them for the two that are booked, and bills the month once", async () => {
    const { s, see, ref, planId } = await member();
    expect((await see()).units).toEqual({ free: 0, reserved: 2, spent: 0, expired: 0, adjusted: 0 });
    await s.t.mutation(internal.servicePlans.billMonths, {});
    await settle(s.t);
    const invoices = await s.t.run((ctx) => ctx.db.query("invoices").collect());
    expect(invoices.map((one) => [one.totals.totalCents, one.status])).toEqual([[39_900, "draft"]]);
    for (const job of await jobsOf(s, ref)) expect(await refusal(s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId: job._id }))).toMatch(/monthly fee/);
    expect((await plan(s, planId)).billing).toMatchObject({ kind: "monthly", cents: 39_900, collect: "draft" });
    await adds(s);
  });

  it("gives a skipped visit back once, however often the skip is heard of, and lets it pay for another day", async () => {
    const { s, where, see, ref, planId } = await member();
    const second = (await jobsOf(s, ref))[1]!;
    const revision = (await plan(s, planId)).revision;
    await s.as.mutation(api.servicePlans.skipVisit, { companyId: s.companyId, planId, expectedRevision: revision, jobId: second._id });
    const { followVisit } = await import("./lib/recurring/benefits");
    for (let i = 0; i < 10; i += 1) await s.t.run((ctx) => followVisit(ctx, second._id));
    expect((await see()).units).toMatchObject({ free: 1, reserved: 1 });
    const extra = async (day: number) => s.as.mutation(api.jobs.create, { companyId: s.companyId, ...where, serviceId: s.serviceKey, quoteInput: {}, priceCents: 20_000, startsAt: Date.UTC(2027, 2, day, 16), endsAt: Date.UTC(2027, 2, day, 18) });
    const [a, b] = [await extra(24), await extra(25)];
    const id = (await see()).id;
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    // Two people use the last one at once, for two visits.
    const both = await Promise.allSettled([s.as.mutation(api.memberships.useFor, { companyId: s.companyId, membershipId: id, jobId: a }), manager.mutation(api.memberships.useFor, { companyId: s.companyId, membershipId: id, jobId: b })]);
    expect(both.map((one) => one.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await see()).units).toMatchObject({ free: 0, reserved: 2 });
    const covered = both[0]!.status === "fulfilled" ? a : b;
    const other = covered === a ? b : a;
    await finish(s, covered);
    await finish(s, covered);
    expect((await see()).units).toMatchObject({ free: 0, reserved: 1, spent: 1 });
    // The one it paid for is never invoiced as well. The other is an ordinary visit.
    expect(await refusal(s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId: covered }))).toMatch(/monthly fee/);
    // Not even when Recurring has been turned off since, to go back to how things were.
    process.env.RECURRING_WORKSPACE = "off";
    expect(await refusal(s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId: covered }))).toMatch(/monthly fee/);
    process.env.RECURRING_WORKSPACE = "on";
    await finish(s, other);
    await s.as.mutation(api.finance.createInvoice, { companyId: s.companyId, jobId: other });
    await adds(s);
  });

  it("gives each month once, lets go of what wasn't used at its end, and none in a pause", async () => {
    const { s, see, planId } = await member({ startsOn: "2027-03-31" });
    await days(s, Date.UTC(2027, 2, 31, 15), 130);
    const months = (await see()).months.map((lot) => lot.from);
    // From the 31st: the last day of a shorter month, and the 31st again when there is one.
    expect(months.slice().reverse()).toEqual(["2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30", "2027-07-31"]);
    const invoices = await s.t.run(async (ctx) => (await ctx.db.query("invoices").collect()).map((one) => one.servicePlan?.month?.from));
    expect(invoices).toEqual(["2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30", "2027-07-31"]);
    const now = await plan(s, planId);
    const shown = await s.as.query(api.servicePlans.affected, { companyId: s.companyId, planId, from: "2027-08-08" });
    await s.as.mutation(api.servicePlans.pause, { companyId: s.companyId, planId, expectedRevision: now.revision, from: "2027-08-08", shown: shown.visits.map((visit) => visit.id) });
    await days(s, Date.UTC(2027, 7, 8, 15), 70);
    expect((await see()).months[0]!.from).toBe("2027-07-31");
    expect((await s.t.run((ctx) => ctx.db.query("invoices").collect())).length).toBe(5);
    expect((await see()).units.free).toBe(0);
    await adds(s);
  }, 60_000);

  it("keeps the version a member agreed to when the offer changes", async () => {
    const { s, terms, offer, see } = await member();
    const before = await see();
    const saved = await s.as.mutation(api.memberships.saveOffer, { companyId: s.companyId, offerId: offer.offerId, expectedRevision: 2, terms: { ...terms, visits: 3, name: "Twice a month and one more" } });
    await s.as.mutation(api.memberships.publishOffer, { companyId: s.companyId, offerId: offer.offerId, expectedRevision: saved.revision });
    expect(await see()).toEqual(before);
    const versions = await s.t.run((ctx) => ctx.db.query("membershipVersions").collect());
    await s.as.mutation(api.memberships.changeVersion, { companyId: s.companyId, membershipId: before.id, expectedRevision: before.revision, versionId: versions.at(-1)!._id, agreed: "By phone on March 1" });
    // From the month that hasn't begun, never this one.
    await days(s, Date.UTC(2027, 3, 1, 15), 3);
    expect((await see()).months.map((lot) => [lot.from, lot.given])).toEqual([["2027-04-02", 3], ["2027-03-02", 2]]);
  });

  it("refuses to offer what the plan couldn't bill or book", async () => {
    const { s, terms } = await member();
    const publish = async (patch: Partial<typeof terms>) => {
      const made = await s.as.mutation(api.memberships.saveOffer, { companyId: s.companyId, terms: { ...terms, ...patch } });
      return refusal(s.as.mutation(api.memberships.publishOffer, { companyId: s.companyId, offerId: made.offerId, expectedRevision: made.revision }));
    };
    expect(await publish({ monthlyCents: 29_900 })).toMatch(/price must be the one the service has/);
    expect(await publish({ visits: 0 })).toMatch(/Include from 1 to 31/);
    expect(await publish({ mostHeld: 1 })).toMatch(/can't be less than one month/);
  });
});

describe("Setting up a plan", () => {
  it("starts one plan from two tabs, a second press and a reload", async () => {
    const { s, draft, look, planId } = await member();
    const again = await Promise.all([0, 1, 2].map(() => s.as.mutation(api.recurringEnroll.start, { companyId: s.companyId, draftId: draft.draftId, hash: look.hash })));
    expect(new Set(again.map((one) => one.planId))).toEqual(new Set([planId]));
    expect(await s.t.run(async (ctx) => [(await ctx.db.query("servicePlans").collect()).length, (await ctx.db.query("memberships").collect()).length])).toEqual([1, 1]);
  });

  it("won't start what nobody reviewed, or what changed after it was", async () => {
    const s = await shop();
    const where = await client(s);
    const chosen = { step: 4, ...where, serviceId: s.serviceId, cadence: "every_14_days" as const, startsOn: "2027-03-02", startTime: "10:00", quoteInput: { bedrooms: 2, bathrooms: 1 }, collect: "link" as const };
    const first = await s.as.mutation(api.recurringEnroll.save, { companyId: s.companyId, ...chosen });
    const look = await s.as.query(api.recurringEnroll.get, { companyId: s.companyId, draftId: first.draftId });
    expect(look.work).toMatchObject({ missing: [], stops: [], days: ["2027-03-02", "2027-03-16", "2027-03-30"], price: { visitCents: 14_000 }, yearVisits: 27, yearCents: 27 * 14_000, billing: { basis: "per_visit", todayCents: 0 } });
    const go = (hash: string) => s.as.mutation(api.recurringEnroll.start, { companyId: s.companyId, draftId: first.draftId, hash });
    expect(await refusal(go(look.hash))).toMatch(/Look at the last step again/);
    await s.as.mutation(api.recurringEnroll.review, { companyId: s.companyId, draftId: first.draftId, hash: look.hash });
    await s.as.mutation(api.recurringEnroll.save, { companyId: s.companyId, draftId: first.draftId, expectedRevision: first.revision, ...chosen, startTime: "14:00" });
    expect(await refusal(go(look.hash))).toMatch(/Look at the last step again/);
    expect(await refusal(s.as.mutation(api.recurringEnroll.save, { companyId: s.companyId, draftId: first.draftId, expectedRevision: first.revision, ...chosen }))).toMatch(/Someone changed this draft/);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("servicePlans").collect()).length)).toBe(0);
  });
});
