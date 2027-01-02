/**
 * Agents' shared work, for the people it is open to (docs/agents/collaboration.md): Activity › Agent conversations, the
 * card under a chat's answer, a record's own page, and Settings › Agent permissions.
 *
 * Every function checks the person again (agents/collab/who.ts): a conversation that isn't theirs is "Not found.", and
 * never a row, a title or a count. Records behind an answer are opened one by one for whoever reads. Nothing here shows a
 * model's reasoning, a prompt or a raw tool payload, and nothing a person writes here approves an action: that stays in
 * Approvals, where the card links.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { openEvidence, openRef, readable, type OpenEvidence, type OpenRef } from "./agents/collab/access";
import { followsOf, milestonesOf } from "./agents/collab/journeys";
import { RESTRICTION_WORDS } from "./agents/collab/restrictions";
import { CONVERSATION_STATUSES, type Holder, type Speaker } from "./agents/collab/schema";
import { availableIn, collaborationOff, collaborationSettings } from "./agents/collab/settings";
import { budgetReason, checkedRef, continuationsOf, keyOf, linksOf, nameOf, requestsOf, type Conversation, type Request } from "./agents/collab/store";
import { subscriptionsOf } from "./agents/collab/views";
import { maySee, mayTakePart, type Reader } from "./agents/collab/who";
import { companyQuery } from "./lib/builders";
import { plainLine, plainReply, wordsOfName } from "./lib/chat/plain";
import { isManager, isOwner } from "./lib/roles";
import { agentValidator, type Agent } from "./lib/statuses";


/** The four views, and the states each holds. "Needs you" is what a person must do, blocked work included. */
export const VIEWS = { needs_you: ["needs_you", "blocked"], waiting: ["waiting", "paused"], active: ["active"], resolved: ["resolved", "cancelled"] } as const satisfies Record<string, readonly Conversation["status"][]>;
const viewValidator = v.union(v.literal("needs_you"), v.literal("waiting"), v.literal("active"), v.literal("resolved"));

type Ctx = QueryCtx | MutationCtx;

async function personName(ctx: Ctx, reader: Reader, id: Id<"members"> | undefined): Promise<string> {
  if (id === undefined) return "The person responsible";
  if (id === reader.member._id) return "You";
  const row = await ctx.db.get(id);
  return row && row.companyId === reader.companyId ? row.name || "A team member" : "A team member";
}

async function holderView(ctx: Ctx, reader: Reader, holder: Holder): Promise<{ kind: Holder["kind"]; agent: Agent | null; name: string | null; you: boolean }> {
  if (holder.kind === "agent") return { kind: "agent", agent: holder.agent, name: nameOf(holder.agent), you: false };
  if (holder.kind === "nobody") return { kind: "nobody", agent: null, name: null, you: false };
  const you = holder.memberId === reader.member._id || (holder.memberId === undefined && isManager(reader.role));
  return { kind: "person", agent: null, name: you ? "You" : await personName(ctx, reader, holder.memberId), you };
}

async function speakerView(ctx: Ctx, reader: Reader, speaker: Speaker): Promise<{ kind: Speaker["kind"]; agent: Agent | null; name: string }> {
  if (speaker.kind === "agent") return { kind: "agent", agent: speaker.agent, name: nameOf(speaker.agent) };
  if (speaker.kind === "person") return { kind: "person", agent: null, name: await personName(ctx, reader, speaker.memberId) };
  return { kind: speaker.kind, agent: null, name: speaker.kind === "selestial" ? "Selestial AI" : "Selestial" };
}

export type ConversationRow = {
  id: Id<"agentConversations">;
  subject: string;
  participants: Agent[];
  status: Conversation["status"];
  holder: Awaited<ReturnType<typeof holderView>>;
  dueAt: number | null;
  lastAt: number;
  preview: string | null;
  restrictions: string[];
  record: OpenRef | null;
  /** It came from this person's own chat; the Owner also sees others' with `whose`. */
  mine: boolean;
  whose: string | null;
  origin: Conversation["origin"]["kind"];
};

