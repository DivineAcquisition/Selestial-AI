/**
 * The records of agents' shared work, and every change to them (docs/agents/collaboration.md). One writer: a question, a
 * clarification, an answer, a new revision, a cancellation and a deadline each change state here, in one transaction with
 * the message that says so. Nothing here calls a model.
 *
 *   working             the receiving agent owes the next step
 *   needs_information   the asker, or a person, owes one missing fact
 *   awaiting_approval   the receiver proposed something a person decides (the existing approvals)
 *   answered            the asker owes the next step: its continuation goes on with the answer (deliver.ts)
 *   resolved            nobody owes anything
 *   blocked, expired, cancelled, superseded   ended early, with why
 *
 * Who asked, who answers, the person behind the work and its limits are taken from the run, never from a tool's input.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id, TableNames } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { AGENT_PROFILES } from "../../lib/departments";
import { recordEvent, type Actor } from "../../lib/events";
import type { Agent } from "../../lib/statuses";
import { liveTaskByKey, openTask } from "../../lib/taskState";
import { THREAD_PREFIX, threadOfRun } from "../chat/feed";
import { redactText } from "../runtime/redact";
import { joinRestrictions } from "./restrictions";
import { OPEN_CONVERSATIONS, OPEN_REQUESTS, type Check, type Evidence, type Finding, type Holder, type MessageKind, type Ref, type RequestMode, type Restriction, type Speaker } from "./schema";
import { budgetOf, collaborationSettings, DEFAULT_DUE_MS, HOUR, MAX_DUE_MS, PERSON_DUE_MS, ROOT_LIMITS } from "./settings";

type Ctx = QueryCtx | MutationCtx;
export type Conversation = Doc<"agentConversations">;
export type Request = Doc<"agentRequests">;
export type Continuation = Doc<"agentContinuations">;

export const TEXT_CHARS = 2000;
const SUBJECT_CHARS = 140;

/** Records shared work may be about. Each is checked to be this company's before it is kept, and again whenever it is shown. */
export const SUBJECT_TABLES = ["customers", "properties", "jobs", "cleaners", "applications", "hiringNeeds", "salesOpportunities", "retentionCases", "careRequests", "qualityCases", "objectives", "situations"] as const;
export type SubjectTable = (typeof SUBJECT_TABLES)[number];
/** Applicants belong to Recruiting (lib/areas.ts): a conversation about one is not shown to someone without that area. */
export const HIRING_TABLES: readonly string[] = ["applications", "hiringNeeds"];

export const nameOf = (agent: Agent): string => AGENT_PROFILES[agent].name;
const clip = (text: string, max = TEXT_CHARS) => redactText(text.replace(/[ \t]+/g, " ").trim()).slice(0, max);
export const agentSpeaker = (agent: Agent): Speaker => ({ kind: "agent", agent });
export const SYSTEM: Speaker = { kind: "system" };

function titleFrom(text: string): string {
  const line = clip(text, 400).replace(/\s+/g, " ").split(/(?<=[.?!])\s/)[0];
  return line.length > SUBJECT_CHARS ? `${line.slice(0, SUBJECT_CHARS - 1)}…` : line || "Shared work";
}

/** "customers:<id>" for a record of this company, or null. */
export async function checkedRef(ctx: Ctx, companyId: Id<"companies">, ref: { table: string; id: string }): Promise<Ref | null> {
  if (!(SUBJECT_TABLES as readonly string[]).includes(ref.table)) return null;
  const id = ctx.db.normalizeId(ref.table as TableNames, ref.id);
  const row = id ? ((await ctx.db.get(id)) as { companyId?: Id<"companies"> } | null) : null;
  return row && row.companyId === companyId ? { table: ref.table, id: ref.id } : null;
}

/** "customers:<id>" words from a model, kept only when they name a record of this company. */
export async function checkedRefs(ctx: Ctx, companyId: Id<"companies">, named: readonly string[]): Promise<{ refs: Ref[]; unknown: string[] }> {
  const refs: Ref[] = [];
  const unknown: string[] = [];
  for (const text of named.slice(0, 12)) {
    const [table = "", id = ""] = text.trim().split(":");
    const ref = await checkedRef(ctx, companyId, { table, id });
    if (!ref) unknown.push(text);
    else if (!refs.some((row) => row.table === ref.table && row.id === ref.id)) refs.push(ref);
  }
  return { refs, unknown };
}

