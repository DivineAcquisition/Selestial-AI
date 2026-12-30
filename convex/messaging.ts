/**
 * Sending a planned message, in three separate steps so a crash between any two is recoverable and
 * nothing is sent twice. claim: queued becomes sending, in one transaction, so two workers cannot both
 * take it. send: the provider is called once, with the message's id as its idempotency key. settle: the
 * outcome is written. A send that never settles is found later and marked unconfirmed. It is not sent
 * again by itself, because nobody knows whether the first one went.
 */
import { mediaUrlsFor } from "./lib/inbox/media";
import { v, type Infer } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { marketingControls } from "./lib/booking/unsubscribe";
import { internalAction, internalMutation, type ActionCtx, type MutationCtx } from "./_generated/server";
import { conversationAt, ensureConversation, highlevelEmailRoute, smsRouteFor } from "./lib/quo/route";
import { sendThroughHighLevel } from "./lib/highlevel/send";
import { sendThroughQuo } from "./lib/quo/send";
import { readProfile } from "./lib/compliance/profile";
import { overtaken } from "./lib/dispatch/atSend";
import { afterMessageFailed } from "./lib/dispatch/delivery";
import { afterPromptSent } from "./lib/dispatch/prompts";
import { afterSalesMessage, salesClaim, salesMessageConfirmed } from "./lib/sales/outbox";
import { jobberClaim } from "./jobberActions";
import { customerClaim } from "./lib/finance/outbox";
import { afterCareMessage } from "./lib/retention/actions";
import { careClaim } from "./lib/retention/outbox";
import { afterQualityMessage, qualityClaim } from "./lib/quality/outbox";
import { careReplyClaim, lastClientMessageAt } from "./lib/clientCare/outbox";
import { betweenTexts, splitReply } from "./lib/messaging/splitReply";
import { afterCareReply } from "./lib/clientCare/steps";
import { bookingClaim } from "./lib/booking/messages";
import { statementClaim } from "./lib/finance/cleanerOutbox";
import { linkOrigin, linkPath, linkState, NO_LINK_ADDRESS, tokenFor } from "./lib/dispatch/links";
import { recordEvent } from "./lib/events";
import { afterSigningEmail } from "./lib/agreements/signingStore";
import { sayHowToStop, type SendIntent } from "./lib/messaging/outbox";
import { checkSend } from "./lib/messaging/policy";
import { emailProvider, noticeEmailProvider } from "./lib/messaging/email";
import { continuesManaged, countSend, resolveManagedFrom, type ManagedFrom } from "./lib/email/managed";
import { MANAGED_TAKEN_OVER, MANAGED_WAITING, recordManagedOutcome, threadHeaders } from "./lib/email/managedSend";
import { companyEmail, withAttribution, withMarketingFooter } from "./lib/messaging/companyMail";
import { audienceOf, isCustomerNotification, publicName } from "./lib/messaging/identity";
import { careAnswered, noticeClaim, noticeMoved, NOTICES_PAUSED } from "./lib/notices/engine";
import { composeNotice } from "./lib/notify/compose";
import { onNotice, publishTurn } from "./lib/support/emailCase";
import { suppressAfterProblem } from "./lib/notify/delivery";
import { accessToken, googleApp, rawMessage, replySubject, sendFromGmail, threadReplyHeaders } from "./lib/recruiter/gmail";
import { inboxPurposeOf, routeFor, threadFor, WAITING_FOR_INBOX } from "./lib/inbox/mailboxes";
import { MailboxAuthError } from "./lib/recruiter/mailbox";
import { unseal } from "./lib/recruiter/secrets";
import { messagingProvider } from "./lib/messaging/provider";
import { reconcileStop } from "./lib/operations/reconcile";
import { restoredAt } from "./lib/operations/restored";
import { afterApplicantMessage } from "./lib/recruiter/delivery";
import { applicantLinkPath, applicantLinkState } from "./lib/recruiter/links";
import { cleanerMessageAtSend } from "./lib/cleaners/outbox";
import { portalUrl } from "./lib/cleaners/portal";
import { ASKED_BY_APPLICANT, nextSendTime, sendProblem, type ApplicantPurpose } from "./lib/recruiter/outbox";

/** Applicant messages that wait for Recruiter's sending days and hours. Answers and interview notices go when due. */
const WINDOWED_APPLICANT_PURPOSES: ReadonlySet<string> = new Set(["application_invitation", "application_follow_up", "information_request", "hiring_offer", "application_decline"]);
import { recruiterSettings } from "./lib/recruiter/settings";
import { lookAgain } from "./lib/recruiter/match/route";
import { captureCharge, heldNotice, markPending, planOutbound, refundCharge, releaseCharge } from "./lib/messagingBilling/ledger";
import { addSuppression } from "./lib/compliance/permissions";
import { normalAddress } from "./lib/compliance/recipients";
import { fingerprint } from "./lib/messaging/fingerprint";
import { applyPlatformReceipt } from "./platformSms";
import { applyDemoReceipt } from "./lib/demo/sequence/inbound";
import { applyGrowthReceipt } from "./lib/growth/inbound";
import { applyReleaseReceipt } from "./lib/releases/receipts";
import { laneOf, throughputWait } from "./lib/messaging/throughput";
import { reserveCharge } from "./messagingBilling";
import { admit as admitToProvider, MAX_HOLD_MS, noteOutcome } from "./lib/providerBreaker";
import { momentary, steady } from "./agents/runtime/steady";
import { blocksExternal, DEMO_UNSAFE, isPresenterDemo } from "./lib/presenter/identity";
import { applyGrantReceipt } from "./lib/foundingPartners/grants";
import { atSend } from "./lib/workflows/custom/runner";
import { heldTooLong, TOO_LATE_WORDS } from "./lib/messaging/heldAge";
import { heldUntil } from "./lib/messaging/planning";
import { isCode } from "./lib/messaging/codes";
import { heldFor, ON_HOLD } from "./lib/workflows/held";

const MAX_ATTEMPTS = 3;
const SPREAD_MS = 30_000;

/**
 * Holds a send while its provider is paused for everyone (lib/providerBreaker.ts): content kept, the attempt not
 * counted, back by itself at `until`, spread over half a minute so held sends don't all arrive at once.
 */
async function holdForOutage(ctx: MutationCtx, message: Doc<"messages">, until: number) {
  const spread = [...message._id].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % SPREAD_MS, 0);
  const retryAt = until + spread;
  await ctx.db.patch(message._id, {
    ...heldUntil(retryAt),
    holdReason: "provider_paused",
    heldAt: message.heldAt ?? Date.now(),
    problem: "The sending service isn't answering right now. This waits with its words kept and goes once it answers again.",
    attempts: Math.max(0, message.attempts - (message.status === "sending" ? 1 : 0)),
  });
  await ctx.scheduler.runAt(retryAt, internal.messaging.deliver, { messageId: message._id });
  await logStep(ctx, message, { type: "message.held", data: { purpose: message.purpose, policy: "provider_paused", retryAt } });
}

/** How long a send has been trying, for the outage hold's limit. */
const tryingFor = (message: Doc<"messages">, now: number) => now - (message.firstAttemptedAt ?? message.attemptedAt ?? message.queuedAt ?? now);

/**
 * Before a send to one of Selestial's own providers: may it go now? While the provider is paused for everyone it
 * waits instead (holdForOutage). A sign-in code is never held: a late code is no use, so it goes or fails now.
 */
export const admitSend = internalMutation({
  args: { messageId: v.id("messages"), provider: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    const message = await ctx.db.get(args.messageId);
    if (!message || message.status !== "sending") return false;
    if (isCode(message) || message.reconcile) return true;
    const now = Date.now();
    if (tryingFor(message, now) > MAX_HOLD_MS) return true;
    const admission = await admitToProvider(ctx, args.provider, now);
    if (admission.admit) return true;
    await holdForOutage(ctx, message, admission.until);
    return false;
  },
});

/**
 * The event for a message's step, except for Selestial's own notices to members, which stay out of the
 * company's activity log (their row and the person's Recent notices record them).
 */
async function logStep(ctx: MutationCtx, message: Doc<"messages">, event: Omit<Parameters<typeof recordEvent>[1], "companyId" | "subject" | "actor"> & { actor?: Parameters<typeof recordEvent>[1]["actor"] }) {
  if (message.purpose === "member_notice") return;
  await recordEvent(ctx, { companyId: message.companyId, actor: event.actor ?? { kind: "system" }, subject: { table: "messages", id: message._id }, type: event.type, data: event.data });
  // What this message was owed for hears every change here, so none is missed (lib/notices/engine.ts).
  if (message.obligationId) await noticeMoved(ctx, message._id);
  // Care's answer about a change it made is that client's notice of it: if the answer doesn't go, the notice is still owed.
  else if (message.careRequestId && message.jobId) await careAnswered(ctx, message._id);
}
const ROUTINE_CLEANER: readonly Doc<"messages">["purpose"][] = ["portal_invitation", "onboarding_reminder", "availability_check", "idle_check_in", "verification_code"];
const STUCK_AFTER = 5 * 60 * 1000;

/**
 * What a message was planned for. A message planned before the sending policy existed has no row, and
 * is read as what every such message was: a Dispatch text about work, to its cleaner.
 */
async function intentOf(ctx: MutationCtx, message: Doc<"messages">): Promise<SendIntent> {
  const row = await ctx.db
    .query("sendIntents")
    .withIndex("by_message", (q) => q.eq("messageId", message._id))
    .first();
  if (row) return { category: row.category, origin: row.origin, agent: row.agent, recipient: row.recipient, reply: row.reply, conversation: row.conversation };
  return { category: "operational", origin: "dispatch", ...(message.cleanerId ? { recipient: { kind: "cleaner" as const, id: message.cleanerId } } : {}) };
}

/**
 * Takes a queued or held message for sending. Null means there is nothing to send: someone else has it,
 * it was withdrawn, or the sending policy refused it or held it again.
 */
