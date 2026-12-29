/**
 * The owner's objective surfaces, rendered from fixed query results (synthetic data): Today's entry point and active
 * list, the live plan card for a draft (Start offered only when nothing blocks it), and the detail page's four
 * questions. Nothing is sent or started by rendering.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const answers = new Map<string, unknown>();
const sent: unknown[] = [];
vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : answers.get(String((ref as { _name?: string })?._name ?? ref))),
  useMutation: () => async (args: unknown) => (sent.push(args), null),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/image", () => ({ default: (props: Record<string, unknown>) => <span data-src={String(props.src)} /> }));
vi.mock("../../../../convex/_generated/api", () => {
  const ref = (name: string) => ({ _name: name });
  return { api: { agentCollab: { forRecord: ref("conversations") }, objectives: { starters: ref("starters"), list: ref("list"), plan: ref("plan"), detail: ref("detail"), status: ref("status"), start: ref("start"), cancel: ref("cancel"), pause: ref("pause"), resume: ref("resume"), revise: ref("revise") } } };
});

const { TodayObjectives } = await import("./today");
const { ObjectivePlanCard } = await import("./plan-card");
const { ObjectiveDetail } = await import("./detail");

const render = (node: React.ReactNode, role: "owner" | "office" = "owner") =>
  renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Harbor Cleaning", timezone: "America/New_York", role }}>{node}</CompanyProvider>);

const row = {
  id: "o1",
  href: "/app/objectives/o1",
  title: "Get 3 new cleaners ready for the House Cleaner role",
  kind: "recruiter.ready_cleaners",
  state: "active",
  stateWords: "Active",
  health: "blocked",
  healthWords: "Needs you",
  result: null,
  actual: 1,
  target: 3,
  unit: "cleaners",
  deadlineAt: 1,
  deadlineWords: "Mar 21, 2027",
  measuredAt: null,
  agents: ["recruiter"],
  blocker: { words: "Waiting for your decision: Mark Nia ready", href: "/app/approvals" },
  updatedAt: 1,
};

describe("Objectives on Today", () => {
  it("asks what the team should accomplish, offers starters and lists exceptions first", () => {
    answers.set("starters", { available: true, via: "chat", starters: [{ label: "Get 3 house cleaners ready", text: "Get 3 new house cleaners ready for work in Baltimore, MD within 21 days." }] });
    answers.set("list", [row]);
    const html = render(<TodayObjectives />);
    expect(html).toContain("What would you like your team to accomplish?");
    expect(html).toContain("Get 3 house cleaners ready");
    expect(html).toContain("Nothing starts until you press Start objective");
    expect(html).toContain("Waiting for your decision: Mark Nia ready");
    expect(html).toContain('aria-label="1 of 3 cleaners verified"');
    expect(html).toContain("View all");
    expect(sent).toEqual([]);
  });

  it("shows nothing to Office, or while objectives aren't available", () => {
    expect(render(<TodayObjectives />, "office")).toBe("");
    answers.set("starters", { available: false, via: "chat", starters: [] });
    expect(render(<TodayObjectives />)).toBe("");
  });
});

const card = {
  kind: "recruiter.ready_cleaners",
  type: "target",
  title: "Get 3 new cleaners ready for the House Cleaner role",
  metric: { key: "ready_cleaners", version: "v", unit: "cleaners" },
  target: 3,
  deadline: { at: 1, words: "Mar 21, 2027" },
  lead: "recruiter",
  facts: [{ label: "Ready cleaners in scope now (your starting point)", value: 2, source: "Cleaners" }],
  summary: "You have 8 active applicants for House Cleaner. 2 still need to finish the application.",
  firstSteps: "Follow up with the 2 applicants who haven't finished, then offer interview times from your calendar.",
  withYou: ["Hiring decisions and sending offers."],
  approvals: [{ action: "recruiter.advance_candidate", label: "Move a candidate forward, mark a cleaner ready" }],
  usage: { maxRuns: 21, words: "Up to 21 Recruiter runs." },
  scope: { kind: "recruiter.ready_cleaners", zips: ["21201"], minWeekdays: 3 },
  scopeWords: ["Works in: 21201"],
  steps: [],
  needs: [] as unknown[],
  canStart: true,
};

describe("The plan card", () => {
  it("shows what the records say, what stays with the person, and offers Start for a draft", () => {
    answers.set("plan", { objective: { ...row, state: "draft", stateWords: "Draft", health: "insufficient_data", blocker: null }, revision: 1, result: { ok: true, card } });
    const html = render(<ObjectivePlanCard objectiveId={"o1" as never} />);
    expect(html).toContain("You have 8 active applicants");
    expect(html).toContain("What stays with you");
    expect(html).toContain("Hiring decisions and sending offers.");
    expect(html).toContain("Ready cleaners in scope now (your starting point)");
    expect(html).toContain("Start objective");
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Start objective/);
    expect(html).toContain("Not started: nothing runs");
  });

  it("disables Start and says why when something blocks it", () => {
    answers.set("plan", { objective: { ...row, state: "draft", stateWords: "Draft", blocker: null }, revision: 1, result: { ok: true, card: { ...card, canStart: false, needs: [{ kind: "off", words: "Selestial has turned objectives off for this company." }] } } });
    const html = render(<ObjectivePlanCard objectiveId={"o1" as never} />);
    expect(html).toContain("Selestial has turned objectives off for this company.");
    expect(html).toMatch(/disabled=""[^>]*>[\s\S]*Start objective/);
  });
});

describe("The objective page", () => {
  it("answers what was asked, how close, what's next and whether you're needed", () => {
    answers.set("detail", {
      ...row,
      request: "I need three weekday cleaners in Baltimore within 21 days",
      type: "target",
      timezone: "America/New_York",
      createdAt: 1,
      closedAt: null,
      nextCheckAt: Date.UTC(2027, 2, 2, 15),
      baseline: { value: 2, at: 1 },
      activated: { revision: 1, at: 1 },
      revision: 1,
      plan: { scope: { zips: ["21201"], minWeekdays: 3 }, steps: [], withYou: ["Hiring decisions and sending offers."], target: 3, deadlineAt: 1 },
      revisions: [{ revision: 1, target: 3, deadlineAt: 1, reason: "First plan.", createdAt: 1 }],
      steps: [{ step: "recruit", agent: "recruiter", words: "Follow up on unfinished applications.", last: { id: "r", status: "waiting_approval", at: Date.UTC(2027, 2, 1, 15), result: null } }],
      pipeline: { readyInScope: 3, onboardingInScope: 2, readyOutOfScope: 0 },
      stages: null,
      resumeAt: null,
      why: ["10% of the time has passed and 1 of 3 is verified (33%).", "That's at or ahead of an even pace to the date."],
      recommendation: null,
      usage: [{ step: "recruit", agent: "recruiter", runs: 2, maxRuns: 21 }],
      evidence: [{ id: "e1", role: "counted", words: "Nia is ready for assignments.", active: true, source: { table: "cleaners", id: "c1" }, via: "Recruiter hiring", eventAt: 1, correction: null }],
      activity: [{ id: "a1", at: Date.UTC(2027, 2, 1, 15), type: "milestone", words: "Nia is ready for assignments (recruiter hiring).", actor: "system", ref: { table: "cleaners", id: "c1" } }],
      activityCursor: null,
    });
    const html = render(<ObjectiveDetail objectiveId={"o1" as never} />);
    expect(html).toContain("I need three weekday cleaners in Baltimore within 21 days");
    expect(html).toContain("How close are we?");
    expect(html).toContain("Do you need me?");
    // "Why is it here?" reads from the record, plainly.
    expect(html).toContain("Why is it here?");
    expect(html).toContain("1 of 3 is verified (33%)");
    expect(html).toContain("Waiting for your decision: Mark Nia ready");
    expect(html).toContain("Waiting for your approval");
    expect(html).toContain("2 of up to 21 runs used");
    expect(html).toContain('href="/app/cleaners/c1"');
    expect(html).toContain("Pause");
    expect(html).toContain("Stop objective");
  });
});
