/**
 * @vitest-environment edge-runtime
 *
 * Whether a recurring visit can be staffed, for a company large enough that a day holds more than a page of visits. Found on a
 * real backend with 8,000 visits (tests/backend/collaboration.mjs volume): every date came back as not confirmed.
 */
import { afterEach, beforeEach, expect, it } from "vitest";

import { collabEnv, HOUR, team, world, ZIP, type World } from "../tests/collabHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { recurringCoverage } from "./lib/dispatch/recurring";
import { RESIDENTIAL_PRESET } from "./lib/dispatch/residential";

let restore: () => void;
beforeEach(() => void (restore = collabEnv()));
afterEach(() => restore());

/** Thursday, March 4, 2027, 9:00 AM in Baltimore. */
const THURSDAY = Date.UTC(2027, 2, 4, 14, 0);
const ELSEWHERE = "20850";

async function place(s: World, postalCode: string) {
  const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: `Client in ${postalCode}`, kind: "home" });
  const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId, kind: "home", address: { line1: "1 Test St", city: "Testville", region: "MD", postalCode } });
  return { customerId, propertyId };
}
/** `count` visits at one time, each with its own cleaner or with nobody yet. */
const visits = (s: World, at: { customerId: Id<"customers">; propertyId: Id<"properties"> }, count: number, startsAt: number, staffed: boolean) =>
  s.t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, ...at, serviceType: "standard", scope: "A visit", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "scheduled", createdAt: Date.now() });
      if (!staffed) continue;
      const cleanerId = await ctx.db.insert("cleaners", { companyId: s.companyId, name: `Other ${i}`, engagement: "contractor", status: "ready", skills: [], serviceAreas: [ELSEWHERE], createdAt: Date.now() });
      await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId, status: "accepted", scope: "A visit", payCents: 5000, offeredAt: Date.now(), respondBy: Date.now(), jobStartsAt: startsAt });
    }
  });
const thursdays = (s: World, visitsAsked = 1) =>
  s.t.run(async (ctx) => {
    const company = (await ctx.db.get(s.companyId))!;
    return (await recurringCoverage(ctx, company, { postalCode: ZIP, skills: [], startDate: "2027-03-04", weekdays: [4], minute: 540, durationMinutes: 180, visits: visitsAsked, crew: 2, timezone: "America/New_York" })).options[0]!;
  });

it("answers for a day with more than a hundred visits", async () => {
  const s = await world();
  await team(s);
  const far = await place(s, ELSEWHERE);
  // The evening before and the morning itself, all of them somebody else's.
  await visits(s, far, 40, THURSDAY - 16 * HOUR, true);
  await visits(s, far, 70, THURSDAY, true);
  expect((await thursdays(s)).dates).toEqual([expect.objectContaining({ date: "2027-03-04", state: "covered", promised: 0, why: "2 free; 2 needed." })]);
});

it("keeps cleaners for an unfilled visit only when one of them could go there", async () => {
  const s = await world();
  await team(s);
  await visits(s, await place(s, ELSEWHERE), 5, THURSDAY, false);
  expect((await thursdays(s)).dates[0]).toMatchObject({ state: "covered", promised: 0 });
  await visits(s, await place(s, ZIP), 1, THURSDAY, false);
  expect((await thursdays(s)).dates[0]).toMatchObject({ state: "short", promised: 1, short: 1 });
});

it("still says a date isn't confirmed when there is more than it can read", async () => {
  const s = await world();
  await team(s);
  await visits(s, await place(s, ELSEWHERE), 410, THURSDAY - 3 * HOUR, false);
  expect((await thursdays(s)).dates[0]).toMatchObject({ state: "unverified", why: "There was more on the schedule than one check reads, so this date isn't confirmed." });
});

it("keeps the travel time the Residential playbook sets for homes, as an offer for the visit would", async () => {
  const s = await world();
  const { maya } = await team(s);
  // Maya's earlier visit ends 45 minutes before: enough on the company's own rules, not on the playbook's for homes.
  await s.t.run(async (ctx) => {
    const startsAt = THURSDAY - 2.75 * HOUR;
    const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, customerId: s.customerId, propertyId: s.propertyId, serviceType: "standard", scope: "A visit", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "scheduled", createdAt: Date.now() });
    await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: maya, status: "accepted", scope: "A visit", payCents: 5000, offeredAt: Date.now(), respondBy: Date.now(), jobStartsAt: startsAt });
  });
  const check = () => s.t.run(async (ctx) => (await recurringCoverage(ctx, (await ctx.db.get(s.companyId))!, { postalCode: ZIP, propertyId: s.propertyId, skills: [], startDate: "2027-03-04", weekdays: [4], minute: 540, durationMinutes: 180, visits: 1, crew: 2, timezone: "America/New_York" })).options[0]!.dates[0]!);
  expect(await check()).toMatchObject({ state: "covered" });
  await s.t.run((ctx) => ctx.db.patch(s.companyId, { residentialPlaybook: { on: true, revision: 1, appliedAt: Date.now(), updatedAt: Date.now(), updatedBy: s.owner._id, ...RESIDENTIAL_PRESET } }));
  expect(await check()).toMatchObject({ state: "short", short: 1, conflicts: [expect.objectContaining({ name: "Maya" })] });
});
