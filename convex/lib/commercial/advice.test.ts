import { describe, expect, it } from "vitest";

import { PLAN_FEATURES } from "../billing/catalog";
import { FACTS } from "../setup/facts";
import { COMMERCIAL_QUESTIONS, commercialAdvice } from "./advice";

describe("advice for a commercial cleaner in setup", () => {
  it("recommends the smallest plan that has what they chose", () => {
    expect(commercialAdvice({})).toMatchObject({ plan: null, startWith: null });
    expect(commercialAdvice({ "commercial.stage": "first", "commercial.needs": ["walkthroughs", "proof"] })).toMatchObject({ plan: "Launch", reasons: [], startWith: "bid" });
    expect(commercialAdvice({ "commercial.stage": "managing", "commercial.needs": ["estimates"] })).toMatchObject({ plan: "Operate", startWith: "existing" });
  });

  it("matches the catalog: what it sends to Operate is on Operate and not on Launch, and what it calls later isn't built", () => {
    for (const feature of ["commercial_estimating", "commercial_contracts"] as const) expect([...PLAN_FEATURES[feature].plans]).toEqual(["operate", "expand"]);
    expect(PLAN_FEATURES.team_governance.built).toBe(false);
    expect(commercialAdvice({ "commercial.branches": "2+", "commercial.needs": ["supervisors"] }).later).toHaveLength(2);
  });

  it("saves every answer as a setup fact", () => {
    for (const question of COMMERCIAL_QUESTIONS) expect(FACTS[question.key]).toMatchObject({ many: question.many });
  });
});
