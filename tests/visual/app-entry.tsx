/**
 * The operator visual harness's page (tests/visual/app.mjs): the real application frame (AppShell and Sidebar) around
 * real screens, answered from tests/visual/app-fixture.ts through the interaction harness's stand-ins for
 * "convex/react" and "next/*". `?screen=` picks the screen, `?role=` the signed-in person's role. `?dock=1` adds the
 * agent chat button, `?companies=2` a second company to switch to.
 */
import { createRoot } from "react-dom/client";
import { useQuery } from "convex/react";
import { useEffect, useState } from "react";

import { RunDetail } from "@/components/app/agent-runtime/runs";
import { AgreementDetail } from "@/components/app/agreements/detail";
import { AgreementsLayout } from "@/components/app/agreements/layout";
import { Library, type Preset } from "@/components/app/agreements/library";
import { NewAgreement } from "@/components/app/agreements/new";
import { AgreementsOverview } from "@/components/app/agreements/overview";
import { TemplateEditor } from "@/components/app/agreements/template";
import { Templates } from "@/components/app/agreements/templates";
import { DocumentsTab } from "@/components/app/clients/documents";
import { SignPage } from "@/components/public/sign-page";
import { AgentChatDock } from "@/components/app/agent-dock";
import { AgentLockGate, UpgradeProvider, useUpgrade } from "@/components/app/billing/entitlements";
import { TeamOnPlan } from "@/components/app/billing/team-on-plan";
import { Comparison, CurrentPlan, IntentDialog, PlanBilling } from "@/components/app/settings/billing";
import { SettingsOverview } from "@/components/app/settings/overview";
import { ContinueAfterUpgrade } from "@/components/app/billing/continue-after-upgrade";
import { CreditsNotice } from "@/components/app/billing/credits-notice";
import { EarlyOfferNote } from "@/components/app/billing/early-offer";
import { PlanScopeNotice } from "@/components/app/billing/plan-scope";
import { FreeUpgrade } from "@/components/app/recruiter-start";
import AgentWorkspace from "@/components/app/agent-workspace/workspace";
import { AgentFacts, AgentProfileHeader } from "@/components/app/agent-profile";
import { AgentSummary } from "@/components/app/screens/agent-controls";
import { NoDecisions } from "@/components/app/overview/decision-card";
import { Recovery } from "@/components/app/recovery";
import { SPOT_ART } from "@/components/brand/illustrations";
import { EmptyState } from "@/components/app/agentic/empty";
import { EffectiveAccess } from "@/components/staff/effective-access";
import { ExperienceBuilder } from "@/components/app/booking/builder";
import { ClientsScreen } from "@/components/app/clients/directory";
import { NewClientScreen } from "@/components/app/clients/add-client";
import { EveryoneScreen } from "@/components/app/clients/everyone";
import { ClientProfileScreen } from "@/components/app/clients/profile";
import type { TabId } from "@/lib/app/clients";
import { CleanerProfileScreen } from "@/components/app/cleaners/profile-screen";
import { CompanyProvider, type Role } from "@/components/app/company";
import { LiveRun } from "@/components/app/live-run";
import { MoneyBand } from "@/components/app/performance/money-flow";
import { YearLine } from "@/components/app/clients/year-line";
import { DetailProvider } from "@/components/app/detail-panel";
import { HelpProvider } from "@/components/app/help/context";
import { CommandPaletteProvider } from "@/components/app/command-palette";
import { AskButton, ChatSheets } from "@/components/app/chat/panel";
import { ChatProvider } from "@/components/app/chat/chat-context";
import { NavOwnerProvider } from "@/components/app/nav-owner";
import { TutorialHost } from "@/components/app/tutorials/host";
import { PageHeader } from "@/components/app/layout";
import { DecisionsScreen } from "@/components/app/screens/decisions";
import { ConversationsScreen } from "@/components/app/screens/inbox";
import { OverviewScreen } from "@/components/app/screens/overview";
import { IntegrationsScreen } from "@/components/app/screens/integrations";
import { ScheduleBoard } from "@/components/app/screens/schedule";
import { ChatFrame } from "@/components/app/chat/hub/frame";
import { NewChat } from "@/components/app/chat/hub/screens";
import { PipelineScreen } from "@/components/app/sales/pipeline-screen";
import { DispatchScheduleScreen } from "@/components/app/screens/dispatch/schedule";
import { DispatchBoardScreen } from "@/components/app/screens/dispatch/board";
import { ApplicantsScreen } from "@/components/app/screens/recruiter/applicants";
import { QuotesProposalsScreen } from "@/components/app/sales/quotes-screen";
import { CleanersScreen } from "@/components/app/cleaners/directory";
import { OnboardingHome } from "@/components/app/cleaners/onboarding-home";
import { CalendarScreen } from "@/components/app/calendar/screen";
import { FinanceScreen } from "@/components/app/finance/finance-screen";
import { InterviewsScreen } from "@/components/app/screens/recruiter/interviews";
import { SettingsLayout } from "@/components/app/settings/layout";
import { SectionPage } from "@/components/app/settings/section-page";
import { NotificationPreferences } from "@/components/app/settings/notification-preferences";
import { ActivityLog } from "@/components/app/settings/activity";
import { AssistantsSettings } from "@/components/app/settings/assistants";
import { AppShell } from "@/components/app/shell";
import { Sidebar, SidebarStateProvider } from "@/components/app/sidebar";
import { MotionPreferences } from "@/components/motion/preferences";
import { DensityPreferences } from "@/components/density/preferences";
import { Button } from "@/components/ui/button";
import { Input, SearchInput } from "@/components/ui/input";
import { Select } from "@/components/ui/selection";
import { Modal } from "@/components/app/modal";
import { Field } from "@/components/app/form";

import { PlaybookScreen as DispatchPlaybookScreen } from "@/components/app/screens/dispatch/playbook";
import { QualityPlaybookScreen } from "@/components/app/screens/quality/playbook";
import { SalesOverviewScreen } from "@/components/app/screens/sales-agent/overview";
import { SalesHome } from "@/components/app/screens/sales-agent/home";
import { SalesPlaybookScreen } from "@/components/app/screens/sales-agent/playbook";
import retentionScreens from "../fixtures/retentionScreens.json";
import { RetentionAttentionScreen } from "@/components/app/screens/retention/attention";
import { RetentionContinuityScreen } from "@/components/app/screens/retention/continuity";
import { RetentionOverviewScreen } from "@/components/app/screens/retention/overview";
import { RetentionPlaybookScreen } from "@/components/app/screens/retention/playbook";
import { RetentionRecoveryScreen } from "@/components/app/screens/retention/recovery";
import { RetentionReengagementScreen } from "@/components/app/screens/retention/reengagement";
import { CareSetupScreen } from "@/components/app/screens/care/setup";
import { HiringSetupScreen } from "@/components/app/screens/recruiter/hiring-setup";
import { MarketingSetupScreen } from "@/components/app/marketing/setup";

