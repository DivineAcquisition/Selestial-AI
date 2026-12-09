/**
 * Agent chat (docs/agents/chat.md): a manager talks to one agent directly. Every message starts a run of that
 * agent on the runtime (convex/agents/runtime) with the conversation so far as its goal, so what the agent may do
 * from chat is exactly what it may do on its own: the same tools in its lane, the same gate, the same levels and
 * approvals. A message sent while the agent is still working joins that run and is read at its next step.
 *
 * Each agent also has a feed thread, where it posts what it did or wants approved on its own (agents/chat/feed.ts).
 * Chat threads are private to the person; a feed is read by every manager who may use that agent.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { feedThread, THREAD_PREFIX } from "./agents/chat/feed";
import { finish } from "./agents/runtime/loop";
import { activeRun, enqueueAgentRun } from "./agents/runtime/runs";
import { ACTIVE_RUN_STATUSES } from "./agents/runtime/schema";
import { runtimeEnabled, runtimeOffered, stopReason } from "./agents/runtime/settings";
import type { Display } from "./agents/runtime/tool";
import { memberMayUse, type Area } from "./lib/areas";
import { agentVerdict } from "./lib/billing/access";
import { managerMutation, managerQuery, type MemberAccess } from "./lib/builders";
import { AGENT_PROFILES } from "./lib/departments";
import { notFound, userError } from "./lib/errors";
import { requireAdmitted } from "./lib/files/intake";
import { allow } from "./lib/rateLimit";
import { AGENTS, agentValidator, type Agent } from "./lib/statuses";
import { freshUpload } from "./lib/uploads";

const MESSAGE_CHARS = 8000;
const MAX_IMAGES = 4;
const HISTORY = 14;
const WINDOW_MS = 5 * 60_000;

/** The area an agent's work is in (lib/areas.ts). An agent not listed is Operations, open to every manager. */
const AGENT_AREAS: Partial<Record<Agent, Area>> = { recruiter: "recruiting" };

type Access = Pick<MemberAccess, "member" | "role" | "company" | "companyId">;

function mayUse(ctx: Access, agent: Agent): boolean {
  return memberMayUse(ctx.member, ctx.role, AGENT_AREAS[agent]);
}

/** Whether this person may talk to this agent now, and if not, why, in words. */
async function availability(ctx: QueryCtx & Access, agent: Agent): Promise<{ ok: true } | { ok: false; why: string; fix?: "settings" | "plan" }> {
  if (!mayUse(ctx, agent)) return { ok: false, why: "Your access doesn't include this agent's work. Ask the Owner if you need it." };
  if (!runtimeOffered(agent)) return { ok: false, why: `${AGENT_PROFILES[agent].name} isn't available to chat with yet.` };
  const verdict = agentVerdict(ctx.company, agent);
  if (!verdict.ok && agent !== "prospector") return { ok: false, why: verdict.message, fix: "plan" };
  if (!(await runtimeEnabled(ctx, ctx.companyId, agent))) return { ok: false, why: `${AGENT_PROFILES[agent].name} isn't switched on to work as an agent. The Owner turns it on in Settings → Agents.`, fix: "settings" };
  const stop = await stopReason(ctx, ctx.company, agent);
  if (stop) return { ok: false, why: stop };
  return { ok: true };
}

/** A thread this person may read: their own chat, or the feed of an agent they may use. */
async function readable(ctx: QueryCtx & Access, threadId: Id<"agentThreads">): Promise<Doc<"agentThreads"> | null> {
  const thread = await ctx.db.get(threadId);
  if (!thread || thread.companyId !== ctx.companyId) return null;
  if (thread.kind === "chat" && thread.memberId !== ctx.member._id) return null;
  if (!mayUse(ctx, thread.agent)) return null;
  return thread;
}

async function readAt(ctx: QueryCtx & Access, threadId: Id<"agentThreads">): Promise<number> {
  const row = await ctx.db
    .query("agentThreadReads")
    .withIndex("by_member_thread", (q) => q.eq("memberId", ctx.member._id).eq("threadId", threadId))
    .first();
  return row?.readAt ?? 0;
}

