/**
 * Chat's one list (docs/chat/03-one-chat.md): the person's conversations with Selestial AI and with each agent, read
 * together from the two places they are kept, and what each agent posted for the team. Nothing is copied, and nothing
 * here writes: a conversation is renamed, pinned or deleted by the functions of the kind it is (chat.ts, agentChat.ts).
 *
 * Every read starts from the signed-in member's own index, and an agent they may not use is left out of every list,
 * count, title and search result. The words of a conversation are never returned here.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { THREAD_PREFIX } from "./agents/chat/feed";
import { AGENT_AREAS } from "./agents/runtime/person";
import { mayUse, readableThread } from "./agents/chat/start";
import { memberMayUse } from "./lib/areas";
import { accountFor, billingState, platformVerdict, verifiedPlan } from "./lib/billing/access";
import { WHOLE_WORDS } from "./lib/branches/scope";
import { companyQuery, type MemberAccess } from "./lib/builders";
import { mergePage, parsePlace, readSearch, readSpan, type Place, type Span } from "./lib/chat/history";
import { SELESTIAL, type Recipient } from "./lib/chat/links";
import { AGENT_PROFILES } from "./lib/departments";
import { roleOf } from "./lib/roles";
import { AGENTS, agentValidator, type Agent } from "./lib/statuses";

type Ctx = QueryCtx & MemberAccess;

export const SELESTIAL_NAME = "Selestial AI";
const PAGE_MAX = 50;
/** A page already on screen is read again to its own far edge, so it may hold more than it did. */
const REREAD_MAX = 200;
const PINNED_MAX = 50;
const SEARCH_MAX = 40;

const recipientValidator = v.union(v.literal(SELESTIAL), agentValidator);
const shelfValidator = v.union(v.literal("active"), v.literal("archived"));

export type HistoryAction = "rename" | "pin" | "archive" | "delete" | "reply";
export type HistoryRow = {
  /** Unique across every kind of conversation. */
  key: `general:${string}` | `agent:${string}` | `updates:${string}`;
  source: "general" | "agent" | "updates";
  id: string;
  recipient: Recipient;
  name: string;
  title: string;
  lastAt: number;
  visibility: "private" | "shared";
  actions: HistoryAction[];
  /** Null where nothing records what was read (conversations with Selestial AI). */
  unread: boolean | null;
  pinned: boolean;
  shelf: "active" | "archived";
  /** What its latest work is doing, from the record. Null when there is nothing to say. */
  state: "working" | "waiting" | "needs_input" | "failed" | "stopped" | null;
};

const GENERAL_STATE: Record<Doc<"conversations">["state"], HistoryRow["state"]> = { idle: null, completed: null, working: "working", awaiting_approval: "waiting", needs_input: "needs_input", failed: "failed", stopped: "stopped" };

function generalRow(row: Doc<"conversations">): HistoryRow {
  return { key: `general:${row._id}`, source: "general", id: row._id, recipient: SELESTIAL, name: SELESTIAL_NAME, title: row.title, lastAt: row.updatedAt, visibility: "private", actions: ["rename", "pin", "archive", "delete", "reply"], unread: null, pinned: row.pinnedAt !== undefined, shelf: row.shelf === "archived" ? "archived" : "active", state: GENERAL_STATE[row.state] };
}

async function isUnread(ctx: Ctx, thread: Doc<"agentThreads">): Promise<boolean> {
  const read = await ctx.db
    .query("agentThreadReads")
    .withIndex("by_member_thread", (q) => q.eq("memberId", ctx.member._id).eq("threadId", thread._id))
    .first();
  return thread.preview !== undefined && thread.lastAt > (read?.readAt ?? 0);
}

