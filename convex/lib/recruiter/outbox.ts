/**
 * Planning a message to an applicant. It goes into the same `messages` table and through the same
 * claim, send and settle steps as every other message (convex/messaging.ts); nothing here sends.
 *
 * Two gates decide whether a message may go, and both are asked twice: when the message is planned and
 * again at the moment it is claimed for sending, because an applicant can submit, withdraw, ask a
 * question or reply STOP in between.
 *  - Recruiter's own gate (`sendProblem`): the state of the application.
 *  - The shared sending policy (convex/lib/messaging/policy.ts): suspension, a paused agent, the sender
 *    setup, suppressions, recorded permission, quiet hours and the weekly limit. Its "not yet" holds the
 *    message until quiet hours end; its "no" is final.
 */
import { managedRepliesReady } from "../email/managed";
import { highlevelEmailProvider, textingProvider } from "../quo/route";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { localParts } from "../availability";
import { recordEvent, type Actor } from "../events";
import { emailProvider } from "../messaging/email";
import { checkSend, type PolicyCode } from "../messaging/policy";
import { messageByKey, type SendIntent } from "../messaging/outbox";
import { isEmail, oneStop } from "../text";
import { AWAITING_FORM, USABLE_CONTACT } from "./schema";
import { remindersFor } from "./reminderRule";
import { recruiterSettings, type RecruiterSettings } from "./settings";
import { startingState } from "../messaging/planning";
import { liveOffer } from "./offers";
import { policyProblem } from "./match/policy";

export type ApplicantPurpose = Extract<
  Doc<"messages">["purpose"],
  "application_invitation" | "application_follow_up" | "information_request" | "interview_invitation" | "interview_confirmation" | "interview_reminder" | "hiring_offer" | "application_decline" | "urgent_outreach" | "applicant_reply"
>;

const MINUTE = 60_000;

/** The next moment a message may go out: now if inside the company's sending hours, otherwise when they next open. */
/**
 * The dedupe prefix of the "continue your application" email an applicant asks for themselves on the public page.
 * Like a code someone requested, it answers them now: it is not held for Recruiter's sending hours.
 */
export const ASKED_BY_APPLICANT = "resume:";

export function nextSendTime(now: number, timezone: string, settings: Pick<RecruiterSettings, "sendFromMinute" | "sendUntilMinute" | "sendDays">): number {
  if (settings.sendDays.length === 0 || settings.sendFromMinute >= settings.sendUntilMinute) return now;
  let at = now;
  // Step to each next opening until one is on an allowed day. Eight tries covers a week.
  for (let i = 0; i < 16; i += 1) {
    const local = localParts(at, timezone);
    const allowedDay = settings.sendDays.includes(local.weekday);
    if (allowedDay && local.minute >= settings.sendFromMinute && local.minute < settings.sendUntilMinute) return at;
    if (allowedDay && local.minute < settings.sendFromMinute) at += (settings.sendFromMinute - local.minute) * MINUTE;
    else at += (24 * 60 - local.minute + settings.sendFromMinute) * MINUTE;
  }
  return at;
}

/**
 * Why this message may not go to this applicant now, or null. Deterministic, and the only place that
 * decides it.
 */
export async function sendProblem(ctx: QueryCtx | MutationCtx, application: Doc<"applications">, applicant: Doc<"applicants">, purpose: ApplicantPurpose, settings: RecruiterSettings, limitedElsewhere = false): Promise<string | null> {
  if (applicant.doNotContact) return "The applicant asked not to be contacted.";
  if (applicant.redactedAt || application.redactedAt) return "This applicant's details were removed.";
  if (application.stage === "withdrawn") return "The applicant withdrew.";
  if (application.stage === "closed" && purpose !== "application_decline") return "The application is closed.";
  if (purpose === "hiring_offer") return offerProblem(ctx, application);
  if (purpose === "application_invitation" || purpose === "application_follow_up") {
    if (application.submittedAt) return "The application was already submitted.";
    const need = application.needId ? await ctx.db.get(application.needId) : null;
    if (!need) return "The application is not matched to a role.";
    if (need.status !== "open") return `The role is ${need.status}.`;
  }
  if (purpose === "application_follow_up") {
    if (!AWAITING_FORM.includes(application.stage)) return "The applicant is not waiting on the application form.";
    if (application.withPersonSince) return "A person has taken this application over.";
    if (application.questionSince) return "The applicant asked something that has not been answered yet.";
    // The Playbook's limit, or the published workflow's this application was invited under (lib/recruiter/reminderRule.ts).
    const company = await ctx.db.get(application.companyId);
    // A company's own workflow counts its own messages (lib/workflows/custom/engine.ts), so its limit is not asked here.
    if (limitedElsewhere) return null;
    const limit = company ? remindersFor(company, application).hours.length : settings.maxFollowUps;
    if (application.followUpsSent + (application.remindersSkipped ?? 0) >= limit) return application.remindersSkipped ? "Every reminder allowed has been sent or skipped." : "The most reminders allowed have been sent.";
  }
  return null;
}