// ── Lists ────────────────────────────────────────────────────────────────────────────────────────

/** Every agent, with whether this person can talk to it now, its feed and whether anything is unread. */
export const agents = managerQuery({
  args: {},
  handler: async (ctx) => {
    const out = [];
    for (const agent of AGENTS) {
      if (!mayUse(ctx, agent)) continue;
      const state = await availability(ctx, agent);
      const feed = await ctx.db
        .query("agentThreads")
        .withIndex("by_company_kind_agent", (q) => q.eq("companyId", ctx.companyId).eq("kind", "feed").eq("agent", agent))
        .first();
      const working = await ctx.db
        .query("agentRuns")
        .withIndex("by_company_agent_created", (q) => q.eq("companyId", ctx.companyId).eq("agent", agent))
        .order("desc")
        .take(10);
      out.push({
        agent,
        name: AGENT_PROFILES[agent].name,
        responsibility: AGENT_PROFILES[agent].responsibility,
        available: state.ok,
        why: state.ok ? null : state.why,
        fix: state.ok ? null : (state.fix ?? null),
        feedId: feed?._id ?? null,
        feedPreview: feed?.preview ?? null,
        unread: feed ? feed.lastAt > (await readAt(ctx, feed._id)) && feed.preview !== undefined : false,
        /** What the agent is doing now: the orb's state. */
        activity: working.some((run) => run.status === "running" || run.status === "queued") ? ("working" as const) : working.some((run) => run.status === "waiting_approval") ? ("waiting" as const) : ("idle" as const),
      });
    }
    return out;
  },
});

/** This person's recent chats, newest first. */
export const threads = managerQuery({
  args: { agent: v.optional(agentValidator) },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("agentThreads")
      .withIndex("by_company_member_last", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id))
      .order("desc")
      .take(args.agent ? 200 : 60);
    const out = [];
    for (const thread of rows) {
      if (args.agent && thread.agent !== args.agent) continue;
      if (!mayUse(ctx, thread.agent)) continue;
      out.push({ id: thread._id, agent: thread.agent, title: thread.title, preview: thread.preview ?? null, lastAt: thread.lastAt, unread: thread.lastAt > (await readAt(ctx, thread._id)) });
      if (out.length >= 40) break;
    }
    return out;
  },
});

/** How many threads have something this person hasn't read: the launcher's dot. */
export const unread = managerQuery({
  args: {},
  handler: async (ctx) => {
    let count = 0;
    const feeds = [];
    for (const agent of AGENTS) {
      if (!mayUse(ctx, agent)) continue;
      const feed = await ctx.db
        .query("agentThreads")
        .withIndex("by_company_kind_agent", (q) => q.eq("companyId", ctx.companyId).eq("kind", "feed").eq("agent", agent))
        .first();
      if (feed) feeds.push(feed);
    }
    const chats = await ctx.db
      .query("agentThreads")
      .withIndex("by_company_member_last", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id))
      .order("desc")
      .take(20);
    for (const thread of [...feeds, ...chats]) if (thread.preview !== undefined && thread.lastAt > (await readAt(ctx, thread._id))) count++;
    return count;
  },
});

// ── One thread ───────────────────────────────────────────────────────────────────────────────────

type Step = {
  id: Id<"agentRunSteps">;
  kind: "model" | "tool" | "note";
  text: string | null;
  tool: string | null;
  decision: string | null;
  why: string | null;
  input: string | null;
  output: string | null;
  display: (Display | { kind: "images"; title?: string; urls: string[] })[];
  approval: { id: Id<"approvals">; status: string; summary: string } | null;
  at: number;
};

async function displayOf(ctx: QueryCtx, json: string | undefined): Promise<Step["display"]> {
  if (!json) return [];
  let parsed: Display[];
  try {
    parsed = JSON.parse(json) as Display[];
  } catch {
    return [];
  }
  const out: Step["display"] = [];
  for (const item of parsed) {
    if (item.kind !== "images") {
      out.push(item);
      continue;
    }
    const urls: string[] = [];
    for (const id of item.storageIds.slice(0, 12)) {
      const url = await ctx.storage.getUrl(id);
      if (url) urls.push(url);
    }
    if (urls.length) out.push({ kind: "images", title: item.title, urls });
  }
  return out;
}