async function agentRow(ctx: Ctx, thread: Doc<"agentThreads">): Promise<HistoryRow> {
  const run = await ctx.db
    .query("agentRuns")
    .withIndex("by_company_agent_entity", (q) => q.eq("companyId", ctx.companyId).eq("agent", thread.agent).eq("entityKey", `${THREAD_PREFIX}${thread._id}`))
    .order("desc")
    .first();
  const state = run?.status === "queued" || run?.status === "running" ? "working" : run?.status === "waiting_approval" || run?.status === "waiting_reply" ? "waiting" : run?.status === "failed" ? "failed" : run?.status === "stopped" ? "stopped" : null;
  return { key: `agent:${thread._id}`, source: "agent", id: thread._id, recipient: thread.agent, name: AGENT_PROFILES[thread.agent].name, title: thread.title, lastAt: thread.lastAt, visibility: "private", actions: ["rename", "pin", "delete", "reply"], unread: await isUnread(ctx, thread), pinned: thread.pinnedAt !== undefined, shelf: "active", state };
}

type Found = { general: Doc<"conversations"> } | { thread: Doc<"agentThreads"> };
const toRow = (ctx: Ctx, found: Found) => ("general" in found ? generalRow(found.general) : agentRow(ctx, found.thread));
const usable = (ctx: Ctx) => AGENTS.filter((agent) => mayUse(ctx, agent));

const generalPlace = (row: Doc<"conversations">): Place => ({ at: row.updatedAt, rank: 0, ct: row._creationTime, id: row._id });
const threadPlace = (row: Doc<"agentThreads">): Place => ({ at: row.lastAt, rank: 1, ct: row._creationTime, id: row._id });

async function generalSpan(ctx: Ctx, shelf: "active" | "archived", span: Span) {
  const rows = ctx.db
    .query("conversations")
    .withIndex("by_company_creator_shelf_updated", (q) => q.eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id).eq("shelf", shelf).gte("updatedAt", span.until?.at ?? 0).lte("updatedAt", span.after?.at ?? Number.MAX_SAFE_INTEGER))
    .order("desc");
  return (await readSpan(rows, generalPlace, span)).map(({ place, row }) => ({ place, row: { general: row } as Found }));
}

/** Every agent's chats from one index, or one agent's from its own: never read past an agent this person may not use. */
async function threadSpan(ctx: Ctx, agent: Agent | null, span: Span) {
  const from = span.until?.at ?? 0;
  const to = span.after?.at ?? Number.MAX_SAFE_INTEGER;
  const rows = agent
    ? ctx.db.query("agentThreads").withIndex("by_member_agent_last", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id).eq("agent", agent).gte("lastAt", from).lte("lastAt", to)).order("desc")
    : ctx.db.query("agentThreads").withIndex("by_company_member_last", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id).gte("lastAt", from).lte("lastAt", to)).order("desc");
  return (await readSpan(rows, threadPlace, span)).map(({ place, row }) => ({ place, row: { thread: row } as Found }));
}

/**
 * One page of history, newest activity first. `cursor` is where the page starts and `until` where it ends: a page that is
 * on screen passes the `cursor` it was given as its `until`, so a conversation that moves up never takes a row with it.
 */
export const list = companyQuery({
  args: { with: v.optional(recipientValidator), shelf: shelfValidator, cursor: v.union(v.string(), v.null()), until: v.optional(v.string()), limit: v.number() },
  handler: async (ctx, args): Promise<{ rows: HistoryRow[]; cursor: string | null }> => {
    const until = parsePlace(args.until);
    const limit = Math.min(Math.max(Math.floor(args.limit) || 1, 1), until ? REREAD_MAX : PAGE_MAX);
    const span: Span = { after: parsePlace(args.cursor), until, limit };
    const mine = usable(ctx);
    if (args.with && args.with !== SELESTIAL && !mine.includes(args.with)) return { rows: [], cursor: null };
    const sources = [];
    if (!args.with || args.with === SELESTIAL) sources.push(await generalSpan(ctx, args.shelf, span));
    // Only a conversation with Selestial AI can be archived.
    if (args.shelf === "active" && args.with !== SELESTIAL) {
      if (args.with) sources.push(await threadSpan(ctx, args.with, span));
      else if (mine.length === AGENTS.length) sources.push(await threadSpan(ctx, null, span));
      else for (const agent of mine) sources.push(await threadSpan(ctx, agent, span));
    }
    const page = mergePage(sources, limit);
    return { rows: await Promise.all(page.rows.map(({ row }) => toRow(ctx, row))), cursor: page.cursor };
  },
});

