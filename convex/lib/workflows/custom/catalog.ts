/**
 * Everything a company's own workflow can be made of: the records it works on, what is known about each, what starts
 * it, and what a step can do. One list for the canvas, the AI builder, the checks, the test and the live run, so none
 * of them can offer something another doesn't know.
 *
 * A step can be published only when its action is `supported`: carried out by code that exists, through the same
 * writer that agent already uses, and covered by tests (convex/workflowRuns*.test.ts). Everything else is listed
 * with why it can't be used yet, so a person or AI is told instead of guessing. `status` is about Selestial; what
 * this company has connected and allowed is read when it is used (records.ts, effects.ts).
 *
 * Pure, and safe to load in the browser.
 */
import type { Agent } from "../../statuses";
import type { MessageKind } from "../messageDesign";

export const RECORDS = ["application", "quote", "proposal", "inquiry", "visit", "cover", "client", "client_request", "prospect"] as const;
export type RecordKind = (typeof RECORDS)[number];

export type FactType = "yes_no" | "number" | "money" | "choice" | "text";
export type Fact = {
  key: string;
  label: string;
  type: FactType;
  choices?: readonly { value: string; label: string }[];
  /** For a number: what it counts, "hours" or "days". */
  unit?: "hours" | "days";
  /** It changes by itself as time passes: counting down to something, or up from it. A wait on it knows when to look. */
  clock?: "down" | "up";
  /**
   * Only for yes_no. always: the record leaves the workflow when this is true, whatever the owner chose. offered: the
   * owner can add it as a stop, and new drafts start with it on.
   */
  stop?: "always" | "offered";
  /** What happened, when it stops a record: "The application was submitted". */
  stopWords?: string;
  /** A value for previews and tests. */
  sample: string | number | boolean;
};

export type RecordType = { label: string; plural: string; agent: Agent; facts: readonly Fact[]; /** The fact that holds an amount, for "ask first above". */ amount?: string; /** What counts as this having worked: any one of these facts, first true while the record was in the workflow. Absent: no single outcome says so. */ goal?: { facts: readonly string[]; done: string; label: string } };

const yes = (key: string, label: string, stop?: Fact["stop"], stopWords?: string): Fact => ({ key, label, type: "yes_no", sample: false, ...(stop ? { stop, stopWords } : {}) });
const TAKEN = (what: string) => yes("with_person", `A person has taken over the ${what}`, "always", "A person took it over");
const NO_CONTACT = (who: string) => yes("opted_out", `The ${who} asked not to be contacted`, "always", "They asked not to be contacted");
const REPLIED = (who: string) => yes("replied", `The ${who} replied since it started`, "offered", "They replied");

/** The kinds of client the records use (lib/statuses.ts WORK_KINDS), in the owner's words. */
export const CLIENT_KINDS = [
  { value: "home", label: "Residential" },
  { value: "commercial", label: "Commercial" },
  { value: "short_term_rental", label: "Short-term rental" },
  { value: "property_manager", label: "Property manager" },
] as const;

/** What a client request is about (lib/clientCare/schema.ts CARE_CATEGORIES). */
export const CARE_KINDS = [
  { value: "complaint", label: "A complaint" },
  { value: "appointment", label: "Their appointment" },
  { value: "reschedule", label: "Moving a visit" },
  { value: "cancellation", label: "Cancelling" },
  { value: "access", label: "Getting in" },
  { value: "preference", label: "How they like it done" },
  { value: "billing", label: "Billing" },
  { value: "extra", label: "An extra service" },
  { value: "new_service", label: "A new service" },
  { value: "general", label: "Something else" },
] as const;

