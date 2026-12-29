/**
 * Every email that arrives at Selestial's receiving domain (docs/email/06-managed-email.md §8).
 *
 *  1. `record`: the email service's notice is written down before anything else, once per email. From here on
 *     a failed step never loses the email: the row stays, says what went wrong, and is tried again (the service
 *     keeps the email for 30 days, so staff can retry it from the admin console within that time).
 *  2. `fetchAndFile`: the email is fetched (the notice carries no body), then `file` decides whose it is:
 *       - a managed-email conversation's reply address (e-<key>@): filed on that company's conversation and
 *         handed to the one workflow that owns it (Recruiter, Care), or to a person;
 *       - one of a company's own managed addresses: filed for a person to read;
 *       - anything else: handed unchanged to the Support, Growth, Prospector and Sales routers
 *         (convex/salesInbound.ts), and no content is kept here.
 *  3. Attachments of filed email are copied into storage, only of allowed kinds and sizes.
 *
 * An arriving email is never trusted: it can't grant anything, can't change billing, and can't reach another
 * company's records. The reply address names a conversation; the sender is checked against that conversation's
 * person, and mail from anyone else is kept for a person and acted on by no agent. Automatic replies (out of
 * office, bounces, lists) are kept and never answered, so two machines can't write to each other forever.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { staffMutation } from "./lib/builders";
import { admitFile } from "./lib/files/intake";
import { normalAddress } from "./lib/compliance/recipients";
import { receive as careReceive } from "./lib/clientCare/intake";
import { addressOf, isVerifiedFrom } from "./lib/email/senders";
import { senderForRecipients, threadForRecipients } from "./lib/email/managed";
import { cleanMessageId } from "./lib/email/managedSend";
import { sanitizeEmailHtml } from "./lib/email/sanitize";
import { receiveAtSupport, supportCheckArrived } from "./lib/email/support";
import { recordEvent, type Subject } from "./lib/events";
import { notifyMembers } from "./lib/notify/route";
import { allow } from "./lib/rateLimit";
import { isActive } from "./lib/recruiter/applications";
import { applicantReplied } from "./lib/recruiter/intake";
import { replyIntentOf } from "./lib/recruiter/interpret";
import { isAutomatic, replyText, textFromHtml } from "./lib/sales/replyAddress";
import { deleteStored } from "./lib/uploads";
import { receiveReply } from "./salesInbound";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Waits between tries to fetch an email after a temporary failure: about two hours in all. */
const RETRY_MS = [1, 5, 15, 30, 60].map((minutes) => minutes * MINUTE);
/** Content of filed email is kept this long, then removed; the row's facts stay for diagnostics. */
export const KEEP_CONTENT_MS = 365 * DAY;
/** A row with no content (handed on, ignored) is kept this long for diagnostics. */
const KEEP_FACTS_MS = 90 * DAY;
const MAX_TEXT = 20_000;
const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/**
 * Waits between tries to download an attachment after a temporary failure (a busy or unreachable email service).
 * A download only reads, so asking again is safe; the service keeps the attachment for 30 days.
 */
export const ATTACHMENT_RETRY_MS = [1, 5, 30].map((minutes) => minutes * MINUTE);
const temporary = (status: number) => status === 408 || status === 429 || status >= 500;
/** Kinds a person can open safely. Anything else is listed by name and not stored. */
const ATTACHMENT_TYPES = /^(application\/pdf|image\/(png|jpe?g|gif|webp|heic)|text\/plain|text\/csv|application\/msword|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)|application\/vnd\.ms-excel)$/i;
/** More than this many emails on one conversation in an hour: kept, and no agent is started. */
const THREAD_PER_HOUR = 20;
/** Emails a company's own address may receive straight (not as a reply) in a day before the rest aren't kept. */
const DIRECT_PER_DAY = 50;

const strings = (value: unknown, max = 30): string[] => (Array.isArray(value) ? value.filter((row): row is string => typeof row === "string").slice(0, max).map((row) => row.slice(0, 320)) : []);

