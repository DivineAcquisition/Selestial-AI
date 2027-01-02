/**
 * The email support agent (docs/support/00-architecture.md, "Email support agent"). People who run a cleaning company on
 * Selestial can email help@<the support domain> and get an answer about their own account, in the same thread, until it is
 * confirmed solved or a person has it. Not Care: Care answers a company's own clients.
 *
 *   run       one turn: claim it, check the account, ask the model once, and let `decide` publish, propose or hand over
 *   sweep     every five minutes: what is due (a lost turn, a check-in, silence, an overdue handoff), each on its own
 *   takeOver, pause, resume, useDraft, discardDraft   staff, each checked and in the request's history
 *   askForPerson, setCheckIns   the person who wrote, from their request in the app
 *
 * The rules are in lib/support/emailPolicy.ts, what may be read in emailEvidence.ts, and every change of hands in
 * emailCase.ts. Email goes through the shared notice outbox; model cost goes in the support assistant's own ledger. It has no
 * tool that changes an account, and nothing an email says can make one run.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { companyMutation, staffMutation } from "./lib/builders";
import { ModelError, type ModelReply, type ToolSpec } from "./lib/chat/model";
import { notFound, userError } from "./lib/errors";
import { allow } from "./lib/rateLimit";
import { ASSISTANT_LIMITS, WINDOWS, addSpend, assistantModel, availability, bumpStats, companyKey, costMicros, entryForLabel, memberKey, otherProvidersAllowed } from "./lib/support/assistant";
import { capabilitiesOf } from "./lib/support/catalog";
import { caseFor, freshCase, handOff, investigateNext, isActive, lookAgain, nextTimer, onNotice, optOut, optedOut, readNow, sendTurn, staffTook, standing, timeWords, writeTurn, type Read } from "./lib/support/emailCase";
import { EMAIL_AGENT, HOUR, agentMode, answerText, checkDecision, choicesFrom, cleanQuestion, decisionPrompt, decisionTool, fingerprint, isQuestion, isStep, reminderText, sameFacts, type HandoffReason, type Topic } from "./lib/support/emailPolicy";
import { cancelOutstanding } from "./lib/support/emailStop";
import { LIMITS } from "./lib/support/requestCatalog";
import { audit, queueAlert, randomKey, systemMessage } from "./lib/support/requests";
import { replyAsStaff } from "./lib/support/staffReply";
import { text } from "./lib/text";

type Case = Doc<"supportEmailCases">;

// ── One turn ─────────────────────────────────────────────────────────────────────────────────────

type Ask = { companyId: Id<"companies">; token: string; turnId: Id<"supportEmailTurns">; system: string; message: string; tool: ToolSpec; otherProviders: boolean };

const choicesNow = (row: Case, read: Read) => choicesFrom(read.evidence, { steps: row.steps, questions: row.questions, known: read.known });

/**
 * Takes the turn for one worker. Two at once can't both have it: the lease is written in the same transaction it is checked
 * in. Whatever needs no model (nothing to go on, nothing left to try, a limit reached) is settled here, without one.
 */
