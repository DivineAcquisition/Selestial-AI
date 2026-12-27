import { writeFileSync } from "node:fs";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { Described } from "../../../../convex/lib/eventWords";
import type { Decision } from "../../../../convex/overview";
import type { AgentAccess } from "../billing/entitlements";
import type { TeamAgent, TeamDepartment } from "./team-at-work";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/app",
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));

const { OverviewView } = await import("./overview-view");

const NOW = Date.UTC(2026, 11, 7, 15);
const agent = (id: TeamAgent["agent"], name: string, state: TeamAgent["state"] = "working"): TeamAgent => ({
  agent: id,
  name,
  responsibility: `${name} work.`,
  state,
  counts: { open: 1, waiting: 0, needsDecision: 0 },
  lines: [
    {
      taskId: id as Id<"tasks">,
      title: id === "dispatch" ? "Cover Thursday’s deep clean" : "Review two applications",
      status: "open",
      dueAt: NOW + 3600000,
      nextAction: id === "dispatch" ? "Check availability" : "Send interview times",
      waitingOn: null,
      followUpAt: null,
    },
  ],
});
const team: TeamDepartment[] = [
  {
    id: "operations",
    name: "Operations",
    purpose: "",
    summary: "Dispatch is on.",
    agents: [agent("dispatch", "Dispatch"), agent("quality", "Quality", "not_built")],
  },
  { id: "team", name: "Team", purpose: "", summary: "Recruiter is on.", agents: [agent("recruiter", "Recruiter")] },
];
const activity: Described[] = [
  {
    id: "event1" as Id<"events">,
    at: NOW - 60000,
    type: "assignment.offered",
    actor: { kind: "agent", label: "Dispatch", agent: "dispatch" },
    text: "offered Friday’s visit to Jo.",
    described: true,
    ref: { kind: "job", id: "visit" as Id<"jobs"> },
  },
  {
    id: "event2" as Id<"events">,
    at: NOW - 300000,
    type: "task.done",
    actor: { kind: "agent", label: "Recruiter", agent: "recruiter" },
    text: "scheduled an interview with Maria.",
    described: true,
    ref: null,
  },
];
const decision: Decision = {
  ref: { kind: "task", id: "owner" as Id<"tasks"> },
  agent: "dispatch",
  agentName: "Dispatch",
  department: "Operations",
  title: "Choose a replacement cleaner",
  situation: "Jo can’t make Friday’s visit.",
  recommended: null,
  authorizes: null,
  ifWaiting: null,
  deadline: NOW + 3600000,
  context: [],
  objective: null,
  canDecide: true,
  carriesOut: false,
  run: [],
  reasons: null,
  oneByOne: false,
  shows: null,
};
const indicators = {
  jobs: { total: 2, completed: 0, inProgress: 1, upcoming: 1 },
  coverage: { needing: 2, accepted: 2, awaiting: 0, partly: 0, uncovered: 0 },
  decisions: { count: 0, nextDeadline: null },
  payments: { state: "not_set_up" as const },
};

function render(recruiterOnly: boolean, connected = true, access?: AgentAccess[]) {
  return renderToStaticMarkup(
    <OverviewView
      data={{
        firstName: "Ana",
        now: NOW,
        timezone: "America/Chicago",
        today: {
          lastChangeAt: null,
          briefing: [{ text: "Two visits scheduled today.", certainty: "confirmed", link: null }],
          indicators,
        },
        decisions: [decision],
        schedule: { visits: [], dayStarts: [] },
        team,
        activity,
        week: [
          {
            key: "x",
            label: "Completed revenue",
            why: "",
            state: "not_set_up",
            kind: "cents",
            value: null,
            previous: null,
            limitation: null,
          },
        ],
      }}
      connected={connected}
      access={access}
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
  it("leads with decisions and today's work, then the briefing and agent activity, then the team, the week and history", () => {
    const page = render(false);
    if (process.env.VISUAL_OUT) {
      writeFileSync(`${process.env.VISUAL_OUT}/home.html`, page);
      writeFileSync(`${process.env.VISUAL_OUT}/home-recruiter-only.html`, render(true));
    }
    expect(page.indexOf("Needs you")).toBeLessThan(page.indexOf("Getting started checklist"));
    const order = [
      "Needs you",
      "Up next",
      "Daily briefing",
      "Agent activity",
      "Latest agent updates",
      "In progress",
      "This week",
      "Recent activity",
    ].map((text) => page.indexOf(text));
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
    expect(page).toContain("scheduled an interview");
    expect(page).not.toContain("Dispatch");
    expect(page).not.toContain("offered Friday");
    expect(page).not.toContain("replacement cleaner");
    expect(page).not.toContain("Daily briefing");
    expect(page).not.toContain("Up next");
    expect(page).not.toContain("Coverage");
    expect(page).not.toContain("This week");
  });

  it("connects real tasks, updates and the review shortcut to the owner's current work", () => {
    const page = render(false);
    const first = page.split('id="decisions"')[0];
    // The agents' open tasks and updates sit in the side column, after the decisions and the day, before the team.
    const side = page.slice(page.indexOf("Agent activity"), page.indexOf("In progress"));
    expect(side).toContain("Open task");
    expect(side).toContain("Cover Thursday");
    expect(side).toContain("offered Friday");
    expect(first).toContain('href="#decisions"');
    expect(first).toContain("1 thing needs");
    expect(first).toContain("Live updates");
    expect(render(false, false)).toContain("Updates may be delayed");
    expect(render(false, false)).not.toContain("Live updates");
  });

  it("keeps upgrade prompts out of live work and excludes locked tasks and events", () => {
    const page = render(false, true, [
      { agent: "dispatch", name: "Dispatch", label: "Upgrade", plan: null, state: "upgrade", executable: false },
      { agent: "recruiter", name: "Recruiter", label: "Included", plan: null, state: "included", executable: true },
    ]);
    expect(page).toContain("Expand your AI team");
    expect(page).toContain("scheduled an interview");
    expect(page.split('id="decisions"')[0]).not.toContain("Dispatch");
    expect(page).not.toContain("Cover Thursday");
    expect(page).not.toContain("offered Friday");
    expect(page).not.toContain("1 thing needs");
  });
});
