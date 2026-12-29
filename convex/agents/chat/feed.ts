/**
 * Where a run's outcome is said in agent chat. A chat run (entityKey "thread:<id>") answers in its own thread:
 * the thread moves to the top of the list. A run an event or a daily sweep started posts in the agent's feed
 * thread, but only when it did or proposed something: an agent that looked and found nothing stays quiet.
 * One post per run, updated as the run moves on (waiting for approval, then done).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { AGENT_PROFILES } from "../../lib/departments";
import type { Agent } from "../../lib/statuses";

export const THREAD_PREFIX = "thread:";

export function threadOfRun(run: Pick<Doc<"agentRuns">, "entityKey">): Id<"agentThreads"> | null {
  return run.entityKey.startsWith(THREAD_PREFIX) ? (run.entityKey.slice(THREAD_PREFIX.length) as Id<"agentThreads">) : null;
}

export async function feedThread(ctx: MutationCtx, companyId: Id<"companies">, agent: Agent): Promise<Id<"agentThreads">> {
  const existing = await ctx.db
    .query("agentThreads")
    .withIndex("by_company_kind_agent", (q) => q.eq("companyId", companyId).eq("kind", "feed").eq("agent", agent))
    .first();
  if (existing) return existing._id;
  const now = Date.now();
  return ctx.db.insert("agentThreads", { companyId, agent, kind: "feed", title: `${AGENT_PROFILES[agent].name} updates`, lastAt: now, createdAt: now });
}

const ACTED = new Set(["executed", "executed_reported", "proposed"]);

/** What the run did that a person should hear about, in a line each. */
async function actions(ctx: MutationCtx, run: Doc<"agentRuns">): Promise<{ proposed: number; acted: number }> {
  const steps = await ctx.db
    .query("agentRunSteps")
    .withIndex("by_run_index", (q) => q.eq("runId", run._id))
    .take(200);
  let proposed = 0;
  let acted = 0;
  for (const step of steps) {
    if (!step.decision || !ACTED.has(step.decision)) continue;
    if (step.decision === "proposed") proposed++;
    else acted++;
  }
  return { proposed, acted };
}

/**
 * Called when a run waits for approval or ends. `words` is the run's last answer or the reason it stopped.
 */
export async function postRunState(ctx: MutationCtx, runId: Id<"agentRuns">, state: "waiting" | "waiting_reply" | "done" | "failed" | "stopped", words: string): Promise<void> {
  const run = await ctx.db.get(runId);
  if (!run) return;
  const now = Date.now();
  const own = threadOfRun(run);
  if (own) {
    const thread = await ctx.db.get(own);
    if (thread && thread.companyId === run.companyId) await ctx.db.patch(thread._id, { lastAt: now, preview: preview(state, words) });
    return;
  }
  // Waiting for another agent is not news yet: the feed hears how it ended.
  if (state === "waiting_reply") return;
  if (run.trigger.kind !== "event" && run.trigger.kind !== "schedule" && run.trigger.kind !== "resume") return;
  const done = await actions(ctx, run);
  if (done.proposed + done.acted === 0) return;
  const threadId = await feedThread(ctx, run.companyId, run.agent);
  const text = feedText(state, words, done);
  const earlier = await ctx.db
    .query("agentThreadMessages")
    .withIndex("by_thread_run", (q) => q.eq("threadId", threadId).eq("runId", run._id))
    .first();
  if (earlier) await ctx.db.patch(earlier._id, { text, createdAt: now });
  else await ctx.db.insert("agentThreadMessages", { companyId: run.companyId, threadId, role: "agent", text, runId: run._id, createdAt: now });
  await ctx.db.patch(threadId, { lastAt: now, preview: text.slice(0, 160) });
}

function preview(state: "waiting" | "waiting_reply" | "done" | "failed" | "stopped", words: string): string {
  if (state === "waiting") return "Waiting for your approval.";
  return words.replace(/\s+/g, " ").slice(0, 160);
}

function feedText(state: "waiting" | "done" | "failed" | "stopped", words: string, done: { proposed: number; acted: number }): string {
  const parts: string[] = [];
  if (done.acted) parts.push(`Did ${done.acted} thing${done.acted === 1 ? "" : "s"}`);
  if (done.proposed) parts.push(`asked for ${done.proposed} approval${done.proposed === 1 ? "" : "s"}`);
  const lead = parts.join(" and ");
  if (state === "waiting") return `${lead}. Waiting for your decision before going on.`;
  if (state === "done") return words.trim() ? words.slice(0, 3000) : `${lead}.`;
  return `${lead}, then stopped: ${words.slice(0, 600)}`;
}