export const RECORD_TYPES: Record<RecordKind, RecordType> = {
  application: {
    label: "Application",
    plural: "applications",
    agent: "recruiter",
    goal: { facts: ["submitted"], done: "finished applying", label: "Finished applying" },
    facts: [
      yes("submitted", "The application was submitted", "always", "The application was submitted"),
      yes("started", "They started the application form"),
      yes("role_open", "The role is still open"),
      yes("role_closed", "The role is closed or paused", "always", "The role is no longer open"),
      yes("link_works", "Their application link still works"),
      yes("email_works", "There is an email address that works"),
      yes("question_waiting", "They asked something nobody has answered", "always", "They asked something, and it is waiting for an answer"),
      yes("ended", "The application was withdrawn or closed", "always", "The application ended"),
      TAKEN("application"),
      NO_CONTACT("applicant"),
      { key: "reminders_sent", label: "Reminders already sent", type: "number", sample: 0 },
      { key: "days_since_link", label: "Days since the link was sent", type: "number", unit: "days", clock: "up", sample: 1 },
      { key: "role", label: "Role", type: "text", sample: "House Cleaner" },
    ],
  },
  quote: {
    label: "Quote",
    plural: "quotes",
    agent: "sales",
    goal: { facts: ["accepted", "booked"], done: "accepted or booked", label: "Accepted or booked" },
    amount: "amount",
    facts: [
      { key: "amount", label: "Quote amount", type: "money", sample: 180_00 },
      { key: "work_kind", label: "Kind of client", type: "choice", choices: CLIENT_KINDS, sample: "home" },
      { key: "service_pattern", label: "One time or recurring", type: "choice", choices: [{ value: "one_time", label: "One time" }, { value: "recurring", label: "Recurring" }], sample: "one_time" },
      yes("accepted", "The quote was accepted", "always", "The quote was accepted"),
      yes("booked", "The work was booked", "always", "The work was booked"),
      yes("declined", "The quote was declined", "always", "The quote was declined"),
      yes("no_longer_valid", "The quote expired, was withdrawn or was replaced", "always", "The quote is no longer open"),
      REPLIED("customer"),
      TAKEN("conversation"),
      NO_CONTACT("customer"),
      { key: "days_left", label: "Days until it expires", type: "number", unit: "days", clock: "down", sample: 14 },
      { key: "follow_ups_sent", label: "Follow-ups already sent", type: "number", sample: 0 },
    ],
  },
  proposal: {
    label: "Proposal",
    plural: "proposals",
    agent: "sales",
    goal: { facts: ["accepted"], done: "accepted", label: "Accepted" },
    amount: "amount",
    facts: [
      { key: "amount", label: "Proposal amount", type: "money", sample: 1_450_00 },
      { key: "work_kind", label: "Kind of client", type: "choice", choices: CLIENT_KINDS, sample: "commercial" },
      yes("accepted", "The proposal was accepted", "always", "The proposal was accepted"),
      yes("declined", "The proposal was declined", "always", "The proposal was declined"),
      yes("no_longer_valid", "The proposal expired, was withdrawn or was replaced", "always", "The proposal is no longer open"),
      yes("changes_requested", "They asked for changes", "offered", "They asked for changes"),
      yes("viewed", "They opened the proposal"),
      REPLIED("customer"),
      TAKEN("conversation"),
      NO_CONTACT("customer"),
      { key: "days_left", label: "Days until it expires", type: "number", unit: "days", clock: "down", sample: 14 },
      { key: "follow_ups_sent", label: "Follow-ups already sent", type: "number", sample: 0 },
    ],
  },
  inquiry: {
    label: "Inquiry",
    plural: "inquiries",
    agent: "sales",
    goal: { facts: ["won"], done: "booked", label: "Booked" },
    amount: "estimate",
    facts: [
      { key: "work_kind", label: "Kind of client", type: "choice", choices: CLIENT_KINDS, sample: "home" },
      { key: "estimate", label: "Estimated amount", type: "money", sample: 200_00 },
      yes("quoted", "A quote or proposal was sent", "offered", "A quote was sent"),
      yes("won", "The work was booked", "always", "The work was booked"),
      yes("lost", "The inquiry was closed", "always", "The inquiry was closed"),
      yes("answered", "Your company has answered them"),
      REPLIED("customer"),
      TAKEN("conversation"),
      NO_CONTACT("customer"),
      { key: "follow_ups_sent", label: "Follow-ups already sent", type: "number", sample: 0 },
    ],
  },
  visit: {
    label: "Visit",
    plural: "visits",
    agent: "dispatch",
    amount: "price",
    facts: [
      { key: "work_kind", label: "Kind of client", type: "choice", choices: CLIENT_KINDS, sample: "home" },
      { key: "price", label: "Price of the visit", type: "money", sample: 180_00 },
      { key: "hours_until", label: "Hours until it starts", type: "number", unit: "hours", clock: "down", sample: 48 },
      yes("staffed", "Every cleaner it needs has accepted"),
      yes("arrived", "A cleaner checked in"),
      yes("reported_done", "The crew reported it done"),
      yes("cancelled", "The visit was cancelled", "always", "The visit was cancelled"),
      yes("recurring", "It belongs to a recurring plan"),
      yes("open_complaint", "The client has an open complaint", "offered", "The client has an open complaint"),
      REPLIED("client"),
      TAKEN("client's conversation"),
      NO_CONTACT("client"),
    ],
  },
  cover: {
    label: "Call-out",
    plural: "call-outs",
    agent: "dispatch",
    goal: { facts: ["covered"], done: "covered", label: "Covered" },
    amount: "price",
    facts: [
      { key: "work_kind", label: "Kind of client", type: "choice", choices: CLIENT_KINDS, sample: "home" },
      { key: "price", label: "Price of the visit", type: "money", sample: 180_00 },
      { key: "hours_until", label: "Hours until the visit starts", type: "number", unit: "hours", clock: "down", sample: 6 },
      yes("covered", "A replacement cleaner accepted"),
      yes("search_ended", "Dispatch ran out of cleaners to ask"),
      { key: "asked", label: "Cleaners asked so far", type: "number", sample: 1 },
      yes("cancelled", "The visit was cancelled", "always", "The visit was cancelled"),
      TAKEN("visit"),
    ],
  },
  client: {
    label: "Client",
    plural: "clients",
    agent: "retention",
    goal: { facts: ["visit_ahead"], done: "booked a visit", label: "Booked a visit" },
    facts: [
      { key: "work_kind", label: "Kind of client", type: "choice", choices: CLIENT_KINDS, sample: "home" },
      yes("visit_ahead", "They have a visit coming up", "offered", "They booked a visit"),
      yes("open_complaint", "They have an open complaint", "offered", "They have an open complaint"),
      { key: "days_since_visit", label: "Days since their last visit", type: "number", unit: "days", clock: "up", sample: 30 },
      yes("former", "They are no longer a client", "always", "They are no longer a client"),
      REPLIED("client"),
      TAKEN("client's conversation"),
      NO_CONTACT("client"),
    ],
  },
  client_request: {
    label: "Client request",
    plural: "client requests",
    agent: "customer-care",
    goal: { facts: ["resolved"], done: "resolved or closed", label: "Resolved or closed" },
    facts: [
      { key: "category", label: "What it is about", type: "choice", choices: CARE_KINDS, sample: "complaint" },
      yes("urgent", "It is urgent"),
      yes("answered", "The client has been answered"),
      yes("resolved", "The request is resolved or closed", "always", "The request was closed"),
      TAKEN("request"),
    ],
  },
  prospect: {
    label: "Prospect",
    plural: "prospects",
    agent: "prospector",
    goal: { facts: ["with_sales"], done: "went to Sales", label: "Went to Sales" },
    facts: [
      yes("interested", "They replied with interest"),
      yes("asked_to_stop", "They asked not to be contacted", "always", "They asked not to be contacted"),
      yes("with_sales", "Sales already has them", "always", "Sales has them now"),
      yes("set_aside", "They were set aside or excluded", "always", "They were set aside"),
      yes("paused", "You paused this account", "always", "The account is paused"),
      { key: "locations", label: "Known locations", type: "number", sample: 1 },
    ],
  },
};

