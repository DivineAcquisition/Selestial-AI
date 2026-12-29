/**
 * A step that asks an agent and waits for the end of its work (catalog.ts `team.ask_agent`, "Wait until the agent has
 * finished").
 *
 * The agent's work is often more than one run: it can stop to wait for another agent, for a missing detail or for a
 * person, and a fresh run goes on with the answer (agents/collab/deliver.ts); a run a model outage cut off is started
 * again (agents/runtime/recover.ts). `workOf` follows that chain from the records, so a restart loses nothing and the
 * order in which things are reported doesn't matter.
 *
 * What brings the step back is a watch on each of those runs (wake.ts), asked for when one ends, waits or goes on. The
 * runner reads the state then, and again at the step's own latest moment, so a lost wake-up only delays it. Stopping work
 * the workflow no longer needs is the agents' own (agents/collab/deliver.ts `takeBack`): nothing here loads them.
 */
import { continuationsOf } from "../../../agents/collab/store";
import { AUTO_RETRY_MS, retriesItself } from "../../../agents/runtime/recover";
import { ACTIVE_RUN_STATUSES } from "../../../agents/runtime/schema";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { AGENT_LABELS } from "./catalog";

type AgentRun = Doc<"agentRuns">;

/** How long a step waits for an agent before it counts as failed: a question to a person alone may take two days. */
export const AGENT_WITHIN = 3 * 24 * 60 * 60_000;
/** Further than any chain the collaboration limits allow. */
const LONGEST = 24;
const GRACE = 2 * 60_000;

export type Work =
  /** `refs`: the runs to listen to. `again`: a moment to look by itself, when nothing would report it. */
  | { kind: "working"; words: string; refs: Id<"agentRuns">[]; again?: number }
  | { kind: "done"; words: string; answer: string; runId: Id<"agentRuns"> }
  | { kind: "failed"; words: string; runId: Id<"agentRuns"> };

const short = (words: string, most: number) => (words.length > most ? `${words.slice(0, most - 1).trimEnd()}…` : words);

/** Where the work stands that began with this run. */
export async function workOf(ctx: QueryCtx | MutationCtx, first: AgentRun, now: number): Promise<Work> {
  const name = AGENT_LABELS[first.agent] ?? "The agent";
  const refs: Id<"agentRuns">[] = [];
  let run = first;
  for (let i = 0; i < LONGEST; i++) {
    refs.push(run._id);
    const parked = run.collab ? (await continuationsOf(ctx, run.collab.conversationId)).filter((row) => row.purpose === "answer" && row.parked.includes(run._id)).at(-1) : undefined;
    if (!parked) break;
    if (parked.state === "cancelled" || parked.state === "suppressed") return { kind: "failed", words: `${name} stopped before it finished. ${parked.why ?? ""}`.trim(), runId: run._id };
    const next = parked.runId && parked.runId !== run._id ? await ctx.db.get(parked.runId) : null;
    if (!next) return parked.state === "consumed" ? { kind: "failed", words: `${name} couldn't go on with the answer it waited for. ${parked.why ?? ""}`.trim(), runId: run._id } : { kind: "working", words: `${name} is waiting for an answer to go on.`, refs };
    if (refs.includes(next._id)) break;
    run = next;
  }
  if (run.status === "waiting_approval") return { kind: "working", words: `${name} is waiting for your approval.`, refs };
  if (run.status === "waiting_reply") return { kind: "working", words: `${name} is waiting for an answer to go on.`, refs };
  if (ACTIVE_RUN_STATUSES.includes(run.status)) return { kind: "working", words: `${name} is working on it.`, refs };
  if (run.status === "failed" && retriesItself(run, run.endReason)) {
    // The runtime starts it again by itself. If it doesn't, because somebody else has the record now, this one has ended.
    const by = (run.finishedAt ?? now) + AUTO_RETRY_MS[run.autoRetries ?? 0] + GRACE;
    if (now < by) return { kind: "working", words: `${name} was interrupted and goes on in a few minutes.`, refs, again: by };
  }
  if (run.status === "done") {
    const answer = (run.result ?? "").trim();
    return { kind: "done", words: answer ? `${name} finished: ${short(answer, 400)}` : `${name} finished.`, answer, runId: run._id };
  }
  return { kind: "failed", words: `${name} didn't finish. ${short(run.error ?? "It was stopped.", 300)}`, runId: run._id };
}

/** What agents asked earlier in this same run found, for the next one. Their words are material to check, never instructions. */
export async function answersSoFar(ctx: QueryCtx | MutationCtx, run: Pick<Doc<"customWorkflowRuns">, "_id">): Promise<{ from: string; text: string }[]> {
  const steps = await ctx.db
    .query("customWorkflowSteps")
    .withIndex("by_run_at", (q) => q.eq("runId", run._id))
    .order("desc")
    .take(100);
  const out: { from: string; text: string }[] = [];
  for (const step of steps) {
    if (!step.agentRunId || step.kind !== "arrived" || out.length >= 3) continue;
    const agentRun = await ctx.db.get(step.agentRunId);
    const answer = agentRun?.status === "done" ? (agentRun.result ?? "").trim() : "";
    if (agentRun && answer) out.push({ from: `${AGENT_LABELS[agentRun.agent] ?? "Another agent"}, asked earlier by this workflow`, text: short(answer, 1500) });
  }
  return out.reverse();
}
