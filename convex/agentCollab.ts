/**
 * Agents' shared work, for the people it is open to (docs/agents/collaboration.md): Activity › Agent conversations, the
 * card under a chat's answer, a record's own page, and Settings › Agents.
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
import { availability } from "./agents/chat/start";
import { openEvidence, openRef, readable, type OpenEvidence, type OpenRef } from "./agents/collab/access";
import { cancelConversation, detailGiven, pauseConversation, resumeConversation, revise } from "./agents/collab/deliver";
import { followsOf, milestonesOf } from "./agents/collab/journeys";
import { RESTRICTION_WORDS } from "./agents/collab/restrictions";
import { CONVERSATION_STATUSES, OPEN_REQUESTS, type Holder, type Speaker } from "./agents/collab/schema";
import { budgetOf, collaborationOff, collaborationSettings, collaborationStopped, ROOT_LIMITS } from "./agents/collab/settings";
import { addMessage, budgetReason, checkedRef, continuationsOf, keyOf, linksOf, nameOf, refresh, requestsOf, type Conversation, type Request } from "./agents/collab/store";
import { subscriptionsOf } from "./agents/collab/views";
import { maySee, mayTakePart, type Reader } from "./agents/collab/who";
import { AGENT_AREAS } from "./agents/runtime/person";
import { runtimeOffered } from "./agents/runtime/settings";
import { memberMayUse } from "./lib/areas";
import { byMember, recordEvent } from "./lib/events";
import { companyMutation, companyQuery, ownerMutation, staffMutation, staffQuery } from "./lib/builders";
import { notAllowed, notFound, userError } from "./lib/errors";
import { allow } from "./lib/rateLimit";
import { isManager, isOwner } from "./lib/roles";
import { AGENTS, agentValidator, type Agent } from "./lib/statuses";
import { optionalText, text as requiredText } from "./lib/text";

const WINDOW_MS = 5 * 60_000;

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
    preview: conversation.preview ?? null,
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
    const row = await collaborationSettings(ctx, ctx.companyId);
    const any = off === null || (ctx.member.scope === undefined && (await ctx.db.query("agentConversations").withIndex("by_company_last", (q) => q.eq("companyId", ctx.companyId)).first()) !== null && row?.enabled === true);
    return { on: off === null, why: off, rolledOut: row?.enabled === true, show: any };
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
    text: row.text,
    at: row.at,
    evidence: await openEvidence(ctx, reader, row.evidence ?? []),
    findings: (row.findings ?? []).map((one) => ({ metric: one.metric, value: one.value, outOf: one.outOf ?? null, support: one.support })),
    unknowns: row.unknowns ?? [],
    recommendation: row.recommendation ?? null,
    actions: row.actions ?? [],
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
    out.push({ requestId: request._id, revision: request.revision, question: request.missing.question, reason: request.missing.reason, field: request.missing.field, askedBy: request.from ? nameOf(request.from) : "Selestial AI", needs: nameOf(request.to), dueAt: request.dueAt, mayAnswer: mine && mayTakePart(reader, conversation) });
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
      outcome: conversation.outcome ?? null,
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
    return { ...(await rowOf(ctx, ctx, conversation)), parts, outcome: conversation.outcome ?? null, waiting: await waitingFor(ctx, ctx, conversation, requests), approvals: (await approvalsOf(ctx, ctx, conversation, requests)).length };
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

// ── Taking part ──────────────────────────────────────────────────────────────────────────────────

type Taking = MutationCtx & Reader;

async function takingPart(ctx: Taking, id: Id<"agentConversations">): Promise<Conversation> {
  const conversation = await readable(ctx, ctx, id);
  if (!conversation) notFound();
  if (!mayTakePart(ctx, conversation)) notAllowed();
  if (!(await allow(ctx, `agentCollab:${ctx.member._id}`, 40, WINDOW_MS))) throw userError("That's a lot in a few minutes. Wait a moment.", "limit");
  return conversation;
}

async function mustBeOn(ctx: Taking): Promise<void> {
  const off = await collaborationOff(ctx, ctx.companyId);
  if (off) throw userError(off, "not_allowed");
}

/**
 * Answers the one question named, on the version it was asked. It can't land on another question, and answering one that
 * was answered meanwhile changes nothing.
 */
export const answer = companyMutation({
  wholeCompany: true,
  args: { conversationId: v.id("agentConversations"), requestId: v.id("agentRequests"), revision: v.number(), text: v.string() },
  handler: async (ctx, args) => {
    const conversation = await takingPart(ctx, args.conversationId);
    await mustBeOn(ctx);
    const words = requiredText(args.text, "Your answer", 1000);
    const request = await ctx.db.get(args.requestId);
    if (!request || request.conversationId !== conversation._id) notFound();
    if (request.revision !== args.revision) throw userError("The question changed. Read it again before you answer.", "conflict");
    if (request.state !== "needs_information" || request.holder.kind !== "person") throw userError(OPEN_REQUESTS.includes(request.state) ? "This was already answered. The agents are going on with it." : "This question is closed.", "conflict");
    if (request.holder.memberId !== undefined && request.holder.memberId !== ctx.member._id && !isOwner(ctx.role)) notAllowed();
    const started = await detailGiven(ctx, request, { kind: "person", memberId: ctx.member._id }, words, { evidence: [{ kind: "person", label: "Answered by a person at the company", asOf: Date.now() }] });
    await refresh(ctx, conversation._id);
    return { going: !("why" in started), why: "why" in started ? started.why : null };
  },
});

