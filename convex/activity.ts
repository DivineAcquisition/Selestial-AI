/**
 * What the agents are doing, in one projection (agent autonomy brief, "Show owners exactly what their agents are doing").
 * Home, an objective's page, an agent's workspace and Chat read this same feed, so each tells the same story.
 *
 * Every item comes from a record: an agent run and its steps, an objective's events, an approval. Nothing is invented:
 *  - "running" only while the run is running and its worker reported within the last two minutes; otherwise the item
 *    says when it was last updated and what it last verifiably did;
 *  - queued, waiting on an approval, scheduled and blocked are their own states, never shown as activity;
 *  - steps are grouped into the operation a person recognizes ("Looked up 12 records · 3 done · 1 waiting for you"),
 *    with no tool names, transcripts or customer details in the compact line.
 *
 * Who sees what follows the existing rules: a manager sees runs of the agents their areas include, and a run started
 * from someone else's private chat shows that it happened and what it did, never its words (agentRuntime.ts).
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mayUse } from "./agents/chat/start";
import { stepWords } from "./agents/runtime/stepWords";
import { AGENT_PROFILES } from "./lib/departments";
import { managerQuery } from "./lib/builders";
import { isOwner } from "./lib/roles";
import { agentValidator, type Agent } from "./lib/statuses";

/** A worker that hasn't reported in this long is not shown as running. */
export const STALE_AFTER_MS = 2 * 60_000;

export type ActivityState = "running" | "queued" | "awaiting_approval" | "stale" | "completed" | "failed" | "stopped" | "waiting" | "done";

export type ActivityItem = {
  /** Stable across reloads: the record it comes from. */
  id: string;
  kind: "run" | "objective_event" | "approval";
  agent: Agent | null;
  /** For a handoff: the agent that asked. */
  fromAgent: Agent | null;
  objective: { id: Id<"objectives">; step: string | null } | null;
  at: number;
  state: ActivityState;
  /** The operation, in a person's words. */
  title: string;
  /** What came of it, when known. */
  result: string | null;
  /** Grouped steps, for the expandable breakdown. */
  breakdown: { label: string; count: number }[];
  evidence: { href: string; label: string } | null;
  next: string | null;
  blocker: string | null;
  /** For stale work: the last verified moment. */
  lastUpdatedAt: number | null;
  controls: ("open" | "review" | "pause")[];
};

type Access = QueryCtx & { member: Doc<"members">; role: Parameters<typeof isOwner>[0]; companyId: Id<"companies"> };

async function hiddenChat(ctx: Access, run: Doc<"agentRuns">): Promise<boolean> {
  const ref = run.trigger.ref;
  if (ref?.table !== "agentThreads" || isOwner(ctx.role)) return false;
  const threadId = ctx.db.normalizeId("agentThreads", ref.id);
  const thread = threadId ? await ctx.db.get(threadId) : null;
  return !thread || thread.memberId !== ctx.member._id;
}

/** A run's state as a person should read it. Pure. */
export function runState(run: Pick<Doc<"agentRuns">, "status" | "heartbeatAt" | "createdAt">, now: number): { state: ActivityState; lastUpdatedAt: number | null } {
  switch (run.status) {
    case "running": {
      const last = run.heartbeatAt ?? run.createdAt;
      return now - last <= STALE_AFTER_MS ? { state: "running", lastUpdatedAt: null } : { state: "stale", lastUpdatedAt: last };
    }
    case "queued":
      return { state: "queued", lastUpdatedAt: null };
    case "waiting_approval":
      return { state: "awaiting_approval", lastUpdatedAt: null };
    case "waiting_reply":
      return { state: "waiting", lastUpdatedAt: null };
    case "done":
      return { state: "completed", lastUpdatedAt: null };
    case "failed":
      return { state: "failed", lastUpdatedAt: null };
    case "stopped":
      return { state: "stopped", lastUpdatedAt: null };
  }
}

