/**
 * Selestial's emails and appointment texts around a booked sales call (docs/sales/demo-follow-up.md).
 *
 *   deliver    at a step's time: claim (every check again, in one transaction), send, settle. One step, one message.
 *   reconcile  a send that got no answer is asked about once more under the same key; the provider replays, never repeats.
 *   sweep      steps that lost their schedule, sends whose worker died, calls that ended with no outcome recorded.
 *   purge      what is no longer needed is deleted.
 *
 * Off until staff turn it on, and even then nothing leaves the deployment unless it also says so (lib/demo/sequence/settings.ts).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { decide, type Outgoing } from "./lib/demo/sequence/dispatch";
import { maskEmail, maskLinks, maskPhone } from "./lib/demo/sequence/copy";
import { bookingOf, closeStep, closeTasks, isOpen, openDemoTask, planCheckIn, stepsOf, syncChain } from "./lib/demo/sequence/engine";
import { applyDemoReceipt, copyRefused, fallBack, receiptFor } from "./lib/demo/sequence/inbound";
import { hostEmail, sendingAllowed, sequenceSettings } from "./lib/demo/sequence/settings";
import { DAY, lastUseful, MINUTE } from "./lib/demo/sequence/time";
import { eraseChain } from "./lib/demo/sequence/retention";
import { sha256 } from "./lib/agreements/hash";
import { emailLayout, emailText, escapeHtml } from "./lib/email/layout";
import { platformSender } from "./lib/email/senders";
import { sendBlocked } from "./lib/environment";
import { suppress } from "./lib/growth/records";
import { emailProvider } from "./lib/messaging/email";
import { messagingProvider } from "./lib/messaging/provider";
import { NO_MESSAGE_ID } from "./lib/messaging/telnyx";

const MAX_ATTEMPTS = 3;
const RETRY_MS = [MINUTE, 5 * MINUTE, 15 * MINUTE];
const STALE_MS = 10 * MINUTE;
const RECONCILE_AFTER_MS = 2 * MINUTE;

const masked = (message: Outgoing) => (message.channel === "sms" ? maskPhone(message.to) : maskEmail(message.to));

type Claimed = { attemptId: Id<"demoAttempts">; key: string; number: number; message: Outgoing };

/** Takes a due step, or says no. Everything is read again here, so two workers, or a cancellation a moment earlier, can't both win. */
export const claim = internalMutation({
  args: { stepId: v.id("demoSteps") },
  handler: async (ctx, args): Promise<Claimed | null> => {
    const now = Date.now();
    let step = await ctx.db.get(args.stepId);
    if (!step || !isOpen(step) || step.dueAt > now + 1000) return null;
    const settings = await sequenceSettings(ctx);
    const before = await ctx.db.get(step.chainId);
    if (!before) return null;
    // The booking may have moved or gone since this was planned.
    if (settings.mode !== "off") await syncChain(ctx, before, settings);
    step = await ctx.db.get(args.stepId);
    const chain = await ctx.db.get(before._id);
    if (!step || !chain || !isOpen(step)) return null;
    const booking = await bookingOf(ctx, chain);
    const decision = await decide(ctx, step, chain, booking, settings, now);

    if (decision.do === "wait") {
      await ctx.db.patch(step._id, { reason: decision.why.slice(0, 200), ...(decision.until ? { dueAt: decision.until } : {}), ...(decision.review ? { state: "review" as const, approvedAt: undefined, approvedBy: undefined } : {}), updatedAt: now });
      if (decision.until) await ctx.scheduler.runAt(decision.until, internal.demoSequence.deliver, { stepId: step._id });
      return null;
    }
    if (decision.do === "close") {
      await closeStep(ctx, step, decision.state, decision.why, decision.next);
      if (decision.task) await openDemoTask(ctx, chain._id, `step:${step._id}`, decision.task, decision.next);
      return null;
    }
    const written = { channel: decision.message.channel, subject: decision.message.subject, body: maskLinks(decision.message.text) };
    if (decision.do === "record") {
      await ctx.db.patch(step._id, { state: "dry_run", ...written, reason: decision.why.slice(0, 200), updatedAt: now });
      if (step.kind === "recap") await planCheckIn(ctx, chain, settings, now);
      if (step.kind === "prep") await closeTasks(ctx, chain._id, "draft:");
      return null;
    }
    // A retry is the same message under the same key, so whatever the provider did with the first, it isn't sent twice.
    const earlier = await ctx.db
      .query("demoAttempts")
      .withIndex("by_step", (q) => q.eq("stepId", step._id))
      .order("desc")
      .first();
    // After a bounce with Malik copied, a retry goes to the person alone. That is a different message, so it has its own key.
    const alone = chain.copyOff && earlier?.copied && !earlier.message ? ":alone" : "";
    const key = `demo-${sha256(`${step.effectKey}:${decision.message.channel}${alone}`).slice(0, 40)}`;
    const again = earlier && earlier.idempotencyKey === key && earlier.message && earlier.message.to === decision.message.to ? earlier.message : null;
    const message: Outgoing = again ? { channel: decision.message.channel, ...again } : decision.message;
    if (earlier?.message) await ctx.db.patch(earlier._id, { message: undefined });
    const { channel, ...kept } = message;
    const number = step.attempts + 1;
    const attemptId = await ctx.db.insert("demoAttempts", { stepId: step._id, chainId: chain._id, channel, idempotencyKey: key, number, message: kept, destination: masked(message), ...(message.cc?.length ? { copied: true } : {}), state: "sending", at: now, updatedAt: now });
    await ctx.db.patch(step._id, { state: "sending", ...written, body: maskLinks(message.text), sendingAt: now, attempts: number, reason: decision.why?.slice(0, 200), next: undefined, updatedAt: now });
    // The note is on its way, so approving another version of it is no longer anyone's job.
    if (step.kind === "prep") await closeTasks(ctx, chain._id, "draft:");
    return { attemptId, key, number, message };
  },
});

