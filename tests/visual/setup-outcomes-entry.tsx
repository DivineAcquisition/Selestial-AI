/**
 * Multi-agent setup screens (docs/setup/multi-agent-onboarding.md), for tests/visual/setup-outcomes.mjs: the first screen
 * on Operate and on Launch, the Baltimore request read into chips, the hiring questions with another outcome's group, and
 * the result list of every chosen outcome. `frame-…` screens are the whole page (header, stages, team, footer) and the
 * pages beside it: a company reviewing its setup, a member who isn't the Owner, and the Recruiter and Founding starts. Made-up records only; nothing reaches Convex. `?screen=` picks the screen.
 */
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { CompanyProvider } from "@/components/app/company";
import { SelectionPreview } from "@/components/app/setup/selection-preview";
import { ContextStep, OutcomeStep, useContextScreens, type Form } from "@/components/app/setup/steps";
import { FoundingClaim } from "@/components/app/founding/claim";
import { RecruiterStart } from "@/components/app/recruiter-start";
import { OutcomeStatus, SetupScreen } from "@/components/app/setup/flow";

import type { Id } from "../../convex/_generated/dataModel";
import { agentAccessFor } from "../../convex/lib/billing/entitlements";
import { AGENT_IDS } from "../../convex/lib/billing/publicCatalog";
import { NO_RECORDS } from "../../convex/lib/setup/path";
import { outcomeAccess } from "../../convex/lib/setup/outcomes";
import { previewFor } from "../../convex/lib/setup/preview";
import { proposalFrom } from "../../convex/lib/setup/proposal";

const companyId = "company_novara" as Id<"companies">;
const screen = new URLSearchParams(window.location.search).get("screen") ?? "outcome-operate";
const access = (plan: "operate" | "essentials") => outcomeAccess(AGENT_IDS.map((agent) => agentAccessFor({ plan }, agent)), []);

const base: Form = { priority: null, secondary: [], deferred: [], answers: {}, facts: { "company.location": "Baltimore, MD", "services.categories": ["residential", "commercial"] }, name: "Novara Cleaning", timezone: "America/New_York", methods: ["manual"], firstRequest: "" };
const baltimore: Form = { ...base, priority: "recruiter", secondary: ["sales"], firstRequest: "Hire three weekday cleaners in Baltimore and quote office jobs" };
const hiring: Form = { ...baltimore, secondary: ["sales", "marketing"], answers: { "hiring.now": "now", "hiring.role": "residential_cleaner", "hiring.openings": "3", "hiring.engagement": "contractor", "hiring.days": ["weekdays"], "hiring.payBasis": "share", "hiring.payAmount": "45", "hiring.payFrequency": "weekly" }, facts: { ...base.facts, "workforce.arrangement": ["employees", "contractors"] } };

const view = { company: { name: "Novara Cleaning", timezone: "America/New_York" }, facts: {}, prepared: { service: null, agreement: null, booking: null, hiringBrief: null } };

const outcomes = [
  { priority: "recruiter", outcome: "recruiter", primary: true, hasTask: true, state: "ready", templates: ["recruiter.role_draft"], words: "Ready for your review.", action: null },
  { priority: "sales", outcome: "sales", primary: false, hasTask: true, state: "working", templates: ["sales.faq_answers"], words: "Being prepared now.", action: null },
  { priority: "dispatch", outcome: "dispatch", primary: false, hasTask: false, state: "waiting", templates: ["dispatch.coverage_review"], words: "No upcoming visits yet: add one and Dispatch reviews its coverage.", action: { label: "Add one upcoming job", href: "/app/schedule" } },
  { priority: "marketing", outcome: "marketing", primary: false, hasTask: false, state: "set_up_later", templates: [], words: "Setup doesn't prepare Marketing's first draft yet. Start it in Marketing.", action: { label: "Open Marketing", href: "/app/agents/marketing" } },
] as const;

