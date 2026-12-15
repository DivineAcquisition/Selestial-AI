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
    "salesInquiries:opportunity": {
      quote: { service: "Deep clean", totalCents: 19500 },
      reach: { ok: false, words: "Email consent missing" },
      followUps: [{ followUpId: "follow01", purposeWords: "Check in", status: "stopped", preview: "Would you like to review your estimate?" }],
    },
    "dispatch:candidates": {
      candidates: [{ cleanerId: "cleaner1", name: "Jo Park", otherVisitsThatDay: 1 }],
      excluded: [{ cleanerId: "cleaner2", name: "Sam Hill", reason: "Schedule conflict" }],
    },
    "retentionAgent:caseDetail": {
      diagnosis: { words: "Service frequency changed" },
      evidenceGaps: [],
      service: { service: "Residential", when: "Last Tuesday" },
    },
    "retentionAgent:reengagement": {
      candidates: [
        {
          customerId: "customer1",
          name: "Lee Smith",
          lastService: "Weekly clean",
          basis: "Plan ended",
          eligible: false,
          why: "No consent",
          contact: { words: "Contact paused" },
        },
      ],
    },
    "clientCare:detail": {
      conversation: { held: null },
      thread: [
        { id: "msg1", at: now, by: "Dana", body: "Please confirm your ETA." },
        { id: "msg2", at: now, by: "Dana", withheld: true, body: "private text" },
      ],
      steps: [{ id: "step1", retry: true, summary: "Send update", statusWords: "Failed", message: "Your team is on the way." }],
    },
    "quality:review": { summary: "Evidence incomplete", results: [{}], photos: [], evidence: [{ title: "Kitchen", gaps: [{ what: "Sink photo missing" }] }] },
    "marketing:campaign": {
      current: {
        stages: {
          goal: { why: "Reach renters" },
          audience: { who: "Moving tenants" },
          offer: { headline: "Book a move-out clean" },
          creative: { headlines: ["Make moving day easier"], primaryTexts: ["Book a clean for your empty home."] },
        },
      },
      assets: [],
      problems: [],
    },
    "salesInquiries:overview": {
      openQuotes: [],
      counts: { followUpsDue: 1, quotesWithCustomer: 2 },
      attention: [{ customer: "Dana Reed", opportunityId: "record123", nextAction: { what: "Review estimate", dueAt: now } }],
      recentBookings: [],
    },
    "dispatchViews:board": {
      jobs: [
        {
          jobId: "record123",
          customer: "Dana Reed",
          startsAt: now + 86400000,
          serviceType: "Deep clean",
          status: "scheduled",
          openPlaces: 1,
          acceptedCrew: 1,
          requiredCrew: 2,
          crew: [],
          offersOut: 1,
        },
      ],
    },
    "retentionAgent:overview": {
      counts: { working: 1, renewals: 0 },
      overdue: [],
      needsOwner: [{ customer: "Dana Reed", caseId: "record123", needs: "Review remedy", dueAt: now }],
      working: [],
      outcomes: [],
    },
    "clientCare:overview": {
      counts: { dueUpdates: 1 },
      agent: { available: true },
      urgent: [{ id: "record123", customer: { name: "Dana Reed" }, urgency: "urgent", summary: "Confirm new arrival time", promisedBy: now }],
      decisions: [],
      dueUpdates: [],
      blocked: [],
      troubled: [],
      activity: [],
    },
    "quality:overview": {
      problems: [],
      counts: { serious: 0 },
      reviews: [{ id: "record123", job: { customer: { name: "Dana Reed" }, service: "Office clean", day: "Friday" }, words: "After photos missing" }],
      needsAttention: [],
      outcomes: [],
    },
    "marketing:overview": {
      counts: { draft: 1, approved: 0 },
      campaigns: [{ id: "record123", name: "Move-out clean", state: "in_review", stateWords: "In review", updatedAt: now, channelWords: "Search ads" }],
      reviews: [],
    },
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
            sidebar={(close) => (
              <Sidebar company="Alpha Cleaning" companyId="c" businesses={[]} onSwitchBusiness={() => undefined} role="owner" onNavigate={close} />
            )}
            dock={<AgentChatLauncher />}
          >
            <AgentLockGate>{location.pathname.endsWith("/setup") ? <RecruiterSetupScreen /> : <RecruiterOverviewScreen />}</AgentLockGate>
          </AppShell>
        </SidebarStateProvider>
      </AgentChatProvider>
    </ChatProvider>
  );
}