import { api } from "../../convex/_generated/api";
import playbookAnswers from "../fixtures/playbookScreens.json";
import { bookingData, draftId as bookingDraftId } from "../fixtures/salesBooking";
import { InternalBookingScreen } from "@/components/app/sales/internal-booking-screen";
import { BookingFormsHome } from "@/components/app/booking/home";
import { bookingDrafts, salesAnswers } from "./sales-fixture";
import { marketingAnswers } from "./marketing-fixture";
import { RunInMeta } from "@/components/app/marketing/meta-launch";
import { metaAnswers, type MetaScene } from "./meta-fixture";
import { MarketingHome } from "@/components/app/marketing/home";
import { MarketingOverviewScreen } from "@/components/app/marketing/overview";
import { CampaignsScreen } from "@/components/app/marketing/campaigns";
import { CampaignBuilder } from "@/components/app/marketing/builder";
import { ResultsScreen } from "@/components/app/marketing/results";
import { CreativeStudio } from "@/components/app/creative/studio";
import qualityAnswers from "../fixtures/qualityScreens.json";
import careAnswers from "../fixtures/careScreens.json";
import { QualityReviewsScreen } from "@/components/app/screens/quality/reviews";
import { QualityCasesScreen } from "@/components/app/screens/quality/cases";
import { QualityCorrectionsScreen } from "@/components/app/screens/quality/corrections";
import { QualityStandardsScreen } from "@/components/app/screens/quality/standards";
import { QualityInsightsScreen } from "@/components/app/screens/quality/insights";
import { CareRequestsScreen } from "@/components/app/screens/care/requests";
import { CareFollowUpsScreen } from "@/components/app/screens/care/follow-ups";
import { answers, checkoutScreens, effectiveAccess, hostedScreens, moveDownScreens, operateMoves, nextRunStep, teamState, planChangeScreens, planMoments, planScreens, planMomentsData } from "./app-fixture";
import { clientAnswers, clientCalls, clientIds } from "./clients-fixture";
import { agreementAnswers, agreementCalls, agreementIds, agreementTemplates, signingAnswer } from "./agreements-fixture";
import { CreditCheckout } from "@/components/app/billing/checkout/credit-checkout";
import { PaymentReturn } from "@/components/app/billing/payment-return";
import { inboxAnswers } from "./inbox-fixture";
import { performanceAnswers, type PerformanceVariant } from "./performance-fixture";
import { PerformanceScreen } from "@/components/app/performance/performance-screen";
import { ProspectorHome } from "@/components/app/prospector/home";
import { CampaignScreen } from "@/components/app/prospector/campaign";
import { ProspectorGuide } from "@/components/app/prospector/guide";
import { WalkthroughHoursScreen } from "@/components/app/prospector/walkthrough-hours";
import { ManagePage, VisitPage } from "@/components/prospector/visit-page";
import { ProspectorAccountsScreen } from "@/components/app/prospector/accounts";
import { ProspectorConversationsScreen } from "@/components/app/prospector/conversations";
import { ProspectorStrategyScreen } from "@/components/app/prospector/strategy";
import prospectorAnswers from "../fixtures/prospectorScreens.json";
import touchAnswers from "../fixtures/prospectorTouches.json";
import { spottedAnswer } from "../fixtures/prospectorSpotted";
import { SalesWorkspace } from "@/components/app/sales/workspace";
import { SetupDetail } from "@/components/app/sales/setup-detail";
import { AssessPage } from "@/components/public/assess-page";
import { ProposalPage } from "@/components/public/proposal-page";
import commercialAnswers from "../fixtures/commercialScreens.json";
import facilityAnswers from "../fixtures/facilityScreens.json";
import contractAnswers from "../fixtures/contractScreens.json";
import expandAnswers from "../fixtures/expandScreens.json";
import branchAnswers from "../fixtures/branchScreens.json";
import { PeopleAccess } from "@/components/app/settings/people";
import { ContractsScreen } from "@/components/app/clients/contracts";
import { PortfolioScreen } from "@/components/app/clients/portfolio";
import { SuppliesScreen } from "@/components/app/clients/supplies";
import { FacilityPage } from "@/components/public/facility-page";
import { SupervisorWorkspace } from "@/components/app/supervisor";
import { BranchSwitch } from "@/components/app/branch-switch";
import { BuildingsScreen } from "@/components/app/clients/buildings";
import { HomeScreen } from "@/components/app/screens/home";
import { Onboarding } from "@/components/app/gate";

// The live run scenario (app.mjs) adds this step through the page.
(window as Window & { __nextRunStep?: unknown }).__nextRunStep = nextRunStep;

type HarnessWindow = Window & { __answers?: Record<string, unknown>; __calls?: unknown[] };
// The agent Playbooks answer from the fixture their own screen tests use (written by their Convex tests); the
// operator fixture wins where both answer.
// The Quality and Care fixtures are what the test backend answered (src/components/app/screens/quality/quality.test.tsx,
// care/care.test.tsx map them the same way).
const qualityQueries = {
  "quality:overview": qualityAnswers.overview,
  "quality:reviews": qualityAnswers.reviews,
  "quality:review": qualityAnswers.review,
  "quality:cases": qualityAnswers.cases,
  "quality:caseDetail": qualityAnswers.caseDetail,
  "quality:corrections": qualityAnswers.corrections,
  "quality:insights": qualityAnswers.insights,
  "quality:forJob": qualityAnswers.forJob,
  "quality:cleanerRates": qualityAnswers.cleanerRates,
};
const careQueries = {
  "clientCare:overview": careAnswers.overview,
  "clientCare:list": careAnswers.list,
  "clientCare:followUps": careAnswers.followUps,
  "clientCare:setup": careAnswers.setup,
  "clientCare:detail": careAnswers.details.reschedule,
};
(window as HarnessWindow).__answers = { ...playbookAnswers, ...qualityQueries, ...careQueries, ...salesAnswers(Date.UTC(2026, 11, 14, 15, 0)), "sales:bookingDrafts": bookingDrafts(Date.UTC(2026, 11, 14, 15, 0)), "quality:playbook": qualityAnswers.playbook, "qualityComms:associations": qualityAnswers.associations, ...answers };
(window as HarnessWindow).__calls = [];

