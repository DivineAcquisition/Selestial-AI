/**
 * Growth AI: reassesses a conversation after a reply, or drafts a message for a person
 * (docs/growth/00-architecture.md, "AI authority").
 *
 * Order of checks: deterministic escalations on what came in (pricing, contract, migration, dates, complaints,
 * sensitive), the daily AI budget, the model, then the draft checks (no money, dates, guarantees, contract terms,
 * migration commitments or unapproved links). Anything that fails becomes a task for a person with the reason.
 * An automated reply is queued like any other message and checked once more when it sends.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { REGISTRY } from "./lib/ai/registry";
import { staffMutation } from "./lib/builders";
import { userError } from "./lib/errors";
import { callModel, costUnits, promptOf, type KnowledgeItem } from "./lib/growth/ai";
import { checkDraft, inboundEscalations } from "./lib/growth/aiGuard";
import { queueMessage } from "./lib/growth/outbound";
import { ensureConversation, growthSettings, openTask } from "./lib/growth/records";
import { TIMELINE_WORDS } from "./lib/growth/triage";

const DAY = 86_400_000;
/** What was really said. A reply that waits, failed or may not have gone is not something the prospect was told. */
const SAID: readonly Doc<"growthMessages">["status"][] = ["sent", "delivered", "received"];

