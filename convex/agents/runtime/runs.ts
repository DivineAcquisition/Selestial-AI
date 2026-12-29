/**
 * Starting agent runtime work. A run is a row first (queued), so it survives a restart and can be found, shown
 * and replayed. Two rules keep work from being done twice:
 *   - dedupKey names the event that started it: the same event never starts a second run;
 *   - one active run per agent and entity: a new event for a record already being worked on is added to that
 *     run's inbox, and the run reads it at its next step (or when it resumes after an approval).
 *
 * `enqueueAgentRun` returns null when the runtime is off for the agent (the rollout flag): the agent's existing
 * workflow handles the event as before.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { routeFor, type Reasoning } from "../../intelligence/router";
import type { Agent } from "../../lib/statuses";
import { joinRestrictions } from "../collab/restrictions";
import type { Restriction, RunCollab } from "../collab/schema";
import { untrusted as wrapUntrusted } from "./safety";
import { ACTIVE_RUN_STATUSES } from "./schema";
import { personStopReason } from "./person";
import { bumpUsage, runtimeEnabled, settingsOf } from "./settings";
import { closedCompany, modelReady, whoWorks } from "./takeover";

const MINUTE = 60_000;
export const DEFAULT_LIMITS = { maxSteps: 12, maxCostMicros: 500_000, timeoutMs: 8 * MINUTE } as const;

/** Steps for work a person asked for, and the asks and follow-ups that come from it, as an agent chat gets. */
export const PERSON_STEPS = 24;
/**
 * Model spend and time for work a person asked for (the Owner's decision of December 11, 2026): long requests with
 * photos and several actions finish instead of stopping at the event budget. The company's $20 a day still applies.
 */
export const PERSON_LIMITS = { maxSteps: PERSON_STEPS, maxCostMicros: 2_000_000, timeoutMs: 20 * MINUTE } as const;

/**
 * A run a person asked for (or one that comes from such a run) can take as many steps as an agent chat, whatever level
 * the router chose, so asked-for work isn't cut off half done. Its cost and time are never below the defaults either.
 */
export function personLimits(route: Doc<"agentRuns">["limits"]): Doc<"agentRuns">["limits"] {
  return {
    maxSteps: Math.max(route.maxSteps, PERSON_LIMITS.maxSteps),
    maxCostMicros: Math.max(route.maxCostMicros, PERSON_LIMITS.maxCostMicros),
    timeoutMs: Math.max(route.timeoutMs, PERSON_LIMITS.timeoutMs),
  };
}

export type Trigger = Doc<"agentRuns">["trigger"];
export type Untrusted = { from?: string; channel?: string; text: string };

export type Enqueued = { runId: Id<"agentRuns">; outcome: "started" | "merged" | "duplicate" };

export async function activeRun(ctx: MutationCtx, companyId: Id<"companies">, agent: Agent, entityKey: string): Promise<Doc<"agentRuns"> | null> {
  const rows = await ctx.db
    .query("agentRuns")
    .withIndex("by_company_agent_entity", (q) => q.eq("companyId", companyId).eq("agent", agent).eq("entityKey", entityKey))
    .order("desc")
    .take(5);
  return rows.find((row) => ACTIVE_RUN_STATUSES.includes(row.status)) ?? null;
}

function inboxEntry(dedupKey: string, goal: string, untrusted?: Untrusted[]): string {
  const body = [goal, ...(untrusted ?? []).map((item) => wrapUntrusted(item.from ?? item.channel ?? "outside", item.text))].join("\n");
  return `[${dedupKey}] ${body}`.slice(0, 24_000);
}

