/**
 * The activation plan: which first tasks Selestial starts for the owner's focus, decided by code from a
 * snapshot of the company's records. Pure, so the server and the review screen agree, and every rule is
 * tested without a database.
 *
 * Templates and prerequisite checks decide what runs. Nothing here reads a model, so nothing can invent a
 * permission, a price or a fact: a task whose input is missing waits for the smallest specific answer.
 */
import type { Agent } from "../statuses";
import type { Priority } from "../setup/schema";
import type { Blocker, TaskState } from "./schema";
import { engagementFromFacts } from "../recruiter/roleDefinition";
import { AGENT_PROFILES } from "../departments";

/** The owner's focus in their own terms. Setup's priorities map onto these. */
export const FOCUS: Record<Priority, { words: string; agent: Agent; lead: string }> = {
  sales: { words: "Get more bookings", agent: "sales", lead: "Sales prepares your inquiry process and follows through on open inquiries. Dispatch checks you can fulfill the work." },
  pricing: { words: "Set up services and pricing", agent: "sales", lead: "Sales prepares a service and pricing draft you review before anything is published." },
  booking: { words: "Get agreements and booking ready", agent: "sales", lead: "Sales prepares a booking page and an agreement draft, ready for your review." },
  recruiter: { words: "Hire cleaners", agent: "recruiter", lead: "Recruiter drafts your role and application, and looks for applicants where you've authorized it. Dispatch supplies real coverage needs." },
  dispatch: { words: "Stop chasing cleaners", agent: "dispatch", lead: "Dispatch checks coverage for upcoming appointments and what's missing for cleaners to be offered work." },
  retention: { words: "Keep more customers", agent: "retention", lead: "Retention reviews completed services, recurring plans and open concerns, and prepares your feedback and recovery steps." },
  // The four outcomes setup records since December 2026. Each first draft is made in the agent's own workspace, from
  // templates and the Owner's answers: no AI credits, no paid research, nothing launched, bought or sent.
  marketing: { words: "Plan a campaign", agent: "marketing", lead: "Marketing starts a campaign brief for one of your services in its own workspace, for your review. Copy is written when you ask. Nothing is launched or posted." },
  prospector: { words: "Find commercial clients", agent: "prospector", lead: "Prospector saves a draft targeting strategy from your answers and records. No list is bought, nothing is researched and nothing is sent until you confirm it." },
  care: { words: "Handle customer requests", agent: "customer-care", lead: "Care checks its Playbook and lists what only you can decide, like your change notice and who it brings in. Nothing is sent to a customer." },
  quality: { words: "Check completed cleans", agent: "quality", lead: "Quality drafts your quality standard from a starting template, for you to adjust and publish. No visit is judged against it until you publish." },
};

/** What the plan reads from the company's records. Counted, never estimated. */
export type Snapshot = {
  now: number;
  companyName: string;
  plan: Record<Agent, { ok: boolean; words: string }>;
  paused: Agent[];
  /** Every agent is stopped: the Owner's "Stop all agents", or Selestial's. Absent in older fixtures: not stopped. */
  stopped?: boolean;
  /** Confirmed facts only, in the owner's words. A fact merely found on a page is not here. */
  facts: { areas: string | null; categories: string[]; phone: string | null; email: string | null; location: string | null; workforce: string[] };
  sales: { activeServices: number; draftServiceId: string | null; bookingPageId: string | null; agreementId: string | null; openInquiries: number; inquiryIds: string[]; approvedAnswers: number; proposedAnswers: number; firstBatchDecided: boolean; replyLevel: string };
  recruiter: { openNeeds: number; openNeedId: string | null; draftNeedId: string | null; inbox: "connected" | "broken" | "none"; applications: number; inviteLevel: string };
  dispatch: { upcomingJobs: number; uncoveredJobs: number; uncoveredJobIds: string[]; readyCleaners: number; cleanersWithoutAvailability: number; canText: boolean; offerLevel: string };
  retention: { completedJobs: number; activePlans: number; customers: number; openCases: number; guaranteeWritten: boolean; reviewLink: boolean; feedbackAfterFirst: boolean; feedbackLevel: string };
  canEmail: boolean;
  /**
   * The first role as the Owner described it in setup (title, openings, how the role is engaged, days, pay), stated answers
   * only. Absent in older snapshots and fixtures: read as nothing stated.
   */
  role?: { title: string | null; openings: number | null; engagement: string | null; days: string[]; pay: string | null; payFrequency: string | null };
  /**
   * What the four workspace agents already hold, and what the Owner said for them in setup (stated answers only). Absent in
   * older snapshots and fixtures: read as nothing there and nothing said (workspacesOf).
   */
  workspaces?: Workspaces;
  /** What the Owner said about recurring work in setup, and real counts behind a follow-up plan. Absent in older fixtures. */
  recurring?: Recurring;
};

export type Recurring = {
  cadence: "weekly" | "biweekly" | "monthly" | null;
  lapseDays: number | null;
  channels: string[];
  /** Customers with a completed visit on record and no active recurring plan. Counted from records, never estimated. */
  oneTimeCustomers: number;
  plan: { exists: boolean; edited: boolean; reviewed: boolean; inputsKey: string | null };
};

export function recurringOf(s: Snapshot): Recurring {
  return s.recurring ?? { cadence: null, lapseDays: null, channels: [], oneTimeCustomers: 0, plan: { exists: false, edited: false, reviewed: false, inputsKey: null } };
}

