/**
 * The run engine behind Company Chat. Internal only: no browser can call these.
 *
 * A run answers one message. The person's message is saved before the run is scheduled, and every word
 * the model writes is saved as it arrives, so a refresh, a dropped connection or a closed tab loses
 * nothing: the page reads the record. Each tool call is a separate transaction (lib/chat/steps.ts) with
 * its own receipt, carried out at most once.
 *
 * Stop is checked before every step and every few words. Stopping ends future work; it never claims to
 * undo what was already done, and the reply says exactly what was.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import { collaborationOn } from "./agents/collab/settings";
import { actionLabel, pastTense } from "./agents/runtime/stepWords";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { settingFor } from "./lib/ai/media";
import { readStoredFile } from "./lib/files/read";
import { chatEntryFor, chatModelOption, chatModelState, DEFAULT_CHAT_MODEL, readsFiles } from "./lib/ai/chatModels";
import { REGISTRY, type Override } from "./lib/ai/registry";
import { bytesToBase64 } from "./lib/ai/http";
import { recordUsage } from "./lib/ai/usage";
import { finishExecution } from "./lib/billing/executions";
import { reserveExecution } from "./lib/billing/reserve";
import { chatModel, ModelError, type ModelMessage, type ToolSpec } from "./lib/chat/model";
import { fitJson } from "./lib/chat/fit";
import { systemPrompt, userTurn } from "./lib/chat/prompt";
import { businessContext, conversationFocus, personContext } from "./lib/chat/business";
import { runStatusValidator, type RunStatus } from "./lib/chat/schema";
import { addPart, currentMember, monthOf, setState, stateAfter, usageRow } from "./lib/chat/state";
import { afterAnswer, MAX_CARRIED } from "./lib/chat/start";
import { finishDeferred, scopeOf, stepFromModel } from "./lib/chat/steps";
import { capabilityOf, performWork, workAllowance } from "./lib/chat/work";
import { describeRecord, TOOL_BY_NAME, toolSpecs, type RecordTable } from "./lib/chat/tools";
import { canRead, isLive } from "./lib/knowledge/store";
import { cleanText, docxText, sniff, WORD_TYPE } from "./lib/recruiter/documentFiles";
import { inflateRaw } from "./lib/recruiter/inflate";
import { situationLines } from "./intelligence/context";
import { steadyCtx } from "./agents/runtime/steady";

const TEXT_LIMIT = 120_000;
/** A run whose worker has said nothing for this long is treated as interrupted. */
export const STALE_MS = 3 * 60 * 1000;
const HISTORY_MESSAGES = 40;
const ATTACHMENT_CHARS = 60_000;
/** How often one answer may reach its length limit and go on by itself. */
const MAX_CUT_OFF = 4;
/** Before each new try of a turn whose connection dropped. After these, the person is told. */
const DROPPED_WAITS_MS = [1_000, 4_000];
/** How often a run that is waiting on the model, or on work outside the database, says it is alive and asks whether to stop. */
const BEAT_MS = 15_000;
/** An action is stopped after ten minutes, whatever it is doing. A turn still going then is ended before that, and the next run goes on. */
const LAST_MOMENT_MS = 9 * 60 * 1000;

async function liveRun(ctx: MutationCtx, runId: Id<"chatRuns">) {
  const run = await ctx.db.get(runId);
  return run && (run.status === "running" || run.status === "queued") ? run : null;
}