/**
 * An offer sent under the role's standing permission goes only while that permission still holds, exactly as given
 * (lib/recruiter/match/policy.ts): asked when it is planned and again as it leaves. A person's own offer was approved by
 * that person, and is checked where they approved it (offers.ts).
 */
async function offerProblem(ctx: QueryCtx | MutationCtx, application: Doc<"applications">): Promise<string | null> {
  const offer = await liveOffer(ctx, application);
  if (!offer?.policy) return null;
  const policy = await ctx.db.get(offer.policy.policyId);
  const company = await ctx.db.get(application.companyId);
  const need = await ctx.db.get(offer.needId);
  if (offer.status !== "sent" || !policy || !company || !need) return "The offer is no longer open.";
  if (offer.expiresAt !== undefined && Date.now() >= offer.expiresAt) return "The offer's last day passed before it went.";
  return (await policyProblem(ctx, company, need, policy, "deliver", Date.now()))?.words ?? null;
}

function emailProblem(application: Doc<"applications">, settings: RecruiterSettings, managedReplies: boolean): string | null {
  const contact = application.contact;
  if (!USABLE_CONTACT.includes(contact.status) || !contact.address || !isEmail(contact.address)) return "There is no address this applicant can be written to.";
  if (contact.bouncedAt) return "The last email to this address bounced.";
  // With Selestial business email, a reply comes back to the conversation's own address in Selestial (lib/email/managed.ts).
  if (!settings.replyTo && !managedReplies) return "No reply address is set, so an applicant's reply would reach nobody. Turn on business email in Settings › Email & texting, or connect a hiring inbox in the Playbook.";
  return null;
}

/** What an applicant message is, for the shared policy: recruiting, to this applicant, started by Recruiter or by a person. */
export function applicantIntent(actor: Actor, applicant: Pick<Doc<"applicants">, "_id">): SendIntent {
  const recipient = { kind: "applicant" as const, id: applicant._id };
  if (actor.kind === "member") return { category: "recruiting", origin: "manual", recipient };
  return { category: "recruiting", origin: "recruiting", agent: "recruiter", recipient };
}

export type PlannedApplicantMessage = {
  company: Doc<"companies">;
  application: Doc<"applications">;
  applicant: Doc<"applicants">;
  purpose: ApplicantPurpose;
  channel: "email" | "sms";
  subject?: string;
  /** With "{link}" where the link goes. */
  body: string;
  /** `undefined`: the message has no link. `null`: it needs one and none could be issued. */
  link?: Doc<"applicantLinks"> | null;
  dedupeKey: string;
  actor: Actor;
  /** The company's own workflow whose step this is (lib/workflows/custom). */
  workflowRunId?: Id<"customWorkflowRuns">;
  /** Sent at once instead of waiting for sending hours: for an answer to something the applicant just did. */
  immediate?: boolean;
};

/** Whether this message was planned under this key, the first time or when a person asked again. */
export function plannedUnder(message: Pick<Doc<"messages">, "dedupeKey">, key: string): boolean {
  return message.dedupeKey === key || message.dedupeKey.startsWith(`${key}:again:`);
}

/**
 * Plans one message and hands it to the sender. Asked twice for the same message, it answers with the first.
 *
 * One that was refused before it ever went (email not set up yet, no reply address, an address since cleared) is planned
 * again when a person asks for it again, with every check asked afresh. The refusal stays on the record. Without this an
 * offer refused once could never be sent, however often it was approved after the cause was fixed. Recruiter itself does
 * not try a refused message again: a person does.
 */
