/**
 * HQ › Sales › Inbox: Selestial's own two-way SMS and email with prospects and customers
 * (docs/growth/00-architecture.md, "Inbox and delivery").
 *
 * Sending: a person (growth.send), a journey step or the AI queues a growthMessages row (lib/growth/outbound.ts);
 * `deliver` claims it, re-checks the policy at that moment, sends through Selestial's own Growth sender with the
 * row's fixed idempotency key, and settles the answer. A provider that dies mid-send leaves the message
 * "unconfirmed": shown to a person, never sent again on its own. Costs are Selestial's; no company balance is read.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type QueryCtx } from "./_generated/server";
import { staffMutation, staffQuery } from "./lib/builders";
import { sendBlocked } from "./lib/environment";
import { userError } from "./lib/errors";
import { emailProvider } from "./lib/messaging/email";
import { messagingProvider } from "./lib/messaging/provider";
import { checkSend, isAutomated, journeyOf, policyInput, queueMessage, touchConversation } from "./lib/growth/outbound";
import { decide } from "./lib/growth/policy";
import { audit, cancelQueued, conversationOf, ensureConversation, growthEvent, growthSettings, pauseEnrollments, setConsent, suppress } from "./lib/growth/records";
import { growthEmailSender, growthSmsSender, replyAddress, senderStatus } from "./lib/growth/senders";
import { growthEmail, growthReason, growthUnsubscribeFor } from "./lib/growth/unsubscribe";
import { activity } from "./lib/prospects/records";
import { capabilitiesOf } from "./lib/support/catalog";

const MINUTE = 60_000;
const MAX_ATTEMPTS = 3;
const SENDING_STALE_MS = 10 * MINUTE;

function nameOf(p: Doc<"prospects"> | null) {
  return p ? (p.company ?? p.name ?? p.email ?? p.phone ?? "Unnamed prospect") : "Deleted record";
}

async function staffName(ctx: QueryCtx, id: Id<"staff"> | undefined) {
  if (!id) return null;
  const s = await ctx.db.get(id);
  return s ? s.name || s.email : null;
}

// ── Threads ──────────────────────────────────────────────────────────────────────────────────────

export const threads = staffQuery({
  capability: "growth.read",
  args: { filter: v.union(v.literal("all"), v.literal("needs_reply"), v.literal("mine"), v.literal("unread"), v.literal("takeover")), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const base =
      args.filter === "needs_reply"
        ? ctx.db.query("growthConversations").withIndex("by_needs_reply", (q) => q.eq("needsReply", true)).order("desc")
        : args.filter === "mine"
          ? ctx.db.query("growthConversations").withIndex("by_owner", (q) => q.eq("ownerStaffId", ctx.staff._id)).order("desc")
          : ctx.db.query("growthConversations").withIndex("by_last").order("desc");
    const page = await base
      .filter((q) => (args.filter === "unread" ? q.gt(q.field("unread"), 0) : args.filter === "takeover" ? q.neq(q.field("takeover"), undefined) : q.eq(true, true)))
      .paginate(args.paginationOpts);
    const rows = [];
    for (const c of page.page) {
      const p = await ctx.db.get(c.prospectId);
      if (!p || p.mergedInto) continue;
      rows.push({ id: c._id, prospectId: p._id, title: nameOf(p), person: p.name ?? null, preview: c.preview ?? null, lastDirection: c.lastDirection ?? null, at: c.lastMessageAt, unread: c.unread, needsReply: c.needsReply, takeover: c.takeover ? await staffName(ctx, c.takeover.staffId) : null, owner: await staffName(ctx, c.ownerStaffId), stage: p.stage });
    }
    return { ...page, page: rows };
  },
});

export const thread = staffQuery({
  capability: "growth.read",
  args: { conversationId: v.optional(v.id("growthConversations")), prospectId: v.optional(v.id("prospects")) },
  handler: async (ctx, args) => {
    const conv = args.conversationId ? await ctx.db.get(args.conversationId) : args.prospectId ? await conversationOf(ctx, args.prospectId) : null;
    const prospectId = conv?.prospectId ?? args.prospectId;
    if (!prospectId) return null;
    const p = await ctx.db.get(prospectId);
    if (!p) return null;
    const messages = conv
      ? await ctx.db
          .query("growthMessages")
          .withIndex("by_conversation", (q) => q.eq("conversationId", conv._id))
          .order("desc")
          .take(150)
      : [];
    const caps = capabilitiesOf(ctx.staff);
    const settings = await growthSettings(ctx);
    const canSms = decide(await policyInput(ctx, p, "sms", { automated: false, settings }));
    const canEmail = decide(await policyInput(ctx, p, "email", { automated: false, settings }));
    const emailSender = growthEmailSender(settings.senderName);
    const smsSender = growthSmsSender();
    const aiRuns = await ctx.db
      .query("growthAiRuns")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(10);
    // Somebody else at their company, writing on the same thread: named, since a reply from here goes to the main contact.
    const otherName = async (m: Doc<"growthMessages">) => {
      if (m.direction !== "inbound" || !m.contactId) return null;
      const contact = await ctx.db.get(m.contactId);
      return contact?.name ?? m.from ?? "Another contact";
    };
    const authorName = async (m: Doc<"growthMessages">) => (m.author.kind === "staff" ? ((await staffName(ctx, m.author.staffId)) ?? "Staff") : m.author.kind === "ai" ? "AI" : m.author.kind === "journey" ? "Journey" : m.author.kind === "contact" ? (p.name ?? "Them") : "System");
    return {
      conversationId: conv?._id ?? null,
      prospect: { id: p._id, title: nameOf(p), name: p.name ?? null, email: p.email ?? null, phone: p.phone ?? null, stage: p.stage, consent: p.consent, paused: p.automationPausedAt !== undefined },
      takeover: conv?.takeover ? { by: await staffName(ctx, conv.takeover.staffId), mine: conv.takeover.staffId === ctx.staff._id, at: conv.takeover.at } : null,
      owner: await staffName(ctx, conv?.ownerStaffId),
      messages: await Promise.all(
        messages.reverse().map(async (m) => ({
          id: m._id,
          direction: m.direction,
          channel: m.channel,
          status: m.status,
          subject: m.subject ?? null,
          body: m.body,
          at: m.createdAt,
          sentAt: m.sentAt ?? null,
          deliveredAt: m.deliveredAt ?? null,
          dueAt: m.dueAt ?? null,
          problem: m.problem ?? null,
          author: m.author.kind,
          authorName: await authorName(m),
          other: await otherName(m),
          checks: m.checks ?? [],
          attachments: (m.attachments ?? []).map((a) => ({ name: a.name, state: a.state, reason: a.reason ?? null })),
          unverified: m.unverifiedSender ?? false,
          aiRunId: m.aiRunId ?? null,
          stepRunId: m.stepRunId ?? null,
          cost: m.providerCost ?? null,
        })),
      ),
      can: {
        send: caps.has("growth.send"),
        edit: caps.has("growth.edit"),
        sms: canSms.kind === "send" && smsSender.ok ? { ok: true as const } : { ok: false as const, why: canSms.kind !== "send" ? canSms.why : !smsSender.ok ? smsSender.words : "" },
        email: canEmail.kind === "send" && emailSender.ok ? { ok: true as const } : { ok: false as const, why: canEmail.kind !== "send" ? canEmail.why : !emailSender.ok ? emailSender.words : "" },
      },
      aiRuns: aiRuns.map((r) => ({ id: r._id, trigger: r.trigger, state: r.state, decision: r.decision ?? null, summary: r.summary ?? null, escalation: r.escalation ?? null, draft: r.decision === "draft" ? (r.draft ?? null) : null, rules: r.rules, references: r.references, model: r.model ?? null, costMicros: r.costMicros ?? null, error: r.error ?? null, at: r.createdAt })),
      stopped: Boolean(settings.stopped),
    };
  },
});

// ── Staff actions ────────────────────────────────────────────────────────────────────────────────

export const send = staffMutation({
  capability: "growth.send",
  args: { prospectId: v.id("prospects"), channel: v.union(v.literal("sms"), v.literal("email")), body: v.string(), subject: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const p = await ctx.db.get(args.prospectId);
    if (!p || p.mergedInto) throw userError("That contact no longer exists.");
    const body = args.body.trim();
    if (!body) throw userError("Write a message.");
    if (args.channel === "sms" && body.length > 1600) throw userError("Keep a text under 1,600 characters.");
    if (args.channel === "email" && !args.subject?.trim()) throw userError("Add a subject.");
    const verdict = await checkSend(ctx, p, args.channel, { automated: false });
    if (verdict.kind === "block") throw userError(verdict.why);
    const messageId = await queueMessage(ctx, { prospectId: p._id, channel: args.channel, body, subject: args.subject?.trim(), author: { kind: "staff", staffId: ctx.staff._id } });
    const conv = await conversationOf(ctx, p._id);
    if (conv) await ctx.db.patch(conv._id, { unread: 0, needsReply: false, ...(conv.ownerStaffId ? {} : { ownerStaffId: ctx.staff._id }) });
    // A person answering closes what was waiting for a reply.
    const tasks = await ctx.db
      .query("prospectTasks")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .filter((q) => q.and(q.eq(q.field("status"), "open"), q.eq(q.field("origin"), "reply")))
      .take(20);
    for (const t of tasks) await ctx.db.patch(t._id, { status: "done", doneAt: Date.now() });
    return messageId;
  },
});

export const note = staffMutation({
  capability: "growth.edit",
  args: { prospectId: v.id("prospects"), body: v.string() },
  handler: async (ctx, args) => {
    const body = args.body.trim().slice(0, 4000);
    if (!body) throw userError("Write the note.");
    const conv = await ensureConversation(ctx, args.prospectId);
    const at = Date.now();
    await ctx.db.insert("growthMessages", { conversationId: conv._id, prospectId: args.prospectId, direction: "note", channel: "internal", author: { kind: "staff", staffId: ctx.staff._id }, body, status: "note", attempts: 0, createdAt: at });
    await ctx.db.patch(conv._id, { lastMessageAt: at });
    return null;
  },
});

/** A person takes the conversation: no AI reply or journey message goes until they release it. */
export const takeover = staffMutation({
  capability: "growth.send",
  args: { prospectId: v.id("prospects"), take: v.boolean() },
  handler: async (ctx, args) => {
    const conv = await ensureConversation(ctx, args.prospectId);
    if (args.take) {
      await ctx.db.patch(conv._id, { takeover: { staffId: ctx.staff._id, at: Date.now() }, ownerStaffId: ctx.staff._id });
      await cancelQueued(ctx, args.prospectId, "A person took over the conversation", undefined, { automatedOnly: true });
      await pauseEnrollments(ctx, args.prospectId, "A person took over the conversation");
    } else {
      await ctx.db.patch(conv._id, { takeover: undefined });
    }
    await activity(ctx, args.prospectId, "takeover", args.take ? "Conversation taken over by a person: automation is held" : "Conversation released: paused journeys can be resumed from the contact", { kind: "staff", staffId: ctx.staff._id });
    await audit(ctx, ctx.staff._id, args.take ? "takeover" : "release", "Conversation", args.prospectId);
    return null;
  },
});