export const keyOf = (ref: Ref) => `${ref.table}:${ref.id}`;

/** The business record a run is about, whatever its runtime key: a chat's thread and a question's own key are not one. */
export function subjectOfRun(run: Pick<Doc<"agentRuns">, "entityKey" | "subjectKey">): Ref | null {
  const [table = "", id = ""] = (run.subjectKey ?? run.entityKey).split(":");
  return id && (SUBJECT_TABLES as readonly string[]).includes(table) ? { table, id } : null;
}

/** The records a person attached to the message a chat's run answers, checked for them when they did. An agent may not repeat them. */
export async function attachedRefs(ctx: Ctx, run: Pick<Doc<"agentRuns">, "_id" | "entityKey">): Promise<Ref[]> {
  const threadId = threadOfRun(run);
  if (!threadId) return [];
  const rows = await ctx.db
    .query("agentThreadMessages")
    .withIndex("by_thread_run", (q) => q.eq("threadId", threadId).eq("runId", run._id))
    .take(10);
  return rows.flatMap((row) => row.contextRefs ?? []).filter((ref) => (SUBJECT_TABLES as readonly string[]).includes(ref.table)).map(({ table, id }) => ({ table, id })).slice(0, 8);
}

// ── Conversations ────────────────────────────────────────────────────────────────────────────────

async function originOf(ctx: Ctx, run: Doc<"agentRuns">): Promise<{ origin: Conversation["origin"]; audience: Conversation["audience"]; memberId?: Id<"members"> }> {
  const threadId = threadOfRun(run);
  const thread = threadId ? await ctx.db.get(threadId) : null;
  if (thread && thread.companyId === run.companyId && thread.kind === "chat" && thread.memberId) return { origin: { kind: "chat", runId: run._id, threadId: thread._id }, audience: "member", memberId: thread.memberId };
  if (run.objective) return { origin: { kind: "objective", runId: run._id }, audience: "managers" };
  // A follow-up or a repeating task from someone's chat is still that person's private work.
  if (run.requestedBy) return { origin: { kind: "chat", runId: run._id }, audience: "member", memberId: run.requestedBy.memberId };
  const kind = run.trigger.name === "workflow.step" ? "workflow" : run.trigger.kind === "schedule" ? "schedule" : "event";
  return { origin: { kind, runId: run._id }, audience: "managers" };
}

export async function openConversation(
  ctx: MutationCtx,
  input: { companyId: Id<"companies">; subject: string; origin: Conversation["origin"]; audience: Conversation["audience"]; memberId?: Id<"members">; objective?: Conversation["objective"]; participants: Agent[]; restrictions?: readonly Restriction[]; key?: string; spentMicros?: number },
): Promise<Conversation> {
  const now = Date.now();
  const settings = await collaborationSettings(ctx, input.companyId);
  const id = await ctx.db.insert("agentConversations", {
    companyId: input.companyId,
    subject: titleFrom(input.subject),
    audience: input.audience,
    ...(input.memberId ? { memberId: input.memberId } : {}),
    origin: input.origin,
    ...(input.objective ? { objective: input.objective } : {}),
    participants: [...new Set(input.participants)],
    restrictions: joinRestrictions(input.restrictions),
    status: "active",
    holder: { kind: "nobody" },
    used: { runs: 0, costMicros: input.spentMicros ?? 0, requests: 0 },
    limits: { ...ROOT_LIMITS, costMicros: budgetOf(settings) },
    nextSeq: 1,
    ...(input.key ? { key: input.key } : {}),
    lastAt: now,
    createdAt: now,
  });
  return (await ctx.db.get(id))!;
}

/** The conversation a run's question belongs to: the one it already works in, or a new one. Never one shared by a record. */
export async function conversationForRun(ctx: MutationCtx, run: Doc<"agentRuns">, subject: string, participants: Agent[]): Promise<Conversation> {
  const fresh = (await ctx.db.get(run._id))!;
  if (fresh.collab) {
    const current = await ctx.db.get(fresh.collab.conversationId);
    if (current && current.companyId === run.companyId && current.status !== "cancelled") {
      const all = [...new Set([...current.participants, ...participants])];
      if (all.length !== current.participants.length) await ctx.db.patch(current._id, { participants: all });
      return (await ctx.db.get(current._id))!;
    }
  }
  const { origin, audience, memberId } = await originOf(ctx, run);
  const conversation = await openConversation(ctx, { companyId: run.companyId, subject, origin, audience, memberId, objective: run.objective, participants, restrictions: run.restrictions, spentMicros: fresh.costMicros });
  await ctx.db.patch(run._id, { collab: { conversationId: conversation._id, role: "ask", depth: 0 } });
  return conversation;
}