/** The first notice of an email: kept once, and processing started. A repeated notice changes nothing. */
export const record = internalMutation({
  args: { emailId: v.string(), from: v.string(), to: v.array(v.string()), cc: v.array(v.string()), subject: v.string(), messageId: v.optional(v.string()), attachments: v.array(v.object({ id: v.string(), filename: v.string(), contentType: v.string() })) },
  handler: async (ctx, args): Promise<{ recorded: boolean; inboundId: Id<"emailInbound"> | null }> => {
    const seen = await ctx.db
      .query("emailInbound")
      .withIndex("by_provider_id", (q) => q.eq("providerEmailId", args.emailId))
      .first();
    if (seen) return { recorded: false, inboundId: seen._id };
    const now = Date.now();
    const inboundId = await ctx.db.insert("emailInbound", {
      providerEmailId: args.emailId,
      receivedAt: now,
      status: "received",
      attempts: 0,
      nextAttemptAt: now,
      from: args.from,
      to: args.to,
      cc: args.cc,
      subject: args.subject || undefined,
      messageId: args.messageId,
      attachments: args.attachments.slice(0, MAX_ATTACHMENTS).map((row) => ({ providerAttachmentId: row.id, filename: row.filename, contentType: row.contentType, state: "waiting" as const })),
      purgeAfter: now + KEEP_FACTS_MS,
    });
    await ctx.scheduler.runAfter(0, internal.emailInbound.fetchAndFile, { inboundId });
    return { recorded: true, inboundId };
  },
});

export const forProcess = internalQuery({
  args: { inboundId: v.id("emailInbound") },
  handler: async (ctx, args) => ctx.db.get(args.inboundId),
});

export const started = internalMutation({
  args: { inboundId: v.id("emailInbound") },
  handler: async (ctx, args): Promise<number | null> => {
    const row = await ctx.db.get(args.inboundId);
    if (!row || (row.status !== "received" && row.status !== "failed" && row.status !== "processing")) return null;
    await ctx.db.patch(row._id, { status: "processing", attempts: row.attempts + 1, nextAttemptAt: Date.now() + 30 * MINUTE });
    return row.attempts;
  },
});

/** A step failed: tried again later, or kept as failed with the reason once the tries run out. */
export const stepFailed = internalMutation({
  args: { inboundId: v.id("emailInbound"), why: v.string(), retry: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.inboundId);
    if (!row) return;
    const attempt = row.attempts - 1;
    if (args.retry && attempt < RETRY_MS.length) {
      const at = Date.now() + RETRY_MS[attempt];
      await ctx.db.patch(row._id, { status: "received", note: args.why, nextAttemptAt: at });
      await ctx.scheduler.runAt(at, internal.emailInbound.fetchAndFile, { inboundId: row._id });
      return;
    }
    await ctx.db.patch(row._id, { status: "failed", note: args.why, nextAttemptAt: undefined });
    console.error("A received email could not be processed; it is kept as failed for staff to retry.", { inboundId: row._id });
  },
});

type Fetched = { from: string; fromName?: string; to: string[]; cc: string[]; subject: string; text: string; html?: string; messageId?: string; inReplyTo?: string; references: string[]; automatic: boolean; authentication: { spf?: string; dkim?: string; dmarc?: string }; receivedAt: number };

