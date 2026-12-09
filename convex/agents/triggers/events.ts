/**
 * Events that start (or join) an agent run. lib/events.ts recordEvent calls `runForEvent` for these types; a run
 * starts only where the Owner turned the runtime on for that agent (runtime/runs.ts enqueueAgentRun answers null
 * otherwise, and the older workflow handles the event as before). One event starts at most one run (its id is the
 * dedup key), and an event about something an agent is already working on joins that run's inbox instead.
 *
 * The goal names the record; the agent reads it with its own tools, which return anything a customer, applicant,
 * cleaner or prospect wrote as untrusted data.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Actor } from "../../lib/events";
import type { Agent } from "../../lib/statuses";
import { enqueueAgentRun } from "../runtime/runs";

type Trigger = { agent: Agent; goal: (ref: string) => string };

export const EVENT_TRIGGERS: Record<string, Trigger> = {
  "application.received": { agent: "recruiter", goal: (ref) => `A new application arrived (${ref}). Read it, score the applicant, and take the next step your permissions allow.` },
  "application.reply_answered": { agent: "recruiter", goal: (ref) => `An applicant answered (${ref}). Read what they said and take the next step.` },
  "opportunity.created": { agent: "sales", goal: (ref) => `A new inquiry arrived (${ref}). Read it, price it from the company's own pricing, and reply or ask what is missing.` },
  "opportunity.reply_received": { agent: "sales", goal: (ref) => `A prospect replied (${ref}). Read the conversation and answer, quote or book as fits.` },
  "care_request.opened": { agent: "customer-care", goal: (ref) => `A client wrote in (${ref}). Read the request and answer, act or hand it off within your lane.` },
  "care_request.needs_attention": { agent: "customer-care", goal: (ref) => `A client request needs attention (${ref}). Read it and take the next step, or tell the owner why you cannot.` },
  "job.created": { agent: "dispatch", goal: (ref) => `A visit was booked (${ref}). Make sure it is covered: find eligible cleaners and offer it.` },
  "assignment.cancelled": { agent: "dispatch", goal: (ref) => `A cleaner dropped a visit (${ref}). Find cover for it.` },
  "assignment.no_show_suspected": { agent: "dispatch", goal: (ref) => `A cleaner may not have arrived (${ref}). Check the visit and arrange backup cover, or escalate.` },
  "job.completion_reported": { agent: "quality", goal: (ref) => `A visit was reported done (${ref}). Review it against the standard; ask the cleaner for anything missing.` },
  "retention_signal.raised": { agent: "retention", goal: (ref) => `A retention signal was raised (${ref}). Read it and the customer's cases; open a concern or check in where it fits.` },
  "retention_feedback.received": { agent: "retention", goal: (ref) => `A customer left feedback (${ref}). Read their cases and follow up where it fits.` },
  "payment.failed": { agent: "retention", goal: (ref) => `A customer's payment failed (${ref}). Check their open cases and tell the owner if the account is at risk. Do not chase the payment yourself.` },
};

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

export async function runForEvent(ctx: MutationCtx, event: { id: Id<"events">; companyId: Id<"companies">; type: string; actor: Actor; subject: { table: string; id: string } }): Promise<void> {
  const trigger = EVENT_TRIGGERS[event.type];
  if (!trigger) return;
  // What the agent itself did never wakes it again.
  if (event.actor.kind === "agent" && event.actor.agent === trigger.agent) return;
  const ref = await refFor(ctx, event.subject);
  await enqueueAgentRun(ctx, {
    companyId: event.companyId,
    agent: trigger.agent,
    trigger: { kind: "event", name: event.type, ref: { table: event.subject.table, id: event.subject.id } },
    entityKey: `${event.subject.table}:${event.subject.id}`,
    dedupKey: `event:${event.id}`,
    goal: trigger.goal(ref),
  });
}
