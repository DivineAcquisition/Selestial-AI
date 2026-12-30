/**
 * Starting an answer in Company Chat, and keeping one going. A person asks once: what they asked for is carried through,
 * past an approval, a refusal that was cleared, or the most one run may do, without asking them to say "continue".
 *
 *   Decided     every approval a run waited on is decided, and at least one was given: the next run goes on from there.
 *               An approval that no longer applied goes on too, so a new preview is put up instead of a dead end.
 *   Long work   a run that reached its limit is followed by the next one, at most MAX_CARRIED times in a row.
 *   Meanwhile   a message sent while an answer is being written is kept, and answered as soon as that one ends.
 *
 * Every answer uses the company's credits, one that goes on too (the Owner's decision of December 30, 2026), and is charged
 * only once it is given. Going on only ever starts from a person's press or within MAX_CARRIED, so it can't run on by itself.
 * Without the credits for it nothing more is done, and the chat says so. Everything a tool checks is checked again.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { chatModelOption, DEFAULT_CHAT_MODEL } from "../ai/chatModels";
import { openExecution } from "../billing/executions";
import { chatLink } from "./links";
import { currentMember, isLive, lastSeq, latestRun } from "./state";

/** One run: actions have ten minutes in all, and the last answer needs some of them. */
export const LIMITS = { maxSteps: 24, maxMs: 7 * 60 * 1000, maxOutputTokens: 16_000 };
/** Runs that may follow one another because each reached its limit. After that the person is asked. */
export const MAX_CARRIED = 2;

type Started = { ok: true; runId: Id<"chatRuns"> } | { ok: false; message: string };

export async function startAnswer(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; memberId: Id<"members">; conversation: Doc<"conversations">; userMessageId: Id<"chatMessages">; retryOf?: Id<"chatRuns">; /** The run this one goes on from. */ continues?: Id<"chatRuns">; carried?: number },
): Promise<Started> {
  const { company, conversation, userMessageId, retryOf } = input;
  const now = Date.now();
  // One answer is one billable unit, priced by the model's cost class, whoever or whatever started it: one that goes on
  // from another is an answer of its own. Refused here, nothing is saved.
  const option = chatModelOption(conversation.modelKey ?? DEFAULT_CHAT_MODEL) ?? chatModelOption(DEFAULT_CHAT_MODEL)!;
  const opened = await openExecution(ctx, {
    company,
    key: `chat:${userMessageId}:${retryOf ?? (input.continues ? `after:${input.continues}` : "first")}`,
    // The setup workspace is Recruiter's own work, so it is priced and allowed as Recruiter's: it works on the Recruiter plan and never needs Company Chat.
    // Marketing's chat is Marketing's work in the same way.
    agent: conversation.origin?.kind === "recruiter_setup" ? "recruiter" : conversation.origin?.kind === "marketing" ? "marketing" : "chat",
    task: option.cost === "Higher cost" ? "chat_response_advanced" : "chat_response_standard",
    units: 1,
    autonomous: false,
    memberId: input.memberId,
    source: { table: "chatMessages", id: userMessageId },
    origin: "chat",
    link: { label: "Chat conversation", path: chatLink({ kind: "general", id: conversation._id }) },
    // The initial Recruiter setup is free, within a fixed, audited allowance (lib/billing/allowance.ts).
    ...(conversation.origin?.kind === "recruiter_setup" ? { allowance: "recruiter_setup" as const } : {}),
  });
  if (!opened.ok) return { ok: false, message: opened.message };
  const seq = (await lastSeq(ctx, conversation)) + 1;
  const assistantMessageId = await ctx.db.insert("chatMessages", { companyId: company._id, conversationId: conversation._id, seq, role: "assistant", status: "streaming", parts: [], createdAt: now });
  const runId = await ctx.db.insert("chatRuns", {
    companyId: company._id,
    conversationId: conversation._id,
    initiatedBy: input.memberId,
    userMessageId,
    assistantMessageId,
    status: "queued",
    modelKey: conversation.modelKey,
    steps: 0,
    limits: LIMITS,
    usage: { inputTokens: 0, outputTokens: 0 },
    heartbeatAt: now,
    retryOf,
    ...(input.continues ? { continues: input.continues, carried: input.carried ?? 0 } : {}),
    executionId: opened.executionId,
    startedAt: now,
  });
  await ctx.db.patch(assistantMessageId, { runId });
  await ctx.db.patch(conversation._id, { state: "working", updatedAt: now, messageCount: conversation.messageCount + 1 });
  await ctx.scheduler.runAfter(0, internal.chatRuns.execute, { runId });
  return { ok: true, runId };
}

