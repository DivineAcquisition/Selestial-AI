/**
 * Stopping the email support agent's outstanding work on a request. On its own, with no other support module behind it, so
 * whatever changes a request (lib/support/requests.ts) can stop it in the same transaction.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

export const CANCELLED = "support_cancelled";

export async function caseFor(ctx: QueryCtx | MutationCtx, requestId: Id<"supportRequests">): Promise<Doc<"supportEmailCases"> | null> {
  return ctx.db
    .query("supportEmailCases")
    .withIndex("by_request", (q) => q.eq("requestId", requestId))
    .unique();
}

/** Working, or waiting to: not with a person, stopped or finished. */
export const isActive = (row: Pick<Doc<"supportEmailCases">, "phase">) => row.phase === "investigating" || row.phase === "replying" || row.phase === "waiting_user" || row.phase === "waiting_provider";

/**
 * Takes back what hasn't gone: the turn still being worked out, the reply staff haven't used, and an email still queued or
 * held (overnight, or while the provider is down). One the provider already has can't be taken back, and isn't said to be.
 */
export async function cancelOutstanding(ctx: MutationCtx, row: Doc<"supportEmailCases">, why: string): Promise<void> {
  const turn = row.turnId ? await ctx.db.get(row.turnId) : null;
  const notice = turn?.noticeId ? await ctx.db.get(turn.noticeId) : null;
  if (notice && (notice.status === "queued" || notice.status === "held")) {
    await ctx.db.patch(notice._id, { status: "not_sent", problem: `Cancelled before it was sent: ${why}`, refusal: CANCELLED, holdReason: undefined });
    await ctx.db.patch(turn!._id, { state: "cancelled", delivery: "cancelled", decision: `${turn!.decision ? `${turn!.decision} ` : ""}Cancelled: ${why}` });
    await ctx.db.patch(row._id, { delivery: "cancelled" });
  } else if (turn && (turn.state === "running" || turn.state === "proposed")) await ctx.db.patch(turn._id, { state: "stale", decision: `Not used: ${why}` });
}

/** The request was resolved, by whoever may resolve it: nothing more is sent, and every timer is gone. */
export async function closeCase(ctx: MutationCtx, requestId: Id<"supportRequests">, by: "staff" | "member" | "system", now: number): Promise<void> {
  const row = await caseFor(ctx, requestId);
  if (!row || row.phase === "closed") return;
  await cancelOutstanding(ctx, row, "the request was resolved.");
  await ctx.db.patch(row._id, { phase: "closed", turn: row.turn + 1, lease: undefined, nextAt: 0, nextKind: undefined, confirming: undefined, overdueAt: undefined, ...(by === "staff" ? { staffTouched: true } : {}), updatedAt: now });
}