async function runView(ctx: QueryCtx, companyId: Id<"companies">, runId: Id<"agentRuns">) {
  const run = await ctx.db.get(runId);
  if (!run || run.companyId !== companyId) return null;
  const rows = await ctx.db
    .query("agentRunSteps")
    .withIndex("by_run_index", (q) => q.eq("runId", run._id))
    .take(120);
  const steps: Step[] = [];
  for (const step of rows) {
    let approval: Step["approval"] = null;
    if (step.approvalId) {
      const row = await ctx.db.get(step.approvalId);
      if (row) approval = { id: row._id, status: row.status, summary: row.summary };
    }
    steps.push({
      id: step._id,
      kind: step.kind,
      text: step.text ?? null,
      tool: step.tool ?? null,
      decision: step.decision ?? null,
      why: step.why ?? null,
      input: step.input ?? null,
      output: step.output ?? null,
      display: await displayOf(ctx, step.display),
      approval,
      at: step.at,
    });
  }
  return {
    id: run._id,
    status: run.status,
    trigger: run.trigger.kind,
    result: run.result ?? null,
    error: run.error ?? null,
    startedAt: run.startedAt ?? run.createdAt,
    finishedAt: run.finishedAt ?? null,
    steps,
  };
}

export const thread = managerQuery({
  args: { threadId: v.id("agentThreads") },
  handler: async (ctx, args) => {
    const thread = await readable(ctx, args.threadId);
    if (!thread) return null;
    const rows = await ctx.db
      .query("agentThreadMessages")
      .withIndex("by_thread_created", (q) => q.eq("threadId", thread._id))
      .order("desc")
      .take(60);
    rows.reverse();
    const runs = new Map<string, Awaited<ReturnType<typeof runView>>>();
    const messages = [];
    for (const message of rows) {
      const images: string[] = [];
      for (const id of message.images ?? []) {
        const url = await ctx.storage.getUrl(id);
        if (url) images.push(url);
      }
      // A run is shown once, under the first message it answers.
      let run = null;
      if (message.runId && !runs.has(message.runId)) {
        run = await runView(ctx, ctx.companyId, message.runId);
        runs.set(message.runId, run);
      }
      messages.push({ id: message._id, role: message.role, text: message.text, images, context: message.context ?? null, createdAt: message.createdAt, run });
    }
    const state = await availability(ctx, thread.agent);
    return {
      id: thread._id,
      agent: thread.agent,
      name: AGENT_PROFILES[thread.agent].name,
      kind: thread.kind,
      title: thread.title,
      available: state.ok,
      why: state.ok ? null : state.why,
      messages,
    };
  },
});

// ── Talking ──────────────────────────────────────────────────────────────────────────────────────

function titleFrom(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 57)}…` : line || "New chat";
}

/** The conversation so far, as the run's goal: the model sees one message, with the history in it. */
async function goalFor(ctx: QueryCtx & Access, thread: Doc<"agentThreads">, text: string, context: { path: string; label?: string } | undefined): Promise<string> {
  const earlier = await ctx.db
    .query("agentThreadMessages")
    .withIndex("by_thread_created", (q) => q.eq("threadId", thread._id))
    .order("desc")
    .take(HISTORY);
  earlier.reverse();
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const message of earlier) {
    lines.push(`${message.role === "user" ? "Them" : "You"}: ${message.text.slice(0, 1500)}`);
    if (message.runId && !seen.has(message.runId)) {
      seen.add(message.runId);
      const run = await ctx.db.get(message.runId);
      if (run?.result) lines.push(`You: ${run.result.slice(0, 1500)}`);
      else if (run?.status === "waiting_approval") lines.push("You: (proposed an action and are waiting for a decision)");
      else if (run?.error) lines.push(`You: (stopped: ${run.error.slice(0, 200)})`);
    }
  }
  const who = `${ctx.member.name ?? "A manager"} (${ctx.role})`;
  const parts = [
    `You are talking with ${who} of this company in Selestial's agent chat. Answer them directly and briefly, in plain words. Use your tools to look things up and to act in your lane; anything outside it, say which agent or page handles it. When a tool shows records, refer to them by name rather than repeating every detail.`,
  ];
  if (lines.length) parts.push(`The conversation so far:\n${lines.join("\n").slice(-12_000)}`);
  if (context) parts.push(`They are looking at ${context.label ? `"${context.label.slice(0, 120)}" ` : ""}(${context.path.slice(0, 200)}). "This" likely means what is on that page.`);
  parts.push(`Their new message:\n${text}`);
  return parts.join("\n\n");
}

