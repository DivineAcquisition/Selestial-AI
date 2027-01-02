#!/usr/bin/env node
/**
 * Capacity on synthetic data (docs/launch/capacity.md). Seeds one company on a throwaway backend at two sizes
 * and times the reads a team opens all day, as a signed-in Owner with a real development sign-in token.
 *
 *   operate: 200 customers, 25 cleaners, 800 visits over 90 days
 *   expand: 600 customers, 75 cleaners, 2,400 visits over 90 days
 *   small: 500 customers, 50 cleaners, 2,000 visits over 90 days (a single-location company)
 *   large: 5,000 customers, 400 cleaners, 20,000 visits over 90 days (a larger, multi-location company)
 *
 * Each read runs five times. The first run is the cold one and is reported on its own: the backend caches a
 * query's result, so the later runs mostly measure the cache (their median is reported as "cached"). A read
 * that fails (for example by reading past the backend's per-call limits) is recorded as failed with its error. Same environment and
 * safety checks as tests/backend/journeys.mjs: loopback backend only, development sign-in only.
 *
 *   CONVEX_SELF_HOSTED_URL, CONVEX_SELF_HOSTED_ADMIN_KEY, CLERK_SECRET_KEY (or CLERK_E2E_PROXY=1)
 *   CAPACITY_REPORT  optional JSON path;  CAPACITY_SIZES  optional, e.g. "small" or "small,large"
 */
import { writeFileSync } from "node:fs";

import { ConvexHttpClient } from "convex/browser";

import { assertDevelopment, removeTestPeople, testPerson } from "./clerk-dev.mjs";

const URL_ = process.env.CONVEX_SELF_HOSTED_URL?.trim() ?? "";
const ADMIN_KEY = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY?.trim() ?? "";
if (!["127.0.0.1", "localhost", "::1"].includes(new URL(URL_).hostname) || !ADMIN_KEY) throw new Error("A throwaway backend on this machine only (CONVEX_SELF_HOSTED_URL, CONVEX_SELF_HOSTED_ADMIN_KEY).");

const SIZES = {
  operate: { customers: 200, cleaners: 25, jobs: 800 },
  expand: { customers: 600, cleaners: 75, jobs: 2400 },
  small: { customers: 500, cleaners: 50, jobs: 2000 },
  large: { customers: 5000, cleaners: 400, jobs: 20000 },
};
const DAY = 86_400_000;

const admin = new ConvexHttpClient(URL_);
admin.setAdminAuth(ADMIN_KEY);

/** Seeding writes fast enough to meet the backend's write-rate limit; wait and try the same batch again. */
async function seeding(name, args) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await admin.mutation(name, args);
    } catch (caught) {
      if (!String(caught?.message ?? caught).includes("TooManyWrites") || attempt >= 8) throw caught;
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
}

async function seed(companyId, size, from) {
  const places = [];
  for (let offset = 0; offset < size.customers; offset += 500) places.push(...(await seeding("capacitySeed:customers", { companyId, offset, count: Math.min(500, size.customers - offset) })));
  for (let offset = 0; offset < size.cleaners; offset += 500) await seeding("capacitySeed:cleaners", { companyId, offset, count: Math.min(500, size.cleaners - offset) });
  // The visits are spread over all properties; send a slice of places per batch to keep each call small.
  for (let offset = 0; offset < size.jobs; offset += 500) {
    const slice = places.slice((offset / 500) * 50 % places.length, ((offset / 500) * 50 % places.length) + 50);
    await seeding("capacitySeed:jobs", { companyId, places: slice.length ? slice : places.slice(0, 50), offset, count: Math.min(500, size.jobs - offset), from, days: 90 });
  }
}

