import { describe, expect, it } from "vitest";

import { openOn, pickReducer, stillNeeded, type PickState } from "./schedule-state";

const MONDAY = { date: "2027-01-04", startsAt: Date.UTC(2027, 0, 4, 15) };
const TUESDAY = "2027-01-05";
const nine = Date.UTC(2027, 0, 5, 14);
const run = (state: PickState, ...events: Parameters<typeof pickReducer>[1][]) => events.reduce(pickReducer, state);

describe("the day on screen and the time that is reserved", () => {
  it("asks for a new time as soon as another day is on screen, whichever control is pressed", () => {
    const state = run(openOn(MONDAY), { type: "day", date: TUESDAY });
    expect(stillNeeded(openOn(MONDAY), MONDAY, false)).toBeNull();
    expect(stillNeeded(state, MONDAY, false)).toBe("Choose an arrival time for Tuesday, January 5.");
    // Going back to the day that is still reserved needs nothing more.
    expect(stillNeeded(run(state, { type: "day", date: MONDAY.date }), MONDAY, false)).toBeNull();
  });
  it("waits for the answer, takes one press at a time and ignores an older answer", () => {
    const asked = run(openOn(MONDAY), { type: "day", date: TUESDAY }, { type: "ask", startsAt: nine });
    expect(stillNeeded(asked, MONDAY, false)).toContain("Reserving");
    expect(run(asked, { type: "ask", startsAt: nine + 3_600_000 })).toBe(asked);
    const again = run(asked, { type: "answer", press: 1, ok: false, why: "That time was just taken." }, { type: "ask", startsAt: nine + 3_600_000 });
    expect(run(again, { type: "answer", press: 1, ok: true })).toBe(again);
    expect(run(again, { type: "answer", press: 2, ok: true })).toMatchObject({ asking: null, error: null });
  });
  it("keeps saying what is missing after a time was refused, and after the held time ended", () => {
    const refused = run(openOn(MONDAY), { type: "day", date: TUESDAY }, { type: "ask", startsAt: nine }, { type: "answer", press: 1, ok: false, why: "That time was just taken." });
    expect(refused.error).toBe("That time was just taken.");
    expect(stillNeeded(refused, MONDAY, false)).toContain("Tuesday, January 5");
    expect(stillNeeded(openOn(MONDAY), MONDAY, true)).toContain("held time ended");
    expect(stillNeeded(openOn(null), null, false)).toBe("Choose a date and an arrival time.");
  });
});