/** What the person keeps at the top, latest pin first. The rest of their pins, past the limit, are still in the list. */
export const pinned = companyQuery({
  args: { with: v.optional(recipientValidator) },
  handler: async (ctx, args): Promise<HistoryRow[]> => {
    const generals =
      !args.with || args.with === SELESTIAL
        ? await ctx.db
            .query("conversations")
            .withIndex("by_company_creator_pinned", (q) => q.eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id).gt("pinnedAt", 0))
            .order("desc")
            .take(PINNED_MAX)
        : [];
    const threads =
      args.with !== SELESTIAL
        ? await ctx.db
            .query("agentThreads")
            .withIndex("by_company_member_pinned", (q) => q.eq("companyId", ctx.companyId).eq("memberId", ctx.member._id).gt("pinnedAt", 0))
            .order("desc")
            .take(PINNED_MAX)
        : [];
    const all = [
      ...generals.filter((row) => row.shelf === "active").map((general) => ({ at: general.pinnedAt!, found: { general } as Found })),
      ...threads.filter((row) => mayUse(ctx, row.agent) && (!args.with || row.agent === args.with)).map((thread) => ({ at: thread.pinnedAt!, found: { thread } as Found })),
    ].sort((a, b) => b.at - a.at);
    return Promise.all(all.slice(0, PINNED_MAX).map(({ found }) => toRow(ctx, found)));
  },
});

/**
 * Finds a conversation in the whole history by its title or by who it is with. For Selestial AI it also looks at the start
 * of what the person asked, which that conversation already keeps for this (conversations.searchText).
 */
export const search = companyQuery({
  args: { query: v.string(), with: v.optional(recipientValidator), shelf: shelfValidator },
  handler: async (ctx, args): Promise<{ rows: HistoryRow[]; more: boolean; /** The one agent the words named: their whole history can be listed. */ named: Recipient | null }> => {
    const mine = usable(ctx);
    const names: { id: Recipient; name: string }[] = [{ id: SELESTIAL, name: SELESTIAL_NAME }, ...mine.map((agent) => ({ id: agent as Recipient, name: AGENT_PROFILES[agent].name }))];
    const read = readSearch(args.query, names);
    const nothing = { rows: [], more: false, named: null };
    if (!read.words && !read.who.length) return nothing;
    const narrowed = args.with ? (read.who.length && !read.who.includes(args.with) ? [] : [args.with]) : read.who;
    // The words may be the title itself ("Marketing plan"), so titles are searched for all of them as well.
    const words = read.who.length ? args.query.trim().slice(0, 200) : read.words;
    const allowed = (who: Recipient) => who === SELESTIAL || mine.includes(who);
    const found = new Map<string, { place: Place; row: Found }>();
    let more = false;
    const keep = (rows: { place: Place; row: Found }[], limit: number) => {
      if (rows.length > limit) more = true;
      for (const entry of rows.slice(0, limit)) found.set(entry.place.id, entry);
    };
    const searchGeneral = async (text: string) => {
      const rows = await ctx.db
        .query("conversations")
        .withSearchIndex("search_text", (q) => q.search("searchText", text).eq("companyId", ctx.companyId).eq("createdBy", ctx.member._id).eq("shelf", args.shelf))
        .take(SEARCH_MAX + 1);
      keep(rows.map((row) => ({ place: generalPlace(row), row: { general: row } as Found })), SEARCH_MAX);
    };
    const searchThreads = async (text: string, agent: Agent | null) => {
      const rows = await ctx.db
        .query("agentThreads")
        .withSearchIndex("search_title", (q) => {
          const own = q.search("title", text).eq("companyId", ctx.companyId).eq("memberId", ctx.member._id);
          return agent ? own.eq("agent", agent) : own;
        })
        .take(SEARCH_MAX + 1);
      keep(rows.map((row) => ({ place: threadPlace(row), row: { thread: row } as Found })), SEARCH_MAX);
    };
    const titles = async (text: string, who: Recipient | null) => {
      if (!who || who === SELESTIAL) await searchGeneral(text);
      if (args.shelf === "archived" || who === SELESTIAL) return;
      if (who) await searchThreads(text, who as Agent);
      else if (mine.length === AGENTS.length) await searchThreads(text, null);
      else for (const agent of mine) await searchThreads(text, agent);
    };
    if (words) await titles(words, args.with ?? null);
    for (const who of narrowed.filter(allowed)) {
      if (!read.who.length) continue;
      if (read.words) await titles(read.words, who);
      else if (who === SELESTIAL) keep(await generalSpan(ctx, args.shelf, { after: null, until: null, limit: SEARCH_MAX }), SEARCH_MAX);
      else if (args.shelf === "active") keep(await threadSpan(ctx, who, { after: null, until: null, limit: SEARCH_MAX }), SEARCH_MAX);
    }
    const page = mergePage([[...found.values()]], SEARCH_MAX);
    return { rows: await Promise.all(page.rows.map(({ row }) => toRow(ctx, row))), more: more || page.cursor !== null, named: read.who.length === 1 && !read.words ? read.who[0] : null };
  },
});