function reads(companyId, now) {
  const week = { from: now, to: now + 7 * DAY };
  return [
    ["Home: today", "overview:today", { companyId, asOf: now }],
    ["Home: sidebar counts", "overview:sidebar", { companyId, asOf: now }],
    ["Home: this week", "overview:week", { companyId, asOf: now }],
    ["Schedule: week", "overview:schedule", { companyId, asOf: now, view: "week" }],
    ["Dispatch: board (week)", "dispatchViews:board", { companyId, ...week }],
    ["Dispatch: overview (week)", "dispatchViews:overview", { companyId, ...week }],
    ["Dispatch: board page (week)", "dispatchViews:boardPage", { companyId, ...week, paginationOpts: { numItems: 50, cursor: null } }],
    ["Clients: who needs you", "clients:needYou", { companyId, view: "all" }],
    ["Clients: view counts", "clients:overview", { companyId }],
    ["Clients: directory, first page", "clients:directory", { companyId, view: "all", paginationOpts: { numItems: 50, cursor: null } }],
    ["Cleaners: directory", "workforce:directory", { companyId, asOf: now }],
    ["Customers: list", "customers:list", { companyId }],
    ["Cleaners: list", "cleaners:list", { companyId }],
    ["Visits: next 30 days", "jobs:list", { companyId, from: now, to: now + 30 * DAY }],
    ["Visits: next 30 days, first page", "jobs:listPage", { companyId, from: now, to: now + 30 * DAY, paginationOpts: { numItems: 100, cursor: null } }],
    ["Schedule: week, first page", "overview:schedulePage", { companyId, asOf: now, view: "week", paginationOpts: { numItems: 100, cursor: null } }],
    ["Cleaners: week", "workforce:week", { companyId, from: now, asOf: now }],
  ];
}

async function time(person, name, args) {
  const runs = [];
  let error = null;
  let rows = null;
  for (let i = 0; i < 5; i++) {
    const client = new ConvexHttpClient(URL_);
    client.setAuth(await person.token());
    const started = performance.now();
    try {
      const result = await client.query(name, args);
      runs.push(performance.now() - started);
      rows = Array.isArray(result) ? result.length : Array.isArray(result?.page) ? result.page.length : null;
    } catch (caught) {
      error = String(caught?.data?.message ?? caught?.message ?? caught).split("\n")[0].slice(0, 200);
      break;
    }
  }
  if (error) return { ok: false, error };
  const cold = runs[0];
  const cached = runs.slice(1).sort((a, b) => a - b);
  return { ok: true, coldMs: Math.round(cold), cachedMedianMs: Math.round((cached[1] + cached[2]) / 2), rows };
}

async function main() {
  await assertDevelopment();
  const wanted = (process.env.CAPACITY_SIZES ?? "operate,expand,large").split(",").map((s) => s.trim()).filter((s) => s in SIZES);
  const report = { ranAt: new Date().toISOString(), backend: URL_, note: "Synthetic data on a self-hosted backend on one machine; production adds network distance and runs on Convex's own hardware.", sizes: {} };
  const now = Date.now();
  for (const label of wanted) {
    const size = SIZES[label];
    const owner = await testPerson(`capacity-${label}`);
    const client = new ConvexHttpClient(URL_);
    client.setAuth(await owner.token());
    const companyId = await client.mutation("companies:create", { acceptTerms: (await client.query("agreements:currentTerms", {})).documentId, name: `Capacity ${label}`, timezone: "America/Chicago" });
    const seedStarted = Date.now();
    await seed(companyId, size, now - 45 * DAY);
    console.log(`\n${label}: ${size.customers} customers, ${size.cleaners} cleaners, ${size.jobs} visits (seeded in ${Math.round((Date.now() - seedStarted) / 1000)}s)`);
    const results = {};
    for (const [title, name, args] of reads(companyId, now)) {
      const result = await time(owner, name, args);
      results[title] = { fn: name, ...result };
      console.log(`  ${result.ok ? `${String(result.coldMs).padStart(6)} ms cold, ${String(result.cachedMedianMs).padStart(4)} ms cached${result.rows !== null ? `, ${result.rows} rows` : ""}` : `FAILED: ${result.error}`}  ${title}`);
    }
    report.sizes[label] = { size, results };
  }
  if (process.env.CAPACITY_REPORT) writeFileSync(process.env.CAPACITY_REPORT, JSON.stringify(report, null, 2));
  await removeTestPeople();
}

await main();
