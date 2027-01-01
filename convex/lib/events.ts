/**
 * The append-only event log (brief, section 9). This is the only place that writes an event, and nothing
 * changes or removes one; convex/guard.test.ts checks both. Rows hold ids, kinds and small facts, never
 * message text.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { actorValidator, eventDataValidator, subjectValidator, type Actor, type EventData, type Subject } from "./eventShapes";
import { NOTICE_EVENT_TYPES, noticesForEvent } from "./notify/fromEvents";
import { noteEvent } from "./audit/record";
import { closeHandoff, HANDOFF_CONNECTED } from "./setup/handoff";
import { ACTIVATION_WAKE_TYPES, wakeActivation } from "./activation/wake";
import { noteRecruiterActivated } from "./acquisition/journey";
import { noteRecordChange } from "./developer/records";
import { EVENT_TRIGGERS, runForEvent, STARTS_AFTER } from "../agents/triggers/events";
import { trackShared } from "../agents/collab/journeys";
import { noticeSubscriptions } from "../agents/collab/subscriptions";
import { ACTIVATE_ON, activateAfterOnboarding } from "../intelligence/activation";
import { CONTRACT_EVENTS, trackContract } from "../intelligence/contracts";
import { OUTCOME_EVENTS, trackOutcome } from "../intelligence/outcomes";
import { noticeObjectives } from "./objectives/notice";
import { copySecurityEvent } from "./security/record";
import { noticeCustomWorkflows } from "./workflows/custom/runs";
import { MOBILE_EVENT_TYPES, mobileNoticesForEvent } from "./mobile/push";

export { actorValidator, eventDataValidator, subjectValidator, type Actor, type EventData, type Subject };

export function byMember(ctx: { member: Doc<"members"> }): Actor {
  return { kind: "member", memberId: ctx.member._id };
}


/** Events that change what an objective measures, by objective kind (lib/objectives/notice.ts). */
const OBJECTIVE_EVENTS: Record<string, string> = {
  "cleaner.status_changed": "recruiter.ready_cleaners",
  "cleaner.requirement_accepted": "recruiter.ready_cleaners",
  "cleaner.availability_set": "recruiter.ready_cleaners",
  "onboarding.ready_approved": "recruiter.ready_cleaners",
  "care_request.opened": "care.first_response",
  "job.completion_reported": "quality.review_coverage",
  "quality_review.created": "quality.review_coverage",
  "quality_review.updated": "quality.review_coverage",
  // Net recurring revenue moves with every plan change, so the result updates now rather than at the sweep.
  "recurring_plan.created": "sales.net_recurring",
  "recurring_plan.changed": "sales.net_recurring",
  "recurring_plan.paused": "sales.net_recurring",
  "recurring_plan.resumed": "sales.net_recurring",
  "recurring_plan.ended": "sales.net_recurring",
};
export async function recordEvent(
  ctx: MutationCtx,
  event: { companyId: Id<"companies">; type: string; actor: Actor; subject: Subject; data?: EventData; /** A stranger's own click: the agent's run starts right after it, not in it (agents/triggers/events.ts). */ runAfter?: boolean | "caller" },
): Promise<Id<"events">> {
  const id = await ctx.db.insert("events", {
    companyId: event.companyId,
    type: event.type,
    actor: event.actor,
    subject: event.subject,
    subjectId: event.subject.id,
    data: event.data,
    at: Date.now(),
  });
  // A person's change is one line in the audit log, with what it recorded (lib/audit/record.ts).
  noteEvent(ctx, id, event.subject.table);
  // Security events are also filed for the staff Security view, ids and allowed facts only (lib/security/catalog.ts).
  await copySecurityEvent(ctx, { companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  // A few events tell the people who run the company by email (convex/lib/notify/fromEvents.ts).
  if (NOTICE_EVENT_TYPES.has(event.type)) await noticesForEvent(ctx, { id, companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  // Where the mobile app is on (MOBILE_APP), a few events reach its notification center and, with MOBILE_PUSH, a push (convex/lib/mobile/push.ts).
  if (MOBILE_EVENT_TYPES.has(event.type)) await mobileNoticesForEvent(ctx, { id, companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  // A hiring role open for applications: Recruiter activation, once, internal only (convex/lib/acquisition/journey.ts).
  if (event.type === "hiring_need.public_apply_on") await noteRecruiterActivated(ctx, event.companyId);
  // A change that may unblock the Owner's first agent work (an inbox connected, records imported) re-checks it.
  if (ACTIVATION_WAKE_TYPES.has(event.type)) await wakeActivation(ctx, event.companyId);
  // A connection setup sent the owner to make has landed: the handoff is complete (lib/setup/handoff.ts).
  if (HANDOFF_CONNECTED.has(event.type)) {
    const closed = await closeHandoff(ctx, event.companyId);
    if (closed) await recordEvent(ctx, { companyId: event.companyId, type: "setup.handoff_completed", actor: event.actor, subject: { table: "companies", id: event.companyId }, data: { ...closed, via: event.type } });
  }
  // An inquiry or application the API accepted may have changed status: checked after this commits (lib/developer/records.ts).
  if (event.subject.table === "salesOpportunities" || event.subject.table === "applications") await noteRecordChange(ctx, event.subject);
  // Onboarding finished: a new company's entitled, set-up agents get the runtime on, at the levels the Owner confirmed (intelligence/activation.ts).
  if (ACTIVATE_ON.has(event.type)) await activateAfterOnboarding(ctx, event.companyId, event.actor);
  // An action an agent took, or the evidence of what it was for, moves its outcome record (intelligence/outcomes.ts).
  if (OUTCOME_EVENTS.has(event.type)) await trackOutcome(ctx, { companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  // A handoff in an existing workflow gets the common contract record, and closes with its evidence (intelligence/contracts.ts).
  if (CONTRACT_EVENTS.has(event.type)) await trackContract(ctx, { companyId: event.companyId, type: event.type, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  // Agents' shared work follows a service recovery, and an agent waiting for this change is told (agents/collab).
  await trackShared(ctx, { id, companyId: event.companyId, type: event.type, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  await noticeSubscriptions(ctx, { id, companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject, data: event.data as Record<string, unknown> | undefined });
  // Where the Owner turned the agent runtime on, an event in an agent's lane starts or joins its run (convex/agents/triggers/events.ts).
  // "caller": whoever records it starts the run itself, in a step of its own (dispatch.ts coverNew).
  if (event.type in EVENT_TRIGGERS && event.runAfter !== "caller") await runForEvent(ctx, { id, companyId: event.companyId, type: event.type, actor: event.actor, subject: event.subject }, event.runAfter ?? STARTS_AFTER.has(event.type));
  // The company's own published workflows start on, and listen to, what happens to their records (lib/workflows/custom/runner.ts).
  await noticeCustomWorkflows(ctx, { id, companyId: event.companyId, type: event.type, subject: event.subject, data: event.data });
  // A change in what an objective measures checks its active objectives now rather than at the sweep (convex/objectives.ts).
  const objectiveKind = OBJECTIVE_EVENTS[event.type];
  if (objectiveKind) await noticeObjectives(ctx, event.companyId, objectiveKind);
  return id;
}
