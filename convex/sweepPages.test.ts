/**
 * @vitest-environment edge-runtime
 *
 * Jobs that go through every company's visits a page at a time must keep one time from first page to last. Convex refuses
 * a cursor whose range has moved, so a job that asks the clock again stops after its first page, and nobody past it is
 * looked at. The test harness doesn't refuse, so what is carried is checked here.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { dispatchTestEnv, setup } from "../tests/dispatchHarness";
import { HOUR, NOW } from "../tests/harness";
import { internal } from "./_generated/api";

let undo = () => {};
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => undo());

it.each([
  ["the day-of-service watch", "dispatchOps.js:monitor", internal.dispatchOps.monitor],
  ["the search for uncovered visits", "dispatch.js:sweep", internal.dispatch.sweep],
  ["the demand check", "intelligence/api.js:sweep", internal.intelligence.api.sweep],
] as const)("%s goes on from the time it began", async (_, name, sweep) => {
  const s = await setup(["Lena"]);
  await s.t.run(async (ctx) => {
    for (let i = 0; i < 201; i += 1) await ctx.db.insert("jobs", { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "As booked", requiredSkills: [], startsAt: NOW + HOUR + i * 60_000, endsAt: NOW + 2 * HOUR + i * 60_000, status: "scheduled", createdAt: NOW });
  });
  const next = async () => (await s.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).filter((row) => row.name.replace(/\.js/, "") === name.replace(/\.js/, "")).map((row) => row.args[0] as { now?: number; cursor?: string });
  await s.t.mutation(sweep, {});
  const [second] = await next();
  expect(second).toMatchObject({ cursor: expect.any(String), now: expect.any(Number) });
  // The second page is asked for later, and still in the first one's terms.
  vi.setSystemTime(second.now! + 5_000);
  await s.t.mutation(sweep, second);
  for (const later of await next()) expect(later.now).toBe(second.now);
});

// The same promise for every paged read, whoever writes the next one: a range measured from the clock takes its time from what
// the page before handed on.
const sources = import.meta.glob(["./**/*.ts", "!./**/*.test.ts", "!./_generated/**"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
it("every paged read whose range is measured from the clock carries the time it began", () => {
  const reads: string[] = [];
  const asksAgain: string[] = [];
  for (const [file, source] of Object.entries(sources)) {
    for (const match of source.matchAll(/\.paginate\(/g)) {
      const query = source.slice(source.lastIndexOf("ctx.db", match.index), match.index);
      // One read, from the table to its page, and nothing before it.
      if (query.includes(";") || !/Date\.now\(\)|\bnow\b/.test(query)) continue;
      const line = `${file}:${source.slice(0, match.index).split("\n").length}`;
      reads.push(line);
      // A helper is handed the time; a scheduled job reads it from its own arguments first.
      const before = source.slice(0, match.index);
      const from = Math.max(before.lastIndexOf("handler:"), before.lastIndexOf("\nasync function"), before.lastIndexOf("\nexport async function"));
      const body = before.slice(from);
      if (/Date\.now\(\)/.test(query) || !(/args\.(?:now|asOf|before)\b/.test(body) || /^\n(?:export )?async function \w+\([^)]*\bnow\b/.test(body))) asksAgain.push(line);
    }
  }
  expect(reads.length).toBeGreaterThan(8);
  expect(asksAgain).toEqual([]);
});

it("proposals and offers past their time go on ending from the time the run began", async () => {
  const s = await setup(["Lena"]);
  await s.t.run(async (ctx) => {
    const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "As booked", requiredSkills: [], startsAt: NOW + HOUR, endsAt: NOW + 2 * HOUR, status: "scheduled", createdAt: NOW });
    for (let i = 0; i < 201; i += 1) {
      await ctx.db.insert("approvals", { companyId: s.companyId, agent: "dispatch", action: "dispatch.request_acceptance", summary: "Offer the visit", reason: "Nobody has it.", status: "pending", decideBy: NOW - HOUR + i, createdAt: NOW - 2 * HOUR } as never);
      await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: s.cleaners.Lena, status: "offered", scope: "Clean", payCents: 5000, offeredAt: NOW - 2 * HOUR, respondBy: NOW - HOUR + i, jobStartsAt: NOW + HOUR });
    }
  });
  const pages = async (name: string) => (await s.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).filter((row) => row.name.replace(/\.js/, "") === name).map((row) => row.args[0] as { now?: number; cursor?: string });
  await s.t.mutation(internal.approvals.expireDue, {});
  await s.t.mutation(internal.assignments.expireDue, {});
  for (const name of ["approvals:expireDue", "assignments:expireDue"]) expect(await pages(name)).toEqual([{ cursor: expect.any(String), now: expect.any(Number) }]);
});