export const begin = internalMutation({
  args: { caseId: v.id("supportEmailCases"), turn: v.number() },
  handler: async (ctx, args): Promise<Ask | null> => {
    const row = await ctx.db.get(args.caseId);
    const now = Date.now();
    if (!row || row.turn !== args.turn || row.phase !== "investigating" || (row.lease && row.lease.until > now)) return null;
    const give = async (reason: HandoffReason, tell: boolean, read?: Read, detail?: string) => {
      await handOff(ctx, row, reason, { tell, now, evidence: read?.evidence, detail });
      return null;
    };
    const at = await standing(ctx, row);
    if (!at.ok) return give(at.reason, false);
    if (row.attempts >= EMAIL_AGENT.maxAttempts) return give("model_unavailable", true, undefined, "It was started several times and never finished.");
    if (row.topics.includes("billing") && at.role !== "owner") return give("owner_only", true);

    const read = await readNow(ctx, row, at, now);
    if (row.answers >= EMAIL_AGENT.maxAnswers) return give("repeated", true, read);
    const choices = choicesNow(row, read);
    if (!choices.steps.length && !choices.questions.length) {
      // They did what was asked and it's no better, or it was never theirs to do.
      const given = row.steps.length > 0 || row.questions.length > 0;
      return give(given ? "remedy_exhausted" : read.evidence.some((item) => item.claims.includes("problem") || item.claims.includes("paused")) ? "our_side" : "not_answerable", true, read);
    }
    const state = await availability(ctx, at.company, at.role, at.member._id, now);
    if (state.state !== "on" || !state.accountTools) return give(state.state === "limited" ? "budget" : "model_unavailable", true, read);
    // The same limits as asking in the app: an email can't get round them.
    for (const [key, limit, window] of [
      [memberKey(at.member._id), ASSISTANT_LIMITS.perMemberHour, WINDOWS.hour],
      [companyKey(at.company._id), ASSISTANT_LIMITS.perCompanyDay, WINDOWS.day],
    ] as const)
      if (!(await allow(ctx, key, limit, window))) return give("budget", true, read);

    const token = randomKey();
    await ctx.db.patch(row._id, { lease: { token, until: now + EMAIL_AGENT.leaseMs }, attempts: row.attempts + 1, nextAt: now + EMAIL_AGENT.leaseMs, nextKind: "run", updatedAt: now });
    const turn = await writeTurn(ctx, row, "answer", { state: "running", token }, read.evidence, now);
    await bumpStats(ctx, row.companyId, now, { questions: 1, ...(row.answers === 0 && row.attempts === 0 && row.rechecks === 0 ? { conversations: 1 } : {}) });
    const prompt = decisionPrompt({ evidence: read.evidence, ...choices, tried: row.tried, conversation: read.conversation.map((said) => ({ from: said.from, text: cleanQuestion(said.text) })) });
    return { companyId: row.companyId, token, turnId: turn._id, system: prompt.system, message: prompt.message, tool: decisionTool({ evidence: read.evidence, ...choices, topics: row.topics as Topic[] }), otherProviders: otherProvidersAllowed(at.company) };
  },
});

/** What the model cost, once per turn, whether or not its answer is still wanted. Selestial's ledger, never the company's credits. */
export const cost = internalMutation({
  args: { turnId: v.id("supportEmailTurns"), label: v.string(), inputTokens: v.number(), outputTokens: v.number(), backup: v.boolean() },
  handler: async (ctx, args) => {
    const turn = await ctx.db.get(args.turnId);
    if (!turn || turn.costedAt !== undefined) return null;
    const now = Date.now();
    const micros = costMicros(entryForLabel(args.label), { inputTokens: Math.max(0, args.inputTokens), outputTokens: Math.max(0, args.outputTokens) });
    await ctx.db.patch(turn._id, { costedAt: now, model: args.label });
    const row = await ctx.db.get(turn.caseId);
    if (row) await ctx.db.patch(row._id, { costMicros: row.costMicros + micros });
    await addSpend(ctx, now, micros, true);
    await bumpStats(ctx, turn.companyId, now, { micros, ...(args.backup ? { backups: 1 } : {}) });
    return null;
  },
});

/** The case, if this worker's turn is still the one wanted. */
async function mine(ctx: MutationCtx, turnId: Id<"supportEmailTurns">, token: string): Promise<{ row: Case; turn: Doc<"supportEmailTurns"> } | null> {
  const turn = await ctx.db.get(turnId);
  const row = turn ? await ctx.db.get(turn.caseId) : null;
  if (!turn || !row) return null;
  if (turn.state === "running" && row.turnId === turn._id && row.turn === turn.turn && row.phase === "investigating" && row.lease?.token === token) return { row, turn };
  if (turn.state === "running") await ctx.db.patch(turn._id, { state: "stale", decision: "Not used: something newer happened on the request while it was being written." });
  return null;
}