/** "every two weeks", for sentences. */
export const CADENCE_WORDS: Record<NonNullable<Recurring["cadence"]>, string> = { weekly: "every week", biweekly: "every two weeks", monthly: "every month" };

export type Workspaces = {
  /** The newest campaign that isn't archived: a first draft is never made beside one. */
  marketing: { campaignId: string | null; campaignName: string | null; offer: string | null; channels: string[] };
  prospector: { settingsId: string | null; status: "none" | "not_started" | "draft" | "active"; segments: string[] };
  care: { changePolicy: boolean; escalationContacts: number; escalate: string[]; playbookSaved: boolean };
  /** The newest standard at any level that hasn't ended: a first draft is never made beside one. */
  quality: { standardId: string | null; standardName: string | null; standardStatus: "draft" | "published" | null; evidence: string | null };
};

export function workspacesOf(s: Snapshot): Workspaces {
  return (
    s.workspaces ?? {
      marketing: { campaignId: null, campaignName: null, offer: null, channels: [] },
      prospector: { settingsId: null, status: "none", segments: [] },
      care: { changePolicy: false, escalationContacts: 0, escalate: [], playbookSaved: false },
      quality: { standardId: null, standardName: null, standardStatus: null, evidence: null },
    }
  );
}

export type TemplateId =
  | "sales.service_draft"
  | "sales.booking_page"
  | "sales.agreement_draft"
  | "sales.faq_answers"
  | "sales.inquiry_follow_through"
  | "recruiter.role_draft"
  | "recruiter.role_documents"
  | "recruiter.applicant_review"
  | "dispatch.coverage_review"
  | "dispatch.readiness"
  | "retention.follow_up_plan"
  | "retention.review"
  | "retention.care_setup"
  | "marketing.campaign_draft"
  | "prospector.strategy_draft"
  | "care.playbook_check"
  | "quality.standard_draft";

export type Planned = {
  template: TemplateId;
  agent: Agent;
  title: string;
  objective: string;
  sources: { label: string; count: number; href?: string }[];
  expectedOutput: string;
  prerequisites: { words: string; met: boolean }[];
  authority: { action: string | null; words: string };
  estimate: { credits: number; externalCents: number; words: string };
  priority: number;
  dependsOn: TemplateId[];
  completion: string;
  /** Where it starts: queued, or blocked/unavailable with the one thing that would unblock it. */
  state: Extract<TaskState, "queued" | "waiting_info" | "waiting_connection" | "paused" | "unavailable">;
  statusLine: string;
  blocker?: Blocker;
  /** Preparation work in the workspace (a draft, a checklist), or an agent running its own workflow. */
  kind: "preparation" | "agent_workflow";
};

/** The most a first batch holds, so a company never gets every possible task just because an agent exists. */
export const MAX_TASKS = 8;
/**
 * The most one batch ever holds, over its follow-on round: when the first MAX_TASKS have settled (nothing queued or
 * working), work the Owner asked for that had no room gets up to MAX_TASKS more, once. Bounded, so a batch never grows
 * without end however many outcomes are chosen (lib/activation/followOn.ts).
 */
export const MAX_BATCH_TASKS = 2 * MAX_TASKS;
/** The most inquiries or visits one task works through; the agents' own routines pick up the rest. */
export const BATCH_LIMIT = { inquiries: 10, jobs: 25 } as const;

const LEVEL_WORDS: Record<string, string> = {
  off: "is off, so nothing is sent",
  propose: "asks you first for each one",
  execute_and_report: "may act and tells you after",
  execute: "may act on its own",
  paused: "is paused",
  unknown: "is not set",
  person_only: "is always a person's decision",
};
const authorityWords = (agentName: string, level: string, what: string) => `${what}: ${agentName} ${LEVEL_WORDS[level] ?? "follows your settings"}.`;

const NONE = { credits: 0, externalCents: 0, words: "No AI credits: this is prepared from templates and your confirmed answers." };

type Template = {
  agent: Agent;
  kind: Planned["kind"];
  title: string;
  objective: (s: Snapshot) => string;
  expectedOutput: (s: Snapshot) => string;
  completion: string;
  sources: (s: Snapshot) => Planned["sources"];
  authority: (s: Snapshot) => Planned["authority"];
  estimate: (s: Snapshot) => Planned["estimate"];
  dependsOn?: TemplateId[];
  /** The one thing missing, if anything. Checked in order: plan, paused, connection, information. */
  gate: (s: Snapshot) => { state: "waiting_info" | "waiting_connection"; blocker: Blocker; statusLine: string } | null;
  queuedLine: string;
};

const facts = (s: Snapshot) => [s.facts.areas, s.facts.categories.length ? "x" : null, s.facts.phone, s.facts.email].filter(Boolean).length;

