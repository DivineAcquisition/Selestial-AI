import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";

// ── Convex and Next, replaced by what each test hands them ──────────────────────────────────────────
let data: Record<string, unknown> = {};
let search = new URLSearchParams();
let path = "/app/agents/dispatch";
const mutate = vi.fn(async () => undefined);
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => mutate,
  useAction: () => mutate,
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: () => undefined }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => search }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => Date.UTC(2026, 11, 18, 15) }));

const { AgentOperations, BriefingReturn } = await import("./layout");
const { AgentControls } = await import("./controls");
const { AgentSettings } = await import("../settings/agents");
const views = await import("./views");

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
function render(role: Role, node: React.ReactNode) {
  return renderToStaticMarkup(<CompanyProvider company={{ companyId: "c1" as never, name: "Cedar Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
}

const act = (key: string, label: string, level: string, extra: Record<string, unknown> = {}) => ({ key, label, agent: "dispatch", level, ceiling: "execute", money: false, implemented: true, perActionCents: undefined, perDayCents: undefined, until: undefined, status: { status: level === "off" ? "off" : "ready" }, ...extra });
const permissions = (actions: unknown[], paused: string[] = []) => ({ actions, revision: 7, pausedAgents: paused, personOnly: [] });
const workspace = (canEdit: boolean) => ({
  canEdit,
  suspended: false,
  revision: 7,
  rules: {},
  reports: { on: ["Pat (Owner)"], off: [], channel: "Email", settings: "/app/settings/notifications" },
  overview: { paused: 0 },
  agents: [
    { agent: "dispatch", paused: false, plan: { ok: true, words: null }, setupRequired: 0, limitReached: false, awaitingApproval: 2, levels: { execute: 0, execute_and_report: 0, propose: 2, off: 1 }, unavailable: 0, work: { open: 0, waiting: 0, withPerson: 0 }, responsibility: "" },
    { agent: "sales", paused: true, plan: { ok: true, words: null }, setupRequired: 0, limitReached: false, awaitingApproval: 0, levels: { execute: 0, execute_and_report: 0, propose: 0, off: 0 }, unavailable: 0, work: { open: 0, waiting: 0, withPerson: 0 }, responsibility: "" },
  ],
});

beforeEach(() => {
  data = {};
  search = new URLSearchParams();
  path = "/app/agents/dispatch";
  mutate.mockClear();
});

describe("operations addresses", () => {
  it("keeps the old Overview address, every other key, and leaves out what belongs to the briefing", () => {
    expect(views.viewOf(new URLSearchParams("view=operations"))).toBe("overview");
    expect(views.viewOf(new URLSearchParams("view=controls&case=9"))).toBe("controls");
    expect(views.viewOf(new URLSearchParams("status=late"))).toBe("overview");
    const params = new URLSearchParams("view=operations&case=9&thread=t1&work=records");
    expect(views.viewHref("/app/agents/dispatch", params, "controls", true)).toBe("/app/agents/dispatch?case=9&view=controls");
    expect(views.viewHref("/app/agents/dispatch", params, "overview", true)).toBe("/app/agents/dispatch?case=9&view=operations");
    expect(views.viewHref("/app/agents/prospector", new URLSearchParams("view=activity"), "overview", false)).toBe("/app/agents/prospector");
    // The server's "Review permissions" link opens the right agent's own permissions.
    expect(views.permissionsLinkFor("/app/settings/agents", "marketing")).toBe("/app/settings/agents?agent=marketing");
    expect(views.permissionsLinkFor("/app/agents/marketing/playbook", "marketing")).toBe("/app/agents/marketing/playbook");
  });
});

describe("the operations layout", () => {
  const page = (view: string, role: Role = "owner") => {
    search = new URLSearchParams(view);
    return render(
      role,
      <BriefingReturn.Provider value="/app/agents/dispatch">
        <AgentOperations agent="dispatch" name="Dispatch" lead="Staffs jobs." status={{ label: "On", tone: "done" }} paused={false} overview={<p>OVERVIEW BODY</p>} activity={<p>ACTIVITY BODY</p>} performance={<p>PERFORMANCE BODY</p>} runs={null} outcomes={null} controls={<p>CONTROLS BODY</p>} />
      </BriefingReturn.Provider>,
    );
  };

  it("draws one header in order: back to briefing, one h1 with status and lead, actions, then the four views", () => {
    const html = page("view=operations&case=9");
    const words = text(html);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(words.indexOf("Back to briefing")).toBeLessThan(words.indexOf("Dispatch"));
    expect(words.indexOf("Staffs jobs.")).toBeLessThan(words.indexOf("Overview"));
    expect(html).toContain('href="/app/agents/dispatch"');
    expect(html).toContain('href="/app/agents/dispatch?case=9&amp;view=controls"');
    // More renders once.
    expect(html.match(/aria-label="More for Dispatch"/g)).toHaveLength(1);
    expect(html).toContain('aria-current="page"');
  });

  it("mounts only the view that is open", () => {
    expect(text(page("view=operations"))).toContain("OVERVIEW BODY");
    const controls = text(page("view=controls"));
    expect(controls).toContain("CONTROLS BODY");
    expect(controls).not.toContain("OVERVIEW BODY");
    expect(text(page("view=activity"))).toContain("ACTIVITY BODY");
    expect(text(page("view=performance"))).not.toContain("ACTIVITY BODY");
  });

  it("opens nothing and writes nothing while it renders", () => {
    page("view=controls");
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe("one agent's Controls", () => {
  const actions = [act("dispatch.send_offer", "Offer a visit to a cleaner", "propose"), act("dispatch.send_reminder", "Remind a cleaner", "propose"), act("dispatch.reassign", "Reassign a visit", "off"), act("dispatch.close_visit", "Close a visit", "execute_and_report", { implemented: false })];

  it("answers what the agent may do without asking, from the effective levels, without choosing a mode", () => {
    data["permissions:list"] = permissions(actions);
    data["controls:workspace"] = workspace(true);
    const words = text(render("owner", <AgentControls agent="dispatch" name="Dispatch" />));
    expect(words).toContain("What Dispatch can do without asking you");
    expect(words).toContain("Ask me first");
    expect(words).toContain("Of 3 actions: 2 ask you first, 1 off. 1 not available yet.");
    expect(words).toContain("2 in Approvals");
    expect(words).toContain("Running");
    for (const mode of ["Act and notify me", "Work automatically"]) expect(words).toContain(mode);
    expect(words).toContain("Customize permissions");
    expect(words).toContain("Advanced settings");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("says Custom when the levels match no mode, and keeps a pause apart from permissions", () => {
    data["permissions:list"] = permissions([act("dispatch.send_offer", "Offer", "execute"), act("dispatch.send_reminder", "Remind", "propose")], ["dispatch"]);
    data["controls:workspace"] = workspace(true);
    const words = text(render("owner", <AgentControls agent="dispatch" name="Dispatch" />));
    expect(words).toContain("Custom");
    expect(words).toContain("Paused: starts nothing new");
    expect(words).toContain("Resume Dispatch");
  });

  it("shows a manager the answer but not the changes, and an office member who to ask", () => {
    data["permissions:list"] = permissions(actions);
    data["controls:workspace"] = workspace(false);
    const manager = text(render("manager", <AgentControls agent="dispatch" name="Dispatch" />));
    expect(manager).toContain("Only the company's Owner changes what Dispatch may do.");
    expect(manager).not.toContain("Work automatically");
    expect(manager).toContain("See each action");
    const office = text(render("office", <AgentControls agent="dispatch" name="Dispatch" />));
    expect(office).toContain("Only the company's Owner changes them.");
    expect(office).not.toContain("Customize permissions");
  });
});

describe("Settings › Agent permissions", () => {
  it("lists every agent compactly with Manage, and keeps the team-wide stop apart", () => {
    path = "/app/settings/agents";
    data["permissions:list"] = permissions([]);
    data["controls:workspace"] = workspace(true);
    data["agentRuntime:overview"] = { killed: false, killReason: null, globallyPaused: false, agents: [] };
    const html = render("owner", <AgentSettings />);
    const words = text(html);
    expect(html).toContain('href="/app/settings/agents?agent=dispatch"');
    expect(words).toContain("Manage");
    expect(words).toContain("Paused");
    expect(words).toContain("Emergency stop.");
    expect(words).not.toContain("What Dispatch can do without asking you");
  });

  it("opens one agent's own editor from ?agent=, with a way back", () => {
    path = "/app/settings/agents";
    search = new URLSearchParams("agent=dispatch");
    data["permissions:list"] = permissions([act("dispatch.send_offer", "Offer", "propose")]);
    data["controls:workspace"] = workspace(true);
    const words = text(render("owner", <AgentSettings />));
    expect(words).toContain("All agents");
    expect(words).toContain("What Dispatch can do without asking you");
    expect(words).not.toContain("Emergency stop.");
  });
});

// With VISUAL_OUT set, the pages are written out for tests/visual/agent-operations.mjs to screenshot.
describe.skipIf(!process.env.VISUAL_OUT)("visual snapshots", () => {
  it("writes Marketing's Overview and Controls, and Settings › Agent permissions", async () => {
    const { writeFileSync } = await import("node:fs");
    const { MarketingOverviewScreen } = await import("../marketing/overview");
    const out = process.env.VISUAL_OUT!;
    const draft = (n: number, name: string) => ({ id: `d${n}`, name, channelWords: "Meta ads to your booking page", version: { number: 1, state: "draft", origin: "agent" }, updatedAt: Date.UTC(2026, 11, n), state: "draft", stateWords: "Draft", platform: null });
    data = {
      "agentChat:agents": [{ agent: "marketing", name: "Marketing", available: true }],
      "marketing:overview": {
        access: { workspace: { ok: true }, agent: { ok: true } }, drafterReady: true, setup: { done: true, claims: 1 },
        counts: { draft: 2, in_review: 0, approved: 0, launched: 0, ended: 0, archived: 0 },
        campaigns: [draft(16, "Spring deep cleans"), draft(12, "Move-out cleans")],
        opportunities: [], missing: [], reviews: [], runs: [], content: { month: "2026-12", planned: 0, approved: 0, posted: 0 }, playbook: ["Lead with recurring service"], canEdit: true,
      },
      "marketingExecution:overview": { targets: { facebook: { ok: false, why: "", label: "Facebook" } }, steps: [], running: [], spending: false, authorizations: 0 },
      "permissions:list": permissions([
        { ...act("marketing.draft_campaign", "Draft a campaign", "execute"), agent: "marketing" },
        { ...act("marketing.publish_post", "Publish an approved post", "propose"), agent: "marketing" },
        { ...act("marketing.run_ads", "Run approved ads", "propose", { money: true }), agent: "marketing" },
      ]),
      "controls:workspace": { ...workspace(true), agents: [{ ...workspace(true).agents[0], agent: "marketing", awaitingApproval: 0 }, ...workspace(true).agents] },
      "agentRuntime:overview": { killed: false, killReason: null, globallyPaused: false, agents: [] },
    };
    path = "/app/agents/marketing";
    const shell = (node: React.ReactNode) => render("owner", <BriefingReturn.Provider value="/app/agents/marketing">{node}</BriefingReturn.Provider>);
    search = new URLSearchParams("view=operations");
    writeFileSync(`${out}/marketing-after.html`, shell(<MarketingOverviewScreen />));
    search = new URLSearchParams("view=controls");
    writeFileSync(`${out}/marketing-controls.html`, shell(<MarketingOverviewScreen />));
    path = "/app/settings/agents";
    search = new URLSearchParams();
    writeFileSync(`${out}/settings-agents.html`, render("owner", <AgentSettings />));
  });
});
