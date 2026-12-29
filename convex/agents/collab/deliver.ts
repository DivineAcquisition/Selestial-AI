/**
 * Getting a question to the agent that answers it, and the answer back to the work that asked (docs/agents/collaboration.md,
 * "The way back").
 *
 * An agent that needs an answer stops: its run ends as `waiting_reply`, with nothing charged and no model waiting. What it
 * waits for is a continuation row, written in the same transaction as the question, so an answer that comes before the
 * asker has even stopped finds it. When every answer it needs is in, or the time is up, one fresh run goes on where the
 * asker was: its chat, or the record it worked on.
 *
 *   One delivery     a continuation has a revision. Row and revision name the run it starts (the run's dedup key), so a
 *                    repeated schedule, two answers at once or the sweep below find it already started.
 *   Never a mix      answers are not dropped into a run that happens to be on the same record: that run has its own limits
 *                    and its own person. The delivery waits until the chat or record is free (`afterRun`).
 *   Read again       before a run starts, the person, the objective, the limits and the records under the answer are read
 *                    again. An answer whose schedule changed goes back to be checked; one nobody waits for is kept, and
 *                    starts nothing.
 *   Repair           `sweep` picks up what a crash left between two steps, a bounded batch at a time.
 *
 * What a run then does goes through the same gate as always; nothing here sends, books or approves.
 */
import { v } from "convex/values";

import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../../_generated/server";
import { noticeInApp } from "../../lib/activation/notices";
import { agentVerdict } from "../../lib/billing/access";
import { reachOf } from "../../lib/branches/scope";
import type { EndReason } from "../../lib/executionLifecycle";
import { logEvent } from "../../lib/objectives/engine";
import { objectiveStopReason } from "../../lib/objectives/guard";
import { mayWork } from "../../lib/objectives/lifecycle";
import { liveTaskByKey, openTask, setTaskState } from "../../lib/taskState";
import type { Agent } from "../../lib/statuses";
import { workOf } from "../../lib/workflows/custom/agentStep";
import { wakeRunsFor } from "../../lib/workflows/custom/wake";
import { mayRun } from "../../intelligence/router";
import { threadOfRun } from "../chat/feed";
import { finish } from "../runtime/finish";
import { AUTO_RETRY_MS, closeOpenCalls, retriesItself } from "../runtime/recover";
import { personStopReason } from "../runtime/person";
import { DEFAULT_LIMITS, enqueueAgentRun, PERSON_LIMITS } from "../runtime/runs";
import { ACTIVE_RUN_STATUSES } from "../runtime/schema";
import { runtimeEnabled, stopReason } from "../runtime/settings";
import { withdrawRunProposals } from "../runtime/withdraw";
import { AGAIN_MS } from "./again";
import { actionsOf, checkChanged, checksFor, disagreements, doneBefore, evidenceOf, runSteps } from "./evidence";
import { joinRestrictions } from "./restrictions";
import { OPEN_CONVERSATIONS, type Finding, type Ref, type RunCollab, type Speaker } from "./schema";
import { ANSWER_LIMITS, collaborationOn, collaborationSettings, HOUR, MAX_ATTEMPTS, MAX_DELIVERIES, MAX_RECHECKS } from "./settings";
import {
  acceptAnswer,
  addMessage,
  agentSpeaker,
  budgetReason,
  chainOf,
  continuationsOf,
  dueWithin,
  endRequest,
  fallbackTask,
  keyOf,
  messagesFor,
  nameOf,
  noteEvent,
  openFromThread,
  openRequest,
  outdate,
  patchRequest,
  personDue,
  refresh,
  requestsOf,
  spend,
  subjectOfRun,
  SYSTEM,
  type Continuation,
  type Conversation,
  type Request,
} from "./store";
import { answerGoal, answerLines, clarifyGoal, continueGoal, SUPPORT_WORDS } from "./words";

const MINUTE = 60_000;
/** Waits before another try at an answer, and at a delivery. */
export const RETRY_MS = [MINUTE, 5 * MINUTE, 20 * MINUTE];

type Trying = { runId: Id<"agentRuns"> } | { why: string };

/** Why an agent can't take work for this person now, in words, or null. The checks enqueueAgentRun makes, with a reason. */
export async function whyUnavailable(ctx: MutationCtx, company: Doc<"companies">, agent: Agent, requestedBy: Request["requestedBy"]): Promise<string | null> {
  const verdict = agentVerdict(company, agent);
  if (!verdict.ok && agent !== "prospector") return verdict.message;
  const stop = await stopReason(ctx, company, agent, requestedBy !== undefined);
  if (stop) return `${nameOf(agent)}: ${stop.charAt(0).toLowerCase()}${stop.slice(1)}`;
  if (!(await runtimeEnabled(ctx, company._id, agent, requestedBy !== undefined))) return `${nameOf(agent)} is switched off.`;
  const person = requestedBy ? await personStopReason(ctx, { companyId: company._id, requestedBy }, [agent]) : null;
  if (person) return person;
  const may = agent === "prospector" ? { ok: true as const } : await mayRun(ctx, company._id, agent);
  return may.ok ? null : may.why;
}

const remaining = (conversation: Conversation) => Math.max(50_000, conversation.limits.costMicros - conversation.used.costMicros);

// ── Asking ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Starts the run that answers this revision of the question, at most once per try. When the agent can't take it, the
 * question ends as blocked with the reason, and whoever waits for it is told.
 */
export async function startReceiver(ctx: MutationCtx, given: Request, options: { why?: string; earlier?: string } = {}): Promise<Trying> {
  const request = (await ctx.db.get(given._id))!;
  const conversation = (await ctx.db.get(request.conversationId))!;
  const company = (await ctx.db.get(request.companyId))!;
  // Paused, or switched off for the company: the question keeps its place and starts when that ends (sweep, resume).
  if (conversation.pausedAt !== undefined || !(await collaborationOn(ctx, request.companyId))) return { why: "This is paused." };
  const over = budgetReason(conversation, "run");
  if (over) return blocked(ctx, request, over);
  // A paused or switched-off agent is not started to find that out: whoever asked hears why now.
  const away = await whyUnavailable(ctx, company, request.to, request.requestedBy);
  if (away) return blocked(ctx, request, away);
  const source = request.sourceRunId ? await ctx.db.get(request.sourceRunId) : null;
  const done = request.mode === "delegate" ? await doneFor(ctx, request) : [];
  const goal = answerGoal({ done, request, exchanges: await exchangesOf(ctx, request), why: options.why, earlier: options.earlier, timezone: company.timezone });
  const handoff = request.handoffId ? await ctx.db.get(request.handoffId) : null;
  const started = await enqueueAgentRun(ctx, {
    companyId: request.companyId,
    agent: request.to,
    trigger: { kind: "manual", name: "agent.ask", ...(source ? { ref: { table: "agentRuns", id: source._id } } : {}) },
    entityKey: `request:${request._id}`,
    dedupKey: `request:${request._id}:r${request.revision}:c${request.rounds}:t${request.attempts}`,
    goal,
    ...(source?.untrusted?.length ? { untrusted: source.untrusted } : {}),
    ...(request.requestedBy ? { requestedBy: request.requestedBy } : {}),
    ...(handoff ? { allowedActions: handoff.capabilities } : {}),
    limits: { ...ANSWER_LIMITS, maxCostMicros: Math.min(ANSWER_LIMITS.maxCostMicros, remaining(conversation)) },
    // An objective's own stops hold for a question about it: paused, ended or on a new plan, nothing more is worked out.
    ...((source?.objective ?? conversation.objective) ? { objective: source?.objective ?? conversation.objective } : {}),
    collab: { conversationId: conversation._id, role: "answer", requestId: request._id, revision: request.revision, depth: request.depth, ...(request.mode === "consult" ? { readOnly: true } : {}) },
    restrictions: joinRestrictions(request.restrictions, conversation.restrictions),
    ...(request.subjects.length ? { subjectKey: keyOf(request.subjects[0]) } : {}),
  });
  if (!started) return blocked(ctx, request, `${nameOf(request.to)} can't take work as an agent right now.`);
  if (started.outcome === "started") await spend(ctx, conversation._id, { runs: 1 });
  if (request.runId && request.runId !== started.runId) await unparkRun(ctx, request.runId, "done");
  await patchRequest(ctx, request._id, { runId: started.runId, attempts: request.attempts + 1, state: "working", holder: { kind: "agent", agent: request.to } });
  if (handoff) await ctx.db.patch(handoff._id, { runId: started.runId, status: "accepted", holder: "agent" });
  await refresh(ctx, conversation._id);
  return { runId: started.runId };
}

/** Everything the runs of one question already carried out, whichever try it was. */
export const doneFor = (ctx: MutationCtx, request: Request) => doneBefore(ctx, { companyId: request.companyId, agent: request.to, entityKey: `request:${request._id}`, mine: () => true });

