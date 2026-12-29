/**
 * Task contracts between agents (Agent Coordination Engine). One agent asks another for a piece of work through a
 * typed contract instead of a conversation: who it is from and to, the objective, the facts it carries, which
 * catalog actions the receiver may use for it, its budget, what it should produce and how that is checked.
 *
 * Opening a contract:
 *   1. refuses a capability that is not in the permission catalog or not in the receiver's lane;
 *   2. refuses a contract deeper than MAX_HANDOFF_DEPTH, so a chain of handoffs can't fan out without end;
 *   3. returns the existing contract for the same dedupKey, so the same need never opens twice;
 *   4. opens a task in the receiver's lane (lib/taskState.ts), so the receiver's existing screens show it;
 *   5. where the Owner turned the agent runtime on for the receiver, starts a run through the runtime's own
 *      `enqueueAgentRun` with the contract's budget and its actions as the run's `allowedActions`: the runtime's gate
 *      refuses anything outside the contract, and still decides every action inside it at the Owner's level;
 *   6. where the receiver is not switched on, the Owner holds the work (`holder: "owner"`): its task is in the
 *      receiver's lane for them to act on, and its outcome record says so, so nothing waits silently in a queue.
 *
 * A contract is refused when it would hand work back to an agent already in its chain for the same kind of work
 * (A → B → A), so two agents can't pass one need back and forth.
 *
 * Nothing here sends a message, opens a hiring role or spends money.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { enqueueAgentRun } from "../agents/runtime/runs";
import { closeFollowed, followHandoff } from "../agents/collab/journeys";
import type { Actor } from "../lib/events";
import { recordEvent } from "../lib/events";
import { actionDef } from "../lib/permissionCatalog";
import type { Agent } from "../lib/statuses";
import { liveTaskByKey, openTask } from "../lib/taskState";
import { recordAction } from "./outcomes";
import type { OutcomeWorkflow } from "./schema";

export const MAX_HANDOFF_DEPTH = 2;
const MINUTE = 60_000;
/** A handoff's run is smaller than a default run: it has one objective. */
export const HANDOFF_BUDGET = { maxSteps: 8, maxCostMicros: 250_000, timeoutMs: 5 * MINUTE } as const;

export type Contract = {
  companyId: Id<"companies">;
  from: Agent;
  to: Agent;
  kind: string;
  objective: string;
  context: Record<string, string | number | boolean | null>;
  capabilities: string[];
  expectedOutput: string;
  verification: string;
  dedupKey: string;
  situationId?: Id<"situations">;
  parentId?: Id<"agentHandoffs">;
  /** The records the work is about. The situation, when there is one, is added. */
  related?: { table: string; id: string }[];
  /** When the facts in `context` were read. Defaults to now. */
  evidenceAsOf?: number;
  /** The outcome workflow this contract's work is tracked under (outcomes.ts), with what the owner knows it by. */
  tracked?: { workflow: OutcomeWorkflow; key: string; about: string };
  budget?: Partial<typeof HANDOFF_BUDGET>;
  /** The receiver's task. `key` keeps it to one live task (lib/taskState.ts liveTaskByKey). */
  task: { key: string; title: string; nextAction: string; completionCondition: string; dueAt: number };
  /** A live task in the receiver's lane that already carries this need: the contract attaches to it instead of opening another. */
  existingTaskId?: Id<"tasks">;
  actor: Actor;
  /**
   * False when the asker starts the receiver itself, for the same person and with the same limits (agents/collab/ask.ts):
   * the contract, its task and its record are the same, and it is accepted once that run starts.
   */
  startRun?: boolean;
};

export class ContractError extends Error {}

/** Checks a contract before anything is written. Throws ContractError with what is wrong. Pure apart from the parent read. */
export async function checkContract(ctx: MutationCtx, contract: Contract): Promise<number> {
  if (contract.from === contract.to) throw new ContractError("An agent can't hand work to itself.");
  if (contract.capabilities.length === 0) throw new ContractError("A handoff must name what the receiver may do.");
  for (const key of contract.capabilities) {
    const def = actionDef(key);
    if (!def) throw new ContractError(`"${key}" is not an action in the permission catalog.`);
    if (def.agent !== contract.to) throw new ContractError(`"${key}" belongs to ${def.agent}, not ${contract.to}.`);
  }
  let depth = 0;
  if (contract.parentId) {
    const parent = await ctx.db.get(contract.parentId);
    if (!parent || parent.companyId !== contract.companyId) throw new ContractError("The handoff this continues was not found.");
    depth = parent.depth + 1;
    // Walk the chain: handing the same kind of work back to an agent that already passed it on is a loop.
    let node: Doc<"agentHandoffs"> | null = parent;
    for (let hops = 0; node && hops <= MAX_HANDOFF_DEPTH + 1; hops++) {
      if (node.from === contract.to && node.kind === contract.kind) throw new ContractError(`${contract.to} already handed this ${contract.kind} work on; it can't come back to it.`);
      node = node.parentId ? await ctx.db.get(node.parentId) : null;
    }
  }
  if (depth > MAX_HANDOFF_DEPTH) throw new ContractError(`Handoffs may go at most ${MAX_HANDOFF_DEPTH} deep.`);
  return depth;
}

export type Opened = { handoff: Doc<"agentHandoffs">; outcome: "opened" | "existing"; run: "started" | "merged" | "duplicate" | "runtime_off" };