const outcomeValidator = v.union(v.literal("sent"), v.literal("delivered"), v.literal("retry"), v.literal("failed"), v.literal("unconfirmed"));

export const settle = internalMutation({
  args: {
    attemptId: v.id("demoAttempts"),
    outcome: outcomeValidator,
    provider: v.optional(v.string()),
    providerMessageId: v.optional(v.string()),
    problem: v.optional(v.string()),
    segments: v.optional(v.number()),
    refused: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const attempt = await ctx.db.get(args.attemptId);
    if (!attempt || (attempt.state !== "sending" && attempt.state !== "unconfirmed")) return;
    const step = await ctx.db.get(attempt.stepId);
    if (!step) return;
    const now = Date.now();
    const problem = args.problem?.slice(0, 200);
    if (args.refused && attempt.copied) await copyRefused(ctx, attempt.chainId);
    else if (args.refused && attempt.message) await suppress(ctx, attempt.message.to, attempt.channel, attempt.channel === "sms" ? "Blocked by the carrier (opted out)" : "Bounced");

    if (args.outcome === "sent" || args.outcome === "delivered") {
      const delivered = args.outcome === "delivered";
      await ctx.db.patch(attempt._id, { state: delivered ? "delivered" : "accepted", provider: args.provider, providerMessageId: args.providerMessageId, ...(args.segments ? { segments: args.segments } : {}), message: undefined, problem: undefined, updatedAt: now });
      await ctx.db.patch(step._id, { state: delivered ? "delivered" : "sent", sentAt: step.sentAt ?? attempt.at, ...(delivered ? { deliveredAt: now } : {}), updatedAt: now });
      if (step.kind === "recap") {
        const chain = await ctx.db.get(step.chainId);
        if (chain) await planCheckIn(ctx, chain, await sequenceSettings(ctx), now);
      }
      await applyEarly(ctx, attempt._id, args.provider, args.providerMessageId);
      return;
    }
    if (args.outcome === "unconfirmed") {
      await ctx.db.patch(attempt._id, { state: "unconfirmed", provider: args.provider, problem, updatedAt: now });
      await ctx.db.patch(step._id, { state: "unconfirmed", sentAt: step.sentAt ?? attempt.at, reason: problem, next: "It’s checked once more on its own. After that, a person decides.", updatedAt: now });
      if (!step.reconciled) await ctx.scheduler.runAfter(RECONCILE_AFTER_MS, internal.demoSequence.reconcile, { stepId: step._id });
      return;
    }
    if (args.outcome === "retry" && attempt.number < MAX_ATTEMPTS) {
      const due = now + RETRY_MS[attempt.number - 1];
      await ctx.db.patch(attempt._id, { state: "failed", provider: args.provider, problem, updatedAt: now });
      await ctx.db.patch(step._id, { state: "scheduled", dueAt: due, reason: problem, updatedAt: now });
      await ctx.scheduler.runAt(due, internal.demoSequence.deliver, { stepId: step._id });
      return;
    }
    await ctx.db.patch(attempt._id, { state: "failed", provider: args.provider, problem, message: undefined, updatedAt: now });
    if (attempt.channel === "sms" && (await fallBack(ctx, (await ctx.db.get(step._id))!, problem ?? "It couldn’t be sent"))) return;
    await ctx.db.patch(step._id, { state: "failed", reason: problem ?? "It couldn’t be sent", next: "Retry it, or reach them another way", updatedAt: now });
  },
});

