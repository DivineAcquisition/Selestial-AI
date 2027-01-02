import { describe, expect, it } from "vitest";

import { judgeFindings } from "./evidence";
import { metricWords } from "./metric";
import type { Check } from "./schema";

const option = (weekday: number, label: string, covered: number) => ({ weekday, label, covered, outOf: 8, unverified: 0, sameLead: [], dates: [] });
const check = { options: [option(5, "Fridays at 9:00 AM", 6), option(4, "Thursdays at 9:00 AM", 8)] } as unknown as Check;
const judge = (rows: { metric: string; value: number | string; outOf?: number }[], checks = [check]) => judgeFindings(rows, checks, []);

describe("an agent's figures beside the check Selestial ran", () => {
  // As a real model wrote them.
  it("knows the check's own figures under the agent's words for them", () => {
    const { findings, wrong } = judge([
      { metric: "Fridays 9:00 AM, crew 2, fully covered", value: 6, outOf: 8 },
      { metric: "Fridays, unverified dates", value: 0, outOf: 8 },
      { metric: "Friday gap Jan 15, 2027", value: "Short 1: Devon said they cannot work that day" },
      { metric: "Fridays, free for every date", value: "Maya only" },
      { metric: "Thursdays 9:00 AM, crew 2, fully covered", value: 8, outOf: 8 },
      { metric: "Mon, Tue, Wed, Sat, Sun at 9:00 AM", value: "0 of 8 each" },
    ]);
    expect(wrong).toEqual([]);
    expect(findings).toEqual([
      { metric: "fridaysFullyCovered", value: 6, outOf: 8, support: "verified" },
      { metric: "fridaysUnverified", value: 0, outOf: 8, support: "verified" },
      { metric: "thursdaysFullyCovered", value: 8, outOf: 8, support: "verified" },
    ]);
  });

  it("refuses a wrong figure whatever it is called", () => {
    expect(judge([{ metric: "Fridays with a full crew", value: 8, outOf: 8 }]).wrong).toEqual(["fridaysFullyCovered: the check says 6 of 8, not 8 of 8"]);
    expect(judge([{ metric: "fridaysFullyCovered", value: 8, outOf: 8 }]).wrong).toHaveLength(1);
  });

  it.each([
    { metric: "Friday and Thursday full crew", value: 14, outOf: 16 },
    { metric: "Fridays covered by one cleaner", value: 3 },
    { metric: "Friday gaps", value: 2, outOf: 8 },
    { metric: "Sunday covered", value: 1, outOf: 8 },
    { metric: "Monthly visits covered", value: 6, outOf: 8 },
  ])("claims nothing it can't be sure of: $metric", (row) => {
    expect(judge([row])).toEqual({ findings: [{ ...row, support: "suggestion" }], wrong: [] });
  });

  it("keeps an agent's words where no check stands beside them", () => {
    expect(judge([{ metric: "Open complaints", value: "none on record" }], []).findings).toEqual([{ metric: "Open complaints", value: "none on record", support: "suggestion" }]);
  });

  it("names a figure on screen as a person would", () => {
    expect(metricWords("fridaysFullyCovered")).toBe("Fridays fully covered");
    expect(metricWords("Fridays at 9:00 AM, crew of 2")).toBe("Fridays at 9:00 AM, crew of 2");
  });
});
