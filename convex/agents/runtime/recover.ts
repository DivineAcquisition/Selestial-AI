/**
 * Going on with work the runtime took and could not finish. When an event goes to the runtime the older workflow stands
 * down for it (takeover.ts), so a model outage or a stopped worker must not be the end of it.
 *
 *   What        a run started by an event, that failed because the model didn't answer or its worker stopped. A person's
 *               own request is theirs to repeat, and a daily sweep comes round again tomorrow.
 *   When        after 5 minutes, then after 30. Then it stays failed, for staff (Agent health) and the lane's own sweeps.
 *   Only if     the runtime still has this work. While it doesn't (no model, no credits, switched off) the workflow does,
 *               and going on here as well would do it twice. Likewise when a newer run already took the record.
 *   Not twice   it continues from the saved conversation; a call already carried out answers with its first result, and
 *               every check runs again.
 */
import { v } from "convex/values";

import { internal } from "../../_generated/api";
import type { Doc } from "../../_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "../../_generated/server";
import type { EndReason } from "../../lib/executionLifecycle";
import type { LLMMessage } from "./provider";
import { ACTIVE_RUN_STATUSES } from "./schema";
import { whoWorks } from "./takeover";

const MINUTE = 60_000;
export const AUTO_RETRY_MS = [5 * MINUTE, 30 * MINUTE];

/** Whether a run that failed for this reason is one the runtime goes on with by itself, so nothing else starts it again. */
export function retriesItself(run: Pick<Doc<"agentRuns">, "trigger" | "requestedBy" | "objective" | "autoRetries">, reason?: EndReason): boolean {
  if (reason !== "provider" && reason !== "interrupted") return false;
  return run.trigger.kind === "event" && run.requestedBy === undefined && run.objective === undefined && (run.autoRetries ?? 0) < AUTO_RETRY_MS.length;
}

/** Schedules the next try of a failed run, when it is one the runtime goes on with by itself. */
export async function giveUpOrRetry(ctx: MutationCtx, run: Doc<"agentRuns">, reason?: EndReason): Promise<void> {
  if (!retriesItself(run, reason)) return;
  const tried = run.autoRetries ?? 0;
  await ctx.scheduler.runAfter(AUTO_RETRY_MS[tried], internal.agents.runtime.recover.retry, { runId: run._id, attempt: tried });
}

export const retry = internalMutation({
  args: { runId: v.id("agentRuns"), attempt: v.number() },
  handler: async (ctx, args): Promise<"resumed" | "left"> => {
    const run = await ctx.db.get(args.runId);
    // Staff may have resumed it meanwhile, or this try already happened.
    if (!run || run.status !== "failed" || (run.autoRetries ?? 0) !== args.attempt) return "left";
    const company = await ctx.db.get(run.companyId);
    if (!company || (await whoWorks(ctx, company, run.agent)) !== "runtime") return "left";
    const newer = await ctx.db
      .query("agentRuns")
      .withIndex("by_company_agent_entity", (q) => q.eq("companyId", run.companyId).eq("agent", run.agent).eq("entityKey", run.entityKey))
      .order("desc")
      .take(20);
    if (newer.some((row) => row._id !== run._id && (ACTIVE_RUN_STATUSES.includes(row.status) || row.createdAt > run.createdAt))) return "left";
    const now = Date.now();
    const note = "[resumed] This work was interrupted and goes on now. Check what already happened before acting: a call already carried out answers with its earlier result, and someone may have dealt with it meanwhile.";
    await ctx.db.patch(run._id, { status: "queued", transcript: await closeOpenCalls(ctx, run), inbox: [...(run.inbox ?? []), note].slice(-20), error: undefined, endReason: undefined, finishedAt: undefined, dueAt: now, autoRetries: args.attempt + 1 });
    await ctx.scheduler.runAfter(0, internal.agents.runtime.loop.run, { runId: run._id });
    return "resumed";
  },
});

/** A model turn cut off mid-way: each of its calls is closed with what really happened to it, from the run's own log. */
export async function closeOpenCalls(ctx: QueryCtx, run: Doc<"agentRuns">): Promise<string> {
  const messages = JSON.parse(run.transcript) as LLMMessage[];
  const last = messages[messages.length - 1];
  if (!last || last.role !== "assistant" || last.toolCalls.length === 0) return run.transcript;
  const results = [];
  for (const call of last.toolCalls) {
    const step = await ctx.db
      .query("agentRunSteps")
      .withIndex("by_company_key", (q) => q.eq("companyId", run.companyId).eq("idempotencyKey", `${run._id}:${call.id}`))
      .first();
    const content = step ? JSON.stringify({ status: "already_done", decision: step.decision ?? null, result: step.output ?? null }) : JSON.stringify({ status: "not_run", why: "The run was interrupted before this call ran, so nothing happened. Call it again if it is still needed." });
    results.push({ id: call.id, content, isError: !step });
  }
  return JSON.stringify([...messages, { role: "tool", results }]);
}