/** Claims a queued run. A run already claimed, or ended, is left alone, so a duplicate schedule does nothing. */
export const begin = internalMutation({
  args: { runId: v.id("chatRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "queued") return null;
    // It is given its time from when it starts working, not from when it was asked for.
    await ctx.db.patch(run._id, { status: "running", heartbeatAt: Date.now() });
    return { startedAt: Date.now(), limits: run.limits, executionId: run.executionId ?? null };
  },
});

/** Between steps: still allowed to go on? The member must still be in the company, and nobody pressed Stop. */
export const checkpoint = internalMutation({
  args: { runId: v.id("chatRuns") },
  handler: async (ctx, args) => {
    const run = await liveRun(ctx, args.runId);
    if (!run) return { go: false, why: "stopped" as const };
    if (run.stopRequestedAt) return { go: false, why: "stopped" as const };
    const conversation = await ctx.db.get(run.conversationId);
    if (!conversation || conversation.shelf === "deleted") return { go: false, why: "gone" as const };
    if (!(await currentMember(ctx, run.initiatedBy, run.companyId))) return { go: false, why: "membership" as const };
    await ctx.db.patch(run._id, { heartbeatAt: Date.now() });
    return { go: true, why: null };
  },
});

type HistoryEntry = {
  role: "user" | "assistant";
  text: string;
  page: string | undefined;
  records: { label: string; data: unknown }[];
  attachments: { storageId: Id<"_storage">; name: string; state: "pending" | "read" | "unreadable"; note: string | undefined; contentType: string }[];
  messageId: Id<"chatMessages">;
};
type Loaded = { system: string; tools: ToolSpec[]; history: HistoryEntry[]; currentMessageId: Id<"chatMessages">; companyId: Id<"companies">; memberId: Id<"members">; chatSetting: Override | null; modelKey: string; modelUnavailable: string | null };

const STEP_NOW: Record<string, string> = { done: "done", proposed: "waiting in Approvals", awaiting_approval: "waiting for their approval", refused: "not done", unavailable: "not possible yet", rejected: "they said no", expired: "not done: it had changed since they saw it", failed: "failed", cancelled: "cancelled", running: "not finished" };

/** A step of an earlier answer, as the model reads it: in the words the person saw, so it never learns to write a tool's name. */
function stepLine(step: Doc<"chatActionSteps">): string {
  const label = actionLabel(step.tool);
  return `[Step here: ${step.status === "done" ? pastTense(label) : label}: ${STEP_NOW[step.status] ?? step.status}${step.summary ? `. ${step.summary}` : ""}]`;
}

/** The most that earlier steps' results may take up when the work goes on. */
const CARRIED_CHARS = 24_000;

/** A kept result in less room, still whole records. One kept before results were made to fit may end part way. */
function shorter(result: string, room: number): string {
  if (result.length <= room) return result;
  try {
    return fitJson(JSON.parse(result), room);
  } catch {
    return `${result.slice(0, room)} [cut off here]`;
  }
}

/** What a run that goes on is told: what was decided and done so far, and what each step returned, newest first within the room. */
async function goingOn(ctx: QueryCtx, from: Doc<"chatRuns">): Promise<string> {
  const lines: string[] = [];
  const results: string[] = [];
  let room = CARRIED_CHARS;
  let at: Doc<"chatRuns"> | null = from;
  for (let hops = 0; at && hops < 6; hops += 1) {
    const run: Doc<"chatRuns"> = at;
    const steps = await ctx.db
      .query("chatActionSteps")
      .withIndex("by_company_run", (q) => q.eq("companyId", run.companyId).eq("runId", run._id))
      .order("desc")
      .take(60);
    for (const step of steps) {
      if (at === from) lines.unshift(`- ${stepLine(step).slice(1, -1)}`);
      const result = step.result === undefined ? undefined : shorter(step.result, 6000);
      if (!result || result.length > room) continue;
      room -= result.length;
      results.unshift(`${step.tool}: ${result}`);
    }
    at = run.continues ? await ctx.db.get(run.continues) : null;
  }
  const decided = lines.length ? `What happened so far:\n${lines.join("\n")}` : "";
  return [
    "From Selestial, not typed by the person: go on with what they asked for, from here.",
    decided,
    results.length ? `<record name="What the steps returned, with the ids to use">\n${results.join("\n")}\n</record>` : "",
    "Do the steps that are left, in order. Don't repeat what is done, and don't ask again for what they approved. Where a step was not done, clear what stopped it or put the new preview up. Leave alone what they said no to. When everything they asked for is done, say so in a sentence or two.",
  ].filter(Boolean).join("\n\n");
}

/** Everything the model is given for this run, read fresh, for the member as they are now. */
export const load = internalQuery({
  args: { runId: v.id("chatRuns") },
  handler: async (ctx, args): Promise<Loaded | null> => {
    const run = await ctx.db.get(args.runId);
    if (!run) return null;
    const company = await ctx.db.get(run.companyId);
    const now = await currentMember(ctx, run.initiatedBy, run.companyId);
    const userMessage = await ctx.db.get(run.userMessageId);
    const conversation = await ctx.db.get(run.conversationId);
    if (!company || !now || !userMessage) return null;
    // Titles only: the words are read with search_company_knowledge, which checks access, holds and scope again.
    const knowledge = (await ctx.db.query("knowledgeEntries").withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "approved")).order("desc").take(300))
      .filter((entry) => isLive(entry) && entry.agents.includes("chat") && canRead(now.role, entry.access))
      .slice(0, 60);
    // An answer that goes on has read everything up to its own place; any other, up to the message it answers.
    const from = run.continues ? await ctx.db.get(run.continues) : null;
    const own = from ? await ctx.db.get(run.assistantMessageId) : null;
    const upTo = own ? own.seq - 1 : userMessage.seq;
    const window = (
      await ctx.db
        .query("chatMessages")
        .withIndex("by_company_conversation_seq", (q) => q.eq("companyId", company._id).eq("conversationId", run.conversationId).lte("seq", upTo))
        .order("desc")
        .take(HISTORY_MESSAGES)
    ).reverse();
    while (window.length && window[0].role !== "user") window.shift();

    const access = { ...ctx, company, role: now.role, member: now.member };
    const history: HistoryEntry[] = [];
    for (const message of window) {
      if (message.role === "user") {
        // Attached records are described for the latest message only; earlier ones are named, not re-read.
        const latest = message._id === userMessage._id;
        const records = [];
        for (const ref of message.contextRefs ?? []) {
          if (ref.table === "chatArtifacts") continue;
          const described = latest ? await describeRecord(access, ref.table as RecordTable, ref.id) : null;
          records.push(described ? { label: described.label, data: described.data } : { label: ref.label, data: latest ? "No longer available." : "Attached earlier." });
        }
        history.push({ role: "user" as const, text: message.text ?? "", page: latest ? message.page : undefined, records, attachments: (message.attachments ?? []).map((file) => ({ storageId: file.storageId, name: file.name, state: file.state, note: file.note, contentType: file.contentType })), messageId: message._id });
      } else {
        const lines: string[] = [];
        for (const part of message.parts ?? []) {
          if (part.kind === "text") lines.push(part.text);
          else if (part.kind === "step") {
            const step = await ctx.db.get(part.stepId);
            if (step) lines.push(stepLine(step));
          } else if (part.kind === "artifact") lines.push(`[Draft ${part.artifactId}, version ${part.version}]`);
          else if (part.kind === "agreement") lines.push(`[Agreement ${part.agreementId}, version ${part.version}]`);
          else if (part.kind === "choices") lines.push(`${part.question} (choices: ${part.options.join(" / ")})`);
          else if (part.kind === "plan") {
            // The plan as it stands now, from its records: what the person approved and what really ran.
            const plan = await ctx.db.get(part.planId);
            if (plan) {
              const steps = await ctx.db.query("configurationPlanSteps").withIndex("by_plan_order", (q) => q.eq("planId", plan._id)).take(48);
              lines.push(`[Plan ${plan._id}, version ${plan.version}: ${plan.state}. Steps: ${steps.map((step) => `${step.key} ${step.state}${step.why ? ` (${step.why})` : ""}`).join("; ")}]`);
            }
          } else if (part.kind === "objective") {
            // The objective as it stands now: drafts run nothing until the person starts them.
            const objective = await ctx.db.get(part.objectiveId);
            if (objective) lines.push(`[Objective ${objective._id}, revision ${objective.revision}: ${objective.state}. ${objective.actual} of ${objective.target} verified.]`);
          } else lines.push(`[${part.text}]`);
        }
        const text = lines.join("\n").trim();
        if (text) history.push({ role: "assistant" as const, text, page: undefined, records: [], attachments: [], messageId: message._id });
      }
    }
    if (from) history.push({ role: "user" as const, text: await goingOn(ctx, from), page: undefined, records: [], attachments: [], messageId: run.assistantMessageId });
    const chatSetting = await settingFor(ctx, "chat");
    const only = scopeOf(company, conversation);
    const focus = conversation ? await conversationFocus(ctx, conversation) : null;
    const option = chatModelOption(run.modelKey) ?? chatModelOption(DEFAULT_CHAT_MODEL)!;
    const staffOff = new Set((await ctx.db.query("chatModelSettings").take(100)).filter((row) => !row.enabled).map((row) => row.key));
    return {
      system: systemPrompt({
        company,
        member: now.member,
        role: now.role,
        knowledge: knowledge.map((entry) => entry.title),
        now: Date.now(),
        business: await withSituations(ctx, company, await businessContext(ctx, company, now.role)),
        person: personContext(now.member, now.role, company.timezone),
        focus: conversation?.origin?.kind === "marketing" && !only ? `${focus ?? ""}\n- This chat isn't limited to marketing: for anything else they ask, use your other tools and do it here.` : focus,
      }),
      tools: toolSpecs(now.role, company, only, now.member, await collaborationOn(ctx, run.companyId)),
      history,
      currentMessageId: userMessage._id,
      companyId: company._id,
      memberId: now.member._id,
      chatSetting,
      modelKey: option.key,
      modelUnavailable: option.key === DEFAULT_CHAT_MODEL ? null : (() => {
        const state = chatModelState(option, company, staffOff, chatSetting);
        return state.available ? null : state.why;
      })(),
    };
  },
});