export const factOf = (record: RecordKind, key: string): Fact | undefined => RECORD_TYPES[record].facts.find((fact) => fact.key === key);
export const stopsOf = (record: RecordKind, kind: "always" | "offered"): Fact[] => RECORD_TYPES[record].facts.filter((fact) => fact.stop === kind);

// ── What starts a workflow ──────────────────────────────────────────────────────────────────────────

export type Trigger = {
  key: string;
  label: string;
  detail: string;
  record: RecordKind;
  /** The recorded events that start it (lib/events.ts), and for a message, what it was. */
  events: readonly { type: string; purpose?: string }[];
};

export const TRIGGERS: readonly Trigger[] = [
  { key: "application_link_sent", label: "An application link was sent", detail: "Counted from when the email with the link actually went out, not from when it was planned.", record: "application", events: [{ type: "message.sent", purpose: "application_invitation" }] },
  { key: "application_received", label: "An application arrived", detail: "From a job board, your hiring inbox or your application page.", record: "application", events: [{ type: "application.received" }] },
  { key: "quote_sent", label: "A quote was sent", detail: "A quote went to the customer with its link.", record: "quote", events: [{ type: "sales_quote.sent" }] },
  { key: "proposal_sent", label: "A proposal was sent", detail: "A commercial or ongoing proposal went to the customer.", record: "proposal", events: [{ type: "proposal.sent" }] },
  { key: "inquiry_received", label: "A new inquiry arrived", detail: "Someone asked about cleaning, by any channel Sales reads.", record: "inquiry", events: [{ type: "opportunity.created" }] },
  { key: "prospect_handed_to_sales", label: "Prospector handed an interested business to Sales", detail: "The inquiry Sales now has, with what Prospector learned.", record: "inquiry", events: [{ type: "prospector.handed_off" }] },
  { key: "prospect_interested", label: "A prospect replied with interest", detail: "Prospector read a reply as interest and qualified it.", record: "prospect", events: [{ type: "prospector.qualified_reply" }] },
  { key: "visit_booked", label: "A visit was booked", detail: "A new visit is on the calendar.", record: "visit", events: [{ type: "job.created" }] },
  { key: "visit_reported_done", label: "A visit was reported done", detail: "The crew reported the work finished. It is a report, not an approval.", record: "visit", events: [{ type: "job.completion_reported" }] },
  { key: "cleaner_called_out", label: "A cleaner called out", detail: "A visit lost a cleaner who had accepted it.", record: "cover", events: [{ type: "coverage.opened" }] },
  { key: "client_request_opened", label: "A client asked for something", detail: "Care opened a request from a client's message.", record: "client_request", events: [{ type: "care_request.opened" }] },
  { key: "client_feedback_received", label: "A client left feedback", detail: "A client answered a feedback request.", record: "client", events: [{ type: "retention_feedback.received" }] },
  { key: "client_at_risk", label: "A client shows signs of leaving", detail: "Retention noticed something in the client's own records, such as cancelled visits.", record: "client", events: [{ type: "retention_signal.raised" }] },
];
export const triggerOf = (key: string): Trigger | undefined => TRIGGERS.find((row) => row.key === key);