export const claim = internalMutation({
  args: { messageId: v.id("messages"), code: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message || (message.status !== "queued" && message.status !== "held") || !message.to) return null;
    // The second half of a reply: they wrote again before it went, so the agent reads that first. Nobody is told of a failure.
    if (message.continues && (await wroteSince(ctx, message))) {
      await ctx.db.patch(message._id, { status: "not_sent", problem: "They wrote again before the second half went, so it wasn't sent.", refusal: "overtaken", holdReason: undefined });
      await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: "overtaken" } });
      return null;
    }
    // Back from waiting for a paused provider: that wait is over, whatever is decided now.
    if (message.holdReason === "provider_paused" || message.holdReason === NOTICES_PAUSED) await ctx.db.patch(message._id, { holdReason: undefined });
    // A check with the provider (convex/lib/operations/reconcile.ts) goes only inside the provider's replay
    // window from the first attempt; past it, the same key could send a second copy.
    if (message.reconcile) {
      const stop = await reconcileStop(ctx, message);
      if (stop) return backToUnconfirmed(ctx, message, stop);
    }
    // A step of the company's own workflow is asked again whether its record still wants it (lib/workflows/custom/runner.ts).
    if (message.workflowRunId) {
      const wanted = await atSend(ctx, message);
      if (!wanted.ok) {
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${wanted.problem}`);
        if ("retryAt" in wanted) {
          await ctx.db.patch(message._id, { ...heldUntil(wanted.retryAt), problem: wanted.problem, refusal: wanted.code });
          await ctx.scheduler.runAt(wanted.retryAt, internal.messaging.deliver, { messageId: message._id });
          await logStep(ctx, message, { type: "message.held", data: { purpose: message.purpose, policy: wanted.code, retryAt: wanted.retryAt } });
          return null;
        }
        // The workflow says what this means for the record, so no agent is told that a message failed.
        await ctx.db.patch(message._id, { status: "not_sent", problem: wanted.problem, refusal: wanted.code });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: wanted.code } });
        return null;
      }
    }
    // A text to a cleaner about a visit is asked whether it is still true: they may have checked in, or sent a new ETA.
    // So is a client's message that names their visit's time: it may have moved again.
    const stale = message.reconcile ? null : await overtaken(ctx, message);
    if (stale) {
      await ctx.db.patch(message._id, { status: "not_sent", problem: stale, refusal: "overtaken", holdReason: undefined });
      await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: "overtaken" } });
      return null;
    }
    // A notice about a visit, a booking or a plan is asked whether it is still wanted and still true, and gets its link now.
    let noticeBody: string | null = null;
    if (message.obligationId) {
      const notice = await noticeClaim(ctx, message);
      if (!notice.ok) {
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${notice.problem}`);
        if (notice.retryAt !== undefined) {
          await ctx.db.patch(message._id, { ...heldUntil(notice.retryAt), problem: notice.problem, refusal: notice.code, heldAt: message.heldAt ?? Date.now(), ...(notice.code === NOTICES_PAUSED ? { holdReason: NOTICES_PAUSED } : {}) });
          await ctx.scheduler.runAt(notice.retryAt, internal.messaging.deliver, { messageId: message._id });
          await logStep(ctx, message, { type: "message.held", data: { purpose: message.purpose, policy: notice.code, retryAt: notice.retryAt } });
          return null;
        }
        await ctx.db.patch(message._id, { status: "not_sent", problem: notice.problem, refusal: notice.code, holdReason: undefined });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: notice.code } });
        return null;
      }
      noticeBody = notice.body;
    }
    // Prepared under a built-in workflow the company put on hold: it waits, with its words kept, until that is resumed.
    const onHold = await heldFor(ctx, message);
    if (onHold) {
      const problem = `“${onHold}” is on hold. When it is resumed, this is checked again and goes if it still should.`;
      if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${problem}`);
      await ctx.db.patch(message._id, { ...heldUntil(), problem, refusal: ON_HOLD, holdReason: ON_HOLD, heldAt: message.heldAt ?? Date.now() });
      await logStep(ctx, message, { type: "message.held", data: { purpose: message.purpose, policy: ON_HOLD } });
      return null;
    }
    // A notice to a member of the company is Selestial's own mail: its checks are the member's, not a contact's.
    if (message.purpose === "member_notice") return claimNotice(ctx, message);
    // The policy is asked again now: a STOP, a withdrawn permission, a suspension or a pause that came
    // after the message was planned stops it here. A refusal is final; only "not yet" holds it again.
    // Messages to applicants are asked this too, and then also pass the Recruiter's own gate below.
    // A verification code is only ever queued from the person's own link, at their request (lib/cleaners/outbox.ts).
    const intent = await intentOf(ctx, message);
    // Written for an address that is no longer the customer's: whoever has it now is not who this is for, whatever they agreed to since.
    const elsewhere = await customerMoved(ctx, message, intent);
    if (elsewhere) {
      if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${elsewhere}`);
      await ctx.db.patch(message._id, { status: "not_sent", problem: elsewhere, refusal: "address_changed", holdReason: undefined });
      await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: "address_changed" } });
      await afterNotSent(ctx, message, elsewhere);
      return null;
    }
    const answer = await checkSend(ctx, { companyId: message.companyId, channel: message.channel ?? "sms", to: message.to, now: Date.now(), messageId: message._id, ...intent, requestedCode: (isCode(message) && (message.cleanerId !== undefined || message.bookingSessionId !== undefined)) || message.purpose === "texting_test" || message.purpose === "email_test" });
    // Allowed now, or asked to wait longer: either way a held message whose moment has passed closes here instead.
    const waitedTooLong = message.status === "held" && !message.reconcile && !isCode(message) && (answer.ok || answer.retryAt !== undefined) && heldTooLong(message, Date.now());
    if (waitedTooLong) {
      await ctx.db.patch(message._id, { status: "not_sent", problem: TOO_LATE_WORDS, refusal: "too_late", holdReason: undefined });
      await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: "too_late" } });
      await afterNotSent(ctx, message, TOO_LATE_WORDS);
      return null;
    }
    if (!answer.ok) {
      // A sign-in code is only useful now, and its code travels only in this call: it is never held for later.
      // A check with the provider is never held for later (the replay window would pass): a person decides again.
      if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${answer.words}`);
      if (answer.retryAt !== undefined && !isCode(message)) {
        // An owner's pause is a hold of its own: resuming sends exactly these (companies.resumeMessaging).
        await ctx.db.patch(message._id, { ...heldUntil(answer.retryAt), problem: answer.words, refusal: answer.code, ...(answer.code === "messaging_paused" ? { holdReason: "messaging_paused" as const, heldAt: message.heldAt ?? Date.now() } : {}) });
        await ctx.scheduler.runAt(answer.retryAt, internal.messaging.deliver, { messageId: message._id });
        await logStep(ctx, message, { type: "message.held", data: { purpose: message.purpose, policy: answer.code, retryAt: answer.retryAt } });
        if (message.careRequestId && answer.code === "messaging_paused") await afterCareReply(ctx, (await ctx.db.get(message._id))!);
        return null;
      }
      // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
      if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${answer.words}`);
      await ctx.db.patch(message._id, { status: "not_sent", problem: answer.words, refusal: answer.code });
      await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: answer.code } });
      // Including Sales and Recruiter: a quote or applicant message refused here was otherwise still shown as sent.
      await afterNotSent(ctx, message, answer.words);
      return null;
    }
    // Lanes and throughput (lib/messaging/throughput.ts): over the company's or the number's share, the text stays
    // queued and is tried again shortly, before anything is rendered, reserved or charged. A check with the
    // provider is never delayed: its replay window is running.
    if ((message.channel ?? "sms") === "sms" && !message.reconcile) {
      const lane = laneOf(message, await intentOf(ctx, message));
      const number = (await readProfile(ctx, message.companyId)).messaging.smsNumber ?? null;
      const wait = await throughputWait(ctx, { companyId: message.companyId, messageId: message._id, number, lane });
      if (wait !== null) {
        await ctx.db.patch(message._id, { nextTryAt: Date.now() + wait });
        await ctx.scheduler.runAfter(wait, internal.messaging.deliver, { messageId: message._id, ...(args.code ? { code: args.code } : {}) });
        return null;
      }
    }
    let body = noticeBody ?? message.body;
    if (message.linkId) {
      const link = await ctx.db.get(message.linkId);
      const token = link ? await tokenFor(link) : null;
      // A text is never sent with a link that is already closed.
      if (!link || !token || linkState(link, Date.now()) !== "active") {
        // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${"The link was closed before the text went out."}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: "The link was closed before the text went out." });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        return null;
      }
      // A backend that is not production and has no link address never sends a link to the live site.
      const origin = linkOrigin();
      if (!origin) {
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${NO_LINK_ADDRESS}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: NO_LINK_ADDRESS });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        return null;
      }
      body = body.replace("{link}", `${origin}${linkPath(link.purpose, token, message.linkPath ?? "")}`);
    }
    let fromName = "";
    let via: { connectionId: Id<"mailboxConnections">; address: string } | null = null;
    if (message.portalLinkId || message.followUpId || ROUTINE_CLEANER.includes(message.purpose)) {
      // A Cleaners message is checked once more as it goes: the link still open, the follow-up still needed.
      const checked = await cleanerMessageAtSend(ctx, message, (token) => portalUrl(token));
      if (!checked.ok) {
        // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${checked.problem}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: checked.problem });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        return null;
      }
      body = checked.body;
    }
    // A sign-in code travels only in the scheduled call, never in the stored message. Without it, nothing goes.
    if (isCode(message)) {
      if (!args.code) {
        // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${"The sign-in code wasn't available when this was due to go, so nothing was sent. Ask for a new code."}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: "The sign-in code wasn't available when this was due to go, so nothing was sent. Ask for a new code." });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        return null;
      }
      body = body.replace("{code}", args.code);
    }
    if (!message.applicationId && (message.channel ?? "sms") === "email") {
      const company = await ctx.db.get(message.companyId);
      fromName = (await readProfile(ctx, message.companyId)).messaging.senderName ?? company?.name ?? "";
    }
    if (message.applicationId) {
      // A message to an applicant passes the send gate again at the moment it goes: they may have submitted, withdrawn or asked a question since it was planned.
      const application = await ctx.db.get(message.applicationId);
      const applicant = application ? await ctx.db.get(application.applicantId) : null;
      const company = await ctx.db.get(message.companyId);
      const link = message.applicantLinkId ? await ctx.db.get(message.applicantLinkId) : null;
      const token = link ? await tokenFor(link) : null;
      let problem: string | null = null;
      if (!application || !applicant || !company) problem = "The application no longer exists.";
      else problem = await sendProblem(ctx, application, applicant, message.purpose as ApplicantPurpose, recruiterSettings(company), message.workflowRunId !== undefined);
      // A reminder names one interview time. If that time was cancelled or moved while it waited (quiet hours, sending
      // hours), it does not go (platform review P2-035).
      // The same for a confirmation held for quiet hours (platform review).
      if (!problem && (message.purpose === "interview_reminder" || message.purpose === "interview_confirmation")) problem = await interviewChanged(ctx, message.dedupeKey);
      if (!problem && message.applicantLinkId && (!link || !token || applicantLinkState(link, Date.now()) !== "active")) problem = "The link was closed before the message went out.";
      const origin = linkOrigin();
      if (!problem && link && token && !origin) problem = NO_LINK_ADDRESS;
      if (problem) {
        // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${problem}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        // An offer under a role's hiring path that never went gives its opening back (lib/recruiter/match/route.ts).
        if (message.purpose === "hiring_offer") await lookAgain(ctx, message.applicationId);
        return null;
      }
      // Recruiter's own sending days and hours, again now: a message released later (a reconnected inbox, funds
      // arriving, a retry) waits for the next opening instead of going at night (platform review P2-006).
      if (!message.reconcile && WINDOWED_APPLICANT_PURPOSES.has(message.purpose) && !message.dedupeKey.startsWith(ASKED_BY_APPLICANT)) {
        const opens = nextSendTime(Date.now(), company!.timezone, recruiterSettings(company!));
        if (opens > Date.now() + 60_000) {
          await ctx.db.patch(message._id, { ...heldUntil(opens), problem: "Waiting for Recruiter's sending hours.", heldAt: message.heldAt ?? Date.now() });
          await ctx.scheduler.runAt(opens, internal.messaging.deliver, { messageId: message._id });
          await logStep(ctx, message, { type: "message.held", data: { purpose: message.purpose, retryAt: opens } });
          return null;
        }
      }
      if (link && token) body = body.replace("{link}", `${origin}${applicantLinkPath(link.purpose, token)}`);
      fromName = recruiterSettings(company!).fromName;
      // Whether it goes from the company's own inbox is decided below, with every other message's.
    }
    if (message.purpose === "earnings_statement") {
      const statement = await statementClaim(ctx, message);
      if ("problem" in statement) {
        // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${statement.problem}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: statement.problem });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        return null;
      }
      body = statement.body;
      fromName = statement.fromName;
    }
    if (message.careRequestId) {
      // A Care message: the request still open and Care's to write in, the draft not overtaken by a newer word from the client.
      const care = await careReplyClaim(ctx, message);
      if ("problem" in care) {
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${care.problem}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: care.problem });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        await afterCareReply(ctx, { ...message, status: "not_sent", problem: care.problem });
        return null;
      }
      body = care.body;
      fromName = care.fromName;
    }
    if (message.invoiceId) {
      // A message to a customer about an invoice: still true now, and its pay link made only now.
      const customer = await customerClaim(ctx, message);
      if ("problem" in customer) {
        // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${customer.problem}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: customer.problem });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        return null;
      }
      body = customer.body;
      fromName = customer.fromName;
      via = customer.via;
    }
    if (message.jobberActionId) {
      // A follow-up on a Jobber quote: the quote still open, Jobber still connected, no reply or team message since.
      const jobber = await jobberClaim(ctx, message);
      if ("problem" in jobber) {
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${jobber.problem}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: jobber.problem });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        return null;
      }
    }
    if (message.bookingSessionId && !isCode(message)) {
      // A message to a customer about their booking: still true now, with a fresh private link made only now.
      const booking = await bookingClaim(ctx, message);
      if ("problem" in booking) {
        // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${booking.problem}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: booking.problem });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        return null;
      }
      body = booking.body;
      fromName = booking.fromName;
    } else if (message.retentionActionId) {
      // A Retention message: the case still open and Retention's to write in, and its private link made only now.
      const care = await careClaim(ctx, message);
      if ("problem" in care) {
        // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${care.problem}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: care.problem });
        await recordEvent(ctx, { companyId: message.companyId, type: "message.not_sent", actor: { kind: "system" }, subject: { table: "messages", id: message._id }, data: { purpose: message.purpose } });
        await afterCareMessage(ctx, { ...message, status: "not_sent", problem: care.problem });
        return null;
      }
      body = care.body;
      fromName = care.fromName;
      via = care.via;
    } else if (message.qualityRequestId) {
      // A Quality request to a cleaner: the request still open, its case not taken over, and its link made only now.
      const quality = await qualityClaim(ctx, message);
      if ("problem" in quality) {
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${quality.problem}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: quality.problem });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        await afterQualityMessage(ctx, { ...message, status: "not_sent", problem: quality.problem });
        return null;
      }
      body = quality.body;
      fromName = quality.fromName;
    } else if (message.salesLinks) {
      // A Sales message to a customer: every record it links still open, and its links made only now.
      const sales = await salesClaim(ctx, message, (await intentOf(ctx, message)).agent !== undefined);
      if ("problem" in sales) {
        // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${sales.problem}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: sales.problem });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        if (message.opportunityId) await afterSalesMessage(ctx, { ...message, status: "not_sent", problem: sales.problem });
        return null;
      }
      body = sales.body;
      fromName = sales.fromName;
      via = sales.via;
    }
    const channel = message.channel ?? ("sms" as const);
    // Which way it goes: the company's own inbox for this purpose, waiting for that inbox, or Selestial's
    // shared sender (convex/lib/inbox/mailboxes.ts). One way only, decided here for every message.
    let threadId: string | null = null;
    const inboxPurpose = inboxPurposeOf(message);
    // An email to someone whose latest email came through the company's HighLevel goes back there, in that thread
    // (lib/quo/route.ts), whichever agent wrote it: HighLevel stays the inbox. The policy above checked the route.
    // A reply in that thread carries the thread's subject.
    const hlMail = channel === "email" ? await highlevelEmailRoute(ctx, message.companyId, message.to ?? "") : null;
    const hlEmail = hlMail?.connection && hlMail.contactId ? { connectionId: hlMail.connection._id, contactId: hlMail.contactId, conversationId: hlMail.conversationId, email: { subject: (hlMail.subject ? `Re: ${hlMail.subject.replace(/^(re:\s*)+/i, "")}` : (message.subject ?? "")).slice(0, 200), replyMessageId: hlMail.replyMessageId } } : null;
    // A conversation that already went from the company's Selestial address stays on it (lib/email/managed.ts).
    if (inboxPurpose && !hlEmail && !(await continuesManaged(ctx, message))) {
      const route = await routeFor(ctx, message.companyId, inboxPurpose);
      if (route.kind === "wait" && message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${route.words}`);
      if (route.kind === "wait") {
        await ctx.db.patch(message._id, { ...heldUntil(), problem: route.words, refusal: WAITING_FOR_INBOX });
        await logStep(ctx, message, { type: "message.held", data: { purpose: message.purpose, policy: WAITING_FOR_INBOX } });
        return null;
      }
      via = route.kind === "gmail" ? { connectionId: route.connectionId, address: route.address } : null;
      if (via) threadId = await threadFor(ctx, message, via.connectionId);
    }
    // A long reply an agent wrote goes as two short texts (lib/messaging/splitReply.ts), from Selestial's own number only:
    // Quo and HighLevel check a send by its words. The second half is kept on this row until this one has gone.
    const halves = await halvesOf(ctx, message, body);
    if (halves) body = halves[0];
    // Messaging billing, once the route is known: free (included, or the company's own Gmail), refused (no rate
    // for the route), held (funds, limits, billing unreachable; the message and its words are kept) or reserved.
    const sendIntent = await intentOf(ctx, message);
    // The first text to a customer says how to stop, decided before its cost is.
    if (channel === "sms" && !isCode(message)) body = await sayHowToStop(ctx, message, sendIntent.conversation, body);
    // A standardized text (a reminder, a confirmation) goes whoever has the conversation. An agent's own words don't.
    const standardized = sendIntent.category === "operational" && !sendIntent.conversation;
    // Managed business email (lib/email/managed.ts): the company's own identity and the conversation's reply
    // address, decided now. It waits with the reason rather than going from another identity.
    let managed: Extract<ManagedFrom, { kind: "send" }> | null = null;
    if (channel === "email" && !via && !hlEmail) {
      const agentWritten = sendIntent.agent !== undefined && sendIntent.origin !== "integration" && sendIntent.origin !== "manual" && !message.authorId;
      const decided = await resolveManagedFrom(ctx, message, { to: message.to ?? "", agentWritten });
      if (decided.kind === "wait") {
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${decided.words}`);
        if (decided.code === "taken_over") {
          await ctx.db.patch(message._id, { status: "not_sent", problem: decided.words, refusal: MANAGED_TAKEN_OVER });
          await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: MANAGED_TAKEN_OVER } });
          await afterNotSent(ctx, message, decided.words);
          return null;
        }
        await ctx.db.patch(message._id, { ...heldUntil(decided.until), problem: decided.words, refusal: MANAGED_WAITING, heldAt: message.heldAt ?? Date.now() });
        await logStep(ctx, message, { type: "message.held", data: { purpose: message.purpose, policy: MANAGED_WAITING } });
        if (decided.until) await ctx.scheduler.runAt(decided.until, internal.messaging.deliver, { messageId: message._id });
        return null;
      }
      if (decided.kind === "send") {
        managed = decided;
        if (decided.thread && message.emailThreadId !== decided.thread._id) await ctx.db.patch(message._id, { emailThreadId: decided.thread._id });
      }
    }
    // A text goes by its conversation's route (lib/quo/route.ts): the company's own Selestial number or its Quo account.
    const route = channel === "sms" ? await smsRouteFor(ctx, message.companyId, message.to ?? "") : null;
    const quo = route?.kind === "quo" && route.connection ? { connectionId: route.connection._id, senderId: route.senderId, sender: route.sender } : null;
    // Or the company's HighLevel sub-account (lib/highlevel/send.ts). A contact it doesn't know yet is found, or added, as it sends.
    const conversationRow = route?.kind === "highlevel" ? await conversationAt(ctx, message.companyId, message.to ?? "") : null;
    const hl = route?.kind === "highlevel" && route.connection ? { connectionId: route.connection._id, contactId: route.contactId, sender: route.sender, fromNumber: route.connection.numbers?.some((n) => n.number === route.sender) ? route.sender : null, conversationId: conversationRow?.providerConversationId ?? null } : null;
    // A text through the company's own Quo or HighLevel account is paid for there: recorded once, on this row, and never charged as a Selestial text.
    const billed = await planOutbound(ctx, message, { body, viaGmail: via !== null, viaQuo: quo !== null || hl !== null || hlEmail !== null, agent: message.agent ?? sendIntent.agent, memberId: message.authorId, origin: sendIntent.origin });
    if (billed.kind === "refuse") {
      // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
      if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${billed.words}`);
      await ctx.db.patch(message._id, { status: "not_sent", problem: billed.words, refusal: billed.code });
      await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: billed.code } });
      // Every workflow that sent it hears it won't go (Sales, Recruiter, Care, Retention, Quality, Dispatch), not only offers.
      await afterNotSent(ctx, message, billed.words);
      return null;
    }
    if (billed.kind === "hold" && message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${billed.words}`);
    if (billed.kind === "hold") {
      await ctx.db.patch(message._id, { ...heldUntil(billed.reason === "billing_unavailable" ? Date.now() + 10 * 60_000 : undefined), holdReason: billed.reason, heldAt: message.heldAt ?? Date.now(), problem: billed.words });
      await logStep(ctx, message, { type: "message.held", data: { purpose: message.purpose, policy: billed.reason } });
      if (billed.reason === "billing_unavailable") await ctx.scheduler.runAfter(10 * 60_000, internal.messaging.deliver, { messageId: message._id });
      else await heldNotice(ctx, message.companyId, billed.reason);
      if (message.careRequestId) await afterCareReply(ctx, (await ctx.db.get(message._id))!);
      return null;
    }
    if (billed.kind === "reserve") body = billed.body;
    // Marketing email always carries a working way to stop it (platform review P4-029) and the company's mailing address,
    // which the sending policy above has already required. What makes it marketing is its recorded intent, never its words.
    let optOut: Awaited<ReturnType<typeof marketingControls>> = null;
    if (channel === "email" && (message.purpose === "booking_recovery" || sendIntent.category === "marketing")) {
      optOut = await marketingControls(message._id);
      if (!optOut) {
        const problem = "Unsubscribe links aren't set up on this deployment, so the marketing email wasn't sent.";
        // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${problem}`);
        if (billed.kind === "reserve") await releaseCharge(ctx, billed.chargeId, "The email could not be prepared, so it was not sent.");
        await ctx.db.patch(message._id, { status: "not_sent", problem });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        return null;
      }
      // From the company's own Gmail or HighLevel there is no frame, so the footer follows the words.
      if (via || hlEmail) body = await withMarketingFooter(ctx, message, body, optOut.pageUrl);
    }
    // A customer sees one name for the business, whichever door an email leaves by (lib/messaging/identity.ts).
    if (channel === "email" && audienceOf(message) === "customer") {
      const company = await ctx.db.get(message.companyId);
      if (company) fromName = await publicName(ctx, company);
    }
    // From the company's own Gmail or HighLevel a notification ends with the same attribution the frame carries, once, on
    // its own line. A person's reply, or an answer in a conversation, is left as it was written.
    if ((via || hlEmail) && isCustomerNotification(message, sendIntent.conversation)) body = withAttribution(message, body);
    // Email through Selestial's shared sender goes as "{Company} via Selestial", in the company's frame.
    let email: { from: string; html: string; text: string; headers: Record<string, string>; verifiedCustomDomain?: string } | null = null;
    let brandingId: Id<"emailBranding"> | null = null;
    if (channel === "email" && !via && !hlEmail) {
      const framed = await companyEmail(ctx, message, { fromName, text: body, ...(managed ? { from: managed.from } : {}), ...(optOut ? { unsubscribeUrl: optOut.pageUrl } : {}) });
      if (!framed.ok) {
        // Refused while checking with the provider: still not known whether the first attempt went, so it stays unconfirmed.
        if (message.reconcile) return backToUnconfirmed(ctx, message, `Not checked with the provider: ${framed.problem}`);
        await ctx.db.patch(message._id, { status: "not_sent", problem: framed.problem });
        await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
        // Nothing went: whatever was set aside for it is returned.
        if (billed.kind === "reserve") await releaseCharge(ctx, billed.chargeId, "The email could not be prepared, so it was not sent.");
        return null;
      }
      brandingId = framed.brandingId;
      email = { from: framed.from, html: framed.html, text: framed.text, headers: { ...(managed?.thread ? threadHeaders(managed.thread) : {}), ...(optOut?.headers ?? {}) }, ...(managed?.customDomain ? { verifiedCustomDomain: managed.customDomain } : {}) };
    }
    // A check with the provider replays the first attempt under the same key. Telnyx answers a different body
    // under that key with 422, so a text that would now read differently (a link reissued, a name changed) is
    // not sent at all: it stays unconfirmed and a person decides.
    const sentAs = fingerprint(body);
    if (message.reconcile && message.sentFingerprint !== undefined && message.sentFingerprint !== sentAs) {
      return backToUnconfirmed(ctx, message, "Not checked with the provider: the text would now read differently from the first attempt, so the same request can't be repeated. A person needs to decide.");
    }
    const attempt = message.attempts + 1;
    // The provider is the one this send really uses, so its delivery reports find the message.
    const provider = channel === "email" ? (hlEmail ? "highlevel" : via ? "gmail" : (emailProvider()?.name ?? message.provider)) : quo ? "quo" : hl ? "highlevel" : (messagingProvider()?.name ?? message.provider);
    const attemptedAt = Date.now();
    await ctx.db.patch(message._id, { status: "sending", attempts: attempt, attemptedAt, ...(halves ? { body: halves[0], rest: halves[1] } : {}), ...(message.firstAttemptedAt === undefined ? { firstAttemptedAt: message.attemptedAt ?? attemptedAt } : {}), ...(message.sentFingerprint === undefined ? { sentFingerprint: sentAs } : {}), ...(brandingId && message.brandingId !== brandingId ? { brandingId } : {}), provider, sentVia: provider, holdReason: undefined, refusal: undefined, ...(managed ? { sentFrom: managed.address, ...(managed.replyTo ? { replyTo: managed.replyTo } : {}) } : {}) });
    if (managed && attempt === 1) {
      await countSend(ctx, message.companyId, (await ctx.db.get(message.companyId))?.timezone);
      if (managed.thread) await ctx.db.patch(managed.thread._id, { lastOutboundAt: attemptedAt, activityAt: attemptedAt, ...(managed.thread.sentFrom ? {} : { sentFrom: managed.address }), ...(managed.thread.subject ? {} : { subject: message.subject?.slice(0, 200) }) });
    }
    // A text goes from the conversation's number, on the company's own messaging profile. The send policy has already checked the route is ready.
    const messagingSetup = channel === "sms" && !quo && !hl ? (await readProfile(ctx, message.companyId)).messaging : null;
    const from = channel === "sms" ? (quo ? quo.sender : hl ? hl.sender : (messagingSetup?.smsNumber ?? "")) : "";
    const messagingProfileId = messagingSetup?.messagingProfileId ?? "";
    // The conversation's route is fixed by its first text, so a later change of default doesn't move it.
    if (hl && message.to && !conversationRow) await ensureConversation(ctx, message.companyId, message.to, { provider: "highlevel", sender: hl.sender, highlevelConnectionId: hl.connectionId, ...(hl.contactId ? { highlevelContactId: hl.contactId } : {}) });
    if (channel === "sms" && message.to && from && !hl) await ensureConversation(ctx, message.companyId, message.to, quo ? { provider: "quo", sender: quo.sender, connectionId: quo.connectionId, senderId: quo.senderId } : { provider: "native", sender: from });
    const agentWritten = sendIntent.agent !== undefined && sendIntent.origin !== "integration" && sendIntent.origin !== "manual";
    // A picture a person attached in the Inbox goes as MMS, from Selestial's own number only, by a URL Telnyx fetches.
    const mediaUrls = channel === "sms" && message.hasMedia && !quo && !hl ? await mediaUrlsFor(ctx, message._id) : [];
    if (message.hasMedia && mediaUrls.length === 0) {
      // Never the words without the picture the person attached: it goes as they wrote it, or not at all.
      const problem = quo || hl ? "Photos go only from your Selestial number, and this conversation now uses another one, so the text was not sent." : "The photo didn't pass the file check, so the text was not sent.";
      await ctx.db.patch(message._id, { status: "not_sent", problem });
      await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose } });
      if (billed.kind === "reserve") await releaseCharge(ctx, billed.chargeId, "The photo could not be sent, so the text was not sent.");
      return null;
    }
    return { to: message.to, from, messagingProfileId, body, attempt, channel, mediaUrls, subject: message.subject ?? "", replyTo: (managed ? managed.replyTo : message.replyTo) ?? "", fromName, via, email, threadId, listHeaders: optOut?.headers ?? {}, notice: false, billing: billed.kind === "reserve" ? { chargeId: billed.chargeId, needsLock: billed.needsLock } : null, quo: quo ? { connectionId: quo.connectionId, senderId: quo.senderId, queuedAt: message.queuedAt, agentWritten, operational: standardized } : null, highlevel: hl ? { connectionId: hl.connectionId, contactId: hl.contactId, fromNumber: hl.fromNumber, conversationId: hl.conversationId, queuedAt: message.queuedAt, agentWritten, operational: standardized } : hlEmail ? { ...hlEmail, queuedAt: message.queuedAt, agentWritten, operational: standardized } : null };
  },
});

