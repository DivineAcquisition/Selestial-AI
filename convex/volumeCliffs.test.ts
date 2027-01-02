/**
 * @vitest-environment edge-runtime
 *
 * A busy company must not lose visits, customers or cleaners behind a silent cap, and a paged read
 * must stay inside this company.
 */
import { expect, it, vi } from "vitest";

import { company, refusal, start, startWithLimits } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { currentCleaners } from "./lib/cleaners/current";
import { addressKey } from "./lib/field/geo";
import { weekAhead } from "./lib/objectives/dispatch";
import { liveAssignmentsOf } from "./lib/overview/visits";
import { scanPatterns } from "./lib/quality/improvements";
import { recruiterProgress } from "./recruiterOffer";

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

// ── Lists read to a fixed number, whose answer looked whole ─────────────────────────────────────

/** A company's customer and property, for visits inserted in bulk. */
const place = (t: ReturnType<typeof start>, companyId: Id<"companies">, line1 = "1 Test Street") =>
  t.run(async (ctx) => {
    const customerId = await ctx.db.insert("customers", { companyId, name: "Pat", kind: "home", status: "active", createdAt: 0 });
    const propertyId = await ctx.db.insert("properties", { companyId, customerId, address: { line1, city: "Testville", region: "TX", postalCode: "78701" }, kind: "home", status: "active", createdAt: 0 });
    return { customerId, propertyId };
  });
const visit = (companyId: Id<"companies">, at: { customerId: Id<"customers">; propertyId: Id<"properties"> }, startsAt: number) => ({ companyId, ...at, serviceType: "standard", scope: "Visit", requiredSkills: [], startsAt, endsAt: startsAt + 3_600_000, status: "scheduled" as const, createdAt: 0 });

it("finds the visit a team meeting clashes with, however many the company has before it", async () => {
  const t = startWithLimits();
  const { as, companyId } = await company(t, "owner-leave", "Leave Co");
  const now = Date.now();
  const where = await place(t, companyId);
  const [away, other, owner] = await t.run(async (ctx) => {
    const add = (name: string) => ctx.db.insert("cleaners", { companyId, name, engagement: "contractor", status: "ready", skills: [], serviceAreas: [], createdAt: 0 });
    return [await add("Dana"), await add("Lee"), (await ctx.db.query("members").collect())[0]._id] as const;
  });
  const assign = { scope: "Visit", payCents: 100, offeredAt: now, respondBy: now, status: "accepted" as const };
  // 600 visits that day, all Lee's. Dana has one, after them.
  for (let part = 0; part < 6; part += 1) {
    await t.run(async (ctx) => {
      for (let i = 0; i < 100; i += 1) {
        const job = visit(companyId, where, now + DAY + (part * 100 + i) * 60_000);
        const jobId = await ctx.db.insert("jobs", job);
        await ctx.db.insert("assignments", { companyId, jobId, cleanerId: other, ...assign, jobStartsAt: job.startsAt });
      }
    });
  }
  await t.run(async (ctx) => {
    const job = visit(companyId, where, now + DAY + 15 * 3_600_000);
    const jobId = await ctx.db.insert("jobs", job);
    await ctx.db.insert("assignments", { companyId, jobId, cleanerId: away, ...assign, jobStartsAt: job.startsAt });
  });
  const check = await as.query(api.calendarEvents.preview, { companyId, title: "Team meeting", kind: "meeting", startsAt: now + DAY, endsAt: now + DAY + 16 * 3_600_000, memberIds: [owner], cleanerIds: [away], leadMemberId: owner });
  expect(check.problem).toBeNull();
  expect(check.hard.filter((line) => line.startsWith("Dana is on a visit"))).toHaveLength(1);
  expect(check.hard.join(" ")).not.toContain("Lee");
});

