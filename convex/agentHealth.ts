/**
 * Staff › Operations › Agent health (sections 15 and 30): how each of the eight agents and Selestial AI is doing,
 * read from the records the runtimes already keep (agentRuns, chatRuns), named with one lifecycle
 * (lib/executionLifecycle.ts). Counts are of what was recorded in the window; with no runs, a card says so instead of
 * showing a rate.
 *
 * Staff see what a run did as tool names, decisions and the gate's own words: never its goal, transcript, inputs or
 * outputs, which can hold a company's customer details.
 *
 * Two recovery actions, each server-checked against the run's state and audited (a security event, and an event in
 * the company's own history):
 *   - Cancel: stops a queued, running or waiting run. What it proposed is withdrawn; what it did stays done.
 *   - Resume from checkpoint: only for a run that was interrupted or lost its model provider. It continues from its
 *     saved conversation; every check runs again (kill switches, the agent's level, the plan, credits), and a call it
 *     already carried out is never carried out again.
 * There is no "repeat" button: nothing here sends a message or moves money by itself.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { withdrawRunProposals } from "./agents/runtime/approvals";
import { finish } from "./agents/runtime/loop";
import type { LLMMessage } from "./agents/runtime/provider";
import { ACTIVE_RUN_STATUSES } from "./agents/runtime/schema";
import { actionLabel, innerCall } from "./agents/runtime/stepWords";
import { staffMutation, staffQuery } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { ACTIVE_LIFECYCLE, agentRunLifecycle, ATTENTION_LIFECYCLE, chatRunLifecycle, EXECUTED_CHAT_STEPS, EXECUTED_DECISIONS, LIFECYCLE_LABELS, type Lifecycle, retrySafety } from "./lib/executionLifecycle";
import { noteSecuritySignal } from "./lib/security/record";
import { AGENTS, type Agent } from "./lib/statuses";
import { AGENT_NAMES } from "./lib/texting/businessState";

const DAY = 86_400_000;
export const WINDOW_DAYS = 7;
/** The most runs read per runtime for the window; past it the cards say they show the most recent ones only. */
const CAP = 1000;
/** Ended early: these are the runs whose work so far is looked up, to tell "failed" from "partially completed". */
const LOOKUP_CAP = 300;
/** A run is resumed by staff at most this many times. */
export const MAX_RESUMES = 2;
/** Older than this, an interrupted run's work has likely moved on: a person starts it again instead. */
export const RESUME_WITHIN_MS = 3 * DAY;

export type HealthKey = Agent | "selestial";
export const HEALTH_KEYS: readonly HealthKey[] = [...AGENTS, "selestial"];
const NAMES: Record<HealthKey, string> = { ...AGENT_NAMES, selestial: "Selestial AI" };

async function agentExecuted(ctx: QueryCtx, runId: Id<"agentRuns">): Promise<number> {
  const steps = await ctx.db
    .query("agentRunSteps")
    .withIndex("by_run_index", (q) => q.eq("runId", runId))
    .take(200);
  return steps.filter((step) => step.decision !== undefined && EXECUTED_DECISIONS.has(step.decision)).length;
}

async function chatExecuted(ctx: QueryCtx, run: Doc<"chatRuns">): Promise<number> {
  const steps = await ctx.db
    .query("chatActionSteps")
    .withIndex("by_company_run", (q) => q.eq("companyId", run.companyId).eq("runId", run._id))
    .take(200);
  return steps.filter((step) => EXECUTED_CHAT_STEPS.has(step.status)).length;
}

export type Ran = { key: HealthKey; runtime: "agent" | "chat"; id: string; companyId: Id<"companies">; state: Lifecycle; at: number; durationMs: number | null; words: string | null; resumed: boolean; costMicros: number; executionId: Id<"aiExecutions"> | null };