export const material = internalQuery({
  args: { runId: v.id("growthAiRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.state !== "queued") return null;
    const p = await ctx.db.get(run.prospectId);
    if (!p) return null;
    const settings = await growthSettings(ctx);
    const source = run.sourceMessageId ? await ctx.db.get(run.sourceMessageId) : null;
    const conv = run.conversationId ? await ctx.db.get(run.conversationId) : null;
    const recent = conv
      ? await ctx.db
          .query("growthMessages")
          .withIndex("by_conversation", (q) => q.eq("conversationId", conv._id))
          .order("desc")
          .take(12)
      : [];
    const knowledge: KnowledgeItem[] = [];
    for (const kind of ["fact", "offer", "answer", "link"] as const) {
      const rows = await ctx.db
        .query("growthKnowledge")
        .withIndex("by_kind", (q) => q.eq("kind", kind))
        .take(60);
      for (const k of rows) if (k.approved && !k.archived) knowledge.push({ id: k._id, kind: k.kind, title: k.title, body: k.body, url: k.url ?? null });
    }
    if (settings.bookingUrl) knowledge.push({ id: "booking_link", kind: "link", title: "Booking link", body: "Where to book a call", url: settings.bookingUrl });
    const spentToday = (
      await ctx.db
        .query("growthAiRuns")
        .withIndex("by_created", (q) => q.gte("createdAt", Date.now() - DAY))
        .take(1000)
    ).reduce((sum, r) => sum + (r.costMicros ?? 0), 0);
    const context = [
      p.name ? `Name: ${p.name}` : null,
      p.company ? `Company: ${p.company}` : null,
      `Stage: ${p.stage.replace(/_/g, " ")}`,
      p.profile?.bottleneck ? `Bottleneck they described: ${p.profile.bottleneck}` : null,
      p.profile?.currentSoftware ? `Current software: ${p.profile.currentSoftware}` : null,
      p.profile?.timeline ? `Timeline: ${TIMELINE_WORDS[p.profile.timeline]}` : null,
      p.nextAction ? `Agreed next step: ${p.nextAction}` : null,
      p.triage?.focus ? `Recommended first focus: ${p.triage.focus}` : null,
    ].filter((line): line is string => Boolean(line));
    const channel: "sms" | "email" = source?.channel === "email" ? "email" : source?.channel === "sms" ? "sms" : p.email ? "email" : "sms";
    return {
      run: { trigger: run.trigger, prospectId: run.prospectId },
      source: source ? { id: source._id, body: source.body, at: source.createdAt, subject: source.subject ?? null } : null,
      turns: recent.reverse().filter((m) => m.direction !== "note" && SAID.includes(m.status)).map((m) => ({ from: m.direction === "inbound" ? ("them" as const) : ("selestial" as const), channel: m.channel, text: m.body })),
      knowledge,
      settings: { tone: settings.tone, senderName: settings.senderName, escalation: settings.escalation, budgetUnits: settings.limits.dailyAiBudgetCents * 100, automation: settings.automation },
      spentToday,
      context,
      channel,
    };
  },
});

const ruleValidator = v.object({ rule: v.string(), ok: v.boolean(), why: v.string() });

export const finish = internalMutation({
  args: {
    runId: v.id("growthAiRuns"),
    decision: v.union(v.literal("reply"), v.literal("escalate"), v.literal("no_action"), v.literal("draft")),
    channel: v.union(v.literal("sms"), v.literal("email")),
    draft: v.optional(v.string()),
    subject: v.optional(v.string()),
    summary: v.optional(v.string()),
    escalation: v.optional(v.string()),
    rules: v.array(ruleValidator),
    references: v.array(v.object({ table: v.string(), id: v.string(), label: v.string() })),
    model: v.optional(v.string()),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    costMicros: v.optional(v.number()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.state === "done" || run.state === "failed") return null;
    const now = Date.now();
    let messageId: Id<"growthMessages"> | undefined;
    if (args.decision === "reply" && args.draft) {
      // Still current? A newer message from them, or a person taking over, makes this reply out of date.
      const conv = await ensureConversation(ctx, run.prospectId);
      const stale = (conv.lastInboundAt ?? 0) > run.createdAt || Boolean(conv.takeover);
      if (stale) {
        await ctx.db.patch(run._id, { state: "done", decision: "no_action", summary: conv.takeover ? "A person took over before the reply was ready." : "They wrote again; a newer assessment replaces this one.", rules: args.rules, references: args.references, finishedAt: now, ...(args.model ? { model: args.model } : {}), ...(args.costMicros !== undefined ? { costMicros: args.costMicros } : {}) });
        return null;
      }
      messageId = await queueMessage(ctx, { prospectId: run.prospectId, channel: args.channel, body: args.draft, subject: args.channel === "email" ? (args.subject ?? "Re: Selestial") : undefined, author: { kind: "ai", aiRunId: run._id }, aiRunId: run._id });
    }
    if (args.decision === "escalate") {
      await openTask(ctx, run.prospectId, `AI handed this to you: ${args.escalation?.slice(0, 120) || "needs a person"}`, "ai_escalation", { detail: [args.summary, args.escalation].filter(Boolean).join(" — "), messageId: run.sourceMessageId });
    }
    if (args.decision === "no_action" && run.conversationId) {
      const conv = await ctx.db.get(run.conversationId);
      // A message that came while this one was being read still needs its own answer.
      if (conv && conv.needsReply && (conv.lastInboundAt ?? 0) <= run.createdAt) await ctx.db.patch(conv._id, { needsReply: false });
    }
    await ctx.db.patch(run._id, {
      state: args.error && args.decision !== "escalate" ? "failed" : "done",
      decision: args.decision,
      ...(args.draft ? { draft: args.draft.slice(0, 2000) } : {}),
      ...(args.summary ? { summary: args.summary.slice(0, 300) } : {}),
      ...(args.escalation ? { escalation: args.escalation.slice(0, 300) } : {}),
      rules: args.rules,
      references: args.references,
      ...(args.model ? { model: args.model } : {}),
      ...(args.inputTokens !== undefined ? { inputTokens: args.inputTokens } : {}),
      ...(args.outputTokens !== undefined ? { outputTokens: args.outputTokens } : {}),
      ...(args.costMicros !== undefined ? { costMicros: args.costMicros } : {}),
      ...(messageId ? { messageId } : {}),
      ...(args.error ? { error: args.error.slice(0, 300) } : {}),
      finishedAt: now,
    });
    return null;
  },
});

export const markWorking = internalMutation({
  args: { runId: v.id("growthAiRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (run?.state === "queued") await ctx.db.patch(run._id, { state: "working" });
  },
});

export const assess = internalAction({
  args: { runId: v.id("growthAiRuns") },
  handler: async (ctx, args): Promise<string> => {
    const m = await ctx.runQuery(internal.growthAi.material, { runId: args.runId });
    if (!m) return "missing";
    await ctx.runMutation(internal.growthAi.markWorking, { runId: args.runId });
    const draftMode = m.run.trigger === "staff_draft";
    const rules: { rule: string; ok: boolean; why: string }[] = [];
    const references: { table: string; id: string; label: string }[] = m.source ? [{ table: "growthMessages", id: m.source.id, label: "Their message" }] : [];
    const escalate = (why: string, extra: { error?: string } = {}) => ctx.runMutation(internal.growthAi.finish, { runId: args.runId, decision: draftMode ? "draft" : "escalate", channel: m.channel, escalation: why, summary: draftMode ? `No draft: ${why}` : undefined, rules, references, ...extra });

    if (m.source && !draftMode) {
      const flags = inboundEscalations(m.source.body).filter((e) => e.key === "opt_out" || e.key === "sensitive" || m.settings.escalation[e.key as keyof typeof m.settings.escalation] !== false);
      for (const e of flags) rules.push({ rule: `inbound_${e.key}`, ok: false, why: e.why });
      if (flags.length) {
        await escalate(flags.map((f) => f.why).join("; "));
        return "escalated";
      }
      rules.push({ rule: "inbound", ok: true, why: "Nothing in their message needs a person by rule" });
    }
    if (m.spentToday >= m.settings.budgetUnits) {
      rules.push({ rule: "budget", ok: false, why: "Today's AI budget is used up" });
      await escalate("Today's AI budget is used up");
      return "budget";
    }
    rules.push({ rule: "budget", ok: true, why: "Within today's AI budget" });
    const model = REGISTRY.chat.primary;
    let result;
    try {
      result = await callModel(paidAi(ctx, { payer: { platform: "growth" }, agent: "platform", what: "platform.growth_reply" }), model, promptOf({ knowledge: m.knowledge, turns: m.turns, tone: m.settings.tone, senderName: m.settings.senderName, channel: m.channel, mode: draftMode ? "draft" : "reply", context: m.context }));
    } catch (error) {
      const notConfigured = error instanceof Error && /ANTHROPIC_API_KEY/.test(error.message);
      rules.push({ rule: "model", ok: false, why: notConfigured ? "AI isn't set up yet" : "The AI model didn't answer" });
      await escalate(notConfigured ? "AI isn't set up yet, so a person answers" : "The AI model didn't answer, so a person answers", { error: notConfigured ? undefined : "Model call failed" });
      return "model_failed";
    }
    const cost = costUnits(model, result.inputTokens, result.outputTokens);
    const usage = { model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens, ...(cost !== null ? { costMicros: cost } : {}) };
    const known = new Set(m.knowledge.map((k) => k.id));
    for (const id of result.answer.knowledgeUsed) if (known.has(id)) references.push({ table: id === "booking_link" ? "growthSettings" : "growthKnowledge", id, label: m.knowledge.find((k) => k.id === id)!.title });
    if (result.answer.decision === "no_action" && !draftMode) {
      await ctx.runMutation(internal.growthAi.finish, { runId: args.runId, decision: "no_action", channel: m.channel, summary: result.answer.summary, rules, references, ...usage });
      return "no_action";
    }
    if (result.answer.decision === "escalate") {
      rules.push({ rule: "model_escalated", ok: false, why: result.answer.escalation || "The model judged this needs a person" });
      await ctx.runMutation(internal.growthAi.finish, { runId: args.runId, decision: draftMode ? "draft" : "escalate", channel: m.channel, summary: result.answer.summary, escalation: result.answer.escalation || "Needs a person", draft: draftMode ? result.answer.reply || undefined : undefined, rules, references, ...usage });
      return "escalated";
    }
    const approvedText = m.knowledge.map((k) => `${k.title} ${k.body}`).join("\n");
    const approvedUrls = m.knowledge.map((k) => k.url).filter((url): url is string => Boolean(url));
    const check = checkDraft(result.answer.reply, { approvedText, approvedUrls });
    for (const p of check.problems) rules.push({ rule: p.rule, ok: false, why: p.why });
    if (check.ok) rules.push({ rule: "draft", ok: true, why: "The draft states only approved facts and links" });
    if (draftMode) {
      await ctx.runMutation(internal.growthAi.finish, { runId: args.runId, decision: "draft", channel: m.channel, draft: result.answer.reply, summary: check.ok ? result.answer.summary : `Check before sending: ${check.problems.map((p) => p.why).join("; ")}`, rules, references, ...usage });
      return "drafted";
    }
    if (!check.ok) {
      await ctx.runMutation(internal.growthAi.finish, { runId: args.runId, decision: "escalate", channel: m.channel, summary: result.answer.summary, escalation: `The AI's reply broke a rule (${check.problems.map((p) => p.why).join("; ")}), so it wasn't sent`, draft: result.answer.reply, rules, references, ...usage });
      return "escalated";
    }
    await ctx.runMutation(internal.growthAi.finish, { runId: args.runId, decision: "reply", channel: m.channel, draft: result.answer.reply, subject: m.source?.subject ? (m.source.subject.toLowerCase().startsWith("re:") ? m.source.subject : `Re: ${m.source.subject}`) : undefined, summary: result.answer.summary, rules, references, ...usage });
    return "replied";
  },
});

/** A person asks for a draft. Nothing is sent: the draft appears on the thread to edit. */
export const requestDraft = staffMutation({
  capability: "growth.send",
  args: { prospectId: v.id("prospects") },
  handler: async (ctx, args) => {
    const p = await ctx.db.get(args.prospectId);
    if (!p || p.mergedInto) throw userError("That contact no longer exists.");
    const conv = await ensureConversation(ctx, p._id);
    const last = await ctx.db
      .query("growthMessages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conv._id))
      .order("desc")
      .filter((q) => q.eq(q.field("direction"), "inbound"))
      .first();
    const runId = await ctx.db.insert("growthAiRuns", { prospectId: p._id, conversationId: conv._id, trigger: "staff_draft", state: "queued", rules: [], references: [], createdAt: Date.now(), ...(last ? { sourceMessageId: last._id } : {}) });
    await ctx.scheduler.runAfter(0, internal.growthAi.assess, { runId });
    return runId;
  },
});
