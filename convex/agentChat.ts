/**
 * Agent chat (docs/agents/chat.md): a manager talks to one agent directly. Every message starts a run of that
 * agent on the runtime (convex/agents/runtime) with the conversation so far as its goal, so what the agent may do
 * from chat is exactly what it may do on its own: the same tools in its lane, the same gate, the same levels and
 * approvals. A message sent while the agent is still working joins that run and is read at its next step.
 *
 * Each agent also has a feed thread, where it posts what it did or wants approved on its own (agents/chat/feed.ts).
 * Chat threads are private to the person; a feed is read by every manager who may use that agent.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { feedThread, THREAD_PREFIX } from "./agents/chat/feed";
import { availability, mayUse, readableThread, sentBefore, startAgentChat, type Access } from "./agents/chat/start";
import { cancelConversation } from "./agents/collab/deliver";
import { eraseConversation } from "./agents/collab/erase";
import { openFromThread } from "./agents/collab/store";
import { withdrawRunProposals } from "./agents/runtime/withdraw";
import { finish } from "./agents/runtime/finish";
import { activeRun } from "./agents/runtime/runs";
import { ACTIVE_RUN_STATUSES } from "./agents/runtime/schema";
import { pendingLabels, stepWords, type StepWords } from "./agents/runtime/stepWords";
import { wholeOf, type Display } from "./agents/runtime/tool";
import { companyMutation, companyQuery } from "./lib/builders";
import { checkedContext } from "./lib/chat/context";
import { plainLine, plainReply } from "./lib/chat/plain";
import { AGENT_PROFILES } from "./lib/departments";
import { notFound, userError } from "./lib/errors";
import { fileUrl, fileView, requireAdmitted, type FileGate } from "./lib/files/intake";
import { allow } from "./lib/rateLimit";
import { AGENTS, agentValidator } from "./lib/statuses";
import { text as requiredText } from "./lib/text";
import { deleteStored, freshUpload, keptByARecord } from "./lib/uploads";

/** Pictures and documents (PDF, Word, text) one message can carry. */
const MAX_IMAGES = 8;
const WINDOW_MS = 5 * 60_000;

const readable = (ctx: QueryCtx & Access, threadId: Id<"agentThreads">) => readableThread(ctx, ctx, threadId);

async function readAt(ctx: QueryCtx & Access, threadId: Id<"agentThreads">): Promise<number> {
  const row = await ctx.db
    .query("agentThreadReads")
    .withIndex("by_member_thread", (q) => q.eq("memberId", ctx.member._id).eq("threadId", threadId))
    .first();
  return row?.readAt ?? 0;
}

// ── Lists ────────────────────────────────────────────────────────────────────────────────────────

/** Every agent, with whether this person can talk to it now, its feed and whether anything is unread. */
export const agents = companyQuery({
  args: { agent: v.optional(agentValidator) },
  handler: async (ctx, { agent: selected }) => {
    const out = [];
    for (const agent of selected ? [selected] : AGENTS) {
      if (!mayUse(ctx, agent)) continue;
      const state = await availability(ctx, ctx, agent);
      // Office staff chat with agents for their own requests; what an agent did on its own (its feed) stays with managers.
      const feed = ctx.role === "office" ? null : await ctx.db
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
        feedPreview: plainLine(feed?.preview ?? null),
        unread: feed ? feed.lastAt > (await readAt(ctx, feed._id)) && feed.preview !== undefined : false,
        /** What the agent is doing now: the orb's state. */
        activity: working.some((run) => run.status === "running" || run.status === "queued") ? ("working" as const) : working.some((run) => run.status === "waiting_approval" || run.status === "waiting_reply") ? ("waiting" as const) : ("idle" as const),
      });
    }
    return out;
  },
});

/** This person's recent chats, newest first. */
export const threads = companyQuery({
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
      out.push({ id: thread._id, agent: thread.agent, title: thread.title, preview: plainLine(thread.preview ?? null), lastAt: thread.lastAt, unread: thread.lastAt > (await readAt(ctx, thread._id)) });
      if (out.length >= 40) break;
    }
    return out;
  },
});

/** Workspace history is scoped before pagination, so a busy agent cannot crowd out another. */
export const history = companyQuery({
  args: { agent: agentValidator, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { agent, paginationOpts }) => {
    if (!mayUse(ctx, agent)) notFound();
    const result = await ctx.db.query("agentThreads")
      .withIndex("by_member_agent_last", q => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id).eq("agent", agent))
      .order("desc").paginate({ ...paginationOpts, numItems: Math.min(40, paginationOpts.numItems) });
    const page = await Promise.all(result.page.map(async row => ({
      id: row._id, title: row.title, lastAt: row.lastAt, unread: row.lastAt > await readAt(ctx, row._id),
    })));
    return { ...result, page };
  },
});