/** The recorded events any trigger listens for, so an event that starts nothing costs nothing. */
export const TRIGGER_EVENTS: ReadonlySet<string> = new Set(TRIGGERS.flatMap((row) => row.events.map((event) => event.type)));

// ── What a step can do ──────────────────────────────────────────────────────────────────────────────

export const ACTION_STATUS = ["supported", "future", "person_only"] as const;
export type ActionStatus = (typeof ACTION_STATUS)[number];

export type ActionInput =
  | { key: string; label: string; type: "text"; required: boolean; max: number; hint?: string }
  | { key: string; label: string; type: "number"; required: boolean; min: number; max: number; preset: number; unit?: string; hint?: string }
  | { key: string; label: string; type: "choice"; required: boolean; choices: readonly { value: string; label: string }[]; preset?: string; /** What a step saved without it does. */ absent?: string; hint?: string };

export type ActionDef = {
  key: string;
  label: string;
  detail: string;
  category: "message" | "people" | "agents" | "dispatch";
  /** Whose work it is. The step runs under this agent's permissions, never the workflow's own. */
  agent: Agent | null;
  records: readonly RecordKind[];
  status: ActionStatus;
  /** Why it can't be used, when it can't. */
  why?: string;
  /** Whom the agent contacts itself while doing it, besides any message the step names, for the review before publishing. */
  alsoContacts?: string;
  /** The permission that decides (lib/permissionCatalog.ts). Null: it reaches nobody outside and changes nothing they see. */
  permission: string | null;
  inputs: readonly ActionInput[];
  /** A message to someone outside, and how it is written. */
  message?: { kind: MessageKind; channels: readonly ("email" | "sms")[]; to: string };
  /**
   * The one piece of work it does for a record. Two workflows never do the same work for the same record, and the
   * Playbook's own version of it stands aside while a workflow has it.
   */
  claim?: string;
  /** A reason to stop that this step itself brings about. It ends every other workflow for the record, not the one that did it. */
  makes?: string;
  /** What Selestial already does by itself for this, and what happens to it while a workflow has the record. */
  replaces?: string;
  /** What may be charged. Words for the review; the ledger decides (lib/billing). */
  cost: "none" | "message" | "ai";
  /** The code that carries it out, for the inventory in the docs. */
  writer: string;
  /** May it be tried again by itself after a passing failure? A message never is: its outbox decides. */
  retry: "outbox" | "safe";
};