/**
 * Takes a notice to a member for sending: written now from the records (convex/lib/notify/compose.ts),
 * or held until morning, or not sent with the reason on the row.
 */
async function claimNotice(ctx: MutationCtx, message: Doc<"messages">) {
  const now = Date.now();
  const composed = await composeNotice(ctx, message, now);
  if (!composed.ok) {
    if (composed.retryAt !== undefined) {
      await ctx.db.patch(message._id, { ...heldUntil(composed.retryAt), problem: composed.problem });
      await ctx.scheduler.runAt(composed.retryAt, internal.messaging.deliver, { messageId: message._id });
      await logStep(ctx, message, { type: "message.held", data: { purpose: message.purpose, event: message.notice?.event ?? null, retryAt: composed.retryAt } });
      return null;
    }
    await ctx.db.patch(message._id, { status: "not_sent", problem: composed.problem, ...(composed.refusal ? { refusal: composed.refusal } : {}) });
    await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, event: message.notice?.event ?? null } });
    await onNotice(ctx, message._id);
    return null;
  }
  const attempt = message.attempts + 1;
  // What went is kept on the row: the subject and the plain words. The HTML is rebuilt from the same records.
  await ctx.db.patch(message._id, { status: "sending", attempts: attempt, attemptedAt: now, subject: composed.email.subject, body: composed.email.text, provider: emailProvider()?.name ?? message.provider, problem: undefined });
  // An automatic support reply appears on its request as it goes, never while it only waits.
  await publishTurn(ctx, message, now);
  return {
    to: message.to!,
    from: "",
    messagingProfileId: "",
    mediaUrls: [] as string[],
    body: composed.email.text,
    attempt,
    channel: "email" as const,
    subject: composed.email.subject,
    replyTo: composed.replyTo ?? "",
    fromName: "",
    via: null,
    listHeaders: {} as Record<string, string>,
    email: { from: composed.from, html: composed.email.html, text: composed.email.text, headers: composed.headers },
    threadId: null,
    notice: true,
    // Notices to a company's own people are included with the plan and never charged.
    billing: null,
  };
}

