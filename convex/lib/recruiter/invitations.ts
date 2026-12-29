/**
 * From a recorded application to one invitation, and the reminders after it.
 *
 * `routeApplication` is the whole decision, in code, and can be run any number of times: it looks at
 * the record as it is now and does the one next thing. It is what runs after intake, after a person
 * corrects a contact or a role, after a role reopens, and after a retry.
 *
 * Review first. An invitation goes out without a person only when the Owner chose automatic
 * invitations AND raised the permission above Propose AND every item in `autoEligible` holds.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { syncSearch } from "./match/search";
import { authorityFor } from "../authority";
import type { CarriedOut } from "../dispatch/workflow";
import { workflowHeld } from "../dispatch/coverRule";
import type { Actor } from "../events";
import { messageByKey } from "../messaging/outbox";
import { askPerson, firstName, isActive, RECRUITER, setNextAction, setStage, settleTask, SYSTEM } from "./applications";
import { automate, writeReminder } from "./act";
import { CONTACT_WORDS, contactNextStep } from "./contact";
import { applicantLinkState, issueApplicantLink, liveApplicantLink } from "./links";
import { applicationMessages, queueApplicantMessage, sendProblem } from "./outbox";
import { nextReminderAttempt, reminderDesignFor, remindersFor } from "./reminderRule";
import { AWAITING_FORM, USABLE_CONTACT, type Stage } from "./schema";
import { DAY, HOUR, recruiterSettings } from "./settings";
import { invitationWords } from "./forms";
import { designedFollowUpEmail, followUpText, invitationText, partsFor } from "./words";
import { claimedRun } from "../workflows/custom/claims";
import { OPEN_RUNS } from "../workflows/custom/schema";
import { applicationOwnedBy } from "../workflows/ownership";

export const SEND_INVITATION = "recruiter.send_invitation";
export const FOLLOW_UP = "recruiter.follow_up";

const BEFORE_INVITE: readonly Stage[] = ["received", "contact_needed", "invitation_awaiting_approval"];
export const inviteKey = (applicationId: Id<"applications">) => `invite:${applicationId}`;

async function load(ctx: QueryCtx | MutationCtx, applicationId: Id<"applications">) {
  const application = await ctx.db.get(applicationId);
  const applicant = application ? await ctx.db.get(application.applicantId) : null;
  const company = application ? await ctx.db.get(application.companyId) : null;
  if (!application || !applicant || !company) return null;
  const need = application.needId ? await ctx.db.get(application.needId) : null;
  return { application, applicant, company, need: need && need.companyId === company._id ? need : null };
}

/**
 * The invitations planned for an application (emails and texts), oldest first, and whether one of them still
 * stands. One that failed, bounced or could not be planned never reached anyone, so it does not stand. One whose
 * fate is unknown does: it is not sent again without a person.
 */
export async function invitationState(ctx: QueryCtx | MutationCtx, application: Pick<Doc<"applications">, "_id" | "companyId">): Promise<{ all: Doc<"messages">[]; standing: Doc<"messages"> | null; last: Doc<"messages"> | null }> {
  const all = (await applicationMessages(ctx, application)).filter((message) => message.purpose === "application_invitation").sort((a, b) => a.queuedAt - b.queuedAt);
  const standing = all.find((message) => message.status !== "failed" && message.status !== "not_sent") ?? null;
  return { all, standing, last: all.at(-1) ?? null };
}

/** Whether a message about this application was flagged for a person, for example because it was forwarded. */
async function flagged(ctx: QueryCtx | MutationCtx, application: Doc<"applications">): Promise<boolean> {
  const messages = await ctx.db
    .query("sourceMessages")
    .withIndex("by_company_application", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id))
    .take(50);
  return messages.some((message) => message.flag !== undefined);
}

/** Everything that must hold for an invitation to go without a person looking first. */
export async function autoEligible(ctx: QueryCtx | MutationCtx, application: Doc<"applications">, applicant: Doc<"applicants">): Promise<{ ok: boolean; why: string }> {
  if (application.source !== "indeed" && application.source !== "ziprecruiter") return { ok: false, why: "The application did not come as a job board's own notification." };
  if (!USABLE_CONTACT.includes(application.contact.status)) return { ok: false, why: "The applicant's address is not settled." };
  if (application.contact.resolvedBy === undefined && application.contact.evidence.filter((entry) => entry.kind === "direct" || entry.kind === "relay").length !== 1) return { ok: false, why: "More than one address was found." };
  if (applicant.possibleDuplicateOf) return { ok: false, why: "This may be a person already on file." };
  if (!firstName(applicant.name)) return { ok: false, why: "The applicant's name is not clear." };
  if (await flagged(ctx, application)) return { ok: false, why: "A message about this application was flagged for review." };
  return { ok: true, why: "A job board's notification, one clear address, a clear name, and an open role." };
}

