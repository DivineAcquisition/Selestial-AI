/**
 * What a person does in agents' shared work: answers, adds a note, asks further, pauses or cancels, and the company's own
 * settings for it. Apart from what the screens read (agentCollab.ts), because these load the agents themselves.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { availability } from "./agents/chat/start";
import { readable } from "./agents/collab/access";
import { cancelConversation, detailGiven, pauseConversation, resumeConversation, revise } from "./agents/collab/deliver";
import { OPEN_REQUESTS } from "./agents/collab/schema";
import { availableIn, budgetOf, collaborationOff, collaborationSettings, collaborationStopped, NOT_AVAILABLE, ROOT_LIMITS } from "./agents/collab/settings";
import { addMessage, budgetReason, continuationsOf, nameOf, refresh, requestsOf, type Conversation } from "./agents/collab/store";
import { mayTakePart, type Reader } from "./agents/collab/who";
import { AGENT_AREAS } from "./agents/runtime/person";
import { runtimeOffered } from "./agents/runtime/settings";
import { memberMayUse, refuseChange } from "./lib/areas";
import { byMember, recordEvent } from "./lib/events";
import { companyMutation, companyQuery, ownerMutation, staffMutation, staffQuery } from "./lib/builders";
import { notAllowed, notFound, userError } from "./lib/errors";
import { allow } from "./lib/rateLimit";
import { isManager, isOwner } from "./lib/roles";
import { AGENTS, type Agent } from "./lib/statuses";
import { optionalText, text as requiredText } from "./lib/text";

const WINDOW_MS = 5 * 60_000;

// ── Taking part ──────────────────────────────────────────────────────────────────────────────────

type Taking = MutationCtx & Reader;

async function takingPart(ctx: Taking, id: Id<"agentConversations">): Promise<Conversation> {
  const conversation = await readable(ctx, ctx, id);
  if (!conversation) notFound();
  if (!mayTakePart(ctx, conversation)) notAllowed();
  for (const agent of conversation.participants) refuseChange(ctx.member, ctx.role, AGENT_AREAS[agent]);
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
  anyArea: true,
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
  anyArea: true,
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
  anyArea: true,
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
  anyArea: true,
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
  anyArea: true,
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
    if (availableIn(row))
      for (const agent of AGENTS) {
        if (!memberMayUse(ctx.member, ctx.role, AGENT_AREAS[agent])) continue;
        if (!runtimeOffered(agent)) continue;
        const state = await availability(ctx, ctx, agent);
        agents.push({ agent, name: nameOf(agent), ok: state.ok, why: state.ok ? null : state.why });
      }
    return { agents, rolledOut: availableIn(row), stopped: row?.stopped === true, platformStopped: collaborationStopped(), why: await collaborationOff(ctx, ctx.companyId), budgetDollars: budgetOf(row) / 1_000_000, maxBudgetDollars: ROOT_LIMITS.costMicros / 1_000_000, runs: ROOT_LIMITS.runs, notify: row?.notify ?? "decisions", mayChange: isOwner(ctx.role) };
  },
});

/** The Owner's own switch, budget and notices. Off keeps every question where it is; on goes on from there. */
export const saveSettings = ownerMutation({
  wholeCompany: true,
  args: { stopped: v.optional(v.boolean()), budgetDollars: v.optional(v.number()), notify: v.optional(v.union(v.literal("decisions"), v.literal("updates"))) },
  handler: async (ctx, args) => {
    const row = await collaborationSettings(ctx, ctx.companyId);
    if (!availableIn(row)) throw userError(NOT_AVAILABLE, "not_allowed");
    const now = Date.now();
    const max = ROOT_LIMITS.costMicros / 1_000_000;
    if (args.budgetDollars !== undefined && !(args.budgetDollars >= 0.1 && args.budgetDollars <= max)) throw userError(`Choose a budget from $0.10 to $${max.toFixed(2)}.`);
    const was = row?.stopped === true;
    const changed = {
      ...(args.stopped !== undefined ? { stopped: args.stopped, ...(was && !args.stopped ? { onSince: now } : {}) } : {}),
      ...(args.budgetDollars !== undefined ? { budgetMicros: Math.round(args.budgetDollars * 1_000_000) } : {}),
      ...(args.notify !== undefined ? { notify: args.notify } : {}),
      updatedAt: now,
      updatedBy: ctx.member._id,
    };
    if (row) await ctx.db.patch(row._id, changed);
    else await ctx.db.insert("collaborationSettings", { companyId: ctx.companyId, enabled: true, stopped: false, ...changed });
    if (args.stopped !== undefined && args.stopped !== was) await recordEvent(ctx, { companyId: ctx.companyId, type: args.stopped ? "agent_collaboration.stopped" : "agent_collaboration.resumed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

/** Staff's off switch for one company. Staff admins only, with a reason, and recorded in the company's history. */
export const setAvailability = staffMutation({
  args: { companyId: v.id("companies"), enabled: v.boolean(), note: v.optional(v.string()) },
  adminOnly: true,
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const note = optionalText(args.note, "The note", 300);
    const now = Date.now();
    const row = await collaborationSettings(ctx, args.companyId);
    const changed = { enabled: args.enabled, updatedAt: now, changedAt: now, changedBy: ctx.staff._id, note, ...(args.enabled && !availableIn(row) ? { onSince: now } : {}) };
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
      enabled: availableIn(row),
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