/** A run that turns out to belong to shared work already open: what it spent before that counts there too. */
export async function joinShared(ctx: MutationCtx, runId: Id<"agentRuns">, conversationId: Id<"agentConversations">): Promise<void> {
  const run = await ctx.db.get(runId);
  if (!run || run.collab) return;
  await ctx.db.patch(runId, { collab: { conversationId, role: "ask", depth: 0 } });
  await spend(ctx, conversationId, { costMicros: run.costMicros });
}

export async function linkRecords(ctx: MutationCtx, conversation: Conversation, refs: readonly Ref[]): Promise<void> {
  if (!refs.length) return;
  const existing = await ctx.db
    .query("agentConversationLinks")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
    .take(40);
  const have = new Set(existing.map((row) => row.key));
  for (const ref of refs) {
    const key = keyOf(ref);
    if (have.has(key) || have.size >= 40) continue;
    have.add(key);
    await ctx.db.insert("agentConversationLinks", { companyId: conversation.companyId, conversationId: conversation._id, key, lastAt: Date.now() });
  }
}

export async function linksOf(ctx: Ctx, conversationId: Id<"agentConversations">): Promise<Ref[]> {
  const rows = await ctx.db
    .query("agentConversationLinks")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .take(40);
  return rows.map((row) => {
    const [table, id] = row.key.split(":");
    return { table, id };
  });
}

export type NewMessage = {
  kind: MessageKind;
  from: Speaker;
  to?: Speaker;
  text: string;
  request?: Request;
  replyTo?: Id<"agentConversationMessages">;
  evidence?: Evidence[];
  findings?: Finding[];
  unknowns?: string[];
  recommendation?: string;
  actions?: string[];
  check?: Check;
  runId?: Id<"agentRuns">;
  key?: string;
};

/** Adds one line, in order. With a `key`, the same moment is never said twice: the first line stands. */
export async function addMessage(ctx: MutationCtx, conversationId: Id<"agentConversations">, message: NewMessage): Promise<Id<"agentConversationMessages">> {
  if (message.key) {
    const said = await ctx.db
      .query("agentConversationMessages")
      .withIndex("by_conversation_key", (q) => q.eq("conversationId", conversationId).eq("key", message.key))
      .first();
    if (said) return said._id;
  }
  const conversation = (await ctx.db.get(conversationId))!;
  const now = Date.now();
  const text = clip(message.text);
  const id = await ctx.db.insert("agentConversationMessages", {
    companyId: conversation.companyId,
    conversationId,
    ...(message.request ? { requestId: message.request._id, revision: message.request.revision } : {}),
    seq: conversation.nextSeq,
    kind: message.kind,
    from: message.from,
    ...(message.to ? { to: message.to } : {}),
    text,
    ...(message.replyTo ? { replyTo: message.replyTo } : {}),
    ...(message.evidence?.length ? { evidence: message.evidence.slice(0, 20).map((row) => ({ ...row, label: clip(row.label, 200) })) } : {}),
    ...(message.findings?.length ? { findings: message.findings.slice(0, 20) } : {}),
    ...(message.unknowns?.length ? { unknowns: message.unknowns.slice(0, 10).map((row) => clip(row, 300)) } : {}),
    ...(message.recommendation ? { recommendation: clip(message.recommendation, 600) } : {}),
    ...(message.actions?.length ? { actions: message.actions.slice(0, 10).map((row) => clip(row, 200)) } : {}),
    ...(message.check ? { check: message.check } : {}),
    ...(message.runId ? { runId: message.runId } : {}),
    ...(message.key ? { key: message.key } : {}),
    at: now,
  });
  // Once there is an outcome, the list keeps showing it: a late note doesn't read as how it ended.
  const settled = conversation.outcome !== undefined && ["note", "blocker", "check", "update"].includes(message.kind);
  await ctx.db.patch(conversationId, { nextSeq: conversation.nextSeq + 1, lastAt: now, ...(settled ? {} : { preview: text.replace(/\s+/g, " ").slice(0, 200) }) });
  return id;
}

export async function requestsOf(ctx: Ctx, conversationId: Id<"agentConversations">): Promise<Request[]> {
  return ctx.db
    .query("agentRequests")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .take(40);
}

