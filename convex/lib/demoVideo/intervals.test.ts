import { describe, expect, it } from "vitest";

import {
  DEMO_VIDEO_DURATION_SECONDS,
  marksReached,
  maxPercent,
  mergeIntervals,
  parseContactId,
  parseIntervals,
  progressIncreased,
  tagsForMarks,
  uniqueSeconds,
} from "./intervals";

describe("demo video contact ids", () => {
  it("accepts a GoHighLevel contact id and refuses arrays, merge tags and junk", () => {
    expect(parseContactId("abcd1234")).toBe("abcd1234");
    expect(parseContactId("  abcd1234  ")).toBe("abcd1234");
    expect(parseContactId("{{contact.id}}")).toBeNull();
    expect(parseContactId(["abcd1234"])).toBeNull();
    expect(parseContactId("short")).toBeNull();
    expect(parseContactId("bad id!")).toBeNull();
    expect(parseContactId("")).toBeNull();
    expect(parseContactId(null)).toBeNull();
  });
});

describe("unique watch intervals", () => {
  it("merges overlaps and ignores skipped stretches", () => {
    const merged = mergeIntervals([
      { start: 0, end: 10 },
      { start: 8, end: 20 },
      { start: 80, end: 100 },
    ]);
    expect(merged).toEqual([
      { start: 0, end: 20 },
      { start: 80, end: 100 },
    ]);
    expect(uniqueSeconds(merged)).toBe(40);
    expect(maxPercent(40)).toBe(Math.floor((40 / DEMO_VIDEO_DURATION_SECONDS) * 100));
  });

  it("does not inflate when the same seconds are watched twice", () => {
    const once = mergeIntervals([{ start: 0, end: 56 }]);
    const twice = mergeIntervals([...once, { start: 0, end: 56 }, { start: 10, end: 20 }]);
    expect(uniqueSeconds(twice)).toBe(uniqueSeconds(once));
  });

  it("treats 99% coverage as 100 and lists cumulative marks", () => {
    expect(maxPercent(DEMO_VIDEO_DURATION_SECONDS * 0.99)).toBe(100);
    expect(marksReached(24)).toEqual([]);
    expect(marksReached(25)).toEqual([25]);
    expect(marksReached(75)).toEqual([25, 50, 75]);
    expect(marksReached(100)).toEqual([25, 50, 75, 100]);
    expect(tagsForMarks([25, 50])).toEqual(["demo-video-25", "demo-video-50"]);
  });

  it("never treats a lower reading as an increase", () => {
    expect(progressIncreased(40, 40)).toBe(false);
    expect(progressIncreased(40, 39)).toBe(false);
    expect(progressIncreased(40, 41)).toBe(true);
  });

  it("refuses malformed interval payloads", () => {
    expect(parseIntervals([{ start: 0, end: 10 }])).toEqual([{ start: 0, end: 10 }]);
    expect(parseIntervals([])).toBeNull();
    expect(parseIntervals([{ start: 10, end: 5 }])).toBeNull();
    expect(parseIntervals([{ start: 0, end: 10, extra: 1 }])).toBeNull();
    expect(parseIntervals([{ start: "0", end: 10 }])).toBeNull();
    expect(parseIntervals([{ start: 0, end: 400 }])).toBeNull();
  });

  it("clamps coverage to the current duration so stored progress cannot exceed 100%", () => {
    expect(uniqueSeconds([{ start: 0, end: DEMO_VIDEO_DURATION_SECONDS + 40 }])).toBe(DEMO_VIDEO_DURATION_SECONDS);
    expect(maxPercent(DEMO_VIDEO_DURATION_SECONDS + 40)).toBe(100);
    expect(maxPercent(10_000)).toBe(100);
  });
});