export const TEMPLATES: Record<TemplateId, Template> = {
  "sales.service_draft": {
    agent: "sales",
    kind: "preparation",
    title: "Prepare a service and pricing draft",
    objective: () => "Give Sales a service it can describe and, once you publish it, price.",
    expectedOutput: (s) => (s.sales.draftServiceId ? "Your existing service draft, kept as you left it." : "A service draft in Services, with example prices clearly marked."),
    completion: "A service draft exists in Services. It is not published until you publish it.",
    sources: (s) => [{ label: "Who you clean for (confirmed)", count: s.facts.categories.length }],
    authority: () => ({ action: null, words: "Internal preparation. Publishing a service or changing a price is always yours." }),
    estimate: () => NONE,
    gate: () => null,
    queuedLine: "Waiting to prepare your service draft.",
  },
  "sales.booking_page": {
    agent: "sales",
    kind: "preparation",
    title: "Prepare your booking page",
    objective: () => "Give customers one place to ask for a cleaning, in your company's name.",
    expectedOutput: (s) => (s.sales.bookingPageId ? "Your existing booking page, kept as you left it." : "A booking page draft in Sales › Booking forms."),
    completion: "A booking page draft exists. It takes no bookings until you publish it with a live service.",
    sources: (s) => [{ label: "Published services", count: s.sales.activeServices, href: "/app/services" }],
    authority: () => ({ action: null, words: "Internal preparation. Publishing the page is always yours." }),
    estimate: () => NONE,
    gate: () => null,
    queuedLine: "Waiting to prepare your booking page.",
  },
  "sales.agreement_draft": {
    agent: "sales",
    kind: "preparation",
    title: "Prepare a service agreement draft",
    objective: () => "Start your customer agreement from Selestial's starting text, for you to review.",
    expectedOutput: (s) => (s.sales.agreementId ? "Your existing agreement draft, kept as you left it." : "An agreement draft in Agreements, marked as not reviewed."),
    completion: "An agreement draft exists. Nobody has reviewed or approved its terms.",
    sources: (s) => [{ label: "Who you clean for (confirmed)", count: s.facts.categories.length }],
    authority: () => ({ action: null, words: "Internal preparation. Nothing is sent for signature." }),
    estimate: () => NONE,
    gate: () => null,
    queuedLine: "Waiting to prepare your agreement draft.",
  },
  "sales.faq_answers": {
    agent: "sales",
    kind: "preparation",
    title: "Propose answers to common questions",
    objective: () => "Turn what you confirmed about your company into answers Sales may give, once you approve them.",
    expectedOutput: () => "Proposed answers in the Sales Playbook. Sales uses none of them until you approve each one.",
    completion: "Proposed answers are in the Playbook, waiting for your approval.",
    sources: (s) => [{ label: "Confirmed company facts", count: facts(s) }],
    authority: () => ({ action: null, words: "Proposals only. An answer is used only after you approve it in the Playbook." }),
    estimate: () => NONE,
    gate: (s) =>
      facts(s) === 0
        ? {
            state: "waiting_info",
            statusLine: "Waiting for the areas you serve.",
            blocker: { kind: "information", words: "Tell us the areas you serve, so Sales can answer where you clean.", action: { label: "Add your service areas", href: "/app/setup" } },
          }
        : null,
    queuedLine: "Waiting to write proposed answers from your confirmed details.",
  },
  "sales.inquiry_follow_through": {
    agent: "sales",
    kind: "agent_workflow",
    title: "Follow through on open inquiries",
    objective: (s) => `Review ${Math.min(s.sales.openInquiries, BATCH_LIMIT.inquiries)} open ${s.sales.openInquiries === 1 ? "inquiry" : "inquiries"} and prepare each one's next step with the services you confirmed.`,
    expectedOutput: () => "A prepared reply, question or quote for each inquiry, in Sales.",
    completion: "Each inquiry reviewed has a prepared next step, or a recorded reason it has none.",
    sources: (s) => [{ label: "Open inquiries", count: s.sales.openInquiries, href: "/app/agents/sales/pipeline" }],
    authority: (s) => ({
      action: "sales.reply_and_quote",
      words: s.sales.firstBatchDecided ? authorityWords("Sales", s.sales.replyLevel, "Replies and quotes") : "Nothing is sent: Sales holds its first replies for you to review together.",
    }),
    estimate: () => ({ credits: 0, externalCents: 0, words: "No AI credits: Sales works from the conversation as recorded, and no new customer message is read. Sending, if you allow it, is a normal business message." }),
    gate: (s) =>
      s.sales.openInquiries === 0
        ? {
            state: "waiting_info",
            statusLine: "Waiting for inquiries to review.",
            blocker: { kind: "information", words: "There are no open inquiries yet. Add or import recent inquiries and Sales will follow through on them.", action: { label: "Add inquiries", href: "/app/agents/sales/new" } },
          }
        : null,
    queuedLine: "Waiting to review your open inquiries.",
  },
  "recruiter.role_draft": {
    agent: "recruiter",
    kind: "preparation",
    title: "Draft your hiring role and application",
    objective: () => "Describe who you're hiring, with the application form and screening questions applicants will see.",
    expectedOutput: (s) => (s.recruiter.openNeedId ? "Your open role and its application form, kept as they are." : "A draft role in Recruiter › Hiring needs, with its application form. It is not published."),
    completion: "A role with an application form exists. A drafted role is not open to applicants until you open it.",
    sources: (s) => [
      { label: "Areas you serve (confirmed)", count: s.facts.areas ? 1 : 0 },
      { label: "How your cleaners work (confirmed)", count: s.facts.workforce.length },
    ],
    authority: () => ({ action: null, words: "Internal preparation. Opening the role and setting pay are always yours." }),
    estimate: () => NONE,
    // A role already on record is kept as it is. Without one, a mixed or unknown workforce is the Owner's to describe,
    // role by role (lib/recruiter/roleDefinition.ts); saving the roles wakes this (convex/recruiterRoles.ts).
    // The Owner's choice for this role in setup comes first (roleAsk).
    gate: (s) => {
      if (s.recruiter.openNeedId || s.recruiter.draftNeedId) return null;
      const ask = roleAsk(s);
      return ask ? { state: "waiting_info" as const, statusLine: "Recruiter needs to know who you're hiring.", blocker: { kind: "information" as const, words: ask, action: { label: "Describe your roles", href: "/app/agents/recruiter/hiring-setup#roles" } } } : null;
    },
    queuedLine: "Waiting to draft your role.",
  },
  "recruiter.role_documents": {
    agent: "recruiter",
    kind: "preparation",
    title: "Draft the role's agreement or offer letter",
    objective: (s) => `Prepare the ${s.role?.engagement === "employee" ? "offer letter" : "agreement"} for the role you're hiring, from your approved template when you have one.`,
    expectedOutput: () => "One document draft for the role, with every open term marked for you. It is not sent or signed.",
    completion: "The role's document is drafted for exactly this role, or Recruiter has named the choice it waits for.",
    sources: (s) => [{ label: "Pay, as you described it", count: s.role?.pay ? 1 : 0 }],
    authority: () => ({ action: null, words: "Internal preparation. Approving, sending and signing a document are always a person's." }),
    estimate: () => NONE,
    dependsOn: ["recruiter.role_draft"],
    // Never a contractor agreement by default: the Owner's choice for this role comes first.
    gate: (s) => {
      const ask = s.recruiter.openNeedId ? null : roleAsk(s);
      return ask ? { state: "waiting_info" as const, statusLine: "The role's document waits for your choice.", blocker: { kind: "information" as const, words: ask, action: { label: "Choose for this role", href: "/app/agents/recruiter/hiring-setup#roles" } } } : null;
    },
    queuedLine: "Waiting to draft the role's document.",
  },
  "recruiter.applicant_review": {
    agent: "recruiter",
    kind: "agent_workflow",
    title: "Find applicants in your hiring inbox",
    objective: () => "Read your authorized hiring inbox and organize the people who applied to you.",
    expectedOutput: () => "Applicants filed in Recruiter, with what each is missing.",
    completion: "The hiring inbox was read and every application found is filed with its next step.",
    sources: (s) => [{ label: "Applications on file", count: s.recruiter.applications, href: "/app/agents/recruiter/applicants" }],
    authority: (s) => ({ action: "recruiter.send_invitation", words: authorityWords("Recruiter", s.recruiter.inviteLevel, "Application invitations") + (s.recruiter.openNeeds ? "" : " Nobody is invited until a role is open.") }),
    estimate: () => ({ credits: 0, externalCents: 0, words: "No extra credits: this is Recruiter's routine inbox reading, charged per AI-read hiring email exactly as its 10-minute check is." }),
    dependsOn: ["recruiter.role_draft"],
    gate: (s) =>
      s.recruiter.inbox === "connected"
        ? null
        : {
            state: "waiting_connection",
            statusLine: "Waiting for your hiring inbox.",
            blocker: {
              kind: "connection",
              words: s.recruiter.inbox === "broken" ? "Your hiring inbox stopped working. Reconnect it so Recruiter can find applicants." : "I prepared your hiring application. Connect your hiring inbox to identify applicants who should receive it.",
              action: { label: s.recruiter.inbox === "broken" ? "Reconnect your hiring inbox" : "Connect your hiring inbox", href: "/app/agents/recruiter/applicants" },
            },
          },
    queuedLine: "Waiting to read your hiring inbox.",
  },
  "dispatch.coverage_review": {
    agent: "dispatch",
    kind: "agent_workflow",
    title: "Check coverage for upcoming appointments",
    objective: (s) => `Check the ${s.dispatch.upcomingJobs} upcoming ${s.dispatch.upcomingJobs === 1 ? "visit" : "visits"} in the next two weeks and work any that have no cleaner.`,
    expectedOutput: () => "A coverage picture for the next two weeks, with offers or proposals for visits that need a cleaner.",
    completion: "Every upcoming visit in the window is covered, has an offer out, is waiting on your decision, or is named as uncovered.",
    sources: (s) => [
      { label: "Upcoming visits", count: s.dispatch.upcomingJobs, href: "/app/schedule" },
      { label: "Cleaners ready for work", count: s.dispatch.readyCleaners, href: "/app/cleaners" },
    ],
    authority: (s) => ({ action: "dispatch.request_acceptance", words: authorityWords("Dispatch", s.dispatch.offerLevel, "Job offers to cleaners") }),
    estimate: () => ({ credits: 0, externalCents: 0, words: "No AI credits. Any offer text it is allowed to send is a normal business message." }),
    gate: (s) =>
      s.dispatch.upcomingJobs === 0
        ? {
            state: "waiting_info",
            statusLine: "Waiting for upcoming visits.",
            blocker: { kind: "information", words: "There are no upcoming visits in the next two weeks. Add or import your schedule and Dispatch will check coverage.", action: { label: "Add a visit", href: "/app/schedule" } },
          }
        : null,
    queuedLine: "Waiting to check coverage for upcoming appointments.",
  },
  "dispatch.readiness": {
    agent: "dispatch",
    kind: "preparation",
    title: "Build your coverage-readiness checklist",
    objective: () => "Find exactly what stops Dispatch from offering work to your cleaners, and put each gap in Dispatch's queue.",
    expectedOutput: () => "A checklist item in Dispatch for each real gap, or confirmation that nothing is missing.",
    completion: "Each gap is an open item in Dispatch's queue, or Dispatch has what it needs.",
    sources: (s) => [
      { label: "Cleaners ready for work", count: s.dispatch.readyCleaners, href: "/app/cleaners" },
      { label: "Ready cleaners without availability", count: s.dispatch.cleanersWithoutAvailability },
    ],
    authority: () => ({ action: null, words: "Internal preparation. Nothing is sent to a cleaner." }),
    estimate: () => NONE,
    gate: () => null,
    queuedLine: "Waiting to check what Dispatch needs.",
  },
  "retention.follow_up_plan": {
    agent: "retention",
    kind: "preparation",
    title: "Draft your customer follow-up plan",
    objective: (s) => {
      const cadence = recurringOf(s).cadence;
      return cadence ? `Give you a plan and message for turning one-time customers into ones who come back ${CADENCE_WORDS[cadence]}.` : "Give you a plan and message for bringing past customers back.";
    },
    expectedOutput: (s) => (recurringOf(s).plan.edited ? "Your follow-up plan, kept as you edited it." : "A private follow-up plan in Retention: who, when and the message, for you to edit."),
    completion: "A follow-up plan is in Retention's Playbook for your review. Nothing is sent, and no offer is prepared until you turn that on.",
    sources: (s) => [
      { label: "Customers with a past visit and no recurring plan", count: recurringOf(s).oneTimeCustomers, href: "/app/clients" },
      { label: "Active recurring plans", count: s.retention.activePlans },
    ],
    authority: () => ({ action: null, words: "Internal preparation. Contacting a customer always follows Retention's own permissions." }),
    estimate: () => NONE,
    gate: () => null,
    queuedLine: "Waiting to draft your follow-up plan.",
  },
  "retention.review": {
    agent: "retention",
    kind: "agent_workflow",
    title: "Review completed services and recurring plans",
    objective: () => "Check completed visits, recurring plans, billing and agreements for interruptions and unresolved concerns.",
    expectedOutput: () => "Signals and cases in Retention for anything that needs follow-through.",
    completion: "Retention reconciled your records and every finding is a signal or a case.",
    sources: (s) => [
      { label: "Completed visits (90 days)", count: s.retention.completedJobs },
      { label: "Active recurring plans", count: s.retention.activePlans },
      { label: "Open customer cases", count: s.retention.openCases },
    ],
    authority: (s) => ({ action: "retention.request_feedback", words: authorityWords("Retention", s.retention.feedbackLevel, "Feedback requests") }),
    estimate: () => ({ credits: 0, externalCents: 0, words: "No AI credits: reconciling records uses Retention's rules." }),
    gate: (s) =>
      s.retention.completedJobs + s.retention.activePlans + s.retention.customers === 0
        ? {
            state: "waiting_info",
            statusLine: "Waiting for your customers and past visits.",
            blocker: { kind: "information", words: "There are no customers or past visits yet. Import your customer list and Retention will review it.", action: { label: "Import customers", href: "/app/clients" } },
          }
        : null,
    queuedLine: "Waiting to review your customers' services.",
  },
  "retention.care_setup": {
    agent: "retention",
    kind: "preparation",
    title: "Prepare your feedback and recovery steps",
    objective: () => "Get feedback requests and service recovery ready to run in your company's own words.",
    expectedOutput: () => "A Retention checklist item for each missing piece, and your feedback request settings.",
    completion: "Each missing piece is an open item in Retention's queue, or Retention has what it needs.",
    sources: (s) => [{ label: "Customers on record", count: s.retention.customers, href: "/app/clients" }],
    authority: () => ({ action: null, words: "Internal preparation. Nothing is sent to a customer." }),
    estimate: () => NONE,
    gate: () => null,
    queuedLine: "Waiting to prepare your feedback and recovery steps.",
  },
  "marketing.campaign_draft": {
    agent: "marketing",
    kind: "preparation",
    title: "Start a campaign brief",
    objective: (s) => {
      const offer = workspacesOf(s).marketing.offer;
      return offer ? `Give Marketing a campaign brief to promote ${offer}, from your records.` : "Give Marketing a campaign brief for one of your services, from your records.";
    },
    expectedOutput: (s) => (workspacesOf(s).marketing.campaignId ? "Your existing campaign, kept as you left it." : "A draft campaign in Marketing with its goal, audience and tracking filled in from your records. Copy is written when you ask."),
    completion: "A draft campaign exists in Marketing. Nothing is launched, posted or spent until you approve and launch it.",
    sources: (s) => [{ label: "Service areas and services on record", count: s.sales.activeServices }],
    authority: () => ({ action: null, words: "Internal preparation. Launching, posting and ad spend are always yours to approve." }),
    estimate: () => NONE,
    gate: () => null,
    queuedLine: "Waiting to start your campaign brief.",
  },
  "prospector.strategy_draft": {
    agent: "prospector",
    kind: "preparation",
    title: "Draft your commercial targeting strategy",
    objective: () => "Give Prospector a targeting strategy to confirm: the businesses it approaches and the services it may offer.",
    expectedOutput: (s) => (workspacesOf(s).prospector.status === "none" ? "A draft strategy in Prospector, from your answers and published services." : "Your existing Prospector strategy, kept as you left it."),
    completion: "A draft strategy exists in Prospector. No list is bought, nothing is researched and nothing is sent until you confirm it there.",
    sources: (s) => [{ label: "Kinds of business you chose", count: workspacesOf(s).prospector.segments.length }],
    authority: () => ({ action: null, words: "Internal preparation. Prospector does no research and sends nothing until you confirm its strategy and approve a first email." }),
    estimate: () => ({ credits: 0, externalCents: 0, words: "No AI credits or paid research: this saves a draft from your answers." }),
    gate: () => null,
    queuedLine: "Waiting to draft your targeting strategy.",
  },
  "care.playbook_check": {
    agent: "customer-care",
    kind: "preparation",
    title: "Check Care's Playbook",
    objective: () => "Make sure Care answers only from policies you set, and knows when to bring you in.",
    expectedOutput: () => "Care's Playbook, with a checklist item for each policy only you can decide.",
    completion: "Each missing policy is an open item in Care's queue, or Care has what it needs.",
    sources: (s) => [{ label: "Customers on record", count: s.retention.customers, href: "/app/clients" }],
    authority: () => ({ action: null, words: "Internal preparation. Nothing is sent to a customer, and no refund or credit is ever made automatically." }),
    estimate: () => NONE,
    gate: () => null,
    queuedLine: "Waiting to check Care's Playbook.",
  },
  "quality.standard_draft": {
    agent: "quality",
    kind: "preparation",
    title: "Draft your quality standard",
    objective: () => "Give Quality one standard for what a finished clean must show, for you to adjust.",
    expectedOutput: (s) => (workspacesOf(s).quality.standardId ? "Your existing quality standard, kept as you left it." : "A draft company standard in Quality, from the starting template that fits who you clean for."),
    completion: "A draft standard exists in Quality. No visit is reviewed against it until you publish it.",
    sources: (s) => [{ label: "Who you clean for (confirmed)", count: s.facts.categories.length }],
    authority: () => ({ action: null, words: "Internal preparation. Publishing a standard is always yours, and no job is marked approved by it." }),
    estimate: () => NONE,
    gate: () => null,
    queuedLine: "Waiting to draft your quality standard.",
  },
};