export async function continuationsOf(ctx: Ctx, conversationId: Id<"agentConversations">): Promise<Continuation[]> {
  return ctx.db
    .query("agentContinuations")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .take(40);
}

const isOpen = (request: Pick<Request, "state">) => OPEN_REQUESTS.includes(request.state);
export const openRequest = isOpen;

/** Reads the conversation's state again from its questions: who owes the next step, and by when. */
export async function refresh(ctx: MutationCtx, conversationId: Id<"agentConversations">): Promise<void> {
  const conversation = await ctx.db.get(conversationId);
  if (!conversation || conversation.status === "cancelled") return;
  const requests = await requestsOf(ctx, conversationId);
  const continuations = await continuationsOf(ctx, conversationId);
  const open = requests.filter(isOpen);
  // Followed for a workflow record and already closed with it: only a new question opens it again.
  if (conversation.key && conversation.status === "resolved" && !open.length) return;
  const asked = open.find((row) => row.holder.kind === "person" || row.state === "awaiting_approval");
  let going: { agent?: Agent; approving: boolean } | null = null;
  for (const row of continuations) {
    if (row.state === "ready" || row.state === "scheduled") going ??= { agent: row.agent, approving: false };
    else if (row.state === "consumed" && row.runId) {
      const run = await ctx.db.get(row.runId);
      if (run && ["queued", "running", "waiting_approval"].includes(run.status)) going = { agent: row.agent, approving: run.status === "waiting_approval" };
    }
  }
  const dueAt = open.length ? Math.min(...open.map((row) => row.dueAt)) : conversation.key ? conversation.dueAt : undefined;
  let status: Conversation["status"];
  let holder: Holder;
  if (asked) {
    status = "needs_you";
    holder = asked.holder.kind === "person" ? asked.holder : { kind: "person" };
  } else if (open.length) {
    holder = open[0].holder;
    const run = open[0].runId ? await ctx.db.get(open[0].runId) : null;
    status = run && ["queued", "running"].includes(run.status) ? "active" : "waiting";
  } else if (going) {
    status = going.approving ? "needs_you" : "active";
    holder = going.approving ? { kind: "person" } : going.agent ? { kind: "agent", agent: going.agent } : { kind: "nobody" };
  } else {
    // Nobody owes an answer. What ended without one, and still has a person's task, is said to be blocked.
    const stuck = requests.some((row) => row.state === "blocked" || row.state === "expired") && conversation.outcome === undefined;
    status = conversation.key ? (conversation.holder.kind === "person" ? "needs_you" : "waiting") : stuck ? "blocked" : "resolved";
    holder = conversation.key ? conversation.holder : stuck ? { kind: "person" } : { kind: "nobody" };
  }
  if (conversation.pausedAt !== undefined && status !== "resolved") status = "paused";
  await ctx.db.patch(conversationId, {
    status,
    holder,
    dueAt,
    ...(status === "resolved" || status === "blocked" ? { closedAt: conversation.closedAt ?? Date.now() } : { closedAt: undefined }),
  });
}

/** Adds a run, a question or model cost to what the conversation has used. */
export async function spend(ctx: MutationCtx, conversationId: Id<"agentConversations">, add: Partial<Conversation["used"]>): Promise<void> {
  const row = await ctx.db.get(conversationId);
  if (!row) return;
  await ctx.db.patch(conversationId, { used: { runs: row.used.runs + (add.runs ?? 0), costMicros: row.used.costMicros + (add.costMicros ?? 0), requests: row.used.requests + (add.requests ?? 0) } });
}

/** Why the shared work may not start another run or question, or null. One budget for the whole chain. */
export function budgetReason(conversation: Conversation, next: "run" | "request"): string | null {
  if (conversation.used.costMicros >= conversation.limits.costMicros) return "This shared work has used its model budget.";
  if (next === "run" && conversation.used.runs >= conversation.limits.runs) return `This shared work has already started ${conversation.limits.runs} agent runs, its limit.`;
  if (next === "request" && conversation.used.requests >= conversation.limits.requests) return `This shared work has already asked ${conversation.limits.requests} questions, its limit.`;
  return null;
}

// ── Questions ────────────────────────────────────────────────────────────────────────────────────

