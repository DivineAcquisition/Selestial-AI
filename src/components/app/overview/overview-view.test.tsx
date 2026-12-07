import { writeFileSync } from "node:fs";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { OverviewView } = await import("./overview-view");

const NOW = Date.UTC(2026, 11, 7, 15);
const agent = (id: string, name: string, state = "working") => ({ agent: id, name, responsibility: `${name} work.`, state, counts: { open: 0, waiting: 0, needsDecision: 0 }, lines: [] });
const team = [
  { id: "operations", name: "Operations", purpose: "", summary: "Dispatch is on.", agents: [agent("dispatch", "Dispatch"), agent("quality", "Quality", "not_built")] },
  { id: "team", name: "Team", purpose: "", summary: "Recruiter is on.", agents: [agent("recruiter", "Recruiter")] },
];
const indicators = { jobs: { total: 2, completed: 0, inProgress: 1, upcoming: 1 }, coverage: { needing: 2, accepted: 2, awaiting: 0, partly: 0, uncovered: 0 }, decisions: { count: 0, nextDeadline: null }, payments: { state: "not_set_up" as const } };

function render(recruiterOnly: boolean) {
  return renderToStaticMarkup(
    <OverviewView
      data={{ firstName: "Ana", now: NOW, timezone: "America/Chicago", today: { lastChangeAt: null, briefing: [], indicators }, decisions: [], schedule: { visits: [], dayStarts: [] }, team: team as never, activity: [], week: [{ key: "x", label: "Completed revenue", why: "", state: "not_set_up", kind: "cents", value: null, previous: null, limitation: null }] }}
      view="today"
      onView={() => undefined}
      onOpen={() => undefined}
      onLink={() => undefined}
      onApprove={() => undefined}
      recruiterOnly={recruiterOnly}
      checklist={<div>Getting started checklist</div>}
    />,
  );
}

describe("Home", () => {
  it("puts Needs you before agent work, recent activity and what is coming up", () => {
    const page = render(false);
    if (process.env.VISUAL_OUT) {
      writeFileSync(`${process.env.VISUAL_OUT}/home.html`, page);
      writeFileSync(`${process.env.VISUAL_OUT}/home-recruiter-only.html`, render(true));
    }
    expect(page.indexOf("Needs you")).toBeLessThan(page.indexOf("Getting started checklist"));
    const order = ["Needs you", "In progress", "Recent activity", "Up next", "This week"].map((text) => page.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("shows no placeholder tiles: no payments tile, no second decision count, no unmeasured week cards", () => {
    const page = render(false);
    expect(page).not.toContain("Payments due");
    expect(page).not.toContain("Needs your decision");
    expect(page).not.toContain("Not set up yet");
    expect(page).toContain("Nothing can be measured for this week yet.");
    // Agents that are not built are not listed as work.
    expect(page).not.toContain("Quality");
  });

  it("shows a Recruiter-only company its own work, and no schedule, coverage or revenue", () => {
    const page = render(true);
    expect(page).toContain("Recruiter");
    expect(page).not.toContain("Dispatch");
    expect(page).not.toContain("Up next");
    expect(page).not.toContain("Coverage");
    expect(page).not.toContain("This week");
  });
});
