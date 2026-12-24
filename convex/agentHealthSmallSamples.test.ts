/**
 * Agent health on few runs. Every eligible run failing is a problem however few there were, and a small sample is said
 * separately: never as "healthy" because there were too few runs to work out a rate.
 */
import { describe, expect, test } from "vitest";

import { operationalState } from "./agentHealth";

const counts = (extra: Partial<Parameters<typeof operationalState>[0]>) => ({ ended: 0, troubled: 0, interrupted: 0, ...extra });

describe("every eligible run failed", () => {
  test.each([1, 2, 3])("%i failed out of as many is a problem, with the small sample said apart", (n) => {
    const verdict = operationalState(counts({ ended: n, troubled: n, failed: n }));
    expect(verdict.state).toBe("failing");
    expect(verdict.condition).toBe("failing");
    expect(verdict.lowSample).toBe(true);
    expect(verdict.words).toContain(n === 1 ? "The only run" : `All ${n} runs`);
  });

  test("older callers that pass only ended and troubled get the same answer", () => {
    for (const n of [1, 2, 3, 4, 40]) expect(operationalState({ ended: n, troubled: n, interrupted: 0 }).state).toBe("failing");
  });

  test("4 of 4 keeps its state and is no longer a small sample", () => {
    expect(operationalState(counts({ ended: 4, troubled: 4, failed: 4 }))).toMatchObject({ state: "failing", lowSample: false });
  });
});

describe("what went wrong is named apart", () => {
  test("all blocked by a plan, a limit or a rule", () => {
    expect(operationalState(counts({ ended: 2, troubled: 2, blocked: 2 }))).toMatchObject({ state: "failing", condition: "blocked" });
  });
  test("all interrupted", () => {
    expect(operationalState(counts({ ended: 1, troubled: 1, interrupted: 1 }))).toMatchObject({ state: "failing", condition: "interrupted" });
  });
  test("all partly done: a problem, but not reported as having done nothing", () => {
    const verdict = operationalState(counts({ ended: 1, troubled: 1, partial: 1 }));
    expect(verdict).toMatchObject({ state: "degraded", condition: "partially_completed" });
    expect(verdict.words).toContain("part");
  });
});

describe("mixed runs", () => {
  test("one failure in two or three is degraded, not healthy", () => {
    expect(operationalState(counts({ ended: 2, troubled: 1, failed: 1 }))).toMatchObject({ state: "degraded", lowSample: true });
    expect(operationalState(counts({ ended: 3, troubled: 1, failed: 1 }))).toMatchObject({ state: "degraded", lowSample: true });
    expect(operationalState(counts({ ended: 3, troubled: 2, failed: 2 }))).toMatchObject({ state: "degraded", lowSample: true });
  });
  test("the thresholds from four runs up are unchanged", () => {
    expect(operationalState(counts({ ended: 4, troubled: 2, failed: 2 })).state).toBe("failing");
    expect(operationalState(counts({ ended: 5, troubled: 1, failed: 1 })).state).toBe("degraded");
    expect(operationalState(counts({ ended: 10, troubled: 1, failed: 1 })).state).toBe("healthy");
    expect(operationalState(counts({ ended: 10, troubled: 1, interrupted: 1 })).state).toBe("degraded");
  });
  test("one good run is healthy so far, and says how little that proves", () => {
    expect(operationalState(counts({ ended: 1 }))).toMatchObject({ state: "healthy", lowSample: true });
  });
});

describe("nothing ended", () => {
  test("no activity, waiting for approval, in progress and only cancelled are four different things", () => {
    expect(operationalState(counts({}))).toMatchObject({ state: "no_activity", condition: "no_activity", lowSample: false });
    expect(operationalState(counts({ awaitingApproval: 2, active: 2 }))).toMatchObject({ state: "no_activity", condition: "awaiting_approval" });
    expect(operationalState(counts({ active: 1 }))).toMatchObject({ state: "no_activity", condition: "in_progress" });
    expect(operationalState(counts({ cancelled: 3 }))).toMatchObject({ state: "no_activity", condition: "cancelled" });
  });
});