export async function recentRuns(ctx: QueryCtx, since: number, now: number): Promise<{ runs: Ran[]; complete: boolean }> {
  const agentRows = await ctx.db
    .query("agentRuns")
    .withIndex("by_created", (q) => q.gte("createdAt", since))
    .order("desc")
    .take(CAP + 1);
  const chatRows = await ctx.db
    .query("chatRuns")
    .withIndex("by_started", (q) => q.gte("startedAt", since))
    .order("desc")
    .take(CAP + 1);
  let lookups = 0;
  const runs: Ran[] = [];
  for (const run of agentRows.slice(0, CAP)) {
    const endedEarly = run.status === "failed" || run.status === "stopped";
    const executed = endedEarly && lookups++ < LOOKUP_CAP ? await agentExecuted(ctx, run._id) : 0;
    const state = agentRunLifecycle(run, { executed, now });
    runs.push({ key: run.agent, runtime: "agent", id: run._id, companyId: run.companyId, state, at: run.finishedAt ?? run.heartbeatAt ?? run.createdAt, durationMs: state === "completed" && run.startedAt !== undefined && run.finishedAt !== undefined ? run.finishedAt - run.startedAt : null, words: run.error ?? null, resumed: (run.resumes ?? 0) > 0, costMicros: run.costMicros, executionId: run.executionId ?? null });
  }
  for (const run of chatRows.slice(0, CAP)) {
    const endedEarly = run.status === "failed" || run.status === "stopped";
    const executed = endedEarly && lookups++ < LOOKUP_CAP ? await chatExecuted(ctx, run) : 0;
    const state = chatRunLifecycle(run, { executed, now });
    runs.push({ key: "selestial", runtime: "chat", id: run._id, companyId: run.companyId, state, at: run.endedAt ?? run.heartbeatAt, durationMs: state === "completed" && run.endedAt !== undefined ? run.endedAt - run.startedAt : null, words: run.error ?? null, resumed: run.retryOf !== undefined, costMicros: 0, executionId: run.executionId ?? null });
  }
  return { runs, complete: agentRows.length <= CAP && chatRows.length <= CAP && lookups <= LOOKUP_CAP };
}

/** "Healthy" needs evidence: a card with nothing ended in the window says so instead. */
export function operationalState(counts: { ended: number; troubled: number; interrupted: number }): { state: "no_activity" | "healthy" | "degraded" | "failing"; words: string } {
  if (counts.ended === 0) return { state: "no_activity", words: `Nothing finished in the last ${WINDOW_DAYS} days.` };
  const rate = counts.troubled / counts.ended;
  if (counts.ended >= 4 && rate >= 0.5) return { state: "failing", words: `${Math.round(rate * 100)}% of runs ended badly.` };
  if (counts.interrupted > 0 || (counts.ended >= 4 && rate >= 0.2)) return { state: "degraded", words: counts.interrupted > 0 ? "Some runs were interrupted." : `${Math.round(rate * 100)}% of runs ended badly.` };
  return { state: "healthy", words: "Runs are finishing." };
}

