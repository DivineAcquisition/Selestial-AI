import { describe, expect, it } from "vitest";

import { QUOTE_CONTRACT } from "../../../convex/lib/workflows/catalog";
import type { QuoteFollowUpSettings } from "../../../convex/lib/workflows/quoteWords";
import { quoteFlow } from "./quote-flow";
import { flowProblems, nextSteps } from "./workflow-graph";

const HOMES: QuoteFollowUpSettings = { kinds: ["residential"], steps: [{ wait: 1, unit: "business_days" }, { wait: 3, unit: "days" }] };

describe("the quote follow-up map", () => {
  it("is a sound workflow for every permission level and every shape of the rule, with only steps the contract owns", () => {
    const owned = new Set(QUOTE_CONTRACT.steps.map((step) => step.id));
    for (const level of ["off", "propose", "execute"]) {
      for (const settings of [HOMES, { kinds: HOMES.kinds, steps: [] }, { kinds: ["residential", "commercial", "short_term_rental"] as const, steps: [{ wait: 48, unit: "hours" as const }] }]) {
        const flow = quoteFlow({ settings: { kinds: [...settings.kinds], steps: settings.steps }, level, allKinds: settings.kinds.length === 3 });
        expect(flowProblems(flow), `${level} / ${JSON.stringify(settings)}`).toEqual([]);
        for (const step of flow.steps) expect(owned.has(step.id), step.id).toBe(true);
      }
    }
  });

  it("says when each reminder goes, loops while reminders are left, and stops when they answer", () => {
    const flow = quoteFlow({ settings: HOMES, level: "execute", allKinds: false });
    expect(flow.steps.find((step) => step.id === "wait")?.summary).toBe("The next business day, then 3 days later");
    expect(nextSteps(flow, "quote").map((entry) => [entry.outcome, entry.step.id])).toEqual([
      ["Homes", "wait"],
      ["Other kinds of work", "playbook"],
    ]);
    expect(nextSteps(flow, "wait").map((entry) => entry.step.id)).toEqual(["remind", "stopped"]);
    expect(nextSteps(flow, "remind").map((entry) => [entry.outcome, entry.step.id])).toEqual([
      ["More reminders left", "wait"],
      ["That was the last", "you"],
    ]);
  });

  it("puts your approval before each reminder under Ask first, and sends none when Sales may not follow up", () => {
    expect(nextSteps(quoteFlow({ settings: HOMES, level: "propose", allKinds: true }), "wait")[0].step.id).toBe("approve");
    const off = quoteFlow({ settings: HOMES, level: "off", allKinds: true });
    expect(off.steps.some((step) => step.id === "remind")).toBe(false);
    expect(nextSteps(off, "wait")[0]).toMatchObject({ outcome: "Due: Sales may not follow up", step: { id: "you" } });
  });
});