/**
 * Still at work, though no words arrive: the model is writing a document (which reaches the chat as an action, not as words),
 * or thinking, or being asked again. Without this the sweep takes a long document for a dead run and throws it away, and Stop
 * is only heard once it is finished. Answers whether to stop.
 */
export const beat = internalMutation({
  args: { runId: v.id("chatRuns") },
  handler: async (ctx, args) => {
    const run = await liveRun(ctx, args.runId);
    if (!run) return { stop: true };
    // Work outside the database was given its time when it was sent (runStep): that is never cut short here.
    if (run.heartbeatAt < Date.now()) await ctx.db.patch(run._id, { heartbeatAt: Date.now() });
    return { stop: Boolean(run.stopRequestedAt) };
  },
});

/** Waits for work that may take minutes, beating meanwhile. A beat that is lost changes nothing: the next one, or the step itself, says the same. */
async function whileAlive<T>(ctx: Pick<ActionCtx, "runMutation">, runId: Id<"chatRuns">, work: Promise<T>, heard?: (answer: { stop: boolean }) => void): Promise<T> {
  const settled = work.then(() => true, () => true);
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const nap = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), BEAT_MS);
    });
    const over = await Promise.race([settled, nap]);
    clearTimeout(timer);
    if (over) return work;
    const answer = await ctx.runMutation(internal.chatRuns.beat, { runId }).catch(() => null);
    if (answer) heard?.(answer);
  }
}

/** Saves words as they arrive. Answers whether to stop. */
export const appendText = internalMutation({
  args: { runId: v.id("chatRuns"), text: v.string() },
  handler: async (ctx, args) => {
    const run = await liveRun(ctx, args.runId);
    if (!run) return { stop: true };
    const message = await ctx.db.get(run.assistantMessageId);
    if (message) {
      const parts = [...(message.parts ?? [])];
      const last = parts.at(-1);
      const written = parts.reduce((sum, part) => sum + (part.kind === "text" ? part.text.length : 0), 0);
      const room = Math.max(0, TEXT_LIMIT - written);
      const text = args.text.slice(0, room);
      if (text) {
        if (last?.kind === "text") parts[parts.length - 1] = { kind: "text", text: last.text + text };
        else parts.push({ kind: "text", text });
        await ctx.db.patch(message._id, { parts });
      }
    }
    await ctx.db.patch(run._id, { heartbeatAt: Date.now() });
    return { stop: Boolean(run.stopRequestedAt) };
  },
});

