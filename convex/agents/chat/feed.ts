/**
 * Where a run's outcome is said in agent chat. A chat run (entityKey "thread:<id>") answers in its own thread:
 * the thread moves to the top of the list. Work that came of someone's chat (another agent asked for part of it, a
 * follow-up later) is answered in that same chat, to that person alone. A run an event or a daily sweep started, and
 * what it asked another agent, posts in the agent's feed thread, but only when it did or proposed something: an agent
 * that looked and found nothing stays quiet. One post per run, updated as the run moves on (waiting for approval, then
 * done).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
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

/** Hand-offs and follow-ups between a run and the chat it came from; longer than any chain the tools make. */
const MAX_CHAIN = 40;
/** How one run comes of another: asked of an agent, put off until later, going on with an answer, or told of what it watches for. */
const COMES_OF = new Set(["agent.ask", "agent.follow_up", "agent.reply", "agent.clarify", "agent.watch"]);

/**
 * The person's own chat this run comes from: directly, or through what it asked of another agent or put off until later.
 * Null for work nobody asked for in a chat, and for a repeating task, which every manager sees in Settings.
 */
export async function chatBehind(ctx: QueryCtx | MutationCtx, run: Doc<"agentRuns">): Promise<Doc<"agentThreads"> | "gone" | null> {
  let at: Doc<"agentRuns"> | null = run;
  for (let hops = 0; at && hops < MAX_CHAIN; hops += 1) {
    const { ref, name }: Doc<"agentRuns">["trigger"] = at.trigger;
    if (ref?.table === "agentThreads") {
      const threadId = ctx.db.normalizeId("agentThreads", ref.id);
      const thread = threadId ? await ctx.db.get(threadId) : null;
      if (!thread || thread.companyId !== run.companyId) return "gone";
      return thread.kind === "chat" ? thread : null;
    }
    if (ref?.table !== "agentRuns" || !COMES_OF.has(name)) return null;
    const parentId: Id<"agentRuns"> | null = ctx.db.normalizeId("agentRuns", ref.id);
    at = parentId ? await ctx.db.get(parentId) : null;
  }
  return null;
}

/** Whether this run's words belong to somebody else's private chat. The Owner sees every run's words. */
export async function privateTo(ctx: QueryCtx & { member: Doc<"members"> }, run: Doc<"agentRuns">): Promise<boolean> {
  const thread = await chatBehind(ctx, run);
  return thread === "gone" || (thread !== null && thread.memberId !== ctx.member._id);
}

/** What came of work passed on from a chat, said in that chat. */
async function answerInChat(ctx: MutationCtx, thread: Doc<"agentThreads">, run: Doc<"agentRuns">, state: "waiting" | "done" | "failed" | "stopped", words: string, now: number): Promise<void> {
  const own = run.agent === thread.agent;
  const name = AGENT_PROFILES[run.agent].name;
  const said = words.trim().slice(0, 3000);
  const text =
    state === "waiting"
      ? `${own ? "Following up, I need" : `${name} needs`} your approval before going on. It's in Approvals.`
      : state === "done"
        ? own ? said || "Followed up. Nothing more to do." : `${name}: ${said || "Done."}`
        : `${own ? "I couldn't finish the follow-up" : `${name} couldn't finish`}: ${said}`;
  await ctx.db.insert("agentThreadMessages", { companyId: run.companyId, threadId: thread._id, role: "agent", text, createdAt: now });
  await ctx.db.patch(thread._id, { lastAt: now, preview: text.replace(/\s+/g, " ").slice(0, 160) });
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
  const chat = await chatBehind(ctx, run);
  if (chat === "gone") return;
  // Shared work comes back through the agent who asked, and its card in the chat shows every step (agents/collab): posted here
  // as well, the person would be told twice.
  if (chat) return run.collab ? undefined : answerInChat(ctx, chat, run, state, words, now);
  if (run.trigger.kind !== "event" && run.trigger.kind !== "schedule" && run.trigger.kind !== "resume" && run.trigger.name !== "agent.ask") return;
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