/** A delivery report that beat the provider's own answer was kept (convex/messaging.ts); it is applied now. */
async function applyEarly(ctx: MutationCtx, attemptId: Id<"demoAttempts">, provider: string | undefined, providerMessageId: string | undefined) {
  if (!provider || !providerMessageId) return;
  const rows = await ctx.db
    .query("providerReceipts")
    .withIndex("by_provider_early", (q) => q.eq("provider", provider).eq("early.providerMessageId", providerMessageId))
    .collect();
  for (const row of rows) {
    if (!row.early || row.early.appliedAt !== undefined) continue;
    await ctx.db.patch(row._id, { early: { ...row.early, appliedAt: Date.now() } });
    await receiptFor(ctx, (await ctx.db.get(attemptId))!, { outcome: row.early.outcome, problem: row.early.problem, providerCost: row.early.providerCost });
  }
}

type SendOutcome = { outcome: "sent" | "delivered" | "retry" | "failed" | "unconfirmed"; provider?: string; providerMessageId?: string; problem?: string; segments?: number; refused?: boolean };

async function transmit(claimed: Claimed): Promise<SendOutcome> {
  const { message, key, number } = claimed;
  try {
    if (message.channel === "sms") {
      const provider = messagingProvider();
      if (!provider) return { outcome: "failed", problem: "Texting isn’t connected on this deployment" };
      const result = await provider.send({ to: message.to, from: message.from, messagingProfileId: message.profileId, body: message.text, idempotencyKey: key, attempt: number });
      if (result.ok) return { outcome: result.delivered ? "delivered" : "sent", provider: provider.name, providerMessageId: result.providerMessageId, ...(result.parts ? { segments: result.parts } : {}) };
      return { outcome: result.uncertain || result.problem === NO_MESSAGE_ID ? "unconfirmed" : result.retryable ? "retry" : "failed", provider: provider.name, problem: result.problem, ...(result.providerBlock ? { refused: true } : {}) };
    }
    const provider = emailProvider();
    if (!provider) return { outcome: "failed", problem: "Email isn’t connected on this deployment" };
    const result = await provider.send({ to: message.to, ...(message.cc?.length ? { cc: message.cc } : {}), from: message.from, fromName: "", replyTo: message.replyTo ?? "", subject: message.subject ?? "", text: message.text, html: message.html, idempotencyKey: key, attempt: number, ...(message.headers && Object.keys(message.headers).length ? { headers: message.headers } : {}) });
    if (result.ok) return { outcome: result.delivered ? "delivered" : "sent", provider: provider.name, providerMessageId: result.providerMessageId };
    const bounced = "bounced" in result && result.bounced;
    return { outcome: !bounced && result.retryable ? "retry" : "failed", provider: provider.name, problem: result.problem, ...(bounced ? { refused: true } : {}) };
  } catch {
    // It may have been taken before the connection died. Never sent again as something new.
    return { outcome: "unconfirmed", problem: "The provider didn’t answer, so it may or may not have gone" };
  }
}

export const deliver = internalAction({
  args: { stepId: v.id("demoSteps") },
  handler: async (ctx, args): Promise<string> => {
    const claimed = await ctx.runMutation(internal.demoSequence.claim, args);
    if (!claimed) return "not_now";
    const result = await transmit(claimed);
    await ctx.runMutation(internal.demoSequence.settle, { attemptId: claimed.attemptId, ...result });
    return result.outcome;
  },
});

