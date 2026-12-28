/**
 * Email that arrives for Help & Support (docs/support/00-architecture.md §Email). The email service's notice
 * is verified and fetched in convex/http.ts and convex/salesInbound.ts; this decides what a message is.
 *
 *  - s-<key>@domain is a reply to one request. The address names the request; it does not say who wrote. The
 *    sender must be an active member of that company who may see the request, and the mail must not have failed
 *    authentication. Then it is the customer's message, and nothing more: email never approves, changes or
 *    unlocks anything. Anyone else's mail goes to staff (supportInbox), and the sender is told nothing.
 *  - help@domain is the address for people who can't use the app. It goes to staff only. The sender gets one
 *    generic answer a day at most (only when support email is on), which shows no request or history.
 *  - An address Selestial only sends from (hello@mail.selestial.io) still gets replies. When nothing else claims one, it
 *    goes to staff the same way. No automatic answer: the person may be a company's customer who has never heard of us.
 *  - Automatic mail (out-of-office, bounces, mailing lists) is dropped: it is never filed and never answered,
 *    so two auto-responders can't talk to each other through Selestial.
 *  - The same email twice is one message (its provider id).
 *
 * The subject line is never used to find a request.
 *
 * With the email support agent on (lib/support/emailPolicy.ts agentMode), a new email to help@ from a proven Owner or
 * Manager becomes a request instead, and a proven reply on it is worked on. Everything above still holds for all other mail.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { internal } from "../../_generated/api";
import { ownAddresses } from "../email/senders";
import { allow } from "../rateLimit";
import { bareAddress, replyText } from "../sales/replyAddress";
import { roleOf } from "../roles";
import { LIMITS, canSee } from "./requestCatalog";
import { customerSpoke, openFromEmail } from "./emailCase";
import { provenSender, type Authentication } from "./emailPolicy";
import { audit, canReopen, changeState, queueAlert, supportDomain, supportEmailsOn } from "./requests";

export type Inbound = { providerId: string; from: string; recipients: string[]; subject: string; text: string; automatic: boolean; failedAuthentication: boolean; receivedAt: number; /** What the receiving provider found, when it said: the only proof the email agent accepts. */ authentication?: Authentication; /** The email's own Message-ID, so an answer joins its thread. */ messageId?: string };

const REPLY_LOCAL = /^s-([0-9a-f]{32})$/;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** Which support address a message was sent to, if any. One naming two different requests names neither. */
export function supportRecipient(recipients: string[]): { kind: "reply"; key: string } | { kind: "help" } | { kind: "unclear" } | null {
  const domain = supportDomain();
  if (!domain) return null;
  const keys = new Set<string>();
  let help = false;
  for (const raw of recipients.slice(0, 20)) {
    const address = bareAddress(raw);
    if (!address || !address.endsWith(`@${domain}`)) continue;
    const local = address.slice(0, address.lastIndexOf("@"));
    const match = REPLY_LOCAL.exec(local);
    if (match) keys.add(match[1]);
    if (local === "help") help = true;
  }
  if (keys.size > 1) return { kind: "unclear" };
  if (keys.size === 1) return { kind: "reply", key: [...keys][0] };
  return help ? { kind: "help" } : null;
}

