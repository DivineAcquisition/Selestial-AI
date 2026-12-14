import { describe, expect, it } from "vitest";

import { COMPLAINT_CONTRACT } from "../../../convex/lib/workflows/catalog";
import { complaintFlow } from "./complaint-flow";
import { flowProblems, nextSteps } from "./workflow-graph";

describe("the complaint map", () => {
  it("is a sound workflow for every permission and every shape of the schedule, with only steps the contract owns", () => {
    const owned = new Set(COMPLAINT_CONTRACT.steps.map((step) => step.id));
    for (const intakeAutomatic of [true, false]) {
      for (const updatesAutomatic of [true, false]) {
        for (const waits of [[24], [24, 24, 24, 24], [2, 6]]) {
          const flow = complaintFlow({ settings: { waits, seriousHours: 4 }, intakeAutomatic, updatesAutomatic });
          expect(flowProblems(flow), `${intakeAutomatic} / ${updatesAutomatic} / ${waits}`).toEqual([]);
          for (const step of flow.steps) expect(owned.has(step.id), step.id).toBe(true);
        }
      }
    }
  });

  it("acknowledges first, sends a serious concern to the Owner, and checks in until it comes to you", () => {
    const flow = complaintFlow({ settings: { waits: [24, 24], seriousHours: 4 }, intakeAutomatic: true, updatesAutomatic: true });
    expect(nextSteps(flow, "reported").map((entry) => entry.step.id)).toEqual(["acknowledge"]);
    expect(nextSteps(flow, "review").map((entry) => [entry.outcome, entry.step.id])).toEqual([
      ["A concern about the work", "wait"],
      ["A serious concern", "owner"],
    ]);
    expect(nextSteps(flow, "wait").map((entry) => entry.step.id)).toEqual(["check_in", "resolved", "stopped", "you"]);
    const none = complaintFlow({ settings: { waits: [24], seriousHours: 4 }, intakeAutomatic: false, updatesAutomatic: true });
    expect(none.steps.some((step) => step.id === "check_in")).toBe(false);
    expect(nextSteps(none, "reported").map((entry) => entry.step.id)).toEqual(["approve"]);
  });
});
