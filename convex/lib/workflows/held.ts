/**
 * Which built-in workflow a prepared message belongs to, and whether that workflow is on hold. Asked as a message is
 * claimed for sending (messaging.ts), so an emergency hold reaches a message that was already queued, and once more
 * when the workflow is stopped or resumed (running.ts).
 *
 * Reads only, and only for a company that has a workflow on hold: everybody else is asked nothing.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { COMPLAINT_ACTIONS } from "../clientCare/complaintRule";
import { workflowHeld } from "../dispatch/coverRule";
import { CONTRACTS } from "./catalog";
import type { WorkflowKey } from "./schema";

type Ctx = QueryCtx | MutationCtx;

/** Why a message waits, as stored on it (`messages.holdReason`). */
export const ON_HOLD = "workflow_held" as const;
const SALES_ACTION = "sales-action:";

export const workflowTitle = (key: WorkflowKey): string => CONTRACTS.find((one) => one.key === key)!.title;

/** The Sales draft a message carries out: Sales names each message after it. */
export async function salesActionOf(ctx: Ctx, message: Pick<Doc<"messages">, "dedupeKey" | "companyId">): Promise<Doc<"salesActions"> | null> {
  const id = message.dedupeKey.startsWith(SALES_ACTION) ? ctx.db.normalizeId("salesActions", message.dedupeKey.slice(SALES_ACTION.length)) : null;
  const action = id ? await ctx.db.get(id) : null;
  return action && action.companyId === message.companyId ? action : null;
}

/** The built-in workflow a message was prepared under, from the record it is about: the one that keeps the revision. */
export async function builtInOf(ctx: Ctx, message: Doc<"messages">): Promise<WorkflowKey | null> {
  if (message.workflowRunId) return null;
  if (message.purpose === "application_follow_up" && message.applicationId) {
    const application = await ctx.db.get(message.applicationId);
    return application?.reminderRule ? "recruiter.application_reminders" : null;
  }
  if (message.purpose === "backup_offer" && message.assignmentId) {
    const assignment = await ctx.db.get(message.assignmentId);
    const request = assignment?.coverageRequestId ? await ctx.db.get(assignment.coverageRequestId) : null;
    return request?.rule && !request.workflowRunId ? "dispatch.callout_cover" : null;
  }
  if (message.careStepId && message.careRequestId) {
    const [step, request] = await Promise.all([ctx.db.get(message.careStepId), ctx.db.get(message.careRequestId)]);
    return step && request?.complaintRule && COMPLAINT_ACTIONS.has(step.permission) ? "care.complaint_handling" : null;
  }
  if (message.retentionActionId) {
    const action = await ctx.db.get(message.retentionActionId);
    const row = action?.kind === "return_offer" ? await ctx.db.get(action.caseId) : null;
    return row?.returnOfferRule ? "retention.return_offers" : null;
  }
  if (message.opportunityId) {
    const action = await salesActionOf(ctx, message);
    const followUp = action?.followUpId ? await ctx.db.get(action.followUpId) : null;
    return followUp?.purpose === "quote" && followUp.rule ? "sales.quote_follow_up" : null;
  }
  return null;
}

/** The name of the workflow on hold this message waits for, or null when nothing holds it. */
export async function heldFor(ctx: Ctx, message: Doc<"messages">): Promise<string | null> {
  const company = await ctx.db.get(message.companyId);
  if (!company?.pausedWorkflows?.some((row) => row.held)) return null;
  const key = await builtInOf(ctx, message);
  return key && workflowHeld(company, key) ? workflowTitle(key) : null;
}