const resultValidator = v.union(
  v.object({ ok: v.literal(true), providerMessageId: v.string(), delivered: v.boolean(), parts: v.optional(v.number()), replayed: v.optional(v.boolean()) }),
  v.object({ ok: v.literal(false), retryable: v.boolean(), problem: v.string(), bounced: v.optional(v.boolean()), waitForInbox: v.optional(v.boolean()), uncertain: v.optional(v.boolean()), providerBlock: v.optional(v.boolean()) }),
);

export const settle = internalMutation({
  /** `breaker`: the Selestial-wide provider this went to, whose answer counts toward pausing it (lib/providerBreaker.ts). */
  args: { messageId: v.id("messages"), result: resultValidator, breaker: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    // Only a send that is in flight can be settled, so a late or repeated answer changes nothing.
    if (!message || message.status !== "sending") return null;
    const now = Date.now();
    const result = args.result;
    // Only "didn't answer, try later" says something about the provider; a refusal of this message does not.
    const breaker = args.breaker
      ? await noteOutcome(ctx, args.breaker, result.ok ? { ok: true } : { ok: false, retryable: result.retryable && !result.uncertain && !result.bounced && !result.providerBlock && !result.waitForInbox, problem: result.problem }, now)
      : null;
    const charge = await ctx.db
      .query("messagingCharges")
      .withIndex("by_message", (q) => q.eq("messageId", message._id))
      .first();
    if (result.ok) {
      await ctx.db.patch(message._id, { status: result.delivered ? "delivered" : "sent", providerMessageId: result.providerMessageId, sentAt: message.reconcile && result.replayed ? (message.firstAttemptedAt ?? message.attemptedAt ?? now) : now, ...(result.delivered ? { deliveredAt: now } : {}), ...(result.parts ? { segments: result.parts } : {}), problem: undefined, reconcile: undefined, ...(result.replayed ? { replayedAt: now } : {}) });
      if (message.reconcile) await logStep(ctx, message, { type: result.replayed ? "message.reconciled_sent" : "message.reconciled_now", data: { purpose: message.purpose } });
      // Charged on what the provider took: the segments it counted for a text, the recipients for an email.
      if (charge) await captureCharge(ctx, charge._id, { count: message.hasMedia ? 1 : (message.channel ?? "sms") === "sms" ? result.parts : message.recipients, provider: message.provider ?? "unknown", providerMessageId: result.providerMessageId });
      await logStep(ctx, message, { type: "message.sent", data: { purpose: message.purpose, attempt: message.attempts } });
      if (result.delivered) await logStep(ctx, message, { type: "message.delivered", data: { purpose: message.purpose } });
      if (message.applicationId) await afterApplicantMessage(ctx, (await ctx.db.get(message._id))!, "accepted");
      await afterPromptSent(ctx, (await ctx.db.get(message._id))!);
      await sendRest(ctx, message._id);
      // A delivery report that arrived before this settled is applied now instead of being lost.
      if (message.earlyReceipt && !result.delivered) {
        if (message.earlyReceipt.beforeCarrier || message.earlyReceipt.errorCode) await reconcileCharge(ctx, message._id, { errorCode: message.earlyReceipt.errorCode, beforeCarrier: message.earlyReceipt.beforeCarrier });
        await applyOutcome(ctx, (await ctx.db.get(message._id))!, message.earlyReceipt.outcome, message.earlyReceipt.problem, message.earlyReceipt.errorCode);
      }
      const early = message.provider
        ? await ctx.db
            .query("providerReceipts")
            .withIndex("by_provider_early", (q) => q.eq("provider", message.provider!).eq("early.providerMessageId", result.providerMessageId))
            .take(10)
        : [];
      for (const row of early) {
        if (!row.early || row.early.appliedAt !== undefined) continue;
        await ctx.db.patch(row._id, { early: { ...row.early, appliedAt: now } });
        await reconcileCharge(ctx, message._id, { providerCost: row.early.providerCost, errorCode: row.early.errorCode, beforeCarrier: row.early.beforeCarrier });
        await applyOutcome(ctx, (await ctx.db.get(message._id))!, row.early.outcome, row.early.problem, row.early.errorCode);
      }
      if (message.retentionActionId) await afterCareMessage(ctx, (await ctx.db.get(message._id))!);
      if (message.qualityRequestId) await afterQualityMessage(ctx, (await ctx.db.get(message._id))!);
      if (message.careRequestId) await afterCareReply(ctx, (await ctx.db.get(message._id))!);
      if (message.reconcile) await salesMessageConfirmed(ctx, message);
      await onNotice(ctx, message._id);
      return null;
    }
    // The company's inbox stopped letting Selestial send as it tried: nothing went, so the message waits
    // for the inbox to be reconnected rather than failing or going another way.
    if (result.waitForInbox) {
      await ctx.db.patch(message._id, { ...heldUntil(), problem: result.problem, refusal: WAITING_FOR_INBOX });
      await logStep(ctx, message, { type: "message.held", data: { purpose: message.purpose, policy: WAITING_FOR_INBOX } });
      if (charge) await releaseCharge(ctx, charge._id, "Nothing was sent; the message waits for the inbox to be reconnected.");
      return null;
    }
    // The person opted out with the provider (Telnyx 40300): nothing went. Recorded as a suppression, so nothing
    // else is tried to this number from this company until they reply START.
    if (result.providerBlock) {
      await ctx.db.patch(message._id, { status: "not_sent", problem: result.problem, refusal: "provider_block" });
      if (charge) await releaseCharge(ctx, charge._id, "The carrier refused the text because the person opted out, so nothing was charged.");
      await suppressProviderBlock(ctx, message, now);
      await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: "provider_block" } });
      await afterNotSent(ctx, message, result.problem);
      return null;
    }
    // The provider holds another request under this key: the first attempt reached it. Still not known, never failed.
    if (result.uncertain) {
      await ctx.db.patch(message._id, { status: "unconfirmed", problem: result.problem, reconcile: undefined });
      if (charge) await markPending(ctx, charge._id);
      await logStep(ctx, message, { type: "message.unconfirmed", data: { purpose: message.purpose } });
      await onNotice(ctx, message._id);
      return null;
    }
    // The provider is paused for everyone: this waits for it with the rest, and the attempt isn't counted against it.
    if (breaker?.open && result.retryable && !message.reconcile && !isCode(message) && tryingFor(message, now) <= MAX_HOLD_MS) {
      await holdForOutage(ctx, message, breaker.probeAt ?? now + 60_000);
      return null;
    }
    if (result.retryable && message.attempts < MAX_ATTEMPTS && !isCode(message)) {
      // The hold stays for the next try of the same message: a retry is never a second charge.
      await ctx.db.patch(message._id, { status: "queued", problem: result.problem, nextTryAt: now + message.attempts * 30_000 });
      await ctx.scheduler.runAfter(message.attempts * 30_000, internal.messaging.deliver, { messageId: message._id });
      return null;
    }
    // A check with the provider that ran out of tries (it kept answering "busy", "try later" or an error) says
    // nothing about the first attempt, which may have gone. It is unconfirmed again, never failed: the hold on its
    // charge stays, nothing downstream is told it failed, and it is not sent again by itself.
    if (message.reconcile && result.retryable) {
      await ctx.db.patch(message._id, { status: "unconfirmed", problem: `Not confirmed with the provider: ${result.problem}`, reconcile: undefined });
      if (charge) await markPending(ctx, charge._id);
      await logStep(ctx, message, { type: "message.reconcile_stopped", data: { purpose: message.purpose } });
      return null;
    }
    await ctx.db.patch(message._id, { status: "failed", failedAt: now, problem: result.problem, ...(result.bounced ? { bouncedAt: now } : {}) });
    if (charge) await releaseCharge(ctx, charge._id, "The provider did not take the message, so nothing was charged.");
    await logStep(ctx, message, { type: result.bounced ? "message.bounced" : "message.failed", data: { purpose: message.purpose, attempts: message.attempts } });
    if (result.bounced) await suppressAfterProblem(ctx, message, "bounce", now);
    await afterSigningEmail(ctx, message, "lost", result.problem);
    if (message.purpose === "member_notice") return void (await onNotice(ctx, message._id));
    if (message.applicationId) await afterApplicantMessage(ctx, (await ctx.db.get(message._id))!, "failed");
    else if (message.retentionActionId) await afterCareMessage(ctx, { ...message, status: "failed", problem: result.problem });
    else if (message.qualityRequestId) await afterQualityMessage(ctx, { ...message, status: "failed", problem: result.problem });
    else if (message.careRequestId) await afterCareReply(ctx, { ...message, status: "failed", problem: result.problem });
    // A notice's own obligation was told above, and asks a person where it matters.
    else if (message.obligationId) return null;
    else if (!message.invoiceId && !message.bookingSessionId && !message.salesLinks && message.purpose !== "earnings_statement") await afterMessageFailed(ctx, { ...message, status: "failed", problem: result.problem });
    else if (message.opportunityId) await afterSalesMessage(ctx, { ...message, status: "failed", problem: result.problem });
    return null;
  },
});

