/**
 * Prospector's send path (docs/prospector/02-architecture.md §Outreach; decisions 1, 4 and 7).
 *
 * Every five minutes `tick` finds threads whose next email is due and hands each to `deliver`, holding it for ten
 * minutes so a slow worker isn't doubled. `deliver`:
 *
 *  1. `claim`: in one transaction, finds or writes the email that is due (a follow-up is written only now), runs every
 *     check before sending (lib/prospector/gate.ts), and marks it "sending". A check that fails holds the email
 *     for later, files it for approval, or ends the thread, and says why on the account.
 *  2. Opens the outreach mailbox's authorization. For a follow-up, reads the thread first: anyone else's message
 *     there (a reply, or a bounce notice) stops the thread and nothing is sent.
 *  3. Sends once, from the company's own Gmail, with List-Unsubscribe, in the same thread as the first email.
 *  4. `settle`: records the outcome and schedules the next follow-up in business days, inside sending hours.
 *
 * A thread whose prospect wrote back with interest is "answering" (lib/prospector/inbound.ts): its one queued email
 * is Prospector's answer, sent in the same thread, and no follow-up is ever written. If they don't answer Prospector's
 * questions within `DEFAULTS.answerWaitDays` business days, the thread comes due here once more and goes to Sales
 * with what Prospector has. Every email names the thread's reply address as Reply-To (lib/prospector/replies.ts).
 *
 * Gmail has no idempotency key, so a send whose outcome is unknown (the connection dropped) stays "sending" and the
 * sweep marks it unconfirmed: it is never sent again by itself, and the thread stops. A backend that is not
 * production sends only to its TEST_RECIPIENTS, and the presenter demo sends nothing (lib/recruiter/gmail.ts).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { steadyCtx } from "./agents/runtime/steady";
import { authorityFor } from "./lib/authority";
import { recordEvent } from "./lib/events";
import { blocksExternal, DEMO_NOT_SENT, presenterEnvironment } from "./lib/presenter/identity";
import { workspaceState } from "./lib/prospector/access";
import { checkBeforeSend } from "./lib/prospector/gate";
import { handOffOrAsk } from "./lib/prospector/handoff";
import { outreachMailboxOf } from "./lib/prospector/mailbox";
import { unsubscribeHeaders } from "./lib/prospector/optout";
import { askToSend, prepareFollowUp } from "./lib/prospector/outreach";
import { replyAddressFor } from "./lib/prospector/replies";
import { withStep } from "./lib/prospector/runs";
import { afterBusinessDays, zoneFor } from "./lib/prospector/schedule";
import { DEFAULTS } from "./lib/prospector/spec";
import { settingsOf } from "./lib/prospector/settings";
import { endThread, PROSPECTOR } from "./lib/prospector/threads";
import { accessToken, googleApp, rawMessage, sendFromGmail, threadReplyHeaders, threadSenders } from "./lib/recruiter/gmail";
import { addressOf } from "./lib/recruiter/mail";
import { MailboxAuthError } from "./lib/recruiter/mailbox";
import { unseal } from "./lib/recruiter/secrets";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A thread handed to a worker isn't picked up again for this long. */
const LEASE = 10 * MINUTE;
/** A send still in flight after this is unconfirmed: nobody knows whether it went. */
const UNCONFIRMED_AFTER = 15 * MINUTE;
/** Gmail said "not now" this many times: the email fails rather than retrying forever. */
const MAX_ATTEMPTS = 3;
const BATCH = 50;
const AGENT = PROSPECTOR;

const REFUSED = (address: string) => `${address} no longer lets Selestial send. Emails wait until it's reconnected in Settings › Connected apps.`;

// ── Finding what is due ───────────────────────────────────────────────────────────────────────────────

