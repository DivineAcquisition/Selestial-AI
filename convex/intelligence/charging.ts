/**
 * Credits for agent runtime runs (docs/intelligence/00-architecture.md). One run that finishes its work on its own
 * is one unit of `agent_run`, priced on the rate card in force (1 credit on 2026-12r, approved by the owner on
 * December 9, 2026). It goes through the same lifecycle as every other piece of AI work (lib/billing/executions.ts):
 *
 *   openRunCharge     (mutation, when the run is enqueued) prices it and checks plan, agent and spending controls
 *   reserveRunCharge  (action, before the first model call) has Autumn hold the credit
 *   settleRunCharge   (mutation, when the run ends) charges it if done, and releases it otherwise
 *   chargeLapsed      (mutation, when a run resumes after waiting) says whether its hold lapsed, so it opens anew
 *
 * The agent runtime calls these (convex/agents/runtime/*): this layer never starts or stops a run itself.
 *
 * When billing is not connected at all (a development deployment), the run goes ahead uncharged and is marked
 * unchecked, as `mayRun` (router.ts) already treats it. Any other refusal (no rate on the card in force, out of
 * credits, an agent budget or approval threshold, not in the plan) stops the run before its first model call.
 */
import type { Id } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx } from "../_generated/server";
import { finishExecution, openExecution, payWithSetupAllowance } from "../lib/billing/executions";
import { reserveExecution } from "../lib/billing/reserve";
import type { Block } from "../lib/billing/schema";
import type { Agent } from "../lib/statuses";

export type RunCharge =
  | { ok: true; executionId: Id<"aiExecutions">; credits: number; unchecked: false }
  | { ok: true; executionId: null; credits: 0; unchecked: true; why: string }
  | { ok: false; block: Block; message: string };

export type RunEnd = "done" | "failed" | "stopped";

/**
 * The charge's key: one per run and attempt, so asking twice opens nothing new. Attempt 0 is the run's first charge;
 * a later attempt is opened only when the earlier hold lapsed while the run waited (see `chargeLapsed`).
 */
export const chargeKey = (runId: Id<"agentRuns">, attempt = 0) => (attempt > 0 ? `agent-run:${runId}:${attempt}` : `agent-run:${runId}`);

/** A hold this close to expiry counts as lapsed, so the next model call never runs on a hold about to go. */
export const LAPSE_MARGIN_MS = 2 * 60_000;

/**
 * Whether a run's charge can no longer be settled as charged: its hold expired, was released, or never confirmed.
 * A run resuming after a long wait (an approval, say) checks this. When true it settles the old charge as "stopped"
 * (nothing was charged on it), opens a new one with the next attempt, and reserves it before its next model call.
 * Only one charge per run can ever complete, because a lapsed charge charges nothing.
 */
export async function chargeLapsed(ctx: MutationCtx, executionId: Id<"aiExecutions"> | null, now = Date.now()): Promise<boolean> {
  if (executionId === null) return false;
  const execution = await ctx.db.get(executionId);
  if (!execution) return true;
  if (execution.allowance) return false;
  if (execution.state === "reserved") return execution.lockExpiresAt !== undefined && execution.lockExpiresAt <= now + LAPSE_MARGIN_MS;
  // Already charged: never lapsed, so a run can't be charged twice.
  if (execution.state === "completed") return false;
  return execution.state !== "pending" && execution.state !== "reserving";
}

export async function openRunCharge(ctx: MutationCtx, input: { runId: Id<"agentRuns">; companyId: Id<"companies">; agent: Agent; memberId?: Id<"members">; attempt?: number }): Promise<RunCharge> {
  const company = await ctx.db.get(input.companyId);
  if (!company) return { ok: false, block: "plan", message: "The company is gone." };
  const opened = await openExecution(ctx, {
    company,
    key: chargeKey(input.runId, input.attempt),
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

/**
 * Charges a run that finished its work; releases the hold for any other end. Safe to call more than once. A finished
 * run that was setup work only (`setupWork`) is paid by the free initial Recruiter setup while any of it is left.
 */
export async function settleRunCharge(ctx: MutationCtx, executionId: Id<"aiExecutions"> | null, end: RunEnd, options: { setupWork?: boolean } = {}): Promise<void> {
  if (executionId === null) return;
  if (end === "done" && options.setupWork && (await payWithSetupAllowance(ctx, executionId))) return;
  await finishExecution(ctx, executionId, end === "done" ? { completedUnits: 1 } : { ended: end === "stopped" ? "canceled" : "failed" });
}