export const fetchAndFile = internalAction({
  args: { inboundId: v.id("emailInbound") },
  handler: async (ctx, args): Promise<string> => {
    const row = await ctx.runQuery(internal.emailInbound.forProcess, args);
    if (!row) return "gone";
    const attempt = await ctx.runMutation(internal.emailInbound.started, args);
    if (attempt === null) return "already_done";
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) {
      await ctx.runMutation(internal.emailInbound.stepFailed, { inboundId: args.inboundId, why: "The email service isn't connected on this deployment.", retry: false });
      return "not_configured";
    }
    let response: Response;
    try {
      response = await fetch(`https://api.resend.com/emails/receiving/${row.providerEmailId}`, { headers: { Authorization: `Bearer ${apiKey}` } });
    } catch {
      await ctx.runMutation(internal.emailInbound.stepFailed, { inboundId: args.inboundId, why: "The email service didn't answer.", retry: true });
      return "retrying";
    }
    if (response.status === 404) {
      await ctx.runMutation(internal.emailInbound.stepFailed, { inboundId: args.inboundId, why: "The email service no longer has this email.", retry: false });
      return "gone";
    }
    if (response.status === 429 || response.status >= 500) {
      await ctx.runMutation(internal.emailInbound.stepFailed, { inboundId: args.inboundId, why: `The email service answered ${response.status}.`, retry: true });
      return "retrying";
    }
    if (!response.ok) {
      await ctx.runMutation(internal.emailInbound.stepFailed, { inboundId: args.inboundId, why: `The email service refused to hand over the email (${response.status}).`, retry: false });
      return "refused";
    }
    const email = (await response.json()) as Record<string, unknown>;
    const headers: Record<string, string> = {};
    if (email.headers && typeof email.headers === "object") for (const [key, value] of Object.entries(email.headers as Record<string, unknown>).slice(0, 120)) if (typeof value === "string") headers[key.toLowerCase()] = value.slice(0, 2000);
    const auth = (email.authentication && typeof email.authentication === "object" ? email.authentication : {}) as Record<string, unknown>;
    const from = typeof email.from === "string" ? email.from.slice(0, 320) : row.from;
    const html = typeof email.html === "string" ? email.html : undefined;
    const text = typeof email.text === "string" && email.text.trim() ? email.text : html ? textFromHtml(html) : "";
    const created = typeof email.created_at === "string" ? Date.parse(email.created_at) : NaN;
    const named = (headers.from ?? "").match(/^\s*"?([^"<]{1,80}?)"?\s*</)?.[1]?.trim();
    const fetched: Fetched = {
      from,
      ...(named ? { fromName: named } : {}),
      to: [...strings(email.to), ...strings(email.received_for), ...row.to].slice(0, 40),
      cc: strings(email.cc),
      subject: typeof email.subject === "string" ? email.subject.slice(0, 300) : (row.subject ?? ""),
      text: text.slice(0, MAX_TEXT),
      ...(html ? { html: sanitizeEmailHtml(html) } : {}),
      messageId: (typeof email.message_id === "string" ? email.message_id : headers["message-id"])?.slice(0, 300),
      inReplyTo: headers["in-reply-to"]?.slice(0, 300),
      references: (headers.references ?? "").split(/\s+/).filter(Boolean).slice(-10),
      automatic: isAutomatic(headers, from),
      authentication: { ...(typeof auth.spf === "string" ? { spf: auth.spf } : {}), ...(typeof auth.dkim === "string" ? { dkim: auth.dkim } : {}), ...(typeof auth.dmarc === "string" ? { dmarc: auth.dmarc } : {}) },
      receivedAt: Number.isFinite(created) ? created : row.receivedAt,
    };
    let outcome: { status: string; storeAttachments: boolean };
    try {
      outcome = await ctx.runMutation(internal.emailInbound.file, { inboundId: args.inboundId, email: JSON.stringify(fetched) });
    } catch (error) {
      // The filing rolled back. The row is kept and tried again; nothing was half-filed.
      await ctx.runMutation(internal.emailInbound.stepFailed, { inboundId: args.inboundId, why: `Filing failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`, retry: true });
      return "retrying";
    }
    if (outcome.storeAttachments) await ctx.scheduler.runAfter(0, internal.emailInbound.storeAttachments, { inboundId: args.inboundId });
    return outcome.status;
  },
});

