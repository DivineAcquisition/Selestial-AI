/**
 * Events that start (or join) an agent run. lib/events.ts recordEvent calls `runForEvent` for these types; a run
 * starts only where the Owner turned the runtime on for that agent (runtime/runs.ts enqueueAgentRun answers null
 * otherwise, and the older workflow handles the event as before). One event starts at most one run (its id is the
 * dedup key), and an event about something an agent is already working on joins that run's inbox instead.
 *
 * The goal names the record; the agent reads it with its own tools, which return anything a customer, applicant,
 * cleaner or prospect wrote as untrusted data.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { staffing } from "../../lib/dispatch/crew";
import { opensAt } from "../../lib/dispatch/settings";
import type { Actor } from "../../lib/events";
import { salesHold } from "../../lib/quo/route";
import { replyPause } from "../../lib/messaging/replyPace";
import type { Agent } from "../../lib/statuses";
import { enqueueAgentRun } from "../runtime/runs";

type Trigger = { agent: Agent; goal: (ref: string) => string };

/** A visit's goal, whether it was just booked or has just come near enough to look for a cleaner. */
const COVER = (ref: string) => `A visit was booked (${ref}). Make sure it is covered: find eligible cleaners and offer it.`;

export const EVENT_TRIGGERS: Record<string, Trigger> = {
  "application.received": { agent: "recruiter", goal: (ref) => `A new application arrived (${ref}). Read it, score the applicant, and take the next step your permissions allow.` },
  "application.reply_answered": { agent: "recruiter", goal: (ref) => `An applicant answered (${ref}). Read what they said and take the next step.` },
  "opportunity.created": { agent: "sales", goal: (ref) => `A new inquiry arrived (${ref}). Read it, price it from the company's own pricing, and reply or ask what is missing.` },
  "opportunity.reply_received": { agent: "sales", goal: (ref) => `A prospect replied (${ref}). Read the conversation and answer, quote or book as fits.` },
  "care_request.opened": { agent: "customer-care", goal: (ref) => `A client wrote in (${ref}). Read the request and answer, act, or hand it off.` },
  "care_request.needs_attention": { agent: "customer-care", goal: (ref) => `A client request needs attention (${ref}). Read it and take the next step, or tell the owner why you cannot.` },
  "job.created": { agent: "dispatch", goal: COVER },
  "assignment.cancelled": { agent: "dispatch", goal: (ref) => `A cleaner dropped a visit (${ref}). Find cover for it.` },
  "assignment.no_show_suspected": { agent: "dispatch", goal: (ref) => `A cleaner may not have arrived (${ref}). Check the visit and arrange backup cover, or escalate.` },
  "job.completion_reported": { agent: "quality", goal: (ref) => `A visit was reported done (${ref}). Review it against the standard; ask the cleaner for anything missing.` },
  "retention_signal.raised": { agent: "retention", goal: (ref) => `A retention signal was raised (${ref}). Read it and the customer's cases; open a concern or check in where it fits.` },
  "retention_feedback.received": { agent: "retention", goal: (ref) => `A customer left feedback (${ref}). Read their cases and follow up where it fits.` },
  "payment.failed": { agent: "retention", goal: (ref) => `A customer's payment failed (${ref}). Check their open cases and tell the owner if the account is at risk. Do not chase the payment yourself.` },
};

/**
 * Someone wrote to Sales, and may still be writing: the run waits a few seconds, and what they add joins it. Care waited
 * before it read the text (lib/clientCare/intake.ts), so its request doesn't wait twice.
 */
const SOMEONE_WROTE = new Set(["opportunity.created", "opportunity.reply_received"]);

/**
 * What a customer or cleaner did, where the run starts right after it and not in it. Starting a run writes the agent's
 * usage for the day, one row per company and agent, which every other start and every model call writes too: people who
 * acted at the same moment undid each other, and some were shown an error.
 *
 * Only events nothing else in the same change looks for a run about. Dispatch's cover and Recruiter's reminders stand aside
 * for a run already on the record (runtime/unfinished.ts), so theirs start with the event, or both would do the work.
 */
export const STARTS_AFTER: ReadonlySet<string> = new Set([
  "opportunity.created",
  "opportunity.reply_received",
  "care_request.opened",
  "care_request.needs_attention",
  "job.completion_reported",
  "retention_signal.raised",
  "retention_feedback.received",
  "payment.failed",
]);