export const markAttachments = internalMutation({
  args: { messageId: v.id("chatMessages"), results: v.array(v.object({ storageId: v.id("_storage"), state: v.union(v.literal("read"), v.literal("unreadable")), note: v.optional(v.string()) })) },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message?.attachments) return null;
    await ctx.db.patch(message._id, {
      attachments: message.attachments.map((file) => {
        const result = args.results.find((row) => row.storageId === file.storageId);
        return result ? { ...file, state: result.state, note: result.note } : file;
      }),
    });
    return null;
  },
});

/** One tool call. Checked, recorded and carried out in its own transaction. */
export const runStep = internalMutation({
  args: { runId: v.id("chatRuns"), toolUseId: v.string(), name: v.string(), input: v.string() },
  handler: async (ctx, args) => {
    const run = await liveRun(ctx, args.runId);
    if (!run || run.stopRequestedAt) return { halt: true, content: "Not run: the person stopped this response.", isError: true, waiting: false };
    const company = await ctx.db.get(run.companyId);
    const now = await currentMember(ctx, run.initiatedBy, run.companyId);
    if (!company || !now) return { halt: true, content: "Not run: the person is no longer a member of this company.", isError: true, waiting: false };
    const conversation = await ctx.db.get(run.conversationId);
    if (!conversation || conversation.shelf === "deleted") return { halt: true, content: "Not run: the chat was deleted.", isError: true, waiting: false };
    await ctx.db.patch(run._id, { steps: run.steps + 1, heartbeatAt: Date.now() });
    let input: unknown = null;
    try {
      input = JSON.parse(args.input);
    } catch {
      return { halt: false, content: JSON.stringify({ status: "invalid_input", why: "The input was not readable JSON." }), isError: true, waiting: false };
    }
    const answer = await stepFromModel(ctx, { run, company, member: now.member, role: now.role, name: args.name, rawInput: input, toolUseId: args.toolUseId });
    if (answer.deferred) {
      // The work runs outside this transaction. It carries staff's switch for its capability as it stands now, so work
      // they switched off is never sent; and the run is given the time the provider may take, so the sweep does not
      // close a run that is still waiting on it and throw its result away (platform review P3-054).
      const setting = await settingFor(ctx, capabilityOf(answer.deferred.work));
      await ctx.db.patch(run._id, { heartbeatAt: Date.now() + workAllowance(answer.deferred.work) });
      return { halt: false, ...answer, deferred: { ...answer.deferred, setting } };
    }
    return { halt: false, ...answer };
  },
});

export const addChoices = internalMutation({
  args: { runId: v.id("chatRuns"), question: v.string(), options: v.array(v.string()) },
  handler: async (ctx, args) => {
    const run = await liveRun(ctx, args.runId);
    if (!run) return null;
    const options = [...new Set(args.options.map((option) => option.trim().slice(0, 80)).filter(Boolean))].slice(0, 5);
    if (options.length < 2) return null;
    await addPart(ctx, run.assistantMessageId, { kind: "choices", question: args.question.trim().slice(0, 300), options });
    return null;
  },
});

export const addUsage = internalMutation({
  args: {
    runId: v.id("chatRuns"),
    /** Every input token the step read, cached or not. */
    inputTokens: v.number(),
    outputTokens: v.number(),
    /** The parts of inputTokens read from and written to the prompt cache, when the provider reports them. */
    cacheReadTokens: v.optional(v.number()),
    cacheWriteTokens: v.optional(v.number()),
    model: v.string(),
    provider: v.string(),
    providerModel: v.string(),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return null;
    const rates = chatEntryFor(args.provider, args.providerModel)?.rates ?? { inputPerMTok: null, outputPerMTok: null };
    // The cost record keeps the provider's own split, so a cached read is priced as one (lib/ai/registry.ts estimateMicros).
    const cacheReadTokens = Math.max(0, args.cacheReadTokens ?? 0);
    const cacheWriteTokens = Math.max(0, args.cacheWriteTokens ?? 0);
    const units = { inputTokens: Math.max(0, args.inputTokens - cacheReadTokens - cacheWriteTokens), outputTokens: args.outputTokens, cacheReadTokens, cacheWriteTokens };
    await recordUsage(ctx, { companyId: run.companyId, memberId: run.initiatedBy, feature: "chat", capability: "chat", model: { provider: args.provider as never, model: args.providerModel, rates }, runId: run._id, units, outcome: "ok" });
    await ctx.db.patch(run._id, { model: args.model, usage: { inputTokens: run.usage.inputTokens + args.inputTokens, outputTokens: run.usage.outputTokens + args.outputTokens }, heartbeatAt: Date.now() });
    const month = monthOf(run.startedAt);
    const row = await usageRow(ctx, run.companyId, month);
    if (row) await ctx.db.patch(row._id, { inputTokens: row.inputTokens + args.inputTokens, outputTokens: row.outputTokens + args.outputTokens });
    return null;
  },
});

/** The result of tool work performed outside the database (lib/chat/work.ts), recorded on its step. */
export const completeStep = internalMutation({
  args: { runId: v.id("chatRuns"), stepId: v.id("chatActionSteps"), result: v.string() },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.stepId);
    if (!step || step.runId !== args.runId || step.status !== "running") return { content: "This step was already closed." };
    const result = JSON.parse(args.result) as { ok: true; summary: string; data: Record<string, unknown>; usage?: { feature: "photo_review" | "video_review" | "document_search"; capability: "image_understanding" | "video_understanding" | "embed"; provider: string; model: string; inputTokens?: number; outputTokens?: number } } | { ok: false; why: string; kind: string };
    if (result.ok && result.usage) {
      const entry = REGISTRY[result.usage.capability].primary;
      await recordUsage(ctx, { companyId: step.companyId, memberId: step.initiatedBy, feature: result.usage.feature, capability: result.usage.capability, model: { provider: entry.provider, model: result.usage.model, rates: entry.rates }, runId: args.runId, units: { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens }, outcome: "ok" });
    }
    return { content: await finishDeferred(ctx, step, result) };
  },
});

