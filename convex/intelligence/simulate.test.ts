import { describe, expect, it } from "vitest";

import { HOUR, JOB_START, NOW } from "../../tests/harness";
import type { Id } from "../_generated/dataModel";
import type { Supply } from "../lib/booking/capacity";
import type { AreaDemand } from "./capacity";
import { MAX_FORECASTS, simulateCapacity } from "./simulate";

const TUESDAY_8AM = JOB_START - 2 * HOUR;

/** One cleaner working 8 to 5 on `weekdays`, and `count` four-hour visits on Tuesday 9 to 1, nobody on them yet. */
function world(weekdays: number[], count: number): { supply: Supply; visits: AreaDemand[] } {
  const visits: AreaDemand[] = Array.from({ length: count }, () => ({ postalCode: "78701", skills: [], span: { startsAt: TUESDAY_8AM + HOUR, endsAt: TUESDAY_8AM + 5 * HOUR }, crew: 1 }));
  return {
    supply: {
      cleaners: [{ id: "c1" as Id<"cleaners">, skills: [], areas: ["78701"], windows: weekdays.map((weekday) => ({ weekday, startMinute: 8 * 60, endMinute: 17 * 60 })), off: [], busy: [] }],
      demand: visits.map((v) => ({ span: v.span, crew: v.crew })),
      bufferMinutes: 30,
      timezone: "America/Chicago",
    },
    visits,
  };
}

describe("bounded simulation of a capacity shortfall", () => {
  it("finds that one more cleaner covers it, and that moving visits can't when nobody works the days after", () => {
    const { supply, visits } = world([2], 3); // 12 hours booked against 9 on Tuesday
    const sim = simulateCapacity(supply, visits, NOW);
    expect(sim.options).toEqual([{ kind: "add_one", label: "One more cleaner on the short days", cleanersAdded: 1, clears: true, shortDaysLeft: 0, shortMinutesLeft: 0, evidenceNeeded: expect.arrayContaining([expect.stringContaining("A real cleaner is hired")]) }]);
    expect(sim.forecasts).toBeLessThanOrEqual(MAX_FORECASTS);
  });

  it("finds the fewest cleaners needed, and visits that fit on a later day with room", () => {
    const { supply, visits } = world([2, 3], 7); // 28 hours on Tuesday; the cleaner also works Wednesdays
    const sim = simulateCapacity(supply, visits, NOW);
    const add = sim.options.find((o) => o.kind === "add_needed")!;
    expect(sim.options[0]).toMatchObject({ kind: "add_one", clears: false });
    expect(add).toMatchObject({ clears: true, cleanersAdded: 3 });
    const move = sim.options.find((o) => o.kind === "move_visits")!;
    // Wednesday has room for two four-hour visits (9 hours), and nobody works the two days after.
    expect(move.moves).toEqual([
      { from: "2027-03-02", to: "2027-03-03" },
      { from: "2027-03-02", to: "2027-03-03" },
    ]);
    expect(move).toMatchObject({ clears: false, shortDaysLeft: 1, shortMinutesLeft: 11 * 60 });
  });

  it("says what it started from, what it assumed, what it doesn't model, and what must be checked before acting", () => {
    const { supply, visits } = world([2, 3], 7);
    const sim = simulateCapacity(supply, visits, NOW);
    expect(sim.assessment).toMatchObject({
      current: expect.stringMatching(/^1 day is short in the next \d+ days, 19 hours short in total\.$/),
      inputs: [expect.stringContaining("1 active cleaner"), expect.stringContaining("7 scheduled visits"), expect.stringContaining("7 of them not yet accepted")],
    });
    expect(sim.assessment!.assumptions.join(" ")).toContain("No real person is meant");
    // Aggregate minutes are not an assignment, and travel isn't modeled: both are said, not implied.
    expect(sim.assessment!.notModeled.join(" ")).toMatch(/Travel time/);
    expect(sim.assessment!.notModeled.join(" ")).toMatch(/doesn't build an assignment/);
    expect(sim.assessment!.modeled.join(" ")).toMatch(/Service areas/);
    for (const option of sim.options) expect(option.evidenceNeeded.length).toBeGreaterThan(0);
    expect(sim.options.find((o) => o.kind === "move_visits")!.evidenceNeeded[0]).toContain("customer agrees");
  });

  it("offers nothing when the days ahead fit, never changes its input, and stays inside its budget", () => {
    const fits = world([2], 2);
    expect(simulateCapacity(fits.supply, fits.visits, NOW)).toMatchObject({ options: [], assessment: null });

    const { supply, visits } = world([2, 3, 4, 5], 15);
    const before = JSON.stringify({ supply, visits });
    const sim = simulateCapacity(supply, visits, NOW);
    expect(JSON.stringify({ supply, visits })).toBe(before);
    expect(sim.forecasts).toBeLessThanOrEqual(MAX_FORECASTS);
    expect(sim.options.find((o) => o.kind === "move_visits")?.moves?.length ?? 0).toBeLessThanOrEqual(10);
  });
});