/**
 * Sends one applicant email from the company's own Gmail. Its authorization is opened here and only
 * here. An authorization that has ended stops sending from that mailbox until the Owner reconnects it.
 * A connection that drops mid-send throws: nobody knows whether it went, so it is never sent again by itself.
 */
async function sendThroughMailbox(
  ctx: ActionCtx,
  messageId: Id<"messages">,
  via: { connectionId: Id<"mailboxConnections">; address: string },
  claimed: { to: string; body: string; subject: string; replyTo: string; fromName: string; threadId: string | null; listHeaders: Record<string, string> },
): Promise<{ ok: true; providerMessageId: string; delivered: boolean } | { ok: false; retryable: boolean; problem: string; waitForInbox?: boolean }> {
  const app = googleApp();
  const credential = await ctx.runQuery(internal.recruiterMailbox.credentialFor, { connectionId: via.connectionId });
  const refreshToken = credential ? await unseal(credential.sealedRefreshToken, via.connectionId) : null;
  if (!app || !refreshToken) return { ok: false, retryable: false, problem: "The company's mailbox is not connected for sending." };
  let token: string;
  try {
    token = await accessToken(app, refreshToken);
  } catch (error) {
    if (error instanceof MailboxAuthError) {
      await ctx.runMutation(internal.recruiterMailbox.sendRefused, { connectionId: via.connectionId });
      return { ok: false, retryable: false, problem: `${via.address} no longer lets Selestial send. It's waiting until the inbox is reconnected.`, waitForInbox: true };
    }
    return { ok: false, retryable: true, problem: "Google did not answer." };
  }
  // A reply joins the person's own thread: Gmail needs the thread id and a matching subject, their mail
  // program needs In-Reply-To and References. A thread that can't be found means a new conversation.
  let reply: Awaited<ReturnType<typeof threadReplyHeaders>> = null;
  if (claimed.threadId) {
    try {
      reply = await threadReplyHeaders({ token, threadId: claimed.threadId });
    } catch {
      await ctx.runMutation(internal.recruiterMailbox.sendRefused, { connectionId: via.connectionId });
      return { ok: false, retryable: false, problem: `${via.address} no longer lets Selestial send. It's waiting until the inbox is reconnected.`, waitForInbox: true };
    }
  }
  const subject = reply?.subject ? replySubject(reply.subject) : claimed.subject;
  const raw = rawMessage({ from: via.address, fromName: claimed.fromName, to: claimed.to, replyTo: claimed.replyTo || undefined, subject, text: claimed.body, messageId, inReplyTo: reply?.inReplyTo, references: reply?.references, headers: claimed.listHeaders });
  const result = await sendFromGmail({ token, raw, threadId: reply ? claimed.threadId! : undefined });
  if (!result.ok && result.problem.startsWith("The company's mailbox no longer")) {
    await ctx.runMutation(internal.recruiterMailbox.sendRefused, { connectionId: via.connectionId });
    return { ok: false, retryable: false, problem: `${via.address} no longer lets Selestial send. It's waiting until the inbox is reconnected.`, waitForInbox: true };
  }
  // Settling records the message id only; the thread Gmail put it in is Prospector's concern, not the messages table's.
  return result.ok ? { ok: true, providerMessageId: result.providerMessageId, delivered: result.delivered } : result;
}

const claimFor = (ctx: ActionCtx, args: { messageId: Id<"messages">; code?: string }) => ctx.runMutation(internal.messaging.claim, { messageId: args.messageId, code: args.code });

/**
 * Writes down how a send went. Every message of a company meets on its one balance here, so when many go at once this can be
 * turned away for longer than an action waits. By now the provider has answered, and nobody else has that answer: given up on, the
 * message said it was being sent until the sweep called it unknown, and an email stayed that way for good. So the answer is left
 * with the scheduler, which runs a write until it is kept. Settling twice changes nothing.
 */
async function settled(ctx: ActionCtx, args: { messageId: Id<"messages">; result: Infer<typeof resultValidator>; breaker?: string }): Promise<void> {
  try {
    await steady(() => ctx.runMutation(internal.messaging.settle, args));
  } catch (error) {
    if (!momentary(error)) throw error;
    await ctx.scheduler.runAfter(10_000, internal.messaging.settle, args);
  }
}

/** Whether this message may go to the provider now. Never learned, for being busy: nothing went, so it is tried again shortly. */
async function admitted(ctx: ActionCtx, messageId: Id<"messages">, provider: string): Promise<boolean> {
  try {
    return await steady(() => ctx.runMutation(internal.messaging.admitSend, { messageId, provider }));
  } catch (error) {
    if (!momentary(error)) throw error;
    await settled(ctx, { messageId, result: { ok: false, retryable: true, problem: "Selestial was busy when this was due to go, so nothing was sent yet. It will be tried again." } });
    return false;
  }
}