async function exchangesOf(ctx: MutationCtx, request: Request) {
  const asked = await messagesFor(ctx, request, "clarification");
  const replies = await messagesFor(ctx, request, "reply");
  const out = [];
  for (const reply of replies) {
    const question = asked.find((row) => row._id === reply.replyTo);
    const from = reply.from.kind === "agent" ? nameOf(reply.from.agent) : "The person";
    if (question) out.push({ question: question.text, answer: reply.text, from });
  }
  return out;
}

/** Ends the question with the reason, tells whoever waits, and gives a person one task when nobody is there to say it. */
async function blocked(ctx: MutationCtx, request: Request, why: string): Promise<Trying> {
  const ended = await endRequest(ctx, request, "blocked", why);
  const conversation = (await ctx.db.get(request.conversationId))!;
  // In a person's own chat the asker tells them. Work nobody watches gets a task, once.
  if (conversation.audience === "managers" || !request.continuationId) await fallbackTask(ctx, ended, why);
  await settled(ctx, ended);
  await noteEvent(ctx, conversation, "blocked", { kind: "system" }, { to: request.to });
  console.log(JSON.stringify({ event: "collaboration.blocked", companyId: request.companyId, requestId: request._id, to: request.to, attempts: request.attempts }));
  return { why };
}

/** The continuation a run's questions go back to, made with the first one. Several questions asked together share it. */
export async function continuationFor(ctx: MutationCtx, conversation: Conversation, run: Doc<"agentRuns">, request: Request, now = Date.now()): Promise<Continuation> {
  const open = (await continuationsOf(ctx, conversation._id)).find((row) => row.purpose === "answer" && row.originRunId === run._id && row.state === "waiting");
  if (open) {
    await ctx.db.patch(open._id, { waitingOn: [...open.waitingOn, { requestId: request._id, required: request.required }], dueAt: Math.max(open.dueAt, request.dueAt), updatedAt: now });
    await ctx.db.patch(request._id, { continuationId: open._id });
    return (await ctx.db.get(open._id))!;
  }
  const id = await ctx.db.insert("agentContinuations", {
    companyId: conversation.companyId,
    conversationId: conversation._id,
    purpose: "answer",
    agent: run.agent,
    originRunId: run._id,
    entityKey: run.entityKey,
    waitingOn: [{ requestId: request._id, required: request.required }],
    parked: [],
    state: "waiting",
    revision: 1,
    key: `answer:${run._id}`,
    attempts: 0,
    dueAt: request.dueAt,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.patch(request._id, { continuationId: id });
  return (await ctx.db.get(id))!;
}

// ── A missing detail ─────────────────────────────────────────────────────────────────────────────

/** The receiver needs one fact: the question goes back to the asker on the same request, never as a new one. */
export async function needDetail(ctx: MutationCtx, request: Request, run: Doc<"agentRuns">, detail: { question: string; field: string; reason: string }): Promise<void> {
  const messageId = await addMessage(ctx, request.conversationId, { kind: "clarification", from: agentSpeaker(request.to), to: request.from ? agentSpeaker(request.from) : { kind: "selestial" }, request, text: detail.question, runId: run._id });
  const fresh = await patchRequest(ctx, request._id, { state: "needs_information", holder: request.from ? { kind: "agent", agent: request.from } : { kind: "person" }, rounds: request.rounds + 1, attempts: 0, missing: { messageId, ...detail } });
  const origin = request.sourceRunId ? await ctx.db.get(request.sourceRunId) : null;
  // Nobody asked as an agent (Selestial AI did, for a person): the person has the detail.
  if (!request.from || !origin) return askPerson(ctx, fresh, detail.question);
  // The same field a person already answered or was asked is not looked for again.
  if (request.askedPerson.includes(fieldKey(detail.field))) return askPerson(ctx, fresh, detail.question);
  const now = Date.now();
  const id = await ctx.db.insert("agentContinuations", {
    companyId: request.companyId,
    conversationId: request.conversationId,
    purpose: "clarify",
    agent: request.from,
    originRunId: origin._id,
    entityKey: origin.entityKey,
    waitingOn: [{ requestId: request._id, required: true }],
    parked: [],
    state: "ready",
    revision: 1,
    key: `clarify:${request._id}:r${request.revision}:c${fresh.rounds}`,
    attempts: 0,
    dueAt: request.dueAt,
    createdAt: now,
    updatedAt: now,
  });
  await bring(ctx, id, 1);
  await refresh(ctx, request.conversationId);
}

export const fieldKey = (field: string) => field.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 60);

/** Asks the person the work is for, once. Work nobody asked for in a chat asks on the owner's task list. */
export async function askPerson(ctx: MutationCtx, request: Request, question: string): Promise<void> {
  if (!request.missing || request.missing.personAskedAt !== undefined) return;
  const conversation = (await ctx.db.get(request.conversationId))!;
  const now = Date.now();
  const memberId = conversation.audience === "member" ? conversation.memberId : undefined;
  const asker: Speaker = request.from ? agentSpeaker(request.from) : { kind: "selestial" };
  let { messageId } = request.missing;
  // The asker's own words for the person, when it put the question more plainly than the agent did.
  if (request.from && question.trim() !== request.missing.question.trim()) messageId = await addMessage(ctx, request.conversationId, { kind: "clarification", from: asker, ...(memberId ? { to: { kind: "person", memberId } } : {}), request, text: question });
  const dueAt = personDue(request, now);
  const fresh = await patchRequest(ctx, request._id, { holder: { kind: "person", ...(memberId ? { memberId } : {}) }, dueAt, askedPerson: [...request.askedPerson, fieldKey(request.missing.field)].slice(-12), missing: { ...request.missing, messageId, question: question.slice(0, 600), personAskedAt: now, ...(memberId ? { memberId } : {}) } });
  await ctx.scheduler.runAt(dueAt, internal.agents.collab.deliver.due, { requestId: request._id, revision: request.revision });
  if (request.continuationId) {
    const waiting = await ctx.db.get(request.continuationId);
    if (waiting && waiting.state === "waiting") await ctx.db.patch(waiting._id, { dueAt: Math.max(waiting.dueAt, dueAt) });
  }
  if (!memberId) await fallbackTask(ctx, fresh, question);
  else await tellMember(ctx, conversation, memberId, { kind: "needs_information", headline: `${request.from ? nameOf(request.from) : "Selestial AI"} has one question for you`, summary: question, key: `collab.ask:${request._id}:${request.revision}:${request.rounds}` });
  await noteEvent(ctx, conversation, "needs_person", { kind: "system" }, { to: request.to });
  await refresh(ctx, request.conversationId);
}

/** In the app only, to the one person it is private to. Someone who has left is not told, and nobody else is told instead. */
async function tellMember(ctx: MutationCtx, conversation: Conversation, memberId: Id<"members">, notice: { kind: "needs_information" | "task_completed"; headline: string; summary: string; key: string }): Promise<void> {
  const member = await ctx.db.get(memberId);
  if (!member || member.companyId !== conversation.companyId || member.status !== "active") return;
  await noticeInApp(ctx, { companyId: conversation.companyId, ...notice, only: [memberId], target: { table: "agentConversations", id: conversation._id, label: "Open the agent conversation", href: `/app/agents/conversations?open=${conversation._id}` } });
}

/** The missing fact is here, from a record or a person: the receiver goes on with the same question. */
export async function detailGiven(ctx: MutationCtx, request: Request, from: Speaker, text: string, extra: { evidence?: Parameters<typeof addMessage>[2]["evidence"]; runId?: Id<"agentRuns"> } = {}): Promise<Trying> {
  await addMessage(ctx, request.conversationId, { kind: "reply", from, to: agentSpeaker(request.to), request, text, replyTo: request.missing?.messageId, evidence: extra.evidence, runId: extra.runId });
  const now = Date.now();
  if (request.fallbackTaskId) await closeFallback(ctx, request, "Answered.");
  const fresh = await patchRequest(ctx, request._id, { state: "working", holder: { kind: "agent", agent: request.to }, missing: undefined, attempts: 0, dueAt: dueWithin(now, Math.max(request.dueAt, now + 2 * HOUR)) });
  await ctx.scheduler.runAt(fresh.dueAt, internal.agents.collab.deliver.due, { requestId: request._id, revision: request.revision });
  // Whatever still waits to be asked about it no longer has to.
  for (const row of await continuationsOf(ctx, request.conversationId)) if (row.purpose === "clarify" && row.waitingOn[0]?.requestId === request._id && (row.state === "ready" || row.state === "waiting")) await ctx.db.patch(row._id, { state: "cancelled", updatedAt: now, why: "The detail came another way." });
  return startReceiver(ctx, fresh);
}

export async function closeFallback(ctx: MutationCtx, request: Request, outcome: string): Promise<void> {
  const task = request.fallbackTaskId ? await ctx.db.get(request.fallbackTaskId) : null;
  if (task && task.status !== "done" && task.status !== "cancelled") await setTaskState(ctx, task, "done", { outcome, closedAt: Date.now() }, { kind: "system" });
}

// ── An answer ────────────────────────────────────────────────────────────────────────────────────

/** A question was answered or ended: what waits for it goes on once every answer it needs is settled. */
export async function settled(ctx: MutationCtx, request: Request): Promise<void> {
  const continuation = request.continuationId ? await ctx.db.get(request.continuationId) : null;
  if (continuation && continuation.state === "waiting") {
    const rows = await Promise.all(continuation.waitingOn.map(async (row) => ({ ...row, request: await ctx.db.get(row.requestId) })));
    const needed = rows.some((row) => row.required) ? rows.filter((row) => row.required) : rows;
    if (needed.every((row) => !row.request || !openRequest(row.request))) await makeReady(ctx, continuation);
  }
  await refresh(ctx, request.conversationId);
}

/** Schedules a delivery, and a second look in case it is turned away (again.ts). Delivered twice is delivered once: `deliver` checks. */
async function bring(ctx: MutationCtx, continuationId: Id<"agentContinuations">, revision: number, delayMs = 0): Promise<void> {
  await ctx.scheduler.runAfter(delayMs, internal.agents.collab.deliver.deliver, { continuationId, revision });
  await ctx.scheduler.runAfter(delayMs + AGAIN_MS, internal.agents.collab.again.look, { continuationId, revision });
}

async function makeReady(ctx: MutationCtx, continuation: Continuation, delayMs = 0): Promise<void> {
  const now = Date.now();
  await ctx.db.patch(continuation._id, { state: "ready", nextTryAt: now + delayMs, updatedAt: now });
  await bring(ctx, continuation._id, continuation.revision, delayMs);
}

/**
 * The question, or something under its answer, changed. The same request goes on as a new revision: the old answer is kept
 * and marked as no longer holding, a run still working on it stops, and an answer already on its way is taken back.
 */
export async function revise(ctx: MutationCtx, request: Request, change: { question?: string; constraints?: string[]; why: string; by: Speaker; recheck?: boolean; dueAt?: number }): Promise<Trying> {
  const earlier = request.answerId ? await ctx.db.get(request.answerId) : null;
  await outdate(ctx, request, change.why, change.question ? ["question", "check", "answer"] : ["check", "answer"]);
  const now = Date.now();
  const oldRun = request.runId;
  const dueAt = dueWithin(now, change.dueAt ?? Math.max(request.dueAt, now + 2 * HOUR));
  const fresh = await patchRequest(ctx, request._id, {
    revision: request.revision + 1,
    state: "working",
    holder: { kind: "agent", agent: request.to },
    ...(change.question ? { question: change.question.slice(0, 2000) } : {}),
    ...(change.constraints ? { constraints: change.constraints.slice(0, 8) } : {}),
    attempts: 0,
    ...(change.recheck ? { rechecks: request.rechecks + 1 } : { rechecks: 0 }),
    missing: undefined,
    answerId: undefined,
    answeredAt: undefined,
    closedAt: undefined,
    closedWhy: undefined,
    runId: undefined,
    dueAt,
  });
  await addMessage(ctx, request.conversationId, { kind: change.question ? "question" : "note", from: change.by, to: agentSpeaker(request.to), request: fresh, text: change.question ?? change.why });
  await stopRun(ctx, oldRun, "The question changed, so this answer is no longer needed.");
  const continuation = request.continuationId ? await ctx.db.get(request.continuationId) : null;
  if (continuation && !["cancelled", "suppressed"].includes(continuation.state)) {
    // A run already going on with the old answer stops before it says it.
    if (continuation.runId && (continuation.state === "scheduled" || continuation.state === "consumed")) await stopRun(ctx, continuation.runId, "The answer this was based on changed, so it starts again with the new one.");
    await ctx.db.patch(continuation._id, { state: "waiting", revision: continuation.revision + 1, attempts: 0, runId: undefined, consumedAt: undefined, nextTryAt: undefined, dueAt: Math.max(continuation.dueAt, dueAt), updatedAt: now });
  }
  await ctx.scheduler.runAt(dueAt, internal.agents.collab.deliver.due, { requestId: request._id, revision: fresh.revision });
  return startReceiver(ctx, fresh, { why: change.why, ...(earlier && !change.question ? { earlier: earlier.text } : {}) });
}

/** Stops one run of shared work, and withdraws what it proposed. What it already did stays done. */
export async function stopRun(ctx: MutationCtx, runId: Id<"agentRuns"> | undefined, words: string): Promise<void> {
  const run = runId ? await ctx.db.get(runId) : null;
  if (!run) return;
  if (ACTIVE_RUN_STATUSES.includes(run.status)) {
    await finish(ctx, run, "stopped", words, "cancelled");
    await withdrawRunProposals(ctx, run, null, `Withdrawn: ${words}`);
  } else if (run.status === "waiting_reply") await unparkRun(ctx, run._id, "stopped", words);
}

async function unparkRun(ctx: MutationCtx, runId: Id<"agentRuns">, to: "done" | "stopped", words?: string): Promise<void> {
  const run = await ctx.db.get(runId);
  if (run?.status !== "waiting_reply") return;
  await ctx.db.patch(runId, to === "done" ? { status: "done" } : { status: "stopped", endReason: "cancelled", error: (words ?? "Stopped.").slice(0, 2000) });
  // A company's own workflow may be waiting for this work (lib/workflows/custom/agentStep.ts).
  await wakeRunsFor(ctx, run.companyId, [runId]);
}

async function unparkAll(ctx: MutationCtx, continuation: Continuation, to: "done" | "stopped", words?: string): Promise<void> {
  for (const runId of continuation.parked) await unparkRun(ctx, runId, to, words);
}

// ── Stopping to wait (runtime/loop.ts) ───────────────────────────────────────────────────────────

/**
 * Whether a run that finished talking is really waiting for something, and what for. Called before the run would end as
 * done. Its own row says it waits (`parked`), so the wait survives a restart and is undone from there.
 */
export async function waitsFor(ctx: MutationCtx, run: Doc<"agentRuns">): Promise<{ words: string } | null> {
  const collab = run.collab;
  if (!collab) return null;
  if (collab.role === "answer") {
    const request = collab.requestId ? await ctx.db.get(collab.requestId) : null;
    return request && request.runId === run._id && request.state === "needs_information" ? { words: "Waiting for a missing detail." } : null;
  }
  const rows = await continuationsOf(ctx, collab.conversationId);
  const continuation = rows.find((row) => row.purpose === "answer" && row.entityKey === run.entityKey && row.agent === run.agent && (row.state === "waiting" || row.state === "ready"));
  if (!continuation) return null;
  if (!continuation.parked.includes(run._id)) await ctx.db.patch(continuation._id, { parked: [...continuation.parked, run._id].slice(-12), updatedAt: Date.now() });
  const owed = [];
  for (const row of continuation.waitingOn) {
    const request = await ctx.db.get(row.requestId);
    if (request && openRequest(request)) owed.push(request.holder.kind === "person" ? "your answer" : nameOf(request.to));
  }
  return { words: owed.length ? `Waiting for ${[...new Set(owed)].join(" and ")}.` : "The answer is here. Going on in a moment." };
}

/** An answer that waits for a person's decision in Approvals, and goes on after it. */
export async function noteApprovalWait(ctx: MutationCtx, run: Doc<"agentRuns">, waiting: boolean): Promise<void> {
  if (!run.collab) return;
  // The asker's own proposal: the shared work says a person decides next.
  if (run.collab.role !== "answer" || !run.collab.requestId) return refresh(ctx, run.collab.conversationId);
  const request = await ctx.db.get(run.collab.requestId);
  if (!request || request.runId !== run._id || request.revision !== run.collab.revision) return;
  if (waiting && request.state === "working") await patchRequest(ctx, request._id, { state: "awaiting_approval", holder: { kind: "person" } });
  else if (!waiting && request.state === "awaiting_approval") await patchRequest(ctx, request._id, { state: "working", holder: { kind: "agent", agent: request.to } });
  else return;
  await refresh(ctx, request.conversationId);
}

// ── A run ended (runtime/loop.ts finish) ─────────────────────────────────────────────────────────

export type Ended = "done" | "failed" | "stopped" | "waiting_reply";

/** Every end of every run comes through here: what it owed is settled, and what waited for its chat or record goes on. */
export async function afterRun(ctx: MutationCtx, run: Doc<"agentRuns">, status: Ended, words: string, reason?: EndReason): Promise<void> {
  const collab = run.collab;
  const conversation = collab ? await ctx.db.get(collab.conversationId) : null;
  // Cancelled: everything it had is closed already, and says so once.
  if (collab && conversation && conversation.status !== "cancelled") {
    if (collab.role === "answer") await answererEnded(ctx, run, collab, status, words, reason);
    else if (collab.role === "continue") await continuationEnded(ctx, run, collab, status, words, reason);
    else if (collab.role === "clarify") await clarifierEnded(ctx, run, collab, status);
    else if (status === "stopped" && reason === "cancelled") await askerStopped(ctx, run, collab, words);
    else if (status === "done") await askerFinished(ctx, run, conversation, words);
    await refresh(ctx, collab.conversationId);
  }
  if (status === "failed" && (reason === "provider" || reason === "interrupted")) await keepAnswer(ctx, run);
  // A company's own workflow may be waiting for this work (lib/workflows/custom/agentStep.ts).
  await wakeRunsFor(ctx, run.companyId, [run._id]);
  const next = await ctx.db
    .query("agentContinuations")
    .withIndex("by_company_entity_state", (q) => q.eq("companyId", run.companyId).eq("agent", run.agent).eq("entityKey", run.entityKey).eq("state", "ready"))
    .first();
  if (next) await bring(ctx, next._id, next.revision);
}

/** The question that waits for this person in this chat, when what they wrote for this run came after it was asked. */
async function answerIn(ctx: MutationCtx, run: Doc<"agentRuns">): Promise<Request | null> {
  const threadId = threadOfRun(run);
  if (!threadId || !(await collaborationOn(ctx, run.companyId))) return null;
  const said = await ctx.db
    .query("agentThreadMessages")
    .withIndex("by_thread_run", (q) => q.eq("threadId", threadId).eq("runId", run._id))
    .take(20);
  const at = Math.max(0, ...said.filter((row) => row.role === "user" && row.via === undefined).map((row) => row.createdAt));
  if (!at) return null;
  for (const conversation of await openFromThread(ctx, run.companyId, threadId)) {
    if (conversation.pausedAt !== undefined) continue;
    for (const request of await requestsOf(ctx, conversation._id)) if (request.state === "needs_information" && request.holder.kind === "person" && (request.missing?.personAskedAt ?? Infinity) <= at) return request;
  }
  return null;
}

/**
 * The model was down just as a person answered: their words are in a run that failed. They have answered, so it isn't theirs to
 * notice and say again. The same run goes on in a minute, with their words in it, a bounded number of times.
 */
async function keepAnswer(ctx: MutationCtx, run: Doc<"agentRuns">): Promise<void> {
  const tried = run.autoRetries ?? 0;
  if (tried < RETRY_MS.length && (await answerIn(ctx, run))) await ctx.scheduler.runAfter(RETRY_MS[tried]!, internal.agents.collab.deliver.resumeAnswer, { runId: run._id, attempt: tried });
}

export const resumeAnswer = internalMutation({
  args: { runId: v.id("agentRuns"), attempt: v.number() },
  handler: async (ctx, args): Promise<"resumed" | "left"> => {
    const run = await ctx.db.get(args.runId);
    // Answered another way since (on the question's card, in a new message), stopped, or resumed already.
    if (!run || run.status !== "failed" || (run.autoRetries ?? 0) !== args.attempt || !(await answerIn(ctx, run))) return "left";
    const newer = await ctx.db
      .query("agentRuns")
      .withIndex("by_company_agent_entity", (q) => q.eq("companyId", run.companyId).eq("agent", run.agent).eq("entityKey", run.entityKey))
      .order("desc")
      .take(20);
    if (newer.some((row) => row._id !== run._id && (ACTIVE_RUN_STATUSES.includes(row.status) || row.createdAt > run.createdAt))) return "left";
    const now = Date.now();
    await ctx.db.patch(run._id, { status: "queued", transcript: await closeOpenCalls(ctx, run), error: undefined, endReason: undefined, finishedAt: undefined, dueAt: now, autoRetries: args.attempt + 1 });
    await ctx.scheduler.runAfter(0, internal.agents.runtime.loop.run, { runId: run._id });
    return "resumed";
  },
});

/** The run that should have answered ended. Its own log says what it found; a failure is tried again a bounded number of times. */
async function answererEnded(ctx: MutationCtx, run: Doc<"agentRuns">, collab: RunCollab, status: Ended, words: string, reason?: EndReason): Promise<void> {
  const request = collab.requestId ? await ctx.db.get(collab.requestId) : null;
  if (!request || request.runId !== run._id || request.revision !== collab.revision || (request.state !== "working" && request.state !== "awaiting_approval")) return;
  const conversation = (await ctx.db.get(request.conversationId))!;
  if (conversation.pausedAt !== undefined || !(await collaborationOn(ctx, request.companyId))) {
    // It keeps its place: the pause ended the run, not the question.
    await patchRequest(ctx, request._id, { state: "working", holder: { kind: "agent", agent: request.to }, runId: undefined });
    return;
  }
  if (status === "done") {
    const steps = await runSteps(ctx, run);
    const evidence = evidenceOf(steps);
    // Its closing words are taken as the answer only when it looked something up; the log says what.
    if (evidence.length && words.trim().length > 20) {
      const fresh = (await ctx.db.get(request._id))!;
      await acceptAnswer(ctx, fresh, agentSpeaker(request.to), { text: words, evidence, findings: [], unknowns: [], actions: actionsOf(steps), runId: run._id });
      await settled(ctx, (await ctx.db.get(request._id))!);
      return;
    }
  }
  // The runtime goes on with this very run in a few minutes, so a second one isn't started beside it.
  if (status === "failed" && retriesItself(run, reason)) return;
  const again = status === "done" || reason === "provider" || reason === "interrupted";
  if (again && request.attempts < MAX_ATTEMPTS) {
    await patchRequest(ctx, request._id, { state: "working", holder: { kind: "agent", agent: request.to }, runId: undefined });
    await ctx.scheduler.runAfter(RETRY_MS[Math.min(request.attempts, RETRY_MS.length) - 1] ?? MINUTE, internal.agents.collab.deliver.restart, { requestId: request._id, revision: request.revision, attempt: request.attempts });
    return;
  }
  await blocked(ctx, request, status === "done" ? `${nameOf(request.to)} finished without an answer.` : `${nameOf(request.to)} couldn't finish: ${words.slice(0, 300)}`);
}

/** The asker looked for its own missing detail and neither found it nor asked: the person is asked, so it can't be lost. */
async function clarifierEnded(ctx: MutationCtx, run: Doc<"agentRuns">, collab: RunCollab, status: Ended): Promise<void> {
  const request = collab.requestId ? await ctx.db.get(collab.requestId) : null;
  if (!request || request.revision !== collab.revision) return;
  for (const row of await continuationsOf(ctx, request.conversationId)) if (row.purpose === "clarify" && row.runId === run._id && row.state !== "consumed") await ctx.db.patch(row._id, { state: "consumed", consumedAt: Date.now(), updatedAt: Date.now() });
  if (request.state !== "needs_information" || request.holder.kind !== "agent" || status === "waiting_reply" && request.missing?.personAskedAt !== undefined) return;
  await askPerson(ctx, request, request.missing!.question);
}

/** The asker ended without waiting: its question couldn't even be asked, and it has told the person so in the chat. */
async function askerFinished(ctx: MutationCtx, run: Doc<"agentRuns">, conversation: Conversation, words: string): Promise<void> {
  if (conversation.audience !== "member" || conversation.outcome !== undefined || conversation.origin.runId !== run._id) return;
  const open = (await requestsOf(ctx, conversation._id)).some(openRequest) || (await continuationsOf(ctx, conversation._id)).some((row) => ["waiting", "ready", "scheduled"].includes(row.state));
  if (!open) await ctx.db.patch(conversation._id, { outcome: words.slice(0, 2000) });
}

/** A person stopped the work that asked: what it still waits for is no longer wanted. */
async function askerStopped(ctx: MutationCtx, run: Doc<"agentRuns">, collab: RunCollab, words: string): Promise<void> {
  const mine = (await continuationsOf(ctx, collab.conversationId)).filter((row) => row.originRunId === run._id && (row.state === "waiting" || row.state === "ready"));
  for (const row of mine) await cancelContinuation(ctx, row, words);
}

async function cancelContinuation(ctx: MutationCtx, continuation: Continuation, words: string, by: Speaker = SYSTEM): Promise<void> {
  for (const row of continuation.waitingOn) {
    const request = await ctx.db.get(row.requestId);
    if (!request || !openRequest(request)) continue;
    const ended = await endRequest(ctx, request, "cancelled", words, by);
    await stopRun(ctx, ended.runId, words);
    if (ended.fallbackTaskId) await closeFallback(ctx, ended, "No longer needed.");
  }
  await ctx.db.patch(continuation._id, { state: "cancelled", why: words.slice(0, 300), updatedAt: Date.now() });
  await unparkAll(ctx, continuation, "stopped", words);
}

/** The run that went on with the answers ended: what it said is how the shared work ended, or it is tried again. */
async function continuationEnded(ctx: MutationCtx, run: Doc<"agentRuns">, collab: RunCollab, status: Ended, words: string, reason?: EndReason): Promise<void> {
  const continuation = collab.continuationId ? await ctx.db.get(collab.continuationId) : null;
  if (!continuation || continuation.runId !== run._id) return;
  // It asked something further and waits again: its own continuation has that.
  if (status === "waiting_reply") return;
  const now = Date.now();
  if (status === "failed" && (reason === "provider" || reason === "interrupted") && continuation.attempts < MAX_DELIVERIES) {
    await ctx.db.patch(continuation._id, { runId: undefined, consumedAt: undefined });
    await makeReady(ctx, (await ctx.db.get(continuation._id))!, RETRY_MS[Math.min(continuation.attempts, RETRY_MS.length) - 1] ?? MINUTE);
    return;
  }
  await ctx.db.patch(continuation._id, { state: "consumed", consumedAt: continuation.consumedAt ?? now, updatedAt: now });
  const requests = (await Promise.all(continuation.waitingOn.map((row) => ctx.db.get(row.requestId)))).filter((row): row is Request => row !== null);
  const conversation = (await ctx.db.get(collab.conversationId))!;
  if (status === "done") {
    for (const request of requests) if (request.state === "answered") await patchRequest(ctx, request._id, { state: "resolved", holder: { kind: "nobody" }, closedAt: now });
    await addMessage(ctx, conversation._id, { kind: "resolution", from: agentSpeaker(run.agent), ...(conversation.memberId ? { to: { kind: "person", memberId: conversation.memberId } } : {}), text: words, runId: run._id, actions: actionsOf(await runSteps(ctx, run)), key: `resolution:${run._id}` });
    await ctx.db.patch(conversation._id, { outcome: words.slice(0, 2000) });
    await endWatches(ctx, conversation._id, "The work it was for ended.");
    await noteEvent(ctx, conversation, "resolved", { kind: "agent", agent: run.agent });
    if (conversation.memberId && (await collaborationSettings(ctx, conversation.companyId))?.notify === "updates") await tellMember(ctx, conversation, conversation.memberId, { kind: "task_completed", headline: `${nameOf(run.agent)} finished with the other agents`, summary: words.slice(0, 300), key: `collab.done:${run._id}` });
    return;
  }
  const by = reason === "cancelled" ? "was stopped" : "couldn't finish";
  await addMessage(ctx, conversation._id, { kind: "blocker", from: SYSTEM, text: `The answers are kept here. ${nameOf(run.agent)} ${by} before writing them up: ${words.slice(0, 300)}`, key: `ended:${run._id}` });
  if (reason === "cancelled") await ctx.db.patch(conversation._id, { outcome: "Stopped before it was written up. The answers are kept here." });
  else if (requests[0] && conversation.audience === "managers") await fallbackTask(ctx, requests[0], `${nameOf(run.agent)} has the answers but couldn't finish.`);
}

async function endWatches(ctx: MutationCtx, conversationId: Id<"agentConversations">, why: string): Promise<void> {
  const rows = await ctx.db
    .query("agentSubscriptions")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId).eq("status", "active"))
    .take(50);
  for (const row of rows) if (row.requestId !== undefined) await ctx.db.patch(row._id, { status: "done", endedWhy: why, pending: undefined });
}