/** Decides whose email it is, files it, and starts what follows. One transaction: it either all happens or none of it. */
export const file = internalMutation({
  args: { inboundId: v.id("emailInbound"), email: v.string() },
  handler: async (ctx, args): Promise<{ status: string; storeAttachments: boolean }> => {
    const row = await ctx.db.get(args.inboundId);
    if (!row || row.status !== "processing") return { status: "already_done", storeAttachments: false };
    const email = JSON.parse(args.email) as Fetched;
    const recipients = [...email.to, ...email.cc];
    const failedAuthentication = email.authentication.dmarc === "fail" || (email.authentication.spf === "fail" && email.authentication.dkim === "fail");
    const facts = { from: email.from.slice(0, 320), ...(email.fromName ? { fromName: email.fromName } : {}), to: email.to.slice(0, 30), cc: email.cc.slice(0, 30), subject: email.subject || undefined, messageId: email.messageId, inReplyTo: email.inReplyTo, references: email.references, authentication: email.authentication, automatic: email.automatic, receivedAt: Math.min(email.receivedAt, Date.now()), nextAttemptAt: undefined };

    const thread = await threadForRecipients(ctx, recipients);
    const ownAddress = thread ? null : await senderForRecipients(ctx, recipients);
    if (!thread && !ownAddress) {
      // Not managed email: Support, Growth, Prospector or Sales, exactly as before. Nothing of its content is kept here.
      const handed = await receiveReply(ctx, { providerId: `resend-in:${row.providerEmailId}`, from: email.from, recipients, subject: email.subject, text: email.text, automatic: email.automatic, failedAuthentication, receivedAt: facts.receivedAt, authentication: email.authentication, ...(email.messageId ? { messageId: email.messageId } : {}) });
      await ctx.db.patch(row._id, { ...facts, status: handed.taken ? "passed" : "unmatched", note: handed.taken ? `Handed on: ${handed.why}.` : `No conversation matched (${handed.why}).`, attachments: [] });
      return { status: handed.taken ? "passed" : "unmatched", storeAttachments: false };
    }

    const companyId = (thread?.companyId ?? ownAddress?.companyId)!;
    const company = await ctx.db.get(companyId);
    if (!company || company.deletedAt) {
      await ctx.db.patch(row._id, { ...facts, status: "ignored", note: "The company no longer exists.", attachments: [] });
      return { status: "ignored", storeAttachments: false };
    }
    // Selestial's own check that this support address works: noted, never filed as someone writing in.
    if (ownAddress?.purpose === "support" && (await supportCheckArrived(ctx, ownAddress, { from: email.from, subject: email.subject }))) {
      await ctx.db.patch(row._id, { ...facts, companyId, status: "ignored", note: "Selestial's own check of your support address. It arrived.", attachments: [] });
      return { status: "ignored", storeAttachments: false };
    }
    const sender = addressOf(email.from);
    const reply = replyText(email.text).slice(0, 4000);
    const content = { companyId, text: email.text.slice(0, MAX_TEXT), replyText: reply, ...(email.html ? { html: email.html } : {}), purgeAfter: Date.now() + KEEP_CONTENT_MS };

    // Mail sent straight to a company's From address: kept on a conversation with that person for someone to read.
    // Capped per company and day: the recipient list partly comes from headers a sender writes, so a stranger could
    // otherwise create conversations and notices for the Owner without limit.
    if (!thread && !(await allow(ctx, `email-direct:${companyId}`, DIRECT_PER_DAY, DAY))) {
      await ctx.db.patch(row._id, { ...facts, status: "ignored", note: `More than ${DIRECT_PER_DAY} emails reached this business address directly today; this one wasn't kept.`, attachments: [] });
      return { status: "ignored", storeAttachments: false };
    }
    const conversation = thread ?? (await directThread(ctx, companyId, ownAddress!, sender ?? email.from, email.fromName, ownAddress!.purpose === "support" ? "care" : "general"));
    const verified = Boolean(sender) && sender === conversation.counterpart && !failedAuthentication && Boolean(thread);
    const now = Date.now();
    const references = [...new Set([...(conversation.references ?? []), ...(email.references ?? []), ...(email.messageId ? [email.messageId] : [])].map(cleanMessageId).filter((id): id is string => Boolean(id)))].slice(-10);
    await ctx.db.patch(conversation._id, { lastInboundAt: now, activityAt: now, unread: true, ...(email.messageId && cleanMessageId(email.messageId) ? { lastMessageId: cleanMessageId(email.messageId)! } : {}), references });
    const base = { ...facts, ...content, threadId: conversation._id, verifiedSender: verified };

    // An out-of-office note, a bounce or a list: kept, never answered.
    if (email.automatic) {
      await ctx.db.patch(row._id, { ...base, status: "ignored", note: "An automatic reply. Kept on the conversation; no agent answers it." });
      await ctx.db.patch(conversation._id, { unread: conversation.unread ?? false });
      return { status: "ignored", storeAttachments: false };
    }
    const subject: Subject = conversation.applicationId ? { table: "applications", id: conversation.applicationId } : conversation.customerId ? { table: "customers", id: conversation.customerId } : { table: "emailThreads", id: conversation._id };
    await recordEvent(ctx, { companyId, type: "email.reply_received", actor: { kind: "system" }, subject, data: { workflow: conversation.workflow, verified } });

    const flooded = !(await allow(ctx, `email-in:${conversation._id}`, THREAD_PER_HOUR, HOUR));
    const agentsMayAct = conversation.owner.kind === "agents" && conversation.agentsPausedAt === undefined && !flooded;

    // Someone wrote to the company's support address: Care's, when they are one known client whose email proved itself.
    if (!thread && ownAddress!.purpose === "support") {
      const proven = !failedAuthentication && (email.authentication.dmarc === "pass" || email.authentication.dkim === "pass");
      const care = await receiveAtSupport(ctx, { thread: conversation, sender, proven, flooded, text: reply || email.text.slice(0, 4000), receivedAt: facts.receivedAt, providerKey: `resend-in:${row.providerEmailId}` });
      if (!care.taken) await toReview(ctx, (await ctx.db.get(conversation._id))!, care.why);
      await ctx.db.patch(row._id, { ...base, ...(care.taken ? { verifiedSender: true } : {}), status: "filed", handledBy: care.taken ? "Care" : "a person", note: care.taken ? "Care took it." : `${care.why} It is in your Care queue for a person.` });
      return { status: "filed", storeAttachments: true };
    }
    if (!verified) {
      const why = !thread
        ? `${sender ?? "Someone"} wrote straight to your business address.`
        : failedAuthentication
          ? `An email claiming to be from ${sender ?? "someone"} didn't pass the sender checks.`
          : `An email from ${sender ?? "an unknown sender"} arrived on a conversation with ${conversation.counterpart}.`;
      await toReview(ctx, conversation, why);
      await ctx.db.patch(row._id, { ...base, status: "filed", handledBy: "a person", note: `${why} Kept for a person; no agent acts on it.` });
      return { status: "filed", storeAttachments: true };
    }
    if (flooded) await toReview(ctx, conversation, `More than ${THREAD_PER_HOUR} emails arrived on this conversation in an hour.`);

    let handledBy = "a person";
    let note = "Filed on the conversation.";
    if (conversation.workflow === "hiring" && conversation.applicationId) {
      const application = await ctx.db.get(conversation.applicationId);
      const applicant = application ? await ctx.db.get(application.applicantId) : null;
      if (application && applicant && application.companyId === companyId && isActive(application)) {
        const sourceMessageId = await ctx.db.insert("sourceMessages", { companyId, inboundId: row._id, providerMessageId: `resend-in:${row.providerEmailId}`, classification: "applicant_reply", classifiedBy: "rule", reason: "A reply to the company's managed email.", source: application.source, fromAddress: sender ?? undefined, subject: email.subject.slice(0, 200), receivedAt: facts.receivedAt, excerpt: reply.slice(0, 6000), applicationId: application._id });
        const others = (await ctx.db.query("applications").withIndex("by_company_applicant", (q) => q.eq("companyId", companyId).eq("applicantId", applicant._id)).take(20)).filter(isActive);
        const result = await applicantReplied(ctx, { application, applicant, others, sourceMessageId, intent: replyIntentOf(reply || email.text), agents: agentsMayAct, where: "the Selestial Inbox" });
        handledBy = agentsMayAct ? "Recruiter" : "a person (the conversation was taken over)";
        note = `Recruiter read it as: ${result.replace(/_/g, " ")}.`;
      } else {
        await toReview(ctx, conversation, "A reply arrived about an application that is closed.");
        note = "The application is closed, so it was kept for a person.";
      }
    } else if (conversation.customerId && agentsMayAct && conversation.workflow !== "sales") {
      const care = await careReceive(ctx, { companyId, channel: "email", from: normalAddress("email", sender!)!, text: reply || email.text.slice(0, 4000), receivedAt: facts.receivedAt, providerKey: `resend-in:${row.providerEmailId}` });
      if (care.taken) {
        handledBy = "Care";
        note = care.repeated ? "Care already had it." : "Care took it.";
      } else {
        await toReview(ctx, conversation, `Care couldn't take it: ${care.why}`);
        note = `Kept for a person: ${care.why}`;
      }
    } else if (!agentsMayAct && conversation.owner.kind === "member") {
      await notifyMembers(ctx, { companyId, event: "email_attention", ref: conversation._id, key: `reply:${row._id}`, also: [conversation.owner.memberId], facts: { kind: "review", why: `${conversation.counterpartName ?? conversation.counterpart} replied on a conversation you took over.` } });
    } else {
      await toReview(ctx, conversation, `${conversation.counterpartName ?? conversation.counterpart} replied, and no agent answers this kind of conversation by itself.`);
    }
    await ctx.db.patch(row._id, { ...base, status: "filed", handledBy, note });
    // The Owner's own test: their reply arriving back proves replies reach Selestial.
    const settings = await ctx.db.query("emailSettings").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique();
    if (settings?.test?.threadId === conversation._id && !settings.test.replyAt) await ctx.db.patch(settings._id, { test: { ...settings.test, replyAt: now } });
    return { status: "filed", storeAttachments: true };
  },
});

