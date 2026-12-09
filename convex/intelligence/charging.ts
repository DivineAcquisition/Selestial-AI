/**
 * Credits for agent runtime runs (docs/intelligence/00-architecture.md). One run that finishes its work on its own
 * is one unit of `agent_run`, priced on the rate card in force (1 credit on 2026-12r, approved by the owner on
 * December 9, 2026). It goes through the same lifecycle as every other piece of AI work (lib/billing/executions.ts):
 *
 *   openRunCharge     (mutation, when the run is enqueued) prices it and checks plan, agent and spending controls
 *   reserveRunCharge  (action, before the first model call) has Autumn hold the credit
 *   settleRunCharge   (mutation, when the run ends) charges it if done, and releases it otherwise
 *
 * The agent runtime calls these (convex/agents/runtime/*): this layer never starts or stops a run itself.
 *
 * When billing is not connected at all (a development deployment), the run goes ahead uncharged and is marked
 * unchecked, as `mayRun` (router.ts) already treats it. Any other refusal (no rate on the card in force, out of
 * credits, an agent budget or approval threshold, not in the plan) stops the run before its first model call.
 */
import type { Id } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx } from "../_generated/server";
import { finishExecution, openExecution } from "../lib/billing/executions";
import { reserveExecution } from "../lib/billing/reserve";
import type { Block } from "../lib/billing/schema";
import type { Agent } from "../lib/statuses";

export type RunCharge =
  | { ok: true; executionId: Id<"aiExecutions">; credits: number; unchecked: false }
  | { ok: true; executionId: null; credits: 0; unchecked: true; why: string }
  | { ok: false; block: Block; message: string };

export type RunEnd = "done" | "failed" | "stopped";

/** The charge's key: one per run, so asking twice for the same run opens nothing new. */
export const chargeKey = (runId: Id<"agentRuns">) => `agent-run:${runId}`;

export async function openRunCharge(ctx: MutationCtx, input: { runId: Id<"agentRuns">; companyId: Id<"companies">; agent: Agent; memberId?: Id<"members"> }): Promise<RunCharge> {
  const company = await ctx.db.get(input.companyId);
  if (!company) return { ok: false, block: "plan", message: "The company is gone." };
  const opened = await openExecution(ctx, {
    company,
    key: chargeKey(input.runId),
    agent: input.agent,
    task: "agent_run",
    units: 1,
    autonomous: !input.memberId,
    ...(input.memberId ? { memberId: input.memberId } : {}),
    origin: input.memberId ? "member" : "automatic",
    source: { table: "agentRuns", id: input.runId },
    link: { label: "Agent", path: `/app/agents/${input.agent}` },
  });
  if (opened.ok) return { ok: true, executionId: opened.executionId, credits: opened.credits, unchecked: false };
  if (opened.block === "not_connected") return { ok: true, executionId: null, credits: 0, unchecked: true, why: opened.message };
  return opened;
}

/** Holds the credit before the run's first model call. An unchecked run has nothing to hold. */
export async function reserveRunCharge(ctx: ActionCtx, charge: RunCharge): Promise<{ ok: true } | { ok: false; block: Block; message: string }> {
  if (!charge.ok) return charge;
  if (charge.executionId === null) return { ok: true };
  return reserveExecution(ctx, charge.executionId);
}

/** Charges a run that finished its work; releases the hold for any other end. Safe to call more than once. */
export async function settleRunCharge(ctx: MutationCtx, executionId: Id<"aiExecutions"> | null, end: RunEnd): Promise<void> {
  if (executionId === null) return;
  await finishExecution(ctx, executionId, end === "done" ? { completedUnits: 1 } : { ended: end === "stopped" ? "canceled" : "failed" });
}
