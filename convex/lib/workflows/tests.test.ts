import { describe, expect, it } from "vitest";

import type { Id } from "../../_generated/dataModel";
import { applyTest, armFor } from "./tests";

const TEST = "k57test0000000000000000000000000" as Id<"workflowTests">;
const live = { revision: 3, afterDays: 30, perWeek: 5, followUpDays: 3 };
const company = { workflowTests: [{ key: "retention.return_offers" as const, testId: TEST, revision: 3, rule: JSON.stringify({ afterDays: 30, perWeek: 5 }) }] };

describe("one-setting test assignment", () => {
  it("gives the same record the same side every time, and splits records about half and half", () => {
    const keys = Array.from({ length: 2000 }, (_, index) => `record-${index}`);
    const sides = keys.map((key) => armFor(TEST, key));
    expect(keys.map((key) => armFor(TEST, key))).toEqual(sides);
    const b = sides.filter((arm) => arm === "b").length;
    expect(b).toBeGreaterThan(900);
    expect(b).toBeLessThan(1100);
    // Another test splits the same records differently.
    expect(keys.map((key) => armFor("another" as Id<"workflowTests">, key))).not.toEqual(sides);
  });

  it("tags the live rule for side a, replaces it whole for side b, and leaves it alone without a test, a key or the same revision", () => {
    const a = Array.from({ length: 50 }, (_, index) => `r${index}`).find((key) => armFor(TEST, key) === "a")!;
    const b = Array.from({ length: 50 }, (_, index) => `r${index}`).find((key) => armFor(TEST, key) === "b")!;
    expect(applyTest(company, "retention.return_offers", live, a)).toEqual({ ...live, test: { id: TEST, arm: "a" } });
    // The change's rule has no follow-up: the live one's is not carried over.
    expect(applyTest(company, "retention.return_offers", live, b)).toEqual({ revision: 3, afterDays: 30, perWeek: 5, test: { id: TEST, arm: "b" } });
    expect(applyTest(company, "retention.return_offers", live, undefined)).toBe(live);
    expect(applyTest(company, "care.complaint_handling", live, b)).toBe(live);
    expect(applyTest(company, "retention.return_offers", { ...live, revision: 4 }, b)).toEqual({ ...live, revision: 4 });
    expect(applyTest({}, "retention.return_offers", live, b)).toBe(live);
  });
});