/** A person needs to read this conversation: no agent answers it until someone returns it. */
async function toReview(ctx: MutationCtx, thread: Doc<"emailThreads">, why: string) {
  if (thread.owner.kind === "agents") await ctx.db.patch(thread._id, { owner: { kind: "review" }, ownerReason: why.slice(0, 300), ownerChangedAt: Date.now(), ownerChangedBy: undefined });
  await notifyMembers(ctx, { companyId: thread.companyId, event: "email_attention", ref: thread._id, key: `review:${thread._id}:${new Date().toISOString().slice(0, 10)}`, facts: { kind: "review", why: why.slice(0, 300) } });
}

/** A conversation for mail that came straight to a company's own address. Never answered by an agent. */
async function directThread(ctx: MutationCtx, companyId: Id<"companies">, own: Doc<"emailSenders">, from: string, name?: string, workflow: "general" | "care" = "general"): Promise<Doc<"emailThreads">> {
  const counterpart = (addressOf(from) ?? from).toLowerCase().slice(0, 320);
  const existing = await ctx.db
    .query("emailThreads")
    .withIndex("by_company_counterpart", (q) => q.eq("companyId", companyId).eq("counterpart", counterpart).eq("workflow", workflow))
    .first();
  if (existing) return existing;
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const now = Date.now();
  const id = await ctx.db.insert("emailThreads", { companyId, replyKey: Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""), workflow, team: own.team, counterpart, ...(name ? { counterpartName: name.slice(0, 80) } : {}), ...(own.purpose !== "support" || isVerifiedFrom(own.address) ? { sentFrom: own.address } : {}), owner: { kind: "review" }, ownerReason: "Written straight to your business address.", ownerChangedAt: now, activityAt: now, createdAt: now });
  return (await ctx.db.get(id))!;
}