export const addNotice = internalMutation({
  args: { runId: v.id("chatRuns"), text: v.string() },
  handler: async (ctx, args) => {
    const run = await liveRun(ctx, args.runId);
    if (run) await addPart(ctx, run.assistantMessageId, { kind: "notice", tone: "info", text: args.text });
    return null;
  },
});

/** What this run already did, in words, for a reply that was stopped or failed part-way. */
async function effectsSoFar(ctx: MutationCtx, run: Doc<"chatRuns">): Promise<string[]> {
  const steps = await ctx.db
    .query("chatActionSteps")
    .withIndex("by_company_run", (q) => q.eq("companyId", run.companyId).eq("runId", run._id))
    .take(100);
  return steps.filter((step) => step.status === "done" || step.status === "proposed").filter((step) => TOOL_BY_NAME.get(step.tool)?.kind !== "read" && !["calculate", "price_service"].includes(step.tool)).map((step) => step.summary ?? pastTense(actionLabel(step.tool)));
}

async function close(ctx: MutationCtx, run: Doc<"chatRuns">, given: RunStatus, error?: string, notice?: string, more = false) {
  const now = Date.now();
  const waiting = await ctx.db
    .query("chatActionSteps")
    .withIndex("by_company_conversation_created", (q) => q.eq("companyId", run.companyId).eq("conversationId", run.conversationId))
    .order("desc")
    .take(200);
  // A run that ended waiting for an approval the person has already given (while the answer was still being written)
  // waits for nothing: it is complete, and the chat is not left marked as needing approval (platform review P4-084).
  const status: RunStatus = given === "awaiting_approval" && !waiting.some((step) => step.runId === run._id && step.status === "awaiting_approval") ? "completed" : given;
  await ctx.db.patch(run._id, { status, error, endedAt: now, heartbeatAt: now });
  // An answer that was given is charged once; a stopped or failed one releases its credits.
  if (run.executionId) await finishExecution(ctx, run.executionId, status === "completed" || status === "awaiting_approval" || status === "needs_input" ? { completedUnits: 1 } : { ended: status === "stopped" ? "canceled" : "failed" });
  const message = await ctx.db.get(run.assistantMessageId);
  if (message) {
    if (notice) await addPart(ctx, message._id, { kind: "notice", tone: "info", text: notice });
    if (status === "stopped" || status === "failed") {
      const done = await effectsSoFar(ctx, run);
      const lead = status === "stopped" ? "Stopped." : (error ?? "This response failed.");
      const tail = done.length ? ` Already carried out before that, and not undone: ${done.join("; ")}.` : status === "stopped" ? " Nothing was carried out." : " Nothing was carried out.";
      await addPart(ctx, message._id, { kind: "notice", tone: status === "failed" ? "error" : "warning", text: `${lead}${tail}` });
    }
    await ctx.db.patch(message._id, { status: status === "failed" ? "failed" : status === "stopped" ? "stopped" : "complete" });
  }
  const conversation = await ctx.db.get(run.conversationId);
  if (conversation && conversation.shelf !== "deleted") await setState(ctx, conversation._id, stateAfter(status, waiting.some((step) => step.status === "awaiting_approval")));
  await afterAnswer(ctx, run, { more: more && status === "completed", decided: given === "awaiting_approval" && status === "completed" });
}

export const finish = internalMutation({
  args: { runId: v.id("chatRuns"), status: runStatusValidator, error: v.optional(v.string()), notice: v.optional(v.string()), /** It reached its limit with work left: the next run goes on (lib/chat/start.ts). */ more: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const run = await liveRun(ctx, args.runId);
    // Already closed, for example by the sweep: the first ending stands.
    if (!run) return null;
    const more = args.more === true && (run.carried ?? 0) < MAX_CARRIED;
    await close(ctx, run, args.status, args.error, args.more && !more ? "This is a long one and there is more to do. Send “continue” and I'll go on from here." : args.notice, more);
    return null;
  },
});

/** Runs whose worker stopped reporting are closed honestly, so nothing waits forever on a dead run. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - STALE_MS;
    for (const status of ["running", "queued"] as const) {
      const stale = await ctx.db
        .query("chatRuns")
        .withIndex("by_status_heartbeat", (q) => q.eq("status", status).lt("heartbeatAt", cutoff))
        .take(50);
      for (const run of stale) await close(ctx, run, "failed", "This response was interrupted before it finished. Retry to continue; actions already carried out will not be repeated.");
    }
    return null;
  },
});

/** Removes a deleted chat's messages and its files, a batch at a time. Its action receipts stay. */
export const purgeMessages = internalMutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation || conversation.shelf !== "deleted") return null;
    const batch = await ctx.db
      .query("chatMessages")
      .withIndex("by_company_conversation_seq", (q) => q.eq("companyId", conversation.companyId).eq("conversationId", conversation._id))
      .take(200);
    for (const message of batch) {
      for (const file of message.attachments ?? []) {
        const upload = await ctx.db
          .query("chatUploads")
          .withIndex("by_storage", (q) => q.eq("storageId", file.storageId))
          .unique();
        if (upload) await ctx.db.delete(upload._id);
        try {
          await ctx.storage.delete(file.storageId);
        } catch {
          // Already gone.
        }
      }
      await ctx.db.delete(message._id);
    }
    if (batch.length === 200) await ctx.scheduler.runAfter(0, internal.chatRuns.purgeMessages, { conversationId: conversation._id });
    return null;
  },
});