/** Which templates serve each focus, in order, and at what priority. Supporting work is a higher number. */
function wanted(focus: Priority, s: Snapshot): [TemplateId, number][] {
  const noService = s.sales.activeServices === 0;
  switch (focus) {
    case "sales":
      return [
        ...(noService ? ([["sales.service_draft", 1]] as [TemplateId, number][]) : []),
        ["sales.inquiry_follow_through", 1],
        ["sales.booking_page", 1],
        ["sales.faq_answers", 1],
        ["dispatch.coverage_review", 2],
      ];
    case "pricing":
      return [
        ["sales.service_draft", 1],
        ["sales.faq_answers", 2],
        ["sales.booking_page", 2],
      ];
    case "booking":
      return [
        ...(noService ? ([["sales.service_draft", 1]] as [TemplateId, number][]) : []),
        ["sales.booking_page", 1],
        ["sales.agreement_draft", 1],
      ];
    case "recruiter":
      return [
        ["recruiter.role_draft", 1],
        ["recruiter.role_documents", 1],
        ["recruiter.applicant_review", 1],
        ["dispatch.coverage_review", 2],
        ["dispatch.readiness", 3],
      ];
    case "dispatch":
      return [
        ["dispatch.coverage_review", 1],
        ["dispatch.readiness", 1],
        ...(s.dispatch.readyCleaners === 0 || s.dispatch.uncoveredJobs > 0 ? ([["recruiter.role_draft", 2]] as [TemplateId, number][]) : []),
      ];
    case "retention":
      return [
        ["retention.follow_up_plan", 1],
        ["retention.review", 1],
        ["retention.care_setup", 1],
      ];
    case "marketing":
      return [["marketing.campaign_draft", 1]];
    case "prospector":
      return [["prospector.strategy_draft", 1]];
    case "care":
      return [["care.playbook_check", 1]];
    case "quality":
      return [["quality.standard_draft", 1]];
  }
}