it("adds up this month's pay for a team with more than 500 payments", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2027, 0, 28, 18) });
  const t = startWithLimits();
  const { as, companyId } = await company(t, "owner-paid", "Paid Co");
  await t.run(async (ctx) => {
    const member = (await ctx.db.query("members").collect())[0];
    const cleanerId = await ctx.db.insert("cleaners", { companyId, name: "Dana", engagement: "contractor", status: "ready", skills: [], serviceAreas: [], createdAt: 0 });
    const pay = (at: number, i: number) => ctx.db.insert("teamPayments", { companyId, cleanerId, parts: [], amountCents: 100, method: "zelle", status: "paid", startedAt: at, paidAt: at, recordedBy: member._id, clientKey: `p-${at}-${i}`, createdAt: at, updatedAt: at });
    for (let i = 0; i < 600; i += 1) await pay(Date.UTC(2026, 11, 20, 18) + i, i);
    for (let i = 0; i < 40; i += 1) await pay(Date.UTC(2027, 0, 20, 18) + i, i);
  });
  const { totals } = await as.query(api.teamPay.overview, { companyId, filter: "paid" } as never);
  vi.useRealTimers();
  expect(totals.paidThisMonthCents).toBe(4000);
});

it("opens Finance for a large team paid by bank transfer, and says when it added up only the newest payments", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2027, 0, 28, 18) });
  const t = startWithLimits();
  const { as, companyId } = await company(t, "owner-bank", "Bank Co");
  const at = Date.UTC(2027, 0, 20, 18);
  // A bank payment keeps its whole story. Long ones here stand in for thousands of ordinary ones: together more than one page may read.
  const history = Array.from({ length: 50 }, (_, i) => ({ at: at + i, state: "submitted" as const, words: "Stripe has it and is sending it to the contractor's bank. ".repeat(3) }));
  for (let batch = 0; batch < 5; batch += 1)
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect())[0];
      const cleanerId = await ctx.db.insert("cleaners", { companyId, name: "Dana", engagement: "contractor", status: "ready", skills: [], serviceAreas: [], createdAt: 0 });
      for (let i = 0; i < 350; i += 1) {
        const n = batch * 350 + i;
        await ctx.db.insert("teamPayments", { companyId, cleanerId, parts: [], amountCents: 100, method: "bank_transfer", status: "paid", startedAt: at, paidOn: "2027-01-20", paidAt: at, recordedBy: member._id, clientKey: `b-${n}`, createdAt: at + n, updatedAt: at, provider: { adapter: "stripe_ach", operationKey: `b-${n}`, state: "arrived", history } } as never);
      }
    });
  const { teamPay } = await as.query(api.finance.overview, { companyId, period: "this_month" });
  const { totals } = await as.query(api.teamPay.overview, { companyId, filter: "paid" } as never);
  vi.useRealTimers();
  expect(teamPay.paidInPeriodComplete).toBe(false);
  expect(teamPay.paidInPeriodCount).toBeGreaterThan(300);
  expect(teamPay.paidInPeriodCents).toBe(teamPay.paidInPeriodCount * 100);
  expect(totals.paidThisMonthComplete).toBe(false);
}, 60_000);

it("adds up everything on its way to a team of 400, and finds who has no pay set", async () => {
  const t = startWithLimits();
  const { as, companyId } = await company(t, "owner-going", "Going Co");
  await t.run(async (ctx) => {
    const member = (await ctx.db.query("members").collect())[0];
    for (let i = 0; i < 400; i += 1) {
      const cleanerId = await ctx.db.insert("cleaners", { companyId, name: `Cleaner ${i}`, engagement: i < 300 ? "contractor" : "employee", status: "ready", skills: [], serviceAreas: [], createdAt: 0 });
      await ctx.db.insert("teamPayments", { companyId, cleanerId, parts: [], amountCents: 100, method: "zelle", status: "started", startedAt: Date.now(), recordedBy: member._id, clientKey: `g-${i}`, createdAt: Date.now(), updatedAt: Date.now() });
    }
  });
  const { teamPay } = await as.query(api.finance.overview, { companyId, period: "this_month" });
  const pay = await as.query(api.teamPay.overview, { companyId, filter: "all" } as never);
  expect(teamPay.startedCents).toBe(40_000);
  expect(pay.hasEmployees).toBe(true);
  expect(pay.noPay.length).toBe(400);
});