/** The same message, asked about once more: only while it would still be right to send, since the first may never have arrived. */
export const claimReconcile = internalMutation({
  args: { stepId: v.id("demoSteps") },
  handler: async (ctx, args): Promise<Claimed | null> => {
    const now = Date.now();
    const step = await ctx.db.get(args.stepId);
    if (!step || step.state !== "unconfirmed" || step.reconciled) return null;
    const chain = await ctx.db.get(step.chainId);
    const settings = await sequenceSettings(ctx);
    const attempt = await ctx.db
      .query("demoAttempts")
      .withIndex("by_step", (q) => q.eq("stepId", step._id))
      .order("desc")
      .first();
    await ctx.db.patch(step._id, { reconciled: true, next: "Ask them, or leave it", updatedAt: now });
    if (!chain || !attempt?.message || settings.mode !== "live" || !sendingAllowed()) return null;
    const verdict = await decide(ctx, { ...step, state: "scheduled" }, chain, await bookingOf(ctx, chain), settings, now);
    if (verdict.do !== "send" || verdict.message.to !== attempt.message.to || verdict.message.channel !== attempt.channel) return null;
    return { attemptId: attempt._id, key: attempt.idempotencyKey, number: attempt.number + 1, message: { channel: attempt.channel, ...attempt.message } };
  },
});

export const reconcile = internalAction({
  args: { stepId: v.id("demoSteps") },
  handler: async (ctx, args): Promise<string> => {
    const claimed = await ctx.runMutation(internal.demoSequence.claimReconcile, args);
    if (!claimed) return "left";
    const result = await transmit(claimed);
    // Another "no" says nothing about the first try, which stays unknown. Only a yes, or its own replayed answer, settles it.
    if (result.outcome === "sent" || result.outcome === "delivered") await ctx.runMutation(internal.demoSequence.settle, { attemptId: claimed.attemptId, ...result });
    return result.outcome;
  },
});

/** Telnyx says a text left for the carrier (convex/http.ts). Only these texts keep that step; every other message ignores it. */
export const textSent = internalMutation({
  args: { providerMessageId: v.string() },
  handler: async (ctx, args) => {
    await applyDemoReceipt(ctx, { provider: "telnyx", providerMessageId: args.providerMessageId, outcome: "sent" });
  },
});

export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const settings = await sequenceSettings(ctx);
    const due = await ctx.db
      .query("demoSteps")
      .withIndex("by_state_due", (q) => q.eq("state", "scheduled").lte("dueAt", now - MINUTE))
      .take(50);
    for (const step of due) await ctx.scheduler.runAfter(0, internal.demoSequence.deliver, { stepId: step._id });
    const waiting = await ctx.db
      .query("demoSteps")
      .withIndex("by_state_due", (q) => q.eq("state", "review").lte("dueAt", now))
      .take(100);
    for (const step of waiting) {
      const chain = await ctx.db.get(step.chainId);
      if (!chain || now > lastUseful(step.kind, { dueAt: step.dueAt, start: chain.startTime, timing: settings.timing })) await closeStep(ctx, step, "skipped", "Nobody approved it in time");
    }
    const sending = await ctx.db
      .query("demoSteps")
      .withIndex("by_state_due", (q) => q.eq("state", "sending"))
      .take(100);
    for (const step of sending) {
      if ((step.sendingAt ?? 0) > now - STALE_MS) continue;
      const attempt = await ctx.db
        .query("demoAttempts")
        .withIndex("by_step", (q) => q.eq("stepId", step._id))
        .order("desc")
        .first();
      if (attempt?.state === "sending") await ctx.db.patch(attempt._id, { state: "unconfirmed", problem: "The send was interrupted", updatedAt: now });
      await ctx.db.patch(step._id, { state: "unconfirmed", reason: "The send was interrupted, so it may or may not have gone", updatedAt: now });
      if (!step.reconciled) await ctx.scheduler.runAfter(0, internal.demoSequence.reconcile, { stepId: step._id });
    }
    // A call's time passing says nothing about who came. A person is asked.
    const over = await ctx.db
      .query("demoChains")
      .withIndex("by_state_end", (q) => q.eq("state", "upcoming").lte("endTime", now - 15 * MINUTE))
      .take(50);
    for (const chain of over) {
      const booking = await bookingOf(ctx, chain);
      if (booking?.status !== "accepted" || (booking.startTime ?? 0) > now) {
        await syncChain(ctx, chain, settings);
        continue;
      }
      await ctx.db.patch(chain._id, { state: "needs_outcome", hold: undefined, updatedAt: now });
      for (const step of await stepsOf(ctx, chain._id)) if (isOpen(step)) await closeStep(ctx, step, "skipped", "The call’s time passed");
      await openDemoTask(ctx, chain._id, `outcome:${chain._id}`, "Did this call happen?", "Record it on the booking. Nothing is sent until you do.");
    }
    if (settings.mode === "live" && sendingAllowed() && hostEmail()) await ctx.scheduler.runAfter(0, internal.demoSequence.alertHost, {});
    return { due: due.length };
  },
});