const params = new URLSearchParams(window.location.search);
const screen = params.get("screen") ?? "home";
// The plan screens answer as a Launch company (or one with no confirmed plan) would; Staff › Effective access as an Operate one.
const PLAN_ANSWERS: Record<string, keyof typeof planScreens> = { "locked-upgrade": "launch", "locked-waitlist": "launch", "locked-coming-soon": "launch", "locked-needs-plan": "needsPlan", "upgrade-dialog": "launch", "read-only": "launch", "home-launch": "launch", "waitlist-joined": "launch", "plan-moments": "launch", "limit-popup": "launch", "notices-empty": "launch", "notices-low": "launch" };
if (PLAN_ANSWERS[screen]) (window as HarnessWindow).__answers!["billing:entitlements"] = planScreens[PLAN_ANSWERS[screen]];
// Retention, as the test backend answered it (convex/retentionScreens.test.ts); `retention-clear` has nothing waiting.
if (screen.startsWith("retention-")) {
  const { overview, signals, continuity, reengagement, outcomes, cases, details } = retentionScreens;
  const clear = screen === "retention-clear";
  Object.assign((window as HarnessWindow).__answers!, {
    "retentionAgent:overview": clear ? { ...overview, state: "clear", needsOwner: [], working: [], overdue: [], renewals: [], outcomes: [], counts: { ...overview.counts, needsOwner: 0, working: 0, overdue: 0, signals: 0, renewals: 0, open: 0, recovering: 0, firstVisits: 0 } } : overview,
    "retentionAgent:signals": clear ? [] : signals,
    "retentionAgent:continuity": continuity,
    "retentionAgent:reengagement": reengagement,
    "retentionAgent:outcomes": outcomes,
    "retentionAgent:cases": (args: { view: keyof typeof cases }) => cases[args.view],
    "retentionAgent:caseDetail": (args: { caseId: keyof typeof details }) => details[args.caseId],
  });
}
// `?state=` puts the whole team in one state (./app-fixture.ts teamState); `?plan=launch` locks what that plan leaves out.
if (params.get("state")) teamState(params.get("state")!, (window as HarnessWindow).__answers!);
if (params.get("plan")) (window as HarnessWindow).__answers!["billing:entitlements"] = planScreens[params.get("plan") as keyof typeof planScreens];
(window as HarnessWindow).__answers!["staffAccess:effectiveAccess"] = effectiveAccess;
(window as HarnessWindow).__answers!["waitlist:mine"] = [];
// The plan moments (./app-fixture.ts planMoments): credits, the Recruiter plan's scope, the waitlist, the welcome back.
if (planMoments[screen]) Object.assign((window as HarnessWindow).__answers!, planMoments[screen]);
if (screen === "plan-moments") window.sessionStorage.setItem("selestial.upgrade-from:company_visual", "/app/agents/sales");
// Plan & Usage: the team on a Launch plan, and the two confirmations a plan change opens (./app-fixture.ts planChangeScreens).
if (screen === "plan-team" || screen === "plan-upgrade" || screen === "plan-downgrade" || screen === "plan-topup") Object.assign((window as HarnessWindow).__answers!, planChangeScreens[screen]);
if (screen in moveDownScreens) Object.assign((window as HarnessWindow).__answers!, moveDownScreens[screen as keyof typeof moveDownScreens]);
if (screen.startsWith("plan-moves")) Object.assign((window as HarnessWindow).__answers!, { "earlyOffer:mine": { kind: "none" } });
// A new chat to Dispatch suggests questions about its own work.
if (screen === "chat" && params.get("to") === "dispatch") Object.assign((window as HarnessWindow).__answers!, { "chat:openers": ["Who can cover Lena Ortiz's visit tomorrow at 9:00 AM?", "Which of the 2 visits without a full crew should we fill first?", "Walk me through tomorrow's 6 visits."] });
if (screen === "settings-overview" && params.get("shows")) {
  const done = params.get("shows") === "done";
  Object.assign((window as HarnessWindow).__answers!, {
    "settings:business": { revision: 1, name: "Harbor Clean Co.", timezone: "America/Chicago", configured: true, serviceAreas: ["60601"], hours: [], services: [] },
    "operations:issues": { open: [], resolved: [] },
    "compliance:readiness": {
      operations: [
        done ? { key: "sms", state: "ready", label: "Texting is ready", blockers: [] } : { key: "sms", state: "blocked", label: "Texting isn't ready", blockers: [{ words: "Your texting registration is waiting for your business address." }] },
        { key: "email", state: "ready", label: "Email is ready", blockers: [] },
        done ? { key: "agents", state: "ready", label: "Agents are ready", blockers: [] } : { key: "agents", state: "attention", label: "Agents need attention", blockers: [{ words: "Dispatch is paused and sends nothing." }] },
      ],
    },
  });
}
// Settings as cards, and Plan & usage in each state a company's own plan can be in.
if (screen === "plan-tab") {
  const shown = params.get("shows");
  const sub = planMomentsData.account.subscription;
  const later = sub.periodEnd;
  const account = {
    ...planMomentsData.account, plan: "operate", credits: { granted: 5_000, used: 1_180, remaining: 3_820, nextResetAt: later },
    notices: [], invoices: [], syncedAt: later - 20 * 86_400_000, syncProblem: null, card: null, cardCheck: null, controls: { alertPercents: [80], autoTopUp: { enabled: false } },
    subscription: { ...sub, ...(shown === "ending" ? { endsAt: later } : shown === "overdue" ? { pastDue: true } : shown === "trial" ? { trialEndsAt: later } : {}) },
  };
  const base = { ...planMomentsData, env: "live", problem: null, rateCard: null, usage: [], recent: [], topUps: { packs: [], validity: "", consumption: "" }, pendingIntent: null, launchTrialDays: null, holidayOffer: null, operateOffer: null };
  Object.assign((window as HarnessWindow).__answers!, {
    "billing:planAndUsage": shown === "none" ? { ...base, plan: null, account: null, moves: [], moveDownBlocked: null } : shown === "launch" ? { ...base, account: { ...account, plan: "essentials" }, moves: [{ plan: "operate", when: "now" }], moveDownBlocked: null } : { ...base, plan: "operate", catalog: { ...planMomentsData.catalog, ...operateMoves.catalog }, account, moves: operateMoves.moves, moveDownBlocked: null },
    "earlyOffer:mine": shown === "none" ? { kind: "available", placesLeft: 4, places: 25, months: 12, monthlyCents: 19_900, fullCents: 34_900 } : { kind: "none" },
    "subscriptions:teamOnPlan": (planChangeScreens["plan-team"] as Record<string, unknown>)["subscriptions:teamOnPlan"],
    "enterprise:mine": null, "cancellation:status": null, "billingIntents:open": [],
  });
}
// Purchases paid on the provider's own page (./app-fixture.ts hostedScreens).
if (screen in hostedScreens) Object.assign((window as HarnessWindow).__answers!, hostedScreens[screen as keyof typeof hostedScreens]);
// Buy AI credits at each point a purchase can be in (./app-fixture.ts checkoutScreens).
if (screen.startsWith("checkout-") && screen in checkoutScreens) Object.assign((window as HarnessWindow).__answers!, checkoutScreens[screen as keyof typeof checkoutScreens]);
// The Inbox answers from its own made-up records (./inbox-fixture.ts).
Object.assign((window as HarnessWindow).__answers!, inboxAnswers());
// Performance answers from the Convex test backend's own answers (./performance-fixture.ts); Home's switch reads overview:landing.
const performanceVariant = (screen === "performance" ? (params.get("variant") ?? (params.get("role") === "manager" ? "manager" : "owner")) : "owner") as PerformanceVariant;
Object.assign((window as HarnessWindow).__answers!, performanceAnswers(performanceVariant));
if (performanceVariant === "owner") Object.assign((window as HarnessWindow).__answers!, { "performance:quoteFlow": { quoted: { cents: 1240000, count: 31 }, booked: { cents: 820000, count: 19 }, paid: { cents: 610000, count: 15 }, waiting: { cents: 280000, count: 6 }, period: { label: "Nov 1–30", from: 0, to: 0, partial: false }, complete: true } });
// A visit's detail while Dispatch is waiting on an answer: the live run (components/app/live-run.tsx), on its own.