// ── Delivery ─────────────────────────────────────────────────────────────────────────────────────

/** Why nobody waits for this answer any more, or null. Read from the records now. */
async function originGone(ctx: MutationCtx, continuation: Continuation, origin: Doc<"agentRuns"> | null): Promise<string | null> {
  if (!origin) return "The work this was for is gone.";
  if (origin.status === "stopped" && origin.endReason === "cancelled") return "The work this was for was stopped.";
  const threadId = threadOfRun({ entityKey: continuation.entityKey });
  if (threadId) {
    const thread = await ctx.db.get(threadId);
    if (!thread || thread.companyId !== continuation.companyId) return "The chat this was asked in was deleted.";
  }
  const person = await personStopReason(ctx, origin, [origin.agent]);
  if (person) return person;
  if (origin.requestedBy) {
    const member = await ctx.db.get(origin.requestedBy.memberId);
    if (member && reachOf(ctx.db, member) !== null) return "The person who asked no longer has access to the whole company, so nothing more is done for them.";
  }
  return objectiveStopReason(ctx, origin);
}

export const deliver = internalMutation({
  args: { continuationId: v.id("agentContinuations"), revision: v.number() },
  handler: async (ctx, args): Promise<"started" | "left" | "waiting" | "suppressed" | "rechecking"> => {
    const now = Date.now();
    const continuation = await ctx.db.get(args.continuationId);
    if (!continuation || continuation.state !== "ready" || continuation.revision !== args.revision) return "left";
    if (continuation.nextTryAt !== undefined && now < continuation.nextTryAt - 1000) return "left";
    const conversation = await ctx.db.get(continuation.conversationId);
    if (!conversation) return "left";
    if (conversation.status === "cancelled") return (await ctx.db.patch(continuation._id, { state: "cancelled", updatedAt: now }), "suppressed");
    // Paused, or off for the company: it stays ready, and goes on when that ends.
    if (conversation.pausedAt !== undefined || !(await collaborationOn(ctx, continuation.companyId))) return "waiting";
    const requests: Request[] = [];
    for (const row of continuation.waitingOn) {
      const request = await ctx.db.get(row.requestId);
      if (request) requests.push(request);
    }
    if (!continuation.agent) return (await planMoved(ctx, conversation, continuation)) || (await recheckAnswers(ctx, continuation, requests, now)) ? "rechecking" : combined(ctx, continuation, conversation, requests);

    const origin = continuation.originRunId ? await ctx.db.get(continuation.originRunId) : null;
    const gone = await originGone(ctx, continuation, origin);
    if (gone || !origin) {
      await ctx.db.patch(continuation._id, { state: "suppressed", why: gone ?? undefined, updatedAt: now });
      await addMessage(ctx, conversation._id, { kind: "note", from: SYSTEM, text: `${gone} The answer is kept here and nothing was started.`, key: `gone:${continuation._id}` });
      await unparkAll(ctx, continuation, "stopped", gone ?? "The work ended.");
      await ctx.db.patch(conversation._id, { outcome: conversation.outcome ?? gone ?? undefined });
      await refresh(ctx, conversation._id);
      return "suppressed";
    }
    if (continuation.purpose === "clarify") {
      const request = requests[0];
      if (!request || request.state !== "needs_information" || request.holder.kind !== "agent") return (await ctx.db.patch(continuation._id, { state: "cancelled", updatedAt: now }), "suppressed");
    } else if (await recheckAnswers(ctx, continuation, requests, now)) return "rechecking";

    // The chat or record is busy: this waits for it to be free (afterRun), and never joins that run's own work.
    if (await busy(ctx, continuation)) return "waiting";
    const over = budgetReason(conversation, "run");
    const company = (await ctx.db.get(continuation.companyId))!;
    const why = over ?? (await whyUnavailable(ctx, company, continuation.agent, origin.requestedBy));
    const started = why
      ? null
      : await enqueueAgentRun(ctx, {
          companyId: continuation.companyId,
          agent: continuation.agent,
          trigger: { kind: "resume", name: continuation.purpose === "clarify" ? "agent.clarify" : "agent.reply", ref: { table: "agentRuns", id: origin._id } },
          entityKey: continuation.entityKey,
          dedupKey: `continue:${continuation._id}:r${continuation.revision}:t${continuation.attempts}`,
          goal: await goalOf(ctx, continuation, conversation, requests, origin, company, now),
          ...(origin.untrusted?.length ? { untrusted: origin.untrusted } : {}),
          ...(origin.requestedBy ? { requestedBy: origin.requestedBy } : {}),
          ...(origin.allowedActions ? { allowedActions: origin.allowedActions } : {}),
          ...(origin.objective ? { objective: origin.objective } : {}),
          limits: { ...(origin.requestedBy ? PERSON_LIMITS : DEFAULT_LIMITS), maxCostMicros: Math.min(origin.requestedBy ? PERSON_LIMITS.maxCostMicros : DEFAULT_LIMITS.maxCostMicros, remaining(conversation)) },
          collab: {
            conversationId: conversation._id,
            role: continuation.purpose === "clarify" ? "clarify" : "continue",
            continuationId: continuation._id,
            ...(continuation.purpose === "clarify" ? { requestId: requests[0]._id, revision: requests[0].revision } : {}),
            depth: origin.collab?.depth ?? 0,
            ...(origin.collab?.readOnly ? { readOnly: true } : {}),
          },
          restrictions: joinRestrictions(origin.restrictions, conversation.restrictions),
          ...(origin.subjectKey ? { subjectKey: origin.subjectKey } : {}),
        });
    if (!started) {
      if (over || continuation.attempts + 1 >= MAX_DELIVERIES) return undeliverable(ctx, continuation, conversation, requests, why ?? "It couldn't be started.");
      const wait = RETRY_MS[Math.min(continuation.attempts, RETRY_MS.length - 1)];
      await ctx.db.patch(continuation._id, { attempts: continuation.attempts + 1, nextTryAt: now + wait, why: why ?? undefined, updatedAt: now });
      await bring(ctx, continuation._id, continuation.revision, wait);
      return "waiting";
    }
    await ctx.db.patch(continuation._id, { state: "scheduled", runId: started.runId, attempts: continuation.attempts + 1, nextTryAt: undefined, why: undefined, updatedAt: now });
    if (started.outcome === "started") {
      await spend(ctx, conversation._id, { runs: 1 });
      await postInChat(ctx, continuation, conversation, requests, started.runId, now);
    } else console.log(JSON.stringify({ event: "collaboration.duplicate_delivery", companyId: continuation.companyId, continuationId: continuation._id, revision: continuation.revision }));
    await refresh(ctx, conversation._id);
    return "started";
  },
});