export const markRead = staffMutation({
  capability: "growth.read",
  args: { conversationId: v.id("growthConversations"), handled: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const conv = await ctx.db.get(args.conversationId);
    if (!conv) return null;
    await ctx.db.patch(conv._id, { unread: 0, ...(args.handled ? { needsReply: false } : {}) });
    return null;
  },
});

export const cancel = staffMutation({
  capability: "growth.send",
  args: { messageId: v.id("growthMessages") },
  handler: async (ctx, args) => {
    const m = await ctx.db.get(args.messageId);
    if (!m || m.status !== "queued") throw userError("Only a message that hasn't gone yet can be cancelled.");
    await ctx.db.patch(m._id, { status: "cancelled", problem: "Cancelled by staff" });
    if (m.stepRunId) await ctx.db.patch(m.stepRunId, { state: "skipped", detail: "Cancelled by staff", updatedAt: Date.now() });
    return null;
  },
});

/**
 * An unconfirmed message: the provider may or may not have sent it. A person decides: it went (mark it sent), or
 * send a new copy (a new message with its own key, so it's never confused with the first).
 */
export const resolveUnconfirmed = staffMutation({
  capability: "growth.send",
  args: { messageId: v.id("growthMessages"), decision: v.union(v.literal("went"), v.literal("send_again"), v.literal("leave")) },
  handler: async (ctx, args) => {
    const m = await ctx.db.get(args.messageId);
    if (!m || (m.status !== "unconfirmed" && m.status !== "failed")) throw userError("This message isn't waiting on a decision.");
    if (args.decision === "went") await ctx.db.patch(m._id, { status: "sent", problem: `Marked as sent by staff after an unconfirmed send` });
    if (args.decision === "leave") await ctx.db.patch(m._id, { status: "failed", problem: m.problem ?? "Left unsent by staff" });
    if (args.decision === "send_again") {
      const p = await ctx.db.get(m.prospectId);
      if (!p) throw userError("That contact no longer exists.");
      if (m.channel === "internal") throw userError("Notes aren't sent.");
      const verdict = await checkSend(ctx, p, m.channel, { automated: false });
      if (verdict.kind === "block") throw userError(verdict.why);
      await ctx.db.patch(m._id, { status: "failed", problem: "Replaced by a new copy" });
      await queueMessage(ctx, { prospectId: p._id, channel: m.channel, body: m.body, subject: m.subject, author: { kind: "staff", staffId: ctx.staff._id } });
    }
    await audit(ctx, ctx.staff._id, "unconfirmed_resolved", `${args.decision} (${m.channel})`, m.prospectId);
    return null;
  },
});

