/**
 * Help & Support's background work (docs/support/00-architecture.md):
 *
 *   sendStaffAlerts   emails Selestial staff who work support: a new request at once, everything else grouped
 *                     every five minutes (convex/crons.ts). A blocking or urgent request is also texted to staff
 *                     who confirmed an alert phone. Alerts name the reference, company, area and priority only:
 *                     never what the customer wrote.
 *   helpAnswer        the one generic answer to mail at help@ (at most daily per sender, support email on only)
 *   attachmentFile    what GET /support-files/<id> serves, after its signature was checked (convex/http.ts)
 *   sweep             daily: files 180 days after their request was resolved, unsent uploads after a day
 *
 * Customer email (received, replied, needs information, resolved) goes through the notice outbox
 * (convex/lib/notify, events support_*), so it is planned once, written when it goes, and kept on its row.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { emailLayout, emailText, escapeHtml } from "./lib/email/layout";
import { platformClosing } from "./lib/email/platformIdentity";
import { emailProvider } from "./lib/email/provider";
import { platformSender } from "./lib/email/senders";
import { NOT_SENT_ON_TEST } from "./lib/environment";
import { caseFor } from "./lib/support/emailStop";
import { AREA_INFO, REQUEST_STATES } from "./lib/support/requestCatalog";
import { ATTACHMENT_LIMITS } from "./lib/support/attachments";
import { capabilitiesOf } from "./lib/support/catalog";
import { helpAddress, queueAlert, supportEmailsOn } from "./lib/support/requests";
import { queueNoticeIn } from "./platformSms";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const REASON_WORDS = { new: "New request", customer_replied: "Customer replied", reopened: "Reopened", email_inbox: "Email needs a look", ai_handoff: "Handed over by the email assistant", ai_delivery: "An automatic reply didn't arrive", overdue: "Waiting longer than a day", waiting: "Still waiting for a reply" } as const;

/** How many reminders a wait this long is due: one after an hour, another after four, then one a day. */
export function waitingStep(waited: number): number {
  if (waited < HOUR) return 0;
  if (waited < 4 * HOUR) return 1;
  if (waited < DAY) return 2;
  return 2 + Math.floor(waited / DAY);
}

export function waitedWords(waited: number): string {
  const hours = Math.max(1, Math.floor(waited / HOUR));
  if (hours < 48) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `${Math.floor(hours / 24)} days`;
}

/**
 * Staff hear again about a request nobody has answered. On December 28, 2026 a customer reported that live booking forms
 * took bookings outside their area; the one alert went out when it arrived, and nothing said it was still waiting four
 * hours later. While the email agent has a reminder of its own set for a request, it keeps that one instead.
 */
export const remindWaiting = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ queued: number }> => {
    const now = Date.now();
    let queued = 0;
    for (const state of REQUEST_STATES) {
      if (state === "resolved") continue;
      const rows = await ctx.db
        .query("supportRequests")
        .withIndex("by_stage_state_updated", (q) => q.eq("stage", "team").eq("state", state))
        .take(200);
      for (const row of rows) {
        if (!row.awaitingStaff) continue;
        // One wait runs from the first message nobody answered: writing again never starts the clock over.
        const answered = row.lastStaffAt ?? 0;
        const same = row.waitingAlert !== undefined && row.waitingAlert.since > answered;
        // For one the email agent passed over, the wait is since it did: until then the customer was being answered.
        const agent = await caseFor(ctx, row._id);
        const from = Math.max(answered ? (row.lastCustomerAt ?? now) : (row.escalation?.at ?? row.createdAt), agent?.mode === "auto" ? (agent.handoff?.at ?? 0) : 0);
        const since = same ? row.waitingAlert!.since : from;
        const step = waitingStep(now - since);
        if (step <= (same ? row.waitingAlert!.step : 0)) {
          // The start is kept from the first look, so a second message an hour later doesn't move it.
          if (!same) await ctx.db.patch(row._id, { waitingAlert: { since, step: 0 } });
          continue;
        }
        await ctx.db.patch(row._id, { waitingAlert: { since, step } });
        // Only while the agent will itself tell staff, or just has. A draft for staff, or one a person has taken, has no such timer.
        if (agent?.mode === "auto" && (agent.nextAt > 0 || (agent.overdueAt ?? 0) > now - HOUR)) continue;
        await queueAlert(ctx, { requestId: row._id, reason: "waiting", urgent: false });
        queued += 1;
      }
    }
    return { queued };
  },
});