// Prospector's campaign screens answer from the test backend's own answers at each stage
// (tests/fixtures/prospectorScreens.json, written by convex/prospectorCampaigns.test.ts with PROSPECTOR_SCREENS_OUT).
const PROSPECTOR_STAGES: Record<string, keyof typeof prospectorAnswers> = { "prospector-first": "first", "prospector-hours": "hours", "prospector-which": "setup", "prospector-review": "review", "prospector-running": "running", "prospector-results": "results", "prospector-visit": "visit", "prospector-manage": "manage" };
if (PROSPECTOR_STAGES[screen]) Object.assign((window as HarnessWindow).__answers!, prospectorAnswers[PROSPECTOR_STAGES[screen]] as Record<string, unknown>);
// Calls, visits, the home and the Playbook, as the test backend answered them (convex/prospectorTouches.test.ts with
// PROSPECTOR_TOUCHES_OUT). `prospector-replies` is the running campaign with replies put in by hand, to draw them.
if (screen.startsWith("prospector-")) {
  const { prepared, later, first } = touchAnswers as unknown as { first: Record<string, unknown>; later: Record<string, unknown>; prepared: Record<string, unknown> };
  const answers = (window as HarnessWindow).__answers!;
  if (!["prospector-first"].includes(screen)) Object.assign(answers, first);
  if (screen === "prospector-today" || screen === "prospector-replies" || screen === "prospector-conversations") Object.assign(answers, prospectorAnswers.results as Record<string, unknown>);
  if (screen === "prospector-compose") Object.assign(answers, prospectorAnswers.review as Record<string, unknown>);
  if (screen === "prospector-new") {
    const setup = prospectorAnswers.setup as Record<string, unknown>;
    Object.assign(answers, setup, { "prospectorCampaigns:drafts": { emails: [], preview: null }, "prospectorCampaigns:audience": { ...(setup["prospectorCampaigns:audience"] as object), chosen: 0, counts: { ready: 0, needs_research: 0, duplicate: 0, excluded: 0, unverifiable: 0 }, rows: [] } });
  }
  if (screen === "prospector-call") answers["prospectorTouches:prepare"] = prepared.call;
  if (screen === "prospector-call-quiet") answers["prospectorTouches:prepare"] = prepared.callQuiet;
  if (screen === "prospector-door") answers["prospectorTouches:prepare"] = prepared.visit;
  // Before the Owner has confirmed: the same answers, saved as a draft.
  if (screen === "prospector-setup") answers["prospector:onboarding"] = { ...(first["prospector:onboarding"] as object), status: "draft" };
  if (screen === "prospector-visits-later") Object.assign(answers, later);
  if (screen === "prospector-nobody") Object.assign(answers, { "prospectorTouches:calls": { ...(first["prospectorTouches:calls"] as object), today: [], more: [], later: [], past: [], never: [], noNumber: 3 } });
  // What the watches found, made up here (spotted.tsx): running, and before any is turned on.
  answers["prospectorWatches:view"] = spottedAnswer(touchAnswers.recordedAt, screen === "prospector-spotted");
  if (screen === "prospector-replies" || screen === "prospector-conversations") {
    const campaign = structuredClone(answers["prospectorCampaigns:campaign"]) as { name: string; results: { key: string; count: number; records: { organizationId: string; name: string; at: number; detail: string }[] }[] };
    const at = touchAnswers.recordedAt;
    const people = [["law", "Rivergate Law", "Sam Doyle", "office", "What would weekly cost?", "prospector", "replied", "Replied"], ["dental", "Brightside Dental", "Pat Lee", "dental", "Can you come Thursday?", "sales", "handed_off", "With Sales"], ["shop", "Corner Market", "Leo Marsh", "retail", "Not right now, thanks.", "prospector", "finished", "Not now"]] as const;
    for (const row of campaign.results) {
      if (row.key === "enrolled" || row.key === "first_sent") row.count = 24;
      if (row.key === "follow_ups_sent") row.count = 11;
      if (row.key === "replies") Object.assign(row, { count: 3, records: people.map(([id, name]) => ({ organizationId: id, name, at, detail: "Re: Office cleaning" })) });
      if (row.key === "walkthrough_requests") row.count = 2;
    }
    Object.assign(answers, { "prospectorCampaigns:campaign": campaign, "prospectorAccounts:conversations": { started: true, rows: people.map(([id, organization, contact, target, excerpt, owner, stage, stageWords]) => ({ id: `m-${id}`, organizationId: id, organization, target, contact, from: null, at, category: "pricing", categoryWords: "Wants pricing", excerpt, stage, stageWords, owner, what: null, waitingForYou: false })) } });
  }
}
// Commercial cleaning, from the walkthrough to the contract, as the test backend answered it
// (tests/fixtures/commercialScreens.json, written by convex/commercial.test.ts with COMMERCIAL_SCREENS_OUT).
const COMMERCIAL_STAGES: Record<string, "walkthrough" | "proposal" | "client" | "contract"> = { "commercial-walkthrough": "walkthrough", "commercial-proposal": "proposal", "commercial-launch": "proposal", "commercial-client": "client", "commercial-contract": "contract" };
// Marketing's own pages, made up here (./marketing-fixture.ts).
if (screen.startsWith("marketing-")) Object.assign((window as HarnessWindow).__answers!, marketingAnswers(Date.UTC(2026, 11, 14, 15, 0), screen));
if (screen.startsWith("marketing-meta-")) Object.assign((window as HarnessWindow).__answers!, metaAnswers(Date.UTC(2026, 11, 14, 15, 0), screen.slice("marketing-meta-".length) as MetaScene));
// One customer opened from the board: record addresses only take ids shaped like real ones.
if (screen === "sales-customer" || screen === "sales-deal") {
  const list = (window as HarnessWindow).__answers!["pipeline:list"] as { opportunities: { _id: string; agent: boolean }[] };
  const [first, ...rest] = list.opportunities;
  (window as HarnessWindow).__answers!["pipeline:list"] = { ...list, opportunities: [{ ...first, _id: "opp00000001", agent: screen === "sales-customer" }, ...rest] };
}
if (screen === "booking-steps") {
  const sample = bookingData();
  sample["sales:draft"].draft.body.schedule = { ...sample["sales:draft"].draft.body.schedule, date: "2026-12-16" } as never;
  Object.assign((window as HarnessWindow).__answers!, sample, { "sales:price": { ...sample["sales:price"], startsAt: Date.UTC(2026, 11, 16, 15) } });
}
if (COMMERCIAL_STAGES[screen]) Object.assign((window as HarnessWindow).__answers!, commercialAnswers[COMMERCIAL_STAGES[screen]] as Record<string, unknown>);
if (screen === "commercial-launch") Object.assign((window as HarnessWindow).__answers!, { "commercialBids:list": { allowed: false, why: "Commercial bid estimates isn't part of the Launch plan.", appliedId: null, visitsPerWeek: 3, walkthrough: null, bids: [] }, "sales:draft": { ...commercialAnswers.proposal["sales:draft"], commercial: { scope: false, bids: true } } });
/** The recorded board with more buildings on it, made up here: a full week, a place asked for, two still open, a second shift in a day. */
function buildingsWeek(board: { days: string[]; rows: { week: object[] }[] }) {
  const [north, harbor] = board.rows;
  const at = (day: number, hour: number) => Date.parse(`${board.days[day]}T00:00:00-06:00`) + hour * 3_600_000;
  const shift = (day: number, from: number, to: number, who: string, required = 0) => {
    const people = who.split(",").filter(Boolean).map((name) => ({ cleanerId: name, name: name.replace("?", ""), stage: name.endsWith("?") ? "offered" : "accepted" }));
    const on = people.filter((row) => row.stage === "accepted").length;
    const places = Math.max(required, people.length);
    return { jobId: `${who}${day}${from}`, date: board.days[day], startsAt: at(day, from), endsAt: at(day, to), required: places, open: places - on, offersOut: people.length - on, people };
  };
  const building = (from: object, name: string, id: string, week: ReturnType<typeof shift>[]) => {
    const short = week.filter((row) => row.open > row.offersOut);
    return { ...from, name, propertyId: id, week, shifts: week.length, covered: week.filter((row) => row.open === 0).length, waiting: week.filter((row) => row.open > 0 && row.open <= row.offersOut).length, short: short.length, firstShort: short[0]?.startsAt ?? null, next: week[0] ? { startsAt: week[0].startsAt, endsAt: week[0].endsAt } : null };
  };
  return {
    ...board,
    rows: [
      building(north, "Northwind HQ", "b1", [shift(0, 18, 20, "Lena Voss,Rosa Mendez"), shift(1, 18, 20, "Lena Voss", 2), shift(2, 18, 20, "Lena Voss,Rosa Mendez"), shift(4, 18, 20.67, "", 2)]),
      building(harbor, "Harbor Clinic", "b2", [shift(0, 19, 22, "Rosa Mendez,Ana Ruiz"), shift(2, 19, 22, "Rosa Mendez,Ana Ruiz"), shift(4, 19, 22, "Rosa Mendez,Mia Kerr?")]),
      building(harbor, "Pulse Gym", "b3", [0, 1, 2, 3].map((day) => shift(day, 21, 24, "Bea Thompson"))),
      building(harbor, "First Mutual", "b4", [shift(1, 18.5, 21, "Mia Kerr"), shift(3, 6, 8, "Mia Kerr"), shift(3, 18.5, 21, "Mia Kerr"), shift(5, 9, 12, "Mia Kerr")]),
      building(harbor, "Lakeside School District Office", "b5", [0, 1, 2, 3, 4].map((day) => shift(day, 24, 28, "Jo Park"))),
    ],
  };
}

// Buildings, from convex/commercialFacilities.test.ts with FACILITY_SCREENS_OUT.
if (screen.startsWith("commercial-building")) Object.assign((window as HarnessWindow).__answers!, facilityAnswers as Record<string, unknown>);
// A contract's money, report, renewal and inspections, from convex/commercialMoney.test.ts with CONTRACT_SCREENS_OUT.
if (screen === "commercial-money" || screen === "commercial-contracts") Object.assign((window as HarnessWindow).__answers!, contractAnswers as Record<string, unknown>);
if (screen === "commercial-building") {
  Object.assign((window as HarnessWindow).__answers!, { "commercialInspections:forProperty": contractAnswers["commercialInspections:forProperty"], "commercialInspections:forJob": contractAnswers["commercialInspections:forJob"] });
  // The contract behind it, so its tasks and calendar are the ones the contract test recorded.
  const answers = (window as HarnessWindow).__answers!;
  Object.assign(answers, commercialAnswers.contract);
  Object.assign(answers, { "commercialFacilities:view": { ...facilityAnswers["commercialFacilities:view"], contract: { setupId: commercialAnswers.setupId, siteKey: "hq", title: "Nightly cleaning, Northwind HQ", status: "active" } } });
}
if (screen === "commercial-buildings") Object.assign((window as HarnessWindow).__answers!, { "commercialFacilities:board": buildingsWeek(facilityAnswers["commercialFacilities:board"] as never) });
// Branches and the Supervisor's workspace, from convex/branches.test.ts with BRANCH_SCREENS_OUT.
if (screen.startsWith("branch-")) Object.assign((window as HarnessWindow).__answers!, branchAnswers as Record<string, unknown>, screen.startsWith("branch-supervisor") ? branchAnswers.supervisor : {});
// Expand's unreleased commercial screens, from convex/commercialExpand.test.ts with EXPAND_SCREENS_OUT.
if (screen.startsWith("expand-")) {
  const base = screen === "expand-commitments" ? contractAnswers : screen === "expand-site" || screen === "expand-portal-access" ? facilityAnswers : {};
  Object.assign((window as HarnessWindow).__answers!, base, expandAnswers as Record<string, unknown>, { "commercialSupplies:forPlace": expandAnswers.places[screen === "expand-site" ? "place:hq" : "place:store"] });
}
if (screen === "commercial-building-launch") Object.assign((window as HarnessWindow).__answers!, { "commercialFacilities:view": { allowed: false, why: "Building crews and shift coverage isn't part of the Launch plan." } });
const prospectorCampaign = (prospectorAnswers.running as { id: string }).id;
// Prospector's overview behind the real agent gate (components/app/billing/entitlements.tsx), as an Operate company
// that has it: the band above the page title, the readiness and knowledge cards under it, in the page's column.
if (screen === "prospector-overview") {
  const operate = planScreens.operate as { agents: { agent: string; state: string }[] };
  Object.assign((window as HarnessWindow).__answers!, prospectorAnswers.results as Record<string, unknown>, {
    "billing:entitlements": { ...operate, agents: operate.agents.map((row) => (row.agent === "prospector" ? { ...row, state: "included" } : row)) },
    "agentReadiness:forAgent": {
      agent: "prospector",
      name: "Prospector",
      status: "ready",
      headline: "Prospector is ready. Every action on its list can run.",
      checks: [{ key: "plan", label: "On your plan", state: "ok", words: "Operate includes Prospector.", action: null }],
      canNow: ["Find commercial accounts", "Research each account and its people", "Send first emails you approved"],
      blockers: [],
    },
    "agentOutcomes:recent": [],
  });
}

