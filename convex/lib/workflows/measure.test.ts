import { describe, expect, it } from "vitest";

import { compare, measure, MIN_SAMPLE, summarize, type MeasuredRow } from "./measure";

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