/** Something the agents should know. It is read with the answers; it approves nothing and starts nothing. */
export const addNote = companyMutation({
  wholeCompany: true,
  args: { conversationId: v.id("agentConversations"), text: v.string() },
  handler: async (ctx, args) => {
    const conversation = await takingPart(ctx, args.conversationId);
    if (conversation.status === "cancelled") throw userError("This was cancelled.", "conflict");
    await addMessage(ctx, conversation._id, { kind: "instruction", from: { kind: "person", memberId: ctx.member._id }, text: requiredText(args.text, "Your note", 1000) });
    await refresh(ctx, conversation._id);
    return null;
  },
});

/** Asks the same agent something further: a new version of its question. The answer goes back to where the first one did. */
export const followUp = companyMutation({
  wholeCompany: true,
  args: { conversationId: v.id("agentConversations"), requestId: v.id("agentRequests"), text: v.string() },
  handler: async (ctx, args) => {
    const conversation = await takingPart(ctx, args.conversationId);
    await mustBeOn(ctx);
    if (conversation.status === "cancelled") throw userError("This was cancelled. Ask in the agent's chat instead.", "conflict");
    const words = requiredText(args.text, "Your question", 1000);
    const request = await ctx.db.get(args.requestId);
    if (!request || request.conversationId !== conversation._id) notFound();
    if (request.handoffId) throw userError("This follows work already handed over. Ask in the agent's chat instead.", "not_allowed");
    const over = budgetReason(conversation, "run");
    if (over) throw userError(`${over} Ask in the agent's chat to start fresh.`, "limit");
    await ctx.db.patch(conversation._id, { outcome: undefined, closedAt: undefined });
    const started = await revise(ctx, request, { question: words, why: "A person asked something further.", by: { kind: "person", memberId: ctx.member._id } });
    await refresh(ctx, conversation._id);
    if ("why" in started) return { going: false, why: started.why };
    return { going: true, why: null };
  },
});

export const pause = companyMutation({
  wholeCompany: true,
  args: { conversationId: v.id("agentConversations"), paused: v.boolean() },
  handler: async (ctx, args) => {
    const conversation = await takingPart(ctx, args.conversationId);
    if (args.paused) await pauseConversation(ctx, conversation, ctx.member);
    else {
      await mustBeOn(ctx);
      await resumeConversation(ctx, conversation, ctx.member);
    }
    return null;
  },
});

/** Ends it: no further question, run or answer. Says what had already happened, which stays. */
export const cancel = companyMutation({
  wholeCompany: true,
  args: { conversationId: v.id("agentConversations") },
  handler: async (ctx, args) => {
    const conversation = await takingPart(ctx, args.conversationId);
    if (conversation.status === "cancelled" || conversation.status === "resolved") return { stopped: 0, done: [] as string[] };
    return cancelConversation(ctx, conversation, ctx.member, `Cancelled by ${ctx.member.name || "a team member"}.`);
  },
});

// ── Settings ─────────────────────────────────────────────────────────────────────────────────────

export const settings = companyQuery({
  args: {},
  handler: async (ctx) => {
    if (!isManager(ctx.role) || ctx.member.scope) return null;
    const row = await collaborationSettings(ctx, ctx.companyId);
    // Which agents can answer now, and why not: paused, switched off, outside the plan or over today's limit.
    const agents: { agent: Agent; name: string; ok: boolean; why: string | null }[] = [];
    if (row?.enabled)
      for (const agent of AGENTS) {
        if (!memberMayUse(ctx.member, ctx.role, AGENT_AREAS[agent])) continue;
        if (!runtimeOffered(agent)) continue;
        const state = await availability(ctx, ctx, agent);
        agents.push({ agent, name: nameOf(agent), ok: state.ok, why: state.ok ? null : state.why });
      }
    return { agents, rolledOut: row?.enabled === true, stopped: row?.stopped === true, platformStopped: collaborationStopped(), why: await collaborationOff(ctx, ctx.companyId), budgetDollars: budgetOf(row) / 1_000_000, maxBudgetDollars: ROOT_LIMITS.costMicros / 1_000_000, runs: ROOT_LIMITS.runs, notify: row?.notify ?? "decisions", mayChange: isOwner(ctx.role) };
  },
});

