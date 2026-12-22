/**
 * Who owns a piece of work a published workflow covers (docs/workflows/14-workspace-build.md, "One owner for each
 * action").
 *
 * Each published workflow is carried out by its agent's own path, on the revision the record was started under: the
 * reminder sweep, the quote follow-ups, the cover sequence, the complaint check-ins. The agent runtime takes the same
 * actions over by default for everything else (agents/runtime/takeover.ts). Without this, both stood back: the path
 * read the agent as paused because the runtime had the action, and the runtime knew nothing of the revision, so a
 * published reminder was never sent, or was sent on the runtime's own timing.
 *
 * So for a record under a published revision:
 *  - the path that carries the revision out keeps the action (`authorityFor(…, { revision })`); every other check it
 *    makes is unchanged: the agent paused, an emergency stop, the plan and the permission level still decide;
 *  - the runtime's own tools leave that action alone (`…OwnedBy` below), unless a person asked for it in this run.
 *
 * With Workflows switched off, or nothing published, no record is owned and the runtime works exactly as before.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { complaintPinFor, complaintRuleForRequest } from "../clientCare/complaintRule";
import { ruleForRequest, workflowsOn } from "../dispatch/coverRule";

type Ctx = QueryCtx | MutationCtx;
export type Owned = { workflow: string; revision: number };

/** What the runtime is told when it reaches for work a published workflow does. */
export function ownedWords(owned: Owned, what: string): string {
  return `“${owned.workflow}” (revision ${owned.revision}) ${what}. Leave it to the workflow; a person can still do it by hand.`;
}

/** The reminders to finish this application: owned by the revision its link was sent under. */
export function applicationOwnedBy(company: Pick<Doc<"companies">, "workflows">, application: Pick<Doc<"applications">, "invitedAt" | "reminderRule">): Owned | null {
  if (!workflowsOn(company) || !application.invitedAt || !application.reminderRule) return null;
  return { workflow: "Remind applicants to finish", revision: application.reminderRule.revision };
}

/** One planned quote reminder: owned by the revision its sequence started under. */
export function followUpOwnedBy(company: Pick<Doc<"companies">, "workflows">, followUp: Pick<Doc<"salesFollowUps">, "purpose" | "rule"> | null | undefined): Owned | null {
  if (!workflowsOn(company) || followUp?.purpose !== "quote" || !followUp.rule) return null;
  return { workflow: "Follow up a sent quote", revision: followUp.rule.revision };
}

/**
 * Following up on this opportunity's quote: owned while its latest quote reminder, planned, sent or stopped, was on a
 * revision. A finished sequence stays owned: the revision said how many reminders there are, and a person decides next.
 */
export async function quoteOwnedBy(ctx: Ctx, company: Pick<Doc<"companies">, "_id" | "workflows">, opportunity: Pick<Doc<"salesOpportunities">, "_id" | "quoteId">): Promise<Owned | null> {
  if (!workflowsOn(company) || !opportunity.quoteId) return null;
  const rows = await ctx.db
    .query("salesFollowUps")
    .withIndex("by_company_opportunity", (q) => q.eq("companyId", company._id).eq("opportunityId", opportunity._id))
    .order("desc")
    .take(50);
  return followUpOwnedBy(company, rows.find((row) => row.purpose === "quote" && row.basis.quoteId === opportunity.quoteId));
}

/** Finding cover for these lost places: owned when one of them opened under a published revision. */
export function coverOwnedBy(company: Pick<Doc<"companies">, "workflows">, requests: readonly Pick<Doc<"coverageRequests">, "rule" | "status" | "workflowRunId">[]): Owned | null {
  for (const request of requests) {
    if (request.status !== "open" && request.status !== "unresolved") continue;
    // One of the company's own workflows has it: before its search as much as during it.
    if (request.workflowRunId && workflowsOn(company)) return { workflow: "Your cover workflow", revision: request.rule?.revision ?? 1 };
    const rule = ruleForRequest(company, request);
    if (rule) return { workflow: "Cover a cleaner callout", revision: rule.revision };
  }
  return null;
}

/**
 * Acknowledging and updating a complaint: owned by the revision it was acknowledged under, or by the live one while
 * the complaint is being taken in.
 */
export function complaintOwnedBy(company: Pick<Doc<"companies">, "workflows" | "complaintRule" | "pausedWorkflows">, request: Pick<Doc<"careRequests">, "complaintRule" | "category">): Owned | null {
  const pinned = complaintRuleForRequest(company, request) ?? (request.category === "complaint" ? (complaintPinFor(company) ?? null) : null);
  return pinned ? { workflow: "Handle a client's complaint", revision: pinned.revision } : null;
}
