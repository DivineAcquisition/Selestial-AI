/**
 * Verified outcome tracking. Each supported workflow names the evidence that its action happened and, separately,
 * the evidence that what the action was for came about. Both come from authoritative records and provider events
 * (lib/events.ts calls `trackOutcome` for the event types below); a model never marks its own objective achieved.
 *
 *   Workflow                Action evidence                         Outcome evidence
 *   applicant_follow_up     the provider accepted the message        the applicant submitted the form or replied
 *   interview_coordination  the provider accepted the invitation     the interview booking was confirmed
 *   staffing_request        the receiver accepted the handoff        the forecast no longer shows the shortfall
 *   quote_follow_up         the provider accepted the follow-up      the quote was accepted, declined or expired
 *   customer_issue          a Care step was carried out              the request was resolved, or a person closed it
 *   retention_outreach      the provider accepted the message        the customer left feedback, or booked again
 *
 * A booking after outreach is an association, not a result the outreach caused: it is stored as `associated` and
 * the words never say the outreach brought it. Silence is not a failure: when the window ends with no evidence the
 * row says plainly that the outcome did not come about in that time, and the agent's normal follow-ups go on.
 *
 * One open row per company, workflow and key: another reminder to the same applicant adds an attempt and moves the
 * window instead of opening a second row. Nothing here sends a message or changes the records it reads.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Agent } from "../lib/statuses";
import type { OutcomeState, OutcomeWorkflow } from "./schema";

export const OUTCOME_RULES_VERSION = "outcomes-2026-12-10";
const DAY = 24 * 60 * 60 * 1000;
const HISTORY = 12;

export const OPEN_STATES: ReadonlySet<OutcomeState> = new Set(["proposed", "authorized", "attempted", "completed", "awaiting_evidence", "owner_needed"]);

type WorkflowDef = { agent: Agent; label: string; windowDays: number; action: string; outcome: string };
export const WORKFLOWS: Record<OutcomeWorkflow, WorkflowDef> = {
  applicant_follow_up: { agent: "recruiter", label: "Applicant follow-up", windowDays: 7, action: "The message provider accepted the message.", outcome: "The applicant submitted the form or replied." },
  interview_coordination: { agent: "recruiter", label: "Interview coordination", windowDays: 7, action: "The message provider accepted the invitation.", outcome: "The interview booking was confirmed." },
  staffing_request: { agent: "dispatch", label: "Staffing request", windowDays: 14, action: "Recruiter accepted the handoff.", outcome: "The capacity forecast no longer shows the shortfall: the open visits have cleaners who accepted them." },
  quote_follow_up: { agent: "sales", label: "Quote follow-up", windowDays: 14, action: "The message provider accepted the follow-up.", outcome: "The quote was accepted, declined or expired." },
  customer_issue: { agent: "customer-care", label: "Customer issue", windowDays: 14, action: "A Care step was carried out.", outcome: "The request was resolved with its evidence, or a person closed it." },
  retention_outreach: { agent: "retention", label: "Retention outreach", windowDays: 21, action: "The message provider accepted the message.", outcome: "The customer answered, or booked again (counted as associated, not caused)." },
};

/** Message purposes whose sending is a tracked action. */
const PURPOSE_WORKFLOW: Partial<Record<Doc<"messages">["purpose"], OutcomeWorkflow>> = {
  application_invitation: "applicant_follow_up",
  application_follow_up: "applicant_follow_up",
  information_request: "applicant_follow_up",
  interview_invitation: "interview_coordination",
  sales_follow_up: "quote_follow_up",
  return_offer: "retention_outreach",
  feedback_request: "retention_outreach",
};

export const OUTCOME_EVENTS: ReadonlySet<string> = new Set([
  "message.sent",
  "message.reconciled_sent",
  "message.not_sent",
  "message.bounced",
  "message.complained",
  "application.form_submitted",
  "application.reply_received",
  "interview.confirmed",
  "sales_quote.accepted",
  "sales_quote.declined",
  "sales_quote.expired",
  "booking.confirmed",
  "retention_feedback.received",
  "care_step.done",
  "care_request.resolved",
  "care_request.closed_no_action",
  "care_request.waiting_owner",
]);

export type OutcomeEvent = {
  companyId: Id<"companies">;
  type: string;
  actor: { kind: string; memberId?: Id<"members"> };
  subject: { table: string; id: string };
  data?: Record<string, unknown>;
};

// ── Words ───────────────────────────────────────────────────────────────────────────────────────────────────

const first = (name: string) => name.trim().split(/\s+/)[0] || name;

