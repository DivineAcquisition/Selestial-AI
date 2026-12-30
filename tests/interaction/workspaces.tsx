import { marketingAnswers } from "../visual/marketing-fixture";
import { salesAnswers } from "../visual/sales-fixture";
import { useSyncExternalStore } from "react";
import { ChatProvider } from "@/components/app/chat/chat-context";
import { AgentChatDock } from "@/components/app/agent-dock";
import { ChatFrame } from "@/components/app/chat/hub/frame";
import { AgentChat, GeneralChat, NewChat } from "@/components/app/chat/hub/screens";
import { AgentLockGate } from "@/components/app/billing/entitlements";
import { RecruiterOverviewScreen } from "@/components/app/screens/recruiter/overview";
import { RecruiterSetupScreen } from "@/components/app/recruiter-setup/screen";
import { workspaceFixture, setupFixture } from "@/components/app/recruiter-setup/fixtures";
import { AppShell } from "@/components/app/shell";
import { MotionPreferences } from "@/components/motion/preferences";
import { Sidebar, SidebarStateProvider } from "@/components/app/sidebar";
import { agentById } from "@/lib/app/navigation-helpers";
import { blankSpec } from "../../convex/lib/services/spec";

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
  history.replaceState(null, "", root + (mode === "before" ? "?view=operations" : mode === "setup" ? "/setup" : mode === "thread" ? "?thread=thread1" : ""));
  for (const method of ["pushState", "replaceState"] as const) {
    const move = history[method].bind(history);
    history[method] = (...args: Parameters<History["pushState"]>) => {
      move(...args);
      window.dispatchEvent(new PopStateEvent("popstate"));
    };
  }
  document.addEventListener("click", (event) => {
    const a = (event.target as Element).closest("a");
    if (a?.pathname === root && !event.defaultPrevented) {
      event.preventDefault();
      history.pushState(null, "", a.href);
    }
  });
  const now = Date.now();
  const sales = salesAnswers(now);
  const marketing = marketingAnswers(now);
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
    messages: [{ id: "m1", role: "user", text: user, images: [], files: [], held: [], context: null, contextRefs: [], via: null, createdAt: now, run }],
    pinned: false,
    from: null,
    recruiting: null,
    selling: null,
    why: null,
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
    "retentionAgent:signals": [],
    "retentionAgent:continuity": { plans: [], renewals: [], missing: [] },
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
    "salesInquiries:overview": {
      ...sales["salesInquiries:overview"],
      openQuotes: [],
      attention: [{ ...sales["salesInquiries:overview"].attention[0], customer: "Dana Reed", opportunityId: "record123", nextAction: { what: "Review estimate", by: "owner", dueAt: now } }],
    },
    "salesInquiries:readiness": sales["salesInquiries:readiness"],
    "salesActions:waiting": { ...sales["salesActions:waiting"], pending: [] },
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
      paused: false,
      state: "needs_you",
      readiness: [],
      missing: [],
      renewals: [],
      counts: { needsOwner: 1, working: 1, overdue: 0, signals: 0, renewals: 0, open: 2, recovering: 1, firstVisits: 0 },
      overdue: [],
      needsOwner: [{ customer: "Dana Reed", caseId: "record123", kind: "recovery", segment: "residential_one_time", status: "needs_attention", said: null, press: null, needs: "Review remedy", doing: "", dueAt: now }],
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
    ...marketing,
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
    "marketing:overview": { ...marketing["marketing:overview"], reviews: [], campaigns: [{ ...marketing["marketing:overview"].campaigns[0], id: "record123", name: "Move-out clean" }] },
    "billing:entitlements": { agents: [{ agent, name, state: mode === "locked" ? "upgrade" : "included", plan: { name: "Operate", monthlyCents: 9900 } }] },
    "agentChat:agents": [{ agent, name, available, activity: "idle", why: available ? null : "The owner switched this agent off." }],
    "agentChat:unread": 0,
    "chatHistory:assistant": { available: true, why: null, fix: null },
    "chatHistory:updates": [],
    "chatHistory:pinned": [],
    "chatHistory:list": { rows: [{ key: "agent:thread1", source: "agent", id: "thread1", recipient: agent, name, title: "Weekend hiring", lastAt: Date.now() - 60_000, visibility: "private", actions: ["rename", "pin", "delete", "reply"], unread: false, pinned: false, shelf: "active", state: null }], cursor: null },
    "chatHistory:resolve": { kind: "agent", id: "thread1" },
    "chat:resolveContext": [],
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
    // The two who wait for the owner, as Recruiter's front page reads them before a company screens by rules.
    "applications:list": ["Maya Lewis", "Jordan Davis"].map((name, index) => ({
      applicationId: `candidate${index}`, applicantId: `person${index}`, name, role: "Weekend cleaner", roleSeen: null, roleStatus: "open", source: "website", stage: "screening", appliedAt: Date.now() - (index + 1) * 3_600_000,
      contact: { status: "direct", words: "", address: "applicant@example.test", bounced: false }, completion: { invitedAt: null, startedAt: null, submittedAt: Date.now() }, nextAction: { by: "owner", what: "Decide the next step", dueAt: Date.now() + (index + 1) * 3_600_000 },
      withPerson: false, waitingOnReply: false, closure: null, detailsRemoved: false,
    })),
    "applicantSearch:state": { offered: false, ready: false, built: 0 },
    "hiringPath:company": { screening: { available: false, on: false }, hiring: { available: false, on: false }, newRolePath: "interview_review", paths: {}, roles: [] },
    "recruiter:staffingRequests": [],
    "hiringNeeds:list": [],
    "recruiterSetup:workspace": workspaceFixture(setup),
    ...estimateFixture(now),
  });
  const estimate = (window as unknown as { __estimate: Record<string, (answers: Record<string, unknown>, args: never) => unknown> }).__estimate;
  Object.assign(window, { __afterCall: { "agentChat:send": () => ({ threadId: "thread1" }), "sales:saveDraft": estimate.onSave, "sales:saveQuoteFromDraft": estimate.onQuote } });
}

