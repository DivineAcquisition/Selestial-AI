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