export const pendingStaffAlerts = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("supportAlerts")
      .withIndex("by_sent_at", (q) => q.eq("sentAt", 0))
      .take(100);
    if (rows.length === 0) return null;
    const now = Date.now();
    const lines: { reason: keyof typeof REASON_WORDS; reference: string; company: string | null; area: string | null; priority: string | null; urgent: boolean; waited: string | null }[] = [];
    for (const row of rows) {
      const request = row.requestId ? await ctx.db.get(row.requestId) : null;
      const company = request ? await ctx.db.get(request.companyId) : null;
      if (row.requestId && !request) continue;
      // Answered since the reminder was queued: nothing is waiting any more.
      if (row.reason === "waiting" && !request?.awaitingStaff) continue;
      lines.push({
        reason: row.reason,
        reference: request?.reference ?? "help@",
        company: company?.name ?? null,
        area: request ? AREA_INFO[request.area].label : null,
        priority: request?.priority ?? null,
        urgent: row.urgent,
        waited: row.reason === "waiting" && request?.waitingAlert ? waitedWords(now - request.waitingAlert.since) : null,
      });
    }
    const staff = (await ctx.db.query("staff").take(200)).filter((row) => row.status === "active" && capabilitiesOf(row).has("support.requests"));
    const origin = process.env.ADMIN_ORIGIN?.trim() || process.env.APP_ORIGIN?.trim() || null;
    return {
      ids: rows.map((row) => row._id),
      key: `${rows[0]._id}-${rows.length}`,
      lines,
      consoleUrl: origin ? `${origin.replace(/\/$/, "")}/staff/support` : null,
      recipients: staff.map((row) => ({ email: row.email, name: row.name })),
    };
  },
});

export const markStaffAlertsSent = internalMutation({
  args: { ids: v.array(v.id("supportAlerts")) },
  handler: async (ctx, args) => {
    const now = Date.now();
    for (const id of args.ids) {
      const row = await ctx.db.get(id);
      if (row && row.sentAt === 0) await ctx.db.patch(id, { sentAt: now });
    }
    return null;
  },
});

/**
 * One text to each support staff member with a confirmed alert phone, for the blocking or urgent requests not yet
 * texted. Read on their own, not from the grouped email's batch: while email can't go, the batch keeps its rows and
 * grows, which used to text the same request again with every alert and, past 100 waiting, never read a new one.
 */
export const textUrgent = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("supportAlerts")
      .withIndex("by_urgent_texted", (q) => q.eq("urgent", true).eq("textedAt", undefined).gte("at", now - DAY))
      .take(50);
    if (rows.length === 0) return { queued: 0 };
    const references: string[] = [];
    for (const row of rows) {
      await ctx.db.patch(row._id, { textedAt: now });
      // An alert that was already emailed was texted with it, before texts were kept apart.
      if (row.sentAt > 0) continue;
      const request = row.requestId ? await ctx.db.get(row.requestId) : null;
      if (request && !references.includes(request.reference)) references.push(request.reference);
    }
    if (references.length === 0) return { queued: 0 };
    const staff = (await ctx.db.query("staff").take(200)).filter((row) => row.status === "active" && capabilitiesOf(row).has("support.requests") && row.alertPhone && row.alertPhoneVerifiedAt);
    const more = references.length > 1 ? ` and ${references.length - 1} more` : "";
    const body = `Selestial support: urgent request ${references[0]}${more}. Open staff Support.`;
    for (const person of staff) await queueNoticeIn(ctx, { kind: "internal_alert", reason: "urgent support request", dedupeKey: `support-alert:${rows[0]._id}:${person._id}`, to: person.alertPhone!, staffId: person._id, body });
    return { queued: staff.length };
  },
});

/** The grouped staff email. It names references and companies; never what anyone wrote. */
export function staffAlertEmail(lines: { reason: keyof typeof REASON_WORDS; reference: string; company: string | null; area: string | null; priority: string | null; waited?: string | null }[], consoleUrl: string | null) {
  const fresh = lines.filter((line) => line.reason === "new").length;
  const heading = fresh ? `${fresh} new support ${fresh === 1 ? "request" : "requests"}` : `${lines.length} support ${lines.length === 1 ? "update" : "updates"} waiting`;
  const words = lines.map((line) => [line.waited ? `${REASON_WORDS[line.reason]} after ${line.waited}` : REASON_WORDS[line.reason], line.reference, line.company, line.area, line.priority].filter(Boolean).join(" · "));
  const action = consoleUrl ? { label: "Open Support", url: consoleUrl } : undefined;
  return {
    subject: heading,
    html: emailLayout({ preheader: words[0] ?? heading, heading, bodyHtml: words.map((line) => `<p style="margin:0 0 10px 0;">${escapeHtml(line)}</p>`).join(""), action, footnote: "What the customer wrote is in the staff Support workspace, not in this email." }),
    text: emailText({ heading, lines: words, action }),
  };
}