async function busy(ctx: MutationCtx, continuation: Continuation): Promise<boolean> {
  const rows = await ctx.db
    .query("agentRuns")
    .withIndex("by_company_agent_entity", (q) => q.eq("companyId", continuation.companyId).eq("agent", continuation.agent!).eq("entityKey", continuation.entityKey))
    .order("desc")
    .take(5);
  return rows.some((row) => ACTIVE_RUN_STATUSES.includes(row.status));
}

/** Reads what an answer rests on again. One that no longer holds goes back to its agent, a bounded number of times. */
async function recheckAnswers(ctx: MutationCtx, continuation: Continuation, requests: Request[], now: number): Promise<boolean> {
  const company = (await ctx.db.get(continuation.companyId))!;
  let again = false;
  for (const request of requests) {
    if (request.state !== "answered") continue;
    for (const { check, id } of await checksFor(ctx, request)) {
      const changed = await checkChanged(ctx, company, check, now);
      if (!changed) continue;
      const why = `The schedule changed after ${nameOf(request.to)} checked it. ${changed.words}`;
      if (request.rechecks < MAX_RECHECKS) {
        await revise(ctx, request, { why, by: SYSTEM, recheck: true });
        again = true;
        break;
      }
      // It keeps changing: the answer is given with the newest reading beside it, and said to be out of date.
      await ctx.db.patch(id, { outdated: { at: now, why: why.slice(0, 300) } });
      if (request.answerId) await ctx.db.patch(request.answerId, { outdated: { at: now, why: why.slice(0, 300) } });
      await addMessage(ctx, request.conversationId, { kind: "check", from: SYSTEM, request, text: why, check: changed.check });
    }
  }
  return again;
}

