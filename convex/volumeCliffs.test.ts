/**
 * @vitest-environment edge-runtime
 *
 * A busy company must not lose visits, customers or cleaners behind a silent cap, and a paged read
 * must stay inside this company.
 */
import { expect, it } from "vitest";

import { company, refusal, start, startWithLimits } from "../tests/harness";
import { api } from "./_generated/api";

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