export const send = managerMutation({
  args: {
    threadId: v.optional(v.id("agentThreads")),
    agent: agentValidator,
    text: v.string(),
    images: v.optional(v.array(v.id("_storage"))),
    context: v.optional(v.object({ path: v.string(), label: v.optional(v.string()) })),
  },
  handler: async (ctx, args) => {
    const text = args.text.trim().slice(0, MESSAGE_CHARS);
    const images = args.images ?? [];
    if (!text && !images.length) throw userError("Write a message first.");
    if (images.length > MAX_IMAGES) throw userError(`Attach up to ${MAX_IMAGES} pictures at a time.`);
    if (!(await allow(ctx, `agentChat.send:${ctx.member._id}`, 30, WINDOW_MS))) throw userError("That's a lot of messages in a few minutes. Wait a moment.", "limit");
    const state = await availability(ctx, args.agent);
    if (!state.ok) throw userError(state.why);
    for (const id of images) {
      const file = await ctx.db
        .query("agentChatFiles")
        .withIndex("by_storage", (q) => q.eq("storageId", id))
        .first();
      if (!file || file.memberId !== ctx.member._id || file.companyId !== ctx.companyId) notFound();
    }

    let thread: Doc<"agentThreads">;
    const now = Date.now();
    if (args.threadId) {
      const found = await readable(ctx, args.threadId);
      if (!found || found.kind !== "chat" || found.agent !== args.agent) notFound();
      thread = found;
    } else {
      const id = await ctx.db.insert("agentThreads", { companyId: ctx.companyId, agent: args.agent, kind: "chat", memberId: ctx.member._id, title: titleFrom(text || "Pictures"), lastAt: now, createdAt: now });
      thread = (await ctx.db.get(id))!;
    }

    const entityKey = `${THREAD_PREFIX}${thread._id}`;
    const busy = await activeRun(ctx, ctx.companyId, args.agent, entityKey);
    if (busy && images.length) throw userError(`Send pictures once ${AGENT_PROFILES[args.agent].name} has answered, or stop it first.`);

    const goal = await goalFor(ctx, thread, text || "(see the pictures)", args.context);
    const messageId = await ctx.db.insert("agentThreadMessages", {
      companyId: ctx.companyId,
      threadId: thread._id,
      role: "user",
      memberId: ctx.member._id,
      text,
      ...(images.length ? { images } : {}),
      ...(args.context ? { context: { path: args.context.path.slice(0, 200), ...(args.context.label ? { label: args.context.label.slice(0, 120) } : {}) } } : {}),
      createdAt: now,
    });
    const started = await enqueueAgentRun(ctx, {
      companyId: ctx.companyId,
      agent: args.agent,
      trigger: { kind: "manual", name: "chat", ref: { table: "agentThreads", id: thread._id } },
      entityKey,
      dedupKey: `chat:${messageId}`,
      // Joining a run already working: only the new words, as it already has the conversation.
      goal: busy ? `${ctx.member.name ?? "They"} added: ${text}` : goal,
      ...(images.length ? { images } : {}),
      limits: { maxSteps: 16 },
    });
    if (!started) throw userError(`${AGENT_PROFILES[args.agent].name} isn't switched on to work as an agent.`);
    await ctx.db.patch(messageId, { runId: started.runId });
    await ctx.db.patch(thread._id, { lastAt: now, preview: (text || "Pictures").slice(0, 160) });
    await markRead(ctx, thread._id, now);
    return { threadId: thread._id, runId: started.runId };
  },
});