async function goalOf(ctx: MutationCtx, continuation: Continuation, conversation: Conversation, requests: Request[], origin: Doc<"agentRuns">, company: Doc<"companies">, now: number): Promise<string> {
  if (continuation.purpose === "clarify") return clarifyGoal({ request: requests[0], person: conversation.audience === "member" });
  const rows: string[] = [];
  const answers = [];
  const missing: string[] = [];
  for (const request of requests) {
    const answer = request.answerId ? await ctx.db.get(request.answerId) : null;
    const checks = (await checksFor(ctx, request)).map((row) => row.check);
    rows.push(answerLines({ request, answer }, checks, company.timezone, now));
    if (answer) answers.push({ from: nameOf(request.to), findings: answer.findings ?? [] });
    else missing.push(nameOf(request.to));
  }
  const notes = [];
  for (const row of await notesOf(ctx, conversation, origin.createdAt)) notes.push(row);
  const threadId = threadOfRun(origin);
  const person = conversation.memberId ? ((await ctx.db.get(conversation.memberId))?.name ?? null) : null;
  // What it did before it stopped to wait, and in any try at going on that failed: the fresh run does none of it again.
  const done = await doneBefore(ctx, { companyId: company._id, agent: origin.agent, entityKey: continuation.entityKey, mine: (run) => run._id === origin._id || continuation.parked.includes(run._id) || run.collab?.continuationId === continuation._id });
  return continueGoal({ done, asked: await askedWords(ctx, origin, conversation, threadId), person, rows, disagreements: disagreements(answers), restrictions: joinRestrictions(origin.restrictions, conversation.restrictions), missing, audience: threadId ? "chat" : "record", notes });
}