/**
 * How the application link goes. A text goes only to an applicant who agreed to be texted (applicants.smsConsent,
 * given on a form with the carrier wording); a phone number alone is not permission.
 */
export type InvitationChannels = "email" | "text" | "email_and_text";

/**
 * Sends the invitation: one link, once, by email and, where the applicant agreed to texts, by text too. The same
 * call again returns the same messages. Without `by`, it emails, and also texts when they agreed to it; when there is
 * no usable email address but they agreed to texts, the text alone goes.
 */
export async function sendInvitation(
  ctx: MutationCtx,
  applicationId: Id<"applications">,
  actor: Actor,
  options: {
    /** A person asked for it to be sent again. */
    again?: boolean;
    /** The words a person edited, or an inquiry reply that carries the link. "{link}" is where the link goes. */
    override?: { subject: string; body: string };
    /** How it goes. Default: email, plus a text when the applicant agreed to texts. */
    by?: InvitationChannels;
    /** The text's own words, with "{link}" where the link goes. Default: the standard invitation text. */
    text?: string;
  } = {},
): Promise<CarriedOut> {
  const found = await load(ctx, applicationId);
  if (!found) return { ok: false, detail: "The application no longer exists." };
  const { application, applicant, company, need } = found;
  const invitations = await invitationState(ctx, application);
  if (invitations.standing && !options.again) return { ok: true, detail: invitations.standing.status === "unconfirmed" ? "An invitation was started and never confirmed. It is not sent again without a person." : "The invitation was already sent." };
  const settings = recruiterSettings(company);
  const stages = options.again ? [...BEFORE_INVITE, ...AWAITING_FORM] : BEFORE_INVITE;
  if (!stages.includes(application.stage)) return { ok: false, detail: `The application is already ${application.stage.replace(/_/g, " ")}.` };
  const gate = await sendProblem(ctx, application, applicant, "application_invitation", settings);
  if (gate || !need) return { ok: false, detail: gate ?? "The application is not matched to a role." };

  const consented = applicant.smsConsent !== undefined;
  const by: InvitationChannels = options.by ?? (consented ? "email_and_text" : "email");
  if (by !== "email" && !consented) return { ok: false, detail: `${applicant.name ?? "The applicant"} has not agreed to be texted, so the link can only be emailed.` };
  const emailUsable = USABLE_CONTACT.includes(application.contact.status);
  if (by === "email" && !emailUsable) return { ok: false, detail: CONTACT_WORDS[application.contact.status] };
  if (options.text !== undefined && !options.text.includes("{link}")) return { ok: false, detail: "The text must include {link} where the application link goes." };
  // Both asked for, and no usable address: the text alone goes, rather than nothing.
  const sendEmail = by !== "text" && emailUsable;
  const sendText = by !== "email";

  const link = await issueApplicantLink(ctx, { application, purpose: "apply", expiresAt: Date.now() + settings.linkTtlDays * DAY, actor });
  const parts = partsFor(company, settings.fromName, applicant, need.title);
  // Every earlier attempt stays on the record. The next one is planned under its own key, so asking twice for the same attempt is still one message.
  const dedupeKey = invitations.last ? `${inviteKey(application._id)}:after:${invitations.last._id}` : inviteKey(application._id);
  const sent: Doc<"messages">[] = [];
  if (sendEmail) {
    const email = options.override ?? (await invitationWords(ctx, need, parts, application.source));
    sent.push(await queueApplicantMessage(ctx, { company, application, applicant, purpose: "application_invitation", channel: "email", subject: email.subject, body: email.body, link, dedupeKey, actor }));
  }
  if (sendText) {
    sent.push(await queueApplicantMessage(ctx, { company, application, applicant, purpose: "application_invitation", channel: "sms", body: options.text ?? invitationText(parts), link, dedupeKey: `${dedupeKey}:sms`, actor }));
  }
  const went = sent.filter((message) => message.status !== "not_sent");
  if (!went.length) {
    const problem = sent.map((message) => message.problem).filter(Boolean).join(" ") || "The invitation could not be sent.";
    await setNextAction(ctx, application, { what: `The invitation could not be sent. ${problem}`.trim(), by: "owner", dueAt: Date.now() + DAY });
    await askPerson(ctx, application, { what: "invitation", title: `Invitation not sent to ${applicant.name ?? "an applicant"}`, question: `${problem} Fix it, then send the invitation again.`, dueAt: Date.now() + DAY, completionCondition: "The invitation was sent, or the application was closed" });
    return { ok: false, detail: problem };
  }
  await settleTask(ctx, application, "invitation", "The invitation was sent.");
  await setNextAction(ctx, application, { what: "Send the application invitation", by: "recruiter", dueAt: Date.now() + DAY });
  const how = went.map((message) => (message.channel === "email" ? "handed to the email service" : "texted")).join(" and ");
  const missed = sent.find((message) => message.status === "not_sent");
  return { ok: true, detail: `The invitation to ${applicant.name ?? "the applicant"} was ${how}.${missed ? ` The ${missed.channel === "email" ? "email" : "text"} did not go: ${missed.problem ?? "it could not be sent."}` : ""}` };
}

