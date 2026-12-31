/**
 * @vitest-environment edge-runtime
 *
 * Capacity of the screens a team opens all day, at Operate (25 cleaners), Expand (75) and large
 * (400 / 5,000 / 20,000) size. Runs in convex-test with Convex's per-call limits on. Timings here are
 * harness time, not production time; a call that reads past a limit fails outright.
 *
 * Synthetic records only. Never production.
 */
import { writeFileSync } from "node:fs";

import { expect, it } from "vitest";

import { company, startWithLimits } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const DAY = 86_400_000;
const SIZES = {
  operate: { customers: 200, cleaners: 25, jobs: 800 },
  expand: { customers: 600, cleaners: 75, jobs: 2400 },
  large: { customers: 5000, cleaners: 400, jobs: 20000 },
} as const;

type SizeName = keyof typeof SIZES;

async function seed(t: ReturnType<typeof startWithLimits>, companyId: Id<"companies">, size: (typeof SIZES)[SizeName], from: number) {
  const places: { customerId: Id<"customers">; propertyId: Id<"properties"> }[] = [];
  const cleaners: Id<"cleaners">[] = [];
  for (let offset = 0; offset < size.customers; offset += 250) {
    const batch = await t.run(async (ctx) => {
      const ids: { customerId: Id<"customers">; propertyId: Id<"properties"> }[] = [];
      for (let i = offset; i < Math.min(offset + 250, size.customers); i++) {
        const customerId = await ctx.db.insert("customers", { companyId, name: `Synthetic Customer ${i}`, kind: "home", status: "active", createdAt: from });
        const propertyId = await ctx.db.insert("properties", { companyId, customerId, address: { line1: `${100 + i} Test Street`, city: "Testville", region: "TX", postalCode: "78701" }, kind: "home", status: "active", createdAt: from });
        ids.push({ customerId, propertyId });
      }
      return ids;
    });
    places.push(...batch);
  }
  for (let offset = 0; offset < size.cleaners; offset += 250) {
    const batch = await t.run(async (ctx) => {
      const ids: Id<"cleaners">[] = [];
      for (let i = offset; i < Math.min(offset + 250, size.cleaners); i++) {
        ids.push(await ctx.db.insert("cleaners", { companyId, name: `Synthetic Cleaner ${i}`, engagement: "contractor", status: i % 8 === 0 ? "onboarding" : "ready", skills: ["standard"], serviceAreas: ["78701"], createdAt: from }));
      }
      return ids;
    });
    cleaners.push(...batch);
  }
  for (let offset = 0; offset < size.jobs; offset += 250) {
    await t.run(async (ctx) => {
      for (let i = offset; i < Math.min(offset + 250, size.jobs); i++) {
        const place = places[i % places.length];
        const startsAt = from + (i % 90) * DAY + (8 + (i % 9)) * 3_600_000;
        const jobId = await ctx.db.insert("jobs", { companyId, customerId: place.customerId, propertyId: place.propertyId, serviceType: "standard", scope: "Synthetic visit", requiredSkills: ["standard"], startsAt, endsAt: startsAt + 2 * 3_600_000, status: startsAt < from + 45 * DAY ? "completed" : "scheduled", createdAt: from });
        if (i % 10 !== 0) {
          await ctx.db.insert("assignments", { companyId, jobId, cleanerId: cleaners[Math.floor(i / 90) % cleaners.length], status: "accepted", scope: "Synthetic visit", payCents: 6000, offeredAt: from, respondBy: from, respondedAt: from, jobStartsAt: startsAt });
        }
      }
    });
  }
}

async function time<T>(work: () => Promise<T>): Promise<{ ok: true; ms: number; value: T } | { ok: false; error: string }> {
  const started = performance.now();
  try {
    const value = await work();
    return { ok: true, ms: Math.round(performance.now() - started), value };
  } catch (caught) {
    return { ok: false, error: String((caught as { data?: { message?: string }; message?: string })?.data?.message ?? (caught as Error)?.message ?? caught).split("\n")[0].slice(0, 240) };
  }
}

function rowsOf(value: unknown): number | null {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === "object") {
    const row = value as { rows?: unknown[]; page?: unknown[]; visits?: unknown[] };
    if (Array.isArray(row.rows)) return row.rows.length;
    if (Array.isArray(row.page)) return row.page.length;
    if (Array.isArray(row.visits)) return row.visits.length;
  }
  return null;
}

