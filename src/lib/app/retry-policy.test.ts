import { describe, expect, it } from "vitest";

import { backoffDelay, mayRetry, nextCheckIn, RETRY_RULES } from "./retry-policy";

describe("the retry policy", () => {
  it("never retries anything that could have an outside effect, a refusal, or a permission problem", () => {
    for (const kind of ["side_effect", "validation", "permission"] as const) {
      expect(mayRetry(RETRY_RULES[kind], 1, 0, 1)).toBe(false);
      expect(nextCheckIn(RETRY_RULES[kind], 1, 0, 1)).toBeNull();
    }
  });

  it("backs off exponentially with jitter, capped", () => {
    const rule = RETRY_RULES.read;
    expect(backoffDelay(rule, 1, () => 0)).toBe(500);
    expect(backoffDelay(rule, 1, () => 1)).toBe(1_000);
    expect(backoffDelay(rule, 3, () => 1)).toBe(4_000);
    expect(backoffDelay(rule, 10, () => 1)).toBe(rule.maxMs);
    expect(backoffDelay(rule, 10, () => 0)).toBe(rule.maxMs / 2);
  });

  it("stops polling after its count or its time budget, whichever comes first", () => {
    const rule = RETRY_RULES.status_check;
    expect(nextCheckIn(rule, 1, 0, 0, () => 1)).toBe(15_000);
    expect(nextCheckIn(rule, rule.retries + 1, 0, 0)).toBeNull();
    expect(nextCheckIn(rule, 2, 0, rule.budgetMs)).toBeNull();
    // Never scheduled past the budget.
    expect(nextCheckIn(rule, 8, 0, rule.budgetMs - 1_000, () => 1)).toBe(1_000);
  });
});