const LIVE_RUN = [["gap", "Jo called out", "Thursday, 9:00 AM at Oak Street", "done"], ["rank", "Checked who’s free", "Three cleaners can make it", "done"], ["offer", "Waiting for Priya", "She has until 6:35 PM. Then Dispatch asks Ana.", "waiting"], ["covered", "Someone accepts", "", "todo"], ["tell", "You get a note", "", "todo"]].map(([key, label, detail, state]) => ({ key, label, detail, state }));
const role = (params.get("role") ?? "owner") as Role;
if (params.get("theme") === "dark") document.documentElement.classList.add("dark");

/** Shared controls on one page: a dense toolbar, a form and a dialog, to check heights, edges and text in both themes. */
function Controls() {
  const [open, setOpen] = useState(params.get("dialog") === "1");
  const [sort, setSort] = useState("name");
  return (
    <div className="grid gap-6">
      <PageHeader title="Controls" lead="A toolbar, a form and a dialog drawn with the shared controls." actions={<><Button variant="outline">Export</Button><Button variant="primary" onClick={() => setOpen(true)}>Add client</Button></>} />
      <section className="grid gap-3 rounded-xl border border-border bg-card p-4" aria-label="Dense toolbar">
        <div className="flex flex-wrap items-center gap-2" data-row="compact">
          <SearchInput placeholder="Search clients" className="w-64" />
          <Select density="compact" value={sort} onValueChange={(next) => setSort(next ?? "name")} options={[{ value: "name", label: "Name A–Z" }, { value: "newest", label: "Newest first" }]} aria-label="Sort" className="w-40" />
          <Button variant="outline" size="sm">Filters</Button>
          <Button variant="ghost" size="sm">Reset</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-row="default">
          <Input placeholder="Default input" className="w-64" />
          <Select value={sort} onValueChange={(next) => setSort(next ?? "name")} options={[{ value: "name", label: "Name A–Z" }, { value: "newest", label: "Newest first" }]} aria-label="Sort default" className="w-40" />
          <Button variant="outline">Outline</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="primary">Primary</Button>
          <Button variant="destructive-outline">Remove</Button>
        </div>
      </section>
      <section className="grid max-w-2xl gap-4 rounded-xl border border-border bg-card p-5" aria-label="Form">
        <h2 className="font-heading text-lg text-strong">Client details</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" hint="As it appears on invoices."><Input defaultValue="Hannah Morales" /></Field>
          <Field label="Email" error="Enter an email address like name@example.com."><Input defaultValue="hannah@" aria-invalid /></Field>
          <Field label="Phone"><Input placeholder="(312) 555-0100" /></Field>
          <Field label="Start date"><Input type="date" defaultValue="2026-12-17" /></Field>
          <Field label="Disabled"><Input disabled defaultValue="Read only" /></Field>
        </div>
        <p className="text-sm text-muted-foreground">Supporting detail sits under the fields in the secondary tone.</p>
        <p className="text-xs text-muted-foreground">Small supporting detail · 8 min ago</p>
      </section>
      <Modal open={open} onClose={() => setOpen(false)} title="Add a client" description="Who they are, how to reach them and, if you know it, the first property.">
        <div className="grid gap-4">
          <Field label="Name"><Input autoFocus defaultValue="" placeholder="Full name" /></Field>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary">Save client</Button></div>
        </div>
      </Modal>
    </div>
  );
}

/** The upgrade dialog as an agent card opens it: for Retention, on Launch. */
function UpgradeDialogScreen() {
  const open = useUpgrade();
  useEffect(() => {
    const retention = planScreens.launch.agents.find((row) => row.agent === "retention");
    if (retention) open(retention as never);
  }, [open]);
  return <OverviewScreen />;
}

/** Sales's home as its address opens it, without the chat. */
/** Marketing's home as its address shows it, without the chat that sits in the middle of it. */
function MarketingHomeAlone() {
  return <MarketingHome overview={marketingAnswers(Date.UTC(2026, 11, 14, 15, 0), screen)["marketing:overview"] as never} canWork />;
}

function SalesHomeAlone() {
  const answers = salesAnswers(Date.UTC(2026, 11, 14, 15, 0));
  return <SalesHome overview={answers["salesInquiries:overview"] as never} readiness={answers["salesInquiries:readiness"] as never} now={Date.UTC(2026, 11, 14, 15, 0)} onOpen={() => undefined} />;
}

/** A locked agent's earlier records, opened from its locked page the way a person would. */
function ReadOnlyScreen() {
  useEffect(() => {
    const view = [...document.querySelectorAll("button")].find((button) => button.textContent?.startsWith("View records from before"));
    view?.click();
  }, []);
  return (
    <AgentLockGate>
      <QualityPlaybookScreen />
    </AgentLockGate>
  );
}

/** Opens the limit paywall as a refused add would (src/lib/app/plan-limit.ts). */
function LimitPopupScreen() {
  useEffect(() => {
    const detail = { what: "active cleaners", used: 5, limit: 5, plan: "Launch", message: "You’ve reached your current allowance of five active cleaners on Launch. Operate allows up to 25." };
    const timer = window.setTimeout(() => window.dispatchEvent(new CustomEvent("selestial:plan-limit", { detail })), 50);
    return () => window.clearTimeout(timer);
  }, []);
  return <PageHeader title="Cleaners" lead="Your team, their availability and their documents." />;
}

/** The plan moments together: the welcome after an upgrade, the plan card with its aura, and the early-user price. */
function PlanMomentsScreen() {
  return (
    <div className="grid max-w-4xl gap-5">
      <PageHeader title="Plan & usage" />
      <ContinueAfterUpgrade />
      <CurrentPlan data={planMomentsData as never} onIntent={() => undefined} />
      <EarlyOfferNote offer={{ kind: "available", placesLeft: 4, places: 25, months: 12, monthlyCents: 19_900, fullCents: 34_900 } as never} />
    </div>
  );
}

const recruiterFree = { eligibility: "eligible", regular: true, terms: { freeCredits: 150, firstMonthCents: 39_00, monthlyCents: 49_00, credits: 500 } };

const controlRow = (agent: string, responsibility: string, levels: { execute: number; execute_and_report: number; propose: number; off: number }) => ({
  agent, responsibility, levels, paused: false, plan: { ok: true, words: "" }, setupRequired: 0, limitReached: 0, unavailable: 0, awaitingApproval: 1,
  work: { open: 3, waiting: 1, withPerson: 0 }, next: { title: "Follow up with Priya Shah", dueAt: Date.UTC(2026, 11, 19, 15) }, lastResult: null, playbook: `/app/agents/${agent}/playbook`,
});

