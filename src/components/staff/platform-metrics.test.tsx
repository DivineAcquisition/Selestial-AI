import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PlatformMetricsView, type PlatformMetrics } from "./platform-metrics";

const DATA: PlatformMetrics = {
  at: 0,
  companies: { live: 2000, byPlan: { operate: 3, expand: 1, recruiter: 0, none: 2 }, newLast30Days: 4, capped: true },
  activation: { cohort: 5, scheduledAVisit: 3, definition: "Companies created 14 to 90 days ago that have at least one visit on the record." },
  agentProposals: { last30Days: { dispatch: { approved: 7, skipped: 1 }, sales: {} }, pendingNow: 2, capped: false, definition: "Proposals by agent." },
};

describe("staff business metrics", () => {
  it("say what each number counts, mark a capped count as a floor, and carry no cost or margin", () => {
    const html = renderToStaticMarkup(<PlatformMetricsView data={DATA} />);
    expect(html).toContain("2000+");
    expect(html).toContain("3 of 5");
    expect(html).toContain("7 approved, 1 skipped");
    expect(html).not.toContain("sales");
    expect(html).not.toMatch(/cost|margin|\$/i);
  });
});