it("still knows today's cleaners after 600 have left", async () => {
  const t = startWithLimits();
  const { companyId } = await company(t, "owner-years", "Years Co");
  await t.run(async (ctx) => {
    const one = (name: string, status: "ended" | "ready" | "onboarding" | "paused") => ctx.db.insert("cleaners", { companyId, name, engagement: "contractor", status, skills: [], serviceAreas: [], createdAt: 0 });
    for (let i = 0; i < 600; i += 1) await one(`Left ${i}`, "ended");
    await one("Ready", "ready");
    await one("Starting", "onboarding");
    await one("Paused", "paused");
  });
  expect((await t.run((ctx) => currentCleaners(ctx, companyId))).map((row) => row.name).sort()).toEqual(["Paused", "Ready", "Starting"]);
});

it("finds a pattern in this quarter's findings behind thousands of older ones, and shows it in Insights", async () => {
  const t = startWithLimits();
  const { as, companyId } = await company(t, "owner-quality", "Quality Co");
  const now = Date.now();
  await t.run(async (ctx) => {
    const member = (await ctx.db.query("members").collect())[0];
    const customerId = await ctx.db.insert("customers", { companyId, name: "Pat", kind: "home", status: "active", createdAt: 0 });
    const propertyId = await ctx.db.insert("properties", { companyId, customerId, address: { line1: "1 Test Street", city: "Testville", region: "TX", postalCode: "78701" }, kind: "home", status: "active", createdAt: 0 });
    const finding = async (category: "access_limitation" | "service_miss", at: number) => {
      const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "Visit", requiredSkills: [], startsAt: at, endsAt: at + 1, status: "completed", createdAt: at });
      const caseId = await ctx.db.insert("qualityCases", { companyId, jobId, customerId, propertyId, key: `case-${category}-${at}`, stage: "closed", origin: "owner_report", title: "Missed", happened: "Missed", doing: "Nothing", cleanerIds: [], areas: [], urgency: "normal", restricted: false, dueAt: at, revision: 1, createdAt: at, updatedAt: at } as never);
      await ctx.db.insert("qualityFindings", { companyId, caseId, category, statement: "The bathroom was not done.", areas: ["Bathroom"], state: "reviewed", supporting: [], conflicting: [], missing: [], suggestedBy: "person", reviewedBy: member._id, reviewedAt: at, revision: 1, history: [], createdAt: at, updatedAt: at });
    };
    for (let i = 0; i < 2100; i += 1) await finding("access_limitation", now - 400 * DAY + i);
    for (let i = 0; i < 4; i += 1) await finding("service_miss", now - 2 * DAY + i);
  });
  expect(await t.run(async (ctx) => scanPatterns(ctx, (await ctx.db.get(companyId))!, now))).toBe(1);
  const seen = await as.query(api.quality.insights, { companyId });
  expect(seen.patterns).toEqual([expect.objectContaining({ category: "service_miss", area: "Bathroom", cases: 4 })]);
}, 60_000);

it("shows Knowledge in use behind a thousand entries put away", async () => {
  const t = startWithLimits();
  const { as, companyId } = await company(t, "owner-library", "Library Co");
  await t.run(async (ctx) => {
    const collectionId = await ctx.db.insert("knowledgeCollections", { companyId, name: "Policies", order: 0, createdAt: 0 });
    const put = (title: string, status: "approved" | "archived") => ctx.db.insert("knowledgeEntries", { companyId, collectionId, title, status, kind: "policy", access: "everyone", agents: [], external: false, appliesTo: {}, latestVersion: 1, origin: "manual", fingerprint: title, createdAt: 0, updatedAt: 0 } as never);
    for (let i = 0; i < 1100; i += 1) await put(`Old ${i}`, "archived");
    await put("Our pets policy", "approved");
  });
  expect(JSON.stringify(await as.query(api.knowledgeBase.library, { companyId }))).toContain("Our pets policy");
});