/** The agent-card art in the workspace: an agent's profile header, Agent Controls rows, and an all-clear empty state. */
function AgentArtScreen() {
  return (
    <div className="grid max-w-4xl gap-5">
      {(["sales", "dispatch"] as const).map((agent) => (
        <AgentProfileHeader key={agent} agent={agent} title={agent === "sales" ? "Sales" : "Dispatch"} lead={agent === "sales" ? "Answers inquiries, prepares quotes and follows up." : "Offers open visits and covers call-outs."} actions={<Button variant="outline" size="sm">Operations</Button>}>
          <AgentFacts agent={agent} />
        </AgentProfileHeader>
      ))}
      <ul className="grid gap-3">
        <AgentSummary agent={controlRow("sales", "Answers inquiries, prepares quotes and follows up.", { execute: 2, execute_and_report: 3, propose: 4, off: 0 }) as never} owner busy={false} onTogglePause={() => undefined}><p className="text-sm">Actions</p></AgentSummary>
        <AgentSummary agent={controlRow("dispatch", "Offers open visits and covers call-outs.", { execute: 1, execute_and_report: 2, propose: 5, off: 1 }) as never} owner busy={false} onTogglePause={() => undefined}><p className="text-sm">Actions</p></AgentSummary>
        <AgentSummary agent={controlRow("recruiter", "Screens applicants and books interviews.", { execute: 0, execute_and_report: 2, propose: 6, off: 0 }) as never} owner busy={false} onTogglePause={() => undefined}><p className="text-sm">Actions</p></AgentSummary>
      </ul>
      <NoDecisions />
    </div>
  );
}