/** What a person added to the shared work while it was going on. */
async function notesOf(ctx: MutationCtx, conversation: Conversation, since: number): Promise<string[]> {
  const rows = await ctx.db
    .query("agentConversationMessages")
    .withIndex("by_conversation_seq", (q) => q.eq("conversationId", conversation._id))
    .order("desc")
    .take(40);
  return rows.filter((row) => row.kind === "instruction" && row.at >= since && !row.redactedAt).reverse().map((row) => `They added: <said by="the person">${row.text}</said>`);
}

/**
 * The person's own request in the chat, in their words: what every answer here is finally for. Only what they wrote for
 * this work, with their later answers and changes to it; something else they asked meanwhile was answered on its own.
 */
async function askedWords(ctx: MutationCtx, origin: Doc<"agentRuns">, conversation: Conversation, threadId: Id<"agentThreads"> | null): Promise<string | null> {
  if (!threadId) return origin.goal.slice(0, 1500);
  const rows = await ctx.db
    .query("agentThreadMessages")
    .withIndex("by_thread_created", (q) => q.eq("threadId", threadId))
    .order("desc")
    .take(40);
  const out: string[] = [];
  for (const row of rows.reverse()) {
    if (row.role !== "user" || !row.runId) continue;
    const run = row.runId === origin._id ? origin : await ctx.db.get(row.runId);
    if (run && (run._id === origin._id || run.collab?.conversationId === conversation._id)) out.push(row.text);
  }
  return out.join("\n").slice(0, 3000) || null;
}

/** Where the work goes on in the chat: one line from Selestial with the run under it. Never a message the person didn't write. */
async function postInChat(ctx: MutationCtx, continuation: Continuation, conversation: Conversation, requests: Request[], runId: Id<"agentRuns">, now: number): Promise<void> {
  const threadId = threadOfRun({ entityKey: continuation.entityKey });
  const thread = threadId ? await ctx.db.get(threadId) : null;
  if (!thread || thread.companyId !== continuation.companyId) return;
  const said = await ctx.db
    .query("agentThreadMessages")
    .withIndex("by_thread_run", (q) => q.eq("threadId", thread._id).eq("runId", runId))
    .first();
  if (said) return;
  const names = [...new Set(requests.map((row) => nameOf(row.to)))];
  const answered = requests.filter((row) => row.state === "answered");
  const text = continuation.purpose === "clarify" ? `${names[0]} needs one more detail.` : answered.length ? `${[...new Set(answered.map((row) => nameOf(row.to)))].join(" and ")} answered.` : `${names.join(" and ")} couldn't answer.`;
  await ctx.db.insert("agentThreadMessages", { companyId: continuation.companyId, threadId: thread._id, role: "agent", text, runId, collabId: conversation._id, createdAt: now });
  await ctx.db.patch(thread._id, { lastAt: now });
}

async function undeliverable(ctx: MutationCtx, continuation: Continuation, conversation: Conversation, requests: Request[], why: string): Promise<"suppressed"> {
  await ctx.db.patch(continuation._id, { state: "blocked", why: why.slice(0, 300), updatedAt: Date.now() });
  await addMessage(ctx, conversation._id, { kind: "blocker", from: SYSTEM, text: `The answer is kept here, but ${nameOf(continuation.agent!)} can't go on with it: ${why}`, key: `undeliverable:${continuation._id}:${continuation.revision}` });
  if (requests[0]) await fallbackTask(ctx, requests[0], `The answer is ready, but ${nameOf(continuation.agent!)} can't go on: ${why}`);
  await unparkAll(ctx, continuation, "stopped", why);
  await refresh(ctx, conversation._id);
  console.log(JSON.stringify({ event: "collaboration.undeliverable", companyId: continuation.companyId, continuationId: continuation._id, attempts: continuation.attempts }));
  return "suppressed";
}

/**
 * Several agents answered Selestial AI's question. The answers are put together from the records, with no model: what each
 * said and what it rests on, what nobody answered, where they disagree, and that a person decides next. Once per revision.
 */
