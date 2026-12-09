import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { IntelligenceView, type IntelligenceOverview } from "./intelligence";

const DAY = 86_400_000;

const DATA: IntelligenceOverview = {
  asOf: 10 * DAY,
  capped: false,
  situations: { open: 3, companies: 2, byState: { acted: 2, awaiting_owner: 1 }, bySeverity: { critical: 1, warning: 2 }, byReliability: { high: 3 }, areaOnly: 1, skillOnly: 0, needsOwner: 1, closedThisWeek: { resolved: 4, dismissed: 1 } },
  handoffs: { live: [{ from: "dispatch", to: "recruiter", kind: "staffing_need", count: 2 }], closedThisWeek: { done: 3 }, withRun: 1, oldestLiveAt: 8 * DAY },
  decisions: { thisWeek: 2001, capped: true, byAgent: { dispatch: 2001 }, byCheck: { passed: 1500, requires_approval: 501 }, byTier: { deterministic: 2001 }, byLevel: { "3": 2001 }, costMicros: null, withAssumptions: 0 },
  runs: { active: { running: 2, queued: 1 }, byAgent: { recruiter: 3 }, byLevel: { "2": 3 }, stale: 1 },
};

describe("staff intelligence overview", () => {
  it("says what each count is, marks a capped count as a floor, and names no company", () => {
    const html = renderToStaticMarkup(<IntelligenceView data={DATA} />);
    expect(html).toContain("At 2 companies");
    expect(html).toContain("2 handed off · 1 waiting on the Owner");
    expect(html).toContain("1, where the team&#x27;s total fits");
    expect(html).toContain("Oldest open 2 days");
    expect(html).toContain("2001+");
    expect(html).toContain("1500 every step passed · 501 waiting on approval");
    expect(html).toContain("1 running without a heartbeat for 10 minutes");
    expect(html).toContain("Recruiter");
  });

  it("shows model cost only when the server sent it (staff admins)", () => {
    expect(renderToStaticMarkup(<IntelligenceView data={DATA} />)).not.toContain("model cost");
    const admin = renderToStaticMarkup(<IntelligenceView data={{ ...DATA, decisions: { ...DATA.decisions, costMicros: 1_250_000 } }} />);
    expect(admin).toContain("$1.25 of model cost");
  });
});
