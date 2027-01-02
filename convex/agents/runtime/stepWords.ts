/**
 * Plain words for one step of an agent's work, as the person watching sees it: "Publishing the booking form"
 * while it runs, "Published the booking form" once it ran, with the result's own summary under it. What a tool was
 * given and what it returned are never shown: they are fields and ids, which say nothing to a person. The wrapper tools (use_app_action, look_up, prepare_draft) are
 * named for the action inside them, never for the wrapper.
 */
import { plainLine } from "../../lib/chat/plain";
import { TOOL_BY_NAME } from "../../lib/chat/tools";

/** The agents' own tools, in the words Company Chat uses for its tools (ChatTool.label). */
const AGENT_LABELS: Record<string, string> = {
  ask_agent: "Asking another agent",
  assign_role: "Assigning the role",
  assess_staffing: "Checking who could cover the gap",
  cancel_subscription: "Stopping a watch",
  check_availability: "Checking availability",
  check_recurring_coverage: "Checking recurring coverage",
  cleaner_pass_rates: "Checking cleaners' pass rates",
  close_applications: "Closing applications",
  draft_customer_question: "Drafting a question for the customer",
  draft_offer: "Drafting the offer",
  draft_post: "Drafting a post",
  escalate_complaint: "Escalating the complaint",
  escalate_visit: "Escalating the visit",
  explain_case: "Explaining the case",
  find_quiet_customers: "Finding quiet customers",
  follow_up_later: "Setting a follow-up",
  get_agent_activity: "Reading what the agents did",
  get_agent_status: "Checking on the agents",
  get_shared_context: "Reading what is known about this",
  hand_off: "Handing the work over",
  list_accounts: "Listing accounts",
  list_subscriptions: "Listing what I'm waiting for",
  list_waiting_opportunities: "Checking waiting inquiries",
  notify_owner: "Telling the owner",
  open_concern: "Opening a concern",
  open_coverage_request: "Asking cleaners to cover a visit",
  prepare_quote: "Preparing the quote",
  price_quote: "Working out the price",
  propose_reassignment: "Proposing a reassignment",
  publish_application: "Publishing the application",
  publish_booking_form: "Publishing the booking form",
  read_account: "Reading the account",
  read_care_request: "Reading the request",
  read_customer_cases: "Reading the customer's history",
  read_marketing_context: "Reading the marketing context",
  read_campaign_results: "Reading campaign results",
  read_opportunity: "Reading the inquiry",
  read_retention_signals: "Checking retention signals",
  read_visit_evidence: "Reading the visit's evidence",
  recall: "Checking what I remember",
  record_finding: "Recording a finding",
  record_research: "Recording research",
  remember: "Remembering this",
  repeat_work: "Setting up repeating work",
  reply_to_agent: "Answering the agent",
  request_clarification: "Asking for a missing detail",
  request_booking: "Requesting the booking",
  request_cleaner_evidence: "Asking the cleaner for evidence",
  reschedule_visit: "Rescheduling the visit",
  review_visit: "Reviewing the visit",
  schedule_follow_up: "Scheduling a follow-up",
  score_applicant: "Checking the applicant against the role",
  ask_for_missing_answers: "Asking for what's missing",
  search_saved_drafts: "Searching saved drafts",
  send_application_invitation: "Sending the application invitation",
  send_application_reminder: "Sending an application reminder",
  send_check_in: "Sending a check-in",
  send_follow_up: "Sending a follow-up",
  send_interview_scheduling: "Sending interview times",
  send_message: "Sending the message",
  send_quote: "Sending the quote",
  send_screening_question: "Sending a screening question",
  share_context: "Sharing this with the agents",
  start_onboarding: "Starting onboarding",
  stop_repeating: "Stopping the repeating work",
  subscribe_to_event: "Setting up a watch",
  view_visit_photos: "Looking at the visit's photos",
  look_up: "Looking something up",
  prepare_draft: "Preparing a draft",
  use_app_action: "Working in Selestial",
  use_agent_tool: "Using another agent's tool",
};

/** Tools that carry the real action inside them as { tool, arguments }. */
const WRAPPERS = new Set(["use_app_action", "look_up", "prepare_draft", "use_agent_tool"]);

const IRREGULAR: Record<string, string> = {
  send: "Sent", writ: "Wrote", find: "Found", read: "Read", mak: "Made", gett: "Got", sett: "Set", runn: "Ran",
  putt: "Put", build: "Built", pay: "Paid", tell: "Told", giv: "Gave", tak: "Took", hold: "Held", keep: "Kept",
  leav: "Left", see: "Saw", choos: "Chose", buy: "Bought", think: "Thought", bring: "Brought", spend: "Spent",
  lend: "Lent", hand: "Handed", show: "Showed", add: "Added",
};

/** "Creating a task" → "Created a task"; "Sending the quote" → "Sent the quote". Unchanged when not "-ing" first. */
export function pastTense(label: string): string {
  const match = /^(\w+?)ing\b(.*)$/i.exec(label);
  if (!match) return label;
  const stem = match[1].toLowerCase();
  const rest = match[2];
  if (IRREGULAR[stem]) return `${IRREGULAR[stem]}${rest}`;
  let past: string;
  if (/(.)\1$/.test(stem) && !/(ll|ss|ff|zz)$/.test(stem)) past = `${stem}ed`; // stopp → stopped
  else if (/[^aeiou]y$/.test(stem)) past = `${stem.slice(0, -1)}ied`; // copy → copied
  else if (/e$/.test(stem)) past = `${stem}d`; // free → freed
  else past = `${stem}ed`; // creat → created, check → checked
  return `${past.charAt(0).toUpperCase()}${past.slice(1)}${rest}`;
}

