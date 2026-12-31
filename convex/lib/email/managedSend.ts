/**
 * The send side of managed business email (docs/email/06-managed-email.md §8, §12): threading headers, the
 * messages waiting for the company's sender, and delivery health.
 *
 * Delivery health is kept per company, never across companies: one company's bounces or spam reports pause
 * that company's managed email and nobody else's. The thresholds are stricter than the email provider's own
 * (bounces under 4%, spam reports under 0.08%), so a company is paused, and asked to clean its list, before it
 * could put every other company's delivery at risk.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Recipient } from "../compliance/schema";
import { recordEvent } from "../events";
import { emailProvider } from "../messaging/email";
import { messageByKey, type SendIntent } from "../messaging/outbox";
import { dueIn, startingState } from "../messaging/planning";
import { checkSend, type PolicyCode } from "../messaging/policy";
import { waitingOn } from "../inbox/events";
import { notifyMembers } from "../notify/route";
import { settingsOf } from "./managed";

/** A message waiting for the company's email sender: paused, over today's limit, or its domain unavailable. */
export const MANAGED_WAITING = "email_sender_waiting";
/** An agent's email that wasn't sent because a person took the conversation over. */
export const MANAGED_TAKEN_OVER = "email_taken_over";

/** In-Reply-To and References for an email in a conversation the person has written in. Values from records, checked again by the provider. */
export function threadHeaders(thread: Pick<Doc<"emailThreads">, "lastMessageId" | "references">): Record<string, string> {
  const id = cleanMessageId(thread.lastMessageId);
  if (!id) return {};
  const chain = [...(thread.references ?? []).map(cleanMessageId).filter((value): value is string => Boolean(value)), id];
  const unique = [...new Set(chain)].slice(-10);
  return { "In-Reply-To": id, References: unique.join(" ") };
}

/** A Message-ID as `<local@domain>`, or null. Nothing that could add a header line survives. */
export function cleanMessageId(value: string | undefined | null): string | null {
  const raw = (value ?? "").trim();
  const inner = raw.replace(/^<|>$/g, "");
  return /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]{1,200}@[A-Za-z0-9.-]{1,200}$/.test(inner) ? `<${inner}>` : null;
}