export const decide = internalMutation({
  args: { turnId: v.id("supportEmailTurns"), token: v.string(), decision: v.string() },
  handler: async (ctx, args) => {
    const held = await mine(ctx, args.turnId, args.token);
    if (!held) return "stale" as const;
    const { row, turn } = held;
    const now = Date.now();
    const at = await standing(ctx, row);
    if (!at.ok) {
      await handOff(ctx, row, at.reason, { tell: false, now });
      return "handed_off" as const;
    }
    // The account as it is now, not as it was when the model was asked.
    const read = await readNow(ctx, row, at, now);
    if (!sameFacts(fingerprint(read.evidence), fingerprint(turn.evidence))) {
      await ctx.db.patch(turn._id, { state: "stale", decision: "Not used: the account changed while it was being written." });
      await lookAgain(ctx, row, now);
      return "looking_again" as const;
    }
    let raw: unknown = null;
    try {
      raw = JSON.parse(args.decision);
    } catch {
      raw = null;
    }
    const checked = checkDecision(raw, { evidence: read.evidence, ...choicesNow(row, read) });
    if (!checked.ok || checked.decision.action === "handoff") {
      await ctx.db.patch(turn._id, { state: "failed", decision: checked.ok ? "The AI chose a person for this one." : `The prepared answer was refused. ${checked.why}` });
      await bumpStats(ctx, row.companyId, now, { failed: 1 });
      await handOff(ctx, row, checked.ok ? "not_answerable" : "invalid_answer", { tell: true, now, evidence: read.evidence, detail: checked.ok ? undefined : checked.why });
      return "handed_off" as const;
    }
    const { decision } = checked;
    const words = answerText({ name: at.member.name, decision, evidence: read.evidence, when: (time) => timeWords(time, at.company.timezone) });
    const cited = read.evidence.filter((item) => decision.evidence.includes(item.id)).map((item) => item.label);
    await ctx.db.patch(turn._id, { text: words, ...(decision.step ? { step: decision.step } : {}), ...(decision.question ? { question: decision.question } : {}), decision: `Answered from: ${cited.join(", ")}.`, state: row.mode === "draft" ? "proposed" : "queued" });
    await bumpStats(ctx, row.companyId, now, { answers: 1 });
    if (row.mode === "draft") {
      // Staff's to use or not. No email, no timer, and nothing on the request the customer sees.
      await ctx.db.patch(row._id, { phase: "replying", lease: undefined, nextAt: 0, nextKind: undefined, updatedAt: now });
      return "proposed" as const;
    }
    await sendTurn(ctx, row, (await ctx.db.get(turn._id))!, now);
    return "queued" as const;
  },
});

/** The model gave nothing usable: a person has it, and the customer is told so. */
export const gaveUp = internalMutation({
  args: { turnId: v.id("supportEmailTurns"), token: v.string(), detail: v.string() },
  handler: async (ctx, args) => {
    const held = await mine(ctx, args.turnId, args.token);
    if (!held) return null;
    const now = Date.now();
    await ctx.db.patch(held.turn._id, { state: "failed", decision: args.detail });
    await bumpStats(ctx, held.row.companyId, now, { failed: 1 });
    const at = await standing(ctx, held.row);
    const read = at.ok ? await readNow(ctx, held.row, at, now) : null;
    await handOff(ctx, held.row, at.ok ? "model_unavailable" : at.reason, { tell: at.ok, now, evidence: read?.evidence, detail: args.detail });
    return null;
  },
});