function Screen() {
  const [form, setForm] = useState<Form>(screen === "outcome-baltimore" ? baltimore : screen === "context-hiring" ? hiring : screen === "context-pay" ? { ...hiring, answers: { ...hiring.answers, "hiring.payBasis": "", "hiring.payAmount": "" } } : base);
  const update = (patch: Record<string, unknown>) => setForm((current) => ({ ...current, ...(patch as Partial<Form>), answers: { ...current.answers, ...((patch.answers as Form["answers"]) ?? {}) }, facts: { ...current.facts, ...((patch.facts as Form["facts"]) ?? {}) } }));
  const screens = useContextScreens(form, NO_RECORDS, false);
  if (screen === "outcome-operate" || screen === "outcome-baltimore") return <OutcomeStep form={form} update={update as never} access={access("operate")} proposal={proposalFrom(form.firstRequest, access("operate"))} onLater={() => undefined} />;
  if (screen === "outcome-launch") return <OutcomeStep form={{ ...form, priority: "sales" }} update={update as never} access={access("essentials")} proposal={null} onLater={() => undefined} />;
  if (screen === "preview") {
    const content = previewFor({ company: "Novara Cleaning", priority: "recruiter", secondary: ["sales", "quality"], answers: hiring.answers, facts: hiring.facts, access: access("operate"), records: NO_RECORDS });
    return <SelectionPreview preview={{ ...content, activate: null, ready: true, converted: false, current: true, revision: 1 } as never} stale={false} onEdit={() => undefined} onAside={() => undefined} />;
  }
  if (screen === "context-hiring" || screen === "context-pay") return <ContextStep view={view as never} form={form} update={update as never} records={NO_RECORDS} onLeave={() => undefined} screens={screens} />;
  return <OutcomeStatus outcomes={outcomes as never} onChange={() => undefined} onRebuild={() => undefined} busy={false} />;
}

