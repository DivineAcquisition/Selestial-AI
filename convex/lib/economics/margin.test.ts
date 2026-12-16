import { describe, expect, test } from "vitest";

import { contributionAfterReferralCents, feeCents, figure, marginBps, marginStatus, maxDeliveryBudgetCents, maxProviderBudgetCents, minimumPriceCents, weakest } from "./margin";

const FEES = { percentBps: 290, fixedCents: 30 };

describe("margin formulas", () => {
  test("no margin on zero revenue: an acquisition subsidy", () => {
    expect(marginBps(0, 500)).toBeNull();
    expect(marginBps(-100, 0)).toBeNull();
    expect(marginStatus(null)).toEqual({ id: "acquisition_subsidy", label: "Acquisition subsidy" });
  });

  test("margin in basis points from whole cents", () => {
    expect(marginBps(29_900, 7_475)).toBe(7_500);
    expect(marginBps(10_000, 12_000)).toBe(-2_000);
  });

  test("the owner's status bands, edges included", () => {
    const cases: [number, string][] = [[8_500, "exceptional"], [8_499, "excellent"], [8_000, "excellent"], [7_500, "target"], [7_000, "acceptable"], [6_999, "optimization_required"], [6_000, "optimization_required"], [5_000, "high_risk"], [4_999, "critical"], [0, "critical"], [-1, "loss_making"]];
    for (const [bps, id] of cases) expect(marginStatus(bps).id).toBe(id);
    expect(marginStatus(8_000, { costKnown: false }).id).toBe("unknown");
  });

  test("minimum price meets the target exactly, fees included", () => {
    const price = minimumPriceCents({ fixedCents: 500, variableCents: 6_000, targetBps: 7_500, fees: FEES })!;
    const delivery = 500 + 6_000 + feeCents(price, FEES);
    expect(marginBps(price, delivery)!).toBeGreaterThanOrEqual(7_500);
    const lower = price - 1;
    expect((lower - (500 + 6_000 + feeCents(lower, FEES))) / lower).toBeLessThan(0.75);
    expect(minimumPriceCents({ fixedCents: 1, variableCents: 1, targetBps: 9_800, fees: FEES })).toBeNull();
  });

  test("budgets never go negative", () => {
    expect(maxDeliveryBudgetCents(29_900, 7_500)).toBe(7_475);
    expect(maxProviderBudgetCents(29_900, 7_500, FEES, 600)).toBe(7_475 - 897 - 600);
    expect(maxProviderBudgetCents(1_000, 9_000, FEES, 5_000)).toBe(0);
  });

  test("referral comes out of contribution, rounded down for the partner", () => {
    expect(contributionAfterReferralCents(29_900, 8_000, 2_500)).toBe(29_900 - 8_000 - 7_475);
  });

  test("an unknown figure is never a number, and a total is as weak as its weakest part", () => {
    expect(figure(null, "MEASURED", "x")).toMatchObject({ cents: null, label: "UNKNOWN" });
    expect(figure(100, "UNKNOWN", "x").cents).toBeNull();
    expect(weakest(["MEASURED", "ASSUMED", "ESTIMATED"])).toBe("ASSUMED");
    expect(weakest(["MEASURED", "UNKNOWN"])).toBe("UNKNOWN");
  });
});