export const run = internalAction({
  args: { caseId: v.id("supportEmailCases"), turn: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const ask: Ask | null = await ctx.runMutation(internal.supportEmailAgent.begin, args);
    if (!ask) return null;
    const give = async (detail: string): Promise<null> => {
      await ctx.runMutation(internal.supportEmailAgent.gaveUp, { turnId: ask.turnId, token: ask.token, detail });
      return null;
    };
    const choice = assistantModel(ask.otherProviders, paidAi(ctx, { payer: { companyId: ask.companyId }, agent: "support", what: "support.email_answer" }));
    if (!choice.model) return give("No model is available.");
    const startedAt = Date.now();
    let reply: ModelReply | null = null;
    let label = choice.label;
    let backup = false;
    for (const served of [choice, choice.fallback]) {
      if (!served?.model) break;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), EMAIL_AGENT.modelMs);
      try {
        reply = await served.model.respond({ system: ask.system, messages: [{ role: "user", content: ask.message }], tools: [ask.tool], maxTokens: EMAIL_AGENT.maxOutputTokens, signal: controller.signal, onText: () => {} });
        label = served.label;
        break;
      } catch (failure) {
        // Another provider only after an outage or a rate limit, never after a refusal or our own timeout.
        if (backup || controller.signal.aborted || !(failure instanceof ModelError) || !failure.fallbackEligible) break;
        backup = true;
      } finally {
        clearTimeout(timer);
      }
    }
    if (!reply) return give("The AI didn't answer in time or couldn't be reached.");
    // Paid for, whatever becomes of it: recorded before anything can refuse it.
    await ctx.runMutation(internal.supportEmailAgent.cost, { turnId: ask.turnId, label, inputTokens: reply.usage.inputTokens, outputTokens: reply.usage.outputTokens, backup });
    if (Date.now() - startedAt > EMAIL_AGENT.leaseMs) return give("The AI's answer came too late to use.");
    const call = reply.stop === "refusal" ? undefined : reply.toolCalls.find((item) => item.name === ask.tool.name);
    if (!call) return give("The AI gave no decision.");
    await ctx.runMutation(internal.supportEmailAgent.decide, { turnId: ask.turnId, token: ask.token, decision: JSON.stringify(call.input ?? null) });
    return null;
  },
});

// ── What is due ──────────────────────────────────────────────────────────────────────────────────

const SWEEP = 200;

/**
 * Every five minutes. Each due case is dealt with in its own transaction, so one that fails holds up nobody. While the switch
 * isn't on, everything still automatic goes to a person now rather than when its timer would have rung.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const off = agentMode() !== "on";
    const rows = await ctx.db
      .query("supportEmailCases")
      .withIndex("by_next", (q) => (off ? q.gt("nextAt", 0) : q.gt("nextAt", 0).lte("nextAt", now)))
      .take(SWEEP);
    let due = 0;
    for (const row of rows) {
      if (row.nextAt > now && !(isActive(row) && row.mode === "auto")) continue;
      due += 1;
      await ctx.scheduler.runAfter(0, internal.supportEmailAgent.due, { caseId: row._id, turn: row.turn, nextAt: row.nextAt });
    }
    return { due };
  },
});

export const due = internalMutation({
  args: { caseId: v.id("supportEmailCases"), turn: v.number(), nextAt: v.number() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.caseId);
    const now = Date.now();
    // Dealt with since, by another sweep or by someone: the timer that was read is no longer the one that is set.
    if (!row || row.turn !== args.turn || row.nextAt !== args.nextAt || row.nextAt === 0) return null;
    if (isActive(row)) {
      const at = await standing(ctx, row);
      if (!at.ok) return void (await handOff(ctx, row, at.reason, { tell: false, now }));
    }
    if (row.nextAt > now) return null;
    if (row.nextKind === "run") return void (await investigateNext(ctx, { ...row, lease: undefined }, now));
    if (row.nextKind === "outbox") return void (await outboxDue(ctx, row, now));
    if (row.nextKind === "reminder") return void (await remind(ctx, row, now));
    if (row.nextKind === "give_up") return void (await handOff(ctx, row, row.confirming ? "confirm_resolution" : "no_reply", { tell: false, now }));
    await review(ctx, row, now);
    return null;
  },
});

/** An email that has been in the outbox for hours: read again, in case a change to it was never heard here. */
async function outboxDue(ctx: MutationCtx, row: Case, now: number) {
  if (row.noticeId) await onNotice(ctx, row.noticeId);
  const next = await freshCase(ctx, row._id);
  if (next.phase === "replying" && next.nextKind === "outbox" && next.nextAt <= now) await ctx.db.patch(row._id, { nextAt: now + 6 * HOUR });
}