// Clients, as the test backend answered them (./clients-fixture.ts).
if (screen.startsWith("client")) Object.assign((window as HarnessWindow).__answers!, clientAnswers(role, params));
// Agreements, as the test backend answered them (./agreements-fixture.ts).
if (screen.startsWith("agreement")) Object.assign((window as HarnessWindow).__answers!, agreementAnswers(role, params), { "sign:view": signingAnswer(params) });
const inAgreements = (page: React.ReactNode) => <AgreementsLayout>{page}</AgreementsLayout>;
const SCREENS: Record<string, () => React.ReactNode> = {
  "agreements": () => inAgreements(<AgreementsOverview />),
  "agreements-list": () => inAgreements(<Library preset={(params.get("preset") ?? "all") as Preset} />),
  "agreements-new": () => inAgreements(<NewAgreement />),
  "agreements-templates": () => inAgreements(<Templates />),
  "agreements-template": () => inAgreements(<TemplateEditor templateId={agreementTemplates[(params.get("which") ?? "homes") as "homes"]} />),
  "agreements-one": () => inAgreements(<AgreementDetail agreementId={agreementIds[params.get("who") ?? "priya"]} />),
  "agreements-client": () => <DocumentsTab profile={{ id: "customer_visual", name: "Hannah Morales" } as never} />,
  "retention-home": () => <AgentWorkspace agent="retention">{null}</AgentWorkspace>,
  "retention-clear": () => <AgentWorkspace agent="retention">{null}</AgentWorkspace>,
  "retention-operations": () => <RetentionOverviewScreen />,
  "retention-attention": () => <RetentionAttentionScreen />,
  "retention-recovery": () => <RetentionRecoveryScreen />,
  "retention-plans": () => <RetentionContinuityScreen />,
  "retention-back": () => <RetentionReengagementScreen />,
  "agent-home": () => <AgentWorkspace agent="dispatch">{null}</AgentWorkspace>,
  "agent-art": () => <AgentArtScreen />,
  "plan-compare": () => (
    <div className="grid max-w-5xl gap-4">
      <PageHeader title="Plan & usage" />
      <Comparison catalog={planMomentsData.catalog as never} current={"essentials" as never} canBuy trialDays={null} holiday={false} free={false} />
    </div>
  ),
  "spot-places": () => (
    <div className="grid max-w-4xl gap-4 sm:grid-cols-2">
      <EmptyState art="knowledge" title="Start your company's knowledge" detail="Add what your agents should know: your services, policies and how you work." />
      <EmptyState art="pricing" title="No services yet" detail="Once one is published, you'll see its scope and prices here." />
      <EmptyState art="standard" title="No standard yet" detail="Until a company standard is published, visits are reviewed against the basics." />
      <EmptyState art="messages" title="No messages yet" detail="Texts and emails to and from this client appear here in order." />
      <EmptyState art="chart" title="Nothing can be measured for this week yet." detail="Performance says what each measure needs." />
      <EmptyState art="calendar" title="Nobody is free then" detail="No active cleaner has given hours for that whole window." />
    </div>
  ),
  spots: () => (
    <ul className="grid max-w-4xl grid-cols-2 gap-4 sm:grid-cols-4">
      {Object.entries(SPOT_ART).map(([name, Art]) => (
        <li key={name} className="grid justify-items-center gap-2 rounded-2xl border border-border bg-card p-4">
          <Art className="size-32" />
          <span className="text-xs text-muted-foreground">{name}</span>
        </li>
      ))}
    </ul>
  ),
  recovery: () => <Recovery workspace error={Object.assign(new Error("Failed to fetch"), { reference: "SEL-7Q2K" })} retry={() => undefined} />,
  "recovery-missing": () => <Recovery workspace error={{ data: { code: "not_found" } }} retry={() => undefined} />,
  "home-launch": () => <OverviewScreen />,
  "waitlist-joined": () => <AgentLockGate><p>Quality</p></AgentLockGate>,
  "plan-moments": () => <PlanMomentsScreen />,
  "plan-tab": () => <SettingsLayout><SectionPage id="billing"><PlanBilling /></SectionPage></SettingsLayout>,
  "settings-overview": () => <SettingsLayout><SettingsOverview /></SettingsLayout>,
  "limit-popup": () => <LimitPopupScreen />,
  "notices-empty": () => <div className="-mx-4 grid gap-3 sm:-mx-6"><PlanScopeNotice pathname="/app/clients" /><CreditsNotice pathname="/app/clients" /><div className="px-4 sm:px-6"><PageHeader title="Clients" /></div></div>,
  "notices-low": () => <div className="-mx-4 grid gap-3 sm:-mx-6"><CreditsNotice pathname="/app" /><div className="grid max-w-xl gap-3 px-4 sm:px-6"><PageHeader title="Recruiter" /><FreeUpgrade state={recruiterFree as never} owner busy={false} onStart={() => undefined} onStartRegular={() => undefined} /></div></div>,
  "locked-upgrade": () => <AgentLockGate><p>Retention</p></AgentLockGate>,
  "locked-waitlist": () => <AgentLockGate><p>Quality</p></AgentLockGate>,
  "locked-coming-soon": () => <AgentLockGate><PageHeader title="Prospector" lead="Its earlier records." /></AgentLockGate>,
  "locked-needs-plan": () => <AgentLockGate><p>Sales</p></AgentLockGate>,
  "upgrade-dialog": () => <UpgradeDialogScreen />,
  "read-only": () => <ReadOnlyScreen />,
  "plan-team": () => <div className="grid max-w-3xl gap-4"><PageHeader title="Plan & usage" /><TeamOnPlan onIntent={() => undefined} /></div>,
  "plan-upgrade": () => <div className="grid max-w-xl gap-4"><PageHeader title="Plan & usage" /><IntentDialog intentId={"intent_upgrade" as never} onClose={() => undefined} openedByClick={false} /></div>,
  "plan-downgrade": () => <div className="grid max-w-xl gap-4"><PageHeader title="Plan & usage" /><IntentDialog intentId={"intent_downgrade" as never} onClose={() => undefined} openedByClick={false} /></div>,
  "plan-topup": () => <div className="grid max-w-xl gap-4"><PageHeader title="Plan & usage" /><IntentDialog intentId={"intent_topup" as never} onClose={() => undefined} openedByClick={false} /></div>,
  ...Object.fromEntries(
    ["hosted-review", "hosted-review-no-card", "hosted-review-trial", "hosted-card-needed", "hosted-checking-card", "hosted-page-open", "hosted-funds-review"].map((name) => [name, () => <div className="grid max-w-xl gap-4"><PageHeader title="Plan & usage" /><IntentDialog intentId={"intent_upgrade" as never} onClose={() => undefined} openedByClick={false} /></div>]),
  ),
  ...Object.fromEntries(
    ["hosted-back-open", "hosted-back-paid", "hosted-back-support", "hosted-back-done", "hosted-back-trial", "hosted-back-trial-starting", "hosted-back-closed", "hosted-back-declined"].map((name) => [name, () => <div className="grid max-w-3xl gap-4"><PageHeader title="Plan & usage" /><PaymentReturn purchase="intent0upgrade" /></div>]),
  ),
  ...Object.fromEntries(["hosted-credits", "hosted-credits-open"].map((name) => [name, () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>])),
  ...Object.fromEntries(["plan-move-scheduled", "plan-move-early"].map((name) => [name, () => <div className="grid max-w-xl gap-4"><PageHeader title="Plan & usage" /><IntentDialog intentId={"intent_downgrade" as never} onClose={() => undefined} openedByClick={false} /></div>])),
  ...Object.fromEntries(
    [["plan-moves", null], ["plan-moves-blocked", "A plan change is already scheduled. Keep your current plan first, then choose another."]].map(([name, blocked]) => [name, () => <div className="grid gap-4"><PageHeader title="Plan & usage" /><Comparison catalog={{ ...planMomentsData.catalog, ...operateMoves.catalog } as never} current="operate" canBuy trialDays={null} holiday={false} free={false} moves={operateMoves.moves as never} moveDownBlocked={blocked} renewsAt={operateMoves.renewsAt} /></div>]),
  ),
  "checkout-ready": () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>,
  "checkout-preparing": () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>,
  "checkout-no-card": () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>,
  "checkout-processing": () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>,
  "checkout-bank": () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>,
  "checkout-checking": () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>,
  "checkout-paid": () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>,
  "checkout-done": () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>,
  "checkout-failed": () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>,
  "checkout-form-choice": () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>,
  "checkout-form": () => <div className="grid max-w-xl gap-4"><PageHeader title="AI credits" /><CreditCheckout intentId={"intent_topup" as never} onClose={() => undefined} /></div>,
  "staff-access": () => <div className="grid max-w-3xl gap-4"><PageHeader title="Harbor Clean Co." lead="Staff › Finance" /><EffectiveAccess companyId={"company_visual" as never} /></div>,
  home: () => <HomeScreen />,
  "commercial-proposal": () => <SalesWorkspace draftId={commercialAnswers.draftId as never} />,
  "commercial-launch": () => <SalesWorkspace draftId={commercialAnswers.draftId as never} />,
  "commercial-money": () => <SetupDetail setupId={contractAnswers.setupId as never} />,
  "commercial-contracts": () => <ContractsScreen />,
  "branch-settings": () => <PeopleAccess />,
  "branch-client": () => <ClientProfileScreen customerId={facilityAnswers.customerId} tab="details" propertyId={null} />,
  "expand-supplies": () => <SuppliesScreen />,
  "expand-portfolio": () => <PortfolioScreen />,
  "expand-commitments": () => <SetupDetail setupId={contractAnswers.setupId as never} />,
  "expand-site": () => <ClientProfileScreen customerId={facilityAnswers.customerId} tab="properties" propertyId={facilityAnswers.propertyId} />,
  "expand-portal-access": () => <ClientProfileScreen customerId={facilityAnswers.customerId} tab="details" propertyId={null} />,
  "commercial-buildings": () => <BuildingsScreen />,
  "commercial-building": () => <ClientProfileScreen customerId={facilityAnswers.customerId} tab="properties" propertyId={facilityAnswers.propertyId} />,
  "commercial-building-launch": () => <ClientProfileScreen customerId={facilityAnswers.customerId} tab="properties" propertyId={facilityAnswers.propertyId} />,
  "commercial-contract": () => <SetupDetail setupId={commercialAnswers.setupId as never} />,
  "prospector-first": () => <ProspectorHome />,
  "prospector-today": () => <ProspectorHome />,
  "prospector-compose": () => <CampaignScreen id={prospectorCampaign as never} />,
  "prospector-new": () => <CampaignScreen id={prospectorCampaign as never} />,
  "prospector-replies": () => <CampaignScreen id={prospectorCampaign as never} />,
  "prospector-calls": () => <ProspectorAccountsScreen />,
  "prospector-nobody": () => <ProspectorAccountsScreen />,
  "prospector-call": () => <ProspectorAccountsScreen />,
  "prospector-call-quiet": () => <ProspectorAccountsScreen />,
  "prospector-visits": () => <ProspectorAccountsScreen />,
  "prospector-visits-later": () => <ProspectorAccountsScreen />,
  "prospector-door": () => <ProspectorAccountsScreen />,
  "prospector-accounts": () => <ProspectorAccountsScreen />,
  "prospector-spotted": () => <ProspectorAccountsScreen />,
  "prospector-spotted-new": () => <ProspectorAccountsScreen />,
  "prospector-conversations": () => <ProspectorConversationsScreen />,
  "prospector-playbook": () => <ProspectorStrategyScreen />,
  "prospector-setup": () => <ProspectorStrategyScreen />,
  "prospector-hours": () => <WalkthroughHoursScreen />,
  "prospector-which": () => <CampaignScreen id={prospectorCampaign as never} />,
  "prospector-review": () => <CampaignScreen id={prospectorCampaign as never} />,
  "prospector-running": () => <CampaignScreen id={prospectorCampaign as never} />,
  "prospector-results": () => <ProspectorHome />,
  "prospector-overview": () => <AgentLockGate><ProspectorHome /></AgentLockGate>,
  "prospector-guide": () => <ProspectorGuide />,
  performance: () => <PerformanceScreen />,
  approvals: () => <DecisionsScreen />,
  // The visits table and its switch as the Operations department's schedule tool draws it (screens/department.tsx).
  "schedule-lanes": () => <DispatchScheduleScreen />,
  "schedule-board": () => <ScheduleBoard initial="tomorrow" />,
  integrations: () => <IntegrationsScreen />,
  chat: () => (
    <ChatFrame>
      <NewChat />
    </ChatFrame>
  ),
  pipeline: () => <PipelineScreen />,
  "dispatch-board": () => <DispatchBoardScreen />,
  "recruiter-applicants": () => <ApplicantsScreen />,
  "sales-quotes": () => <QuotesProposalsScreen />,
  cleaners: () => <CleanersScreen />,
  "cleaners-onboarding": () => <OnboardingHome />,
  calendar: () => <CalendarScreen />,
  finance: () => <FinanceScreen />,
  "recruiter-interviews": () => <InterviewsScreen />,
  "settings-notifications": () => (
    <SettingsLayout>
      <SectionPage id="notifications">
        <NotificationPreferences />
      </SectionPage>
    </SettingsLayout>
  ),
  "settings-activity": () => (
    <SettingsLayout>
      <SectionPage id="activity">
        <ActivityLog />
      </SectionPage>
    </SettingsLayout>
  ),
  "settings-assistants": () => {
    // `?variant=`: an invited company with nothing connected (new), one not invited (closed), one the Owner stopped, or one where
    // assistants can also connect by signing in and Managers may (signin).
    const variant = new URLSearchParams(window.location.search).get("variant");
    const answers = (window as Window & { __answers?: Record<string, unknown> }).__answers;
    const full = answers?.["mcpAccess:overview"] as Record<string, unknown> | undefined;
    if (answers && full && variant && !full.variant) answers["mcpAccess:overview"] = { ...full, variant, ...(variant === "stopped" ? {} : variant === "signin" ? { signIn: true, managersAllowed: true } : { access: [], activity: [] }), blocked: variant === "closed" ? "not_open" : variant === "stopped" ? "stopped" : null };
    return (
      <SettingsLayout>
        <SectionPage id="assistants">
          <AssistantsSettings />
        </SectionPage>
      </SettingsLayout>
    );
  },
  "quality-reviews": () => <QualityReviewsScreen />,
  "quality-cases": () => <QualityCasesScreen />,
  "quality-corrections": () => <QualityCorrectionsScreen />,
  "quality-standards": () => <QualityStandardsScreen />,
  "quality-insights": () => <QualityInsightsScreen />,
  "care-requests": () => <CareRequestsScreen />,
  "care-follow-ups": () => <CareFollowUpsScreen />,
  inbox: () => <ConversationsScreen />,
  "booking-forms": () => <BookingFormsHome />,
  "booking-builder": () => <ExperienceBuilder experienceId={"experience_1" as never} />,
  clients: () => <ClientsScreen />,
  "clients-all": () => <EveryoneScreen />,
  "client-new": () => <NewClientScreen />,
  // One client: `who` whose page, `part` which part of it (services, conversations, documents, billing, properties, details).
  "client-profile": () => {
    const who = clientIds[params.get("who") ?? "hannah"];
    const part = (params.get("part") ?? "overview") as TabId;
    const places = (clientAnswers(role, params)["clients:profile"] as (args: object) => { properties: { id: string }[] })({ customerId: who }).properties;
    return <ClientProfileScreen customerId={who} tab={part} propertyId={part === "properties" && !params.get("list") ? (places[0]?.id ?? null) : null} />;
  },
  "cleaner-profile": () => <CleanerProfileScreen cleanerId="cleaner_jo" section={(params.get("section") ?? "overview") as "overview"} />,
  controls: () => <Controls />,
  // The drawings with little to show yet (docs/design-system/06-threads.md): a finished run, a client's first weeks, a period with no quotes.
  "quiet-drawings": () => {
    const at = Date.UTC(2026, 11, 14, 15);
    const none = { cents: 0, count: 0 };
    const year = { from: at - 365 * 86_400_000, to: at, capped: false, breaks: [] };
    return (
      <div className="grid gap-6">
        <div className="mx-auto w-full max-w-md rounded-2xl border border-border bg-card p-5"><LiveRun steps={LIVE_RUN.map((step) => ({ ...step, state: "done" })) as never} /></div>
        <div className="rounded-2xl border border-border bg-card p-5"><YearLine who="Dana" timezone="America/Chicago" year={{ ...year, visits: [], nextAt: at + 3 * 86_400_000 }} /></div>
        <div className="rounded-2xl border border-border bg-card p-5"><YearLine who="Dana" timezone="America/Chicago" year={{ ...year, visits: [at - 20 * 86_400_000, at - 6 * 86_400_000], nextAt: null }} /></div>
        <MoneyBand flow={{ quoted: none, booked: none, paid: none, waiting: none, period: { label: "Dec 1–14" } as never, complete: true }} />
      </div>
    );
  },
  "live-run": () => <div className="mx-auto w-full max-w-md rounded-2xl border border-border bg-card p-5"><LiveRun steps={LIVE_RUN as never} /></div>,
  run: () => <RunDetail runId={"run_1" as never} />,
  "sales-customer": () => <PipelineScreen />,
  "sales-deal": () => <PipelineScreen />,
  "booking-steps": () => <SalesWorkspace draftId={bookingDraftId} />,
  "sales-booking": () => <InternalBookingScreen />,
  "sales-home": () => <SalesHomeAlone />,
  "sales-operations": () => <SalesOverviewScreen />,
  "playbook-sales": () => <SalesPlaybookScreen />,
  "playbook-dispatch": () => <DispatchPlaybookScreen />,
  "playbook-quality": () => <QualityPlaybookScreen />,
  "playbook-retention": () => <RetentionPlaybookScreen />,
  "playbook-care": () => <CareSetupScreen />,
  "playbook-recruiter": () => <HiringSetupScreen />,
  "playbook-marketing": () => <MarketingSetupScreen />,
  "marketing-home": () => <MarketingHomeAlone />,
  "marketing-empty": () => <MarketingHomeAlone />,
  "marketing-operations": () => <MarketingOverviewScreen />,
  "marketing-campaigns": () => <CampaignsScreen />,
  "marketing-draft": () => <CampaignBuilder campaignId={"camp0office" as never} />,
  "marketing-review": () => <CampaignBuilder campaignId={"camp00move" as never} />,
  "marketing-launch": () => <CampaignBuilder campaignId={"camp0weekly" as never} />,
  "marketing-running": () => <CampaignBuilder campaignId={"camp00deep" as never} />,
  "marketing-limit": () => <CampaignBuilder campaignId={"camp00deep" as never} />,
  "marketing-results": () => <ResultsScreen />,
  "marketing-sources": () => <ResultsScreen />,
  "marketing-meta-new": () => <ResultsScreen />,
  "marketing-meta-forms": () => <ResultsScreen />,
  "marketing-meta-working": () => <ResultsScreen />,
  "marketing-meta-lost": () => <ResultsScreen />,
  "marketing-meta-off": () => <ResultsScreen />,
  "marketing-meta-paid": () => <RunInMeta campaignId={"camp00home" as never} approved lead={false} onLimit={() => undefined} />,
  "marketing-studio": () => <CreativeStudio />,
};