// ── Delivery ─────────────────────────────────────────────────────────────────────────────────────

type Claimed = { channel: "sms" | "email"; to: string; body: string; subject: string | null; idempotencyKey: string; attempt: number; from: string; profileId: string | null; replyTo: string | null; /** Why they got it, for the footer. */ reason: string };

/** Claims a queued message for sending, after checking everything again. Null: it isn't going now. */
export const claim = internalMutation({
  args: { messageId: v.id("growthMessages") },
  handler: async (ctx, args): Promise<Claimed | null> => {
    const m = await ctx.db.get(args.messageId);
    if (!m || m.status !== "queued" || m.channel === "internal" || m.direction !== "outbound") return null;
    const now = Date.now();
    if ((m.dueAt ?? 0) > now + 1000) return null;
    const p = await ctx.db.get(m.prospectId);
    const settle = async (status: "blocked" | "failed", why: string, checks?: Doc<"growthMessages">["checks"]) => {
      await ctx.db.patch(m._id, { status, problem: why.slice(0, 200), ...(checks ? { checks } : {}) });
      if (m.stepRunId) await ctx.db.patch(m.stepRunId, { state: "skipped", detail: why.slice(0, 200), checks: checks ?? [], updatedAt: now });
    };
    if (!p) {
      await settle("blocked", "The record no longer exists");
      return null;
    }
    // Growth email is Selestial's own sales email: without a working way to stop it, it doesn't go.
    if (m.channel === "email" && !(await growthUnsubscribeFor(m._id))) {
      await settle("blocked", "Unsubscribe links aren't set up on this deployment (ACTION_LINK_SECRET), so Growth email isn't sent.");
      return null;
    }
    const automated = isAutomated(m.author);
    // A journey's message goes only while its journey is on ("live needs both" the journey and Growth), its
    // enrollment hasn't ended, and the prospect is still in the stages its step was written for: all read again now,
    // since a message can wait in the queue for hours (retries, the sending window, spacing, the daily cap).
    const origin = await journeyOf(ctx, m);
    if (origin) {
      const { journey, enrollment, step } = origin;
      const hold = !journey
        ? "The journey that wrote this no longer exists"
        : journey.mode === "off"
          ? "The journey was turned off"
          : enrollment?.state === "exited"
            ? `The journey ended for them: ${enrollment.exitReason ?? "exited"}`
            : step && step.stages.length > 0 && !step.stages.includes(p.stage)
              ? `The opportunity moved on (now ${p.stage.replace(/_/g, " ")})`
              : null;
      if (hold) {
        await settle("blocked", hold);
        return null;
      }
    }
    const settings = await growthSettings(ctx);
    const verdict = decide(await policyInput(ctx, p, m.channel, { automated, plannedAt: automated ? m.createdAt : undefined, customerMessage: origin?.customer ?? false, settings, now }));
    if (verdict.kind === "block") {
      await settle("blocked", verdict.why, verdict.checks);
      return null;
    }
    if (verdict.kind === "wait") {
      await ctx.db.patch(m._id, { dueAt: verdict.until, checks: verdict.checks, problem: `Waiting: ${verdict.why}` });
      await ctx.scheduler.runAt(verdict.until, internal.growthInbox.deliver, { messageId: m._id });
      return null;
    }
    // An automated message in a dry run (Growth's, or its own journey's) is recorded, never sent.
    if (automated && (settings.automation === "dry_run" || origin?.journey?.mode === "dry_run")) {
      await ctx.db.patch(m._id, { status: "dry_run", checks: verdict.checks, problem: "Dry run: checked and recorded, not sent" });
      return null;
    }
    const to = m.channel === "sms" ? p.phoneKey ?? null : (p.email ?? null);
    if (!to) {
      await settle("blocked", "No address on record");
      return null;
    }
    const test = sendBlocked(to);
    if (test) {
      await settle("blocked", test, verdict.checks);
      return null;
    }
    let from: string;
    let profileId: string | null = null;
    let replyTo: string | null = null;
    if (m.channel === "sms") {
      const sender = growthSmsSender();
      if (!sender.ok) {
        await settle("blocked", sender.words, verdict.checks);
        return null;
      }
      from = sender.from;
      profileId = sender.messagingProfileId;
    } else {
      const sender = growthEmailSender(settings.senderName);
      if (!sender.ok) {
        await settle("blocked", sender.words, verdict.checks);
        return null;
      }
      const conv = await ensureConversation(ctx, p._id);
      replyTo = replyAddress(conv.replyKey);
      if (!replyTo) {
        await settle("blocked", "Replies to Growth email can't be routed yet (GROWTH_REPLY_DOMAIN isn't set), so email waits.", verdict.checks);
        return null;
      }
      from = sender.from;
    }
    const attempt = m.attempts + 1;
    await ctx.db.patch(m._id, { status: "sending", sendingAt: Date.now(), attempts: attempt, checks: verdict.checks, to, from, problem: undefined });
    return { channel: m.channel, to, body: m.body, subject: m.subject ?? null, idempotencyKey: m.idempotencyKey ?? `growth-${m._id}`, attempt, from, profileId, replyTo, reason: growthReason(p) };
  },
});