/** The Owner's own switch, budget and notices. Off keeps every question where it is; on goes on from there. */
export const saveSettings = ownerMutation({
  wholeCompany: true,
  args: { stopped: v.optional(v.boolean()), budgetDollars: v.optional(v.number()), notify: v.optional(v.union(v.literal("decisions"), v.literal("updates"))) },
  handler: async (ctx, args) => {
    const row = await collaborationSettings(ctx, ctx.companyId);
    if (!row?.enabled) throw userError("Agents working together isn't on for this company yet.", "not_allowed");
    const now = Date.now();
    const max = ROOT_LIMITS.costMicros / 1_000_000;
    if (args.budgetDollars !== undefined && !(args.budgetDollars >= 0.1 && args.budgetDollars <= max)) throw userError(`Choose a budget from $0.10 to $${max.toFixed(2)}.`);
    await ctx.db.patch(row._id, {
      ...(args.stopped !== undefined ? { stopped: args.stopped, ...(row.stopped && !args.stopped ? { onSince: now } : {}) } : {}),
      ...(args.budgetDollars !== undefined ? { budgetMicros: Math.round(args.budgetDollars * 1_000_000) } : {}),
      ...(args.notify !== undefined ? { notify: args.notify } : {}),
      updatedAt: now,
      updatedBy: ctx.member._id,
    });
    if (args.stopped !== undefined && args.stopped !== row.stopped) await recordEvent(ctx, { companyId: ctx.companyId, type: args.stopped ? "agent_collaboration.stopped" : "agent_collaboration.resumed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

/** The rollout, for one company. Staff admins only, with a reason, and recorded in the company's history. */
export const setAvailability = staffMutation({
  args: { companyId: v.id("companies"), enabled: v.boolean(), note: v.optional(v.string()) },
  adminOnly: true,
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const note = optionalText(args.note, "The note", 300);
    const now = Date.now();
    const row = await collaborationSettings(ctx, args.companyId);
    const changed = { enabled: args.enabled, updatedAt: now, changedAt: now, changedBy: ctx.staff._id, note, ...(args.enabled && !row?.enabled ? { onSince: now } : {}) };
    if (row) await ctx.db.patch(row._id, changed);
    else await ctx.db.insert("collaborationSettings", { companyId: args.companyId, stopped: false, ...changed });
    await recordEvent(ctx, { companyId: company._id, type: args.enabled ? "agent_collaboration.enabled" : "agent_collaboration.disabled", actor: { kind: "system" }, subject: { table: "companies", id: company._id }, data: { by: ctx.staff._id, ...(note ? { note } : {}) } });
    return { enabled: args.enabled };
  },
});

/**
 * How it is going for one company, for staff: counts, times and cost over the last two weeks. Never what was asked,
 * answered or whom it was about.
 */
export const staffStatus = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const row = await collaborationSettings(ctx, args.companyId);
    const by = row?.changedBy ? await ctx.db.get(row.changedBy) : null;
    const since = Date.now() - 14 * 86_400_000;
    const recent = await ctx.db
      .query("agentConversations")
      .withIndex("by_company_last", (q) => q.eq("companyId", args.companyId).gte("lastAt", since))
      .order("desc")
      .take(150);
    const states: Record<string, number> = {};
    const costByAgent: Record<string, number> = {};
    const times: number[] = [];
    let requests = 0;
    let rechecks = 0;
    let retries = 0;
    let needsPerson = 0;
    let costMicros = 0;
    const deliveries = { waiting: 0, blocked: 0, suppressed: 0, retried: 0 };
    for (const conversation of recent) {
      costMicros += conversation.used.costMicros;
      for (const request of await requestsOf(ctx, conversation._id)) {
        requests++;
        states[request.state] = (states[request.state] ?? 0) + 1;
        rechecks += request.rechecks;
        retries += Math.max(0, request.attempts - 1);
        needsPerson += request.askedPerson.length;
        if (request.answeredAt) times.push(request.answeredAt - request.createdAt);
        const run = request.runId ? await ctx.db.get(request.runId) : null;
        if (run) costByAgent[run.agent] = (costByAgent[run.agent] ?? 0) + run.costMicros;
      }
      for (const continuation of await continuationsOf(ctx, conversation._id)) {
        if (continuation.state === "ready" || continuation.state === "scheduled") deliveries.waiting++;
        else if (continuation.state === "blocked") deliveries.blocked++;
        else if (continuation.state === "suppressed") deliveries.suppressed++;
        if (continuation.attempts > 1) deliveries.retried += continuation.attempts - 1;
      }
    }
    times.sort((a, b) => a - b);
    const watching = await ctx.db
      .query("agentSubscriptions")
      .withIndex("by_company_status", (q) => q.eq("companyId", args.companyId).eq("status", "active"))
      .take(101);
    return {
      enabled: row?.enabled === true,
      stopped: row?.stopped === true,
      paused: collaborationStopped(),
      changedAt: row?.changedAt ?? null,
      by: by?.name ?? null,
      note: row?.note ?? null,
      conversations: recent.length,
      requests,
      unanswered: (states.blocked ?? 0) + (states.expired ?? 0),
      open: OPEN_REQUESTS.reduce((sum, state) => sum + (states[state] ?? 0), 0),
      states,
      medianAnswerMs: times.length ? times[Math.floor(times.length / 2)]! : null,
      rechecks,
      retries,
      needsPerson,
      deliveries,
      watching: watching.length,
      costMicros: ctx.staff.role === "admin" ? costMicros : null,
      costByAgent: ctx.staff.role === "admin" ? costByAgent : null,
    };
  },
});