export async function enqueueAgentRun(
  ctx: MutationCtx,
  input: {
    companyId: Id<"companies">;
    agent: Agent;
    trigger: Trigger;
    entityKey: string;
    dedupKey: string;
    goal: string;
    untrusted?: Untrusted[];
    /** The only catalog actions the run may take (a handoff's contract). Reads are always allowed. */
    allowedActions?: string[];
    /** The person whose request the run works on (agent chat). Never set for work an agent starts on its own. */
    requestedBy?: { memberId: Id<"members">; via: "person" | "selestial" };
    /** Pictures for the first message (agent chat). Not carried into another run's inbox. */
    images?: Id<"_storage">[];
    delayMs?: number;
    limits?: Partial<Doc<"agentRuns">["limits"]>;
    /** A person's request for deeper reasoning, and signals from the caller. Deep is honoured only for an active Owner's manual run. */
    reasoning?: Reasoning;
    /** The objective step this run works for. Its own stop is checked at every step (lib/objectives/guard.ts). */
    objective?: Doc<"agentRuns">["objective"];
    /** What the run is to agents' shared work (agents/collab/deliver.ts). Never from a tool's input. */
    collab?: RunCollab;
    /** What the person said not to do. Added to a run already working, never taken from it. */
    restrictions?: readonly Restriction[];
    /** The business record the work is about, when entityKey names something else. */
    subjectKey?: string;
  },
): Promise<Enqueued | null> {
  if (!(await runtimeEnabled(ctx, input.companyId, input.agent, input.requestedBy !== undefined))) return null;
  // Work nobody asked for never starts for a closed company, or while no model can answer: the older workflow has it.
  if (input.requestedBy === undefined && (closedCompany(await ctx.db.get(input.companyId)) || !(await modelReady(ctx)))) return null;
  // Work for a person who no longer has access to this agent's work is not started (person.ts).
  if (input.requestedBy && (await personStopReason(ctx, { companyId: input.companyId, requestedBy: input.requestedBy }, [input.agent]))) return null;
  // Work nobody asked for, on an agent the Owner didn't switch on by hand: the runtime starts it only while it can
  // work (takeover.ts); otherwise the older workflow does it, as before, and no run is opened.
  if (input.requestedBy === undefined && (await settingsOf(ctx, input.companyId, input.agent))?.enabled !== true) {
    const company = await ctx.db.get(input.companyId);
    if (!company || (await whoWorks(ctx, company, input.agent)) !== "runtime") return null;
  }
  const dedupKey = input.dedupKey.slice(0, 300);
  const seen = await ctx.db
    .query("agentRuns")
    .withIndex("by_company_dedup", (q) => q.eq("companyId", input.companyId).eq("dedupKey", dedupKey))
    .first();
  if (seen) return { runId: seen._id, outcome: "duplicate" };

  const active = await activeRun(ctx, input.companyId, input.agent, input.entityKey);
  if (active) {
    const inbox = active.inbox ?? [];
    if (inbox.some((entry) => entry.startsWith(`[${dedupKey}]`))) return { runId: active._id, outcome: "duplicate" };
    await ctx.db.patch(active._id, { inbox: [...inbox, inboxEntry(dedupKey, input.goal, input.untrusted)].slice(-20), untrusted: [...(active.untrusted ?? []), ...(input.untrusted ?? [])].slice(-10), ...(input.restrictions?.length ? { restrictions: joinRestrictions(active.restrictions, input.restrictions) } : {}) });
    return { runId: active._id, outcome: "merged" };
  }

  const now = Date.now();
  // The reasoning level from what started the run. A caller that set its own limits (chat, handoff contracts)
  // keeps them; otherwise the level's limits apply, which are never above the runtime's defaults.
  const route = await routeFor(ctx, { companyId: input.companyId, agent: input.agent, trigger: { kind: input.trigger.kind, name: input.trigger.name }, reasoning: input.reasoning });
  const runId = await ctx.db.insert("agentRuns", {
    companyId: input.companyId,
    agent: input.agent,
    trigger: input.trigger,
    entityKey: input.entityKey.slice(0, 200),
    dedupKey,
    goal: input.goal.slice(0, 4000),
    ...(input.untrusted?.length ? { untrusted: input.untrusted.slice(0, 10) } : {}),
    ...(input.allowedActions ? { allowedActions: input.allowedActions.slice(0, 50) } : {}),
    ...(input.requestedBy ? { requestedBy: input.requestedBy } : {}),
    ...(input.objective ? { objective: input.objective } : {}),
    ...(input.collab ? { collab: input.collab } : {}),
    ...(input.restrictions?.length ? { restrictions: joinRestrictions(input.restrictions) } : {}),
    ...(input.subjectKey ? { subjectKey: input.subjectKey.slice(0, 200) } : {}),
    status: "queued",
    transcript: JSON.stringify([{ role: "user", text: firstMessage(input.goal, input.untrusted), ...(input.images?.length ? { images: input.images.map((storageId) => ({ storageId })) } : {}) }]),
    steps: 0,
    turns: 0,
    inputTokens: 0,
    outputTokens: 0,
    costMicros: 0,
    limits: input.limits ? { ...DEFAULT_LIMITS, ...input.limits } : input.requestedBy ? personLimits(route.limits) : { ...route.limits },
    route: { level: route.level, tier: route.tier, ...(route.model ? { model: route.model } : {}), why: route.why.slice(0, 400), version: route.version },
    createdAt: now,
    dueAt: now + (input.delayMs ?? 0),
  });
  await bumpUsage(ctx, input.companyId, input.agent, now, { runs: 1 });
  await ctx.scheduler.runAfter(input.delayMs ?? 0, internal.agents.runtime.loop.run, { runId });
  return { runId, outcome: "started" };
}

function firstMessage(goal: string, untrusted?: Untrusted[]): string {
  const parts = [goal];
  for (const item of untrusted ?? []) parts.push(wrapUntrusted(item.from ?? item.channel ?? "outside", item.text));
  return parts.join("\n\n");
}

/**
 * A decision on one of the run's approvals: what happened is added to its inbox, and once nothing else is pending
 * the run goes on from where it stopped.
 */
export async function noteDecision(ctx: MutationCtx, runId: Id<"agentRuns">, approvalId: Id<"approvals">, words: string): Promise<void> {
  const run = await ctx.db.get(runId);
  if (!run) return;
  const waitingOn = (run.waitingOn ?? []).filter((id) => id !== approvalId);
  const inbox = [...(run.inbox ?? []), `[approval:${approvalId}] ${words}`].slice(-20);
  if (run.status === "waiting_approval" && waitingOn.length === 0) {
    await ctx.db.patch(run._id, { waitingOn, inbox, status: "queued", dueAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.agents.runtime.loop.run, { runId });
    return;
  }
  await ctx.db.patch(run._id, { waitingOn, inbox });
}