export async function queueApplicantMessage(ctx: MutationCtx, planned: PlannedApplicantMessage): Promise<Doc<"messages">> {
  let dedupeKey = planned.dedupeKey;
  for (let existing = await messageByKey(ctx, planned.company._id, dedupeKey); existing; ) {
    const againKey = `${planned.dedupeKey}:again:${existing._id}`;
    const again = await messageByKey(ctx, planned.company._id, againKey);
    if (!again && (existing.status !== "not_sent" || planned.actor.kind !== "member")) return existing;
    dedupeKey = againKey;
    existing = again;
  }
  const { application, applicant, company } = planned;
  const settings = recruiterSettings(company);
  const email = planned.channel === "email";
  // Email can go from the company's own connected mailbox even when no shared email service is set up.
  const ownMailbox = email
    ? (
        await ctx.db
          .query("mailboxConnections")
          .withIndex("by_company", (q) => q.eq("companyId", company._id))
          .take(20)
      ).some((row) => row.provider === "gmail" && row.canSend && row.status === "connected")
    : false;
  const to = email ? application.contact.address : applicant.smsConsent ? `+${applicant.smsConsent.phone}` : undefined;
  const provider = email ? ((await highlevelEmailProvider(ctx, company._id, to)) ?? (ownMailbox ? { name: "gmail" } : emailProvider())) : await textingProvider(ctx, company._id, to);

  let problem = await sendProblem(ctx, application, applicant, planned.purpose, settings, planned.workflowRunId !== undefined);
  // Not through Gmail or HighLevel: the company's Selestial business email, whose replies come back into Selestial.
  const managedReplies = email && provider?.name !== "gmail" && provider?.name !== "highlevel" && (await managedRepliesReady(ctx, company._id));
  if (!problem && email) problem = emailProblem(application, settings, managedReplies);
  if (!problem && !email && !to) problem = "There is no number this applicant agreed to be texted at.";
  if (!problem && planned.link === null) problem = "Applicant links are not set up, so there was no link to send.";
  if (!problem && !provider) problem = email ? "Email is not connected." : "Text messaging is not connected.";

  const now = Date.now();
  const intent = applicantIntent(planned.actor, applicant);
  let code: PolicyCode | null = null;
  let retryAt: number | undefined;
  if (!problem && to) {
    const answer = await checkSend(ctx, { companyId: company._id, channel: planned.channel, to, now, ...intent });
    if (!answer.ok) {
      problem = answer.words;
      code = answer.code;
      retryAt = answer.retryAt;
    }
  }
  const start = startingState({ problem, code: code, retryAt, now });
  const status = start.status;
  // Recruiter's own sending hours: a message planned at night or on a weekend stays queued until they open, and says when.
  const goesAt = status === "queued" && !planned.immediate ? nextSendTime(now, company.timezone, settings) : now;
  const messageId: Id<"messages"> = await ctx.db.insert("messages", {
    companyId: company._id,
    purpose: planned.purpose,
    channel: planned.channel,
    subject: planned.subject,
    replyTo: email && !managedReplies ? (settings.replyTo ?? undefined) : undefined,
    applicationId: application._id,
    applicantId: applicant._id,
    // Spending: every applicant message is Recruiter's work, sent on its own or after a person approved it.
    agent: "recruiter",
    applicantLinkId: planned.link?._id,
    ...(planned.workflowRunId ? { workflowRunId: planned.workflowRunId } : {}),
    to: status === "not_sent" ? undefined : to,
    body: oneStop(planned.body),
    dedupeKey,
    status,
    attempts: 0,
    provider: provider?.name,
    problem: problem ?? undefined,
    ...start.fields,
    ...(goesAt > now ? { scheduledFor: goesAt } : {}),
    queuedAt: now,
  });
  // What the message is for, so the policy is asked the same question at sending time and the weekly limit is counted.
  if (status !== "not_sent" && to) await ctx.db.insert("sendIntents", { companyId: company._id, messageId, channel: planned.channel, address: to, at: now, ...intent });
  await recordEvent(ctx, {
    companyId: company._id,
    type: `message.${status}`,
    actor: planned.actor,
    subject: { table: "messages", id: messageId },
    data: { purpose: planned.purpose, channel: planned.channel, applicationId: application._id, ...(code ? { policy: code } : {}), ...(retryAt !== undefined ? { retryAt } : {}) },
  });
  if (status === "queued") await ctx.scheduler.runAt(goesAt, internal.messaging.deliver, { messageId });
  if (status === "held") await ctx.scheduler.runAt(retryAt!, internal.messaging.deliver, { messageId });
  return (await ctx.db.get(messageId))!;
}

export async function applicationMessages(ctx: QueryCtx | MutationCtx, application: Pick<Doc<"applications">, "_id" | "companyId">): Promise<Doc<"messages">[]> {
  return ctx.db
    .query("messages")
    .withIndex("by_company_application", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id))
    .take(200);
}