/** Starts the run that goes on from `run`, for the person it works for, while they are still a member. */
async function goOnFrom(ctx: MutationCtx, run: Doc<"chatRuns">, carried: number): Promise<boolean> {
  const company = await ctx.db.get(run.companyId);
  const conversation = await ctx.db.get(run.conversationId);
  if (!company || !conversation || conversation.shelf === "deleted" || !(await currentMember(ctx, run.initiatedBy, run.companyId))) return false;
  const started = await startAnswer(ctx, { company, memberId: run.initiatedBy, conversation, userMessageId: run.userMessageId, continues: run._id, carried });
  if (!started.ok) await sayNotStarted(ctx, conversation, `What was done so far is kept, but I couldn't go on with the rest. ${started.message}`);
  return started.ok;
}

/** Why no answer follows, said in the chat: never silence. */
async function sayNotStarted(ctx: MutationCtx, conversation: Doc<"conversations">, text: string): Promise<void> {
  const now = Date.now();
  await ctx.db.insert("chatMessages", { companyId: conversation.companyId, conversationId: conversation._id, seq: (await lastSeq(ctx, conversation)) + 1, role: "assistant", status: "failed", parts: [{ kind: "notice", tone: "error", text }], createdAt: now });
  await ctx.db.patch(conversation._id, { state: "failed", updatedAt: now, messageCount: conversation.messageCount + 1 });
}

/** Once nothing in the run waits for a decision any more, the work goes on, unless every answer was no. */
export async function goOnOnceDecided(ctx: MutationCtx, runId: Id<"chatRuns">): Promise<boolean> {
  const run = await ctx.db.get(runId);
  // Still being written: it goes on when it ends (chatRuns.close). The person has asked for something else since: that is what counts now.
  if (!run || isLive(run)) return false;
  const conversation = await ctx.db.get(run.conversationId);
  if (!conversation || (await latestRun(ctx, conversation))?._id !== run._id) return false;
  const steps = await ctx.db
    .query("chatActionSteps")
    .withIndex("by_company_run", (q) => q.eq("companyId", run.companyId).eq("runId", run._id))
    .take(200);
  if (steps.some((step) => step.status === "awaiting_approval") || !steps.some((step) => step.decidedAt !== undefined && step.status !== "rejected")) return false;
  return goOnFrom(ctx, run, 0);
}

/** What follows a run that ended: the message sent meanwhile, or the rest of the work. */
export async function afterAnswer(ctx: MutationCtx, run: Doc<"chatRuns">, options: { more: boolean; decided: boolean }): Promise<void> {
  const conversation = await ctx.db.get(run.conversationId);
  const answer = await ctx.db.get(run.assistantMessageId);
  if (!conversation || conversation.shelf === "deleted" || !answer) return;
  const since = await ctx.db
    .query("chatMessages")
    .withIndex("by_company_conversation_seq", (q) => q.eq("companyId", run.companyId).eq("conversationId", run.conversationId).gt("seq", answer.seq))
    .order("desc")
    .take(50);
  const asked = since.find((message) => message.role === "user");
  if (asked) {
    const company = await ctx.db.get(run.companyId);
    if (!company || !(await currentMember(ctx, run.initiatedBy, run.companyId))) return;
    const started = await startAnswer(ctx, { company, memberId: run.initiatedBy, conversation, userMessageId: asked._id });
    if (!started.ok) await sayNotStarted(ctx, conversation, started.message);
    return;
  }
  if (options.more) await goOnFrom(ctx, run, (run.carried ?? 0) + 1);
  else if (options.decided) await goOnOnceDecided(ctx, run._id);
}