/** Stops the agent's work on this thread. What it already did stays done. */
export const stop = managerMutation({
  args: { threadId: v.id("agentThreads") },
  handler: async (ctx, args) => {
    const thread = await readable(ctx, args.threadId);
    if (!thread || thread.kind !== "chat") notFound();
    const run = await activeRun(ctx, ctx.companyId, thread.agent, `${THREAD_PREFIX}${thread._id}`);
    if (!run || !ACTIVE_RUN_STATUSES.includes(run.status)) return null;
    await finish(ctx, run, "stopped", `Stopped by ${ctx.member.name ?? "a manager"}.`);
    return null;
  },
});

async function markRead(ctx: MutationCtx & Access, threadId: Id<"agentThreads">, at: number): Promise<void> {
  const row = await ctx.db
    .query("agentThreadReads")
    .withIndex("by_member_thread", (q) => q.eq("memberId", ctx.member._id).eq("threadId", threadId))
    .first();
  if (row) await ctx.db.patch(row._id, { readAt: at });
  else await ctx.db.insert("agentThreadReads", { companyId: ctx.companyId, memberId: ctx.member._id, threadId, readAt: at });
}

export const read = managerMutation({
  args: { threadId: v.id("agentThreads") },
  handler: async (ctx, args) => {
    const thread = await readable(ctx, args.threadId);
    if (!thread) return null;
    await markRead(ctx, thread._id, Date.now());
    return null;
  },
});

/** Opens (creating if needed) the agent's feed, so the person can read what it did on its own. */
export const openFeed = managerMutation({
  args: { agent: agentValidator },
  handler: async (ctx, args) => {
    if (!mayUse(ctx, args.agent)) notFound();
    return feedThread(ctx, ctx.companyId, args.agent);
  },
});

export const remove = managerMutation({
  args: { threadId: v.id("agentThreads") },
  handler: async (ctx, args) => {
    const thread = await readable(ctx, args.threadId);
    if (!thread || thread.kind !== "chat") notFound();
    const run = await activeRun(ctx, ctx.companyId, thread.agent, `${THREAD_PREFIX}${thread._id}`);
    if (run) await finish(ctx, run, "stopped", "The chat was deleted.");
    // The runs stay in the run log; only the conversation goes.
    const messages = await ctx.db
      .query("agentThreadMessages")
      .withIndex("by_thread_created", (q) => q.eq("threadId", thread._id))
      .take(1000);
    for (const message of messages) await ctx.db.delete(message._id);
    const reads = await ctx.db
      .query("agentThreadReads")
      .withIndex("by_member_thread", (q) => q.eq("memberId", ctx.member._id).eq("threadId", thread._id))
      .take(10);
    for (const row of reads) await ctx.db.delete(row._id);
    await ctx.db.delete(thread._id);
    return null;
  },
});

// ── Pictures ─────────────────────────────────────────────────────────────────────────────────────

export const uploadUrl = managerMutation({
  args: {},
  handler: async (ctx) => {
    if (!(await allow(ctx, `agentChat.upload:${ctx.member._id}`, 20, WINDOW_MS))) throw userError("Too many uploads in a few minutes. Wait a moment.", "limit");
    return ctx.storage.generateUploadUrl();
  },
});

/** Claims a picture just uploaded for this person, after the file checks. Only they can attach it. */
export const registerUpload = managerMutation({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("agentChatFiles")
      .withIndex("by_storage", (q) => q.eq("storageId", args.storageId))
      .first();
    if (existing) {
      if (existing.memberId !== ctx.member._id || existing.companyId !== ctx.companyId) notFound();
      return null;
    }
    const meta = await freshUpload(ctx, args.storageId);
    if (!meta) notFound();
    await requireAdmitted(ctx, { storageId: args.storageId, policy: "web_image", source: "agent_chat.upload", companyId: ctx.companyId, fromLink: false });
    await ctx.db.insert("agentChatFiles", { companyId: ctx.companyId, memberId: ctx.member._id, storageId: args.storageId, createdAt: Date.now() });
    return null;
  },
});