export const deliver = internalAction({
  args: { messageId: v.id("messages"), code: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    // Claiming takes a waiting message once, so asking again after another change got in the way is safe, and not asking
    // again would leave it waiting for good: nothing else looks for it. The same goes for writing down how a send went.
    let claimed: Awaited<ReturnType<typeof claimFor>>;
    try {
      claimed = await steady(() => claimFor(ctx, args));
    } catch (error) {
      if (!momentary(error)) throw error;
      // Still busy after half a minute: this job ends, and one just like it asks again in a minute.
      await ctx.scheduler.runAfter(60_000, internal.messaging.deliver, args);
      return null;
    }
    if (!claimed) return null;
    if (blocksExternal()) {
      // The presenter demo (convex/lib/presenter): nothing reaches a provider, a mailbox, HighLevel or Quo. The
      // message, exactly as it would have read, goes to the demo outbox and is settled as a simulated delivery.
      // A backend whose demo settings are unsafe sends nothing and records why.
      const result = isPresenterDemo()
        ? await ctx.runMutation(internal.presenter.simulateDelivery, { messageId: args.messageId, address: claimed.to ?? "", channel: claimed.channel === "email" ? "email" : "sms", subject: claimed.channel === "email" ? claimed.subject || undefined : undefined, body: claimed.channel === "email" ? (claimed.email?.text ?? claimed.body) : claimed.body })
        : ({ ok: false, retryable: false, problem: DEMO_UNSAFE } as const);
      await settled(ctx, { messageId: args.messageId, result });
      return null;
    }
    if (claimed.billing?.needsLock) {
      // The estimate is held in Autumn before the provider is asked. Not held: the message waits, unsent.
      const held = await reserveCharge(ctx, claimed.billing.chargeId);
      if (held !== "reserved") {
        const hold = {
          messageId: args.messageId,
          reason: held === "denied" ? ("messaging_balance" as const) : ("billing_unavailable" as const),
          words: held === "denied" ? "The messaging balance doesn't cover this message, so it is waiting with its content kept. Add funds to send it." : "Messaging billing could not be checked, so this message is waiting. It will be tried again; nothing was charged.",
        };
        await steady(() => ctx.runMutation(internal.messagingBilling.holdMessage, hold));
        return null;
      }
    }
    if ("highlevel" in claimed && claimed.highlevel) {
      // Through the company's own HighLevel sub-account (lib/highlevel/send.ts): rechecks the conversation, then sends once. A text or an email.
      const result = await sendThroughHighLevel(ctx, args.messageId, { ...claimed.highlevel, to: claimed.to ?? "", body: claimed.body });
      await settled(ctx, { messageId: args.messageId, result });
      if (!result.ok && result.uncertain) await ctx.scheduler.runAfter(60_000, internal.highlevelSend.reconcile, { messageId: args.messageId });
      return null;
    }
    if (claimed.channel === "email" && claimed.via) {
      const result = await sendThroughMailbox(ctx, args.messageId, claimed.via, claimed);
      await settled(ctx, { messageId: args.messageId, result });
      return null;
    }
    if (claimed.channel === "email") {
      const email = claimed.notice ? noticeEmailProvider() : emailProvider();
      if (!email) {
        await settled(ctx, { messageId: args.messageId, result: { ok: false, retryable: false, problem: "Email is not connected." } });
        return null;
      }
      // Paused for everyone (lib/providerBreaker.ts): it waits, held, and comes back by itself.
      if (!(await admitted(ctx, args.messageId, email.name))) return null;
      // As with a text: if this throws, the message stays "sending" and the sweep marks it unconfirmed. It is not sent again.
      const framed = claimed.email;
      const sent = await email.send({ to: claimed.to, fromName: claimed.fromName, replyTo: claimed.replyTo, subject: claimed.subject, text: framed?.text ?? claimed.body, idempotencyKey: args.messageId, attempt: claimed.attempt, ...(framed ? { from: framed.from, html: framed.html, headers: framed.headers, ...("verifiedCustomDomain" in framed && framed.verifiedCustomDomain ? { verifiedCustomDomain: framed.verifiedCustomDomain } : {}) } : {}) });
      await settled(ctx, { messageId: args.messageId, result: sent, breaker: email.name });
      return null;
    }
    if (claimed.quo) {
      // Through the company's own Quo account (lib/quo/send.ts): rechecks the conversation, then sends once.
      const result = await sendThroughQuo(ctx, args.messageId, { ...claimed.quo, to: claimed.to ?? "", body: claimed.body });
      await settled(ctx, { messageId: args.messageId, result });
      if (!result.ok && result.uncertain) await ctx.scheduler.runAfter(60_000, internal.quoSend.reconcile, { messageId: args.messageId });
      return null;
    }
    const provider = messagingProvider();
    if (!provider) {
      await settled(ctx, { messageId: args.messageId, result: { ok: false, retryable: false, problem: "Text messaging is not connected." } });
      return null;
    }
    if (!(await admitted(ctx, args.messageId, provider.name))) return null;
    // If this throws, nobody knows whether the text went. The message stays "sending" and the sweep marks it unconfirmed.
    const result = await provider.send({ to: claimed.to, from: claimed.from || undefined, ...(claimed.messagingProfileId ? { messagingProfileId: claimed.messagingProfileId } : {}), body: claimed.body, ...(claimed.mediaUrls.length ? { mediaUrls: claimed.mediaUrls } : {}), idempotencyKey: args.messageId, attempt: claimed.attempt });
    await settled(ctx, { messageId: args.messageId, result, breaker: provider.name });
    return null;
  },
});

/**
 * A delivery report from the provider. The same report arriving twice changes nothing the second time.
 *
 * Each outcome is kept apart: delivered; bounced (the address doesn't work); complained (it works, the
 * person called it spam); suppressed (the provider refused because of an earlier bounce or complaint);
 * failed (it didn't go, for a reason that says nothing about the address); delayed (still trying).
 * A complaint can come after "delivered", so it is accepted then too, and the delivery stands.
 */
const receiptArgs = {
  provider: v.string(),
  eventId: v.string(),
  providerMessageId: v.string(),
  outcome: v.union(v.literal("delivered"), v.literal("failed"), v.literal("bounced"), v.literal("complained"), v.literal("suppressed"), v.literal("delayed"), v.literal("unconfirmed")),
  problem: v.optional(v.string()),
  /** What the provider charged Selestial for it, in units of $0.0001, when it says. */
  providerCost: v.optional(v.number()),
  errorCode: v.optional(v.string()),
  /** It failed before it left the provider for the carrier network (Telnyx `sending_failed`). */
  beforeCarrier: v.optional(v.boolean()),
};

type Outcome = "delivered" | "failed" | "bounced" | "complained" | "suppressed" | "delayed" | "unconfirmed";

export const receipt = internalMutation({
  args: receiptArgs,
  handler: async (ctx, args) => applyReceipt(ctx, args),
});

/** The receipt's logic, shared with Quo's events (lib/quo/events.ts). */
export async function applyReceipt(ctx: MutationCtx, args: { provider: string; eventId: string; providerMessageId: string; outcome: Outcome; problem?: string; providerCost?: number; errorCode?: string; beforeCarrier?: boolean }) {
  const seen = await ctx.db
    .query("providerReceipts")
    .withIndex("by_provider_event", (q) => q.eq("provider", args.provider).eq("eventId", args.eventId))
    .first();
  if (seen) return "duplicate" as const;
  const receiptId = await ctx.db.insert("providerReceipts", { provider: args.provider, eventId: args.eventId, receivedAt: Date.now() });
  const message = await ctx.db
    .query("messages")
    .withIndex("by_provider_message", (q) => q.eq("provider", args.provider).eq("providerMessageId", args.providerMessageId))
    .first();
  // One of Selestial's own acquisition messages (Growth): its own record and cost, never a company's.
  if (!message && (await applyGrowthReceipt(ctx, { provider: args.provider, providerMessageId: args.providerMessageId, outcome: args.outcome, problem: args.problem, providerCost: args.providerCost }))) return "growth" as const;
  // An email or text about a booked Selestial sales call: its own record too.
  if (!message && (await applyDemoReceipt(ctx, { provider: args.provider, providerMessageId: args.providerMessageId, outcome: args.outcome, problem: args.problem, providerCost: args.providerCost }))) return "demo" as const;
  // One of Selestial's own texts (a sign-in code, a notice): it has its own record and never touches a company's.
  if (!message && (await applyPlatformReceipt(ctx, { provider: args.provider, providerMessageId: args.providerMessageId, outcome: args.outcome, providerCost: args.providerCost }))) return "platform" as const;
  // A Founding Partner invitation (convex/foundingPartners.ts): its delivery is shown to staff on the grant.
  if (!message && args.provider === "resend" && (await applyGrantReceipt(ctx, { providerMessageId: args.providerMessageId, outcome: args.outcome }))) return "platform" as const;
  // Selestial's product news (convex/releaseWorker.ts): its own rows, apart from every company's messages.
  if (!message && (await applyReleaseReceipt(ctx, { provider: args.provider, providerMessageId: args.providerMessageId, outcome: args.outcome }))) return "platform" as const;
  if (!message) {
    // Out of order: the report beat the send's own answer, which is what records the provider's id. Kept, and
    // applied when that send settles (a later retry of this report would be a duplicate and dropped).
    await ctx.db.patch(receiptId, { early: { providerMessageId: args.providerMessageId, outcome: args.outcome, problem: args.problem, providerCost: args.providerCost, errorCode: args.errorCode, beforeCarrier: args.beforeCarrier } });
    return "early" as const;
  }
  // Reconciliation: what the provider charged Selestial, and no charge to the company for a text the provider did not charge for.
  if (message.status === "sending" && (args.outcome === "delivered" || args.outcome === "failed" || args.outcome === "bounced" || args.outcome === "unconfirmed")) {
    // The report beat the send's own answer. Kept, and applied when the send settles (its charge too, which isn't captured yet).
    if (args.providerCost !== undefined) await reconcileCharge(ctx, message._id, { providerCost: args.providerCost });
    await ctx.db.patch(message._id, { earlyReceipt: { outcome: args.outcome, problem: args.problem, at: Date.now(), ...(args.beforeCarrier ? { beforeCarrier: true } : {}), ...(args.errorCode ? { errorCode: args.errorCode } : {}) } });
    return "deferred" as const;
  }
  await reconcileCharge(ctx, message._id, { providerCost: args.providerCost, errorCode: args.errorCode, beforeCarrier: args.beforeCarrier });
  const applied = await applyOutcome(ctx, message, args.outcome, args.problem, args.errorCode);
  // Managed business email: counted for this company's delivery health only (lib/email/managedSend.ts).
  await recordManagedOutcome(ctx, message, args.outcome);
  return applied;
}

/** Telnyx does not charge for a text that expired in its own queue before it was sent (40014). */
const PROVIDER_NOT_CHARGED = new Set(["40014"]);

/**
 * Selestial's retail rule (docs/sms/00-architecture.md §1): a text is charged once it reaches the carrier
 * network, even if the carrier later can't deliver it. A text that never left the provider for the
 * carriers (Telnyx `sending_failed`, `expired`, or 40014) is not charged, and a capture is refunded.
 */
