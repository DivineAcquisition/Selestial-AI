/**
 * One lifecycle for every agent execution (section 15), read from the records each runtime already keeps: the eight
 * agents' runs (agentRuns, convex/agents/runtime) and Selestial AI's chat runs (chatRuns, convex/chatRuns.ts). No
 * second state is stored: each runtime keeps its own status, and this names it the same way everywhere, for staff and
 * for the person whose work it is.
 *
 *   queued               waiting to begin
 *   running              working now (its worker reported in the last STALE_MS)
 *   waiting              waiting on something outside it: the person's answer to a question, or another agent's
 *   awaiting_approval    an action waits for an authorized decision
 *   interrupted          its worker stopped reporting (a crash or a deploy) and nothing it did since is known
 *   recovering           resuming safely: after an approval, or a retry that skips what already happened
 *   partially_completed  ended early after carrying out part of the work; what it did stands, nothing is undone
 *   completed            finished what it set out to do
 *   failed               could not finish, and changed nothing outside Selestial
 *   cancelled            stopped on purpose: by a person, a pause or a switch-off
 *   needs_attention      stopped by a limit, the plan or the model, and needs a person to decide what's next
 */
import type { Doc } from "../_generated/dataModel";

export const LIFECYCLE = ["queued", "running", "waiting", "awaiting_approval", "interrupted", "recovering", "partially_completed", "completed", "failed", "cancelled", "needs_attention"] as const;
export type Lifecycle = (typeof LIFECYCLE)[number];

export const LIFECYCLE_LABELS: Record<Lifecycle, string> = {
  queued: "Queued",
  running: "Running",
  waiting: "Waiting",
  awaiting_approval: "Awaiting approval",
  interrupted: "Interrupted",
  recovering: "Recovering",
  partially_completed: "Partially completed",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  needs_attention: "Needs attention",
};

/** Still going: counted as active, never as an outcome. */
export const ACTIVE_LIFECYCLE: ReadonlySet<Lifecycle> = new Set(["queued", "running", "waiting", "awaiting_approval", "recovering"]);
/** Ended in a way a person should look at. */
export const ATTENTION_LIFECYCLE: ReadonlySet<Lifecycle> = new Set(["interrupted", "partially_completed", "failed", "needs_attention"]);

/** A worker quiet this long has stopped: the runtimes' own sweeps use the same 15 minutes. */
export const STALE_MS = 15 * 60_000;

/** Why an agent run ended early, as its runtime recorded it (agentRuns.endReason). */
export const END_REASONS = ["cancelled", "limit", "not_allowed", "interrupted", "provider", "declined"] as const;
export type EndReason = (typeof END_REASONS)[number];

type Facts = {
  /** Steps that carried out an action with an effect (sent, changed or created something). */
  executed: number;
  now: number;
};

export function agentRunLifecycle(run: Pick<Doc<"agentRuns">, "status" | "startedAt" | "heartbeatAt" | "endReason">, facts: Facts): Lifecycle {
  switch (run.status) {
    // A run that already started and is queued again is resuming after its approvals were decided (runs.noteDecision).
    case "queued":
      return run.startedAt !== undefined ? "recovering" : "queued";
    case "running":
      return run.heartbeatAt !== undefined && facts.now - run.heartbeatAt > STALE_MS ? "interrupted" : "running";
    case "waiting_approval":
      return "awaiting_approval";
    case "waiting_reply":
      return "waiting";
    case "done":
      return "completed";
    case "stopped":
      if (run.endReason === "cancelled") return "cancelled";
      return facts.executed > 0 ? "partially_completed" : "needs_attention";
    case "failed":
      if (facts.executed > 0) return "partially_completed";
      return run.endReason === "interrupted" ? "interrupted" : "failed";
  }
}

export function chatRunLifecycle(run: Pick<Doc<"chatRuns">, "status" | "heartbeatAt" | "stopRequestedAt" | "retryOf">, facts: Facts): Lifecycle {
  switch (run.status) {
    case "queued":
      return run.retryOf ? "recovering" : "queued";
    case "running":
      if (facts.now - run.heartbeatAt > STALE_MS) return "interrupted";
      // A retry skips the tool calls its first run already carried out (chatActionSteps.idempotencyKey).
      return run.retryOf ? "recovering" : "running";
    case "awaiting_approval":
      return "awaiting_approval";
    case "needs_input":
      return "waiting";
    case "completed":
      return "completed";
    case "stopped":
      if (run.stopRequestedAt !== undefined) return "cancelled";
      return facts.executed > 0 ? "partially_completed" : "needs_attention";
    case "failed":
      return facts.executed > 0 ? "partially_completed" : "failed";
  }
}

/** Decisions on an agent's step that carried out an action (convex/agents/runtime/gate.ts). */
export const EXECUTED_DECISIONS: ReadonlySet<string> = new Set(["executed", "executed_reported"]);
/** A chat step that carried out an action (convex/lib/chat/schema.ts). */
export const EXECUTED_CHAT_STEPS: ReadonlySet<string> = new Set(["done"]);

/**
 * Whether running the same work again is safe, and why. Every resume goes through the runtime's own checks again
 * (kill switches, the agent's level, the plan, credits), and a step already carried out is never carried out twice
 * (gate.ts "once" by call id; chat steps by idempotency key). What is never safe to repeat blindly: a run whose last
 * action may have reached someone and whose answer was lost.
 */
export function retrySafety(state: Lifecycle, input: { unsettledAction: boolean }): { safe: boolean; why: string } {
  if (ACTIVE_LIFECYCLE.has(state)) return { safe: false, why: "It is still going: nothing to retry." };
  if (state === "completed") return { safe: false, why: "It finished: starting it again would do the work twice." };
  if (state === "cancelled") return { safe: false, why: "It was stopped on purpose. A person starts it again if it is still wanted." };
  if (input.unsettledAction) return { safe: false, why: "Its last action may have gone out and its answer was lost. Check that action first; it is never repeated blindly." };
  return { safe: true, why: "Resuming skips every action already carried out, and checks permissions, the plan and credits again." };
}
