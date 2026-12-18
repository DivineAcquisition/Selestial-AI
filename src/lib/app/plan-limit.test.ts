import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";

import { planLimitOf } from "@/lib/app/plan-limit";

describe("a reached plan allowance", () => {
  const words = "You’ve reached your current allowance of five active cleaners on Launch.";
  it("is read from a plan refusal that carries its allowance", () => {
    const error = new ConvexError({ code: "plan", message: words, limit: { what: "active cleaners", used: 5, limit: 5, plan: "Launch" } });
    expect(planLimitOf(error)).toEqual({ what: "active cleaners", used: 5, limit: 5, plan: "Launch", message: words });
  });
  it("is not read from any other refusal", () => {
    expect(planLimitOf(new ConvexError({ code: "plan", message: "Keeping Jobber in sync is part of Operate." }))).toBeNull();
    expect(planLimitOf(new ConvexError({ code: "invalid", message: words, limit: { what: "x", used: 1, limit: 1, plan: "Launch" } }))).toBeNull();
    expect(planLimitOf(new Error(words))).toBeNull();
  });
});