// Performance is drawn from a New York company's records (tests/fixtures/performanceScreens.json); everything else is in Chicago.
const company = { companyId: "company_visual" as never, name: "Harbor Clean Co.", timezone: screen === "performance" ? "America/New_York" : "America/Chicago", role, userId: "user_visual" };

/** The shared buttons as the public sites draw them: outside the operator application, so with their gradient. */
function SiteButtons() {
  return (
    <main className="grid gap-4 p-8">
      <h1 className="text-2xl font-semibold">Public site buttons</h1>
      {(["primary", "gradient", "default", "secondary", "outline", "destructive", "destructive-outline", "ghost"] as const).map((variant) => (
        <div key={variant} className="flex items-center gap-3" data-row="default">
          <Button variant={variant}>{variant}</Button>
          <Button variant={variant} size="lg">Book a demo</Button>
          <Button variant={variant} disabled>Disabled</Button>
        </div>
      ))}
    </main>
  );
}

// An agent's home reads the address (a thread, a filter): the harness's own parameters are taken off it first.
// The preview's test booking has no server here: it starts with no session, so the draft is drawn on its own.
(window as Window & { __afterCall?: Record<string, unknown> }).__afterCall = {
  ...(screen.startsWith("agreement") ? agreementCalls : {}),
  ...(screen.startsWith("client") ? clientCalls : {}),
  "bookingExperiences:startTest": () => ({ token: null }),
  "prospectorTouches:record": (_answers: unknown, args: { outcome: string }) => ({ opportunityId: args.outcome === "walkthrough" ? "opp1" : null, againAt: null }),
};
if (screen === "agent-home" || screen === "retention-home" || screen === "retention-clear") window.history.replaceState(null, "", window.location.pathname);

/** The header, the sidebar and Home read one count, as gate.tsx gives it them. */
function Decisions({ children }: { children: (count: number) => React.ReactNode }) {
  return children(useQuery(api.overview.decisionCount, { companyId: "company_visual" as never }) ?? 0);
}

createRoot(document.getElementById("root")!).render(
  screen === "site-buttons" ? <SiteButtons /> :
  screen === "company-form" ? <Onboarding /> :
  screen === "agreement-sign" ? <SignPage token="visual" /> :
  // The public pages a Prospector email links to: outside the operator application, as a prospect sees them.
  screen === "commercial-walkthrough" ? <AssessPage token="visual" /> :
  screen === "commercial-client" ? <ProposalPage token="visual" /> :
  screen === "expand-portal" ? <FacilityPage token="visual" /> :
  screen.startsWith("branch-supervisor") ? <SupervisorWorkspace companyId={"company_visual" as never} userId="visual" businesses={[]} onSwitch={() => undefined} onSignOut={() => undefined} loading={null} /> :
  screen === "prospector-visit" ? <VisitPage token="visual" /> :
  screen === "prospector-manage" ? <ManagePage token="visual" /> :
  <MotionPreferences>
    <DensityPreferences />
    <CompanyProvider company={company}>
      <TutorialHost>
      <UpgradeProvider>
      <NavOwnerProvider>
      <ChatProvider userId="user_visual" companyId="company_visual">
      <HelpProvider>
        <DetailProvider>
          <SidebarStateProvider userId="user_visual" companyId="company_visual">
            <CommandPaletteProvider>
            <Decisions>
            {(decisionCount) => <AppShell
              company={company.name}
              decisionCount={decisionCount}
              panel={params.get("dock") ? <ChatSheets /> : undefined}
              assistant={params.get("dock") ? <AskButton /> : undefined}
              dock={params.get("dock") ? <AgentChatDock /> : undefined}
              sidebar={(close) => (
                <Sidebar
        branch={<BranchSwitch />}
                  company={company.name}
                  companyId="company_visual"
                  businesses={[{ companyId: "company_visual", name: company.name }, ...(params.get("companies") ? [{ companyId: "company_other", name: "Harbor Clean Commercial and Post-Construction" }] : [])]}
                  onSwitchBusiness={() => undefined}
                  role={role}
                  facts={{ ...(answers["overview:sidebar"] as object), decisions: decisionCount } as never}
                  agentAccess={((window as HarnessWindow).__answers!["billing:entitlements"] as { agents: never }).agents}
                  onNavigate={close}
                />
              )}
            >
              {SCREENS[screen]?.() ?? <p>No screen “{screen}”.</p>}
            </AppShell>}
            </Decisions>
            </CommandPaletteProvider>
          </SidebarStateProvider>
        </DetailProvider>
      </HelpProvider>
      </ChatProvider>
      </NavOwnerProvider>
      </UpgradeProvider>
      </TutorialHost>
    </CompanyProvider>
  </MotionPreferences>,
);
