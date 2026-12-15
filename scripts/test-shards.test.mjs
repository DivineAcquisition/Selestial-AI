import { describe, expect, it } from "vitest";

import { balance, loads, readTimings, START_UP_MS, timingsFromReport, TIMINGS_FILE } from "./test-shards.mjs";

describe("balanced test shards", () => {
  const timings = { "a.test.ts": 90_000, "b.test.ts": 60_000, "c.test.ts": 30_000, "d.test.ts": 30_000, "e.test.ts": 1_000, "f.test.ts": 500 };
  const files = Object.keys(timings);

  it("puts every file in exactly one shard", () => {
    for (const count of [1, 2, 3, 4, 7]) {
      const shards = balance(files, timings, count);
      expect(shards).toHaveLength(count);
      expect(shards.flat().sort()).toEqual([...files].sort());
    }
  });

  it("is deterministic whatever order the files come in, so every CI job computes the same split", () => {
    expect(balance([...files].reverse(), timings, 3)).toEqual(balance(files, timings, 3));
  });

  it("separates the slowest files instead of dealing them out by name", () => {
    const shards = balance(files, timings, 2);
    const [first, second] = loads(shards, timings);
    expect(Math.abs(first - second)).toBeLessThanOrEqual(30_000 + START_UP_MS);
    expect(shards.find((shard) => shard.includes("a.test.ts"))).not.toContain("b.test.ts");
  });

  it("still runs a new file with no recorded time, weighed at the median", () => {
    const shards = balance([...files, "new.test.ts"], timings, 3);
    expect(shards.flat()).toContain("new.test.ts");
  });

  it("works with no recorded times at all", () => {
    expect(balance(files, {}, 2).flat().sort()).toEqual([...files].sort());
  });

  it("refuses a nonsense shard count", () => {
    expect(() => balance(files, timings, 0)).toThrow();
  });

  it("reads Vitest's JSON report into relative paths", () => {
    const report = { testResults: [{ name: "/repo/src/a.test.ts", startTime: 1000, endTime: 3500 }, { name: "/repo/convex/b.test.ts", startTime: 0, endTime: 10 }] };
    expect(timingsFromReport(report, "/repo")).toEqual({ "convex/b.test.ts": 10, "src/a.test.ts": 2500 });
  });

  it("has recorded times for the current suite, and splits it within 10% of even", () => {
    const recorded = readTimings(TIMINGS_FILE);
    const names = Object.keys(recorded);
    expect(names.length).toBeGreaterThan(400);
    const split = loads(balance(names, recorded, 4), recorded);
    expect(Math.max(...split) / Math.min(...split)).toBeLessThan(1.1);
  });

  it("reads no times from a missing or broken file instead of failing", () => {
    expect(readTimings("does/not/exist.json")).toEqual({});
  });
});