/** The templates that serve a focus, in order, with their priority: the planner's own list, for resolving outcomes. */
export function wantedFor(focus: Priority, s: Snapshot): [TemplateId, number][] {
  return wanted(focus, s);
}

/** The one task each secondary priority adds, as supporting work: the most useful one for the records there are. */
export function supporting(priority: Priority, s: Snapshot): TemplateId | null {
  switch (priority) {
    case "sales":
      return s.sales.openInquiries > 0 ? "sales.inquiry_follow_through" : "sales.faq_answers";
    case "pricing":
      return "sales.service_draft";
    case "booking":
      return "sales.booking_page";
    case "recruiter":
      return "recruiter.role_draft";
    case "dispatch":
      // Without a visit to cover, the useful first step is what Dispatch still needs: cleaners, their hours, texting.
      return s.dispatch.upcomingJobs > 0 ? "dispatch.coverage_review" : "dispatch.readiness";
    case "retention":
      return "retention.follow_up_plan";
    case "marketing":
      return "marketing.campaign_draft";
    case "prospector":
      return "prospector.strategy_draft";
    case "care":
      return "care.playbook_check";
    case "quality":
      return "quality.standard_draft";
  }
}

/**
 * What a chosen outcome adds beside its first task, once every chosen outcome has one: the review of real history behind
 * a follow-up plan, and the document for a drafted role. Optional enrichment, so it never takes another outcome's place.
 */
