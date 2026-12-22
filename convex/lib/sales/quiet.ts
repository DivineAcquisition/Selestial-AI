/**
 * Ending what Sales had waiting for a request: planned reminders, and drafts nobody has sent. Apart from actions.ts, which
 * also books, so the many paths that only need to go quiet don't load booking with it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { recordEvent, type Actor } from "../events";
import { stopFollowUps } from "./agentFollowUps";
import type { Opp } from "./agentOpportunity";

type Ctx = QueryCtx | MutationCtx;
export const OPEN_STATUSES: readonly Doc<"salesActions">["status"][] = ["prepared", "awaiting_approval"];

export async function openActions(ctx: Ctx, opportunity: Pick<Opp, "_id" | "companyId">): Promise<Doc<"salesActions">[]> {
  const rows = await ctx.db
    .query("salesActions")
    .withIndex("by_company_opportunity", (q) => q.eq("companyId", opportunity.companyId).eq("opportunityId", opportunity._id))
    .order("desc")
    .take(50);
  return rows.filter((row) => OPEN_STATUSES.includes(row.status));
}

/** Closes an approval that no longer has anything to approve, with why, so it leaves the queue. */
export async function closeApproval(ctx: MutationCtx, approvalId: Id<"approvals"> | undefined, note: string) {
  const approval = approvalId ? await ctx.db.get(approvalId) : null;
  if (!approval || approval.status !== "pending") return;
  await ctx.db.patch(approval._id, { status: "expired", note: `No longer needed: ${note}`.slice(0, 500), decidedAt: Date.now() });
  await recordEvent(ctx, { companyId: approval.companyId, type: "approval.expired", actor: { kind: "system" }, subject: { table: "approvals", id: approval._id }, data: { action: approval.action } });
}

/** Sets an open action aside because the conversation moved on. It is kept, marked stale, and never sent. */
export async function retire(ctx: MutationCtx, action: Doc<"salesActions">, why: string, status: "stale" | "discarded" = "stale") {
  if (!OPEN_STATUSES.includes(action.status)) return;
  await ctx.db.patch(action._id, { status, result: why.slice(0, 400), updatedAt: Date.now() });
  await closeApproval(ctx, action.approvalId, why);
}

/** When the conversation moves on (a reply, a takeover, a close), what the agent had waiting is set aside. */
export async function retireOpenActions(ctx: MutationCtx, opportunity: Pick<Opp, "_id" | "companyId">, why: string, keep: (action: Doc<"salesActions">) => boolean = () => false): Promise<number> {
  let count = 0;
  for (const action of await openActions(ctx, opportunity)) {
    if (keep(action)) continue;
    await retire(ctx, action, why);
    count += 1;
  }
  return count;
}

/** Ends reminders and waiting drafts when a stop condition is met, in one place. */
export async function quiet(ctx: MutationCtx, opportunity: Pick<Opp, "_id" | "companyId">, why: string, actor: Actor): Promise<void> {
  await stopFollowUps(ctx, opportunity, why, actor);
  await retireOpenActions(ctx, opportunity, why);
}