/** One card per agent and Selestial AI, over the last seven days. */
export const overview = staffQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const since = now - WINDOW_DAYS * DAY;
    const { runs, complete } = await recentRuns(ctx, since, now);
    const names = new Map<Id<"companies">, string>();
    const cards = [];
    for (const key of HEALTH_KEYS) {
      const mine = runs.filter((run) => run.key === key);
      const count = (states: Lifecycle[]) => mine.filter((run) => states.includes(run.state)).length;
      const ended = mine.filter((run) => !ACTIVE_LIFECYCLE.has(run.state) && run.state !== "cancelled");
      const troubled = ended.filter((run) => ATTENTION_LIFECYCLE.has(run.state));
      const durations = mine.flatMap((run) => (run.durationMs === null ? [] : [run.durationMs]));
      const resumedEnded = mine.filter((run) => run.resumed && !ACTIVE_LIFECYCLE.has(run.state));
      let credits = 0;
      let charged = 0;
      for (const run of mine) {
        if (!run.executionId) continue;
        const execution = await ctx.db.get(run.executionId);
        if (execution?.charged) {
          credits += execution.charged;
          charged++;
        }
      }
      const last = troubled.sort((a, b) => b.at - a.at)[0] ?? null;
      if (last && !names.has(last.companyId)) names.set(last.companyId, (await ctx.db.get(last.companyId))?.name ?? "A company");
      cards.push({
        key,
        name: NAMES[key],
        ...operationalState({ ended: ended.length, troubled: troubled.length, interrupted: count(["interrupted"]) }),
        runs: mine.length,
        active: mine.filter((run) => ACTIVE_LIFECYCLE.has(run.state)).length,
        awaitingApproval: count(["awaiting_approval"]),
        completed: count(["completed"]),
        failed: count(["failed"]),
        partial: count(["partially_completed"]),
        interrupted: count(["interrupted"]),
        needsAttention: count(["needs_attention"]),
        cancelled: count(["cancelled"]),
        averageMs: durations.length ? Math.round(durations.reduce((sum, ms) => sum + ms, 0) / durations.length) : null,
        // What companies were charged (credits), apart from Selestial's own model cost (an estimate, agents only).
        credits,
        chargedRuns: charged,
        modelCostMicros: mine.reduce((sum, run) => sum + run.costMicros, 0),
        recovery: resumedEnded.length ? { resumed: resumedEnded.length, completed: resumedEnded.filter((run) => run.state === "completed").length } : null,
        lastFailure: last ? { runtime: last.runtime, id: last.id, at: last.at, state: last.state, label: LIFECYCLE_LABELS[last.state], company: names.get(last.companyId)!, words: (last.words ?? LIFECYCLE_LABELS[last.state]).slice(0, 240) } : null,
      });
    }
    return { now, windowDays: WINDOW_DAYS, complete, cards };
  },
});

/** The runs behind a card, newest first, for drilling in. */
export const runs = staffQuery({
  args: { key: v.string(), attention: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    if (!HEALTH_KEYS.includes(args.key as HealthKey)) notFound();
    const now = Date.now();
    const { runs: all } = await recentRuns(ctx, now - WINDOW_DAYS * DAY, now);
    const mine = all.filter((run) => run.key === args.key && (!args.attention || ATTENTION_LIFECYCLE.has(run.state))).sort((a, b) => b.at - a.at).slice(0, 100);
    const names = new Map<Id<"companies">, string>();
    for (const run of mine) if (!names.has(run.companyId)) names.set(run.companyId, (await ctx.db.get(run.companyId))?.name ?? "A company");
    return mine.map((run) => ({ runtime: run.runtime, id: run.id, company: names.get(run.companyId)!, state: run.state, label: LIFECYCLE_LABELS[run.state], at: run.at, durationMs: run.durationMs, words: run.words?.slice(0, 240) ?? null }));
  },
});

const TRIGGER_WORDS: Record<Doc<"agentRuns">["trigger"]["kind"], string> = { event: "An event", schedule: "A schedule", manual: "A person", resume: "A resumed piece of work" };

/**
 * One run's account (section 15): what started it, who authorized it, what it did and with what effect, what is
 * unfinished, whether a retry is safe, its credit, and what resuming would do. Without its content.
 */