export const settle = internalMutation({
  args: {
    messageId: v.id("growthMessages"),
    outcome: v.union(v.literal("sent"), v.literal("delivered"), v.literal("retry"), v.literal("failed"), v.literal("unconfirmed")),
    provider: v.optional(v.string()),
    providerMessageId: v.optional(v.string()),
    problem: v.optional(v.string()),
    segments: v.optional(v.number()),
    providerBlock: v.optional(v.boolean()),
    bounced: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const m = await ctx.db.get(args.messageId);
    if (!m || m.status !== "sending") return;
    const now = Date.now();
    if (args.outcome === "retry" && m.attempts < MAX_ATTEMPTS) {
      const due = now + [MINUTE, 5 * MINUTE, 15 * MINUTE][m.attempts - 1];
      await ctx.db.patch(m._id, { status: "queued", dueAt: due, problem: args.problem?.slice(0, 200) });
      await ctx.scheduler.runAt(due, internal.growthInbox.deliver, { messageId: m._id });
      return;
    }
    const status = args.outcome === "retry" ? "failed" : args.outcome;
    await ctx.db.patch(m._id, {
      status,
      ...(args.provider ? { provider: args.provider } : {}),
      ...(args.providerMessageId ? { providerMessageId: args.providerMessageId } : {}),
      ...(args.segments ? { segments: args.segments } : {}),
      ...(args.problem ? { problem: args.problem.slice(0, 200) } : status === "sent" || status === "delivered" ? { problem: undefined } : {}),
      ...(status === "sent" || status === "delivered" || status === "unconfirmed" ? { sentAt: now } : {}),
      ...(status === "delivered" ? { deliveredAt: now } : {}),
    });
    if (status === "sent" || status === "delivered") {
      await touchConversation(ctx, m.conversationId, { direction: "outbound", body: m.body, at: now });
      await growthEvent(ctx, { key: `message:${m._id}`, kind: "message_sent", phase: "execution", prospectId: m.prospectId, ref: { table: "growthMessages", id: m._id }, words: `${m.channel === "sms" ? "Text" : "Email"} sent${m.author.kind === "journey" ? " by a journey" : m.author.kind === "ai" ? " by AI" : ""}` });
    }
    if (m.stepRunId) await ctx.db.patch(m.stepRunId, { state: status === "sent" ? "sent" : status === "delivered" ? "done" : status === "unconfirmed" ? "uncertain" : "failed", ...(args.problem ? { detail: args.problem.slice(0, 200) } : {}), updatedAt: now });
    if (args.providerBlock && m.channel === "sms") await setConsent(ctx, m.prospectId, "sms", "revoked", { source: "provider_block", note: "The carrier says they opted out", messageId: m._id });
    if (args.bounced && m.channel === "email" && m.to) {
      await suppress(ctx, m.to, "email", "Bounced", m.prospectId);
      await setConsent(ctx, m.prospectId, "email", "revoked", { source: "bounce", note: "The address rejected a Growth email", messageId: m._id });
    }
  },
});