async function reconcileCharge(ctx: MutationCtx, messageId: Id<"messages">, input: { providerCost?: number; errorCode?: string; beforeCarrier?: boolean }) {
  const charge = await ctx.db
    .query("messagingCharges")
    .withIndex("by_message", (q) => q.eq("messageId", messageId))
    .first();
  if (!charge) return;
  if (input.providerCost !== undefined) await ctx.db.patch(charge._id, { providerCost: input.providerCost, updatedAt: Date.now() });
  const expired = input.errorCode !== undefined && PROVIDER_NOT_CHARGED.has(input.errorCode);
  if (expired || input.beforeCarrier) {
    const words = expired ? "The provider expired this text before sending it" : "The text never reached the carrier network";
    if (charge.state === "captured") await refundCharge(ctx, charge._id, { reason: `${words}, so it was not charged.` });
    else await releaseCharge(ctx, charge._id, `${words}.`);
  }
}

/** A STOP held by the provider (Telnyx 40300), mirrored as Selestial's own suppression for this company and number. */
async function suppressProviderBlock(ctx: MutationCtx, message: Doc<"messages">, at: number) {
  const address = message.to ? normalAddress("sms", message.to) : null;
  if (!address) return;
  await addSuppression(ctx, { companyId: message.companyId, channel: "sms", address, scope: "all", reason: "provider_block", note: "The carrier or Telnyx refused a text because this number opted out (40300).", at, actor: { kind: "system" } });
}

/** What the workflows that sent a message are told when it won't go: the same as a refusal at claim. */
/** The two texts a long reply goes as, or null when it goes as one. A retry keeps the halves it was given. */
async function halvesOf(ctx: MutationCtx, message: Doc<"messages">, body: string): Promise<[string, string] | null> {
  if ((message.channel ?? "sms") !== "sms" || (message.purpose !== "sales_reply" && message.purpose !== "client_care_reply")) return null;
  // Only the words as they are kept: a body with a link made just now is never written to the row.
  if (message.rest !== undefined || message.continues || message.reconcile || message.attempts > 0 || message.hasMedia || message.workflowRunId || message.invoiceId || body !== message.body) return null;
  const intent = await intentOf(ctx, message);
  if (intent.agent === undefined || intent.origin === "manual" || (await smsRouteFor(ctx, message.companyId, message.to ?? "")).kind !== "native") return null;
  return splitReply(body);
}

/** Sends the second half of a split reply, once, as a message of its own: the policy, billing and receipts all apply to it. */
async function sendRest(ctx: MutationCtx, messageId: Id<"messages">): Promise<void> {
  const first = await ctx.db.get(messageId);
  if (!first?.rest || !first.to) return;
  await ctx.db.patch(first._id, { rest: undefined });
  const now = Date.now();
  const { companyId, purpose, channel, customerId, contactId, jobId, careRequestId, careStepId, opportunityId, salesLinks, agent, draftedBy, about, to, provider } = first;
  const next = await ctx.db.insert("messages", { companyId, purpose, channel, customerId, contactId, jobId, careRequestId, careStepId, opportunityId, salesLinks, agent, draftedBy, about, to, provider, body: first.rest, continues: first._id, dedupeKey: `${first.dedupeKey}:rest`, status: "queued", attempts: 0, queuedAt: now });
  const intent = await ctx.db
    .query("sendIntents")
    .withIndex("by_message", (q) => q.eq("messageId", first._id))
    .first();
  if (intent) {
    const { _id, _creationTime, ...fields } = intent;
    void _id;
    void _creationTime;
    await ctx.db.insert("sendIntents", { ...fields, messageId: next, at: now });
  }
  await ctx.scheduler.runAfter(betweenTexts(), internal.messaging.deliver, { messageId: next });
}

/**
 * Why a message to a customer must not go to the address it was written for: their own number or email changed while it
 * waited. Only where the address was the customer's own when it was written: every text checked as the customer, and
 * the emails that only ever go to the customer's own address (an invoice, a booking, a Retention message).
 */
async function customerMoved(ctx: MutationCtx, message: Doc<"messages">, intent: SendIntent): Promise<string | null> {
  if (intent.recipient?.kind !== "customer" || intent.reply || isCode(message)) return null;
  const channel = message.channel ?? "sms";
  if (channel === "email" && message.purpose !== "invoice_sent" && message.purpose !== "payment_reminder" && !message.bookingSessionId && !message.retentionActionId) return null;
  const customerId = ctx.db.normalizeId("customers", intent.recipient.id);
  const customer = customerId ? await ctx.db.get(customerId) : null;
  if (!customer || customer.companyId !== message.companyId) return null;
  if (normalAddress(channel, channel === "sms" ? customer.phone : customer.email) === normalAddress(channel, message.to)) return null;
  return channel === "sms" ? "Their phone number changed before this went, so it was not sent to the old one." : "Their email address changed before this went, so it was not sent to the old one.";
}

/** Whether the person has written since this was queued. */
async function wroteSince(ctx: MutationCtx, message: Doc<"messages">): Promise<boolean> {
  const opportunity = message.opportunityId ? await ctx.db.get(message.opportunityId) : null;
  if (opportunity) return (opportunity.lastInboundAt ?? 0) > message.queuedAt;
  const request = message.careRequestId ? await ctx.db.get(message.careRequestId) : null;
  return request ? (await lastClientMessageAt(ctx, request)) > message.queuedAt : false;
}

/**
 * Nobody knew whether this message went, and now the provider has said. The record that sent it hears the answer, so
 * nobody is left reading "not known, check with them" about a message that arrived, or that never went.
 */
export async function fateKnown(ctx: MutationCtx, messageId: Id<"messages">): Promise<void> {
  const message = await ctx.db.get(messageId);
  if (!message) return;
  if (message.retentionActionId) await afterCareMessage(ctx, message);
  if (message.qualityRequestId) await afterQualityMessage(ctx, message);
  if (message.careRequestId) await afterCareReply(ctx, message);
  if (message.opportunityId) await (message.status === "not_sent" ? afterSalesMessage : salesMessageConfirmed)(ctx, message);
}

async function afterNotSent(ctx: MutationCtx, message: Doc<"messages">, problem: string) {
  await afterSigningEmail(ctx, message, "lost", problem);
  if (message.assignmentId && (message.purpose === "offer" || message.purpose === "backup_offer")) {
    const intent = await intentOf(ctx, message);
    await ctx.scheduler.runAfter(0, internal.dispatchOps.offerTextRefused, { messageId: message._id, byAgent: intent.agent !== undefined });
  }
  if (message.retentionActionId) await afterCareMessage(ctx, { ...message, status: "not_sent", problem });
  if (message.qualityRequestId) await afterQualityMessage(ctx, { ...message, status: "not_sent", problem });
  if (message.careRequestId) await afterCareReply(ctx, { ...message, status: "not_sent", problem });
  if (message.applicationId) await afterApplicantMessage(ctx, { ...message, status: "not_sent", problem }, "failed");
  if (message.opportunityId) await afterSalesMessage(ctx, { ...message, status: "not_sent", problem });
}

async function applyOutcome(ctx: MutationCtx, message: Doc<"messages">, outcome: Outcome, reported?: string, errorCode?: string) {
    const args = { outcome, problem: reported };
    const now = Date.now();
    const open = message.status === "sent" || message.status === "unconfirmed";

    if (args.outcome === "unconfirmed") {
      // The provider took it and finalized it without the carrier confirming. It went; delivery is not known.
      if (!open || message.deliveryUnconfirmedAt !== undefined) return "ignored" as const;
      await ctx.db.patch(message._id, { status: "sent", deliveryUnconfirmedAt: now, ...(message.sentAt === undefined ? { sentAt: now } : {}) });
      await logStep(ctx, message, { type: "message.delivery_unconfirmed", data: { purpose: message.purpose } });
      if (message.status === "unconfirmed") await fateKnown(ctx, message._id);
      return "unconfirmed" as const;
    }

    if (args.outcome === "complained") {
      if (message.status !== "sent" && message.status !== "delivered" && message.status !== "unconfirmed") return "ignored" as const;
      if (message.complainedAt !== undefined) return "ignored" as const;
      // The message did arrive; the person doesn't want this mail. Nothing more goes to the address without a person.
      await ctx.db.patch(message._id, { complainedAt: now, ...(message.status !== "delivered" ? { status: "delivered" as const, deliveredAt: now } : {}) });
      await logStep(ctx, message, { type: "message.complained", data: { purpose: message.purpose } });
      await suppressAfterProblem(ctx, message, "complaint", now);
      await onNotice(ctx, message._id);
      return "complained" as const;
    }
    if (args.outcome === "delayed") {
      if (!open) return "ignored" as const;
      await logStep(ctx, message, { type: "message.delayed", data: { purpose: message.purpose } });
      return "delayed" as const;
    }
    if (!open) return "ignored" as const;
    if (args.outcome === "delivered") {
      await ctx.db.patch(message._id, { status: "delivered", deliveredAt: now, deliveryUnconfirmedAt: undefined });
      await logStep(ctx, message, { type: "message.delivered", data: { purpose: message.purpose } });
      // It wasn't known whether the first half went, and it did.
      await sendRest(ctx, message._id);
      if (message.status === "unconfirmed") await fateKnown(ctx, message._id);
      // Care keeps accepted and delivered apart on its step.
      else if (message.careRequestId) await afterCareReply(ctx, (await ctx.db.get(message._id))!);
      await afterSigningEmail(ctx, message, "delivered");
      await onNotice(ctx, message._id);
      return "delivered" as const;
    }
    const bounced = args.outcome === "bounced";
    const suppressed = args.outcome === "suppressed";
    const problem =
      args.problem ??
      (bounced
        ? "The address rejected the message."
        : suppressed
          ? "The email service didn't send it, because this address bounced or reported spam before."
          : message.channel === "email"
            ? "The email service reported that the message was not delivered."
            : "The carrier reported that the text was not delivered.");
    await ctx.db.patch(message._id, { status: "failed", failedAt: now, problem, ...(bounced ? { bouncedAt: now } : {}) });
    await logStep(ctx, message, { type: bounced ? "message.bounced" : suppressed ? "message.suppressed" : "message.failed", data: { purpose: message.purpose, attempts: message.attempts } });
    if (bounced || suppressed) await suppressAfterProblem(ctx, message, bounced ? "bounce" : "provider", now);
    await afterSigningEmail(ctx, message, "lost", problem);
    if (errorCode === "40300" && (message.channel ?? "sms") === "sms") await suppressProviderBlock(ctx, message, now);
    if (message.purpose === "member_notice") await onNotice(ctx, message._id);
    if (message.purpose === "member_notice") return bounced ? ("bounced" as const) : ("failed" as const);
    if (message.applicationId) await afterApplicantMessage(ctx, (await ctx.db.get(message._id))!, "failed");
    else if (message.retentionActionId) await afterCareMessage(ctx, { ...message, status: "failed", problem });
    else if (message.qualityRequestId) await afterQualityMessage(ctx, { ...message, status: "failed", problem });
    else if (message.careRequestId) await afterCareReply(ctx, { ...message, status: "failed", problem });
    else if (message.obligationId) return bounced ? ("bounced" as const) : ("failed" as const);
    else if (!message.invoiceId && !message.bookingSessionId && !message.salesLinks && message.purpose !== "earnings_statement") await afterMessageFailed(ctx, { ...message, status: "failed", problem });
    else if (message.opportunityId) await afterSalesMessage(ctx, { ...message, status: "failed", problem });
    return bounced ? ("bounced" as const) : ("failed" as const);
}