// ── Attachments ─────────────────────────────────────────────────────────────────────────────────

export const storeAttachments = internalAction({
  args: { inboundId: v.id("emailInbound") },
  handler: async (ctx, args) => {
    const row = await ctx.runQuery(internal.emailInbound.forProcess, args);
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!row || row.status !== "filed" || !apiKey) return;
    let again: number | null = null;
    for (const attachment of row.attachments ?? []) {
      if (attachment.state !== "waiting") continue;
      const done = (state: "stored" | "blocked" | "failed", extra: { storageId?: Id<"_storage">; why?: string; size?: number } = {}) => ctx.runMutation(internal.emailInbound.attachmentDone, { inboundId: args.inboundId, providerAttachmentId: attachment.providerAttachmentId, state, ...extra });
      // A temporary failure: left waiting and tried again later, until its tries run out.
      const later = async (why: string) => {
        const delay = await ctx.runMutation(internal.emailInbound.attachmentLater, { inboundId: args.inboundId, providerAttachmentId: attachment.providerAttachmentId, why });
        if (delay !== null) again = again === null ? delay : Math.min(again, delay);
      };
      if (!ATTACHMENT_TYPES.test(attachment.contentType)) {
        await done("blocked", { why: "This kind of file isn't opened in Selestial. Ask them to send it another way if you need it." });
        continue;
      }
      try {
        // The service gives a short-lived download address (it lasts an hour), so it is asked for now and used at once.
        const meta = await fetch(`https://api.resend.com/emails/receiving/${row.providerEmailId}/attachments/${attachment.providerAttachmentId}`, { headers: { Authorization: `Bearer ${apiKey}` } });
        if (!meta.ok) {
          if (temporary(meta.status)) await later(`The email service answered ${meta.status}.`);
          else await done("failed", { why: `The email service answered ${meta.status}.` });
          continue;
        }
        const info = (await meta.json()) as { download_url?: unknown; size?: unknown };
        const size = typeof info.size === "number" ? info.size : undefined;
        if (size !== undefined && size > MAX_ATTACHMENT_BYTES) {
          await done("blocked", { why: "Larger than 10 MB, so it wasn't kept.", size });
          continue;
        }
        if (typeof info.download_url !== "string" || !/^https:\/\//.test(info.download_url)) {
          await done("failed", { why: "The email service gave no download address." });
          continue;
        }
        const file = await fetch(info.download_url);
        const blob = await file.blob();
        if (!file.ok && temporary(file.status)) {
          await later("The file couldn't be downloaded.");
          continue;
        }
        if (!file.ok || blob.size > MAX_ATTACHMENT_BYTES) {
          await done(file.ok ? "blocked" : "failed", { why: file.ok ? "Larger than 10 MB, so it wasn't kept." : "The file couldn't be downloaded." });
          continue;
        }
        // Stored under its lower-case type (and "image/jpg" as "image/jpeg") so intake reads the type it was allowed as.
        const type = attachment.contentType.toLowerCase() === "image/jpg" ? "image/jpeg" : attachment.contentType.toLowerCase();
        const storageId = await ctx.storage.store(new Blob([blob], { type }));
        await done("stored", { storageId, size: blob.size });
      } catch {
        // The connection failed before an answer: nothing was kept, so asking again is safe.
        await later("The file couldn't be downloaded.");
      }
    }
    if (again !== null) await ctx.scheduler.runAfter(again, internal.emailInbound.storeAttachments, args);
  },
});