it("keeps the main screens inside Convex limits at Operate size", async () => {
  const t = startWithLimits();
  const { as, companyId } = await company(t, "capacity-ci", "Capacity CI");
  const now = Date.now();
  await seed(t, companyId, SIZES.operate, now - 45 * DAY);
  const directory = await as.query(api.workforce.directory, { companyId, asOf: now });
  expect(directory.rows).toHaveLength(SIZES.operate.cleaners);
  const customers = await as.query(api.customers.list, { companyId });
  expect(customers).toHaveLength(SIZES.operate.customers);
  const visits = await as.query(api.jobs.listPage, { companyId, from: now, to: now + 30 * DAY, paginationOpts: { numItems: 100, cursor: null } });
  expect(visits.page.length).toBeGreaterThan(0);
  const week = await as.query(api.overview.schedulePage, { companyId, asOf: now, view: "week", paginationOpts: { numItems: 100, cursor: null } });
  expect(week.page.length).toBeGreaterThan(0);
  await as.query(api.overview.today, { companyId, asOf: now });
  await as.query(api.overview.sidebar, { companyId, asOf: now });
}, 120_000);

it.skipIf(!process.env.CAPACITY_SCALE)("times the main screens at Operate, Expand and large size", async () => {
  const report: Record<string, unknown> = { ranAt: new Date().toISOString(), backend: "convex-test with transactionLimits", sizes: {} };
  const wanted = (process.env.CAPACITY_SIZES ?? "operate,expand,large").split(",").map((s) => s.trim()).filter((s): s is SizeName => s in SIZES);
  for (const label of wanted) {
    const size = SIZES[label];
    const t = startWithLimits();
    const { as, companyId } = await company(t, `capacity-${label}`, `Capacity ${label}`);
    const now = Date.now();
    const seedStarted = Date.now();
    await seed(t, companyId, size, now - 45 * DAY);
    const reads: [string, () => Promise<unknown>][] = [
      ["Home: today", () => as.query(api.overview.today, { companyId, asOf: now })],
      ["Home: sidebar counts", () => as.query(api.overview.sidebar, { companyId, asOf: now })],
      ["Home: this week", () => as.query(api.overview.week, { companyId, asOf: now })],
      ["Schedule: week", () => as.query(api.overview.schedule, { companyId, asOf: now, view: "week" })],
      ["Dispatch: board (week)", () => as.query(api.dispatchViews.board, { companyId, from: now, to: now + 7 * DAY })],
      ["Dispatch: overview (week)", () => as.query(api.dispatchViews.overview, { companyId, from: now, to: now + 7 * DAY })],
      ["Clients: directory, first page", () => as.query(api.clients.directory, { companyId, view: "all", paginationOpts: { numItems: 50, cursor: null } })],
      ["Cleaners: directory", () => as.query(api.workforce.directory, { companyId, asOf: now })],
      ["Cleaners: week", () => as.query(api.workforce.week, { companyId, from: now, asOf: now })],
      ["Customers: list", () => as.query(api.customers.list, { companyId })],
      ["Cleaners: list", () => as.query(api.cleaners.list, { companyId })],
      ["Visits: next 30 days", () => as.query(api.jobs.list, { companyId, from: now, to: now + 30 * DAY })],
      ["Visits: next 30 days, first page", () => as.query(api.jobs.listPage, { companyId, from: now, to: now + 30 * DAY, paginationOpts: { numItems: 100, cursor: null } })],
      ["Schedule: week, first page", () => as.query(api.overview.schedulePage, { companyId, asOf: now, view: "week", paginationOpts: { numItems: 100, cursor: null } })],
    ];
    const results: Record<string, unknown> = {};
    console.log(`\n${label}: ${size.customers} customers, ${size.cleaners} cleaners, ${size.jobs} visits (seeded in ${Math.round((Date.now() - seedStarted) / 1000)}s)`);
    for (const [title, work] of reads) {
      const result = await time(work);
      const rows = result.ok ? rowsOf(result.value) : null;
      results[title] = result.ok ? { ok: true, ms: result.ms, rows } : { ok: false, error: result.error };
      console.log(`  ${result.ok ? `${String(result.ms).padStart(6)} ms${rows !== null ? `, ${rows} rows` : ""}` : `FAILED: ${result.error}`}  ${title}`);
    }
    (report.sizes as Record<string, unknown>)[label] = { size, results };
  }
  if (process.env.CAPACITY_REPORT) writeFileSync(process.env.CAPACITY_REPORT, JSON.stringify(report, null, 2));
  expect(Object.keys(report.sizes as object).length).toBe(wanted.length);
}, 600_000);