/**
 * Sales's estimate for Dana Reed: a one-time deep clean at $60 a cleaner, quoted by the agent at $240 for four
 * cleaners. A save of the draft reprices it from the cleaners chosen; a saved quote becomes the person's.
 */
function estimateFixture(now: number) {
  const spec = { ...blankSpec("residential"), name: "Deep clean", summary: "Top to bottom.", pricing: { method: "fixed" as const, amountCents: 6000, laborMinutes: 120 } };
  const price = (crew: number) => {
    const cents = 6000 * crew;
    const visit = {
      name: "Deep clean",
      outcome: "price",
      totalCents: cents,
      lines: [
        { key: "base", kind: "base", label: "Deep clean", amountCents: 6000 },
        { key: "crew", kind: "modifier", label: `${crew} cleaners`, amountCents: cents - 6000 },
      ],
      warnings: [],
      time: { elapsedMinutes: 120, laborMinutes: 120 * crew, crewSize: crew },
    };
    return { mode: "booking", visit, first: null, firstCents: cents, ongoingCents: null, dueNowCents: cents, dueLaterCents: 0, cadence: null, needs: [], details: null, firstNote: null, recurringNote: null };
  };
  const draft = (crew: number, revision: number) => ({
    draft: {
      _id: "draft1",
      mode: "booking",
      segment: "residential",
      bookingKind: "one_time",
      customerId: "customer1",
      propertyId: "property1",
      body: { service: { key: "deep", input: { crewSize: crew } } },
      revision,
      updatedAt: now,
    },
    customer: { _id: "customer1", name: "Dana Reed" },
    properties: [{ _id: "property1", status: "active", kind: "house", address: { line1: "14 Elm Street", city: "Baltimore", postalCode: "21201" } }],
    opportunity: { _id: "opp1", title: "Dana Reed · deep clean", milestone: null, stage: "quoting" },
    catalog: [{ key: "deep", name: "Deep clean", category: "residential", spec, version: 1 }],
  });
  const quote = (cents: number, status: string, savedBy: "agent" | "person") => ({ _id: "quote-" + cents, status, kind: "one_time", firstCents: null, visitCents: cents, depositCents: 0, service: "Deep clean", cadence: null, sentAt: null, expiresAt: now + 14 * 86400000, acceptedBy: null, approval: null, savedBy });
  Object.assign(window, {
    __estimate: {
      onSave: (answers: Record<string, unknown>, args: { body: { service?: { input: { crewSize?: number } } }; revision: number }) => {
        const crew = args.body.service?.input.crewSize ?? 1;
        answers["sales:draft"] = draft(crew, args.revision + 1);
        answers["sales:price"] = price(crew);
        return { revision: args.revision + 1 };
      },
      onQuote: (answers: Record<string, unknown>) => {
        const cents = (answers["sales:price"] as { firstCents: number }).firstCents;
        answers["sales:draftQuote"] = { booking: null, quote: quote(cents, "saved", "person") };
        return { quoteId: "quote-" + cents };
      },
    },
  });
  return { "sales:draft": draft(4, 3), "sales:price": price(4), "sales:draftQuote": { booking: null, quote: quote(24000, "saved", "agent") } };
}

export function WorkspaceDemo() {
  useSyncExternalStore(subscribe, () => location.href);
  return (
    <MotionPreferences>
    <ChatProvider companyId="c" userId="u">
        <SidebarStateProvider userId="u" companyId="c">
          <AppShell
            company="Alpha Cleaning"
            sidebar={(close) => (
              <Sidebar company="Alpha Cleaning" companyId="c" businesses={[]} onSwitchBusiness={() => undefined} role="owner" onNavigate={close} />
            )}
            dock={<AgentChatDock />}
          >
            {location.pathname.startsWith("/app/chat") ? (
              // Chat's own pages, as its routes draw them.
              <ChatFrame>{location.pathname.startsWith("/app/chat/agent/") ? <AgentChat key={location.pathname} id={location.pathname.split("/")[4]} /> : location.pathname.split("/")[3] ? <GeneralChat id={location.pathname.split("/")[3]} /> : <NewChat />}</ChatFrame>
            ) : (
              <AgentLockGate>{location.pathname.endsWith("/setup") ? <RecruiterSetupScreen /> : <RecruiterOverviewScreen />}</AgentLockGate>
            )}
          </AppShell>
        </SidebarStateProvider>
    </ChatProvider>
    </MotionPreferences>
  );
}