export type NewRequest = {
  conversation: Conversation;
  from?: Agent;
  to: Agent;
  mode: RequestMode;
  question: string;
  expected?: string;
  constraints?: string[];
  restrictions: Restriction[];
  subjects: Ref[];
  required: boolean;
  sourceRun?: Doc<"agentRuns">;
  requestedBy?: Request["requestedBy"];
  parentId?: Id<"agentRequests">;
  handoffId?: Id<"agentHandoffs">;
  runId?: Id<"agentRuns">;
  depth: number;
  dueAt?: number;
  dedupKey: string;
};

export function dueWithin(now: number, dueAt: number | undefined): number {
  return Math.min(Math.max(dueAt ?? now + DEFAULT_DUE_MS, now + 60_000), now + MAX_DUE_MS);
}

export async function requestByKey(ctx: Ctx, companyId: Id<"companies">, dedupKey: string): Promise<Request | null> {
  return ctx.db
    .query("agentRequests")
    .withIndex("by_company_dedup", (q) => q.eq("companyId", companyId).eq("dedupKey", dedupKey.slice(0, 300)))
    .first();
}

/** Writes the question and its first line. Starting the receiver is deliver.ts's. */
export async function insertRequest(ctx: MutationCtx, input: NewRequest): Promise<Request> {
  const now = Date.now();
  const { conversation } = input;
  const id = await ctx.db.insert("agentRequests", {
    companyId: conversation.companyId,
    conversationId: conversation._id,
    ...(input.parentId ? { parentId: input.parentId } : {}),
    ...(input.from ? { from: input.from } : {}),
    to: input.to,
    mode: input.mode,
    question: clip(input.question),
    ...(input.expected ? { expected: clip(input.expected, 500) } : {}),
    constraints: (input.constraints ?? []).slice(0, 8).map((row) => clip(row, 300)),
    restrictions: input.restrictions,
    subjects: input.subjects.slice(0, 12),
    required: input.required,
    ...(input.sourceRun ? { sourceRunId: input.sourceRun._id } : {}),
    ...(input.runId ? { runId: input.runId } : {}),
    ...(input.handoffId ? { handoffId: input.handoffId } : {}),
    ...(input.requestedBy ? { requestedBy: input.requestedBy } : {}),
    revision: 1,
    state: "working",
    holder: { kind: "agent", agent: input.to },
    rounds: 0,
    askedPerson: [],
    attempts: 0,
    rechecks: 0,
    depth: input.depth,
    dueAt: dueWithin(now, input.dueAt),
    dedupKey: input.dedupKey.slice(0, 300),
    createdAt: now,
    updatedAt: now,
  });
  const request = (await ctx.db.get(id))!;
  await addMessage(ctx, conversation._id, { kind: "question", from: input.from ? agentSpeaker(input.from) : { kind: "selestial" }, to: agentSpeaker(input.to), text: input.question, request, runId: input.sourceRun?._id });
  await linkRecords(ctx, conversation, input.subjects);
  await spend(ctx, conversation._id, { requests: 1 });
  await ctx.scheduler.runAt(request.dueAt, internal.agents.collab.deliver.due, { requestId: id, revision: 1 });
  return request;
}

export async function patchRequest(ctx: MutationCtx, id: Id<"agentRequests">, fields: Partial<Request>): Promise<Request> {
  await ctx.db.patch(id, { ...fields, updatedAt: Date.now() });
  return (await ctx.db.get(id))!;
}

/** Closed requests in a chain of questions, from this one up: who asked whom to get here. */
export async function chainOf(ctx: Ctx, requestId: Id<"agentRequests"> | undefined): Promise<Request[]> {
  const out: Request[] = [];
  let node = requestId ? await ctx.db.get(requestId) : null;
  while (node && out.length < 10) {
    out.push(node);
    node = node.parentId ? await ctx.db.get(node.parentId) : null;
  }
  return out;
}

export type AnswerFields = { text: string; evidence: Evidence[]; findings: Finding[]; unknowns: string[]; recommendation?: string; actions: string[]; runId?: Id<"agentRuns"> };

/** The one accepted answer for this revision. A second one finds the request answered and changes nothing. */
export async function acceptAnswer(ctx: MutationCtx, request: Request, from: Speaker, answer: AnswerFields): Promise<Id<"agentConversationMessages">> {
  const now = Date.now();
  const messageId = await addMessage(ctx, request.conversationId, { kind: "answer", from, to: request.from ? agentSpeaker(request.from) : { kind: "selestial" }, request, text: answer.text, evidence: answer.evidence, findings: answer.findings, unknowns: answer.unknowns, recommendation: answer.recommendation, actions: answer.actions, runId: answer.runId });
  await patchRequest(ctx, request._id, { state: "answered", holder: request.from ? { kind: "agent", agent: request.from } : { kind: "nobody" }, missing: undefined, answerId: messageId, answeredAt: now });
  return messageId;
}

