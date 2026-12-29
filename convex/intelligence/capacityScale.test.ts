/**
 * @vitest-environment edge-runtime
 *
 * The demand check on a large team that is short of people, which is when it does the most: every visit and cleaner read
 * under Convex's limits, and up to 60 ways out tried. Convex stops a function after one second of its own work, and
 * nearly all of this one's was reading the clock, so what is counted is clock readings: the same on any machine.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { dispatchTestEnv, setup } from "../../tests/dispatchHarness";
import { HOUR, JOB_START, start } from "../../tests/harness";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { AreaDemand } from "./capacity";
import { simulateCapacity } from "./simulate";

const clock = vi.hoisted(() => ({ readings: 0 }));
vi.mock("../lib/availability", async (original) => {
  const real = await original<typeof import("../lib/availability")>();
  return { ...real, localParts: (...args: Parameters<typeof real.localParts>) => { clock.readings += 1; return real.localParts(...args); } };
});

let undo = () => {};
beforeEach(() => {
  undo = dispatchTestEnv();
});
afterEach(() => undo());

it("finds the shortfall and the ways out for 150 cleaners and 200 visits, reading each cleaner's hours once", async () => {
  const s = await setup(["Lena"], {}, start(true));
  const at = Date.now();
  await s.t.run(async (ctx) => {
    const { _id, _creationTime, ...like } = (await ctx.db.get(s.cleaners.Lena))!;
    void [_id, _creationTime];
    for (let i = 0; i < 150; i += 1) {
      const cleanerId = await ctx.db.insert("cleaners", { ...like, name: `Cleaner ${i}`, phone: `+1555${2_000_000 + i}` });
      for (const weekday of [1, 2, 3, 4, 5]) await ctx.db.insert("availabilityWindows", { companyId: s.companyId, cleanerId, weekday, startMinute: 8 * 60 + (i % 4) * 30, endMinute: 9 * 60 + (i % 4) * 30 });
    }
    for (let i = 0; i < 200; i += 1) {
      const startsAt = JOB_START + (i % 4) * 24 * HOUR + (i % 8) * (HOUR / 2);
      await ctx.db.insert("jobs", { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "As booked", requiredSkills: [], startsAt, endsAt: startsAt + 3 * HOUR, requiredCrew: 2, status: "scheduled", createdAt: at });
    }
  });
  clock.readings = 0;
  expect(await s.t.mutation(internal.intelligence.api.observe, { companyId: s.companyId })).toMatchObject({ outcome: "opened" });
  expect(clock.readings).toBeGreaterThan(0);
  expect(clock.readings).toBeLessThan(2_000);
  const found = await s.t.run((ctx) => ctx.db.query("situations").first());
  expect(found).toMatchObject({ kind: "capacity_shortfall", status: "open" });
  expect(found!.capacity!.options!.map((option) => option.kind)).toContain("add_one");
}, 60_000);

it("costs no more clock readings however many ways out it tries", () => {
  const span = { startsAt: JOB_START, endsAt: JOB_START + 4 * HOUR };
  const visits: AreaDemand[] = Array.from({ length: 40 }, () => ({ postalCode: "78701", skills: [], span, crew: 1 }));
  const cleaners = Array.from({ length: 12 }, (_, i) => ({ id: `c${i}` as Id<"cleaners">, skills: [], areas: ["78701"], windows: [2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 8 * 60, endMinute: 10 * 60 })), off: [], busy: [] }));
  clock.readings = 0;
  const sim = simulateCapacity({ cleaners, demand: visits.map((v) => ({ span: v.span, crew: v.crew })), bufferMinutes: 30, timezone: "America/Chicago" }, visits, JOB_START - 24 * HOUR);
  expect(sim.forecasts).toBeGreaterThan(15);
  expect(clock.readings).toBeGreaterThan(0);
  expect(clock.readings).toBeLessThan(500);
});
