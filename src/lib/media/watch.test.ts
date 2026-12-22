import { describe, expect, it } from "vitest";

import { marksReached, playedShare } from "./watch";

const ranges = (...list: [number, number][]) => ({ length: list.length, start: (i: number) => list[i][0], end: (i: number) => list[i][1] });

describe("watch marks", () => {
  it("lists every mark passed so far", () => {
    expect(marksReached(0)).toEqual([]);
    expect(marksReached(0.249)).toEqual([]);
    expect(marksReached(0.25)).toEqual([25]);
    expect(marksReached(0.8)).toEqual([25, 50, 75]);
    expect(marksReached(1)).toEqual([25, 50, 75, 90]);
    expect(marksReached(Number.NaN)).toEqual([]);
  });
});

describe("the share of a file that was played", () => {
  it("counts only the parts played, so skipping to the end is not a full view", () => {
    expect(playedShare(ranges([0, 10], [80, 100]), 100)).toBeCloseTo(0.3);
    expect(playedShare(ranges([0, 100.2]), 100)).toBe(1);
  });

  it("is zero until the length is known", () => {
    expect(playedShare(ranges([0, 5]), Number.NaN)).toBe(0);
    expect(playedShare(ranges(), 0)).toBe(0);
  });
});