function enrichment(priority: Priority, s: Snapshot): TemplateId[] {
  if (priority === "retention") return s.retention.completedJobs + s.retention.activePlans > 0 ? ["retention.review"] : [];
  if (priority === "recruiter") return ["recruiter.role_documents"];
  return [];
}

/** Room is given in this order: the first outcome's own first task, one for every other chosen outcome, then the rest. */
const SEAT = { first: 0, chosen: 1, own: 2, enrichment: 3, support: 4 } as const;

/**
 * The plan for this focus and these records. The same inputs always give the same plan. A first batch takes MAX_TASKS;
 * its follow-on round reads the plan up to MAX_BATCH_TASKS, so work past the first eight can be found (activation.ts).
 *
 * `exclude` is what another worker already makes (business configuration): it is left out before the limit is applied,
 * so it never takes a place from an outcome that needs one. Every chosen outcome gets its first task before any
 * outcome gets a second.
 */
export function planFor(focus: Priority, secondary: Priority[], s: Snapshot, limit: number = MAX_TASKS, exclude: readonly string[] = []): Planned[] {
  const chosen = new Map<TemplateId, { priority: number; seat: number }>();
  const add = (id: TemplateId, priority: number, seat: number) => {
    const had = chosen.get(id);
    if (!had) chosen.set(id, { priority, seat });
    else chosen.set(id, { priority: Math.min(had.priority, priority), seat: Math.min(had.seat, seat) });
  };
  const left = new Set<string>(exclude);
  const agent = FOCUS[focus].agent;
  let led = false;
  for (const [id, priority] of wanted(focus, s)) {
    if (left.has(id)) continue;
    const own = TEMPLATES[id].agent === agent;
    add(id, priority, own && !led ? SEAT.first : own ? SEAT.own : SEAT.support);
    if (own) led = true;
  }
  for (const extra of secondary.filter((value) => value !== focus)) {
    const id = supporting(extra, s);
    if (id && !left.has(id)) add(id, 2, SEAT.chosen);
    for (const more of enrichment(extra, s)) if (!left.has(more)) add(more, 3, SEAT.enrichment);
  }
  // A dependency is always in the plan with what depends on it, and never behind it.
  for (const [id, row] of [...chosen.entries()]) for (const dep of TEMPLATES[id].dependsOn ?? []) if (!left.has(dep)) add(dep, row.priority, row.seat);

  const seated = [...chosen.entries()].sort((a, b) => a[1].seat - b[1].seat || a[1].priority - b[1].priority).slice(0, limit);
  const rows = seated.sort((a, b) => a[1].priority - b[1].priority || a[1].seat - b[1].seat).map(([id, row]) => describe(id, row.priority, s));
  // A dependency cut by the cap takes what depends on it with it.
  const kept = new Set<string>([...rows.map((row) => row.template), ...left]);
  return rows.filter((row) => row.dependsOn.every((dep) => kept.has(dep)));
}

