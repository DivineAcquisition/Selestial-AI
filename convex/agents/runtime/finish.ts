/**
 * How a run ends, or stops to wait. Kept apart from the loop so what follows a run (agents/collab/deliver.ts) can end
 * another one without loading every agent's tools.
 */
import { internal } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { settleRunCharge } from "../../intelligence/charging";
import type { EndReason } from "../../lib/executionLifecycle";
import { postRunState } from "../chat/feed";
import { afterRun } from "../collab/deliver";
import { isSetupRun } from "../tools/configuration";
import { giveUpOrRetry } from "./recover";
import { noteModelFailure } from "./takeover";

/** The longest answer kept. A long one is kept whole: cut short, it would read as finished in the middle of a sentence. */
const ANSWER_CHARS = 40_000;

/** `reason`: why a stopped or failed run ended, for its lifecycle (lib/executionLifecycle.ts). */
export async function finish(ctx: MutationCtx, run: Doc<"agentRuns">, status: "done" | "failed" | "stopped", words: string, reason?: EndReason): Promise<void> {
  await ctx.db.patch(run._id, { status, ...(status === "done" ? { result: words.slice(0, ANSWER_CHARS) } : { error: words.slice(0, 2000) }), ...(status !== "done" && reason ? { endReason: reason } : {}), finishedAt: Date.now() });
  // Only a run that finished its work is charged; any other end releases the hold. Safe to call twice.
  await settleRunCharge(ctx, run.executionId ?? null, status, { setupWork: status === "done" && (await isSetupRun(ctx, run)) });
  if (status === "failed" && reason === "provider") await noteModelFailure(ctx, words);
  await postRunState(ctx, run._id, status, words);
  // A failed run may go on by itself in a few minutes (recover.ts). A visit doesn't wait for that: whichever comes second finds the offer.
  if (status === "failed") await giveUpOrRetry(ctx, run, reason);
  await lookAgain(ctx, run);
  // What it owed another agent is settled, and an answer waiting for this chat or record goes on (agents/collab/deliver.ts).
  await afterRun(ctx, (await ctx.db.get(run._id)) ?? run, status, words, reason);
}

/**
 * The run stops to wait for another agent's answer or a missing detail. It is not an end: the hold on its credit is
 * released without a charge (the run that finishes the work is the one charged), nothing falls back to the older checks,
 * and the chat or record is free meanwhile. Its last words stay as what it said before waiting.
 */
export async function park(ctx: MutationCtx, run: Doc<"agentRuns">, words: string, waiting: string): Promise<void> {
  await ctx.db.patch(run._id, { status: "waiting_reply", result: words.slice(0, 4000), finishedAt: Date.now() });
  await settleRunCharge(ctx, run.executionId ?? null, "stopped");
  await postRunState(ctx, run._id, "waiting_reply", waiting);
  await afterRun(ctx, (await ctx.db.get(run._id)) ?? run, "waiting_reply", words);
}

/** Dispatch's run on a visit ended: the visit is looked at at once, not at the next check, in case it still has no cleaner. */
async function lookAgain(ctx: MutationCtx, run: Doc<"agentRuns">): Promise<void> {
  if (run.agent !== "dispatch") return;
  const [table, id = ""] = run.entityKey.split(":");
  const assignmentId = table === "assignments" ? ctx.db.normalizeId("assignments", id) : null;
  const jobId = table === "jobs" ? ctx.db.normalizeId("jobs", id) : assignmentId ? ((await ctx.db.get(assignmentId))?.jobId ?? null) : null;
  if (jobId) await ctx.scheduler.runAfter(0, internal.dispatch.cover, { jobId });
}
