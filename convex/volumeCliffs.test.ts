/**
 * @vitest-environment edge-runtime
 *
 * A busy company must not lose visits, customers or cleaners behind a silent cap, and a paged read
 * must stay inside this company.
 */
import { expect, it } from "vitest";

import { company, refusal, start, startWithLimits } from "../tests/harness";
import { api } from "./_generated/api";
import { liveAssignmentsOf } from "./lib/overview/visits";

const DAY = 86_400_000;

it("pages visits past the old 200-row list, and another company cannot read them", async () => {
  const t = start();
  const a = await company(t, "owner-a", "Alpha");
  const b = await company(t, "owner-b", "Beta");
  const from = Date.now();
  await t.run(async (ctx) => {
    const customerId = await ctx.db.insert("customers", { companyId: a.companyId, name: "Pat", kind: "home", status: "active", createdAt: from });
    const propertyId = await ctx.db.insert("properties", { companyId: a.companyId, customerId, address: { line1: "1 Test Street", city: "Testville", region: "TX", postalCode: "78701" }, kind: "home", status: "active", createdAt: from });
    for (let i = 0; i < 220; i++) {
      await ctx.db.insert("jobs", { companyId: a.companyId, customerId, propertyId, serviceType: "standard", scope: "Visit", requiredSkills: [], startsAt: from + i * 60_000, endsAt: from + i * 60_000 + 3_600_000, status: "scheduled", createdAt: from });
    }
  });
  const first = await a.as.query(api.jobs.list, { companyId: a.companyId, from, to: from + DAY });
  expect(first).toHaveLength(200);
  const page1 = await a.as.query(api.jobs.listPage, { companyId: a.companyId, from, to: from + DAY, paginationOpts: { numItems: 100, cursor: null } });
  const page2 = await a.as.query(api.jobs.listPage, { companyId: a.companyId, from, to: from + DAY, paginationOpts: { numItems: 100, cursor: page1.continueCursor } });
  const page3 = await a.as.query(api.jobs.listPage, { companyId: a.companyId, from, to: from + DAY, paginationOpts: { numItems: 100, cursor: page2.continueCursor } });
  expect(page1.page).toHaveLength(100);
  expect(page2.page).toHaveLength(100);
  expect(page3.page).toHaveLength(20);
  expect(page3.isDone).toBe(true);
  expect(await refusal(b.as.query(api.jobs.listPage, { companyId: a.companyId, from, to: from + DAY, paginationOpts: { numItems: 10, cursor: null } }))).toMatch(/Not found|not a member/);
});

it("says when a week is longer than one schedule page, and the next page continues it", async () => {
  const t = startWithLimits();
  const { as, companyId } = await company(t, "owner-week", "Week Co");
  const asOf = Date.now();
  await t.run(async (ctx) => {
    const customerId = await ctx.db.insert("customers", { companyId, name: "Pat", kind: "home", status: "active", createdAt: asOf });
    const propertyId = await ctx.db.insert("properties", { companyId, customerId, address: { line1: "1 Test Street", city: "Testville", region: "TX", postalCode: "78701" }, kind: "home", status: "active", createdAt: asOf });
    for (let i = 0; i < 180; i++) {
      await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "Visit", requiredSkills: [], startsAt: asOf + i * 60_000, endsAt: asOf + i * 60_000 + 3_600_000, status: "scheduled", createdAt: asOf });
    }
  });
  const week = await as.query(api.overview.schedule, { companyId, asOf, view: "week" });
  expect(week.truncated).toBe(true);
  expect(week.visits).toHaveLength(150);
  const page1 = await as.query(api.overview.schedulePage, { companyId, asOf, view: "week", paginationOpts: { numItems: 100, cursor: null } });
  const page2 = await as.query(api.overview.schedulePage, { companyId, asOf, view: "week", paginationOpts: { numItems: 100, cursor: page1.continueCursor } });
  expect(page1.page.length + page2.page.length).toBe(180);
  expect(page2.isDone).toBe(true);
});

it("returns more than 2,000 customers and more than 200 ready cleaners", async () => {
  const t = start();
  const { as, companyId } = await company(t, "owner-pick", "Picker Co");
  const now = Date.now();
  await t.run(async (ctx) => {
    for (let i = 0; i < 2100; i++) await ctx.db.insert("customers", { companyId, name: `Customer ${i}`, kind: "home", status: "active", createdAt: now });
    for (let i = 0; i < 250; i++) await ctx.db.insert("cleaners", { companyId, name: `Cleaner ${i}`, engagement: "contractor", status: "ready", skills: [], serviceAreas: [], createdAt: now });
  });
  expect((await as.query(api.customers.list, { companyId })).length).toBe(2100);
  expect((await as.query(api.customers.picker, { companyId })).truncated).toBe(false);
  expect((await as.query(api.cleaners.list, { companyId })).length).toBe(250);
});

it("never shows a staffed visit as uncovered because more assignments are live than one read holds", async () => {
  const t = start();
  const { companyId } = await company(t, "owner-crew", "Crew Co");
  const from = Date.UTC(2027, 0, 4, 14);
  await t.run(async (ctx) => {
    const customerId = await ctx.db.insert("customers", { companyId, name: "Pat", kind: "home", status: "active", createdAt: from });
    const propertyId = await ctx.db.insert("properties", { companyId, customerId, address: { line1: "1 Test Street", city: "Testville", region: "TX", postalCode: "78701" }, kind: "home", status: "active", createdAt: from });
    const cleanerId = await ctx.db.insert("cleaners", { companyId, name: "Dana", engagement: "contractor", status: "ready", skills: [], serviceAreas: [], createdAt: from });
    for (let i = 0; i < 40; i++) {
      const startsAt = from + i * 6 * 3_600_000;
      const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "Visit", requiredSkills: [], startsAt, endsAt: startsAt + 3_600_000, status: "scheduled", createdAt: from });
      await ctx.db.insert("assignments", { companyId, jobId, cleanerId, status: "accepted", scope: "Visit", payCents: 100, offeredAt: from, respondBy: from, ...(i === 3 ? {} : { jobStartsAt: startsAt }) });
    }
    const jobs = await ctx.db.query("jobs").withIndex("by_company_start", (q) => q.eq("companyId", companyId)).take(100);
    // Room for 10 of the 40: the other visits are asked for one by one.
    const live = await liveAssignmentsOf({ ...ctx, companyId } as never, jobs, 10);
    expect(jobs.filter((job) => live.get(job._id)?.length !== 1)).toEqual([]);
  });
});

it("reads every cleaner's hours in a team with more than 3,000 of them", async () => {
  const t = startWithLimits();
  const { as, companyId } = await company(t, "owner-hours", "Hours Co");
  const now = Date.now();
  await t.run(async (ctx) => {
    for (let i = 0; i < 460; i++) {
      const cleanerId = await ctx.db.insert("cleaners", { companyId, name: `Cleaner ${i}`, engagement: "contractor", status: "ready", skills: [], serviceAreas: [], createdAt: now });
      for (let weekday = 0; weekday < 7; weekday++) await ctx.db.insert("availabilityWindows", { companyId, cleanerId, weekday, startMinute: 540, endMinute: 1020 });
    }
  });
  const week = await as.query(api.workforce.week, { companyId, from: now, asOf: now });
  expect(week.rows).toHaveLength(460);
  const { rows } = await as.query(api.workforce.directory, { companyId, asOf: now });
  const empty = rows[0].week;
  expect(rows.filter((row) => JSON.stringify(row.week) !== JSON.stringify(empty))).toEqual([]);
});