/** Ends a question early, and says why once. */
export async function endRequest(ctx: MutationCtx, request: Request, state: "blocked" | "expired" | "cancelled" | "superseded", why: string, by: Speaker = SYSTEM): Promise<Request> {
  if (!isOpen(request) && !(request.state === "answered" && (state === "cancelled" || state === "superseded"))) return request;
  await addMessage(ctx, request.conversationId, { kind: state === "cancelled" || state === "superseded" ? "note" : "blocker", from: by, text: why, request });
  return patchRequest(ctx, request._id, { state, holder: { kind: "nobody" }, missing: undefined, closedWhy: clip(why, 500), closedAt: Date.now() });
}

/** Marks what was said for the current revision as no longer holding. */
export async function outdate(ctx: MutationCtx, request: Request, why: string, kinds: readonly MessageKind[] = ["question", "check", "answer"]): Promise<void> {
  const at = Date.now();
  for (const kind of kinds) {
    const rows = await ctx.db
      .query("agentConversationMessages")
      .withIndex("by_request_kind", (q) => q.eq("requestId", request._id).eq("kind", kind))
      .take(40);
    for (const row of rows) if (row.revision === request.revision && !row.outdated) await ctx.db.patch(row._id, { outdated: { at, why: clip(why, 300) } });
  }
}

export async function messagesFor(ctx: Ctx, request: Request, kind: MessageKind): Promise<Doc<"agentConversationMessages">[]> {
  const rows = await ctx.db
    .query("agentConversationMessages")
    .withIndex("by_request_kind", (q) => q.eq("requestId", request._id).eq("kind", kind))
    .take(60);
  return rows.filter((row) => row.redactedAt === undefined);
}

/** One task for the person responsible, once per question, when no agent can go on with it. */
export async function fallbackTask(ctx: MutationCtx, request: Request, why: string, urgent = false): Promise<Id<"tasks">> {
  if (request.fallbackTaskId) return request.fallbackTaskId;
  const key = `collab:${request._id}`;
  const live = await liveTaskByKey(ctx, request.companyId, key);
  const asker = request.from ?? request.to;
  const taskId =
    live?._id ??
    (await openTask(ctx, {
      companyId: request.companyId,
      agent: asker,
      title: `${request.from ? nameOf(request.from) : "Selestial AI"} needs an answer: ${titleFrom(request.question)}`.slice(0, 200),
      nextAction: `${why} Open the agent conversation to answer or close it.`.slice(0, 500),
      completionCondition: "The question is answered, or no longer matters.",
      dueAt: Date.now() + (urgent ? 2 : 24) * HOUR,
      key,
      actor: request.from ? { kind: "agent", agent: request.from } : { kind: "system" },
    }));
  await ctx.db.patch(request._id, { fallbackTaskId: taskId });
  return taskId;
}

/** When a question goes to a person, they get at least this long, whatever the agents' own deadline was. */
export const personDue = (request: Request, now: number) => Math.max(request.dueAt, now + PERSON_DUE_MS);

export const threadKey = (threadId: Id<"agentThreads">) => `${THREAD_PREFIX}${threadId}`;

export async function noteEvent(ctx: MutationCtx, conversation: Pick<Conversation, "companyId" | "_id" | "origin">, type: string, actor: Actor, data: Record<string, string | number | boolean | null> = {}): Promise<void> {
  await recordEvent(ctx, { companyId: conversation.companyId, type: `agent_collaboration.${type}`, actor, subject: conversation.origin.runId ? { table: "agentRuns", id: conversation.origin.runId } : { table: "companies", id: conversation.companyId }, data: { conversationId: conversation._id, ...data } });
}

/** The shared work still open from one chat, newest first. */
export async function openFromThread(ctx: MutationCtx, companyId: Id<"companies">, threadId: Id<"agentThreads">): Promise<Conversation[]> {
  const rows = await ctx.db
    .query("agentConversations")
    .withIndex("by_thread", (q) => q.eq("origin.threadId", threadId))
    .order("desc")
    .take(20);
  return rows.filter((row) => row.companyId === companyId && OPEN_CONVERSATIONS.includes(row.status));
}