/** How many threads have something this person hasn't read: the launcher's dot. */
export const unread = companyQuery({
  args: {},
  handler: async (ctx) => {
    let count = 0;
    const feeds = [];
    for (const agent of AGENTS) {
      if (!mayUse(ctx, agent) || ctx.role === "office") continue;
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
  display: (Exclude<Display, { kind: "images" }> | { kind: "images"; title?: string; urls: string[] })[];
  /** `carriedOut` is what came of an approved proposal: null while it is still to happen, which is not the same as done. */
  approval: { id: Id<"approvals">; status: string; summary: string; /** Everything it approves, when that is more than the summary (an email in full). */ whole: string | null; carriedOut: { ok: boolean; detail: string } | null } | null;
  at: number;
  /** A tool step in plain words (stepWords.ts); null for a model turn or a note. */
  words: (StepWords & { /** Always empty: a page opened before December 30, 2026 still reads them, and breaks without. */ inputFacts: never[]; resultFacts: never[] }) | null;
  /** A model turn: the actions it asked for, by their plain labels, so the view can say what is running. */
  asked: string[];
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
  if (!Array.isArray(parsed)) return [];
  for (const item of parsed) {
    if (item.kind !== "images") {
      if (["records", "stats", "chart", "plan", "collab"].includes(item.kind)) out.push(inWords(item));
      continue;
    }
    const urls: string[] = [];
    for (const id of item.storageIds.slice(0, 12)) {
      const url = await fileUrl(ctx, id);
      if (url) urls.push(url);
    }
    if (urls.length) out.push({ kind: "images", title: item.title, urls });
  }
  return out;
}

/** A card's own words. A stage or a status a tool showed as it is stored ("not_qualified") is said in words. */
function inWords<T extends Display>(item: T): T {
  if (item.kind === "records") return { ...item, items: item.items.map((row) => ({ ...row, title: plainLine(row.title), ...(row.subtitle ? { subtitle: plainReply(row.subtitle) } : {}), ...(row.badge ? { badge: plainLine(row.badge) } : {}) })) };
  if (item.kind === "stats") return { ...item, items: item.items.map((row) => ({ label: plainLine(row.label), value: plainLine(row.value) })) };
  return item;
}

/** Why an answer ended without finishing, for the person who asked. What went wrong inside stays in the log. */
function whyItEnded(run: Doc<"agentRuns">): string | null {
  if (!run.error) return null;
  if (run.endReason === "provider" || run.endReason === "interrupted") return "the connection dropped before the work was done. What was already done is kept. Send “continue” and I'll go on from there.";
  return plainLine(run.error);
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
      if (row) approval = { id: row._id, status: row.status, summary: row.summary, whole: wholeOf(row.authorizes), carriedOut: row.carriedOut ? { ok: row.carriedOut.ok, detail: plainLine(row.carriedOut.detail) } : null };
    }
    steps.push({
      id: step._id,
      kind: step.kind,
      text: plainLine(step.text ?? null),
      tool: step.tool ?? null,
      decision: step.decision ?? null,
      display: await displayOf(ctx, step.display),
      approval,
      at: step.at,
      words: step.kind === "tool" ? { ...stepWords({ tool: step.tool ?? null, decision: step.decision ?? null, why: step.why ?? null, input: step.input ?? null, output: step.output ?? null }), inputFacts: [], resultFacts: [] } : null,
      asked: step.kind === "model" ? pendingLabels(step.output ?? null) : [],
    });
  }
  return {
    id: run._id,
    status: run.status,
    trigger: run.trigger.kind,
    result: run.result ? plainReply(run.result) : null,
    error: whyItEnded(run),
    // The words the model is writing now, while it writes them (agents/runtime/loop.ts writeLive).
    live: run.status === "running" ? (run.live ? plainReply(run.live.text, true) || null : null) : null,
    startedAt: run.startedAt ?? run.createdAt,
    finishedAt: run.finishedAt ?? null,
    steps,
    /** The shared work this run is part of, for its card (convex/agentCollab.ts `card` checks who may read it). */
    collabId: run.collab?.conversationId ?? null,
  };
}

/** How many of a chat's messages are shown at first, and the most "Show earlier messages" can bring back. */
const SHOWN = 60;
const SHOWN_MAX = 240;

export const thread = companyQuery({
  args: { threadId: v.string(), agent: v.optional(agentValidator), show: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("agentThreads", args.threadId);
    const thread = id && await readable(ctx, id);
    if (!thread || (args.agent && args.agent !== thread.agent)) return null;
    const show = Math.min(SHOWN_MAX, Math.max(SHOWN, Math.floor(args.show ?? SHOWN)));
    const found = await ctx.db
      .query("agentThreadMessages")
      .withIndex("by_thread_created", (q) => q.eq("threadId", thread._id))
      .order("desc")
      .take(show + 1);
    const rows = found.slice(0, show).reverse();
    const runs = new Map<string, Awaited<ReturnType<typeof runView>>>();
    const messages = [];
    for (const message of rows) {
      const images: string[] = [];
      const files: { url: string; contentType: string }[] = [];
      // A file still being checked, or whose check didn't finish, is shown as held, never left out silently.
      const held: { storageId: Id<"_storage">; gate: Exclude<FileGate, "ready">; words: string }[] = [];
      for (const id of message.images ?? []) {
        const view = await fileView(ctx, id);
        if (view.gate !== "ready") {
          held.push({ storageId: id, gate: view.gate, words: view.words ?? "" });
          continue;
        }
        const url = view.url;
        if (!url) continue;
        const meta = await ctx.db.system.get(id);
        if (meta?.contentType?.startsWith("image/")) images.push(url);
        else files.push({ url, contentType: meta?.contentType ?? "application/octet-stream" });
      }
      // A run is shown once, under the first message it answers.
      let run = null;
      if (message.runId && !runs.has(message.runId)) {
        run = await runView(ctx, ctx.companyId, message.runId);
        runs.set(message.runId, run);
      }
      messages.push({ id: message._id, role: message.role, via: message.via ?? null, text: message.role === "agent" ? plainReply(message.text) : message.text, images, files, held, context: message.context ?? null, contextRefs: message.contextRefs ?? [], createdAt: message.createdAt, collabId: message.collabId ?? null, run });
    }
    const state = await availability(ctx, ctx, thread.agent);
    // The conversation that handed this work over, while the person still has it.
    const origin = thread.kind === "chat" && thread.fromConversationId ? await ctx.db.get(thread.fromConversationId) : null;
    const from = origin && origin.companyId === ctx.companyId && origin.createdBy === ctx.member._id && origin.shelf !== "deleted" ? { conversationId: origin._id, title: origin.title } : null;
    return {
      id: thread._id,
      agent: thread.agent,
      name: AGENT_PROFILES[thread.agent].name,
      kind: thread.kind,
      title: thread.title,
      pinned: thread.pinnedAt !== undefined,
      lastAt: thread.lastAt,
      from,
      recruiting: thread.agent === "recruiter" && ctx.role !== "office" ? thread.recruiting ?? null : null,
      selling: thread.agent === "sales" ? thread.selling ?? null : null,
      available: state.ok,
      why: state.ok ? null : state.why,
      messages,
      /** There are messages before these: "more" can be shown by asking for more, "older" is further back than a chat shows. */
      earlier: found.length <= show ? null : show < SHOWN_MAX ? ("more" as const) : ("older" as const),
    };
  },
});

// ── Talking ──────────────────────────────────────────────────────────────────────────────────────

export const send = companyMutation({
  anyArea: true,
  // Company Chat reads across every branch, so it isn't open to someone limited to some of them.
  wholeCompany: true,
  args: {
    threadId: v.optional(v.id("agentThreads")),
    agent: agentValidator,
    text: v.string(),
    images: v.optional(v.array(v.id("_storage"))),
    context: v.optional(v.object({ path: v.string(), label: v.optional(v.string()) })),
    /** Records the message is about. Checked again here, and named from the record. */
    records: v.optional(v.array(v.object({ table: v.string(), id: v.string() }))),
    deep: v.optional(v.boolean()),
    /** The browser's key for this message: a retry with the same key returns the first send (audit finding 06). */
    clientKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // A retry is answered before the rate limit, so trying again after a dropped connection never counts twice.
    const again = await sentBefore(ctx, ctx, args.clientKey);
    if (again) return { ...again, duplicate: true };
    if ((args.images?.length ?? 0) > MAX_IMAGES) throw userError(`Attach up to ${MAX_IMAGES} files at a time.`);
    if (!(await allow(ctx, `agentChat.send:${ctx.member._id}`, 30, WINDOW_MS))) throw userError("That's a lot of messages in a few minutes. Wait a moment.", "limit");
    const records = await checkedContext(ctx, args.records ?? []);
    const started = await startAgentChat(ctx, ctx, { ...args, records });
    return { threadId: started.threadId, runId: started.runId, duplicate: false };
  },
});

/** Stops the agent's work on this thread. What it already did stays done. */
export const stop = companyMutation({
  anyArea: true,
  args: { threadId: v.id("agentThreads") },
  handler: async (ctx, args) => {
    const thread = await readable(ctx, args.threadId);
    if (!thread || thread.kind !== "chat") notFound();
    const run = await activeRun(ctx, ctx.companyId, thread.agent, `${THREAD_PREFIX}${thread._id}`);
    const who = ctx.member.name || "a team member";
    // Nothing working here, but it waits for other agents: stopping ends that too.
    if (!run || !ACTIVE_RUN_STATUSES.includes(run.status)) {
      for (const conversation of await openFromThread(ctx, ctx.companyId, thread._id)) await cancelConversation(ctx, conversation, ctx.member, `Stopped by ${who}.`);
      return null;
    }
    await finish(ctx, run, "stopped", `Stopped by ${who}.`, "cancelled");
    // What it proposed and nobody has decided yet is withdrawn too: stopping means none of it happens.
    await withdrawRunProposals(ctx, run, ctx.member, `Withdrawn: ${who} stopped this work before anyone decided.`);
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

export const read = companyMutation({
  anyArea: true,
  args: { threadId: v.id("agentThreads") },
  handler: async (ctx, args) => {
    const thread = await readable(ctx, args.threadId);
    if (!thread) return null;
    await markRead(ctx, thread._id, Date.now());
    return null;
  },
});

/** Opens (creating if needed) the agent's feed, so the person can read what it did on its own. */
export const openFeed = companyMutation({
  anyArea: true,
  args: { agent: agentValidator },
  handler: async (ctx, args) => {
    if (!mayUse(ctx, args.agent) || ctx.role === "office") notFound();
    return feedThread(ctx, ctx.companyId, args.agent);
  },
});

/** The person's own name for one of their chats. Nothing in the conversation or its runs changes. */
export const rename = companyMutation({
  anyArea: true,
  args: { threadId: v.id("agentThreads"), title: v.string() },
  handler: async (ctx, args) => {
    const thread = await readable(ctx, args.threadId);
    if (!thread || thread.kind !== "chat") notFound();
    await ctx.db.patch(thread._id, { title: requiredText(args.title, "The title", 120), titleSource: "person" });
    return null;
  },
});

export const setPinned = companyMutation({
  anyArea: true,
  args: { threadId: v.id("agentThreads"), pinned: v.boolean() },
  handler: async (ctx, args) => {
    const thread = await readable(ctx, args.threadId);
    if (!thread || thread.kind !== "chat") notFound();
    await ctx.db.patch(thread._id, { pinnedAt: args.pinned ? Date.now() : undefined });
    return null;
  },
});

export const remove = companyMutation({
  anyArea: true,
  args: { threadId: v.id("agentThreads") },
  handler: async (ctx, args) => {
    const thread = await readable(ctx, args.threadId);
    if (!thread || thread.kind !== "chat") notFound();
    const entityKey = `${THREAD_PREFIX}${thread._id}`;
    const run = await activeRun(ctx, ctx.companyId, thread.agent, entityKey);
    if (run) await finish(ctx, run, "stopped", "The chat was deleted.", "cancelled");
    // Nothing this chat asked for and nobody has decided is left to be approved later.
    const runs = await ctx.db
      .query("agentRuns")
      .withIndex("by_company_agent_entity", (q) => q.eq("companyId", ctx.companyId).eq("agent", thread.agent).eq("entityKey", entityKey))
      .order("desc")
      .take(50);
    for (const row of runs) if (row.waitingOn?.length) await withdrawRunProposals(ctx, row, ctx.member, `Withdrawn: ${ctx.member.name || "a team member"} deleted the chat this came from.`);
    // What it asked other agents ends with it, and goes with its words.
    for (;;) {
      const shared = await ctx.db
        .query("agentConversations")
        .withIndex("by_thread", (q) => q.eq("origin.threadId", thread._id))
        .first();
      if (!shared || shared.companyId !== ctx.companyId) break;
      await cancelConversation(ctx, shared, ctx.member, "The chat it came from was deleted.");
      await eraseConversation(ctx, shared._id);
    }
    // The runs stay in the run log; only the conversation goes, with the files attached in it.
    await eraseMessages(ctx, thread._id);
    const reads = await ctx.db
      .query("agentThreadReads")
      .withIndex("by_member_thread", (q) => q.eq("memberId", ctx.member._id).eq("threadId", thread._id))
      .take(10);
    for (const row of reads) await ctx.db.delete(row._id);
    await ctx.db.delete(thread._id);
    return null;
  },
});

/** Each file is looked for in every table that could keep it, so a step takes on only so many. */
const ERASED_MESSAGES = 200;
const ERASED_FILES = 120;

/**
 * A deleted chat's words and the files attached in it, a step at a time: a long chat's go on after the person's own call.
 * A file some other record has come to keep stays with that record.
 */
async function eraseMessages(ctx: MutationCtx, threadId: Id<"agentThreads">): Promise<void> {
  const rows = await ctx.db
    .query("agentThreadMessages")
    .withIndex("by_thread_created", (q) => q.eq("threadId", threadId))
    .take(ERASED_MESSAGES + 1);
  let files = 0;
  let erased = 0;
  for (const row of rows) {
    if (erased === ERASED_MESSAGES || files >= ERASED_FILES) break;
    for (const storageId of row.images ?? []) {
      files++;
      const claim = await ctx.db.query("agentChatFiles").withIndex("by_storage", (q) => q.eq("storageId", storageId)).first();
      const elsewhere = claim ? await alsoSentIn(ctx, claim, threadId) : [];
      if (claim && elsewhere.length) {
        await ctx.db.patch(claim._id, { threadIds: elsewhere });
        continue;
      }
      if (claim) await ctx.db.delete(claim._id);
      if (!(await keptByARecord(ctx, storageId))) await deleteStored(ctx, storageId);
    }
    await ctx.db.delete(row._id);
    erased++;
  }
  if (erased < rows.length) await ctx.scheduler.runAfter(0, internal.agentChat.eraseRest, { threadId });
}

/**
 * The other chats that show a file: one sent, its answer lost, and sent again in a new chat is in both. A file from before its
 * chats were kept with it is looked for in what the company sent within the hour of its upload, when that happens.
 */
async function alsoSentIn(ctx: MutationCtx, file: Doc<"agentChatFiles">, threadId: Id<"agentThreads">): Promise<Id<"agentThreads">[]> {
  const sentIn =
    file.threadIds ??
    (
      await ctx.db
        .query("agentThreadMessages")
        .withIndex("by_company_created", (q) => q.eq("companyId", file.companyId).gte("createdAt", file.createdAt).lt("createdAt", file.createdAt + 60 * 60_000))
        .take(100)
    ).flatMap((row) => (row.images?.includes(file.storageId) ? [row.threadId] : []));
  const others = await Promise.all([...new Set(sentIn)].filter((id) => id !== threadId).map((id) => ctx.db.get(id)));
  return others.flatMap((thread) => (thread ? [thread._id] : []));
}

/** The rest of a deleted chat. Only ever for a chat that is gone. */
export const eraseRest = internalMutation({
  args: { threadId: v.id("agentThreads") },
  handler: async (ctx, args): Promise<null> => {
    if (!(await ctx.db.get(args.threadId))) await eraseMessages(ctx, args.threadId);
    return null;
  },
});

// ── Pictures ─────────────────────────────────────────────────────────────────────────────────────

export const uploadUrl = companyMutation({
  anyArea: true,
  args: {},
  handler: async (ctx) => {
    if (!(await allow(ctx, `agentChat.upload:${ctx.member._id}`, 20, WINDOW_MS))) throw userError("Too many uploads in a few minutes. Wait a moment.", "limit");
    return ctx.storage.generateUploadUrl();
  },
});

/** Claims a picture or document just uploaded for this person, after the file checks. Only they can attach it. */
export const registerUpload = companyMutation({
  anyArea: true,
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
    // A picture is held to the web image rules; a PDF, Word or text file to the document rules.
    await requireAdmitted(ctx, { storageId: args.storageId, policy: meta.contentType?.startsWith("image/") ? "web_image" : "document", source: "agent_chat.upload", companyId: ctx.companyId, fromLink: false });
    await ctx.db.insert("agentChatFiles", { companyId: ctx.companyId, memberId: ctx.member._id, storageId: args.storageId, createdAt: Date.now() });
    return null;
  },
});
