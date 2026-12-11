/**
 * The plan panel shows only what the plan's records say: each step's before and after, what it affects, who
 * approves it, and real progress. A step the viewer may not approve has no checkbox; a publish step waits for its
 * own exact preview.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

let plan: unknown = undefined;
vi.mock("convex/react", () => ({ useQuery: () => plan, useMutation: () => async () => ({ ok: true }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/chat", useRouter: () => ({ push: () => undefined }) }));

const { PlanCard, PlanWorkspace } = await import("./plan-workspace");

const effects = (over: Record<string, unknown> = {}) => ({ becomesPublic: false, sendsMessages: false, spendsMoney: false, affects: ["The role draft in the setup workspace"], irreversible: [], ...over });
const step = (over: Record<string, unknown>) => ({
  key: "role",
  label: "Saving the role draft",
  domain: "recruiter",
  agent: "recruiter",
  state: "proposed",
  dependsOn: [],
  dependencyNote: null,
  preview: { kind: "planned", summary: "Save the role draft", lines: ["Openings: 2", "Location: Austin, TX"], effects: effects() },
  approverRole: "manager",
  mayApprove: true,
  approvedBy: null,
  approvedAt: null,
  attempts: 0,
  startedAt: null,
  finishedAt: null,
  why: null,
  result: null,
  reversal: "Undo in the setup workspace.",
  ...over,
});
const base = {
  _id: "p1",
  goal: "Prepare my hiring setup",
  state: "ready_for_review",
  version: 1,
  scope: ["recruiter"],
  origin: { kind: "company_chat" },
  requestedBy: { name: "Sam", isYou: true },
  approval: null,
  questions: [],
  usage: { credits: 0, note: "Carrying out these steps uses no AI credits." },
  remains: [],
  note: null,
  updatedAt: 1,
  viewer: { role: "owner", isSupport: false },
  answerTo: "conv1",
};

const render = (node: React.ReactNode) => renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "manager" }}>{node}</CompanyProvider>);

describe("plan panel", () => {
  it("shows each change before it is approved, with what it affects, and leaves the Owner's step to the Owner", () => {
    plan = {
      ...base,
      steps: [
        step({}),
        step({ key: "timing", label: "Updating follow-up timing", approverRole: "owner", mayApprove: false, preview: { kind: "planned", summary: "Change when reminders go out", lines: ["Reminders: 3 → 1"], effects: effects({ affects: ["Recruiter's reminders use this timing as soon as it's saved"] }) } }),
        step({ key: "publish", label: "Publishing the application", dependsOn: ["role"], dependencyNote: "Waits for the earlier steps of this setup.", approverRole: "owner", mayApprove: false, preview: { kind: "after_dependencies", summary: "Publishing the application", lines: ["Its exact preview is shown for your approval once the steps before it are done."], effects: effects({ becomesPublic: true }) } }),
      ],
    };
    const html = render(<PlanWorkspace planId="p1" onClose={() => undefined} />);
    expect(html).toContain("Ready for review");
    expect(html).toContain("Openings: 2");
    expect(html).toContain("Reminders: 3 → 1");
    expect(html).toContain("The Owner approves this");
    expect(html).toContain("Becomes public");
    expect(html).toContain("Needs first: Save the role draft");
    expect(html).toContain("Approve selected (1)");
    expect(html.match(/type="checkbox"/g)).toHaveLength(1);
    expect(html).toContain("uses no AI credits");
  });

  it("shows real progress and verified results, and offers Pause while it runs", () => {
    plan = {
      ...base,
      state: "running",
      steps: [
        step({ state: "done", attempts: 1, approvedBy: "Sam", result: { summary: "Saved the role draft", verified: { ok: true, detail: "The role is saved as a draft." }, link: { href: "/app/agents/recruiter/setup", label: "Open the setup workspace" } } }),
        step({ key: "application", state: "running", attempts: 1, preview: { kind: "planned", summary: "Prepare the application draft", lines: ["Shortens the form"], effects: effects() } }),
      ],
    };
    const html = render(<PlanWorkspace planId="p1" onClose={() => undefined} />);
    expect(html).toContain("Running");
    expect(html).toContain("1 of 2 done");
    expect(html).toContain("Checked: The role is saved as a draft.");
    expect(html).toContain("Applying now");
    expect(html).toContain("Pause");
    expect(html).not.toContain("Approve selected");
  });

  it("asks open decisions with choices, and the card leads to review", () => {
    plan = { ...base, state: "needs_information", questions: [{ key: "engagement", question: "Contractors or employees?", options: ["Contractors", "Employees"] }], steps: [step({})] };
    const html = render(<PlanWorkspace planId="p1" onClose={() => undefined} />);
    expect(html).toContain("Decisions for you");
    expect(html).toContain("Employees");
    expect(html).not.toContain('type="checkbox"');
    expect(render(<PlanCard planId="p1" onOpen={() => undefined} />)).toContain("Review changes");
  });
});