type Reader = Pick<ActionCtx, "storage" | "runQuery" | "runMutation">;

async function readAttachment(ctx: Reader, storageId: Id<"_storage">): Promise<{ text: string | null; note?: string }> {
  const read = await readStoredFile(ctx, storageId);
  if (!read.ok) return { text: null, note: read.words };
  const blob = read.blob;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await blob.arrayBuffer());
    if (!text.trim()) return { text: null, note: "The file is empty." };
    return text.length > ATTACHMENT_CHARS ? { text: `${text.slice(0, ATTACHMENT_CHARS)}\n[The rest of the file was not read: it is longer than ${ATTACHMENT_CHARS} characters.]`, note: "Only the first part was read." } : { text };
  } catch {
    return { text: null, note: "The file is not readable text." };
  }
}

/**
 * A Word (.docx) file: its paragraphs are copied out here, by Selestial's own size-capped unzip, and only that
 * text goes to the model, as data like any other attachment. Formatting, images and tracked changes are not read.
 */
async function readWordAttachment(ctx: Reader, storageId: Id<"_storage">): Promise<{ text: string | null; note?: string }> {
  const read = await readStoredFile(ctx, storageId);
  if (!read.ok) return { text: null, note: read.words };
  const blob = read.blob;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (sniff(bytes, "file.docx").format !== "docx") return { text: null, note: "This isn't a Word (.docx) file. Save it again as .docx, or as a PDF." };
  const opened = docxText(bytes, inflateRaw);
  if (!opened.ok) return { text: null, note: opened.why };
  const text = cleanText(opened.text);
  if (!text) return { text: null, note: "The file has no text in it." };
  const note = "Read as text: formatting and pictures aren't included.";
  return text.length > ATTACHMENT_CHARS ? { text: `${text.slice(0, ATTACHMENT_CHARS)}\n[The rest of the file was not read: it is longer than ${ATTACHMENT_CHARS} characters.]`, note: `Only the first part was read. ${note}` } : { text, note };
}