/** A check with the provider that cannot go now: the message is unconfirmed again, exactly as before, and nothing was sent. */
async function backToUnconfirmed(ctx: MutationCtx, message: Doc<"messages">, problem: string) {
  await ctx.db.patch(message._id, { status: "unconfirmed", problem, reconcile: undefined });
  await logStep(ctx, message, { type: "message.reconcile_stopped", data: { purpose: message.purpose } });
  return null;
}

/** Run on a schedule: a send that started and never settled is marked unconfirmed and handed on. */
export const sweepStuck = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const stuck = await ctx.db
      .query("messages")
      .withIndex("by_status_attempted", (q) => q.eq("status", "sending").lt("attemptedAt", Date.now() - STUCK_AFTER))
      .take(100);
    for (const { _id: messageId } of stuck) {
      try {
        await ctx.runMutation(internal.messaging.settleStuck, { messageId });
      } catch {
        // One message's trouble stays its own: tried again in a step of its own, where its error is seen, and every other
        // company's messages are still settled.
        await ctx.scheduler.runAfter(0, internal.messaging.settleStuck, { messageId });
      }
    }
    return stuck.length;
  },
});

/** This long past its time, no job is coming for a waiting message: the one that was to send it failed or was lost. */
const LOST_AFTER = 10 * 60 * 1000;
/** And this long past it, it no longer goes: what it says was true then. */
const TOO_LATE = 60 * 60 * 1000;
/** Older than this, it is only marked: nobody is asked to act on something this old. */
const LONG_AGO = 7 * 24 * 60 * 60 * 1000;
const NEVER_WENT = "It was never sent: the job that was to send it was lost, and by the time that was found it was too late to send.";

const dueAt = (message: Doc<"messages">) => Math.max(message.queuedAt, message.scheduledFor ?? 0, message.nextTryAt ?? 0, message.attemptedAt ?? 0);

/** How many it handles, and how many waiting rows it reads, before it goes on in a step of its own. */
const SWEEP_TAKES = 100;
const SWEEP_READS = 1_000;

/**
 * Run on a schedule: a message still waiting well past its time is given another try, with every check asked afresh as it
 * goes. Its job can end without a trace (another change got in its way each time it asked, or the backend stopped it), and
 * before this nothing looked for the message again: an offer could read "sent" while its email waited for good.
 *
 * It does nothing while a restore is being settled (restoration.ts lockDown), and leaves what was due before one ended to a
 * person: a restored row can say "queued" for something that went after the backup was taken, and nobody here can tell.
 */
export const sweepWaiting = internalMutation({
  args: { after: v.optional(v.number()) },
  handler: async (ctx, args): Promise<number> => {
    const since = await restoredAt(ctx);
    if (since === null) return 0;
    const cut = Date.now() - LOST_AFTER;
    const lost = (row: Doc<"messages">) => dueAt(row) < cut && dueAt(row) >= since;
    const waiting: Id<"messages">[] = [];
    // Tried once and put back: the index keeps these by when they were tried.
    if (args.after === undefined) {
      const tried = await ctx.db.query("messages").withIndex("by_status_attempted", (q) => q.eq("status", "queued").gt("attemptedAt", 0).lt("attemptedAt", cut)).take(SWEEP_TAKES * 2);
      waiting.push(...tried.filter(lost).map((row) => row._id));
      // On hold until a time that has come and gone. One that waits for an inbox, funds or a person has no time and stays.
      const held = await ctx.db.query("messages").withIndex("by_status_next_try", (q) => q.eq("status", "held").gte("nextTryAt", Math.max(1, since)).lt("nextTryAt", cut)).take(SWEEP_TAKES);
      waiting.push(...held.map((row) => row._id));
    }
    // Never tried, oldest first. Many can be planned for later, so it goes on past them instead of stopping at them.
    let read = 0;
    let last = args.after ?? 0;
    let more = false;
    for await (const row of ctx.db.query("messages").withIndex("by_status_attempted", (q) => q.eq("status", "queued").eq("attemptedAt", undefined).gt("_creationTime", args.after ?? 0).lt("_creationTime", cut))) {
      read += 1;
      last = row._creationTime;
      if (lost(row)) waiting.push(row._id);
      if (read >= SWEEP_READS || waiting.length >= SWEEP_TAKES * 2) {
        more = true;
        break;
      }
    }
    for (const messageId of waiting) {
      try {
        await ctx.runMutation(internal.messaging.settleWaiting, { messageId });
      } catch {
        // As above: one message's trouble stays its own.
        await ctx.scheduler.runAfter(0, internal.messaging.settleWaiting, { messageId });
      }
    }
    if (more) await ctx.scheduler.runAfter(0, internal.messaging.sweepWaiting, { after: last });
    return waiting.length;
  },
});

/**
 * On hold past its time, and no job looked at it. It is asked everything afresh, as it would have been: it goes, waits for
 * another time, or is closed. Days late it is closed here (lib/messaging/heldAge.ts), so it isn't asked again for good.
 */
async function releaseLost(ctx: MutationCtx, message: Doc<"messages">, now: number): Promise<"left" | "tried" | "not_sent"> {
  if (message.nextTryAt === undefined || now - message.nextTryAt < LOST_AFTER) return "left";
  if (heldTooLong(message, now)) {
    await ctx.db.patch(message._id, { status: "not_sent", problem: TOO_LATE_WORDS, refusal: "too_late", holdReason: undefined });
    await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: "too_late" } });
    await afterNotSent(ctx, message, TOO_LATE_WORDS);
    await onNotice(ctx, message._id);
    return "not_sent";
  }
  await ctx.db.patch(message._id, { nextTryAt: now });
  await logStep(ctx, message, { type: "message.picked_up", data: { purpose: message.purpose } });
  await ctx.scheduler.runAfter(0, internal.messaging.deliver, { messageId: message._id });
  return "tried";
}

/** One message nobody is sending: tried again within the hour, then marked not sent, and what was waiting on it goes on. */
export const settleWaiting = internalMutation({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args): Promise<"left" | "tried" | "not_sent"> => {
    const message = await ctx.db.get(args.messageId);
    const now = Date.now();
    if (!message) return "left";
    if (message.status === "held") return releaseLost(ctx, message, now);
    if (message.status !== "queued" || now - dueAt(message) < LOST_AFTER) return "left";
    const late = now - (message.pickedUpAt ?? dueAt(message));
    // A code is never kept, so it can't be sent again; the person asks for a new one.
    if (!isCode(message)) {
      if (late <= TOO_LATE) {
        await ctx.db.patch(message._id, { pickedUpAt: message.pickedUpAt ?? now, nextTryAt: now });
        await logStep(ctx, message, { type: "message.picked_up", data: { purpose: message.purpose } });
        await ctx.scheduler.runAfter(0, internal.messaging.deliver, { messageId: message._id });
        return "tried";
      }
      // Planned before its next try was kept: looked at twice, in case its turn in a busy queue is still coming.
      if (message.pickedUpAt === undefined && message.nextTryAt === undefined) {
        await ctx.db.patch(message._id, { nextTryAt: dueAt(message) });
        return "left";
      }
    }
    // Being checked with the provider: its first try may well have gone. Still not known, so it says that, never "not sent".
    if (message.reconcile) {
      await backToUnconfirmed(ctx, message, "The check with the provider was never finished. Whether this went still isn't known.");
      return "left";
    }
    await ctx.db.patch(message._id, { status: "not_sent", problem: NEVER_WENT });
    await logStep(ctx, message, { type: "message.not_sent", data: { purpose: message.purpose, policy: "lost" } });
    if (late > LONG_AGO) return "not_sent";
    await afterNotSent(ctx, message, NEVER_WENT);
    if (message.purpose === "hiring_offer" && message.applicationId) await lookAgain(ctx, message.applicationId);
    await onNotice(ctx, message._id);
    return "not_sent";
  },
});

/** One send that started and never finished: marked unconfirmed, and what was waiting on it goes on. */
export const settleStuck = internalMutation({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args): Promise<void> => {
    const message = await ctx.db.get(args.messageId);
    if (!message || message.status !== "sending" || (message.attemptedAt ?? 0) >= Date.now() - STUCK_AFTER) return;
    const problem = "The send was started and never finished, so it is not known whether the message went. It was not sent again.";
    // A check with the provider that itself never answered is over: clearing it lets Selestial or a person check again.
    await ctx.db.patch(message._id, { status: "unconfirmed", problem, reconcile: undefined });
    // Not known whether the provider took it: the hold stays until it is reconciled, and is released uncharged if it never is.
    const charge = await ctx.db
      .query("messagingCharges")
      .withIndex("by_message", (q) => q.eq("messageId", message._id))
      .first();
    if (charge) await markPending(ctx, charge._id);
    await logStep(ctx, message, { type: "message.unconfirmed", data: { purpose: message.purpose } });
    // A Quo text is checked against Quo's own message list (convex/quoSend.ts), never sent again blindly.
    if (message.provider === "quo") await ctx.scheduler.runAfter(0, internal.quoSend.reconcile, { messageId: message._id });
    // A HighLevel text likewise, against its HighLevel conversation (convex/highlevelSend.ts).
    if (message.provider === "highlevel") await ctx.scheduler.runAfter(0, internal.highlevelSend.reconcile, { messageId: message._id });
    if (message.purpose === "member_notice") {
      await onNotice(ctx, message._id);
      return;
    }
    if (message.applicationId) await afterApplicantMessage(ctx, (await ctx.db.get(message._id))!, "failed");
    else if (message.retentionActionId) await afterCareMessage(ctx, { ...message, status: "unconfirmed", problem });
    else if (message.qualityRequestId) await afterQualityMessage(ctx, { ...message, status: "unconfirmed", problem });
    else if (message.careRequestId) await afterCareReply(ctx, { ...message, status: "unconfirmed", problem });
    // A notice heard of it through logStep, and asked somebody itself.
    else if (message.obligationId) return;
    else if (!message.invoiceId && !message.bookingSessionId && !message.salesLinks && message.purpose !== "earnings_statement") await afterMessageFailed(ctx, { ...message, status: "unconfirmed", problem });
    else if (message.opportunityId) await afterSalesMessage(ctx, { ...message, status: "unconfirmed", problem });
  },
});

/**
 * Why an interview reminder or confirmation planned under `dedupeKey` ("interview-reminder:<id>:<startsAt>:<bookedAt>",
 * "interview-confirm:<id>:<startsAt>:<bookedAt>"; one planned before bookedAt was kept has none) may no longer go.
 */
async function interviewChanged(ctx: MutationCtx, dedupeKey: string | undefined): Promise<string | null> {
  const match = /^interview-(reminder|confirm):([^:]+):(\d+)(?::(\d+))?/.exec(dedupeKey ?? "");
  if (!match) return null;
  const interviewId = ctx.db.normalizeId("interviews", match[2]);
  const interview = interviewId ? await ctx.db.get(interviewId) : null;
  if (!interview || interview.status !== "confirmed" || interview.startsAt !== Number(match[3]) || (match[4] && interview.bookedAt !== Number(match[4]))) return `The interview time was cancelled or changed after this ${match[1] === "confirm" ? "confirmation" : "reminder"} was planned.`;
  return null;
}
