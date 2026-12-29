/** Taking back what a stopped run proposed. Kept apart from approvals.ts, which loads every agent's tools. */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { recordEvent } from "../../lib/events";

export async function settleStep(ctx: MutationCtx, step: Doc<"agentRunSteps">, fields: Partial<Doc<"agentRunSteps">>) {
  // The unredacted copy is kept only while it waits.
  await ctx.db.patch(step._id, { ...fields, frozenInput: undefined });
}

/**
 * A person stopped the run (agent chat's Stop, or deleting the chat), or Selestial staff cancelled it (`by` null,
 * convex/agentHealth.ts). What it left waiting for a decision is withdrawn with it, so nobody can approve it afterwards
 * and have it happen anyway. What the run already did stays done.
 */
export async function withdrawRunProposals(ctx: MutationCtx, run: Doc<"agentRuns">, by: Doc<"members"> | null, words: string): Promise<number> {
  let withdrawn = 0;
  for (const approvalId of run.waitingOn ?? []) {
    const approval = await ctx.db.get(approvalId);
    if (!approval || approval.companyId !== run.companyId || approval.status !== "pending" || approval.proposal?.kind !== "agent_runtime") continue;
    const now = Date.now();
    await ctx.db.patch(approval._id, { status: "skipped", ...(by ? { decidedBy: by._id } : {}), decidedAt: now, note: words, carriedOut: { ok: false, detail: words, at: now } });
    const step = await ctx.db.get(approval.proposal.stepId);
    if (step && step.runId === run._id && step.decision === "proposed") await settleStep(ctx, step, { decision: "refused", why: words });
    await recordEvent(ctx, { companyId: run.companyId, type: "approval.withdrawn", actor: by ? { kind: "member", memberId: by._id } : { kind: "system" }, subject: { table: "approvals", id: approval._id }, data: { action: approval.action, runId: run._id } });
    withdrawn++;
  }
  if (run.waitingOn?.length) await ctx.db.patch(run._id, { waitingOn: [] });
  return withdrawn;
}
