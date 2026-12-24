import { describe, expect, it } from "vitest";

import { compare, measure, measureTest, MIN_SAMPLE, summarize, type MeasuredRow } from "./measure";

const DEFS = { starts: "s", outcome: "o", window: "w", dedupe: "d", cost: "c" };
const rows = (revision: number, won: number, lost: number, extra: Partial<MeasuredRow> = {}): MeasuredRow[] => [
  ...Array.from({ length: won }, () => ({ revision, startedAt: 1, state: "finished" as const, outcome: true, messages: 2, ...extra })),
  ...Array.from({ length: lost }, () => ({ revision, startedAt: 1, state: "finished" as const, outcome: false, messages: 2, ...extra })),
];

describe("results by revision", () => {
  it("counts each state, prices messages, and withholds a rate until enough starts have finished", () => {
    const few = summarize(1, [...rows(1, 3, 2), { revision: 1, startedAt: 1, state: "open", outcome: false, messages: 1 }, { revision: 1, startedAt: 1, state: "stopped", outcome: false, messages: 0 }], 0.8);
    expect(few).toMatchObject({ starts: 7, open: 1, finished: 5, stopped: 1, unresolved: 0, outcome: { count: 3, of: 5, rate: null }, messages: 11, costCents: 9, replies: null, approval: null });
    const enough = summarize(1, rows(1, 12, MIN_SAMPLE - 12), null);
    expect(enough.outcome).toEqual({ count: 12, of: MIN_SAMPLE, rate: 0.6 });
    expect(enough.costCents).toBeNull();
  });

  it("counts an unresolved start as judged without the outcome, and replies only once a start has ended", () => {
    const result = summarize(2, [
      { revision: 2, startedAt: 1, state: "unresolved", outcome: false, replied: true, messages: 1, approvalHours: [2, 10] },
      { revision: 2, startedAt: 1, state: "open", outcome: false, replied: false, messages: 1, approvalHours: [4] },
    ], 1);
    expect(result.outcome).toEqual({ count: 0, of: 1, rate: null });
    expect(result.replies).toEqual({ count: 1, of: 1, rate: null });
    expect(result.approval).toEqual({ medianHours: 4, decisions: 3 });
  });

  it("calls a difference clear only when its interval excludes zero, and never calls it a cause", () => {
    const strong = compare(summarize(2, rows(2, 80, 20), null), summarize(1, rows(1, 40, 60), null), "Deals won")!;
    expect(strong.clear).toBe(true);
    expect(strong.differencePoints).toBe(40);
    expect(strong.words).toMatch(/40 points higher under revision 2 than under 1.*not proof that the change caused it/);
    const noise = compare(summarize(2, rows(2, 11, 9), null), summarize(1, rows(1, 10, 10), null), "Deals won")!;
    expect(noise.clear).toBe(false);
    expect(noise.words).toMatch(/no clear difference/);
    expect(compare(summarize(2, rows(2, 5, 5), null), summarize(1, rows(1, 40, 60), null), "Deals won")).toBeNull();
  });

  it("orders revisions newest first and says why nothing is compared", () => {
    expect(measure([], { since: 0, definitions: DEFS, textCents: null, outcomeWords: "x" }).thin).toMatch(/Nothing has started/);
    const out = measure([...rows(1, 30, 30), ...rows(2, 3, 3)], { since: 0, definitions: DEFS, textCents: null, outcomeWords: "x" });
    expect(out.revisions.map((row) => row.revision)).toEqual([2, 1]);
    expect(out.comparison).toBeNull();
    expect(out.thin).toMatch(/6 of the 20 finished starts/);
    const both = measure([...rows(1, 30, 30), ...rows(2, 30, 10)], { since: 0, definitions: DEFS, textCents: null, outcomeWords: "x" });
    expect(both.thin).toBeNull();
    expect(both.comparison).toMatchObject({ newer: 2, older: 1 });
  });
});

describe("one-setting tests", () => {
  const side = (arm: "a" | "b", won: number, lost: number, stopped = 0): MeasuredRow[] => [
    ...rows(1, won, lost, { test: { id: "t1", arm } }),
    ...Array.from({ length: stopped }, () => ({ revision: 1, startedAt: 1, state: "stopped" as const, outcome: false, messages: 1, test: { id: "t1", arm } })),
  ];
  const input = { testId: "t1", revision: 1, textCents: null, outcomeWords: "Came back" };

  it("counts only the test's own records, per side, and says nothing under the sample size", () => {
    const result = measureTest([...side("a", 3, 2), ...side("b", 1, 1), ...rows(1, 9, 9), ...rows(1, 4, 4, { test: { id: "other", arm: "b" } })], input);
    expect(result.a).toMatchObject({ starts: 5, outcome: { count: 3, of: 5, rate: null } });
    expect(result.b).toMatchObject({ starts: 2, outcome: { count: 1, of: 2, rate: null } });
    expect(result.comparison).toBeNull();
    expect(result.guard).toBeNull();
    expect(result.thin).toBe(`Too little to judge yet: each side needs ${MIN_SAMPLE} finished starts, and the smaller has 2. The counts are shown; rates and comparisons wait.`);
    expect(measureTest([], input).thin).toBe("Nothing has started under the test yet.");
  });

  it("puts a clear difference down to the change, and its guardrail trips when the change does clearly worse", () => {
    const better = measureTest([...side("a", 10, 30), ...side("b", 30, 10)], input);
    expect(better.comparison).toMatchObject({ clear: true, differencePoints: 50 });
    expect(better.comparison?.words).toMatch(/^Came back: 50 points higher with the change than without it \(30 of 40 against 10 of 40\)\. Records were split at random/);
    expect(better.guard).toBeNull();
    const worse = measureTest([...side("a", 30, 10), ...side("b", 10, 30)], input);
    expect(worse.guard).toBe("The change did clearly worse on “came back” (10 of 40 against 30 of 40).");
    const noisy = measureTest([...side("a", 20, 20), ...side("b", 22, 18)], input);
    expect(noisy.comparison).toMatchObject({ clear: false });
    expect(noisy.guard).toBeNull();
    // As many come back, but far more stop early with the change: the guardrail trips on that.
    const stops = measureTest([...side("a", 10, 10, 2), ...side("b", 10, 10, 20)], input);
    expect(stops.guard).toBe("More stopped early with the change (20 of 40 against 2 of 22).");
  });
});
