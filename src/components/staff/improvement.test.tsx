import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Id } from "../../../convex/_generated/dataModel";
import { ImprovementView, type Improvement, type ImprovementActions } from "./improvement";

const actions: ImprovementActions = { busy: false, decide: () => {}, approve: () => {}, stop: () => {} };

const DATA: Improvement = {
  canDecide: true,
  me: "s1" as Id<"staff">,
  rules: { version: "improvement-x", minDecided: 10, minCompanies: 2, skipRate: 0.5, changeRate: 0.4, expireRate: 0.4, failRate: 0.2, dismissRate: 0.4 },
  live: { version: "capacity-x", nearCapacity: 0.9, criticalWithinDays: 3 },
  limits: { maxExposureBps: 2000, maxDays: 28, maxActive: 3, nearCapacity: { min: 0.5, max: 1 }, criticalWithinDays: { min: 1, max: 7 } },
  proposals: {
    open: [
      {
        id: "p1" as Id<"improvementProposals">,
        kind: "often_skipped",
        agent: "sales",
        action: "sales.follow_up",
        title: 'People skip 67% of "sales.follow_up" proposals',
        recommendation: "Review when sales proposes this.",
        evidence: { windowDays: 30, decided: 12, matched: 8, rate: 0.67, companies: 2, reasons: [{ label: "Not now", count: 8 }] },
        status: "open",
        note: null,
        firstSeenAt: 0,
        lastSeenAt: 0,
      },
    ],
    decided: [],
  },
  experiments: [
    {
      id: "e1" as Id<"experiments">,
      key: "capacity-1",
      hypothesis: "Flag busy days sooner.",
      baselineVersion: "capacity-x",
      variant: { nearCapacity: 0.8, criticalWithinDays: 3 },
      exposureBps: 1000,
      guardrail: { maxVariantOnlyRate: 0.25, minPasses: 50 },
      status: "suspended",
      mine: true,
      approved: true,
      startedAt: 0,
      endedAt: 1,
      endedBy: "guardrail",
      endedWhy: "Over the limit.",
      results: { companies: 4, passes: 60, agree: 30, variantOnly: 30, baselineOnly: 0, severityDiffers: 0, at: 1 },
      createdAt: 0,
    },
  ],
};

describe("staff improvement panels", () => {
  it("shows the evidence behind a proposal, the experiment's comparison, and admin actions", () => {
    const html = renderToStaticMarkup(<ImprovementView data={DATA} actions={actions} />);
    expect(html).toContain("8 of 12 (67%) at 2 companies, last 30 days");
    expect(html).toContain("Accept");
    expect(html).toContain("Near capacity at 80% (live 90%)");
    expect(html).toContain("10% of companies");
    expect(html).toContain("Suspended by its guardrail: Over the limit.");
    expect(html).toContain("30 raised only by the variant");
    // A suspended experiment can't be approved or stopped again.
    expect(html).not.toContain("Approve and start");
  });

  it("offers no decisions to staff who aren't admins", () => {
    const html = renderToStaticMarkup(<ImprovementView data={{ ...DATA, canDecide: false }} actions={actions} />);
    expect(html).not.toContain(">Accept<");
    expect(html).not.toContain(">Reject<");
  });
});