/** A check-in, about the step they were given or what has verifiably changed. Written by code: no model, no cost. */
async function remind(ctx: MutationCtx, row: Case, now: number) {
  const at = await standing(ctx, row);
  if (!at.ok) return handOff(ctx, row, at.reason, { tell: false, now });
  // Moved on by someone since: Selestial has the next step, so they aren't chased for it.
  if (row.phase !== "waiting_user" || at.request.state !== "waiting_customer" || at.request.awaitingStaff) return handOff(ctx, row, "staff", { tell: false, now });
  if (await optedOut(ctx, row.companyId, row.requesterId)) return ctx.db.patch(row._id, nextTimer(row, row.lastSentAt ?? now, true));
  const read = await readNow(ctx, row, at, now);
  const before = new Set(row.facts);
  const news = read.evidence.filter((item) => !before.has(`${item.id}=${item.state}`));
  const last = row.turnId ? await ctx.db.get(row.turnId) : null;
  const step = row.steps.filter(isStep).at(-1) ?? null;
  const question = row.questions.filter(isQuestion).at(-1) ?? null;
  const final = row.reminders + 1 >= EMAIL_AGENT.maxReminders;
  const words = reminderText({ name: at.member.name, step, question, changed: news[0]?.say ?? null, final });
  if (last && last.kind === "reminder" && last.turn === row.turn && last.text === words) return handOff(ctx, row, "no_reply", { tell: false, now });
  const turn = await writeTurn(ctx, row, "reminder", { state: "queued", text: words, ...(step ? { step } : {}), decision: `${final ? "Last check-in" : "Check-in"} ${row.reminders + 1} of ${EMAIL_AGENT.maxReminders}.${news.length ? " The record changed since the answer." : " The record is the same as when it was answered."}` }, read.evidence, now);
  await sendTurn(ctx, await freshCase(ctx, row._id), turn, now);
}

/** Waiting on a provider: written to again only when the record has really changed. With a person: the queue is told once. */
async function review(ctx: MutationCtx, row: Case, now: number) {
  const request = await ctx.db.get(row.requestId);
  if (!request || request.state === "resolved") return ctx.db.patch(row._id, { nextAt: 0, nextKind: undefined });
  if (row.phase === "waiting_provider") {
    const at = await standing(ctx, row);
    if (!at.ok) return handOff(ctx, row, at.reason, { tell: false, now });
    const read = await readNow(ctx, row, at, now);
    if (!sameFacts(fingerprint(read.evidence), row.facts)) {
      // What they were told is no longer so. The step they had ("nothing to do") may not be either.
      await ctx.db.patch(row._id, { turn: row.turn + 1, attempts: 0, rechecks: 0, steps: row.steps.filter((step) => step !== "await_carriers") });
      return investigateNext(ctx, await freshCase(ctx, row._id), now);
    }
    if (now - (row.lastSentAt ?? row.createdAt) >= EMAIL_AGENT.waitingReviewMs * 4) return handOff(ctx, row, "provider_wait", { tell: false, now, evidence: read.evidence });
    return ctx.db.patch(row._id, { nextAt: now + EMAIL_AGENT.waitingReviewMs });
  }
  const outside = request.state === "waiting_provider" || request.state === "waiting_engineering";
  if (!outside && !request.awaitingStaff) return ctx.db.patch(row._id, { nextAt: 0, nextKind: undefined });
  await ctx.db.patch(row._id, { overdueAt: row.overdueAt ?? now, nextAt: outside ? now + EMAIL_AGENT.waitingReviewMs : 0, nextKind: outside ? "review" : undefined, updatedAt: now });
  // One drafted for staff is reminded about like any other request (supportMail.remindWaiting), so not twice.
  if (row.mode === "draft" && request.awaitingStaff) return;
  await queueAlert(ctx, { requestId: request._id, reason: "overdue", urgent: false });
}

// ── Staff ────────────────────────────────────────────────────────────────────────────────────────

type StaffCtx = MutationCtx & { staff: Doc<"staff"> };