export const run = staffQuery({
  args: { runtime: v.union(v.literal("agent"), v.literal("chat")), id: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    if (args.runtime === "chat") {
      const id = ctx.db.normalizeId("chatRuns", args.id);
      const row = id ? await ctx.db.get(id) : null;
      if (!row) notFound();
      const steps = await ctx.db
        .query("chatActionSteps")
        .withIndex("by_company_run", (q) => q.eq("companyId", row.companyId).eq("runId", row._id))
        .take(200);
      const executed = steps.filter((step) => EXECUTED_CHAT_STEPS.has(step.status)).length;
      const state = chatRunLifecycle(row, { executed, now });
      const member = await ctx.db.get(row.initiatedBy);
      const company = await ctx.db.get(row.companyId);
      return {
        runtime: "chat" as const,
        id: row._id,
        name: NAMES.selestial,
        company: company?.name ?? "A company",
        state,
        label: LIFECYCLE_LABELS[state],
        startedBy: "A person in Selestial AI",
        authorizedBy: member?.name ?? "A team member",
        startedAt: row.startedAt,
        endedAt: row.endedAt ?? null,
        words: row.error ?? null,
        credit: await creditOf(ctx, row.executionId ?? null),
        steps: steps.map((step) => ({ at: step.createdAt, action: actionLabel(step.tool), decision: step.status, why: null as string | null, external: EXECUTED_CHAT_STEPS.has(step.status) })),
        unfinished: steps.filter((step) => step.status === "awaiting_approval" || step.status === "running").map((step) => actionLabel(step.tool)),
        retry: retrySafety(state, { unsettledAction: steps.some((step) => step.status === "running") }),
        resume: { allowed: false, why: "The person retries from their chat. Actions already carried out are not repeated." },
        cancel: { allowed: false, why: "The person stops it from their chat." },
      };
    }
    const id = ctx.db.normalizeId("agentRuns", args.id);
    const row = id ? await ctx.db.get(id) : null;
    if (!row) notFound();
    const steps = await ctx.db
      .query("agentRunSteps")
      .withIndex("by_run_index", (q) => q.eq("runId", row._id))
      .take(300);
    const executed = steps.filter((step) => step.decision !== undefined && EXECUTED_DECISIONS.has(step.decision)).length;
    const state = agentRunLifecycle(row, { executed, now });
    const company = await ctx.db.get(row.companyId);
    const requester = row.requestedBy ? await ctx.db.get(row.requestedBy.memberId) : null;
    const pending = [];
    for (const approvalId of row.waitingOn ?? []) {
      const approval = await ctx.db.get(approvalId);
      if (approval?.status === "pending") pending.push(approval.summary);
    }
    const resume = await resumable(ctx, row, state, now);
    return {
      runtime: "agent" as const,
      id: row._id,
      name: NAMES[row.agent],
      company: company?.name ?? "A company",
      state,
      label: LIFECYCLE_LABELS[state],
      startedBy: `${TRIGGER_WORDS[row.trigger.kind] ?? "Selestial"} (${row.trigger.name})`,
      authorizedBy: requester ? `${requester.name}${row.requestedBy?.via === "selestial" ? ", through Selestial AI" : ""}` : "Nobody: the agent worked on its own, at the levels the Owner set",
      startedAt: row.startedAt ?? row.createdAt,
      endedAt: row.finishedAt ?? null,
      words: row.error ?? null,
      credit: await creditOf(ctx, row.executionId ?? null),
      modelCostMicros: row.costMicros,
      limits: { steps: `${row.turns} of ${row.limits.maxSteps}`, repeats: row.repeats ?? 0 },
      steps: steps
        .filter((step) => step.kind === "tool")
        .map((step) => ({ at: step._creationTime, action: actionLabel(innerCall(step.tool ?? "tool", null).name), decision: step.decision ?? null, why: step.why ?? null, external: step.decision !== undefined && EXECUTED_DECISIONS.has(step.decision) && step.risk !== undefined && step.risk !== "read" })),
      unfinished: pending,
      retry: retrySafety(state, { unsettledAction: false }),
      resume,
      cancel: ACTIVE_RUN_STATUSES.includes(row.status) ? { allowed: true, why: "Stops it now. Anything it proposed is withdrawn; anything it already did stays done." } : { allowed: false, why: "It has already ended." },
    };
  },
});

async function creditOf(ctx: QueryCtx, executionId: Id<"aiExecutions"> | null) {
  if (!executionId) return { state: "none", words: "No credit was held for this run." };
  const execution = await ctx.db.get(executionId);
  if (!execution) return { state: "none", words: "No credit was held for this run." };
  const words =
    execution.state === "completed"
      ? `Charged ${execution.charged ?? execution.credits} credit(s).`
      : execution.state === "reserved"
        ? `${execution.credits} credit(s) held, not charged yet.`
        : execution.state === "pending" || execution.state === "reserving"
          ? "Opened; nothing held yet."
          : "Released: nothing was charged.";
  return { state: execution.state, settlement: execution.settlement, words };
}