export const sendStaffAlerts = internalAction({
  args: {},
  handler: async (ctx): Promise<{ sent: number }> => {
    await ctx.runMutation(internal.supportMail.textUrgent, {});
    await ctx.runMutation(internal.supportMail.remindWaiting, {});
    const pending = await ctx.runQuery(internal.supportMail.pendingStaffAlerts, {});
    if (!pending) return { sent: 0 };
    const provider = emailProvider();
    if (!provider || pending.recipients.length === 0) {
      // Nobody can be emailed: the alerts stay waiting and the queue in the staff console still shows every request.
      return { sent: 0 };
    }
    const message = staffAlertEmail(pending.lines, pending.consoleUrl);
    let reached = 0;
    let blocked = 0;
    let retry = false;
    for (const person of pending.recipients) {
      try {
        // One key per batch and person: a retry of the same batch never sends twice.
        const result = await provider.send({ to: person.email, ...message, idempotencyKey: `support-alerts-${pending.key}-${person.email}`.slice(0, 256) });
        if (result.ok) reached += 1;
        else if (result.retryable) retry = true;
        else if (result.problem === NOT_SENT_ON_TEST) blocked += 1;
      } catch {
        retry = true;
      }
    }
    // Sent when someone got it. A backend that isn't production drops what it may not send, rather than letting it pile up.
    if ((reached > 0 && !retry) || (reached === 0 && !retry && blocked === pending.recipients.length)) await ctx.runMutation(internal.supportMail.markStaffAlertsSent, { ids: pending.ids });
    return { sent: reached > 0 ? pending.lines.length : 0 };
  },
});

// ── help@ ────────────────────────────────────────────────────────────────────────────────────────

export const toAnswer = internalQuery({
  args: { inboxId: v.id("supportInbox") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.inboxId);
    return row && row.kind === "help_address" && row.autoReplied ? { to: row.from, subject: row.subject } : null;
  },
});

/**
 * The generic answer to mail at help@. It confirms receipt and says how to get help safely. It never names a
 * company, a request or anything the sender wrote, because the sender's address alone proves nothing. Marked
 * Auto-Submitted so other auto-responders don't answer it.
 */
export const helpAnswer = internalAction({
  args: { inboxId: v.id("supportInbox") },
  handler: async (ctx, args): Promise<{ sent: boolean }> => {
    if (!supportEmailsOn()) return { sent: false };
    const row = await ctx.runQuery(internal.supportMail.toAnswer, args);
    const provider = emailProvider();
    const sender = platformSender();
    if (!row || !provider || !sender.ok) return { sent: false };
    const heading = "We got your email";
    const lines = [
      "Thanks for writing to Selestial Support. A person on our team will read it.",
      "If you use Selestial, the fastest way to get help is inside the app: open Help & Support at the bottom of the sidebar, then Report a problem. Your request, our replies and any screenshots stay together there.",
      "For your account's safety we can't make account changes or share account details by email. If you can't sign in, reply with your company's name and we'll help you confirm who you are.",
      "Please don't send passwords, card numbers or codes by email.",
    ];
    const footnote = "You're getting this automatic reply because you wrote to Selestial Support.";
    const closing = platformClosing();
    const result = await provider.send({
      to: row.to,
      from: sender.from,
      ...(helpAddress() ? { replyTo: helpAddress()! } : {}),
      subject: row.subject ? `Re: ${row.subject}`.slice(0, 200) : "We got your email",
      html: emailLayout({ preheader: lines[0], heading, bodyHtml: lines.map((line) => `<p style="margin:0 0 12px 0;">${escapeHtml(line)}</p>`).join(""), footnote, closing }),
      text: emailText({ heading, lines, footnote, closing }),
      idempotencyKey: `support-help-answer-${args.inboxId}`,
      headers: { "Auto-Submitted": "auto-replied" },
    });
    return { sent: result.ok };
  },
});

// ── Files ────────────────────────────────────────────────────────────────────────────────────────

/** The stored file behind a signed address: only a checked, kept file. Anything else is a 404. */
export const attachmentFile = internalQuery({
  args: { attachmentId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("supportAttachments", args.attachmentId);
    const row = id ? await ctx.db.get(id) : null;
    if (!row || row.state !== "ready" || row.deletedAt !== undefined || !row.storageId || !row.requestId) return null;
    return { storageId: row.storageId, contentType: row.contentType, name: row.name };
  },
});

/** Daily: removes files kept past their time, and uploads that were never sent. Names and reasons stay. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query("supportAttachments")
      .withIndex("by_delete_after", (q) => q.eq("deletedAt", undefined).gt("deleteAfter", 0).lt("deleteAfter", now))
      .take(200);
    for (const row of due) {
      if (row.storageId) await ctx.storage.delete(row.storageId);
      await ctx.db.patch(row._id, { storageId: undefined, deletedAt: now });
    }
    const unsent = await ctx.db
      .query("supportAttachments")
      .withIndex("by_message_at", (q) => q.eq("messageId", undefined).lt("at", now - ATTACHMENT_LIMITS.unattachedHours * HOUR))
      .take(200);
    let dropped = 0;
    for (const row of unsent) {
      if (row.requestId !== undefined) continue;
      if (row.storageId) await ctx.storage.delete(row.storageId);
      await ctx.db.delete(row._id);
      dropped += 1;
    }
    // Drafts nobody touched in 60 days.
    const stale = await ctx.db.query("supportDrafts").take(500);
    for (const row of stale) if (now - row.updatedAt > 60 * DAY) await ctx.db.delete(row._id);
    return { deleted: due.length, dropped, more: due.length === 200 || unsent.length === 200 };
  },
});