async function combined(ctx: MutationCtx, continuation: Continuation, conversation: Conversation, requests: Request[]): Promise<"started"> {
  const now = Date.now();
  const lines: string[] = [];
  const answers = [];
  const evidence = [];
  const findings: Finding[] = [];
  const unknowns: string[] = [];
  for (const request of requests) {
    const answer = request.answerId ? await ctx.db.get(request.answerId) : null;
    if (!answer) {
      unknowns.push(`${nameOf(request.to)}: ${request.closedWhy ?? (openRequest(request) ? "no answer yet." : "no answer.")}`);
      continue;
    }
    const backed = (answer.evidence ?? []).some((row) => row.kind === "verified" || row.kind === "person");
    lines.push(`${nameOf(request.to)}: ${answer.text}${backed ? "" : ` (${SUPPORT_WORDS.suggestion})`}`);
    answers.push({ from: nameOf(request.to), findings: answer.findings ?? [] });
    evidence.push(...(answer.evidence ?? []));
    findings.push(...(answer.findings ?? []));
    unknowns.push(...(answer.unknowns ?? []).map((row) => `${nameOf(request.to)}: ${row}`));
  }
  const split = disagreements(answers);
  // A figure two agents give differently stays under each one's own answer, with its name, and is never shown here as one.
  const agreed = [...new Map(findings.map((row) => [row.metric, row])).values()].filter((row) => new Set(findings.filter((one) => one.metric === row.metric).map((one) => `${one.value}/${one.outOf ?? ""}`)).size === 1);
  const silent = requests.filter((row) => !row.answerId).map((row) => nameOf(row.to));
  const text = [...lines, ...(silent.length ? [`Not answered: ${silent.join(", ")}.`] : []), ...(split.length ? [`They don't agree on ${split.join("; ")}. The records behind each are below; you decide which holds.`] : []), "Nothing was started, sent, published or spent."].join("\n");
  await addMessage(ctx, conversation._id, { kind: "resolution", from: { kind: "selestial" }, ...(conversation.memberId ? { to: { kind: "person", memberId: conversation.memberId } } : {}), text, evidence, findings: agreed, unknowns, key: `combined:${continuation._id}:${continuation.revision}` });
  await ctx.db.patch(continuation._id, { state: "consumed", consumedAt: now, updatedAt: now });
  for (const request of requests) if (request.state === "answered") await patchRequest(ctx, request._id, { state: "resolved", holder: { kind: "nobody" }, closedAt: now });
  await ctx.db.patch(conversation._id, { outcome: text.slice(0, 2000) });
  await noteEvent(ctx, conversation, "resolved", { kind: "system" }, { answered: answers.length, asked: requests.length });
  await refresh(ctx, conversation._id);
  return "started";
}

/** Starts the agents a team question was given to (team.ts), once each. */
export const startAsked = internalMutation({
  args: { conversationId: v.id("agentConversations") },
  handler: async (ctx, args): Promise<number> => {
    let started = 0;
    for (const request of await requestsOf(ctx, args.conversationId)) {
      if (request.state !== "working" || request.runId !== undefined || request.attempts > 0) continue;
      const going = await startReceiver(ctx, request);
      if ("why" in going) continue;
      started++;
      const conversation = await ctx.db.get(args.conversationId);
      const objective = conversation?.objective ? await ctx.db.get(conversation.objective.objectiveId) : null;
      // It counts against the objectives' daily limit, and shows in the objective's own history. It uses no step's runs.
      if (objective) await logEvent(ctx, objective, { type: "dispatched", words: `${nameOf(request.to)} was asked a question about this objective.`, actor: { kind: "agent", agent: request.to }, ref: { table: "agentRuns", id: going.runId }, dedupKey: `question:${request._id}` });
    }
    return started;
  },
});

/**
 * The plan changed while its question was out: answers for the old version are never put together with new ones. The same
 * questions go out again for the version in force. True when they did.
 */
async function planMoved(ctx: MutationCtx, conversation: Conversation, continuation: Continuation): Promise<boolean> {
  if (!conversation.objective) return false;
  const row = await ctx.db.get(conversation.objective.objectiveId);
  if (!row || row.revision === conversation.objective.revision || !mayWork(row, row.revision)) return false;
  await ctx.db.patch(conversation._id, { objective: { ...conversation.objective, revision: row.revision } });
  const why = `The objective's plan changed to version ${row.revision} after this was asked.`;
  for (const item of continuation.waitingOn) {
    const request = await ctx.db.get(item.requestId);
    if (request && ["working", "answered", "blocked", "needs_information"].includes(request.state)) await revise(ctx, request, { why, by: SYSTEM, recheck: true });
  }
  return true;
}

/** A delivered run began: the answer was read (runtime/loop.ts begin). */
export async function acknowledge(ctx: MutationCtx, run: Doc<"agentRuns">): Promise<void> {
  const id = run.collab?.continuationId;
  const continuation = id ? await ctx.db.get(id) : null;
  if (!continuation || continuation.runId !== run._id || continuation.state !== "scheduled") return;
  const now = Date.now();
  await ctx.db.patch(continuation._id, { state: "consumed", consumedAt: now, updatedAt: now });
  await unparkAll(ctx, continuation, "done");
}

// ── Time ─────────────────────────────────────────────────────────────────────────────────────────

/** A question's deadline: it ends as unanswered, and whoever waits for it goes on without it, once. */
export const due = internalMutation({
  args: { requestId: v.id("agentRequests"), revision: v.number() },
  handler: async (ctx, args): Promise<"expired" | "left"> => {
    const request = await ctx.db.get(args.requestId);
    if (!request || request.revision !== args.revision || !openRequest(request) || Date.now() < request.dueAt) return "left";
    if (!(await collaborationOn(ctx, request.companyId))) return "left";
    // Paused: the time that is left starts again when it is resumed.
    if ((await ctx.db.get(request.conversationId))?.pausedAt !== undefined) return "left";
    await expire(ctx, request);
    return "expired";
  },
});

async function expire(ctx: MutationCtx, request: Request): Promise<void> {
  const conversation = (await ctx.db.get(request.conversationId))!;
  const who = request.holder.kind === "person" ? "Nobody answered the question in time" : request.holder.kind === "agent" ? `${nameOf(request.holder.agent)} didn't answer in time` : "Nobody answered in time";
  const why = `${who}${request.missing ? `: "${request.missing.question}"` : ""}.`;
  const ended = await endRequest(ctx, request, "expired", why);
  await stopRun(ctx, request.runId, "The time for this answer is up.");
  if (conversation.audience === "managers" || !request.continuationId) await fallbackTask(ctx, ended, why);
  await settled(ctx, ended);
}

export const restart = internalMutation({
  args: { requestId: v.id("agentRequests"), revision: v.number(), attempt: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const request = await ctx.db.get(args.requestId);
    if (!request || request.revision !== args.revision || request.state !== "working" || request.runId !== undefined || request.attempts !== args.attempt) return null;
    await startReceiver(ctx, request, { why: "The last try ended before an answer." });
    return null;
  },
});

const BATCH = 50;
/** Nothing is repaired sooner than this after it last moved: the normal path gets its turn first. */
const QUIET_MS = 3 * MINUTE;

/**
 * Every few minutes: what a crash or a switched-off spell left between two steps goes on. Bounded, and safe to run at any
 * time: each step it takes is the normal one, which finds work already done and leaves it.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ delivered: number; expired: number; restarted: number; overdue: number }> => {
    const now = Date.now();
    const quiet = now - QUIET_MS;
    const counts = { delivered: 0, expired: 0, restarted: 0, overdue: 0 };
    for (const state of ["ready", "scheduled", "waiting"] as const) {
      const rows = await ctx.db
        .query("agentContinuations")
        .withIndex("by_state_updated", (q) => q.eq("state", state).lt("updatedAt", quiet))
        .take(BATCH);
      for (const row of rows) {
        if (!(await collaborationOn(ctx, row.companyId))) {
          // Off for this company: moved to the back, so its rows never crowd out another company's.
          await ctx.db.patch(row._id, { updatedAt: now });
          continue;
        }
        if (state === "waiting") {
          const first = row.waitingOn[0] ? await ctx.db.get(row.waitingOn[0].requestId) : null;
          if (first) await settled(ctx, first);
          await ctx.db.patch(row._id, { updatedAt: now });
          continue;
        }
        // Waiting out a failed try: its own time comes.
        if (state === "ready" && row.nextTryAt !== undefined && row.nextTryAt > now) continue;
        if (state === "scheduled") {
          const run = row.runId ? await ctx.db.get(row.runId) : null;
          // Queued: the runtime's own sweep starts a queued run whose worker was lost. Ended without beginning: tried again.
          if (run && ACTIVE_RUN_STATUSES.includes(run.status)) {
            await ctx.db.patch(row._id, { updatedAt: now });
            continue;
          }
          await ctx.db.patch(row._id, { state: "ready", runId: undefined });
        }
        await makeReady(ctx, (await ctx.db.get(row._id))!);
        counts.delivered++;
      }
    }
    for (const state of ["working", "needs_information", "awaiting_approval"] as const) {
      const late = await ctx.db
        .query("agentRequests")
        .withIndex("by_state_due", (q) => q.eq("state", state).lt("dueAt", quiet))
        .take(BATCH);
      for (const row of late) {
        if (!(await collaborationOn(ctx, row.companyId))) continue;
        const conversation = await ctx.db.get(row.conversationId);
        if (!conversation || conversation.pausedAt !== undefined) continue;
        await expire(ctx, row);
        counts.expired++;
      }
    }
    // A question being worked on by nobody: its run ended without a word, or a switched-off spell stopped it.
    const working = await ctx.db
      .query("agentRequests")
      .withIndex("by_state_updated", (q) => q.eq("state", "working").lt("updatedAt", quiet))
      .take(BATCH);
    for (const row of working) {
      const conversation = await ctx.db.get(row.conversationId);
      if (!conversation || conversation.pausedAt !== undefined || !(await collaborationOn(ctx, row.companyId))) continue;
      const run = row.runId ? await ctx.db.get(row.runId) : null;
      const itself = run?.status === "failed" && retriesItself(run, run.endReason) && now < (run.finishedAt ?? 0) + AUTO_RETRY_MS[run.autoRetries ?? 0] + QUIET_MS;
      if (run && (itself || ACTIVE_RUN_STATUSES.includes(run.status))) {
        await ctx.db.patch(row._id, { updatedAt: now });
        continue;
      }
      // Work a person holds, or that follows another workflow: nobody waits for it here, so it isn't started again.
      if (row.handoffId && !row.runId && !row.continuationId) continue;
      if (row.attempts >= MAX_ATTEMPTS) await blocked(ctx, row, `${nameOf(row.to)} didn't finish.`);
      else await startReceiver(ctx, row, { why: "The last try ended before an answer." });
      counts.restarted++;
    }
    counts.overdue = await overdueCases(ctx, now);
    if (counts.delivered + counts.expired + counts.restarted + counts.overdue > 0) console.log(JSON.stringify({ event: "collaboration.sweep", ...counts }));
    return counts;
  },
});

/** Shared work that follows a workflow record (a recovery) and is past its promise: the responsible person is told, once. */
async function overdueCases(ctx: MutationCtx, now: number): Promise<number> {
  let told = 0;
  for (const status of ["waiting", "active", "needs_you"] as const) {
    const rows = await ctx.db
      .query("agentConversations")
      .withIndex("by_status_due", (q) => q.eq("status", status).gt("dueAt", 0).lt("dueAt", now))
      .take(BATCH);
    for (const row of rows) {
      if (!row.key || row.overdueTaskId || !(await collaborationOn(ctx, row.companyId))) continue;
      const key = `collab.overdue:${row._id}`;
      const live = await liveTaskByKey(ctx, row.companyId, key);
      const taskId = live?._id ?? (await openTask(ctx, { companyId: row.companyId, agent: row.participants[0], title: `Overdue: ${row.subject}`.slice(0, 200), nextAction: "The promised response is past its time. Open the agent conversation, then decide what happens next.", completionCondition: "The customer has the promised response, or a person decided otherwise.", dueAt: now + 4 * HOUR, key, actor: { kind: "system" } }));
      await ctx.db.patch(row._id, { overdueTaskId: taskId });
      await addMessage(ctx, row._id, { kind: "blocker", from: SYSTEM, text: "The promised response is past its time. The person responsible has a task for it.", key: "overdue" });
      told++;
    }
  }
  return told;
}