async function rowOf(ctx: Ctx, reader: Reader, conversation: Conversation): Promise<ConversationRow> {
  let record: OpenRef | null = null;
  for (const ref of (await linksOf(ctx, conversation._id)).slice(0, 4)) {
    const found = await openRef(ctx, reader, ref);
    // The record that adds something: a case whose title is the subject already says nothing new.
    if (found && found.label !== conversation.subject) {
      record = found;
      break;
    }
  }
  const mine = conversation.memberId === reader.member._id;
  return {
    id: conversation._id,
    subject: conversation.subject,
    participants: conversation.participants,
    status: conversation.status,
    holder: await holderView(ctx, reader, conversation.holder),
    dueAt: conversation.dueAt ?? null,
    lastAt: conversation.lastAt,
    preview: plainLine(conversation.preview ?? null),
    restrictions: conversation.restrictions.map((limit) => RESTRICTION_WORDS[limit].short),
    record,
    mine,
    whose: conversation.audience === "member" && !mine ? await personName(ctx, reader, conversation.memberId) : null,
    origin: conversation.origin.kind,
  };
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

/** Whether the company has it on, for screens that would otherwise show an empty section. */
export const status = companyQuery({
  args: {},
  handler: async (ctx) => {
    const off = await collaborationOff(ctx, ctx.companyId);
    const rolledOut = availableIn(await collaborationSettings(ctx, ctx.companyId));
    const any = off === null || (ctx.member.scope === undefined && (await ctx.db.query("agentConversations").withIndex("by_company_last", (q) => q.eq("companyId", ctx.companyId)).first()) !== null && rolledOut);
    return { on: off === null, why: off, rolledOut, show: any };
  },
});

/**
 * The conversations open to this person, newest change first. A private one of someone else's is left out in the read
 * itself, so a page is never short because of it and nothing gives away that it exists.
 */
export const list = companyQuery({
  args: { view: v.optional(viewValidator), agent: v.optional(agentValidator), record: v.optional(v.object({ table: v.string(), id: v.string() })), since: v.optional(v.number()), search: v.optional(v.string()), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const empty = { page: [] as ConversationRow[], isDone: true, continueCursor: "" };
    const manager = isManager(ctx.role);
    const statuses: readonly Conversation["status"][] = args.view ? VIEWS[args.view] : CONVERSATION_STATUSES;
    const options = { ...args.paginationOpts, numItems: Math.min(40, args.paginationOpts.numItems) };
    const kept = async (rows: Conversation[]) => {
      const page: ConversationRow[] = [];
      for (const row of rows) {
        if (!statuses.includes(row.status) || (args.since !== undefined && row.lastAt < args.since) || (args.agent && !row.participants.includes(args.agent))) continue;
        if (maySee(ctx, row) && (await readable(ctx, ctx, row._id))) page.push(await rowOf(ctx, ctx, row));
      }
      return page;
    };
    const words = args.search?.trim().slice(0, 100);
    if (args.record) {
      const ref = await checkedRef(ctx, ctx.companyId, args.record);
      if (!ref || !(await openRef(ctx, ctx, ref))) return empty;
      const links = await ctx.db
        .query("agentConversationLinks")
        .withIndex("by_company_key_last", (q) => q.eq("companyId", ctx.companyId).eq("key", keyOf(ref)))
        .order("desc")
        .paginate(options);
      const rows = (await Promise.all(links.page.map((link) => ctx.db.get(link.conversationId)))).filter((row): row is Conversation => row !== null);
      const matching = words ? rows.filter((row) => row.subject.toLowerCase().includes(words.toLowerCase())) : rows;
      return { ...links, page: await kept(matching.sort((a, b) => b.lastAt - a.lastAt)) };
    }
    if (words) {
      const found = await ctx.db
        .query("agentConversations")
        .withSearchIndex("search_subject", (q) => q.search("subject", words).eq("companyId", ctx.companyId))
        .take(60);
      return { ...empty, page: await kept(found) };
    }
    const result = await ctx.db
      .query("agentConversations")
      .withIndex("by_company_last", (q) => (args.since !== undefined ? q.eq("companyId", ctx.companyId).gte("lastAt", args.since) : q.eq("companyId", ctx.companyId)))
      .order("desc")
      .filter((q) => {
        const open = isOwner(ctx.role) ? q.eq(true, true) : manager ? q.or(q.eq(q.field("audience"), "managers"), q.eq(q.field("memberId"), ctx.member._id)) : q.eq(q.field("memberId"), ctx.member._id);
        return q.and(open, q.or(...statuses.map((one) => q.eq(q.field("status"), one))));
      })
      .paginate(options);
    return { ...result, page: await kept(result.page) };
  },
});

/** How many are in each view, counted from the most recent ones this person may see. */
export const counts = companyQuery({
  args: {},
  handler: async (ctx) => {
    const out = { needs_you: 0, waiting: 0, active: 0, resolved: 0, more: false };
    for (const [view, statuses] of Object.entries(VIEWS) as [keyof typeof VIEWS, readonly Conversation["status"][]][]) {
      if (view === "resolved") continue;
      for (const one of statuses) {
        const rows = await ctx.db
          .query("agentConversations")
          .withIndex("by_company_status_last", (q) => q.eq("companyId", ctx.companyId).eq("status", one))
          .order("desc")
          .take(101);
        if (rows.length > 100) out.more = true;
        for (const row of rows.slice(0, 100)) if (maySee(ctx, row) && (await readable(ctx, ctx, row._id))) out[view]++;
      }
    }
    return out;
  },
});

export type MessageView = {
  id: Id<"agentConversationMessages">;
  seq: number;
  kind: Doc<"agentConversationMessages">["kind"];
  from: Awaited<ReturnType<typeof speakerView>>;
  to: Awaited<ReturnType<typeof speakerView>> | null;
  text: string;
  at: number;
  evidence: OpenEvidence[];
  findings: { metric: string; value: number | string; outOf: number | null; support: string }[];
  unknowns: string[];
  recommendation: string | null;
  actions: string[];
  /** One line per day checked, with each date. Names only where the reader runs the team. */
  check: { checkedAt: number; crew: number; timezone: string; options: { label: string; covered: number; outOf: number; unverified: number; sameLead: string[]; dates: { date: string; startsAt: number; state: string; short: number; why: string; conflicts: { name: string; reason: string }[] }[] }[] } | null;
  outdated: { at: number; why: string } | null;
  redacted: boolean;
};

async function messageView(ctx: Ctx, reader: Reader, row: Doc<"agentConversationMessages">): Promise<MessageView> {
  const names = isManager(reader.role);
  return {
    id: row._id,
    seq: row.seq,
    kind: row.kind,
    from: await speakerView(ctx, reader, row.from),
    to: row.to ? await speakerView(ctx, reader, row.to) : null,
    text: row.from.kind === "person" ? row.text : plainReply(row.text),
    at: row.at,
    evidence: await openEvidence(ctx, reader, row.evidence ?? []),
    findings: (row.findings ?? []).map((one) => ({ metric: plainLine(one.metric), value: one.value, outOf: one.outOf ?? null, support: one.support })),
    unknowns: (row.unknowns ?? []).map((line) => plainLine(line)),
    recommendation: plainLine(row.recommendation ?? null),
    actions: (row.actions ?? []).map((line) => plainLine(line)),
    check: row.check
      ? {
          checkedAt: row.check.checkedAt,
          crew: row.check.ask.crew,
          timezone: row.check.ask.timezone,
          options: row.check.options.map((option) => ({ label: option.label, covered: option.covered, outOf: option.outOf, unverified: option.unverified, sameLead: names ? option.sameLead.map((person) => person.name) : [], dates: option.dates.map((date) => ({ date: date.date, startsAt: date.startsAt, state: date.state, short: date.short, why: date.why, conflicts: names ? date.conflicts : [] })) })),
        }
      : null,
    outdated: row.outdated ?? null,
    redacted: row.redactedAt !== undefined,
  };
}

/** The question that waits for this person, exactly: which one, and on which version, so an answer can go nowhere else. */
async function waitingFor(ctx: Ctx, reader: Reader, conversation: Conversation, requests: readonly Request[]) {
  const out = [];
  for (const request of requests) {
    if (request.state !== "needs_information" || request.holder.kind !== "person" || !request.missing) continue;
    const mine = request.holder.memberId === undefined ? isManager(reader.role) : request.holder.memberId === reader.member._id || isOwner(reader.role);
    out.push({ requestId: request._id, revision: request.revision, question: plainLine(request.missing.question), reason: plainLine(request.missing.reason), field: wordsOfName(request.missing.field), askedBy: request.from ? nameOf(request.from) : "Selestial AI", needs: nameOf(request.to), dueAt: request.dueAt, mayAnswer: mine && mayTakePart(reader, conversation) });
  }
  return out;
}

/** Approvals its runs wait on, with where to decide them. Only for whoever may decide approvals. */
async function approvalsOf(ctx: Ctx, reader: Reader, conversation: Conversation, requests: readonly Request[]) {
  if (!isManager(reader.role)) return [];
  const runIds = new Set([conversation.origin.runId, ...requests.map((row) => row.runId), ...(await continuationsOf(ctx, conversation._id)).map((row) => row.runId)].filter((id): id is Id<"agentRuns"> => id !== undefined));
  const out = [];
  for (const runId of runIds) {
    const run = await ctx.db.get(runId);
    if (!run || run.companyId !== reader.companyId) continue;
    for (const id of run.waitingOn ?? []) {
      const approval = await ctx.db.get(id);
      if (approval?.status === "pending") out.push({ id: approval._id, summary: approval.summary, decideBy: approval.decideBy, agent: run.agent, href: `/app/approvals?open=${approval._id}` });
    }
  }
  return out.slice(0, 10);
}

const MESSAGES = 200;

export const get = companyQuery({
  args: { conversationId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("agentConversations", args.conversationId);
    const conversation = id ? await readable(ctx, ctx, id) : null;
    // Gone, another company's and someone else's private work read the same.
    if (!conversation) return null;
    const requests = await requestsOf(ctx, conversation._id);
    const newest = await ctx.db
      .query("agentConversationMessages")
      .withIndex("by_conversation_seq", (q) => q.eq("conversationId", conversation._id))
      .order("desc")
      .take(MESSAGES + 1);
    const shown = newest.slice(0, MESSAGES).reverse();
    const messages = [];
    for (const row of shown) messages.push(await messageView(ctx, ctx, row));
    const records = [];
    for (const ref of await linksOf(ctx, conversation._id)) {
      const open = await openRef(ctx, ctx, ref);
      if (open) records.push(open);
    }
    const continuations = await continuationsOf(ctx, conversation._id);
    const stuck = continuations.find((row) => row.state === "blocked" || (row.state === "ready" && row.why !== undefined));
    const off = await collaborationOff(ctx, ctx.companyId);
    const partner = mayTakePart(ctx, conversation);
    const over = budgetReason(conversation, "run");
    return {
      ...(await rowOf(ctx, ctx, conversation)),
      createdAt: conversation.createdAt,
      closedAt: conversation.closedAt ?? null,
      outcome: plainLine(conversation.outcome ?? null),
      paused: conversation.pausedAt !== undefined,
      off,
      records,
      requests: await Promise.all(
        requests.map(async (row) => ({
          id: row._id,
          from: row.from ?? null,
          to: row.to,
          toName: nameOf(row.to),
          mode: row.mode,
          question: row.question,
          state: row.state,
          holder: await holderView(ctx, ctx, row.holder),
          dueAt: row.dueAt,
          revision: row.revision,
          required: row.required,
          why: row.closedWhy ?? null,
          /** A follow-up goes out as a new version of the question, while there is budget for it. */
          mayFollowUp: partner && !off && !over && conversation.status !== "cancelled" && !row.handoffId && ["answered", "resolved", "working", "expired", "blocked"].includes(row.state),
        })),
      ),
      messages,
      earlier: newest.length > MESSAGES,
      waiting: await waitingFor(ctx, ctx, conversation, requests),
      approvals: await approvalsOf(ctx, ctx, conversation, requests),
      milestones: await milestonesOf(ctx, conversation),
      /** Work that follows a case or a shortage: what that record itself says happens next, and where. */
      follows: await followsOf(ctx, conversation),
      watches: await subscriptionsOf(ctx, conversation._id),
      /** The answer is here and hasn't been taken up yet, and why. */
      delivery: stuck ? { state: stuck.state, why: stuck.why ?? null } : null,
      chat: conversation.origin.threadId && conversation.memberId === ctx.member._id ? { href: `/app/chat/agent/${conversation.origin.threadId}` } : conversation.origin.chatId && conversation.memberId === ctx.member._id ? { href: `/app/chat/${conversation.origin.chatId}` } : null,
      may: { takePart: partner, pause: partner && !["resolved", "cancelled"].includes(conversation.status), cancel: partner && !["resolved", "cancelled"].includes(conversation.status) },
      limit: over,
      /** What it has cost in model time, for the Owner. */
      cost: isOwner(ctx.role) ? { dollars: Math.round(conversation.used.costMicros / 10_000) / 100, ofDollars: conversation.limits.costMicros / 1_000_000, runs: conversation.used.runs, questions: conversation.used.requests } : null,
    };
  },
});

/** The small card in a chat: where the shared work stands, and the one question it may have for the person. */
export const card = companyQuery({
  args: { conversationId: v.id("agentConversations") },
  handler: async (ctx, args) => {
    const conversation = await readable(ctx, ctx, args.conversationId);
    if (!conversation) return null;
    const requests = await requestsOf(ctx, conversation._id);
    const parts = [];
    for (const row of requests) {
      const answer = row.answerId ? await ctx.db.get(row.answerId) : null;
      parts.push({ id: row._id, agent: row.to, name: nameOf(row.to), from: row.from ? nameOf(row.from) : "Selestial AI", state: row.state, question: row.question, answer: answer && !answer.redactedAt ? answer.text : null, outdated: answer?.outdated !== undefined, checked: (answer?.evidence ?? []).some((one) => one.kind === "verified"), why: row.closedWhy ?? null });
    }
    return { ...(await rowOf(ctx, ctx, conversation)), parts, outcome: plainLine(conversation.outcome ?? null), waiting: await waitingFor(ctx, ctx, conversation, requests), approvals: (await approvalsOf(ctx, ctx, conversation, requests)).length };
  },
});

/** The shared work about one record, for its own page. Nothing about it: an empty list. */
export const forRecord = companyQuery({
  args: { table: v.string(), id: v.string() },
  handler: async (ctx, args) => {
    const ref = await checkedRef(ctx, ctx.companyId, args);
    if (!ref || !(await openRef(ctx, ctx, ref))) return [];
    const links = await ctx.db
      .query("agentConversationLinks")
      .withIndex("by_company_key_last", (q) => q.eq("companyId", ctx.companyId).eq("key", keyOf(ref)))
      .order("desc")
      .take(30);
    const out = [];
    for (const link of links) {
      const conversation = await readable(ctx, ctx, link.conversationId);
      if (conversation) out.push(await rowOf(ctx, ctx, conversation));
      if (out.length >= 6) break;
    }
    return out.sort((a, b) => b.lastAt - a.lastAt);
  },
});