/** The owner-facing sentence for a row in a state. Pure. */
export function summaryFor(workflow: OutcomeWorkflow, state: OutcomeState, about: string, detail?: string): string {
  const who = first(about);
  const extra = detail ? ` ${detail}` : "";
  switch (workflow) {
    case "applicant_follow_up":
      if (state === "verified") return `${who} answered after Recruiter's message.${extra}`;
      if (state === "not_achieved") return `Recruiter sent the reminder; ${who} hasn't finished their application yet. That's not a failure: Recruiter's normal follow-ups go on.`;
      if (state === "owner_needed") return `Recruiter's message to ${who} didn't get through.${extra}`;
      return `Recruiter sent the reminder. We're waiting for ${who} to finish their application.`;
    case "interview_coordination":
      if (state === "verified") return `${who} booked their interview.${extra}`;
      if (state === "not_achieved") return `Recruiter invited ${who} to interview; no time was booked within a week.`;
      if (state === "owner_needed") return `Recruiter's interview invitation to ${who} didn't get through.${extra}`;
      return `Recruiter invited ${who} to interview. We're waiting for them to pick a time.`;
    case "staffing_request":
      if (state === "verified") return `The staffing shortfall cleared: the open visits now have cleaners who accepted them.${extra}`;
      if (state === "not_achieved") return `The staffing shortfall is still open two weeks after Recruiter took it.${extra}`;
      if (state === "unverifiable") return `The staffing shortfall was closed before it could be checked.${extra}`;
      if (state === "owner_needed") return `Dispatch found a staffing shortfall, but Recruiter isn't switched on to work on it. Decide the next step on Recruiter's task.${extra}`;
      return `Recruiter accepted Dispatch's staffing request. We're waiting for the short days' visits to be accepted.`;
    case "quote_follow_up":
      if (state === "verified") return `${who} accepted the quote.${extra}`;
      if (state === "not_achieved") return detail ? `Sales followed up with ${who}. ${detail}` : `Sales followed up with ${who}; the quote is still unresolved after two weeks.`;
      if (state === "owner_needed") return `Sales's follow-up to ${who} didn't get through.${extra}`;
      return `Sales followed up with ${who}. We're waiting to hear whether they accept the quote.`;
    case "customer_issue":
      if (state === "verified") return `${who}'s request is resolved.${extra}`;
      if (state === "unverifiable") return `${who}'s request was closed without a recorded resolution.${extra}`;
      if (state === "not_achieved") return `${who}'s request is still open two weeks after Care acted on it.`;
      if (state === "owner_needed") return `${who}'s request needs a person's decision.${extra}`;
      return `Care acted on ${who}'s request. We're waiting for it to be resolved.`;
    case "retention_outreach":
      if (state === "verified") return `${who} answered Retention's message.${extra}`;
      if (state === "not_achieved") return `Retention reached out to ${who}; no answer or booking in three weeks.`;
      if (state === "owner_needed") return `Retention's message to ${who} didn't get through.${extra}`;
      return `Retention reached out to ${who}. We're waiting to hear back.`;
  }
}

// ── Writing rows ────────────────────────────────────────────────────────────────────────────────────────────

async function openRow(ctx: MutationCtx, companyId: Id<"companies">, workflow: OutcomeWorkflow, key: string): Promise<Doc<"outcomeRecords"> | null> {
  return ctx.db
    .query("outcomeRecords")
    .withIndex("by_company_workflow_key_open", (q) => q.eq("companyId", companyId).eq("workflow", workflow).eq("key", key).eq("open", true))
    .order("desc")
    .first();
}

function withHistory(row: Pick<Doc<"outcomeRecords">, "history"> | null, state: OutcomeState, at: number, words: string) {
  return [...(row?.history ?? []), { state, at, words: words.slice(0, 300) }].slice(-HISTORY);
}

/**
 * Records an action on a key: opens the row, or adds an attempt to the open one and moves its window. A row waiting
 * for the Owner stays with them until a later action gets through.
 */
export async function recordAction(
  ctx: MutationCtx,
  input: { companyId: Id<"companies">; workflow: OutcomeWorkflow; key: string; about: string; agent?: Agent; state: OutcomeState; kind: string; ref: { table: string; id: string }; at?: number; detail?: string; handoffId?: Id<"agentHandoffs">; situationId?: Id<"situations"> },
): Promise<Id<"outcomeRecords">> {
  const at = input.at ?? Date.now();
  const def = WORKFLOWS[input.workflow];
  const summary = summaryFor(input.workflow, input.state, input.about, input.detail);
  const existing = await openRow(ctx, input.companyId, input.workflow, input.key);
  const fields = {
    state: input.state,
    action: { kind: input.kind, ref: input.ref, at },
    summary,
    windowEndsAt: at + def.windowDays * DAY,
    updatedAt: at,
    ...(input.handoffId ? { handoffId: input.handoffId } : {}),
    ...(input.situationId ? { situationId: input.situationId } : {}),
  };
  if (existing) {
    await ctx.db.patch(existing._id, { ...fields, attempts: existing.attempts + 1, history: withHistory(existing, input.state, at, summary) });
    return existing._id;
  }
  return ctx.db.insert("outcomeRecords", {
    companyId: input.companyId,
    workflow: input.workflow,
    agent: input.agent ?? def.agent,
    key: input.key,
    open: true,
    about: input.about.slice(0, 120),
    attempts: 1,
    history: withHistory(null, input.state, at, summary),
    rulesVersion: OUTCOME_RULES_VERSION,
    createdAt: at,
    ...fields,
  });
}

