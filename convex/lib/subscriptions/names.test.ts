import { describe, expect, it } from "vitest";

import { PLAN_IDS, PLANS } from "../billing/catalog";
import { PLAN_NAMES, planName } from "./names";

describe("plan names", () => {
  it("are the catalog's names, for every plan", () => {
    expect(Object.keys(PLAN_NAMES).sort()).toEqual([...PLAN_IDS].sort());
    for (const plan of PLAN_IDS) expect(PLAN_NAMES[plan]).toBe(PLANS[plan].name);
  });

  it("name nothing for no plan or a retired staff-set value", () => {
    expect(planName("essentials")).toBe("Essentials");
    expect(planName(null)).toBeNull();
    expect(planName("growth")).toBeNull();
    expect(planName("scale")).toBeNull();
    expect(planName("toString")).toBeNull();
  });
});