/** Counts a temporary failure. The wait before the next try, or null once its tries ran out and it is marked failed. */
export const attachmentLater = internalMutation({
  args: { inboundId: v.id("emailInbound"), providerAttachmentId: v.string(), why: v.string() },
  handler: async (ctx, args): Promise<number | null> => {
    const row = await ctx.db.get(args.inboundId);
    if (!row) return null;
    let delay = null as number | null;
    const attachments = (row.attachments ?? []).map((a) => {
      if (a.providerAttachmentId !== args.providerAttachmentId || a.state !== "waiting") return a;
      const tries = (a.tries ?? 0) + 1;
      if (tries > ATTACHMENT_RETRY_MS.length) return { ...a, tries, state: "failed" as const, why: `${args.why} It was tried ${tries} times.` };
      delay = ATTACHMENT_RETRY_MS[tries - 1];
      return { ...a, tries };
    });
    await ctx.db.patch(row._id, { attachments });
    return delay;
  },
});

export const attachmentDone = internalMutation({
  args: { inboundId: v.id("emailInbound"), providerAttachmentId: v.string(), state: v.union(v.literal("stored"), v.literal("blocked"), v.literal("failed")), storageId: v.optional(v.id("_storage")), why: v.optional(v.string()), size: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.inboundId);
    if (!row) {
      if (args.storageId) await ctx.storage.delete(args.storageId);
      return;
    }
    let state = args.state;
    let why = args.why;
    let storageId = args.storageId;
    if (state === "stored" && storageId) {
      // Held like any upload until its contents are checked against its type (convex/lib/files/intake.ts):
      // openAttachment hands out no address before then.
      const admitted = await admitFile(ctx, { storageId, policy: "document", source: "email.attachment", companyId: row.companyId, fromLink: true });
      if ("refused" in admitted) {
        await ctx.storage.delete(storageId);
        state = "blocked";
        why = "This kind of file isn't opened in Selestial. Ask them to send it another way if you need it.";
        storageId = undefined;
      }
    }
    const attachments = (row.attachments ?? []).map((a) => (a.providerAttachmentId === args.providerAttachmentId ? { ...a, state, ...(storageId ? { storageId } : {}), ...(why ? { why } : {}), ...(args.size !== undefined ? { size: args.size } : {}) } : a));
    await ctx.db.patch(row._id, { attachments });
  },
});