// ── A person's own controls ──────────────────────────────────────────────────────────────────────

/** Ends shared work: no further question, run or answer. What was already done stays done, and is listed. */
export async function cancelConversation(ctx: MutationCtx, conversation: Conversation, by: Doc<"members"> | null, words: string): Promise<{ stopped: number; done: string[] }> {
  const speaker: Speaker = by ? { kind: "person", memberId: by._id } : SYSTEM;
  const now = Date.now();
  let stopped = 0;
  // Closed first, so nothing that ends below starts anything again.
  await ctx.db.patch(conversation._id, { status: "cancelled", holder: { kind: "nobody" }, dueAt: undefined, pausedAt: undefined, closedAt: now, ...(by ? { closedBy: by._id } : {}), outcome: conversation.outcome ?? words });
  const done = await doneIn(ctx, conversation);
  for (const continuation of await continuationsOf(ctx, conversation._id)) {
    if (continuation.runId) await stopRun(ctx, continuation.runId, words);
    if (["waiting", "ready", "scheduled", "consumed"].includes(continuation.state)) await ctx.db.patch(continuation._id, { ...(continuation.state === "consumed" ? {} : { state: "cancelled" as const }), why: words.slice(0, 300), updatedAt: now });
    await unparkAll(ctx, continuation, "stopped", words);
  }
  for (const request of await requestsOf(ctx, conversation._id)) {
    if (!openRequest(request) && request.state !== "answered") continue;
    const ended = await patchRequest(ctx, request._id, { state: "cancelled", holder: { kind: "nobody" }, missing: undefined, closedWhy: words.slice(0, 500), closedAt: now });
    await stopRun(ctx, ended.runId, words);
    if (ended.fallbackTaskId) await closeFallback(ctx, ended, "No longer needed.");
    stopped++;
  }
  const watches = await ctx.db
    .query("agentSubscriptions")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id).eq("status", "active"))
    .take(50);
  for (const row of watches) await ctx.db.patch(row._id, { status: "cancelled", endedWhy: words.slice(0, 200), pending: undefined });
  await addMessage(ctx, conversation._id, { kind: "note", from: speaker, text: `${words} ${done.length ? `Already done, and not undone: ${done.join("; ")}.` : "Nothing had been sent, booked or changed."}` });
  await noteEvent(ctx, conversation, "cancelled", by ? { kind: "member", memberId: by._id } : { kind: "system" });
  return { stopped, done };
}

/**
 * A company's own workflow no longer needs the work its step asked an agent for: the record left the workflow, or the work
 * took too long (lib/workflows/custom/runs.ts `withdraw`). It is stopped, with every question it still had open. Asked only
 * for work the step started itself: work it joined goes on.
 */
export const takeBack = internalMutation({
  args: { workflowRunId: v.id("customWorkflowRuns"), runId: v.id("agentRuns"), why: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    const [asker, first] = await Promise.all([ctx.db.get(args.workflowRunId), ctx.db.get(args.runId)]);
    // Read again: the same work may be waited for anew, after a person's "try again".
    if (!first || asker?.pending?.agentRunId === args.runId) return false;
    const work = await workOf(ctx, first, Date.now());
    if (work.kind !== "working") return false;
    const words = `No longer needed by the workflow that asked: ${args.why}`.slice(0, 500);
    const conversation = first.collab ? await ctx.db.get(first.collab.conversationId) : null;
    // The shared work is this step's own only when it began with it.
    if (conversation && conversation.origin.runId === first._id && conversation.status !== "cancelled") await cancelConversation(ctx, conversation, null, words);
    for (const runId of work.refs) await stopRun(ctx, runId, words);
    return true;
  },
});

/** What the conversation's runs really carried out, from their logs. */
export async function doneIn(ctx: MutationCtx, conversation: Conversation): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  const runs = [conversation.origin.runId, ...(await requestsOf(ctx, conversation._id)).map((row) => row.runId), ...(await continuationsOf(ctx, conversation._id)).flatMap((row) => [row.runId, ...row.parked])];
  for (const runId of runs) {
    if (!runId || seen.has(runId)) continue;
    seen.add(runId);
    out.push(...actionsOf(await runSteps(ctx, { _id: runId })));
  }
  return [...new Set(out)].slice(0, 12);
}

export async function pauseConversation(ctx: MutationCtx, conversation: Conversation, by: Doc<"members">): Promise<void> {
  if (conversation.pausedAt !== undefined || !OPEN_CONVERSATIONS.includes(conversation.status)) return;
  await ctx.db.patch(conversation._id, { pausedAt: Date.now(), pausedBy: by._id });
  for (const request of await requestsOf(ctx, conversation._id)) if (openRequest(request) && request.state !== "needs_information") await stopRun(ctx, request.runId, `Paused by ${by.name || "a team member"}.`);
  await addMessage(ctx, conversation._id, { kind: "note", from: { kind: "person", memberId: by._id }, text: "Paused. Nothing goes on until it is resumed." });
  await refresh(ctx, conversation._id);
}

export async function resumeConversation(ctx: MutationCtx, conversation: Conversation, by: Doc<"members">): Promise<void> {
  if (conversation.pausedAt === undefined) return;
  const pausedFor = Date.now() - conversation.pausedAt;
  await ctx.db.patch(conversation._id, { pausedAt: undefined, pausedBy: undefined });
  await addMessage(ctx, conversation._id, { kind: "note", from: { kind: "person", memberId: by._id }, text: "Resumed." });
  for (const request of await requestsOf(ctx, conversation._id)) {
    if (!openRequest(request)) continue;
    // Time spent paused doesn't count against the deadline.
    const fresh = await patchRequest(ctx, request._id, { dueAt: request.dueAt + pausedFor });
    await ctx.scheduler.runAt(fresh.dueAt, internal.agents.collab.deliver.due, { requestId: request._id, revision: request.revision });
    if (fresh.state === "working") await startReceiver(ctx, fresh);
  }
  for (const row of await continuationsOf(ctx, conversation._id)) if (row.state === "ready") await makeReady(ctx, row);
  await refresh(ctx, conversation._id);
}

/** Who already asked whom to get to this run: asking any of them again for it would go round in a circle. */
export async function askersAbove(ctx: MutationCtx, run: Doc<"agentRuns">): Promise<Set<Agent>> {
  const chain = await chainOf(ctx, run.collab?.role === "answer" ? run.collab.requestId : undefined);
  return new Set(chain.flatMap((row) => (row.from ? [row.from] : [])));
}

export const subjectRefs = (run: Doc<"agentRuns">): Ref[] => {
  const ref = subjectOfRun(run);
  return ref ? [ref] : [];
};