/**
 * What each agent posted on its own, for the people who may use it. These are the team's, not the person's: they are never
 * mixed into the private list, and each person's read mark is their own.
 */
export const updates = companyQuery({
  args: {},
  handler: async (ctx): Promise<(HistoryRow & { audience: string; readers: number })[]> => {
    if (ctx.role === "office") return [];
    const team = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(500)).filter((member) => member.status === "active" && ["owner", "manager"].includes(roleOf(member.role)));
    const out = [];
    for (const agent of usable(ctx)) {
      const feed = await ctx.db
        .query("agentThreads")
        .withIndex("by_company_kind_agent", (q) => q.eq("companyId", ctx.companyId).eq("kind", "feed").eq("agent", agent))
        .first();
      if (!feed || feed.preview === undefined) continue;
      const readers = team.filter((member) => memberMayUse(member, roleOf(member.role), AGENT_AREAS[agent])).length;
      const row: HistoryRow = { key: `updates:${feed._id}`, source: "updates", id: feed._id, recipient: agent, name: AGENT_PROFILES[agent].name, title: feed.title, lastAt: feed.lastAt, visibility: "shared", actions: ["reply"], unread: await isUnread(ctx, feed), pinned: false, shelf: "active", state: null };
      out.push({ ...row, audience: AGENT_AREAS[agent] ? "the Owner and Managers who work in Recruiting" : "the Owner and Managers", readers });
    }
    return out.sort((a, b) => b.lastAt - a.lastAt);
  },
});

/** Whether Selestial AI can answer this person now, and if not, why. Agents say the same through agentChat.agents. */
export const assistant = companyQuery({
  args: {},
  handler: async (ctx): Promise<{ available: boolean; why: string | null; fix: "plan" | null }> => {
    if (ctx.member.scope) return { available: false, why: WHOLE_WORDS, fix: null };
    const billing = billingState();
    const known = verifiedPlan(ctx.company) !== null || (billing.connected && (await accountFor(ctx, ctx.companyId, billing.env)) !== null);
    const verdict = known ? platformVerdict(ctx.company, "chat") : ({ ok: true } as const);
    return verdict.ok ? { available: true, why: null, fix: null } : { available: false, why: verdict.message, fix: "plan" };
  },
});

/** Which conversation an earlier address meant (/app/agents/chat?thread=…), for someone who may read it. Creates nothing. */
export const resolve = companyQuery({
  args: { threadId: v.string() },
  handler: async (ctx, args): Promise<{ kind: "agent"; id: Id<"agentThreads"> } | { kind: "updates"; agent: Agent } | null> => {
    const id = ctx.db.normalizeId("agentThreads", args.threadId);
    const thread = id ? await readableThread(ctx, ctx, id) : null;
    if (!thread) return null;
    return thread.kind === "feed" ? { kind: "updates", agent: thread.agent } : { kind: "agent", id: thread._id };
  },
});