/** Messages of this company waiting for its sender, newest first. */
export async function managedWaiting(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"messages">[]> {
  return waitingOn(ctx, companyId, MANAGED_WAITING);
}

/** Hands each waiting message back to the sender, which decides again as things stand now (permissions, suppression, relevance). */
export async function resumeManagedWaiting(ctx: MutationCtx, companyId: Id<"companies">): Promise<number> {
  const waiting = await managedWaiting(ctx, companyId);
  for (const [i, message] of waiting.entries()) {
    // Still held until the sender takes it, so one that waited too long to be true closes there (lib/messaging/heldAge.ts).
    await ctx.db.patch(message._id, { refusal: undefined, problem: undefined, ...dueIn(i * 1000) });
    await ctx.scheduler.runAfter(i * 1000, internal.messaging.deliver, { messageId: message._id });
  }
  return waiting.length;
}

/** Below this many sends in the window, rates say too little to pause anyone. */
export const HEALTH_MIN_SENT = 25;
/** Hard bounces above this share of sends pause the company's managed email. */
export const HEALTH_BOUNCE_RATE = 0.05;
/** Spam reports: at least this many, and above this share. */
export const HEALTH_COMPLAINTS = 2;
export const HEALTH_COMPLAINT_RATE = 0.003;

export type Health = { sent: number; delivered: number; bounced: number; complained: number; bounceRate: number; complaintRate: number; verdict: "good" | "watch" | "paused" | "quiet" };

export function healthOf(settings: Pick<Doc<"emailSettings">, "health" | "restriction"> | null): Health {
  const h = settings?.health ?? { sent: 0, delivered: 0, bounced: 0, complained: 0, windowStart: 0 };
  const bounceRate = h.sent ? h.bounced / h.sent : 0;
  const complaintRate = h.sent ? h.complained / h.sent : 0;
  const verdict: Health["verdict"] = settings?.restriction ? "paused" : h.sent === 0 ? "quiet" : bounceRate > HEALTH_BOUNCE_RATE / 2 || h.complained > 0 ? "watch" : "good";
  return { sent: h.sent, delivered: h.delivered, bounced: h.bounced, complained: h.complained, bounceRate, complaintRate, verdict };
}

/** A delivery report for a managed email: counted for the company, and the company paused if its mail is hurting delivery. */
export async function recordManagedOutcome(ctx: MutationCtx, message: Doc<"messages">, outcome: string): Promise<void> {
  if (message.channel !== "email" || !message.sentFrom) return;
  const settings = await settingsOf(ctx, message.companyId);
  if (!settings?.health) return;
  const h = { ...settings.health };
  if (outcome === "delivered") h.delivered += 1;
  else if (outcome === "bounced" || outcome === "suppressed") h.bounced += 1;
  else if (outcome === "complained") h.complained += 1;
  else return;
  await ctx.db.patch(settings._id, { health: h });
  if (settings.restriction || h.sent < HEALTH_MIN_SENT) return;
  const bounceRate = h.bounced / h.sent;
  const tooManyComplaints = h.complained >= HEALTH_COMPLAINTS && h.complained / h.sent > HEALTH_COMPLAINT_RATE;
  if (bounceRate <= HEALTH_BOUNCE_RATE && !tooManyComplaints) return;
  const reason = tooManyComplaints
    ? `${h.complained} people marked your recent emails as spam. Check who you're writing to, then ask Selestial support to resume.`
    : `${Math.round(bounceRate * 100)}% of your recent emails bounced. Check the addresses on your records, then ask Selestial support to resume.`;
  await ctx.db.patch(settings._id, { restriction: { kind: "health_paused", reason, at: Date.now(), by: "delivery health" } });
  await recordEvent(ctx, { companyId: message.companyId, type: "email.paused", actor: { kind: "system" }, subject: { table: "companies", id: message.companyId }, data: { kind: "health_paused" } });
  await notifyMembers(ctx, { companyId: message.companyId, event: "email_attention", ref: settings._id, key: `health:${settings.health.windowStart}`, facts: { kind: "paused", reason } });
}

/**
 * A person's email on a managed conversation (a reply in the Inbox, or the Owner's own test). It goes the same way
 * as every business email: the sending policy, billing, the company's identity, the conversation's reply address.
 * One per key, so a double click sends once.
 */
export async function queueThreadEmail(
  ctx: MutationCtx,
  input: { thread: Doc<"emailThreads">; purpose: "conversation_reply" | "email_test"; subject: string; body: string; memberId: Id<"members">; dedupeKey: string; to?: string; /** What the button says, when the words hold a link on a line of its own. */ action?: string },
): Promise<Doc<"messages">> {
  const { thread } = input;
  // One address per email: the conversation's own unless the caller chose another it already checked is known here.
  const to = input.to ?? thread.counterpart;
  const existing = await messageByKey(ctx, thread.companyId, input.dedupeKey);
  if (existing) return existing;
  const provider = emailProvider();
  const now = Date.now();
  const test = input.purpose === "email_test";
  const recipient: Recipient | undefined = thread.applicantId ? { kind: "applicant", id: thread.applicantId } : thread.customerId ? { kind: "customer", id: thread.customerId } : thread.cleanerId ? { kind: "cleaner", id: thread.cleanerId } : undefined;
  const intent: SendIntent = { category: thread.workflow === "hiring" ? "recruiting" : "operational", origin: "manual", ...(recipient ? { recipient } : {}) };
  let problem: string | null = provider ? null : "Email is not connected.";
  let code: PolicyCode | null = null;
  let retryAt: number | undefined;
  if (!problem) {
    const answer = await checkSend(ctx, { companyId: thread.companyId, channel: "email", to, now, ...intent, ...(test ? { requestedCode: true } : {}) });
    if (!answer.ok) {
      problem = answer.words;
      code = answer.code;
      retryAt = answer.retryAt;
    }
  }
  const start = startingState({ problem, code, retryAt, now });
  // A person's reply to an applicant is recruiting work, on every plan that hires.
  const purpose = input.purpose === "conversation_reply" && thread.workflow === "hiring" ? ("applicant_reply" as const) : input.purpose;
  const messageId = await ctx.db.insert("messages", {
    companyId: thread.companyId,
    purpose,
    channel: "email",
    subject: input.subject.slice(0, 200),
    emailThreadId: thread._id,
    ...(thread.applicationId ? { applicationId: thread.applicationId } : {}),
    ...(thread.applicantId ? { applicantId: thread.applicantId } : {}),
    ...(thread.customerId ? { customerId: thread.customerId } : {}),
    ...(thread.cleanerId ? { cleanerId: thread.cleanerId } : {}),
    to: start.status === "not_sent" ? undefined : to,
    body: input.body,
    ...(input.action ? { frame: { action: input.action } } : {}),
    dedupeKey: input.dedupeKey,
    authorId: input.memberId,
    draftedBy: "person",
    status: start.status,
    attempts: 0,
    provider: provider?.name,
    problem: problem ?? undefined,
    ...start.fields,
    queuedAt: now,
  });
  if (start.status !== "not_sent") await ctx.db.insert("sendIntents", { companyId: thread.companyId, messageId, channel: "email", address: to, at: now, ...intent });
  await recordEvent(ctx, { companyId: thread.companyId, type: `message.${start.status}`, actor: { kind: "member", memberId: input.memberId }, subject: { table: "messages", id: messageId }, data: { purpose, channel: "email", ...(code ? { policy: code } : {}) } });
  if (start.status === "queued") await ctx.scheduler.runAfter(0, internal.messaging.deliver, { messageId });
  if (start.status === "held") await ctx.scheduler.runAt(retryAt!, internal.messaging.deliver, { messageId });
  return (await ctx.db.get(messageId))!;
}