/** Does the one next thing for an application that has not been invited yet. Safe to run again at any time. */
export async function routeApplication(ctx: MutationCtx, applicationId: Id<"applications">): Promise<void> {
  // Every way an application is made or matched to a role ends here, so its search copy is made here too.
  await syncSearch(ctx, applicationId);
  const found = await load(ctx, applicationId);
  if (!found) return;
  const { applicant, company, need } = found;
  let application = found.application;
  if (!isActive(application) || !BEFORE_INVITE.includes(application.stage) || application.withPersonSince) return;
  if ((await invitationState(ctx, application)).standing) return;
  const soon = Date.now() + DAY;
  const who = applicant.name ?? "An applicant";

  // Someone who asked about work has not applied for a role yet: the reply names the open roles (findings.ts).
  if (application.intake === "inquiry" && !need) {
    await automate(ctx, application._id);
    return;
  }

  if (!need) {
    await setNextAction(ctx, application, { what: `Match this application to a role. The notification said "${application.roleSeen ?? "no role"}".`, by: "owner", dueAt: soon });
    await askPerson(ctx, application, { what: "role", title: `Which role did ${who} apply for?`, question: `The notification named "${application.roleSeen ?? "no role"}", which matches no hiring need, or more than one. Choose the role, or close the application.`, dueAt: soon, completionCondition: "The application is matched to a role or closed" });
    return;
  }
  if (need.status !== "open") {
    await setNextAction(ctx, application, { what: `${need.title} is ${need.status}. No invitation is sent while it is.`, by: "owner", dueAt: soon });
    await askPerson(ctx, application, { what: "role", title: `${who} applied for ${need.title}, which is ${need.status}`, question: `No invitation goes out for a role that is ${need.status}. Reopen the role, move the application to another role, or close it.`, dueAt: soon, completionCondition: "The role is open again, or the application was moved or closed" });
    return;
  }
  await settleTask(ctx, application, "role", "The application is matched to an open role.");

  if (!USABLE_CONTACT.includes(application.contact.status) || application.contact.bouncedAt) {
    const words = application.contact.bouncedAt ? "The last email to this address bounced." : CONTACT_WORDS[application.contact.status];
    application = await setStage(ctx, application, "contact_needed", RECRUITER, { nextAction: { what: `${words} ${contactNextStep(application.contact.status)}`, by: "owner", dueAt: soon } });
    await askPerson(ctx, application, { what: "contact", title: `Contact needed for ${who} (${need.title})`, question: `${words} ${contactNextStep(application.contact.status)}`, dueAt: soon, completionCondition: "A usable address is recorded, or the application was closed" });
    return;
  }
  await settleTask(ctx, application, "contact", "A usable address is recorded.");
  // A usable address now: no longer waiting on one. (Before findings, the approval step moved it on.)
  if (application.stage === "contact_needed" || application.stage === "invitation_awaiting_approval") application = await setStage(ctx, application, "received", RECRUITER, { nextAction: { what: "Send the application link", by: "owner", dueAt: soon } });
  if (applicant.doNotContact) {
    await setNextAction(ctx, application, { what: "The applicant asked not to be contacted. Close the application, or record that they changed their mind.", by: "owner", dueAt: soon });
    return;
  }

  const authority = await authorityFor(ctx, company._id, SEND_INVITATION);
  if (authority.kind === "paused") {
    // Recruiter's own run may still send the link. These words are not refreshed when it ends, so they stay true either way.
    const what =
      authority.by === "run"
        ? "Check that Recruiter sent the application link, or send it yourself."
        : authority.by === "stop"
          ? "All agents are stopped. Send the application link yourself, or resume them in Settings."
          : "Recruiter is paused. Send the application link yourself, or resume Recruiter.";
    await setNextAction(ctx, application, { what, by: "owner", dueAt: soon });
    return;
  }
  // The application link is prepared as a finding (findings.ts). It goes by itself only where the Owner
  // switched automatic application links on; otherwise it waits, ready, for a person to send it.
  await automate(ctx, application._id);
}