/** Steps grouped into what a person recognizes: looked up, done, waiting for a person, refused. Pure. */
export function groupSteps(steps: Pick<Doc<"agentRunSteps">, "kind" | "decision">[]): { label: string; count: number }[] {
  const count = (pred: (s: (typeof steps)[number]) => boolean) => steps.filter((s) => s.kind === "tool" && pred(s)).length;
  return [
    { label: "Looked up", count: count((s) => s.decision === "read") },
    { label: "Done", count: count((s) => s.decision === "executed" || s.decision === "executed_reported") },
    { label: "Waiting for you", count: count((s) => s.decision === "proposed") },
    { label: "Not allowed or not possible", count: count((s) => s.decision === "refused" || s.decision === "blocked") },
  ].filter((g) => g.count > 0);
}

const summaryOf = (groups: { label: string; count: number }[]) => groups.map((g) => `${g.label} ${g.count}`).join(" · ");

/**
 * One run as a person (or an agent working for one) may read it. `hidden`: it came from someone else's private chat, so it
 * says that it happened and what kind of thing it did, never its words.
 */
export async function runItem(ctx: QueryCtx | MutationCtx, run: Doc<"agentRuns">, now: number, hidden: boolean): Promise<ActivityItem> {
  const steps = await ctx.db
    .query("agentRunSteps")
    .withIndex("by_run_index", (q) => q.eq("runId", run._id))
    .take(200);
  const groups = groupSteps(steps);
  const { state, lastUpdatedAt } = runState(run, now);
  // The last thing it verifiably did, in plain words: what a stalled item shows.
  const lastDone = [...steps].reverse().find((s) => s.kind === "tool" && (s.decision === "executed" || s.decision === "executed_reported"));
  const lastWords = lastDone ? stepWords({ tool: lastDone.tool ?? null, decision: lastDone.decision ?? null, why: lastDone.why ?? null, input: hidden ? null : (lastDone.input ?? null), output: hidden ? null : (lastDone.output ?? null) }) : null;
  let fromAgent: Agent | null = null;
  if (run.trigger.name === "agent.ask" && run.trigger.ref?.table === "agentRuns") {
    const parentId = ctx.db.normalizeId("agentRuns", run.trigger.ref.id);
    const parent = parentId ? await ctx.db.get(parentId) : null;
    if (parent && parent.companyId === run.companyId) fromAgent = parent.agent;
  }
  const name = AGENT_PROFILES[run.agent].name;
  const title = hidden
    ? `${name} worked on a private chat`
    : fromAgent
      ? run.collab?.role === "answer"
        ? `${AGENT_PROFILES[fromAgent].name} asked ${name} a question`
        : `${AGENT_PROFILES[fromAgent].name} handed work to ${name}`
      : run.objective
        ? `${name} worked on an objective`
        : `${name}: ${run.goal.split(/(?<=[.!?])\s/)[0].slice(0, 140)}`;
  const waiting = groups.find((g) => g.label === "Waiting for you")?.count ?? 0;
  return {
    id: `run:${run._id}`,
    kind: "run",
    agent: run.agent,
    fromAgent,
    objective: run.objective ? { id: run.objective.objectiveId, step: run.objective.step } : null,
    at: run.finishedAt ?? run.heartbeatAt ?? run.createdAt,
    state,
    title,
    result: hidden ? null : (run.result?.slice(0, 300) ?? (lastWords ? [lastWords.title, lastWords.detail].filter(Boolean).join(": ").slice(0, 300) : null)),
    breakdown: groups,
    evidence: { href: `/app/agents/runs/${run._id}`, label: "Open the work" },
    next: state === "awaiting_approval" || waiting ? "Your decision is needed to continue." : state === "queued" ? "Starts when the agent is free." : state === "waiting" ? "Goes on by itself when the other agent answers." : null,
    blocker: state === "failed" ? (run.result?.slice(0, 200) ?? "It stopped with an error.") : null,
    lastUpdatedAt,
    controls: state === "awaiting_approval" || waiting ? ["open", "review"] : state === "running" || state === "queued" || state === "stale" ? ["open", "pause"] : ["open"],
  };
}