export const deliver = internalAction({
  args: { messageId: v.id("growthMessages") },
  handler: async (ctx, args): Promise<string> => {
    const claimed = await ctx.runMutation(internal.growthInbox.claim, { messageId: args.messageId });
    if (!claimed) return "not_now";
    try {
      if (claimed.channel === "sms") {
        const provider = messagingProvider();
        if (!provider) {
          await ctx.runMutation(internal.growthInbox.settle, { messageId: args.messageId, outcome: "failed", problem: "Texting isn't connected on this deployment." });
          return "failed";
        }
        const result = await provider.send({ to: claimed.to, from: claimed.from, messagingProfileId: claimed.profileId ?? undefined, body: claimed.body, idempotencyKey: claimed.idempotencyKey, attempt: claimed.attempt });
        if (result.ok) {
          await ctx.runMutation(internal.growthInbox.settle, { messageId: args.messageId, outcome: result.delivered ? "delivered" : "sent", provider: provider.name, providerMessageId: result.providerMessageId, segments: result.parts });
          return "sent";
        }
        await ctx.runMutation(internal.growthInbox.settle, { messageId: args.messageId, outcome: result.uncertain ? "unconfirmed" : result.retryable ? "retry" : "failed", problem: result.problem, provider: provider.name, providerBlock: result.providerBlock });
        return "failed";
      }
      const provider = emailProvider();
      if (!provider) {
        await ctx.runMutation(internal.growthInbox.settle, { messageId: args.messageId, outcome: "failed", problem: "Email isn't connected on this deployment." });
        return "failed";
      }
      const subject = claimed.subject ?? "Selestial";
      // Every Growth email ends with who sent it, Selestial's postal address and how to stop (CAN-SPAM), and
      // carries the one-click Unsubscribe header. The stored message keeps only what the person wrote.
      const optOut = await growthUnsubscribeFor(args.messageId);
      if (!optOut) {
        await ctx.runMutation(internal.growthInbox.settle, { messageId: args.messageId, outcome: "failed", problem: "Unsubscribe links aren't set up on this deployment, so nothing was sent." });
        return "failed";
      }
      const mail = growthEmail(claimed.body, { reason: claimed.reason, pageUrl: optOut.pageUrl });
      const result = await provider.send({ to: claimed.to, from: claimed.from, fromName: "", replyTo: claimed.replyTo ?? "", subject, text: mail.text, html: mail.html, idempotencyKey: claimed.idempotencyKey, attempt: claimed.attempt, ...(Object.keys(optOut.headers).length ? { headers: optOut.headers } : {}) });
      if (result.ok) {
        await ctx.runMutation(internal.growthInbox.settle, { messageId: args.messageId, outcome: result.delivered ? "delivered" : "sent", provider: provider.name, providerMessageId: result.providerMessageId });
        return "sent";
      }
      await ctx.runMutation(internal.growthInbox.settle, { messageId: args.messageId, outcome: "bounced" in result && result.bounced ? "failed" : result.retryable ? "retry" : "failed", problem: result.problem, provider: provider.name, bounced: "bounced" in result && result.bounced });
      return "failed";
    } catch {
      // The provider may have taken it before the connection died. Never sent again on its own: a person decides.
      await ctx.runMutation(internal.growthInbox.settle, { messageId: args.messageId, outcome: "unconfirmed", problem: "The provider didn't answer. It may or may not have been sent." });
      return "unconfirmed";
    }
  },
});