/** A person decided an invitation proposal. */
export async function afterInvitationDecision(ctx: MutationCtx, approval: Doc<"approvals">, applicationId: Id<"applications">, decision: "approved" | "changed" | "skipped", decidedBy: Actor): Promise<CarriedOut | null> {
  const application = await ctx.db.get(applicationId);
  if (!application || application.companyId !== approval.companyId) return decision === "approved" ? { ok: false, detail: "The application no longer exists." } : null;
  if (decision === "approved") return sendInvitation(ctx, applicationId, decidedBy);
  if (!isActive(application) || application.stage !== "invitation_awaiting_approval") return null;
  if (decision === "changed") {
    await setStage(ctx, application, "received", decidedBy, { withPersonSince: Date.now(), nextAction: { what: "You changed Recruiter's invitation. Invite the applicant your way, or hand the application back to Recruiter.", by: "owner", dueAt: Date.now() + DAY } });
  } else {
    await setStage(ctx, application, "received", decidedBy, { withPersonSince: Date.now(), nextAction: { what: "You skipped the invitation. Close the application, or hand it back to Recruiter to invite later.", by: "owner", dueAt: Date.now() + DAY } });
  }
  return null;
}

/** Nobody decided in time. Nothing was sent, and the application goes back to be proposed again. */
export async function afterInvitationExpiry(ctx: MutationCtx, applicationId: Id<"applications">): Promise<void> {
  const application = await ctx.db.get(applicationId);
  if (!application || application.stage !== "invitation_awaiting_approval") return;
  await setStage(ctx, application, "received", SYSTEM, { nextAction: { what: "The invitation was not decided in time. Recruiter will ask again.", by: "owner", dueAt: Date.now() + DAY } });
  await routeApplication(ctx, applicationId);
}

// ── Reminders ────────────────────────────────────────────────────────────────────────────────────

export const followUpKey = (applicationId: Id<"applications">, attempt: number) => `followup:${applicationId}:${attempt}`;

/** Queues reminder number `attempt` if every rule still allows it. Returns why not, otherwise. */
export async function sendFollowUp(ctx: MutationCtx, applicationId: Id<"applications">, attempt: number, actor: Actor, override?: { subject: string; body: string }): Promise<CarriedOut> {
  const found = await load(ctx, applicationId);
  if (!found || !found.need) return { ok: false, detail: "The application no longer exists." };
  const { application, applicant, company, need } = found;
  const settings = recruiterSettings(company);
  if (attempt !== nextReminderAttempt(application)) return { ok: false, detail: "This reminder was already sent, or is out of turn." };
  const gate = await sendProblem(ctx, application, applicant, "application_follow_up", settings);
  if (gate) return { ok: false, detail: gate };
  const link = await liveApplicantLink(ctx, application, "apply");
  if (!link) return { ok: false, detail: "The application link has expired or was revoked." };
  const parts = partsFor(company, settings.fromName, applicant, need.title);
  // The words this application was invited under: a published workflow's, or the Playbook's. Without words a person or
  // AI wrote (`override`), a personalized reminder goes without its personal line.
  const email = override ?? designedFollowUpEmail(parts, reminderDesignFor(company, application).design);
  const message = await queueApplicantMessage(ctx, { company, application, applicant, purpose: "application_follow_up", channel: "email", subject: email.subject, body: email.body, link, dedupeKey: followUpKey(application._id, attempt), actor });
  // A text goes too only where the applicant gave permission to be texted. A phone number alone is not permission.
  if (applicant.smsConsent && message.status !== "not_sent") {
    await queueApplicantMessage(ctx, { company, application, applicant, purpose: "application_follow_up", channel: "sms", body: followUpText(parts), link, dedupeKey: `${followUpKey(application._id, attempt)}:sms`, actor });
  }
  return message.status === "not_sent" ? { ok: false, detail: message.problem ?? "The reminder could not be sent." } : { ok: true, detail: `Reminder ${attempt} was handed to the email service.` };
}