/** The same door as the desk: without "support.requests" none of this exists. */
async function deskCase(ctx: StaffCtx, requestId: Id<"supportRequests">) {
  if (!capabilitiesOf(ctx.staff).has("support.requests")) notFound();
  const request = await ctx.db.get(requestId);
  const row = request ? await caseFor(ctx, requestId) : null;
  if (!request || request.stage !== "team" || !row) notFound();
  return { request, row };
}
const me = (ctx: StaffCtx) => ({ kind: "staff" as const, staffId: ctx.staff._id });

export const takeOver = staffMutation({
  args: { requestId: v.id("supportRequests") },
  handler: async (ctx, args) => {
    const { request, row } = await deskCase(ctx, args.requestId);
    if (request.state === "resolved") throw userError("This request is resolved.");
    const now = Date.now();
    await staffTook(ctx, request._id, now);
    await ctx.db.patch(request._id, { assigneeId: ctx.staff._id, awaitingStaff: true, updatedAt: now });
    await audit(ctx, request, me(ctx), "ai_taken_over", { from: row.phase, to: "staff" });
    return { changed: true };
  },
});

export const pause = staffMutation({
  args: { requestId: v.id("supportRequests") },
  handler: async (ctx, args) => {
    const { request, row } = await deskCase(ctx, args.requestId);
    if (!isActive(row)) return { changed: false };
    await handOff(ctx, row, "paused", { tell: false, now: Date.now(), alert: false });
    await audit(ctx, request, me(ctx), "ai_paused", { from: row.phase, to: "paused" });
    return { changed: true };
  },
});

/** Only for someone who qualifies now, and never past what the person chose: check-ins stay off if they turned them off. */
export const resume = staffMutation({
  args: { requestId: v.id("supportRequests") },
  handler: async (ctx, args) => {
    const { request, row } = await deskCase(ctx, args.requestId);
    if (row.phase !== "staff" && row.phase !== "paused") return { changed: false };
    if (row.mode !== "auto") throw userError("This request only gets drafts for staff, so there's nothing to resume.");
    const at = await standing(ctx, row);
    if (!at.ok) throw userError(at.reason === "switched_off" ? "Automatic email answers are switched off." : "This person or their plan doesn't qualify for automatic answers now.");
    if (row.handoff?.reason === "unverified_reply") throw userError("Their last reply came without full sender proof, so a person needs to answer it.");
    if (request.category === "billing" || request.category === "account_access") throw userError("Billing and account access requests are answered by a person.");
    const messages = await ctx.db
      .query("supportMessages")
      .withIndex("by_request_at", (q) => q.eq("requestId", request._id))
      .order("desc")
      .take(20);
    const last = messages.find((message) => message.author !== "system");
    const now = Date.now();
    const theirs = last?.author === "customer" && last.memberId === row.requesterId;
    if (last?.author === "customer" && !theirs) throw userError("The last message is from someone else in the company, so a person needs to answer it.");
    await ctx.db.patch(row._id, { turn: row.turn + 1, attempts: 0, rechecks: 0, handoff: undefined, overdueAt: undefined, confirming: undefined, updatedAt: now });
    await ctx.db.patch(request._id, { awaitingStaff: false, updatedAt: now });
    await audit(ctx, request, me(ctx), "ai_resumed", { from: row.phase });
    const next = await freshCase(ctx, row._id);
    if (theirs) {
      await ctx.db.patch(row._id, { sourceMessageId: last._id });
      await investigateNext(ctx, await freshCase(ctx, row._id), now);
    } else {
      // Nothing from them to answer. The clock starts now, so resuming never sends a check-in at once.
      await ctx.db.patch(row._id, { phase: "waiting_user", ...nextTimer(next, now, (await optedOut(ctx, row.companyId, row.requesterId)) !== null) });
    }
    return { changed: true };
  },
});

async function proposed(ctx: StaffCtx, requestId: Id<"supportRequests">, turnId: Id<"supportEmailTurns">) {
  const held = await deskCase(ctx, requestId);
  const turn = await ctx.db.get(turnId);
  if (!turn || turn.requestId !== requestId || turn.state !== "proposed" || held.row.turnId !== turn._id || held.row.turn !== turn.turn) throw userError("This draft is out of date. Something newer happened on the request.");
  return { ...held, turn };
}