/** Moves the open row for a key to a new state, with the outcome's evidence when it closes. No open row: nothing. */
export async function recordOutcome(
  ctx: MutationCtx,
  input: { companyId: Id<"companies">; workflow: OutcomeWorkflow; key: string; state: OutcomeState; kind: string; ref?: { table: string; id: string }; attribution?: "direct" | "associated"; at?: number; detail?: string },
): Promise<Doc<"outcomeRecords"> | null> {
  const row = await openRow(ctx, input.companyId, input.workflow, input.key);
  if (!row) return null;
  return settle(ctx, row, input);
}

async function settle(ctx: MutationCtx, row: Doc<"outcomeRecords">, input: { state: OutcomeState; kind: string; ref?: { table: string; id: string }; attribution?: "direct" | "associated"; at?: number; detail?: string }) {
  const at = input.at ?? Date.now();
  const open = OPEN_STATES.has(input.state);
  const summary = summaryFor(row.workflow, input.state, row.about, input.detail);
  await ctx.db.patch(row._id, {
    state: input.state,
    open,
    summary,
    updatedAt: at,
    history: withHistory(row, input.state, at, summary),
    // A row handed to the Owner gets a fresh window for them to act in.
    ...(input.state === "owner_needed" ? { windowEndsAt: at + WORKFLOWS[row.workflow].windowDays * DAY } : {}),
    ...(open ? {} : { closedAt: at, outcome: { kind: input.kind, ...(input.ref ? { ref: input.ref } : {}), at, attribution: input.attribution ?? "associated" } }),
  });
  return (await ctx.db.get(row._id))!;
}

// ── From events ─────────────────────────────────────────────────────────────────────────────────────────────