/**
 * A fingerprint of the answers and facts one template reads. When it differs from the one kept on a finished task, that
 * draft was made from older answers: only those drafts are offered an update, and nothing else is touched.
 */
export function inputsKeyOf(id: TemplateId, s: Snapshot): string {
  const w = workspacesOf(s);
  const r = recurringOf(s);
  const facts = s.facts;
  const parts: Record<TemplateId, unknown> = {
    "sales.service_draft": [facts.categories],
    "sales.booking_page": [facts.categories],
    "sales.agreement_draft": [facts.categories],
    "sales.faq_answers": [facts.areas, facts.categories, facts.phone, facts.email],
    "sales.inquiry_follow_through": [],
    "recruiter.role_draft": [s.role ?? null, facts.categories, facts.location, facts.workforce],
    "recruiter.role_documents": [s.role ?? null],
    "recruiter.applicant_review": [],
    "dispatch.coverage_review": [],
    "dispatch.readiness": [],
    "retention.follow_up_plan": [s.companyName, r.cadence, r.lapseDays, [...r.channels].sort()],
    "retention.review": [],
    "retention.care_setup": [],
    "marketing.campaign_draft": [w.marketing.offer, [...w.marketing.channels].sort(), facts.categories],
    "prospector.strategy_draft": [[...w.prospector.segments].sort()],
    "care.playbook_check": [[...w.care.escalate].sort()],
    "quality.standard_draft": [w.quality.evidence, facts.categories],
  };
  return fingerprint(JSON.stringify([id, parts[id]]));
}

/** A short, stable fingerprint. Not a security measure: it only tells one set of answers from another. */
export function fingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, "0");
}