/** Why a run may or may not be resumed by staff, checked again by the mutation. */
async function resumable(ctx: QueryCtx, run: Doc<"agentRuns">, state: Lifecycle, now: number): Promise<{ allowed: boolean; why: string }> {
  if (run.status !== "failed" || (run.endReason !== "interrupted" && run.endReason !== "provider")) {
    return { allowed: false, why: state === "needs_attention" || state === "partially_completed" ? "It stopped at a limit or a rule: the Owner starts it again from the agent, within their own limits." : "Only a run that was interrupted, or whose model provider failed, is resumed here." };
  }
  if ((run.resumes ?? 0) >= MAX_RESUMES) return { allowed: false, why: `It was already resumed ${MAX_RESUMES} times.` };
  if (now - (run.finishedAt ?? run.createdAt) > RESUME_WITHIN_MS) return { allowed: false, why: "It ended more than three days ago; the work has likely moved on." };
  const other = await ctx.db
    .query("agentRuns")
    .withIndex("by_company_agent_entity", (q) => q.eq("companyId", run.companyId).eq("agent", run.agent).eq("entityKey", run.entityKey))
    .order("desc")
    .take(20);
  if (other.some((row) => row._id !== run._id && ACTIVE_RUN_STATUSES.includes(row.status))) return { allowed: false, why: "The agent is already working on the same thing in another run." };
  return { allowed: true, why: "Continues from where it stopped. Every check runs again, and nothing it already carried out is carried out again." };
}

async function agentRunOf(ctx: QueryCtx, id: string): Promise<Doc<"agentRuns">> {
  const runId = ctx.db.normalizeId("agentRuns", id);
  const row = runId ? await ctx.db.get(runId) : null;
  if (!row) notFound();
  return row;
}

async function audit(ctx: MutationCtx & { staff: Doc<"staff"> }, run: Doc<"agentRuns">, what: "cancelled" | "resumed") {
  await noteSecuritySignal(ctx, { signal: what === "cancelled" ? "staff.agent_run_cancelled" : "staff.agent_run_resumed", companyId: run.companyId, actor: { kind: "staff", id: ctx.staff._id }, subject: { table: "agentRuns", id: run._id }, detail: `agent=${run.agent}` });
  await recordEvent(ctx, { companyId: run.companyId, type: `agent_runtime.staff_${what}`, actor: { kind: "system" }, subject: { table: "agentRuns", id: run._id }, data: { agent: run.agent } });
}

/** Stops a run that is still going. Server-checked: only an active run, and only with "Recover agent work". */
export const cancel = staffMutation({
  args: { id: v.string() },
  capability: "agents.recover",
  handler: async (ctx, args) => {
    const run = await agentRunOf(ctx, args.id);
    if (!ACTIVE_RUN_STATUSES.includes(run.status)) throw userError("This run has already ended.");
    const words = "Stopped by Selestial support. Anything it already did stays done.";
    await finish(ctx, run, "stopped", words, "cancelled");
    await withdrawRunProposals(ctx, run, null, "Withdrawn: Selestial support stopped this work before anyone decided.");
    await audit(ctx, run, "cancelled");
    return null;
  },
});

/**
 * Continues an interrupted run from its saved conversation. A model turn whose tool calls were cut off is closed
 * first with what really happened to each call: a call runs in one transaction with its log, so a logged call was
 * carried out and one that is not logged never ran.
 */
export const resume = staffMutation({
  args: { id: v.string() },
  capability: "agents.recover",
  handler: async (ctx, args) => {
    const run = await agentRunOf(ctx, args.id);
    const now = Date.now();
    const verdict = await resumable(ctx, run, agentRunLifecycle(run, { executed: 0, now }), now);
    if (!verdict.allowed) throw userError(verdict.why);
    const transcript = await closeOpenCalls(ctx, run);
    const note = "[resumed] Selestial support resumed this work after it was interrupted. Check what already happened before acting again: a call already carried out answers with its earlier result.";
    await ctx.db.patch(run._id, { status: "queued", transcript, inbox: [...(run.inbox ?? []), note].slice(-20), error: undefined, endReason: undefined, finishedAt: undefined, resumes: (run.resumes ?? 0) + 1 });
    await ctx.scheduler.runAfter(0, internal.agents.runtime.loop.run, { runId: run._id });
    await audit(ctx, run, "resumed");
    return null;
  },
});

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