/** "list_waiting_opportunities" → "List waiting opportunities". */
export function plainName(name: string): string {
  const words = name.replace(/^t_/, "").replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function parse(json: string | null | undefined): unknown {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** The action a step really ran, and its arguments: the wrapper's inner tool, or the tool itself. */
export function innerCall(tool: string, input: unknown): { name: string; args: Record<string, unknown> } {
  const outer = record(input) ?? {};
  if (WRAPPERS.has(tool) && typeof outer.tool === "string" && outer.tool) {
    const args = typeof outer.arguments === "string" ? record(parse(outer.arguments)) : record(outer.arguments);
    return { name: outer.tool, args: args ?? {} };
  }
  return { name: tool, args: outer };
}

/** What the person sees while the action runs: "Creating a task". */
export function actionLabel(name: string): string {
  return TOOL_BY_NAME.get(name)?.label ?? AGENT_LABELS[name] ?? plainName(name);
}

export type StepWords = {
  /** "Created a task", or "Creating a task" while it waits on a person. */
  title: string;
  /** One line under it: the result's summary, why it stopped, or what it waits on. */
  detail: string | null;
};

/**
 * What a person reads when a step didn't go through for a reason that is ours (the model left something out, a tool broke, it
 * asked for the same thing again). The real reason stays in the log for staff; the agent reads it too, and tries another way.
 */
const OURS: Record<string, string> = {
  invalid: "That needed another detail, so nothing was done yet.",
  error: "That didn't go through, and nothing was changed.",
  repeated: "Already done, so it wasn't done twice.",
};

/** Plain words for one logged tool step. What went in and came back as data is never part of them. */
export function stepWords(step: { tool: string | null; decision: string | null; why: string | null; input: string | null; output: string | null }): StepWords {
  const call = innerCall(step.tool ?? "tool", parse(step.input));
  const label = actionLabel(call.name);
  const output = record(parse(step.output));
  const summary = output && typeof output.summary === "string" ? output.summary : null;
  const decision = step.decision ?? "";
  const done = decision === "executed" || decision === "executed_reported" || decision === "read" || decision === "repeated";
  const title = done ? pastTense(label) : label;
  let detail: string | null;
  if (decision in OURS) detail = OURS[decision];
  else if (done) detail = summary;
  else if (decision === "proposed") detail = "Waiting for your approval";
  else detail = step.why ?? (output && typeof output.why === "string" ? output.why : null);
  return { title, detail: plainLine(detail) };
}

// ── For the activity log only ────────────────────────────────────────────────────────────────────

const ID_LIKE = /^[a-z0-9]{24,40}$/;
const KEY_WORDS: Record<string, string> = { jobId: "Visit", customerId: "Customer", cleanerId: "Cleaner", serviceId: "Service", amountCents: "Amount", body: "Message", text: "Message", to: "To" };

function keyWords(key: string): string {
  if (KEY_WORDS[key]) return KEY_WORDS[key];
  const spaced = key.replace(/Id$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function valueWords(key: string, value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return /cents$/i.test(key) ? `$${(value / 100).toFixed(2)}` : String(value);
  if (typeof value === "string") {
    if (ID_LIKE.test(value)) return null; // a record id says nothing to a person
    return value.length > 160 ? `${value.slice(0, 157)}…` : value;
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => (typeof item === "string" || typeof item === "number" ? String(item) : null)).filter((item): item is string => item !== null && !ID_LIKE.test(item));
    return items.length ? items.slice(0, 6).join(", ") + (items.length > 6 ? ` +${items.length - 6}` : "") : null;
  }
  return null;
}

/** Up to six readable facts from an object: { label, value }. Ids, nested objects and empty values are left out. */
export function facts(source: Record<string, unknown> | null, max = 6): { label: string; value: string }[] {
  if (!source) return [];
  const out: { label: string; value: string }[] = [];
  for (const [key, value] of Object.entries(source)) {
    if (key === "ok" || key === "summary" || key === "link" || key === "record") continue;
    const words = valueWords(key, value);
    if (words) out.push({ label: keyWords(key), value: words });
    if (out.length >= max) break;
  }
  return out;
}

/** What a step used and what came back, as a few readable facts: the evidence on Agent activity. Never shown in a chat. */
export function stepFacts(step: { tool: string | null; decision: string | null; input: string | null; output: string | null }): { inputFacts: { label: string; value: string }[]; resultFacts: { label: string; value: string }[] } {
  const output = record(parse(step.output));
  const result = output ? (record(output.result) ?? output) : null;
  const done = step.decision === "executed" || step.decision === "executed_reported" || step.decision === "read" || step.decision === "repeated";
  return { inputFacts: facts(innerCall(step.tool ?? "tool", parse(step.input)).args), resultFacts: done ? facts(result) : [] };
}

/** The actions a model turn asked for, by their plain labels, for the line shown while they run. */
export function pendingLabels(output: string | null): string[] {
  const names = parse(output);
  if (!Array.isArray(names)) return [];
  return names.filter((name): name is string => typeof name === "string").map(actionLabel);
}