/** How many applications one step of the reminder check looks at. */
const FOLLOW_UP_PAGE = 100;
export type FollowUpPlace = { stage: Stage; cursor: string | null };

/**
 * Run on a schedule: looks at applicants who still owe the form and does what the reminder rules say. A page at a time,
 * and says where the next one starts: an application nobody closes stays "invited" for good, so reading only the first
 * few hundred would, once there were that many, leave every newer applicant of every company without a reminder.
 */
export async function followUpSweep(ctx: MutationCtx, place?: FollowUpPlace): Promise<{ applicationIds: Id<"applications">[]; next: FollowUpPlace | null }> {
  const stage = place?.stage ?? AWAITING_FORM[0];
  const page = await ctx.db
    .query("applications")
    .withIndex("by_stage_invited", (q) => q.eq("stage", stage).gt("invitedAt", 0))
    .paginate({ cursor: place?.cursor ?? null, numItems: FOLLOW_UP_PAGE });
  const after = AWAITING_FORM[AWAITING_FORM.indexOf(stage) + 1];
  const next: FollowUpPlace | null = !page.isDone ? { stage, cursor: page.continueCursor } : after ? { stage: after, cursor: null } : null;
  return { applicationIds: page.page.map((application) => application._id), next };
}

/** What the reminder rules say about each of these applicants, done. Returns for how many something was done. */
export async function followUpSome(ctx: MutationCtx, applicationIds: Id<"applications">[], now: number): Promise<number> {
  let acted = 0;
  for (const applicationId of applicationIds) {
    const found = await load(ctx, applicationId);
    if (!found) continue;
    const { application, applicant, company, need } = found;
    if (!need || !application.invitedAt) continue;
    // The company's own workflow has these reminders. Once it is finished, silence still comes to a person here.
    const own = await claimedRun(ctx, company, application._id, "application.reminders");
    if (own && OPEN_RUNS.includes(own.status)) continue;
    // On hold under the published workflow: nothing goes, and nobody is told the reminders ran out, until it is resumed.
    if (applicationOwnedBy(company, application) && workflowHeld(company, "recruiter.application_reminders")) continue;
    const settings = recruiterSettings(company);
    // The Playbook's reminder times, or the published workflow's this application was invited under.
    const hours = own ? [] : remindersFor(company, application).hours;
    const attempt = nextReminderAttempt(application);
    const gap = hours[attempt - 1];
    const link = await liveApplicantLink(ctx, application, "apply");
    const linkOpen = link !== null && applicantLinkState(link, now) === "active";

    if (gap === undefined || !linkOpen) {
      // Silence is not a rejection. When reminders run out, or the link closes, a person decides what happens.
      const lastAt = own?.endedAt ?? application.invitedAt + (hours.at(-1) ?? 0) * HOUR;
      if ((!linkOpen || now >= lastAt + 2 * DAY) && !application.withPersonSince && !application.questionSince && application.nextAction?.by !== "owner") {
        const what = linkOpen ? `No finished application after ${application.followUpsSent} reminder${application.followUpsSent === 1 ? "" : "s"}.` : "The application link has closed and the form was not finished.";
        await setNextAction(ctx, application, { what: `${what} Decide: send a new link, reach them another way, or close the application.`, by: "owner", dueAt: now + 3 * DAY });
        await askPerson(ctx, application, { what: "decision", title: `${applicant.name ?? "An applicant"} has not finished the application`, question: `${what} Not answering is not a no. Send a new link, reach them another way, or close the application.`, dueAt: now + 3 * DAY, completionCondition: "A person decided what happens to this application" });
        acted += 1;
      }
      continue;
    }
    if (now < application.invitedAt + gap * HOUR) continue;
    if (await sendProblem(ctx, application, applicant, "application_follow_up", settings)) continue;
    if (await messageByKey(ctx, company._id, followUpKey(application._id, attempt))) continue;
    // Where the published workflow has AI write part of it, that comes first; the reminder waits for the words.
    const writing = await writeReminder(ctx, application._id, now);
    if (writing) {
      if (writing === "started") acted += 1;
      continue;
    }
    // The reminder is prepared as a finding; it goes by itself only where the Owner switched reminders on.
    const result = await automate(ctx, application._id);
    if (result) acted += 1;
  }
  return acted;
}