function describe(id: TemplateId, priority: number, s: Snapshot): Planned {
  const t = TEMPLATES[id];
  const base = {
    template: id,
    agent: t.agent,
    title: t.title,
    objective: t.objective(s),
    sources: t.sources(s),
    expectedOutput: t.expectedOutput(s),
    authority: t.authority(s),
    estimate: t.estimate(s),
    priority,
    dependsOn: t.dependsOn ?? [],
    completion: t.completion,
    kind: t.kind,
  };
  const plan = s.plan[t.agent];
  if (!plan.ok) return { ...base, prerequisites: [{ words: plan.words, met: false }], state: "unavailable", statusLine: "Not on your current plan.", blocker: { kind: "plan", words: plan.words, action: { label: "Choose a plan", href: "/app/settings/billing" } } };
  if (s.stopped) return { ...base, prerequisites: [{ words: "Your agents aren't stopped.", met: false }], state: "paused", statusLine: STOPPED.statusLine, blocker: STOPPED.blocker };
  if (s.paused.includes(t.agent)) {
    return { ...base, prerequisites: [{ words: `${cap(t.agent)} is not paused.`, met: false }], state: "paused", statusLine: `${cap(t.agent)} is paused.`, blocker: { kind: "paused", words: `${cap(t.agent)} is paused, so it does nothing until you resume it.`, action: { label: `Resume ${cap(t.agent)}`, href: "/app/settings/agents" } } };
  }
  const gate = t.gate(s);
  const prerequisites = prerequisitesFor(id, s);
  if (gate) return { ...base, prerequisites, state: gate.state, statusLine: gate.statusLine, blocker: gate.blocker };
  return { ...base, prerequisites, state: "queued", statusLine: t.queuedLine };
}

/** The agent's name as the Owner sees it ("Care", not "customer-care"). */
const cap = (agent: Agent) => AGENT_PROFILES[agent].name;

/** An emergency stop holds preparation too. Lifting it wakes the work (lib/activation/wake.ts). */
const STOPPED: { statusLine: string; blocker: Blocker } = { statusLine: "Your agents are stopped.", blocker: { kind: "paused", words: "All agents are stopped for your company, so nothing is prepared until you let them work again.", action: { label: "Open agent controls", href: "/app/settings/agents" } } };

/** Each prerequisite as the owner can check it: the condition, and whether the record meets it now. */
export function prerequisitesFor(id: TemplateId, s: Snapshot): { words: string; met: boolean }[] {
  switch (id) {
    case "sales.faq_answers":
      return [{ words: "At least one confirmed company detail (areas, services or contact)", met: facts(s) > 0 }];
    case "sales.inquiry_follow_through":
      return [{ words: "Open inquiries on record", met: s.sales.openInquiries > 0 }];
    case "recruiter.applicant_review":
      return [
        { words: "A connected hiring inbox", met: s.recruiter.inbox === "connected" },
        { words: "A role applicants can be matched to", met: s.recruiter.openNeeds > 0 || s.recruiter.draftNeedId !== null },
      ];
    case "dispatch.coverage_review":
      return [
        { words: "Upcoming visits in the next two weeks", met: s.dispatch.upcomingJobs > 0 },
        { words: "A texting number for job offers", met: s.dispatch.canText },
      ];
    case "retention.review":
      return [{ words: "Customers or past visits on record", met: s.retention.completedJobs + s.retention.activePlans + s.retention.customers > 0 }];
    default:
      return [];
  }
}

/** Whether a blocked task can go now, re-read from fresh records. Returns the new gate, or null when clear. */
export function regate(id: TemplateId, s: Snapshot): ReturnType<Template["gate"]> | { state: "paused" | "unavailable"; blocker: Blocker; statusLine: string } {
  const t = TEMPLATES[id];
  const plan = s.plan[t.agent];
  if (!plan.ok) return { state: "unavailable", statusLine: "Not on your current plan.", blocker: { kind: "plan", words: plan.words, action: { label: "Choose a plan", href: "/app/settings/billing" } } };
  if (s.stopped) return { state: "paused", ...STOPPED };
  if (s.paused.includes(t.agent)) return { state: "paused", statusLine: `${cap(t.agent)} is paused.`, blocker: { kind: "paused", words: `${cap(t.agent)} is paused, so it does nothing until you resume it.`, action: { label: `Resume ${cap(t.agent)}`, href: "/app/settings/agents" } } };
  return t.gate(s);
}

/** The words for each state, for the cards. */
export const STATE_WORDS: Record<TaskState, string> = {
  queued: "Queued",
  working: "Working",
  ready_for_review: "Ready for review",
  waiting_info: "Waiting for information",
  waiting_connection: "Waiting for connection",
  completed: "Completed",
  failed: "Failed",
  paused: "Paused",
  canceled: "Canceled",
  unavailable: "Not on your plan",
};

/** Agents that exist in the catalog but whose own work is not built: named in the plan, never run. */
export const NOT_BUILT = [{ name: "Business Development", words: "Account research is not built yet." }];

/**
 * What the Owner must say before the first role can be drafted, or null when what they said is enough. Their choice for
 * this role in setup (hiring.engagement) comes first; "a subcontractor company" and "I haven't decided" are asked about,
 * never drafted as either. Otherwise the business-wide facts decide (lib/recruiter/roleDefinition.ts engagementFromFacts):
 * a mixed workforce describes each role, and is never turned into a single employee vacancy.
 */
export function roleAsk(s: Snapshot): string | null {
  const chosen = s.role?.engagement;
  if (chosen === "employee" || chosen === "contractor") return null;
  if (chosen === "subcontractor_company") return "You said this role is filled by a subcontractor company. Tell Recruiter whether it's for employees or independent contractors, so it gets the right application and agreement.";
  if (chosen === "undecided") return "Choose employee or independent contractor for this role, so it gets the right application and agreement.";
  const known = engagementFromFacts(s.facts.workforce);
  return "ask" in known ? known.ask : null;
}
