/** The brief's four fixtures to the cent, and the formulas' edges (docs/economics/12-delivery-margin.md). */
import { describe, expect, test } from "vitest";

import { aiRoomUsd, cohort, deliveryMargin, demandOf, feesUsd, marginBand, minimumPriceUsd, planBudgetUsd, sharedUsd, trialSubsidy, underLimit, USAGE_USD } from "./delivery";

const FIXTURE = { sharedUsd: 85.55 };

describe("25 identical Operate companies", () => {
  test.each([
    [199, 42.5, 4_975, 1_635.9, 67.1],
    [199, 50, 4_975, 1_823.4, 63.3],
    [349, 42.5, 8_725, 1_770.9, 79.7],
    [349, 50, 8_725, 1_958.4, 77.6],
  ])("$%d with $%d of AI", (priceUsd, aiUsd, revenue, cost, margin) => {
    const row = cohort([{ offerId: "operate", count: 25, priceUsd, aiUsd }], FIXTURE);
    expect(row.revenue).toBeCloseTo(revenue, 6);
    expect(row.cost).toBeCloseTo(cost, 6);
    expect(Math.round(row.margin! * 1_000) / 10).toBe(margin);
  });

  test("the planning total for shared bills holds at 25 companies and grows once included amounts run out", () => {
    expect(sharedUsd(25)).toBe(85.55);
    expect(sharedUsd(25, false)).toBeCloseTo(65.55, 6);
    expect(sharedUsd(100)).toBeGreaterThan(85.55);
  });
});

describe("the formulas", () => {
  const base = { revenue: 349, support: 12, usage: USAGE_USD, shared: 85.55 / 25 };
  test("the most AI a margin allows gives exactly that margin", () => {
    for (const margin of [0.65, 0.75, 0.8]) expect(deliveryMargin({ ...base, ai: aiRoomUsd(base, margin) })).toBeCloseTo(margin, 10);
  });
  test("the lowest price for a margin gives exactly that margin", () => {
    for (const margin of [0.65, 0.75, 0.8]) {
      const revenue = minimumPriceUsd({ ...base, ai: 42.5 }, margin)!;
      expect(deliveryMargin({ ...base, revenue, ai: 42.5 })).toBeCloseTo(margin, 10);
    }
    expect(minimumPriceUsd({ ...base, ai: 1 }, 0.97)).toBeNull();
  });
  test("no plan's budget passes the ceiling or its own approved limit, and one that can't pay for AI says so", () => {
    expect(planBudgetUsd({ ...base, revenue: 5_000 }, 0.75).usd).toBe(45);
    expect(planBudgetUsd({ ...base, revenue: 5_000 }, 0.75, 900).usd).toBe(50);
    expect(planBudgetUsd(base, 0.75, 20).usd).toBe(20);
    expect(planBudgetUsd({ ...base, revenue: 20 }, 0.75)).toEqual({ usd: 0, feasible: false });
  });
  test("no revenue is a cost in dollars, not a margin, and carries no fee", () => {
    expect(deliveryMargin({ ...base, revenue: 0, ai: 5 })).toBeNull();
    expect(marginBand(null)).toBe("subsidy");
    expect(feesUsd(0)).toBe(0);
    expect(trialSubsidy({ aiUsd: 9.95, supportUsd: 0, conversion: 0.25 })).toEqual({ perTrial: 10, perCustomer: 40 });
    expect(trialSubsidy({ aiUsd: 1, supportUsd: 0, conversion: 0 }).perCustomer).toBeNull();
  });
  test("bands turn at 65, 75 and 80", () => {
    expect([0.6499, 0.65, 0.7499, 0.75, 0.8].map(marginBand)).toEqual(["problem", "watch", "watch", "target", "aim"]);
  });
});

describe("demand under a limit", () => {
  const tasks = [
    { task: "chat_response_standard" as const, units: 100, usd: 10 },
    { task: "agent_run" as const, units: 50, usd: 20 },
    { task: "campaign_generation" as const, units: 5, usd: 5 },
    { task: "video_generation" as const, units: 1, usd: 3 },
  ];
  test("people waiting are served first, refused work is kept apart, and nothing over the limit counts as done", () => {
    const row = underLimit(tasks, 20, new Set(["video_generation"]));
    expect(row).toMatchObject({ demandUsd: 38, blockedUsd: 3, spentUsd: 20, deferredUsd: 15, firstCompletedShare: 1, blockedUnits: 1 });
    expect(row.completedShare).toBeCloseTo((100 + 25) / 156, 10);
    expect(underLimit(tasks, 0)).toMatchObject({ spentUsd: 0, completedShare: 0 });
    expect(underLimit(tasks, 1_000)).toMatchObject({ spentUsd: 38, blockedUsd: 0, deferredUsd: 0, deferredUnits: 0 });
  });
  test("spending never passes the limit at any load", () => {
    for (const offerId of ["recruiter", "launch", "operate", "expand"]) for (const load of ["ordinary", "heavy", "peak", "full_credits", "one_expensive"] as const) expect(underLimit(demandOf(offerId, load), 45).spentUsd).toBeLessThanOrEqual(45);
  });
  test("a mixed portfolio is weighted by what companies pay, not averaged", () => {
    const mixed = cohort([{ offerId: "recruiter", count: 24, aiUsd: 40 }, { offerId: "operate", count: 1, aiUsd: 10 }], { sharedUsd: 0 });
    expect(mixed.margin).toBeCloseTo((mixed.revenue - mixed.cost) / mixed.revenue, 12);
    expect(mixed.companies).toBe(25);
  });
});
