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
 * Every run is funded one way, and says which (`funding`), so nothing runs unmetered by accident:
 *
 *   paid      an execution is open: the credit is held before the first model call and charged only if it ends done
 *   test      a deployment that is not production, where the work has no price (billing not connected, no published
 *             rate, agent not released): it runs uncharged and the run's model cost is still recorded. In production,
 *             only a company a staff admin marked internal (internal.ts), and only for billing not connected or no rate
 *   blocked   any refusal; in production that includes "no price", which `mayRun` (router.ts) also refuses before every
 *             model call (the Owner's decision of December 10, 2026: production never runs unmetered agent work)
 *
 * Partial work is never charged: a run that took an action and then failed is released, and its steps and model cost
 * stay on the run for staff (the same decision). Free setup work is the allowance's (lib/billing/allowance.ts), not a run's.
 */
import type { Id } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx } from "../_generated/server";
import { agentReleased } from "../lib/billing/catalog";
import { finishExecution, openExecution, payWithSetupAllowance } from "../lib/billing/executions";
import { reserveExecution } from "../lib/billing/reserve";
import type { Block } from "../lib/billing/schema";
import { environment } from "../lib/environment";
import type { Agent } from "../lib/statuses";
import { INTERNAL_TEST_WHY, isInternalCompany } from "./internal";

export type Funding = "paid" | "test" | "blocked";

export type RunCharge =
  | { ok: true; funding: "paid"; executionId: Id<"aiExecutions">; credits: number; unchecked: false }
  | { ok: true; funding: "test"; executionId: null; credits: 0; unchecked: true; why: string }
  | { ok: false; funding: "blocked"; block: Block; message: string };

/** Refusals that mean "this work has no price here", as opposed to "this company may not". */
const NO_PRICE: ReadonlySet<Block> = new Set(["not_connected", "not_approved", "not_released"]);
/** The "no price" refusals an internal test company may run past in production. Not `not_released`: a release flag is never funding. */
const INTERNAL_NO_PRICE: ReadonlySet<Block> = new Set(["not_connected", "not_approved"]);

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
  if (!company) return { ok: false, funding: "blocked", block: "plan", message: "The company is gone." };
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
  if (opened.ok) return { ok: true, funding: "paid", executionId: opened.executionId, credits: opened.credits, unchecked: false };
  if (NO_PRICE.has(opened.block) && environment() !== "production") return { ok: true, funding: "test", executionId: null, credits: 0, unchecked: true, why: `Test work on a deployment that is not production: ${opened.message}` };
  // Selestial's own and internal test companies: unpriced work runs as test work in production too. Release flags still hold.
  // The price is checked before release there, so release is checked here: an unreleased agent never runs on this path.
  if (INTERNAL_NO_PRICE.has(opened.block) && agentReleased(input.agent) && (await isInternalCompany(ctx, input.companyId))) return { ok: true, funding: "test", executionId: null, credits: 0, unchecked: true, why: `${INTERNAL_TEST_WHY} ${opened.message}` };
  return { ok: false, funding: "blocked", block: opened.block, message: environment() === "production" && NO_PRICE.has(opened.block) ? `Agent work is paused: ${opened.message}` : opened.message };
}

/** Holds the credit before the run's first model call. An unchecked run has nothing to hold. */
export async function reserveRunCharge(ctx: ActionCtx, charge: { ok: true; executionId: Id<"aiExecutions"> | null; credits?: number; unchecked?: boolean } | { ok: false; block: Block; message: string }): Promise<{ ok: true } | { ok: false; block: Block; message: string }> {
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