it("sees an open role behind years of closed ones when it says how far Recruiter's setup has come", async () => {
  const t = start();
  const { companyId } = await company(t, "owner-roles", "Roles Co");
  await t.run(async (ctx) => {
    const createdBy = (await ctx.db.query("members").collect())[0]._id;
    const role = (title: string, status: "open" | "closed") => ctx.db.insert("hiringNeeds", { companyId, title, titleAliases: [], responsibilities: "", serviceTypes: [], location: "", coverageAreas: [], requiredAvailability: "", requiredSkills: [], engagement: "contractor", openings: 1, questions: [], criteria: [], status, createdBy, createdAt: 0 });
    for (let i = 0; i < 60; i += 1) await role(`Old ${i}`, "closed");
    await role("Cleaner", "open");
  });
  expect(await t.run((ctx) => recruiterProgress(ctx, companyId))).toEqual({ kind: "ready", applications: 0 });
});

it("locates the coming visits of a company whose own come after everyone else's first thousand", async () => {
  const t = start();
  const big = await company(t, "owner-big", "Big Co");
  const small = await company(t, "owner-small", "Small Co");
  const now = Date.now();
  const known = await place(t, big.companyId);
  const unknown = await place(t, small.companyId, "9 Late Lane");
  await t.run(async (ctx) => {
    const property = (await ctx.db.get(known.propertyId))!;
    await ctx.db.patch(known.propertyId, { geo: { lat: 30, lng: -97, source: "census", forAddress: addressKey(property.address), at: now } });
    for (let i = 0; i < 1100; i += 1) {
      const job = visit(big.companyId, known, now + i * 1000);
      await ctx.db.insert("jobs", job);
    }
    const job = visit(small.companyId, unknown, now + DAY);
    await ctx.db.insert("jobs", job);
  });
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(String(url));
    return new Response(JSON.stringify({ result: { addressMatches: [{ matchedAddress: "9 LATE LN", coordinates: { x: -97.1, y: 30.2 } }] } }), { status: 200 });
  });
  await t.mutation(internal.fieldGeo.sweep, {});
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await t.finishInProgressScheduledFunctions();
  }
  vi.unstubAllGlobals();
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain("Late");
  expect((await t.run((ctx) => ctx.db.get(unknown.propertyId)))!.geo).toMatchObject({ lat: 30.2 });
});

it("asks for drive times for every company with a visit in the next two days", async () => {
  vi.stubEnv("GOOGLE_MAPS_SERVER_KEY", "test-key");
  const t = start();
  const big = await company(t, "owner-big", "Big Co");
  const small = await company(t, "owner-small", "Small Co");
  const now = Date.now();
  const a = await place(t, big.companyId);
  const b = await place(t, small.companyId);
  await t.run(async (ctx) => {
    for (let i = 0; i < 2050; i += 1) {
      const job = visit(big.companyId, a, now + 60_000 + i * 1000);
      await ctx.db.insert("jobs", job);
    }
    const job = visit(small.companyId, b, now + DAY);
    await ctx.db.insert("jobs", job);
  });
  await t.mutation(internal.googleRoutes.sweep, {});
  for (let i = 0; i < 4; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    await t.finishInProgressScheduledFunctions();
  }
  vi.unstubAllEnvs();
  const asked = await t.run(async (ctx) => (await ctx.db.query("googleJobs").collect()).filter((row) => row.kind === "travel_refresh").map((row) => row.companyId));
  expect([...asked].sort()).toEqual([big.companyId, small.companyId].sort());
});

it("counts the whole week for a company with more than 500 visits in it", async () => {
  const t = startWithLimits();
  const { companyId } = await company(t, "owner-week-plan", "Plan Co");
  const now = Date.now();
  const where = await place(t, companyId);
  for (let part = 0; part < 7; part += 1) {
    await t.run(async (ctx) => {
      for (let i = 0; i < 100; i += 1) {
        const job = visit(companyId, where, now + (part * 100 + i + 1) * 10 * 60_000);
        await ctx.db.insert("jobs", job);
      }
    });
  }
  expect(await t.run((ctx) => weekAhead(ctx as never, companyId, now))).toMatchObject({ visits: 700, covered: 0, uncovered: 700 });
});
