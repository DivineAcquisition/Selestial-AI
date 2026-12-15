import { describe, expect, it } from "vitest";

import { RETURN_OFFER_CONTRACT } from "../../../convex/lib/workflows/catalog";
import { returnOfferFlow } from "./return-offer-flow";
import { flowProblems, nextSteps } from "./workflow-graph";

describe("the return offer map", () => {
  it("is a sound workflow with and without the follow-up, with only steps the contract owns", () => {
    const owned = new Set(RETURN_OFFER_CONTRACT.steps.map((step) => step.id));
    for (const followUpDays of [null, 3, 30]) {
      const flow = returnOfferFlow({ settings: { afterDays: 60, perWeek: 5, followUpDays }, quietDays: 8 });
      expect(flowProblems(flow), String(followUpDays)).toEqual([]);
      for (const step of flow.steps) expect(owned.has(step.id), step.id).toBe(true);
    }
  });

  it("puts every offer through your approval and sends one follow-up only when it is set", () => {
    const flow = returnOfferFlow({ settings: { afterDays: 60, perWeek: 5, followUpDays: 7 }, quietDays: 8 });
    expect(nextSteps(flow, "offer").map((entry) => entry.step.id)).toEqual(["approve"]);
    expect(nextSteps(flow, "approve").map((entry) => entry.step.id)).toEqual(["wait", "held"]);
    expect(nextSteps(flow, "wait").map((entry) => entry.step.id)).toEqual(["follow_up", "returned", "replied", "no_answer"]);
    const none = returnOfferFlow({ settings: { afterDays: 60, perWeek: 5, followUpDays: null }, quietDays: 8 });
    expect(none.steps.some((step) => step.id === "follow_up")).toBe(false);
  });
});