/** Called by recordEvent for OUTCOME_EVENTS. Reads the records the event names; never throws for a missing one. */
export async function trackOutcome(ctx: MutationCtx, event: OutcomeEvent): Promise<void> {
  const { companyId, type, subject } = event;
  const at = Date.now();

  if (subject.table === "messages") {
    const message = await ctx.db.get(subject.id as Id<"messages">);
    if (!message || message.companyId !== companyId) return;
    const workflow = PURPOSE_WORKFLOW[message.purpose];
    if (!workflow) return;
    const target = await messageTarget(ctx, message);
    if (!target) return;
    const ref = { table: "messages", id: message._id };
    if (type === "message.sent" || type === "message.reconciled_sent") {
      await recordAction(ctx, { companyId, workflow, key: target.key, about: target.about, state: "awaiting_evidence", kind: "message_sent", ref, at });
    } else if (type === "message.not_sent") {
      const open = await openRow(ctx, companyId, workflow, target.key);
      // A message held back by policy before anything went out is the Owner's to look at only when nothing else is in flight.
      if (!open) await recordAction(ctx, { companyId, workflow, key: target.key, about: target.about, state: "owner_needed", kind: "message_not_sent", ref, at, detail: "The sending rules held it back; see the message for why." });
    } else {
      await recordOutcome(ctx, { companyId, workflow, key: target.key, state: "owner_needed", kind: type === "message.bounced" ? "bounced" : "complained", ref, at, detail: type === "message.bounced" ? "The address rejected it." : "They marked it as unwanted, so no more are sent." });
    }
    return;
  }

  if (type === "application.form_submitted" || type === "application.reply_received") {
    const application = await ctx.db.get(subject.id as Id<"applications">);
    if (!application || application.companyId !== companyId) return;
    const ref = { table: "applications", id: application._id };
    const direct = type === "application.reply_received";
    for (const key of [`application:${application._id}`, `applicant:${application.applicantId}`]) {
      const done = await recordOutcome(ctx, { companyId, workflow: "applicant_follow_up", key, state: "verified", kind: direct ? "applicant_replied" : "form_submitted", ref, attribution: direct ? "direct" : "associated", at, detail: direct ? "They replied." : "They submitted the application form." });
      if (done) break;
    }
    return;
  }

  if (type === "interview.confirmed") {
    const applicationId = typeof event.data?.applicationId === "string" ? event.data.applicationId : null;
    if (!applicationId) return;
    await recordOutcome(ctx, { companyId, workflow: "interview_coordination", key: `application:${applicationId}`, state: "verified", kind: "interview_confirmed", ref: subject, attribution: "direct", at, detail: "The booking is confirmed." });
    return;
  }

  if (type.startsWith("sales_quote.")) {
    const quote = await ctx.db.get(subject.id as Id<"salesQuotes">);
    if (!quote || quote.companyId !== companyId) return;
    const accepted = type === "sales_quote.accepted";
    await recordOutcome(ctx, {
      companyId,
      workflow: "quote_follow_up",
      key: `customer:${quote.customerId}`,
      state: accepted ? "verified" : "not_achieved",
      kind: type.slice("sales_quote.".length),
      ref: subject,
      attribution: accepted && event.data?.via === "quote_link" ? "direct" : "associated",
      at,
      ...(accepted ? {} : { detail: type === "sales_quote.declined" ? "They declined the quote." : "The quote expired without an answer." }),
    });
    return;
  }

  if (type === "retention_feedback.received" || type === "booking.confirmed") {
    const row = type === "booking.confirmed" ? await ctx.db.get(subject.id as Id<"bookings">) : await ctx.db.get(subject.id as Id<"retentionFeedback">);
    if (!row || row.companyId !== companyId) return;
    const booking = type === "booking.confirmed";
    await recordOutcome(ctx, {
      companyId,
      workflow: "retention_outreach",
      key: `customer:${row.customerId}`,
      state: "verified",
      kind: booking ? "booked_again" : "feedback_received",
      ref: subject,
      attribution: booking ? "associated" : "direct",
      at,
      detail: booking ? "They have since booked again; that's counted as associated, not as a result of the message." : "They left feedback.",
    });
    return;
  }

  if (type === "care_step.done") {
    const step = await ctx.db.get(subject.id as Id<"careSteps">);
    if (!step || step.companyId !== companyId) return;
    const request = await ctx.db.get(step.requestId);
    if (!request) return;
    await recordAction(ctx, { companyId, workflow: "customer_issue", key: `care:${request._id}`, about: await customerName(ctx, request.customerId), state: "awaiting_evidence", kind: `care_step:${step.kind}`, ref: subject, at });
    return;
  }

  if (type.startsWith("care_request.")) {
    const key = `care:${subject.id}`;
    if (type === "care_request.resolved") {
      await recordOutcome(ctx, { companyId, workflow: "customer_issue", key, state: "verified", kind: "resolved", ref: subject, attribution: "direct", at });
    } else if (type === "care_request.closed_no_action") {
      const byPerson = event.actor.kind === "member";
      await recordOutcome(ctx, { companyId, workflow: "customer_issue", key, state: byPerson ? "verified" : "unverifiable", kind: byPerson ? "closed_by_person" : "closed_no_action", ref: subject, attribution: "direct", at, detail: byPerson ? "A person on the team closed it." : undefined });
    } else if (type === "care_request.waiting_owner") {
      await recordOutcome(ctx, { companyId, workflow: "customer_issue", key, state: "owner_needed", kind: "waiting_owner", ref: subject, at });
    }
  }
}

async function customerName(ctx: MutationCtx, customerId: Id<"customers"> | undefined): Promise<string> {
  const customer = customerId ? await ctx.db.get(customerId) : null;
  return customer?.name || "The customer";
}

/** What a tracked message is about: the application or applicant, or the customer. */
async function messageTarget(ctx: MutationCtx, message: Doc<"messages">): Promise<{ key: string; about: string } | null> {
  if (message.applicationId || message.applicantId) {
    const application = message.applicationId ? await ctx.db.get(message.applicationId) : null;
    const applicantId = application?.applicantId ?? message.applicantId;
    const applicant = applicantId ? await ctx.db.get(applicantId) : null;
    const about = applicant?.name || "The applicant";
    return { key: application ? `application:${application._id}` : `applicant:${applicantId}`, about };
  }
  if (message.customerId) return { key: `customer:${message.customerId}`, about: await customerName(ctx, message.customerId) };
  return null;
}

// ── The window ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Rows whose window ended with no outcome evidence. Waiting rows close as not achieved, in plain words that say it
 * is not a failure; a row the Owner was asked about and nobody followed up closes as unverifiable.
 */
export async function closeLapsed(ctx: MutationCtx, now = Date.now(), limit = 200): Promise<number> {
  const rows = await ctx.db
    .query("outcomeRecords")
    .withIndex("by_open_window", (q) => q.eq("open", true).lt("windowEndsAt", now))
    .take(limit);
  for (const row of rows) {
    if (row.state === "owner_needed") await settle(ctx, row, { state: "unverifiable", kind: "window_ended", at: now, detail: "Nobody followed it up in time to check." });
    else await settle(ctx, row, { state: "not_achieved", kind: "window_ended", at: now });
  }
  return rows.length;
}