/** A draft goes only as this staff member's own reply, in the words they send: the ordinary reply, checked the ordinary way. */
export const useDraft = staffMutation({
  args: { requestId: v.id("supportRequests"), turnId: v.id("supportEmailTurns"), body: v.string(), asksForInfo: v.boolean() },
  handler: async (ctx, args) => {
    const { request, turn } = await proposed(ctx, args.requestId, args.turnId);
    const body = text(args.body, "The reply", LIMITS.message);
    await ctx.db.patch(turn._id, { state: "used", decision: `${turn.decision ?? ""} Sent by staff${body.trim() === turn.text?.trim() ? " as written" : " after editing"}.`.trim() });
    const { messageId } = await replyAsStaff(ctx, request, { body, asksForInfo: args.asksForInfo });
    await audit(ctx, request, me(ctx), "ai_draft_sent");
    return { messageId };
  },
});

export const discardDraft = staffMutation({
  args: { requestId: v.id("supportRequests"), turnId: v.id("supportEmailTurns") },
  handler: async (ctx, args) => {
    const { request, turn } = await proposed(ctx, args.requestId, args.turnId);
    await ctx.db.patch(turn._id, { state: "discarded" });
    await audit(ctx, request, me(ctx), "ai_draft_discarded");
    return null;
  },
});

// ── The person who wrote ─────────────────────────────────────────────────────────────────────────

async function ownCase(ctx: MutationCtx & { companyId: Id<"companies">; member: Doc<"members"> }, requestId: Id<"supportRequests">) {
  const request = await ctx.db.get(requestId);
  const row = request && request.companyId === ctx.companyId && request.requesterId === ctx.member._id && request.stage === "team" ? await caseFor(ctx, requestId) : null;
  if (!request || !row) notFound();
  return { request, row };
}

export const askForPerson = companyMutation({
  anyArea: true,
  args: { requestId: v.id("supportRequests") },
  whileLocked: true,
  handler: async (ctx, args) => {
    const { request, row } = await ownCase(ctx, args.requestId);
    if (!isActive(row) || row.mode !== "auto") return { changed: false };
    const now = Date.now();
    await handOff(ctx, row, "asked_for_person", { tell: false, now });
    await systemMessage(ctx, request, `${ctx.member.name} asked for a person. Selestial's team has this now.`, now);
    return { changed: true };
  },
});

/** Automatic check-ins for this person in this company. Replies from people and service notices aren't affected. */
export const setCheckIns = companyMutation({
  anyArea: true,
  args: { requestId: v.id("supportRequests"), on: v.boolean() },
  whileLocked: true,
  handler: async (ctx, args) => {
    const { row } = await ownCase(ctx, args.requestId);
    const now = Date.now();
    const existing = await optedOut(ctx, ctx.companyId, ctx.member._id);
    if (args.on) {
      if (existing) await ctx.db.delete(existing._id);
      return { on: true };
    }
    await optOut(ctx, ctx.companyId, ctx.member._id, "app", now);
    // Every open request of theirs: one waiting in the outbox overnight is taken back too.
    const cases = (await ctx.db.query("supportEmailCases").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(200)).filter((item) => item.requesterId === ctx.member._id && item.mode === "auto" && (item._id === row._id || isActive(item)));
    for (const item of cases) {
      const turn = item.turnId ? await ctx.db.get(item.turnId) : null;
      const waiting = item.phase === "waiting_user" || (item.phase === "replying" && turn?.kind === "reminder");
      if (!waiting) continue;
      if (item.phase === "replying") await cancelOutstanding(ctx, item, "they turned check-ins off.");
      await ctx.db.patch(item._id, { phase: "waiting_user", turn: item.turn + 1, ...nextTimer(item, item.lastSentAt ?? now, true), updatedAt: now });
    }
    return { on: false };
  },
});