const NOTE: ActionInput = { key: "note", label: "What to do", type: "text", required: true, max: 400, hint: "Written for the person who picks it up." };

export const ACTIONS: readonly ActionDef[] = [
  {
    key: "recruiter.email_application_reminder",
    label: "Email a reminder to finish applying",
    detail: "Emails the applicant their own link. It never says anything about a hiring decision.",
    category: "message",
    agent: "recruiter",
    records: ["application"],
    status: "supported",
    permission: "recruiter.follow_up",
    inputs: [],
    message: { kind: "application_reminder", channels: ["email"], to: "the applicant" },
    claim: "application.reminders",
    replaces: "Recruiter's own reminders to finish an application",
    cost: "message",
    writer: "lib/recruiter/outbox.ts queueApplicantMessage",
    retry: "outbox",
  },
  {
    key: "sales.send_quote_follow_up",
    label: "Follow up on the quote",
    detail: "Writes to the customer in the same conversation, with the quote's own link. The price and scope never change.",
    category: "message",
    agent: "sales",
    records: ["quote"],
    status: "supported",
    permission: "sales.follow_up",
    inputs: [],
    message: { kind: "quote_reminder", channels: ["email", "sms"], to: "the customer" },
    claim: "quote.follow_up",
    replaces: "Sales' own quote reminders",
    cost: "message",
    writer: "lib/sales/outbox.ts queueSalesMessage",
    retry: "outbox",
  },
  {
    key: "sales.send_proposal_follow_up",
    label: "Follow up on the proposal",
    detail: "Emails the customer the proposal's own link. The price, scope and terms never change.",
    category: "message",
    agent: "sales",
    records: ["proposal"],
    status: "supported",
    permission: "sales.follow_up",
    inputs: [],
    message: { kind: "proposal_reminder", channels: ["email"], to: "the customer" },
    claim: "proposal.follow_up",
    cost: "message",
    writer: "lib/sales/outbox.ts queueSalesMessage",
    retry: "outbox",
  },
  {
    key: "sales.send_inquiry_follow_up",
    label: "Follow up on the inquiry",
    detail: "Writes to the person who asked, on the channel they used.",
    category: "message",
    agent: "sales",
    records: ["inquiry"],
    status: "supported",
    permission: "sales.follow_up",
    inputs: [],
    message: { kind: "inquiry_follow_up", channels: ["email", "sms"], to: "the customer" },
    claim: "inquiry.follow_up",
    replaces: "Sales' own reminders on an unanswered inquiry",
    cost: "message",
    writer: "lib/sales/outbox.ts queueSalesMessage",
    retry: "outbox",
  },
  {
    key: "dispatch.find_cover",
    label: "Find replacement cover",
    detail: "Asks eligible cleaners one at a time, by Dispatch's own rules: skills, availability, distance and travel time. The first to accept gets the visit.",
    category: "dispatch",
    agent: "dispatch",
    records: ["cover"],
    status: "supported",
    permission: "dispatch.run_backup_coverage",
    inputs: [
      { key: "offer_minutes", label: "Minutes each cleaner has to answer", type: "number", required: true, min: 5, max: 240, preset: 10, unit: "minutes" },
      { key: "max_attempts", label: "Most cleaners to ask", type: "number", required: true, min: 1, max: 10, preset: 5 },
    ],
    claim: "cover.search",
    replaces: "Dispatch's own search for cover",
    alsoContacts: "your cleaners, to offer the visit",
    cost: "message",
    writer: "lib/dispatch/workflow.ts coverJob",
    retry: "safe",
  },
  {
    key: "care.message_client",
    label: "Update the client about the visit",
    detail: "Texts or emails the client on the visit. One update for each step, never a new time or a refund.",
    category: "message",
    agent: "customer-care",
    records: ["visit", "cover"],
    status: "supported",
    permission: "care.send_update",
    inputs: [{ key: "channel", label: "Send by", type: "choice", required: true, choices: [{ value: "best", label: "Text, or email if they can't be texted" }, { value: "email", label: "Email" }, { value: "sms", label: "Text" }], preset: "best" }],
    message: { kind: "client_update", channels: ["email", "sms"], to: "the client" },
    claim: "visit.client_updates",
    cost: "message",
    writer: "lib/workflows/custom/clientMessage.ts queueClientUpdate",
    retry: "outbox",
  },
  {
    key: "retention.check_in",
    label: "Check in with the client",
    detail: "Texts or emails the client after a visit or a sign they may leave. No offer, credit or discount.",
    category: "message",
    agent: "retention",
    records: ["visit", "client"],
    status: "supported",
    permission: "retention.request_feedback",
    inputs: [{ key: "channel", label: "Send by", type: "choice", required: true, choices: [{ value: "best", label: "Text, or email if they can't be texted" }, { value: "email", label: "Email" }, { value: "sms", label: "Text" }], preset: "best" }],
    message: { kind: "client_check_in", channels: ["email", "sms"], to: "the client" },
    claim: "client.check_in",
    cost: "message",
    writer: "lib/workflows/custom/clientMessage.ts queueClientUpdate",
    retry: "outbox",
  },
  {
    key: "prospector.hand_to_sales",
    label: "Hand the prospect to Sales",
    detail: "Sales gets one inquiry with everything Prospector learned, and Prospector stops writing to them.",
    category: "agents",
    agent: "prospector",
    records: ["prospect"],
    status: "supported",
    permission: "prospector.hand_off",
    inputs: [],
    claim: "prospect.hand_off",
    makes: "with_sales",
    replaces: "Prospector's own hand-off, which does the same once",
    cost: "none",
    writer: "lib/prospector/handoff.ts handOff",
    retry: "safe",
  },
  {
    key: "team.open_task",
    label: "Give a person a task",
    detail: "Opens one task about the record, with your note and a due time.",
    category: "people",
    agent: null,
    records: RECORDS,
    status: "supported",
    permission: null,
    inputs: [
      { key: "title", label: "Task", type: "text", required: true, max: 160 },
      NOTE,
      { key: "due_hours", label: "Due within", type: "number", required: true, min: 1, max: 720, preset: 24, unit: "hours" },
    ],
    cost: "none",
    writer: "lib/taskState.ts openTask",
    retry: "safe",
  },
  {
    key: "team.hand_off",
    label: "Hand it to another department",
    detail: "Opens one hand-off in that department's queue with the record and what it has to decide.",
    category: "agents",
    agent: null,
    records: RECORDS,
    status: "supported",
    permission: null,
    inputs: [
      { key: "queue", label: "Department", type: "choice", required: true, choices: [{ value: "quality", label: "Quality" }, { value: "customer_care", label: "Care" }, { value: "sales", label: "Sales" }, { value: "recruiter", label: "Recruiter" }, { value: "finance", label: "Revenue" }] },
      { ...NOTE, label: "What they have to decide" },
      { key: "due_hours", label: "Due within", type: "number", required: true, min: 1, max: 720, preset: 24, unit: "hours" },
    ],
    cost: "none",
    writer: "lib/dispatch/handoffs.ts handOff",
    retry: "safe",
  },
  {
    key: "team.ask_agent",
    label: "Ask an agent to work on it",
    detail: "Gives the record and your instructions to one of the eight agents. It works within its own permissions and asks you first wherever they say so.",
    category: "agents",
    agent: null,
    records: RECORDS,
    status: "supported",
    permission: null,
    inputs: [
      {
        key: "agent",
        label: "Agent",
        type: "choice",
        required: true,
        choices: [
          { value: "sales", label: "Sales" },
          { value: "recruiter", label: "Recruiter" },
          { value: "dispatch", label: "Dispatch" },
          { value: "quality", label: "Quality" },
          { value: "customer-care", label: "Care" },
          { value: "retention", label: "Retention" },
          { value: "marketing", label: "Marketing" },
          { value: "prospector", label: "Prospector" },
        ],
      },
      { key: "note", label: "What you want done", type: "text", required: true, max: 600 },
      {
        key: "then",
        label: "Before the next step",
        type: "choice",
        required: false,
        choices: [
          { value: "wait", label: "Wait until the agent has finished" },
          { value: "go_on", label: "Go on straight away" },
        ],
        preset: "wait",
        // Steps published before December 2026 have no answer here, and keep doing what they did.
        absent: "go_on",
        hint: "Waiting covers what it asks other agents and you. After 3 days without an end, the step counts as failed.",
      },
    ],
    cost: "ai",
    writer: "agents/runtime/runs.ts enqueueAgentRun",
    retry: "safe",
  },
  // ── Listed so a person or AI is told, never offered as a step ──
  { key: "recruiter.decide", label: "Approve or reject an applicant", detail: "A hiring decision.", category: "people", agent: "recruiter", records: ["application"], status: "person_only", why: "Only a person makes hiring decisions. Use Give a person a task.", permission: null, inputs: [], cost: "none", writer: "", retry: "safe" },
  { key: "finance.charge_or_refund", label: "Take a payment, refund or credit", detail: "Moves money.", category: "people", agent: null, records: RECORDS, status: "person_only", why: "Only a person moves money. Use Give a person a task.", permission: null, inputs: [], cost: "none", writer: "", retry: "safe" },
  { key: "sales.change_price", label: "Change a price or give a discount", detail: "Changes what the customer pays.", category: "people", agent: "sales", records: ["quote", "proposal", "inquiry"], status: "person_only", why: "Workflows never change a price. Use Give a person a task.", permission: null, inputs: [], cost: "none", writer: "", retry: "safe" },
  { key: "marketing.spend", label: "Start or raise ad spending", detail: "Spends money on ads.", category: "people", agent: "marketing", records: RECORDS, status: "person_only", why: "The Owner approves ad spending. Ask Marketing to prepare a campaign for review instead.", permission: null, inputs: [], cost: "none", writer: "", retry: "safe" },
  { key: "team.phone_call", label: "Place a phone call", detail: "Calls someone.", category: "message", agent: null, records: RECORDS, status: "future", why: "Selestial doesn't place calls from a workflow yet. Give a person a task to call.", permission: null, inputs: [], cost: "message", writer: "", retry: "outbox" },
  { key: "accounting.update_books", label: "Update QuickBooks", detail: "Writes to your books.", category: "agents", agent: null, records: RECORDS, status: "future", why: "Workflows can't write to QuickBooks yet.", permission: null, inputs: [], cost: "none", writer: "", retry: "safe" },
  { key: "team.webhook", label: "Send to another app", detail: "Calls a web address you choose.", category: "agents", agent: null, records: RECORDS, status: "future", why: "Workflows can't call other apps yet. Your existing Selestial API webhooks still work.", permission: null, inputs: [], cost: "none", writer: "", retry: "safe" },
];
export const actionOf = (key: string): ActionDef | undefined => ACTIONS.find((row) => row.key === key);

export const AGENT_LABELS: Record<string, string> = { sales: "Sales", recruiter: "Recruiter", dispatch: "Dispatch", quality: "Quality", "customer-care": "Care", retention: "Retention", marketing: "Marketing", prospector: "Prospector" };

/** Whether a step can be added for this record, and why not. */
export function actionFits(action: ActionDef, record: RecordKind): { ok: true } | { ok: false; why: string } {
  if (action.status !== "supported") return { ok: false, why: action.why ?? "This isn't available yet." };
  if (!action.records.includes(record)) return { ok: false, why: `This works on ${action.records.map((one) => RECORD_TYPES[one].plural).join(", ")}, and this workflow works on ${RECORD_TYPES[record].plural}.` };
  return { ok: true };
}
