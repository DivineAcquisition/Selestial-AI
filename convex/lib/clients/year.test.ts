import { describe, expect, it } from "vitest";

import { breaksIn, usualGap } from "./year";

const DAY = 24 * 60 * 60 * 1000;
const at = (...days: number[]) => days.map((d) => d * DAY);

describe("breaks in a client's year", () => {
  it("measures a break against the client's own rhythm", () => {
    expect(usualGap(at(0, 14))).toBeNull();
    expect(usualGap(at(0, 14, 28, 120))).toBe(14 * DAY);
    expect(breaksIn(at(0, 14, 28, 120, 134), 140 * DAY, null)).toEqual([{ from: 28 * DAY, to: 120 * DAY }]);
    // Every quarter is this client's rhythm, not three breaks.
    expect(breaksIn(at(0, 90, 180, 270), 300 * DAY, null)).toEqual([]);
    // A weekly client who misses three weeks on holiday has not stopped.
    expect(breaksIn(at(0, 7, 14, 42, 49), 52 * DAY, null)).toEqual([]);
  });

  it("shows a break still going on, unless a visit is booked", () => {
    expect(breaksIn(at(0, 14, 28), 100 * DAY, null)).toEqual([{ from: 28 * DAY, to: null }]);
    expect(breaksIn(at(0, 14, 28), 100 * DAY, 103 * DAY)).toEqual([]);
  });
});