// ── Upkeep ──────────────────────────────────────────────────────────────────────────────────────

/** Hourly: restarts processing a crash left behind, and removes content past its retention. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const status of ["received", "processing"] as const) {
      const stuck = await ctx.db
        .query("emailInbound")
        .withIndex("by_status_next", (q) => q.eq("status", status).lt("nextAttemptAt", now - 5 * MINUTE))
        .take(50);
      for (const row of stuck) {
        if (row.attempts > RETRY_MS.length) {
          await ctx.db.patch(row._id, { status: "failed", note: row.note ?? "Processing stopped and its tries ran out.", nextAttemptAt: undefined });
          continue;
        }
        await ctx.db.patch(row._id, { status: "received", nextAttemptAt: now + 30 * MINUTE });
        await ctx.scheduler.runAfter(0, internal.emailInbound.fetchAndFile, { inboundId: row._id });
      }
    }
    const old = await ctx.db
      .query("emailInbound")
      .withIndex("by_purge", (q) => q.lt("purgeAfter", now))
      .take(100);
    for (const row of old) {
      if (row.purgedAt) continue;
      for (const attachment of row.attachments ?? []) if (attachment.storageId) await deleteStored(ctx, attachment.storageId);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the stored file is deleted above; drop its id.
      if (row.status === "filed" || row.threadId) await ctx.db.patch(row._id, { text: undefined, replyText: undefined, html: undefined, attachments: (row.attachments ?? []).map(({ storageId: _storageId, ...rest }) => ({ ...rest, state: "blocked" as const, why: "Removed after the retention period." })), purgedAt: now, purgeAfter: Number.MAX_SAFE_INTEGER });
      else await ctx.db.delete(row._id);
    }
  },
});

/** Staff: try a failed email again (the email service keeps it for 30 days). Audited; shows no content. */
export const retry = staffMutation({
  args: { inboundId: v.id("emailInbound") },
  capability: "agents.recover",
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.inboundId);
    if (!row || row.status !== "failed") return { retried: false };
    await ctx.db.patch(row._id, { status: "received", attempts: 0, note: `Retried by ${ctx.staff.email}.`, nextAttemptAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.emailInbound.fetchAndFile, { inboundId: row._id });
    if (row.companyId) await recordEvent(ctx, { companyId: row.companyId, type: "email.inbound_retried", actor: { kind: "system" }, subject: { table: "emailInbound", id: row._id }, data: { by: ctx.staff.email } });
    return { retried: true };
  },
});
