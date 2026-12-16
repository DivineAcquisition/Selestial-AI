import { describe, expect, test } from "vitest";

import { infrastructureMonth, SCALE_POINTS } from "./infrastructure";
import { INFRA_PRICES } from "./providerPrices";

describe("infrastructure at scale", () => {
  test("totals never fall as companies are added, and per-company cost falls with scale", () => {
    let last = 0;
    for (const count of SCALE_POINTS) {
      const month = infrastructureMonth(count);
      expect(month.totalCents).toBeGreaterThanOrEqual(last);
      last = month.totalCents;
    }
    expect(infrastructureMonth(1_000).perCompanyCents).toBeLessThan(infrastructureMonth(5).perCompanyCents);
  });

  test("unknown vendors are named and never counted as zero", () => {
    const month = infrastructureMonth(100);
    expect(month.complete).toBe(false);
    expect(month.unknown).toContain("Clerk");
    for (const row of INFRA_PRICES.filter((price) => price.label === "UNKNOWN")) expect(row.cents).toBeNull();
  });
});
