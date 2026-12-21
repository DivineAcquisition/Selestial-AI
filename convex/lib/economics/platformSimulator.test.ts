import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "vitest";

import { bases, month, priceForTarget, renderPlatformReport } from "./platformSimulator";

const REPORT = path.resolve(__dirname, "../../../docs/economics/06-plan-margin-simulation.md");

describe("platform economics simulator", () => {
  test("the committed report is the simulator's current output", () => {
    const text = renderPlatformReport();
    if (process.env.WRITE_ECONOMICS) writeFileSync(REPORT, `${text}\n`);
    expect(readFileSync(REPORT, "utf8")).toBe(`${text}\n`);
  });

  test("an offer with no revenue has no margin: it is an acquisition subsidy", () => {
    const free = month({ offerId: "recruiter_free", scenario: "normal", utilization: 1 });
    expect(free.revenueCents).toBe(0);
    expect(free.grossMarginBps).toBeNull();
    expect(free.status).toBe("Acquisition subsidy");
    expect(free.aiCents).toBeGreaterThan(0);
  });

  test("free use stops at its credits", () => {
    const free = month({ offerId: "recruiter_free", scenario: "normal", percentile: "P99" });
    expect(free.creditsUsed).toBeLessThanOrEqual(free.allowance + 1);
  });

  test("money is whole cents and support is outside gross margin", () => {
    const m = month({ offerId: "operate" });
    for (const value of [m.revenueCents, m.aiCents, m.feesCents, m.infraCents, m.supportCents, m.grossProfitCents]) expect(Number.isInteger(value)).toBe(true);
    expect(m.grossProfitCents).toBe(m.revenueCents - m.aiCents - m.feesCents - m.infraCents);
    expect(m.inclSupportBps!).toBeLessThan(m.grossMarginBps!);
  });

  test("blocking at the allowance never costs more than absorbing the overage", () => {
    for (const offerId of ["launch", "operate", "expand"]) {
      const absorbed = month({ offerId, percentile: "P95" });
      const blocked = month({ offerId, percentile: "P95", enforcement: "blocked" });
      expect(blocked.aiCents).toBeLessThanOrEqual(absorbed.aiCents);
    }
  });

  test("the price a target needs meets that target", () => {
    const b = bases()[2];
    const price = priceForTarget("operate", 7_500, b)!;
    const m = month({ offerId: "operate", basis: b, utilization: 1, priceCents: price });
    expect(m.grossMarginBps!).toBeGreaterThanOrEqual(7_490);
  });
});