/** Files a support email. Returns null when the mail is not for support, so the Sales path takes it. */
export async function receiveSupportEmail(ctx: MutationCtx, args: Inbound): Promise<{ taken: boolean; why: string } | null> {
  const target = supportRecipient(args.recipients);
  if (!target) return null;
  if (args.automatic) return { taken: false, why: "automatic" };
  const sender = bareAddress(args.from);
  if (!sender) return { taken: false, why: "no_sender" };
  const seen = await ctx.db
    .query("supportMessages")
    .withIndex("by_provider", (q) => q.eq("providerId", args.providerId))
    .first();
  const kept = await ctx.db
    .query("supportInbox")
    .withIndex("by_provider", (q) => q.eq("providerId", args.providerId))
    .first();
  if (seen || kept) return { taken: true, why: "duplicate" };
  const body = replyText(args.text).slice(0, LIMITS.message);
  const at = Math.min(args.receivedAt, Date.now());

  if (target.kind === "help") {
    // Each sender is limited first, so one address can't use up help@ for everyone else.
    if (!(await allow(ctx, `support-help-inbox:${sender}`, 20, DAY)) || !(await allow(ctx, "support-help-inbox", 500, DAY))) return { taken: false, why: "limited" };
    // The email agent's, when it can be sure who wrote and what they may see. Otherwise it is kept for staff, as before,
    // and nothing says why: an answer that differs would tell a stranger whether an address has an account.
    const opened = await openFromEmail(ctx, { providerId: args.providerId, subject: args.subject.slice(0, 200), body, at, messageId: args.messageId, authentication: args.authentication }, sender);
    if (opened) return { taken: true, why: "email_request" };
    const answer = supportEmailsOn() && (await allow(ctx, `support-help-answer:${sender}`, 1, DAY));
    const inboxId = await ctx.db.insert("supportInbox", { kind: "help_address", from: sender, subject: args.subject.slice(0, 200), body: (body || args.text).slice(0, 8000), automatic: false, failedAuthentication: args.failedAuthentication, providerId: args.providerId, receivedAt: at, autoReplied: answer });
    await queueAlert(ctx, { inboxId, reason: "email_inbox", urgent: false });
    if (answer) await ctx.scheduler.runAfter(0, internal.supportMail.helpAnswer, { inboxId });
    return { taken: true, why: "help_inbox" };
  }

  const request =
    target.kind === "reply"
      ? await ctx.db
          .query("supportRequests")
          .withIndex("by_replyKey", (q) => q.eq("replyKey", target.key))
          .unique()
      : null;
  if (!request || request.stage !== "team") {
    // A made-up or stale address names nothing. Kept for staff, never answered.
    if (!(await allow(ctx, "support-unknown-reply", 200, DAY))) return { taken: false, why: "limited" };
    const inboxId = await ctx.db.insert("supportInbox", { kind: "unverified_reply", from: sender, subject: args.subject.slice(0, 200), body: (body || args.text).slice(0, 8000), automatic: false, failedAuthentication: args.failedAuthentication, providerId: args.providerId, receivedAt: at, autoReplied: false });
    await queueAlert(ctx, { inboxId, reason: "email_inbox", urgent: false });
    return { taken: true, why: "unknown_request" };
  }
  const member = await memberFor(ctx, request, sender);
  // The member's own mail is counted apart from everyone else's (a colleague on copy, a forwarding rule, a stranger
  // who has the address), so other mail can't use up the limit for the customer's reply.
  const verified = member !== null && !args.failedAuthentication;
  if (!(await allow(ctx, `support-reply-email:${request._id}${verified ? "" : ":other"}`, 30, HOUR))) return { taken: false, why: "limited" };
  const company = await ctx.db.get(request.companyId);
  const beyondWindow = request.state === "resolved" && !canReopen(request, Date.now());
  if (!member || args.failedAuthentication || !body || !company || company.closingAt !== undefined || company.deletedAt !== undefined || beyondWindow) {
    const inboxId = await ctx.db.insert("supportInbox", { kind: "unverified_reply", requestId: request._id, from: sender, subject: args.subject.slice(0, 200), body: (body || args.text).slice(0, 8000), automatic: false, failedAuthentication: args.failedAuthentication, providerId: args.providerId, receivedAt: at, autoReplied: false });
    await audit(ctx, request, { kind: "system" }, "email_held");
    await queueAlert(ctx, { inboxId, requestId: request._id, reason: "email_inbox", urgent: false });
    return { taken: true, why: beyondWindow ? "closed" : "unverified_sender" };
  }

  const now = Date.now();
  let reason: "customer_replied" | "reopened" = "customer_replied";
  // Written before something they have said since, and only now arriving. A reply that merely crossed with one of ours isn't.
  const late = at < (request.lastCustomerAt ?? 0);
  if (request.state === "resolved" && request.resolvedAt !== undefined && at <= request.resolvedAt) {
    // Not news since the fix, so it doesn't reopen it. It is kept in its place, and staff are told to look.
    await audit(ctx, request, { kind: "system" }, "email_late");
  } else if (request.state === "resolved") {
    await changeState(ctx, request, "investigating", { kind: "system" }, now, { silent: true });
    await ctx.db.patch(request._id, { reopenedCount: request.reopenedCount + 1 });
    await audit(ctx, request, { kind: "member", memberId: member._id }, "reopened");
    reason = "reopened";
  } else if (request.state === "waiting_customer") {
    await changeState(ctx, request, "investigating", { kind: "system" }, now, { silent: true });
  }
  const messageId = await ctx.db.insert("supportMessages", { requestId: request._id, companyId: request.companyId, author: "customer", memberId: member._id, body, via: "email", attachmentIds: [], providerId: args.providerId, at });
  // An email can arrive late: it takes its place in the conversation by when it was received, and never moves
  // "last heard from the customer" back in time.
  await ctx.db.patch(request._id, { lastCustomerAt: Math.max(request.lastCustomerAt ?? 0, at), updatedAt: now, awaitingStaff: true });
  await audit(ctx, request, { kind: "member", memberId: member._id }, "email_in");
  // The email agent carries on with a request it is answering, only for a sender the provider vouched for. Staff are told
  // of everything else, exactly as before.
  const carriedOn = await customerSpoke(ctx, { request: (await ctx.db.get(request._id))!, messageId, member, body, proven: provenSender(args.authentication), late, emailId: args.messageId, via: "email" });
  if (carriedOn) await ctx.db.patch(request._id, { awaitingStaff: false });
  else await queueAlert(ctx, { requestId: request._id, reason, urgent: request.priority === "urgent" });
  return { taken: true, why: reason === "reopened" ? "reopened" : "reply" };
}