export const tick = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ handed: number; unconfirmed: number }> => {
    const now = Date.now();
    let handed = 0;
    for (const state of ["scheduled", "active", "answering"] as const) {
      const due = await ctx.db
        .query("prospectorSequences")
        .withIndex("by_state_next", (q) => q.eq("state", state).gt("nextSendAt", 0).lte("nextSendAt", now))
        .take(BATCH);
      for (const sequence of due) {
        await ctx.db.patch(sequence._id, { nextSendAt: now + LEASE });
        await ctx.scheduler.runAfter(0, internal.prospectorSend.deliver, { sequenceId: sequence._id });
        handed += 1;
      }
    }
    const stale = await ctx.db
      .query("prospectorMessages")
      .withIndex("by_state_claimed", (q) => q.eq("state", "sending").lt("claimedAt", now - UNCONFIRMED_AFTER))
      .take(BATCH);
    for (const message of stale) await unconfirmed(ctx, message, now);
    return { handed, unconfirmed: stale.length };
  },
});

// ── Claiming one email ────────────────────────────────────────────────────────────────────────────────

type Claimed = {
  messageId: Id<"prospectorMessages">;
  connectionId: Id<"mailboxConnections">;
  from: string;
  fromName: string;
  to: string;
  subject: string;
  body: string;
  replyKey: string;
  threadId: string | null;
  kind: "first" | "follow_up" | "answer";
};

/** How soon a thread that waits because Prospector isn't available to the company is looked at again. */
const WAIT_UNAVAILABLE = 60 * 60 * 1000;