export const execute = internalAction({
  args: { runId: v.id("chatRuns") },
  handler: async (plain, args): Promise<null> => {
    // A write the database turned away for a moment is asked again, instead of ending the answer (agents/runtime/steady.ts).
    const ctx = steadyCtx(plain);
    const started: { startedAt: number; limits: Doc<"chatRuns">["limits"]; executionId: Id<"aiExecutions"> | null } | null = await ctx.runMutation(internal.chatRuns.begin, { runId: args.runId });
    if (!started) return null;
    const finish = async (status: RunStatus, error?: string, notice?: string, more = false): Promise<null> => {
      await ctx.runMutation(internal.chatRuns.finish, { runId: args.runId, status, error, notice, ...(more ? { more } : {}) });
      return null;
    };

    const loaded: Loaded | null = await ctx.runQuery(internal.chatRuns.load, { runId: args.runId });
    if (!loaded) return finish("failed", "This chat or your membership is no longer available, so nothing was answered.");
    const spend = paidAi(ctx, { payer: { companyId: loaded.companyId }, agent: "chat", what: "chat.answer", leaseMs: 6 * 60_000 });
    // The model they chose can't answer now: the usual one does, and says so, rather than nobody.
    const wanted = loaded.modelUnavailable ? null : chatModel(loaded.chatSetting, loaded.modelKey, spend);
    const instead = !wanted?.model && loaded.modelKey !== DEFAULT_CHAT_MODEL;
    const choice = instead || !wanted ? chatModel(loaded.chatSetting, DEFAULT_CHAT_MODEL, spend) : wanted;
    if (!choice.model) return finish("failed", choice.why);
    // Credits are held before the model is called. Without a verified hold, nothing is answered.
    if (!started.executionId) return finish("failed", "This answer has no credit hold, so it was not started. Nothing was charged.");
    const held = await reserveExecution(ctx, started.executionId);
    if (!held.ok) return finish("failed", held.message);
    if (instead) await ctx.runMutation(internal.chatRuns.addNotice, { runId: args.runId, text: "The model you chose isn't available right now, so Selestial's usual one is answering." });
    let model = choice.model;
    let label = choice.label;
    let switched = false;

    // Attached files are read here, as data. A file that cannot be read is said so, visibly.
    const files = new Map<string, { text: string | null; note?: string; binary?: { kind: "pdf" | "image"; mediaType: string; data: string } }>();
    for (const message of loaded.history) {
      for (const file of message.attachments) {
        const kind = file.contentType === "application/pdf" ? "pdf" : file.contentType.startsWith("image/") ? "image" : null;
        if (file.state === "unreadable") files.set(file.storageId, { text: null, note: file.note });
        else if (kind) {
          // A PDF or an image goes to the model as a file with the latest message; earlier ones are named only.
          const what = kind === "pdf" ? "A PDF" : "An image";
          if (message.messageId !== loaded.currentMessageId) files.set(file.storageId, { text: `(${what} attached earlier in this chat. Ask for it again to see it.)` });
          else {
            const read = await readStoredFile(ctx, file.storageId);
            files.set(file.storageId, read.ok ? { text: kind === "pdf" ? "(Sent as a document.)" : "(Sent as an image.)", binary: { kind, mediaType: file.contentType, data: bytesToBase64(new Uint8Array(await read.blob.arrayBuffer())) } } : { text: null, note: read.words });
          }
        } else if (file.contentType === WORD_TYPE) files.set(file.storageId, await readWordAttachment(ctx, file.storageId));
        else files.set(file.storageId, await readAttachment(ctx, file.storageId));
      }
    }
    const current = loaded.history.find((message) => message.messageId === loaded.currentMessageId);
    if (current?.attachments.some((file) => file.state === "pending")) {
      await ctx.runMutation(internal.chatRuns.markAttachments, {
        messageId: loaded.currentMessageId,
        results: current.attachments.filter((file) => file.state === "pending").map((file) => {
          const read = files.get(file.storageId)!;
          return { storageId: file.storageId, state: read.text === null ? ("unreadable" as const) : ("read" as const), note: read.note };
        }),
      });
    }

    // What a picture or a PDF costs is only known for Claude's models, so no other is sent one (lib/aiBudget/tariffs.ts).
    // Claude reads it instead, and the person is told, rather than their question being refused.
    if (current?.attachments.some((file) => files.get(file.storageId)?.binary) && !readsFiles(loaded.modelKey)) {
      const reader = chatModel(loaded.chatSetting, DEFAULT_CHAT_MODEL, spend);
      if (!reader.model) return finish("failed", reader.why);
      model = reader.model;
      label = reader.label;
      await ctx.runMutation(internal.chatRuns.addNotice, { runId: args.runId, text: `${chatModelOption(DEFAULT_CHAT_MODEL)!.label} answered this, because the model you chose can't open files here.` });
    }

    const messages: ModelMessage[] = loaded.history.map((message) => {
      if (message.role !== "user") return { role: "assistant", content: message.text };
      const words = userTurn({ text: message.text, page: message.page, records: message.records, attachments: message.attachments.map((file) => ({ name: file.name, text: files.get(file.storageId)?.text ?? null, note: files.get(file.storageId)?.note })) });
      const sent = message.attachments.map((file) => ({ name: file.name, binary: files.get(file.storageId)?.binary })).filter((file): file is { name: string; binary: { kind: "pdf" | "image"; mediaType: string; data: string } } => Boolean(file.binary));
      if (sent.length === 0) return { role: "user", content: words };
      // Files first, then the words that refer to them. A file is data, as the system prompt says.
      return {
        role: "user",
        content: [
          ...sent.map((file) =>
            file.binary.kind === "pdf"
              ? { type: "document", title: file.name.slice(0, 200), source: { type: "base64", media_type: "application/pdf", data: file.binary.data } }
              : { type: "image", source: { type: "base64", media_type: file.binary.mediaType, data: file.binary.data } },
          ),
          { type: "text", text: words },
        ],
      };
    });
    const deadline = started.startedAt + started.limits.maxMs;
    let status: RunStatus = "completed";
    let error: string | undefined;
    let notice: string | undefined;
    let more = false;
    let cutOff = 0;
    let dropped = 0;
    /** What was written of a turn that broke off, so whoever goes on with it neither repeats it nor starts over. */
    const keepWritten = (words: string) => {
      if (!words.trim()) return;
      messages.push({ role: "assistant", content: words.trimEnd() }, { role: "user", content: "From Selestial: the connection dropped there. Go on exactly where it stopped, without repeating or introducing anything. If you were asking for an action, it was not run: ask for it again." });
    };

    try {
      for (let step = 0; ; step += 1) {
        const gate = await ctx.runMutation(internal.chatRuns.checkpoint, { runId: args.runId });
        if (!gate.go) {
          status = gate.why === "stopped" ? "stopped" : "failed";
          error = gate.why === "membership" ? "Your membership in this company changed, so the response stopped." : gate.why === "gone" ? "The chat was deleted." : undefined;
          break;
        }
        if (step >= started.limits.maxSteps || Date.now() > deadline) {
          more = true;
          break;
        }

        const controller = new AbortController();
        let buffer = "";
        let flushedAt = Date.now();
        let stopped = false;
        let lastMoment = false;
        let written = "";
        let chain: Promise<void> = Promise.resolve();
        const flush = async () => {
          if (!buffer) return;
          const text = buffer;
          buffer = "";
          const answer = await ctx.runMutation(internal.chatRuns.appendText, { runId: args.runId, text });
          if (answer.stop && !stopped) {
            stopped = true;
            controller.abort();
          }
        };
        const onText = (delta: string) => {
          buffer += delta;
          written += delta;
          if (Date.now() - flushedAt >= 300) {
            flushedAt = Date.now();
            chain = chain.then(flush);
          }
        };

        let reply;
        try {
          reply = await whileAlive(ctx, args.runId, model.respond({ system: loaded.system, messages, tools: loaded.tools, maxTokens: started.limits.maxOutputTokens, signal: controller.signal, onText }), (answer) => {
            if (answer.stop) stopped = true;
            else if (Date.now() - started.startedAt > LAST_MOMENT_MS) lastMoment = true;
            if (stopped || lastMoment) controller.abort();
          });
        } catch (failure) {
          await chain;
          await flush();
          if (stopped) {
            status = "stopped";
            break;
          }
          if (lastMoment) {
            more = true;
            break;
          }
          // An outage or a rate limit, after the provider's own retries: the stand-in continues from the
          // same conversation, with the tool results already carried out, and repeats none of them.
          // A refusal or a bad request never switches providers.
          if (failure instanceof ModelError && failure.fallbackEligible && choice.fallback && !switched) {
            switched = true;
            model = choice.fallback.model;
            label = choice.fallback.label;
            await ctx.runMutation(internal.chatRuns.addNotice, { runId: args.runId, text: `The chosen model was unavailable, so a backup model continued this answer. Nothing already done was repeated.` });
            keepWritten(written);
            step -= 1;
            continue;
          }
          // The connection dropped part way. No action of this turn was run, so the same turn is asked for again.
          if (failure instanceof ModelError && failure.dropped && dropped < DROPPED_WAITS_MS.length) {
            await new Promise((resolve) => setTimeout(resolve, DROPPED_WAITS_MS[dropped]));
            dropped += 1;
            keepWritten(written);
            step -= 1;
            continue;
          }
          throw failure;
        }
        await chain;
        await flush();
        await ctx.runMutation(internal.chatRuns.addUsage, { runId: args.runId, inputTokens: reply.usage.inputTokens, outputTokens: reply.usage.outputTokens, cacheReadTokens: reply.usage.cacheReadTokens, cacheWriteTokens: reply.usage.cacheWriteTokens, model: `${model.name}:${reply.model}`, provider: label.split(":")[0], providerModel: label.startsWith("openrouter:") ? label.slice("openrouter:".length) : reply.model });
        if (stopped) {
          status = "stopped";
          break;
        }
        if (reply.stop === "refusal") {
          notice = "The model declined to answer this. Try rephrasing what you need.";
          break;
        }
        // Cut off at its length limit: it goes on where it stopped. An action that was cut off may have lost its end, so none
        // of that turn's are carried out; the model asks for them again.
        if (reply.stop === "max_tokens") {
          cutOff += 1;
          if (cutOff > MAX_CUT_OFF) {
            notice = "This answer is very long. Send “continue” and I'll go on from here.";
            break;
          }
          messages.push({ role: "assistant", content: reply.content });
          messages.push(reply.toolCalls.length > 0 ? model.toolResults(reply.toolCalls.map((call) => ({ id: call.id, content: "Not run: your answer reached its length limit before this was complete. Ask for it again on its own, with less text around it.", isError: true }))) : { role: "user", content: "From Selestial: your answer reached its length limit. Go on exactly where it stopped, without repeating or introducing anything." });
          continue;
        }
        if (reply.toolCalls.length === 0) break;

        messages.push({ role: "assistant", content: reply.content });
        const results: { id: string; content: string; isError: boolean }[] = [];
        let waiting = false;
        let followUp = false;
        let halted = false;
        for (const call of reply.toolCalls) {
          if (halted) {
            results.push({ id: call.id, content: "Not run: the response was stopped.", isError: true });
            continue;
          }
          if (call.name === "ask_followup") {
            const input = (call.input ?? {}) as { question?: unknown; options?: unknown };
            const options = Array.isArray(input.options) ? input.options.filter((option): option is string => typeof option === "string") : [];
            if (typeof input.question === "string" && options.length >= 2) {
              await ctx.runMutation(internal.chatRuns.addChoices, { runId: args.runId, question: input.question, options });
              followUp = true;
              results.push({ id: call.id, content: "Shown to the person. Stop and wait for their answer.", isError: false });
            } else results.push({ id: call.id, content: "A question and at least two options are needed.", isError: true });
            continue;
          }
          let answer;
          try {
            answer = await ctx.runMutation(internal.chatRuns.runStep, { runId: args.runId, toolUseId: call.id, name: call.name, input: JSON.stringify(call.input ?? null) });
          } catch {
            // One step that broke is undone whole, and never ends the answer: the model is told, and finds another way.
            results.push({ id: call.id, content: JSON.stringify({ status: "not_run", why: "This step broke and nothing of it was kept. Try another way, or do the rest and say in plain words what is left." }), isError: true });
            continue;
          }
          if (answer.halt) halted = true;
          waiting ||= answer.waiting;
          let content = answer.content;
          if (answer.deferred) {
            const result = await whileAlive(ctx, args.runId, performWork(ctx, { companyId: loaded.companyId, memberId: loaded.memberId, work: answer.deferred.work, setting: "setting" in answer.deferred ? answer.deferred.setting : null }));
            content = (await ctx.runMutation(internal.chatRuns.completeStep, { runId: args.runId, stepId: answer.deferred.stepId, result: JSON.stringify(result) })).content;
          }
          results.push({ id: call.id, content, isError: answer.isError });
        }
        messages.push(model.toolResults(results));
        if (halted) {
          status = "stopped";
          break;
        }
        if (followUp) {
          status = "needs_input";
          break;
        }
        if (waiting) {
          status = "awaiting_approval";
          break;
        }
      }
    } catch (failure) {
      status = "failed";
      error = failure instanceof ModelError ? failure.message : "Something went wrong while answering. Try again.";
    }
    await finish(status, error, notice, more);
    return null;
  },
});

/** What Selestial found happening across the business (convex/intelligence), added to Chat's business context. */
async function withSituations(ctx: QueryCtx, company: Doc<"companies">, business: string): Promise<string> {
  const lines = await situationLines(ctx, company._id);
  return lines.length ? `${business}\n- Happening now, found by Selestial's checks:\n${lines.map((line) => `  ${line}`).join("\n")}` : business;
}
