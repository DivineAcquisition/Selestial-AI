import { describe, expect, it } from "vitest";

import { APPLICATION_CONTRACT } from "../../../convex/lib/workflows/catalog";
import { applicationFlow } from "./application-flow";
import { flowProblems, nextSteps } from "./workflow-graph";

describe("the application reminder map", () => {
  it("is a sound workflow for every switch and every shape of the rule, with only steps the contract owns", () => {
    const owned = new Set(APPLICATION_CONTRACT.steps.map((step) => step.id));
    for (const linksAutomatic of [true, false]) {
      for (const remindersAutomatic of [true, false]) {
        for (const hours of [[], [24], [48, 120], [24, 72, 168]]) {
          const flow = applicationFlow({ settings: { hours }, linksAutomatic, remindersAutomatic });
          expect(flowProblems(flow), `${linksAutomatic} / ${remindersAutomatic} / ${hours}`).toEqual([]);
          for (const step of flow.steps) expect(owned.has(step.id), step.id).toBe(true);
        }
      }
    }
  });

  it("sends a clear application's link by itself, reminds once after a day, and leaves who advances to you", () => {
    const flow = applicationFlow({ settings: { hours: [24] }, linksAutomatic: true, remindersAutomatic: true });
    expect(nextSteps(flow, "arrives").map((entry) => [entry.outcome, entry.step.id])).toEqual([
      ["Clear, for an open role", "link"],
      ["Anything unclear", "send_link"],
    ]);
    expect(flow.steps.find((step) => step.id === "wait")?.summary).toBe("1 day after the link");
    expect(nextSteps(flow, "wait").map((entry) => entry.step.id)).toEqual(["remind", "finished", "stopped"]);
    expect(nextSteps(flow, "remind").map((entry) => [entry.outcome, entry.step.id])).toEqual([
      ["They finish the form", "finished"],
      ["Still not finished", "you"],
    ]);
    expect(flow.steps.find((step) => step.id === "finished")).toMatchObject({ kind: "end", title: "You decide who advances" });
  });

  it("puts you before the link and each reminder where they ask first, and loops while reminders are left", () => {
    const flow = applicationFlow({ settings: { hours: [48, 120] }, linksAutomatic: false, remindersAutomatic: false });
    expect(nextSteps(flow, "arrives").map((entry) => entry.step.id)).toEqual(["send_link"]);
    expect(nextSteps(flow, "wait")[0]).toMatchObject({ outcome: "Due, not finished", step: { id: "send_reminder" } });
    expect(nextSteps(flow, "remind").map((entry) => [entry.outcome, entry.step.id])).toEqual([
      ["More reminders left", "wait"],
      ["They finish the form", "finished"],
      ["That was the last", "you"],
    ]);
    const none = applicationFlow({ settings: { hours: [] }, linksAutomatic: true, remindersAutomatic: true });
    expect(none.steps.some((step) => step.id === "wait" || step.id === "remind")).toBe(false);
  });
});