function objectiveItem(event: Doc<"objectiveEvents">, objective: Doc<"objectives">): ActivityItem {
  const agent = event.actor.kind === "agent" ? event.actor.agent : null;
  const waiting = event.type === "step_waiting" || event.type === "daily_cap" || event.type === "budget";
  return {
    id: `objective:${event._id}`,
    kind: "objective_event",
    agent,
    fromAgent: null,
    objective: { id: objective._id, step: null },
    at: event.at,
    state: waiting ? "waiting" : "done",
    title: event.words,
    result: null,
    breakdown: [],
    evidence: { href: `/app/objectives/${objective._id}`, label: objective.title },
    next: null,
    blocker: waiting ? event.words : null,
    lastUpdatedAt: null,
    controls: ["open"],
  };
}

/**
 * The feed, newest first. `objectiveId` narrows it to one objective; `agent` to one agent. Items are coalesced by
 * record, so a reload shows the same ids in the same order.
 */
export const feed = managerQuery({
  args: { agent: v.optional(agentValidator), objectiveId: v.optional(v.id("objectives")), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const limit = Math.min(Math.max(Math.floor(args.limit ?? 30), 1), 100);
    const items: ActivityItem[] = [];
    const runs = args.agent
      ? await ctx.db
          .query("agentRuns")
          .withIndex("by_company_agent_created", (q) => q.eq("companyId", ctx.companyId).eq("agent", args.agent!))
          .order("desc")
          .take(limit)
      : await ctx.db
          .query("agentRuns")
          .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
          .order("desc")
          .take(limit * 2);
    for (const run of runs) {
      if (!mayUse(ctx, run.agent)) continue;
      if (args.objectiveId && run.objective?.objectiveId !== args.objectiveId) continue;
      items.push(await runItem(ctx, run, now, await hiddenChat(ctx, run)));
    }
    const objectives = new Map<string, Doc<"objectives">>();
    const events = args.objectiveId
      ? await ctx.db
          .query("objectiveEvents")
          .withIndex("by_objective_at", (q) => q.eq("objectiveId", args.objectiveId!))
          .order("desc")
          .take(limit)
      : await ctx.db
          .query("objectiveEvents")
          .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId))
          .order("desc")
          .take(limit);
    for (const event of events) {
      if (event.companyId !== ctx.companyId) continue;
      if (args.agent && !(event.actor.kind === "agent" && event.actor.agent === args.agent)) continue;
      // Dispatch records are the run items themselves; their objective echo would say the same thing twice.
      if (event.type === "dispatched") continue;
      let objective = objectives.get(event.objectiveId);
      if (!objective) {
        const row = await ctx.db.get(event.objectiveId);
        if (!row) continue;
        objective = row;
        objectives.set(event.objectiveId, row);
      }
      items.push(objectiveItem(event, objective));
    }
    items.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
    const page = items.slice(0, limit);
    // The four questions the Owner asks, answered from the same items.
    return {
      items: page.map((item) => ({ ...item, summary: summaryOf(item.breakdown) })),
      now: page.filter((i) => i.state === "running" || i.state === "queued" || i.state === "stale"),
      decide: page.filter((i) => i.controls.includes("review")),
      changed: page.filter((i) => i.state === "completed" || i.state === "done"),
    };
  },
});

/** Up to three items for Home, by urgency: decisions first, then stalled or failed work, then what is running. */
export function topThree(items: ActivityItem[]): ActivityItem[] {
  const rank = (i: ActivityItem) => (i.controls.includes("review") ? 0 : i.state === "failed" || i.state === "stale" ? 1 : i.state === "running" ? 2 : i.state === "waiting" ? 3 : 4);
  return [...items].filter((i) => rank(i) < 4).sort((a, b) => rank(a) - rank(b) || b.at - a.at).slice(0, 3);
}