/** Where the agent's tools find the record: the subject, plus the visit or customer it hangs off. */
async function refFor(ctx: MutationCtx, subject: { table: string; id: string }): Promise<string> {
  const parts = [`${subject.table}:${subject.id}`];
  if (subject.table === "assignments") {
    const row = await ctx.db.get(subject.id as Id<"assignments">);
    if (row?.jobId) parts.push(`visit jobs:${row.jobId}`, `assignmentId ${subject.id}`);
  }
  if (subject.table === "payments") {
    const row = await ctx.db.get(subject.id as Id<"payments">);
    if (row && "customerId" in row && row.customerId) parts.push(`customer customers:${row.customerId}`);
  }
  if (subject.table === "retentionSignals") {
    const row = await ctx.db.get(subject.id as Id<"retentionSignals">);
    if (row) parts.push(`customer customers:${row.customerId}`);
  }
  return parts.join(", ");
}

/**
 * A visit booked further ahead than the company has Dispatch look. A recurring plan or contract books weeks of visits at
 * once: a run for each, before anyone may be asked, spends the company's credits on nothing. Dispatch's own check starts
 * the run once the visit is near, if it still needs a cleaner (runForVisitInRange).
 */
async function tooEarly(ctx: MutationCtx, event: { companyId: Id<"companies">; type: string; subject: { table: string; id: string } }): Promise<boolean> {
  if (event.type !== "job.created") return false;
  const [job, company] = await Promise.all([ctx.db.get(event.subject.id as Id<"jobs">), ctx.db.get(event.companyId)]);
  return Boolean(job && company && Date.now() < opensAt(company, job));
}

/**
 * An assignment that ended on a visit nobody has to cover: its last place was just taken, so the other offers were
 * withdrawn, or the visit was called off. A run for each would spend the company's credits looking for a cleaner nobody
 * needs, and one cleaner's answer would start as many runs as there were other offers.
 */
async function nothingToCover(ctx: MutationCtx, event: { type: string; subject: { table: string; id: string } }): Promise<boolean> {
  if (event.type !== "assignment.cancelled") return false;
  const ended = await ctx.db.get(event.subject.id as Id<"assignments">);
  const job = ended ? await ctx.db.get(ended.jobId) : null;
  if (!job || job.status === "cancelled" || job.status === "completed") return true;
  const rows = await ctx.db
    .query("assignments")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(200);
  return staffing(job, rows).open === 0;
}

/** An inquiry a person is answering: Sales may not write in it, so a run would only spend the company's credits. */
async function withAPerson(ctx: MutationCtx, event: { subject: { table: string; id: string } }): Promise<boolean> {
  if (event.subject.table !== "salesOpportunities") return false;
  const row = await ctx.db.get(event.subject.id as Id<"salesOpportunities">);
  return row !== null && (row.followUps === "paused" || (await salesHold(ctx, row)) !== null);
}

/**
 * Starts the run a visit booked far ahead didn't get when it was booked. False: it was never put off, or the runtime isn't
 * doing Dispatch's work, and the older check covers the visit itself.
 */
export async function runForVisitInRange(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">): Promise<boolean> {
  if (job.createdAt >= opensAt(company, job)) return false;
  const run = await enqueueAgentRun(ctx, {
    companyId: company._id,
    agent: "dispatch",
    trigger: { kind: "event", name: "job.created", ref: { table: "jobs", id: job._id } },
    entityKey: `jobs:${job._id}`,
    dedupKey: `visit-in-range:${job._id}`,
    goal: COVER(`jobs:${job._id}`),
  });
  return run !== null && run.outcome !== "duplicate";
}

type RunEvent = { id: Id<"events">; companyId: Id<"companies">; type: string; actor: Actor; subject: { table: string; id: string } };
/**
 * `after`: the run starts in a change of its own, right after this one. For what a stranger's own click records: starting a
 * run reads and writes what every run of the company does (the day's counts, its plan), so inside the click, several people
 * applying at once undid each other and most were shown an error. It is scheduled with the click, so it is never lost.
 */
export async function runForEvent(ctx: MutationCtx, event: RunEvent, after = false): Promise<void> {
  const trigger = EVENT_TRIGGERS[event.type];
  if (!trigger) return;
  if (after) {
    await ctx.scheduler.runAfter(0, internal.agents.triggers.after.start, { eventId: event.id });
    return;
  }
  // What the agent itself did never wakes it again.
  if (event.actor.kind === "agent" && event.actor.agent === trigger.agent) return;
  if (await tooEarly(ctx, event)) return;
  if (await nothingToCover(ctx, event)) return;
  if (await withAPerson(ctx, event)) return;
  const ref = await refFor(ctx, event.subject);
  await enqueueAgentRun(ctx, {
    companyId: event.companyId,
    agent: trigger.agent,
    trigger: { kind: "event", name: event.type, ref: { table: event.subject.table, id: event.subject.id } },
    entityKey: `${event.subject.table}:${event.subject.id}`,
    dedupKey: `event:${event.id}`,
    goal: trigger.goal(ref),
    ...(SOMEONE_WROTE.has(event.type) ? { delayMs: replyPause("sms", event.id) } : {}),
  });
}