const evidence: never[] = [];
const row = (id: string, agent: string, agentName: string, over: Record<string, unknown> = {}) => ({ id, title: agentName, agent, agentName, href: "/app", chosen: true, primary: false, access: { state: "included", words: "On your plan", planName: "Operate" }, stage: "planned", stageWords: "Planned", words: "Prepared once you build.", evidence, running: 0, issues: [], next: null, retry: null, outdated: false, lastChangeAt: null, readiness: { state: "not_ready", words: "Starts on review.", label: null, next: null }, ...over });
const overview = {
  company: { name: "Novara Cleaning" },
  viewer: { owner: true },
  owner: { state: "in_progress", step: "outcome", revision: 3, contextConfirmed: false, previewCurrent: false, built: false, exitedAt: null, enteredAt: null, completedAt: null, canFinish: false, unfinished: [] },
  access: { state: "verified", planName: "Operate", recruiterOnly: false, trialEndsAt: null, verifiedAt: Date.now(), stale: false, words: "Operate is active.", action: null },
  outcomes: [row("recruiter", "recruiter", "Recruiter", { primary: true }), row("sales", "sales", "Sales"), row("dispatch", "dispatch", "Dispatch")],
  counts: { agents: { chosen: 3, working: 0, ready: 0, needYou: 0, deferred: 0 }, drafts: 0, newDrafts: 0, reused: 0, published: 0, reviewed: 0, decisions: 0, decided: 0, running: 0, blocked: 0, failed: 0 },
  headline: "Your team is ready to start",
  summary: "3 agents chosen",
  next: null,
  outdated: false,
  lastChangeAt: null,
  onRecord: [],
};
const draft = (label: string) => [{ key: label, kind: "quote", role: "output", label, href: "/app/setup", state: "draft", made: "new", notes: [], count: null, updatedAt: null, fix: null }];
const resultOverview = (ready: boolean) => ({
  ...overview,
  owner: { ...overview.owner, built: true, step: "result" },
  outcomes: [
    row("recruiter", "recruiter", "Recruiter", { primary: true, stage: ready ? "ready_for_review" : "processing", evidence: ready ? draft("Job post") : [] }),
    row("sales", "sales", "Sales", { stage: "ready_for_review", evidence: draft("Quote form") }),
    row("dispatch", "dispatch", "Dispatch", ready ? { stage: "awaiting_input", words: "Add one upcoming job and Dispatch checks who can cover it." } : { stage: "processing" }),
    row("quality", "quality", "Quality", { stage: "ready_for_review", evidence: draft("Quality standard") }),
  ],
  counts: { ...overview.counts, running: ready ? 0 : 2 },
  headline: "Novara Cleaning: 3 drafts ready",
});
const setup = { status: "in_progress", step: "outcome", methods: [], priority: "recruiter", secondary: ["sales", "dispatch"], deferred: [], firstRequest: hiring.firstRequest, answers: hiring.answers, skipped: [], revision: 3, contextConfirmed: false, built: null, exitedAt: null, resumedAt: null, handoff: null, checklistDismissed: false, completedAt: null, optedIn: false };
const facts = { "company.location": { value: "Baltimore, MD", state: "confirmed", source: "owner", sourceRef: null, conflict: null }, "services.categories": { value: ["residential", "commercial"], state: "confirmed", source: "owner", sourceRef: null, conflict: null } };
if (screen.startsWith("frame-")) {
  // "frame-website-read" is Your company's first screen with the site read; the address carries which screen of a stage.
  const named = screen.slice("frame-".length);
  const step = named.startsWith("website") || named === "place" || named === "kinds" ? "essentials" : named.startsWith("working") || named === "team" ? "result" : named;
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}&step=${step}&part=${named.startsWith("website") ? "website" : named}`);
  const site = { readId: "read_1", host: "novaracleaning.com", pages: [{ url: "https://novaracleaning.com/services", title: "House cleaning in Baltimore | Novara", ok: true, at: 0 }], unread: [], left: null, taught: null, services: [], found: 6, reader: "rules", free: true, problem: null, startedAt: Date.now(), finishedAt: null };
  const suggested = (value: string | string[]) => ({ value, state: "found", source: "website", sourceRef: "https://novaracleaning.com/", conflict: null });
  const read = named.startsWith("website-");
  const none = named === "website-none";
  const siteFacts = none
    ? { "company.has_website": { value: "no", state: "confirmed", source: "owner", sourceRef: null, conflict: null } }
    : named === "website-ready"
      ? { "company.website": { value: "novaracleaning.com", state: "confirmed", source: "owner", sourceRef: null, conflict: null }, "company.location": suggested("Baltimore, MD"), "services.categories": suggested(["residential", "commercial"]), "services.offered": suggested(["res-deep", "res-standard", "res-move", "com-office"]), "company.areas": suggested("Baltimore, Towson, Columbia, Ellicott City, Catonsville"), "contact.phone": suggested("(410) 555-0126") }
      : read
        ? { "company.website": { value: "novaracleaning.com", state: "confirmed", source: "owner", sourceRef: null, conflict: null } }
        : named === "website"
          ? {}
          : facts;
  const plain = previewFor({ company: "Novara Cleaning", priority: "recruiter", secondary: ["sales", "dispatch"], answers: hiring.answers, facts: hiring.facts, access: access("operate"), records: NO_RECORDS } as never);
  (window as Window & { __answers?: Record<string, unknown> }).__answers = {
    "setup:state": { required: true, recruiterRequired: false, recruiter: null, canEdit: step !== "member", workspace: true, reviewHidden: false, setup: step === "existing" ? null : { ...setup, step, ...(step === "result" ? { built: { requestedAt: 0 } } : {}), ...(step === "context" ? { answers: {} } : {}) }, company: { name: "Novara Cleaning", timezone: "America/New_York", postalCodes: [], hours: false }, facts: siteFacts, prepared: view.prepared, agents: [], scope: { recruiterOnly: false, outcomes: ["sales", "pricing", "booking", "recruiter", "dispatch", "marketing", "retention", "quality"], access: access("operate") } },
    "setupWebsite:status": none || !read ? null : named === "website-failed" ? { ...site, status: "failed", read: 0, known: 1, problem: "We couldn't read your home page. The website turned Selestial away (403). You can enter your details yourself." } : named === "website-reading" ? { ...site, status: "reading", read: 31, known: 48 } : { ...site, status: "ready", read: 48, known: 48 },
    "setup:questions": { priority: "recruiter", questions: [], stillNeeded: [], records: NO_RECORDS },
    "setupStatus:overview": step === "result" ? resultOverview(named === "team") : overview,
    "setup:preview": { ...plain, activate: null, ready: true, converted: false, current: true, revision: 3 },
    "setup:planReview": { state: "covered", options: [], billingReady: true, needsPlan: false },
    "setup:purchase": null,
    "setup:proposal": null,
    "drafts:mine": null,
    "founding:mine": { answers: true, step: { kind: "trial", startsAt: Date.UTC(2027, 0, 7) } },
    "companies:mine": [],
    "recruiterOnboarding:state": { exists: false },
    "recruiterOffer:state": { active: false, introMonth: false, progress: null, eligibility: "eligible", regular: true, free: null, terms: { credits: 2000, freeCredits: 150, firstMonthCents: 3900, monthlyCents: 4900, freePlaces: 15 } },
  };
}

function Page() {
  if (screen.startsWith("frame-"))
    return (
      <CompanyProvider company={{ companyId, name: "Novara Cleaning", timezone: "America/New_York", role: "owner", userId: "user_1" }}>
        <div data-app-text data-operator className="contents">
          {screen === "frame-founding" ? <FoundingClaim /> : screen === "frame-recruiter" ? <RecruiterStart /> : <SetupScreen />}
        </div>
      </CompanyProvider>
    );
  return (
    <CompanyProvider company={{ companyId, name: "Novara Cleaning", timezone: "America/New_York", role: "owner", userId: "user_1" }}>
      <div data-app-text data-operator className="glass-canvas min-h-screen px-4 py-8 [--glass-left:0px] sm:px-8">
        <div className="mx-auto grid max-w-2xl gap-6">
          <Screen />
        </div>
      </div>
    </CompanyProvider>
  );
}

if (new URLSearchParams(window.location.search).get("theme") === "dark") document.documentElement.classList.add("dark");
createRoot(document.getElementById("root")!).render(<Page />);