// ── Telling Malik ────────────────────────────────────────────────────────────────────────────────

export const pendingAlerts = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = (
      await ctx.db
        .query("demoTasks")
        .withIndex("by_done", (q) => q.eq("doneAt", undefined))
        .order("desc")
        .take(100)
    ).filter((row) => row.alertedAt === undefined);
    return rows.slice(0, 20).map((row) => ({ id: row._id, title: row.title }));
  },
});

export const alertsSent = internalMutation({
  args: { ids: v.array(v.id("demoTasks")) },
  handler: async (ctx, args) => {
    for (const id of args.ids) if (await ctx.db.get(id)) await ctx.db.patch(id, { alertedAt: Date.now() });
  },
});

/** One grouped email saying what waits, never what anyone wrote or who they are. */
export const alertHost = internalAction({
  args: {},
  handler: async (ctx): Promise<number> => {
    const to = hostEmail();
    const sender = platformSender();
    const provider = emailProvider();
    const rows = await ctx.runQuery(internal.demoSequence.pendingAlerts, {});
    if (!rows.length || !to || !sender.ok || !provider || sendBlocked(to)) return 0;
    const heading = rows.length === 1 ? "A sales call needs you" : `${rows.length} things on your sales calls need you`;
    const origin = (process.env.HQ_ORIGIN?.trim() || process.env.ADMIN_ORIGIN?.trim() || process.env.APP_ORIGIN?.trim() || "").replace(/\/$/, "");
    const action = origin ? { label: "Open booked calls", url: `${origin}/sales/demos` } : undefined;
    const lines = rows.map((row) => row.title);
    try {
      const result = await provider.send({ to, from: sender.from, fromName: "", replyTo: "", subject: heading, text: emailText({ heading, lines, action }), html: emailLayout({ preheader: lines[0], heading, bodyHtml: lines.map((line) => `<p style="margin:0 0 10px 0;">${escapeHtml(line)}</p>`).join(""), action }), idempotencyKey: `demo-host-${sha256(rows.map((row) => row.id).join(",")).slice(0, 32)}`, attempt: 1 });
      if (result.ok) await ctx.runMutation(internal.demoSequence.alertsSent, { ids: rows.map((row) => row.id) });
      return result.ok ? rows.length : 0;
    } catch {
      return 0;
    }
  },
});

// ── Keeping no more than is needed ───────────────────────────────────────────────────────────────

/** Six months after a call its messages, replies, research and permission record go. The booking itself is kept elsewhere. */
export const KEEP_MS = 180 * DAY;

export const purge = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const old = await ctx.db
      .query("demoChains")
      .withIndex("by_start", (q) => q.lt("startTime", now - KEEP_MS))
      .take(25);
    for (const chain of old) await eraseChain(ctx, chain);
    const cached = await ctx.db
      .query("demoResearchCache")
      .withIndex("by_at", (q) => q.lt("at", now - 7 * DAY))
      .take(100);
    for (const row of cached) await ctx.db.delete(row._id);
    // A booking deleted with its company takes its messages with it.
    const recent = await ctx.db.query("demoChains").withIndex("by_start").order("desc").take(200);
    let orphans = 0;
    for (const chain of recent) {
      if (await bookingOf(ctx, chain)) continue;
      await eraseChain(ctx, chain);
      if ((orphans += 1) >= 25) break;
    }
    const loose = await ctx.db
      .query("demoReplies")
      .withIndex("by_chain", (q) => q.eq("chainId", undefined).lt("at", now - KEEP_MS))
      .take(100);
    for (const row of loose) await ctx.db.delete(row._id);
    return { erased: old.length + orphans };
  },
});