export const claim = internalMutation({
  args: { sequenceId: v.id("prospectorSequences") },
  handler: async (ctx, args): Promise<Claimed | null> => {
    const now = Date.now();
    const sequence = await ctx.db.get(args.sequenceId);
    if (!sequence || (sequence.state !== "scheduled" && sequence.state !== "active" && sequence.state !== "answering")) return null;
    const [company, settings, org, contact] = await Promise.all([ctx.db.get(sequence.companyId), settingsOf(ctx, sequence.companyId), ctx.db.get(sequence.organizationId), ctx.db.get(sequence.contactId)]);
    if (!company || !settings || !org || !contact) {
      await endThread(ctx, sequence, "superseded", "The account or the person is gone, so nothing more was sent.", now);
      return null;
    }
    const messages = (
      await ctx.db
        .query("prospectorMessages")
        .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
        .take(20)
    ).filter((row) => row.direction === "out");
    // One email in flight per thread.
    if (messages.some((row) => row.state === "sending")) return null;
    let message = messages.find((row) => row.state === "queued") ?? null;
    // Prospector isn't available to this company (not released yet, or not on its plan): the thread waits as it is,
    // saying why, as the send check would. Nothing is written, filed for approval or handed to Sales meanwhile.
    const workspace = workspaceState(company);
    if (!workspace.ok) {
      await ctx.db.patch(sequence._id, { nextSendAt: now + WAIT_UNAVAILABLE, updatedAt: now });
      if (message && message.problem !== workspace.reason) await ctx.db.patch(message._id, { problem: workspace.reason.slice(0, 300) });
      if (org.nextAction !== workspace.reason) await ctx.db.patch(org._id, { nextAction: workspace.reason.slice(0, 200), updatedAt: now });
      return null;
    }

    if (!message && sequence.state === "answering") {
      // They didn't answer Prospector's questions in time: Sales takes the interest with what Prospector has.
      await ctx.db.patch(sequence._id, { nextSendAt: undefined, updatedAt: now });
      await handOffOrAsk(ctx, { sequence: { ...sequence, nextSendAt: undefined }, why: `No answer to Prospector's questions within ${DEFAULTS.answerWaitDays} business days, so Sales takes it with what Prospector has.`, now });
      return null;
    }
    if (!message) {
      if (sequence.state === "scheduled") {
        await endThread(ctx, sequence, "superseded", "The email to send is gone, so nothing was sent.", now);
        return null;
      }
      // The strategy may have been narrowed since the last email went: fewer follow-ups apply at once.
      if (sequence.sent >= 1 + Math.max(0, settings.limits.followUps)) {
        await ctx.db.patch(sequence._id, { state: "completed", nextSendAt: undefined, endedAt: now, updatedAt: now });
        await ctx.db.patch(org._id, { coolDownUntil: now + settings.limits.coolDownDays * DAY, ...(org.activeContactId === sequence.contactId ? { activeContactId: undefined } : {}), nextAction: `No more follow-ups: the strategy now sends fewer. Prospector leaves them alone for ${settings.limits.coolDownDays} days unless they reply.`, updatedAt: now });
        return null;
      }
      // An unanswered thread whose next follow-up is due: written now, so it can't predate a reply.
      const authority = await authorityFor(ctx, company._id, "prospector.send_follow_up", now);
      if (authority.kind === "level" && authority.level === "off") {
        await endThread(ctx, sequence, "owner", "Follow-ups are turned off in Agent Controls, so none was sent.", now);
        return null;
      }
      const level = authority.kind === "level" && authority.level === "propose" ? "propose" : "execute";
      const next = await prepareFollowUp(ctx, { company, settings, sequence, org, contact, level, now });
      if (next.kind === "awaiting_approval") return null;
      if (next.kind === "held") {
        await endThread(ctx, sequence, "not_eligible", next.words, now);
        return null;
      }
      message = next.message;
    }

    const mailbox = await outreachMailboxOf(ctx, company._id);
    const gate = await checkBeforeSend(ctx, { company, settings, sequence, message, org, contact, mailbox, now });
    switch (gate.kind) {
      case "later":
        await ctx.db.patch(sequence._id, { nextSendAt: gate.at, updatedAt: now });
        if (message.problem !== gate.words) await ctx.db.patch(message._id, { problem: gate.words.slice(0, 300) });
        if (org.nextAction !== gate.words) await ctx.db.patch(org._id, { nextAction: gate.words.slice(0, 200), updatedAt: now });
        return null;
      case "approval":
        // Agent Controls now says Ask me first, and nobody approved this email: it waits for a person. Or no first email
        // has been reviewed yet and none is waiting for the Owner: this one becomes the first-email review.
        await ctx.db.patch(message._id, { state: "awaiting_approval", problem: undefined });
        await askToSend(ctx, { companyId: company._id, sequenceId: sequence._id, org, contact, to: message.to!, subject: message.subject, body: message.body, step: message.step, now, answer: message.kind === "answer", firstReview: gate.firstReview === true });
        return null;
      case "stop":
        await endThread(ctx, sequence, gate.reason, gate.words, now);
        return null;
      case "too_many_bounces": {
        // Past the stop rate, new outreach pauses for a week for a person to look; follow-ups and replies continue.
        const until = now + 7 * DAY;
        const reason = `Prospector paused new outreach because too many emails bounced (${gate.words.replace(/\.$/, "")}). Check the addresses it used before resuming.`;
        await ctx.db.patch(settings._id, { outreachPausedUntil: until, outreachPausedBy: undefined, outreachPauseReason: reason, updatedAt: now });
        await ctx.db.patch(sequence._id, { nextSendAt: until, updatedAt: now });
        await recordEvent(ctx, { companyId: company._id, type: "prospector.outreach_paused", actor: AGENT, subject: { table: "prospectorSettings", id: settings._id }, data: { reason: "bounces", until } });
        return null;
      }
      case "send":
        break;
    }

    const from = mailbox!.address;
    // sentAt is set as it's handed over, so a send in flight counts against today's limit: a second claim reading the
    // same range conflicts with this one and runs again after it, seeing it.
    await ctx.db.patch(message._id, { state: "sending", claimedAt: now, sentAt: now, from, idempotencyKey: message._id, problem: undefined });
    await ctx.db.patch(sequence._id, { mailboxConnectionId: mailbox!._id, updatedAt: now });
    return {
      messageId: message._id,
      connectionId: mailbox!._id,
      from,
      fromName: settings.senderName ?? company.name,
      to: message.to!,
      subject: message.subject,
      body: message.body,
      replyKey: sequence.replyKey,
      threadId: sequence.threadId ?? null,
      kind: message.kind === "answer" ? "answer" : message.step > 1 ? "follow_up" : "first",
    };
  },
});

// ── Sending ───────────────────────────────────────────────────────────────────────────────────────────