/** The active member whose own address this is and who may see the request, or null. */
async function memberFor(ctx: MutationCtx, request: Doc<"supportRequests">, sender: string): Promise<Doc<"members"> | null> {
  const members = await ctx.db
    .query("members")
    .withIndex("by_company", (q) => q.eq("companyId", request.companyId))
    .take(500);
  const match = members.find((row) => row.status === "active" && row.email.trim().toLowerCase() === sender);
  if (!match) return null;
  return canSee({ memberId: match._id, role: roleOf(match.role) }, { requesterId: request.requesterId, category: request.category }) ? match : null;
}

/**
 * Mail to an address Selestial itself sends from, once no request, conversation or company claimed it. Kept for staff, who
 * are alerted. Null when it was sent somewhere else.
 */
export async function receiveAtOwnAddress(ctx: MutationCtx, args: Inbound): Promise<{ taken: boolean; why: string } | null> {
  const own = ownAddresses();
  const to = args.recipients.slice(0, 20).map(bareAddress).find((address) => address !== null && own.includes(address));
  if (!to) return null;
  if (args.automatic) return { taken: false, why: "automatic" };
  const sender = bareAddress(args.from);
  if (!sender) return { taken: false, why: "no_sender" };
  // Selestial's own mail to itself (a check, a copy) is nobody writing in.
  if (own.includes(sender)) return { taken: false, why: "own_mail" };
  const kept = await ctx.db
    .query("supportInbox")
    .withIndex("by_provider", (q) => q.eq("providerId", args.providerId))
    .first();
  if (kept) return { taken: true, why: "duplicate" };
  if (!(await allow(ctx, `support-own-inbox:${sender}`, 20, DAY)) || !(await allow(ctx, "support-own-inbox", 500, DAY))) return { taken: false, why: "limited" };
  const body = replyText(args.text) || args.text;
  const inboxId = await ctx.db.insert("supportInbox", { kind: "own_address", to, from: sender, subject: args.subject.slice(0, 200), body: body.slice(0, 8000), automatic: false, failedAuthentication: args.failedAuthentication, providerId: args.providerId, receivedAt: Math.min(args.receivedAt, Date.now()), autoReplied: false });
  await queueAlert(ctx, { inboxId, reason: "email_inbox", urgent: false });
  return { taken: true, why: "own_address" };
}
