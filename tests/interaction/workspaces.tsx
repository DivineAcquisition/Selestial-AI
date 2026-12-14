import { useSyncExternalStore } from "react";
import { ChatProvider } from "@/components/app/chat/chat-context";
import { AgentChatLauncher, AgentChatProvider } from "@/components/app/agent-chat/panel";
import { AgentLockGate } from "@/components/app/billing/entitlements";
import { RecruiterOverviewScreen } from "@/components/app/screens/recruiter/overview";
import { RecruiterSetupScreen } from "@/components/app/recruiter-setup/screen";
import { workspaceFixture, setupFixture } from "@/components/app/recruiter-setup/fixtures";
import { AppShell } from "@/components/app/shell";
import { Sidebar, SidebarStateProvider } from "@/components/app/sidebar";
import { agentById } from "@/lib/app/navigation-helpers";

const subscribe = (fn: () => void) => {
  window.addEventListener("popstate", fn);
  return () => window.removeEventListener("popstate", fn);
};
export function prepareWorkspace() {
  const params = new URLSearchParams(location.search);
  const agent = params.get("agent") ?? "recruiter";
  const mode = params.get("mode");
  const name = agentById(agent)!.label;
  const root = "/app/agents/" + agent;
  history.replaceState(null, "", root + (mode === "before" ? "?view=operations" : mode === "setup" ? "/setup" : ""));
  const push = history.pushState.bind(history);
  history.pushState = (...args) => {
    push(...args);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
  document.addEventListener("click", (event) => {
    const a = (event.target as Element).closest("a");
    if (a?.pathname === root && !event.defaultPrevented) {
      event.preventDefault();
      history.pushState(null, "", a.href);
    }
  });
  const now = Date.now();
  const finding = (person: string, i: number) => ({
    name: person,
    reported: [],
    missing: [],
    role: "Residential cleaner",
    kind: "decision_needed",
    status: "needs_attention",
    applicationId: "candidate" + i,
    headline: person + " completed the application",
    findingId: "review" + i,
    next: "Review application",
    discoveredAt: now - (i + 1) * 600000,
  });
  const setup = setupFixture();
  setup.role!.title = "Weekend cleaner";
  setup.role!.parts.find((p) => p.key === "location")!.value = "Baltimore";
  setup.application!.savedAt = now;
  setup.application!.sections[1].fields[0].options = ["Saturday", "Sunday"];
  setup.application!.sections[1].fields.push({
    key: "f.experience",
    section: "availability",
    kind: "number",
    label: "Years of cleaning experience",
    required: true,
  });
  setup.readiness.canPublish = true;
  setup.readiness.blockers = [];
  const user = "Create a short application for weekend cleaners in Baltimore. Ask about experience and availability.";
  const run = {
    id: "run1",
    status: "completed",
    steps: [],
    result: "I saved a private draft for Alpha Cleaning. Review the weekend availability questions before publishing.",
    startedAt: now,
    finishedAt: now,
  };
  const thread = {
    id: "thread1",
    lastAt: now,
    kind: "chat",
    agent,
    name,
    title: "Weekend hiring",
    available: true,
    messages: [{ id: "m1", role: "user", text: user, images: [], files: [], held: [], run }],
  };
  const available = mode !== "error";
  const answers = (window as unknown as { __answers: Record<string, unknown> }).__answers;
  Object.assign(answers, {
    "billing:entitlements": { agents: [{ agent, name, state: mode === "locked" ? "upgrade" : "included", plan: { name: "Operate", monthlyCents: 9900 } }] },
    "agentChat:agents": [{ agent, name, available, activity: "idle", why: available ? null : "The owner switched this agent off." }],
    "agentChat:history": [thread],
    "agentChat:thread": thread,
    "agentReadiness:forAgent": null,
    "recruiter:overview": { paused: false, inboxConnected: available, inbox: [] },
    "applications:waitingForReview": [finding("Maya Lewis", 0), finding("Jordan Davis", 1)].map((row) => ({ ...row, at: row.discoveredAt })),
    "recruiterFindings:list": {
      open: [finding("Maya Lewis", 0), finding("Jordan Davis", 1)],
      outcomes: [
        { findingId: "sent1", status: "sent", headline: "Interview invitation sent to Ashley", applicationId: "candidate3", updatedAt: now - 3600000 },
        { findingId: "sent2", status: "sent", headline: "Application reminder sent to Leo", applicationId: "candidate4", updatedAt: now - 7200000 },
      ],
    },
    "recruiter:inboxRuns": [],
    "applications:list": [],
    "recruiter:staffingRequests": [],
    "hiringNeeds:list": [],
    "recruiterSetup:workspace": workspaceFixture(setup),
  });
  Object.assign(window, { __afterCall: { "agentChat:send": () => ({ threadId: "thread1" }) } });
}

export function WorkspaceDemo() {
  useSyncExternalStore(subscribe, () => location.href);
  return (
    <ChatProvider companyId="c" userId="u">
      <AgentChatProvider>
        <SidebarStateProvider userId="u" companyId="c">
          <AppShell
            company="Alpha Cleaning"
            sidebar={(close) => <Sidebar company="Alpha Cleaning" companyId="c" businesses={[]} role="owner" onNavigate={close} />}
            dock={<AgentChatLauncher />}
          >
            <AgentLockGate>{location.pathname.endsWith("/setup") ? <RecruiterSetupScreen /> : <RecruiterOverviewScreen />}</AgentLockGate>
          </AppShell>
        </SidebarStateProvider>
      </AgentChatProvider>
    </ChatProvider>
  );
}