const outcomeValidator = v.union(
  v.object({ kind: v.literal("sent"), providerMessageId: v.string(), threadId: v.optional(v.string()) }),
  v.object({ kind: v.literal("retry"), problem: v.string() }),
  v.object({ kind: v.literal("failed"), problem: v.string() }),
  v.object({ kind: v.literal("mailbox_refused") }),
  v.object({ kind: v.literal("replied") }),
  v.object({ kind: v.literal("bounced") }),
);
type Outcome = typeof outcomeValidator.type;

export const credential = internalQuery({
  args: { connectionId: v.id("mailboxConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status !== "connected" || !connection.canSend || connection.provider !== "gmail") return null;
    const row = await ctx.db
      .query("mailboxCredentials")
      .withIndex("by_connection", (q) => q.eq("connectionId", connection._id))
      .first();
    return row ? { sealedRefreshToken: row.sealedRefreshToken } : null;
  },
});

/** Whose messages a thread holds besides the mailbox's own: a reply, or a mail server's bounce notice. */
export function othersIn(senders: readonly string[], own: string): "bounced" | "replied" | null {
  const others = senders.map((raw) => addressOf(raw) ?? raw.toLowerCase()).filter((address) => address && address !== own.toLowerCase());
  if (!others.length) return null;
  return others.some((address) => /^(mailer-daemon|postmaster)@/.test(address)) ? "bounced" : "replied";
}

export const deliver = internalAction({
  args: { sequenceId: v.id("prospectorSequences") },
  handler: async (given, args): Promise<null> => {
    // What became of an email that left is written down even when the database turns the first try away.
    const ctx = steadyCtx(given);
    const claimed: Claimed | null = await ctx.runMutation(internal.prospectorSend.claim, { sequenceId: args.sequenceId });
    if (!claimed) return null;
    const settle = async (outcome: Outcome): Promise<null> => {
      await ctx.runMutation(internal.prospectorSend.settle, { messageId: claimed.messageId, outcome });
      return null;
    };
    // The presenter demo calls nothing outside, not even Google's token endpoint. There the email is recorded in the demo
    // outbox exactly as it would have gone, and settles as sent (never delivered), like every other demo message. An
    // unsafe demo or sandbox sends nothing at all.
    if (presenterEnvironment().state === "demo") {
      await ctx.runMutation(internal.prospectorSend.simulateSend, { messageId: claimed.messageId, to: claimed.to, subject: claimed.subject, body: claimed.body });
      return settle({ kind: "sent", providerMessageId: `presenter-demo-${claimed.messageId}`, threadId: claimed.threadId ?? `presenter-demo-${claimed.replyKey}` });
    }
    if (blocksExternal()) return settle({ kind: "failed", problem: DEMO_NOT_SENT });

    const app = googleApp();
    const stored: { sealedRefreshToken: string } | null = await ctx.runQuery(internal.prospectorSend.credential, { connectionId: claimed.connectionId });
    const refreshToken = stored ? await unseal(stored.sealedRefreshToken, claimed.connectionId) : null;
    if (!app || !refreshToken) return settle({ kind: "mailbox_refused" });
    let token: string;
    try {
      token = await accessToken(app, refreshToken);
    } catch (error) {
      if (error instanceof MailboxAuthError) {
        await ctx.runMutation(internal.recruiterMailbox.sendRefused, { connectionId: claimed.connectionId });
        return settle({ kind: "mailbox_refused" });
      }
      return settle({ kind: "retry", problem: "Google did not answer." });
    }

    let reply: Awaited<ReturnType<typeof threadReplyHeaders>> = null;
    if (claimed.kind !== "first" && claimed.threadId) {
      try {
        // Anyone else in the thread since the last email means a follow-up must not go. An answer goes to someone who wrote.
        if (claimed.kind === "follow_up") {
          const senders = await threadSenders({ token, threadId: claimed.threadId });
          const seen = senders ? othersIn(senders, claimed.from) : null;
          if (seen) return settle({ kind: seen });
        }
        reply = await threadReplyHeaders({ token, threadId: claimed.threadId });
      } catch {
        await ctx.runMutation(internal.recruiterMailbox.sendRefused, { connectionId: claimed.connectionId });
        return settle({ kind: "mailbox_refused" });
      }
    }

    // Replies come back to the thread's own address when the deployment has one (decision 1).
    const replyTo = replyAddressFor(claimed.replyKey);
    const raw = rawMessage({
      from: claimed.from,
      fromName: claimed.fromName,
      to: claimed.to,
      ...(replyTo ? { replyTo } : {}),
      subject: claimed.subject,
      text: claimed.body,
      messageId: claimed.messageId,
      idDomain: "selestial.prospector",
      inReplyTo: reply?.inReplyTo,
      references: reply?.references,
      headers: unsubscribeHeaders(claimed.replyKey, claimed.from),
    });
    // If this throws, the outcome is unknown: the message stays "sending" and the sweep marks it unconfirmed.
    const result = await sendFromGmail({ token, raw, ...(reply && claimed.threadId ? { threadId: claimed.threadId } : {}) });
    if (result.ok) return settle({ kind: "sent", providerMessageId: result.providerMessageId, ...(result.threadId ? { threadId: result.threadId } : {}) });
    if (result.problem.startsWith("The company's mailbox no longer")) {
      await ctx.runMutation(internal.recruiterMailbox.sendRefused, { connectionId: claimed.connectionId });
      return settle({ kind: "mailbox_refused" });
    }
    return settle(result.retryable ? { kind: "retry", problem: result.problem } : { kind: "failed", problem: result.problem });
  },
});

/** The presenter demo's stand-in for Gmail: the email, recorded in the demo outbox. Refused anywhere but the demo. */
export const simulateSend = internalMutation({
  args: { messageId: v.id("prospectorMessages"), to: v.string(), subject: v.string(), body: v.string() },
  handler: async (ctx, args): Promise<null> => {
    if (presenterEnvironment().state !== "demo") throw new Error(DEMO_NOT_SENT);
    const message = await ctx.db.get(args.messageId);
    if (!message) return null;
    await ctx.db.insert("presenterOutbox", { companyId: message.companyId, direction: "outbound", channel: "email", address: args.to, subject: args.subject, body: args.body, purpose: "prospector_outreach", at: Date.now() });
    return null;
  },
});

// ── Recording what happened ───────────────────────────────────────────────────────────────────────────

export const settle = internalMutation({
  args: { messageId: v.id("prospectorMessages"), outcome: outcomeValidator },
  handler: async (ctx, args): Promise<null> => {
    const message = await ctx.db.get(args.messageId);
    // Only a send in flight can be settled, so a late or repeated answer changes nothing.
    if (!message || message.state !== "sending") return null;
    const sequence = await ctx.db.get(message.sequenceId);
    if (!sequence) return null;
    const now = Date.now();
    const outcome = args.outcome;
    switch (outcome.kind) {
      case "sent":
        await sent(ctx, message, sequence, outcome, now);
        return null;
      case "retry": {
        const attempts = (message.attempts ?? 0) + 1;
        if (attempts >= MAX_ATTEMPTS) {
          await ctx.db.patch(message._id, { state: "failed", attempts, sentAt: undefined, problem: `Not sent after ${attempts} tries: ${outcome.problem}`.slice(0, 300) });
          await recordEvent(ctx, { companyId: message.companyId, type: "prospector.email_failed", actor: AGENT, subject: { table: "prospectorMessages", id: message._id }, data: { step: message.step, attempts } });
          if (message.kind === "answer") return answerFailed(ctx, sequence, now);
          await endThread(ctx, sequence, "failed", "The mailbox kept refusing for now, so this email wasn't sent. Prospector won't try this thread again by itself.", now);
          return null;
        }
        await ctx.db.patch(message._id, { state: "queued", attempts, claimedAt: undefined, sentAt: undefined, problem: outcome.problem.slice(0, 300) });
        await ctx.db.patch(sequence._id, { nextSendAt: now + 15 * MINUTE * attempts, updatedAt: now });
        return null;
      }
      case "failed":
        await ctx.db.patch(message._id, { state: "failed", sentAt: undefined, problem: outcome.problem.slice(0, 300) });
        await recordEvent(ctx, { companyId: message.companyId, type: "prospector.email_failed", actor: AGENT, subject: { table: "prospectorMessages", id: message._id }, data: { step: message.step } });
        if (message.kind === "answer") return answerFailed(ctx, sequence, now);
        await endThread(ctx, sequence, "failed", `Not sent: ${outcome.problem}`, now);
        return null;
      case "mailbox_refused": {
        // The email waits, unchanged, until the mailbox is reconnected; the gate holds it meanwhile.
        const words = REFUSED(message.from ?? "Your outreach mailbox");
        await ctx.db.patch(message._id, { state: "queued", claimedAt: undefined, sentAt: undefined, problem: words });
        await ctx.db.patch(sequence._id, { nextSendAt: now + 60 * MINUTE, updatedAt: now });
        const org = await ctx.db.get(sequence.organizationId);
        if (org) await ctx.db.patch(org._id, { nextAction: words, updatedAt: now });
        return null;
      }
      case "replied":
      case "bounced": {
        const words = outcome.kind === "replied" ? "They wrote back in your mailbox, so the follow-ups stopped. The reply is in the thread." : "An earlier email to this address bounced, so the follow-ups stopped.";
        await ctx.db.patch(message._id, { state: "cancelled", claimedAt: undefined, sentAt: undefined, problem: words });
        await endThread(ctx, sequence, outcome.kind, words, now);
        const contact = await ctx.db.get(sequence.contactId);
        if (contact) await ctx.db.patch(contact._id, { state: outcome.kind, updatedAt: now });
        const org = await ctx.db.get(sequence.organizationId);
        if (org && outcome.kind === "replied" && org.stage !== "handed_off") await ctx.db.patch(org._id, { stage: "replied", updatedAt: now });
        await recordEvent(ctx, { companyId: message.companyId, type: outcome.kind === "replied" ? "prospector.reply_seen" : "prospector.email_bounced", actor: AGENT, subject: { table: "prospectorSequences", id: sequence._id } });
        return null;
      }
    }
  },
});

async function sent(ctx: MutationCtx, message: Doc<"prospectorMessages">, sequence: Doc<"prospectorSequences">, outcome: { providerMessageId: string; threadId?: string }, now: number) {
  await ctx.db.patch(message._id, { state: "sent", sentAt: now, providerMessageId: outcome.providerMessageId, problem: undefined });
  const [company, settings, org, contact] = await Promise.all([ctx.db.get(sequence.companyId), settingsOf(ctx, sequence.companyId), ctx.db.get(sequence.organizationId), ctx.db.get(sequence.contactId)]);
  const count = sequence.sent + 1;
  const limits = settings?.limits ?? DEFAULTS;
  if (message.kind === "answer") {
    // No follow-up after an answer: if they don't write back, the thread comes due once more and goes to Sales.
    const zone = zoneFor(org?.address?.state, company?.timezone ?? "America/New_York");
    const wait = afterBusinessDays(now, DEFAULTS.answerWaitDays, zone, limits.sendStartHour, limits.sendEndHour);
    await ctx.db.patch(sequence._id, { sent: count, state: "answering", nextSendAt: wait, threadId: sequence.threadId ?? outcome.threadId, updatedAt: now });
    if (org) await ctx.db.patch(org._id, { lastContactedAt: now, nextAction: `Answered and asked what Sales needs. If they don't reply by ${new Date(wait).toUTCString().slice(0, 11)}, it goes to Sales with what Prospector has.`, updatedAt: now });
    await recordEvent(ctx, { companyId: sequence.companyId, type: "prospector.answer_sent", actor: AGENT, subject: { table: "prospectorMessages", id: message._id }, data: { step: message.step } });
    return;
  }
  const total = 1 + Math.max(0, limits.followUps);
  const zone = zoneFor(org?.address?.state, company?.timezone ?? "America/New_York");
  const days = limits.followUpDays[count - 1] ?? limits.followUpDays[limits.followUpDays.length - 1] ?? 3;
  const more = count < total;
  const nextSendAt = more ? afterBusinessDays(now, days, zone, limits.sendStartHour, limits.sendEndHour) : undefined;
  await ctx.db.patch(sequence._id, {
    sent: count,
    state: more ? "active" : "completed",
    nextSendAt,
    threadId: sequence.threadId ?? outcome.threadId,
    ...(more ? {} : { endedAt: now }),
    updatedAt: now,
  });
  if (contact && contact.state === "candidate") await ctx.db.patch(contact._id, { state: "active", updatedAt: now });
  if (org) {
    const which = message.step === 1 ? "First email" : `Follow-up ${message.step - 1}`;
    const nextAction = more
      ? `${which} sent. Follow-up ${count} goes ${new Date(nextSendAt!).toUTCString().slice(0, 11)} if nobody replies.`
      : `${which} sent, the last one. Prospector leaves them alone for ${limits.coolDownDays} days unless they reply.`;
    await ctx.db.patch(org._id, {
      stage: org.stage === "ready" || org.stage === "researched" || org.stage === "suitable" ? "contacted" : org.stage,
      lastContactedAt: now,
      ...(more ? {} : { coolDownUntil: now + limits.coolDownDays * DAY, activeContactId: undefined }),
      nextAction,
      updatedAt: now,
    });
    if (message.step === 1 && org.runId) await mirrorRun(ctx, org.runId);
  }
  await recordEvent(ctx, { companyId: sequence.companyId, type: "prospector.email_sent", actor: AGENT, subject: { table: "prospectorMessages", id: message._id }, data: { step: message.step } });
}

/** The batch's last two steps follow its emails as they go (convex/prospectorWork.ts sendStep). */
async function mirrorRun(ctx: MutationCtx, runId: Id<"prospectorRuns">) {
  const run = await ctx.db.get(runId);
  if (!run) return;
  const sent = run.counts.sent + 1;
  const emails = `${sent} first email${sent === 1 ? "" : "s"}`;
  let steps = withStep(run.steps, "send", "running", `${emails} sent from your mailbox`);
  steps = withStep(steps, "watch", "running", `Watching for replies to ${emails}`);
  await ctx.db.patch(run._id, { counts: { ...run.counts, sent }, steps });
}

/** Prospector's answer couldn't go: the interest isn't dropped, Sales takes it with what Prospector has. */
async function answerFailed(ctx: MutationCtx, sequence: Doc<"prospectorSequences">, now: number): Promise<null> {
  const fresh = await ctx.db.get(sequence._id);
  if (fresh) await handOffOrAsk(ctx, { sequence: fresh, why: "Prospector's answer couldn't be sent from your mailbox, so Sales takes it from here.", now });
  return null;
}

/** A send nobody can confirm: never sent again by itself, and the thread stops so no follow-up assumes either way. */
async function unconfirmed(ctx: MutationCtx, message: Doc<"prospectorMessages">, now: number) {
  await ctx.db.patch(message._id, { state: "unconfirmed", problem: "The mailbox didn't confirm whether this email went. Check the Sent folder; it won't be sent again by itself." });
  const sequence = await ctx.db.get(message.sequenceId);
  if (!sequence) return;
  if (message.kind === "answer") {
    // It may have gone; either way the interest is Sales' now, with a note to check the Sent folder.
    await handOffOrAsk(ctx, { sequence, why: "Prospector's answer may or may not have gone (check the outreach mailbox's Sent folder), so Sales takes it from here.", now });
    await recordEvent(ctx, { companyId: message.companyId, type: "prospector.email_unconfirmed", actor: AGENT, subject: { table: "prospectorMessages", id: message._id }, data: { step: message.step } });
    return;
  }
  // It may have gone, so it counts as contact: the business cools down like any other.
  await ctx.db.patch(sequence._id, { sent: Math.max(sequence.sent, message.step) });
  await endThread(ctx, { ...sequence, sent: Math.max(sequence.sent, message.step) }, "unconfirmed", `Couldn't confirm whether the email to ${message.to ?? "them"} went. Check your outreach mailbox's Sent folder; Prospector won't write to them again by itself.`, now);
  await recordEvent(ctx, { companyId: message.companyId, type: "prospector.email_unconfirmed", actor: AGENT, subject: { table: "prospectorMessages", id: message._id }, data: { step: message.step } });
}