export async function openHandoff(ctx: MutationCtx, contract: Contract): Promise<Opened> {
  const dedupKey = contract.dedupKey.slice(0, 300);
  const existing = await ctx.db
    .query("agentHandoffs")
    .withIndex("by_company_dedup", (q) => q.eq("companyId", contract.companyId).eq("dedupKey", dedupKey))
    .order("desc")
    .first();
  if (existing && (existing.status === "open" || existing.status === "accepted")) return { handoff: existing, outcome: "existing", run: existing.runId ? "duplicate" : "runtime_off" };

  const depth = await checkContract(ctx, contract);
  const budget = { ...HANDOFF_BUDGET, ...contract.budget };
  const now = Date.now();

  const reuse = contract.existingTaskId ? await ctx.db.get(contract.existingTaskId) : null;
  const usable = reuse && reuse.companyId === contract.companyId && reuse.agent === contract.to && reuse.status !== "done" && reuse.status !== "cancelled" ? reuse : null;
  const live = usable ?? (await liveTaskByKey(ctx, contract.companyId, contract.task.key));
  const taskId =
    live?._id ??
    (await openTask(ctx, {
      companyId: contract.companyId,
      agent: contract.to,
      title: contract.task.title,
      nextAction: contract.task.nextAction,
      completionCondition: contract.task.completionCondition,
      dueAt: contract.task.dueAt,
      key: contract.task.key,
      actor: contract.actor,
    }));

  const handoffId = await ctx.db.insert("agentHandoffs", {
    companyId: contract.companyId,
    from: contract.from,
    to: contract.to,
    kind: contract.kind,
    objective: contract.objective.slice(0, 1000),
    context: contract.context,
    capabilities: contract.capabilities,
    expectedOutput: contract.expectedOutput.slice(0, 500),
    verification: contract.verification.slice(0, 500),
    budget,
    depth,
    ...(contract.parentId ? { parentId: contract.parentId } : {}),
    ...(contract.situationId ? { situationId: contract.situationId } : {}),
    taskId,
    dedupKey,
    status: "open",
    related: [...(contract.situationId ? [{ table: "situations", id: contract.situationId as string }] : []), ...(contract.related ?? [])].slice(0, 10),
    evidenceAsOf: contract.evidenceAsOf ?? now,
    deadlineAt: contract.task.dueAt,
    createdAt: now,
  });

  const goal = runGoal(contract, taskId);
  const queued = contract.startRun === false ? null : await enqueueAgentRun(ctx, {
    companyId: contract.companyId,
    agent: contract.to,
    trigger: { kind: "event", name: `handoff.${contract.kind}`, ref: { table: "agentHandoffs", id: handoffId } },
    entityKey: `handoff:${contract.kind}`,
    dedupKey: `handoff:${handoffId}`,
    goal,
    limits: budget,
    // The runtime's gate refuses any action outside the contract, whatever its level (reads are always allowed).
    allowedActions: contract.capabilities,
  });
  if (queued) await ctx.db.patch(handoffId, { runId: queued.runId, status: "accepted", holder: "agent" });
  else await ctx.db.patch(handoffId, { holder: "owner" });
  // Shared work follows it, where agents work together: the receiver reports back on it (agents/collab/journeys.ts).
  if (contract.startRun !== false) await followHandoff(ctx, (await ctx.db.get(handoffId))!);
  if (contract.tracked) {
    await recordAction(ctx, {
      companyId: contract.companyId,
      workflow: contract.tracked.workflow,
      key: contract.tracked.key,
      about: contract.tracked.about,
      agent: contract.from,
      state: queued ? "awaiting_evidence" : "owner_needed",
      kind: queued ? "handoff_accepted" : "receiver_off",
      ref: { table: "agentHandoffs", id: handoffId },
      handoffId,
      ...(contract.situationId ? { situationId: contract.situationId } : {}),
    });
  }

  await recordEvent(ctx, {
    companyId: contract.companyId,
    type: "intelligence.handoff_opened",
    actor: contract.actor,
    subject: { table: "tasks", id: taskId },
    data: { from: contract.from, to: contract.to, kind: contract.kind, runtime: queued ? queued.outcome : "off" },
  });
  return { handoff: (await ctx.db.get(handoffId))!, outcome: "opened", run: queued ? queued.outcome : "runtime_off" };
}

/** The run's goal: the contract in plain words. Only facts the company's own records hold, never outside text. */
function runGoal(contract: Contract, taskId: Id<"tasks">): string {
  const facts = Object.entries(contract.context)
    .map(([key, value]) => `- ${key}: ${value === null ? "unknown" : String(value)}`)
    .join("\n");
  return [
    `Handoff from ${contract.from}: ${contract.objective}`,
    `Facts:\n${facts}`,
    `You may use only these actions for it, each at the level the Owner set: ${contract.capabilities.join(", ")}.`,
    `Expected: ${contract.expectedOutput}`,
    `It is done when: ${contract.verification}`,
    `Your task for it is ${taskId}. Opening a hiring role or setting pay is the Owner's decision: if one is needed, tell the owner with notify_owner.`,
  ].join("\n\n");
}

/** Closes a contract with its outcome and the evidence behind it. Only a contract still open or accepted changes. */
export async function closeHandoff(ctx: MutationCtx, handoff: Doc<"agentHandoffs">, status: "done" | "failed" | "cancelled", outcome: string, actor: Actor, evidence?: { kind: string; ref?: { table: string; id: string } }): Promise<void> {
  if (handoff.status !== "open" && handoff.status !== "accepted") return;
  await ctx.db.patch(handoff._id, { status, outcome: outcome.slice(0, 500), closedAt: Date.now(), closingEvidence: { kind: evidence?.kind ?? status, words: outcome.slice(0, 300), ...(evidence?.ref ? { ref: evidence.ref } : {}) } });
  await closeFollowed(ctx, handoff, status, outcome);
  if (handoff.taskId) await recordEvent(ctx, { companyId: handoff.companyId, type: `intelligence.handoff_${status}`, actor, subject: { table: "tasks", id: handoff.taskId }, data: { kind: handoff.kind, to: handoff.to } });
}