/** Every few minutes: due messages that lost their schedule are delivered; a send stuck in "sending" becomes unconfirmed. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query("growthMessages")
      .withIndex("by_status_due", (q) => q.eq("status", "queued").lte("dueAt", now - MINUTE))
      .take(50);
    for (const m of due) await ctx.scheduler.runAfter(0, internal.growthInbox.deliver, { messageId: m._id });
    const sending = await ctx.db
      .query("growthMessages")
      .withIndex("by_status_due", (q) => q.eq("status", "sending"))
      .take(100);
    for (const m of sending) {
      // Judged from when this try started, not when the message was made: a message that waited for the sending
      // window, or is on a retry, is old by then but may still be in the provider's hands.
      if ((m.sendingAt ?? Math.max(m.createdAt, m.dueAt ?? 0)) > now - SENDING_STALE_MS) continue;
      await ctx.db.patch(m._id, { status: "unconfirmed", problem: "No answer from the provider. It may or may not have been sent." });
      if (m.stepRunId) await ctx.db.patch(m.stepRunId, { state: "uncertain", detail: "No answer from the provider", updatedAt: now });
    }
    return { due: due.length };
  },
});

export const knownSenders = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const settings = await growthSettings(ctx);
    return senderStatus(settings.senderName);
  },
});
