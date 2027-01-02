/**
 * Applicants and Screening, as a person sees and works them. Reads are for any member of the company.
 * Changes that decide something about a person (the contact to use, the role, a decision, closing,
 * removing their data) are for Owners and Managers.
 */
import { ConvexError, v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { COLUMN_IDS, moveFor } from "./lib/recruiter/board";
import { literals } from "./lib/statuses";
import { owned } from "./lib/access";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isManager, isOwner } from "./lib/roles";
import { setPermission } from "./lib/compliance/permissions";
import { grantApplicationEmail, stopContact } from "./lib/recruiter/consent";
import { applicantsByEmail, askPerson, closeApplication, currentApplicant, isActive, setNextAction, setStage, settleTask, withdrawApplication } from "./lib/recruiter/applications";
import { CONTACT_WORDS } from "./lib/recruiter/contact";
import { sendDecline } from "./lib/recruiter/decisions";
import { answerWords, completion, visibleFields } from "./lib/recruiter/form";
import { applicationFields } from "./lib/recruiter/forms";
import { startInterview } from "./lib/recruiter/interviews";
import { followUpKey, routeApplication, sendInvitation } from "./lib/recruiter/invitations";
import { messageByKey } from "./lib/messaging/outbox";
import { nextReminderAttempt, remindersFor } from "./lib/recruiter/reminderRule";
import { siteOrigin, tokenFor } from "./lib/dispatch/links";
import { applicantLinkPath, liveApplicantLink, revokeApplicationLinks } from "./lib/recruiter/links";
import { normalizePhone } from "./lib/recruiter/mail";
import { applicationMessages } from "./lib/recruiter/outbox";
import { redactApplicant } from "./lib/recruiter/retention";
import { closureReasonValidator, stageValidator, STAGES, type Stage } from "./lib/recruiter/schema";
import { latestScreening, sendInformationRequest, runScreening } from "./lib/recruiter/screening";
import { DAY } from "./lib/recruiter/settings";
import { email, optionalText, text } from "./lib/text";
import { refresh } from "./lib/recruiter/findings";
import { latestEvaluation, evidenceOf, isStale, matchingOn } from "./lib/recruiter/match/store";
import { leaveRoute, lookAgain, routeOf } from "./lib/recruiter/match/route";
import { resolveContactTo } from "./lib/recruiter/contactResolve";
import { fileStatus, fileUrl, gateOf, STATUS_WORDS } from "./lib/files/intake";

/** Recruiting area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { companyMutation, companyQuery, managerMutation, managerQuery } = areaBuilders("recruiting");

type Ctx = QueryCtx & MemberAccess;

async function row(ctx: Ctx, application: Doc<"applications">) {
  const applicant = await ctx.db.get(application.applicantId);
  const need = application.needId ? await ctx.db.get(application.needId) : null;
  return {
    applicationId: application._id,
    applicantId: application.applicantId,
    name: applicant?.name ?? null,
    role: need?.title ?? null,
    roleSeen: application.roleSeen ?? null,
    roleStatus: need?.status ?? null,
    source: application.source,
    stage: application.stage,
    appliedAt: application.appliedAt,
    contact: { status: application.contact.status, words: CONTACT_WORDS[application.contact.status], address: application.contact.address ?? null, bounced: application.contact.bouncedAt !== undefined },
    completion: { invitedAt: application.invitedAt ?? null, startedAt: application.formStartedAt ?? null, submittedAt: application.submittedAt ?? null },
    nextAction: application.nextAction ?? null,
    withPerson: application.withPersonSince !== undefined,
    waitingOnReply: application.questionSince !== undefined,
    closure: application.closure ?? null,
    detailsRemoved: application.redactedAt !== undefined,
  };
}

/** Applicants: every application, by stage, with who has the next action and when it is due. */
export const list = companyQuery({
  args: { stage: v.optional(stageValidator), needId: v.optional(v.id("hiringNeeds")) },
  handler: async (ctx, args) => {
    const out = [];
    for (const stage of args.stage ? [args.stage] : (STAGES as readonly Stage[])) {
      const rows = await ctx.db
        .query("applications")
        .withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", stage))
        .order("desc")
        .take(200);
      for (const application of rows) if (!args.needId || application.needId === args.needId) out.push(await row(ctx, application));
    }
    return out;
  },
});

/** One application with everything behind it: evidence, the form, the conversation, screening, and what is open. */
export const get = companyQuery({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const applicant = await ctx.db.get(application.applicantId);
    const need = application.needId ? await ctx.db.get(application.needId) : null;
    const session = await ctx.db.query("formSessions").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).first();
    const fields = need ? visibleFields((await applicationFields(ctx, application, need)).fields, session?.answers ?? {}).filter((field) => field.kind !== "statement") : [];
    const inbound = await ctx.db.query("sourceMessages").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).take(100);
    const outbound = await applicationMessages(ctx, application);
    const attachments = await ctx.db.query("applicantAttachments").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).take(20);
    const screening = await latestScreening(ctx, application);
    const interviews = await ctx.db.query("interviews").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).take(20);
    const offers = await ctx.db.query("hiringOffers").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).take(20);
    const handoff = await ctx.db.query("onboardingHandoffs").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).first();
    const decisions = await ctx.db.query("hiringDecisions").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).take(50);
    const evaluation = await latestEvaluation(ctx, application);
    const evaluations = await ctx.db.query("matchEvaluations").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).order("desc").take(20);
    const evidence = evaluation ? await evidenceOf(ctx, application) : [];
    const route = await routeOf(ctx, application._id);
    const people = new Map<string, string>();
    for (const id of [application.hold?.assigneeId, ...evidence.map((entry) => entry.by), ...evaluations.map((entry) => entry.by)]) if (id && !people.has(id)) people.set(id, (await ctx.db.get(id))?.name ?? "A former member");
    const conversation = [
      // What is recorded about a sent message is what the provider reported. Nothing says an applicant opened or read anything.
      ...outbound.map((message) => ({ direction: "out" as const, at: message.queuedAt, purpose: message.purpose, channel: message.channel ?? "sms", subject: message.subject ?? null, status: message.status, sentAt: message.sentAt ?? null, deliveredAt: message.deliveredAt ?? null, bouncedAt: message.bouncedAt ?? null, problem: message.problem ?? null })),
      ...inbound.map((message) => ({ direction: "in" as const, at: message.receivedAt, classification: message.classification, classifiedBy: message.classifiedBy, source: message.source ?? null, subject: message.subject ?? null, excerpt: message.excerpt ?? null, flag: message.flag ?? null, attachments: message.attachments ?? [] })),
    ].sort((a, b) => a.at - b.at);
    return {
      ...(await row(ctx, application)),
      /** Whether this company screens by rules: the guided call, holds with a day, and looking again come with it. */
      byRules: matchingOn(ctx.company),
      applicant: applicant ? { name: applicant.name ?? null, email: applicant.email ?? null, phone: applicant.phone ?? null, location: applicant.location ?? null, mayBeTexted: applicant.smsConsent !== undefined, doNotContact: applicant.doNotContact ?? null, possibleDuplicateOf: applicant.possibleDuplicateOf ?? null } : null,
      contactEvidence: application.contact.evidence,
      facts: application.facts,
      form: session ? { ...completion(fields, session.answers), savedAt: session.savedAt, submittedAt: session.submittedAt ?? null, answers: fields.map((field) => ({ key: field.key, label: field.label, answer: answerWords(session.answers[field.key], field.kind) })) } : null,
      attachments: await Promise.all(
        attachments.map(async (file) => {
          const status = await fileStatus(ctx, file.storageId);
          return { attachmentId: file._id, kind: file.kind, fileName: file.fileName, size: file.size, uploadedAt: file.uploadedAt, verified: false as const, check: status ? { status, words: STATUS_WORDS[status], usable: gateOf(status) === "ready", storageId: gateOf(status) === "unfinished" ? file.storageId : null } : null };
        }),
      ),
      conversation,
      remindersSent: application.followUpsSent,
      screening,
      /** Screening by the role's approved rules, where it has them: what stands, each earlier result, and what was learned since. */
      match: evaluation
        ? {
            // Why something was recorded or set aside is what a caller wrote down: for Owners and Managers, like the calls themselves.
            current: { ...evaluation, reason: isManager(ctx.role) ? evaluation.reason : undefined, stale: isStale(evaluation, application, session) },
            history: evaluations.map((entry) => ({ at: entry.at, rubricVersion: entry.rubricVersion, trigger: entry.trigger, low: entry.low, high: entry.high, standing: entry.standing, reason: isManager(ctx.role) ? (entry.reason ?? null) : null, by: entry.by ? (people.get(entry.by) ?? null) : null })),
            evidence: evidence.map((entry) => ({ evidenceId: entry._id, kind: entry.kind, key: entry.key, value: entry.value ?? null, outcome: entry.outcome ?? null, source: entry.source, note: isManager(ctx.role) ? (entry.note ?? null) : null, settled: entry.settled ? { stands: entry.settled.stands, reason: isManager(ctx.role) ? entry.settled.reason : null, at: entry.settled.at } : null, by: entry.by ? (people.get(entry.by) ?? null) : null, at: entry.at, replaced: entry.replacedAt !== undefined })),
          }
        : null,
      /** Where they are on the role's automatic hiring path, if they are on it. */
      route: route ? { state: route.state, what: route.what, blocker: route.blocker ?? null, who: route.who, code: route.code ?? null, paused: route.pausedAt !== undefined, checkedAt: route.checkedAt, nextCheckAt: route.nextCheckAt, policyVersion: route.policyVersion } : null,
      hold: application.hold ? { ...application.hold, assignee: people.get(application.hold.assigneeId) ?? null } : null,
      reopenedFrom: application.reopenedFrom ?? null,
      interviews,
      // Pay is the Owner's to see here as on the offers board and onboarding queue (platform review P2-034).
      offers: isOwner(ctx.role) ? offers : offers.map((offer) => ({ ...offer, terms: withoutPay(offer.terms) })),
      handoff: handoff && !isOwner(ctx.role) ? { ...handoff, terms: withoutPay(handoff.terms) } : handoff,
      decisions,
    };
  },
});

function withoutPay<Terms extends { pay: unknown }>(terms: Terms): Omit<Terms, "pay"> & { pay: null } {
  return { ...terms, pay: null };
}

/** A short-lived address for one of the applicant's files, for an Owner or Manager. */
export const attachmentUrl = managerQuery({
  args: { attachmentId: v.id("applicantAttachments") },
  handler: async (ctx, args) => fileUrl(ctx, (await owned(ctx, args.attachmentId)).storageId),
});

/** Screening: submitted applications with their criteria, evidence, gaps and recommendation. */
/** The same queue for the briefing, without loading every screening and contact. */
export const waitingForReview = companyQuery({
  args: {},
  handler: async (ctx) => {
    const waiting = await submittedApplications(ctx);
    return Promise.all(waiting.map(async application => {
      const person = await ctx.db.get(application.applicantId);
      const role = application.needId && await ctx.db.get(application.needId);
      return {
        applicationId: application._id,
        name: person?.companyId === ctx.companyId && !person.redactedAt ? person.name : null,
        role: role?.companyId === ctx.companyId ? role.title : application.roleSeen,
        at: application.submittedAt ?? application.appliedAt,
      };
    }));
  },
});

async function submittedApplications(ctx: Ctx) {
  const applications = [];
  for (const stage of ["application_submitted", "screening"] as const) {
    const rows = await ctx.db.query("applications")
      .withIndex("by_company_stage", q => q.eq("companyId", ctx.companyId).eq("stage", stage))
      .take(200);
    applications.push(...rows);
  }
  return applications;
}

export const screeningQueue = companyQuery({
  args: {},
  handler: async (ctx) => {
    const out = [];
    for (const application of await submittedApplications(ctx)) {
      out.push({ ...(await row(ctx, application)), screening: await latestScreening(ctx, application) });
    }
    return out;
  },
});

// ── A person steps in ────────────────────────────────────────────────────────────────────────────

/** Records the address to use: one of those found, or one the person looked up on the job board. */
export const resolveContact = managerMutation({
  args: { applicationId: v.id("applications"), address: v.string() },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!isActive(application)) throw userError("This application has ended.");
    await resolveContactTo(ctx, application, email(args.address, "The address"), `entered by ${ctx.member.name}`);
    return null;
  },
});

/** Matches the application to a role when the notification's wording did not. */
export const assignRole = managerMutation({
  args: { applicationId: v.id("applications"), needId: v.id("hiringNeeds") },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const need = await owned(ctx, args.needId);
    if (!isActive(application) || application.submittedAt) throw userError("The role can be changed only before the application is submitted.");
    const theirs = await ctx.db
      .query("applications")
      .withIndex("by_company_applicant", (q) => q.eq("companyId", ctx.companyId).eq("applicantId", application.applicantId))
      .take(50);
    if (theirs.some((other) => other._id !== application._id && other.needId === need._id && isActive(other))) throw userError("This person already has an open application for that role.");
    await ctx.db.patch(application._id, { needId: need._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.role_assigned", actor: byMember(ctx), subject: { table: "applications", id: application._id } });
    await settleTask(ctx, application, "role", `Matched to ${need.title}.`, byMember(ctx));
    await routeApplication(ctx, application._id);
    return null;
  },
});

/** A person takes the application over. Recruiter sends nothing by itself until it is handed back. */
export const takeOver = managerMutation({
  args: { applicationId: v.id("applications"), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!isActive(application)) throw userError("This application has ended.");
    await ctx.db.patch(application._id, { withPersonSince: Date.now(), nextAction: { what: optionalText(args.note, "The note", 300) ?? `${ctx.member.name} is handling this application.`, by: "owner", dueAt: Date.now() + 2 * DAY } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.taken_over", actor: byMember(ctx), subject: { table: "applications", id: application._id } });
    // Whatever Recruiter had prepared stops here: a person has it now.
    await refresh(ctx, application._id);
    return null;
  },
});

/**
 * A person skips one reminder for this application (All workflows). It is never sent; the next reminder keeps its own
 * time from the invitation. `attempt` is the reminder the person saw, so a reminder that went meanwhile is not skipped
 * by mistake. The last reminder can't be skipped: a person takes the application over instead.
 */
export const skipReminder = managerMutation({
  args: { applicationId: v.id("applications"), attempt: v.number() },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!isActive(application) || application.submittedAt || !application.invitedAt) throw userError("This application isn't waiting on the form, so there is no reminder to skip.");
    if (application.withPersonSince) throw userError("You have this application, so Recruiter sends no reminders until you hand it back.");
    const attempt = nextReminderAttempt(application);
    if (args.attempt !== attempt) throw userError("That reminder was already sent or skipped. Look again.");
    const company = (await ctx.db.get(application.companyId))!;
    const { hours } = remindersFor(company, application);
    if (attempt > hours.length) throw userError("No reminder is left to skip.");
    if (attempt === hours.length) throw userError("This is the last reminder, so there is nothing to skip to. Take the application over instead.");
    // A reminder already handed to the email service can't be skipped.
    if (await messageByKey(ctx, company._id, followUpKey(application._id, attempt))) throw userError("That reminder is already on its way.");
    await ctx.db.patch(application._id, { remindersSkipped: (application.remindersSkipped ?? 0) + 1 });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.reminder_skipped", actor: byMember(ctx), subject: { table: "applications", id: application._id }, data: { attempt, ...(application.reminderRule ? { ruleRevision: application.reminderRule.revision } : {}) } });
    // The prepared reminder is replaced by the next one, due at its own time.
    await refresh(ctx, application._id);
    return { nextAttempt: attempt + 1, nextDueAt: application.invitedAt + hours[attempt] * 60 * 60 * 1000 };
  },
});

export const handBack = managerMutation({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!isActive(application)) throw userError("This application has ended.");
    await ctx.db.patch(application._id, { withPersonSince: undefined });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.handed_back", actor: byMember(ctx), subject: { table: "applications", id: application._id } });
    await routeApplication(ctx, application._id);
    await lookAgain(ctx, application._id);
    return null;
  },
});

/**
 * A person adds an application themselves: someone who walked in, phoned, or applied on a job board whose
 * notification had no usable address. It then goes through the same steps as any other.
 */
async function addApplication(ctx: MutationCtx & MemberAccess, need: Doc<"hiringNeeds">, input: { name?: string; email: string; phone?: string }): Promise<Id<"applications">> {
  const address = email(input.email, "The applicant's email");
  const name = input.name?.trim() ? text(input.name, "The applicant's name", 80) : undefined;
  const phone = normalizePhone(input.phone) ?? undefined;
  const where = `entered by ${ctx.member.name}`;
  let applicant = await currentApplicant(ctx, await applicantsByEmail(ctx, ctx.companyId, address), need._id);
  if (applicant) {
    const theirs = await ctx.db
      .query("applications")
      .withIndex("by_company_applicant", (q) => q.eq("companyId", ctx.companyId).eq("applicantId", applicant!._id))
      .take(50);
    if (theirs.some((other) => other.needId === need._id && isActive(other))) throw userError("This person already has an open application for that role.");
  } else {
    const applicantId = await ctx.db.insert("applicants", { companyId: ctx.companyId, name, email: address, phone, createdAt: Date.now() });
    applicant = (await ctx.db.get(applicantId))!;
  }
  const applicationId = await ctx.db.insert("applications", {
    companyId: ctx.companyId,
    applicantId: applicant._id,
    needId: need._id,
    roleSeen: need.title,
    source: "manual",
    appliedAt: Date.now(),
    stage: "received",
    contact: { status: "direct", address, evidence: [{ address, kind: "direct", where }], resolvedBy: ctx.member._id },
    facts: [...(name ? [{ field: "name", value: name, from: "owner" as const, where }] : []), ...(phone ? [{ field: "phone", value: phone, from: "owner" as const, where }] : [])],
    followUpsSent: 0,
    createdAt: Date.now(),
  });
  await grantApplicationEmail(ctx, (await ctx.db.get(applicationId))!, need.title, byMember(ctx));
  await recordEvent(ctx, { companyId: ctx.companyId, type: "application.received", actor: byMember(ctx), subject: { table: "applications", id: applicationId }, data: { source: "manual", contact: "direct", matchedRole: true } });
  return applicationId;
}

export const addManually = managerMutation({
  args: { needId: v.id("hiringNeeds"), name: v.string(), email: v.string(), phone: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const need = await owned(ctx, args.needId);
    text(args.name, "The applicant's name", 80);
    const applicationId = await addApplication(ctx, need, args);
    await routeApplication(ctx, applicationId);
    return applicationId;
  },
});

const MAX_RECIPIENTS = 50;

/**
 * A person sends the role's application to people by email: each gets their own private link. Choosing
 * Send is the approval; every sending check still applies, and someone already applying is skipped.
 */
export const sendApplication = managerMutation({
  args: { needId: v.id("hiringNeeds"), recipients: v.array(v.object({ email: v.string(), name: v.optional(v.string()) })) },
  handler: async (ctx, args) => {
    const need = await owned(ctx, args.needId);
    if (need.status !== "open") throw userError(`${need.title} is ${need.status}. Open the role before sending its application.`);
    if (args.recipients.length === 0) throw userError("Add at least one email address.");
    if (args.recipients.length > MAX_RECIPIENTS) throw userError(`Send to at most ${MAX_RECIPIENTS} people at a time.`);
    const seen = new Set<string>();
    const results: { email: string; outcome: "sent" | "skipped" | "failed"; detail: string }[] = [];
    for (const recipient of args.recipients) {
      const address = recipient.email.trim().toLowerCase();
      if (seen.has(address)) continue;
      seen.add(address);
      try {
        const applicationId = await addApplication(ctx, need, recipient);
        const sent = await sendInvitation(ctx, applicationId, byMember(ctx));
        if (!sent.ok) {
          await setNextAction(ctx, (await ctx.db.get(applicationId))!, { what: `The application link was not sent. ${sent.detail}`, by: "owner", dueAt: Date.now() + DAY });
          results.push({ email: address, outcome: "failed", detail: sent.detail });
          continue;
        }
        await refresh(ctx, applicationId);
        results.push({ email: address, outcome: "sent", detail: "Sent." });
      } catch (error) {
        results.push({ email: address || recipient.email, outcome: "skipped", detail: messageOf(error) });
      }
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.sent_in_bulk", actor: byMember(ctx), subject: { table: "hiringNeeds", id: need._id }, data: { sent: results.filter((row) => row.outcome === "sent").length, skipped: results.filter((row) => row.outcome !== "sent").length } });
    return results;
  },
});

function messageOf(error: unknown): string {
  if (error instanceof ConvexError) {
    const data = error.data as { message?: unknown } | undefined;
    if (data && typeof data.message === "string") return data.message;
  }
  return "This address could not be added.";
}

/**
 * Shows a live applicant link's address to a manager so they can pass it on by hand. The reveal is
 * recorded. The address is returned to this caller only and written nowhere.
 */
export const revealLink = managerMutation({
  args: { applicationId: v.id("applications"), purpose: v.union(v.literal("apply"), v.literal("interview"), v.literal("hiring-offer")) },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const link = await liveApplicantLink(ctx, application, args.purpose);
    const token = link ? await tokenFor(link) : null;
    if (!link || !token) throw userError("There is no active link of that kind for this application.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "applicant_link.revealed", actor: byMember(ctx), subject: { table: "applicantLinks", id: link._id }, data: { purpose: link.purpose, applicationId: application._id } });
    return { url: `${siteOrigin()}${applicantLinkPath(link.purpose, token)}`, expiresAt: link.expiresAt };
  },
});

/**
 * A person sends the invitation again with a fresh link: after a link expired, or when it is not known
 * whether the first one went. The old link stops working.
 */
async function sendNewLink(ctx: MutationCtx & MemberAccess, application: Doc<"applications">) {
  if (!isActive(application) || application.submittedAt) throw userError("This application is not waiting on the form.");
  await revokeApplicationLinks(ctx, application, `${ctx.member.name} sent a new link.`, byMember(ctx), "apply");
  const sent = await sendInvitation(ctx, application._id, byMember(ctx), { again: true });
  if (!sent.ok) throw userError(sent.detail);
  // The new link starts the reminders again, under the times that apply now.
  await ctx.db.patch(application._id, { followUpsSent: 0, remindersSkipped: undefined, invitedAt: undefined, reminderRule: undefined });
  await settleTask(ctx, application, "decision", `${ctx.member.name} sent a new link.`, byMember(ctx));
  await settleTask(ctx, application, "delivery", `${ctx.member.name} sent the invitation again.`, byMember(ctx));
  await refresh(ctx, application._id);
}

export const inviteAgain = managerMutation({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    await sendNewLink(ctx, await owned(ctx, args.applicationId));
    return null;
  },
});

/** The applicant's message was answered. Reminders may start again. */
export const markReplyAnswered = companyMutation({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!application.questionSince) return null;
    await ctx.db.patch(application._id, { questionSince: undefined, nextAction: application.submittedAt ? application.nextAction : { what: "Complete the application form", by: "applicant" } });
    await settleTask(ctx, application, "reply", `${ctx.member.name} answered the applicant.`, byMember(ctx));
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.reply_answered", actor: byMember(ctx), subject: { table: "applications", id: application._id } });
    await refresh(ctx, application._id);
    await lookAgain(ctx, application._id);
    return null;
  },
});

/**
 * A person asks the applicant something, in their own words. Typing the question and choosing Ask is the
 * authorization: it is sent as theirs, with every sending check, and does not go to an approval queue.
 */
export const askApplicant = managerMutation({
  args: { applicationId: v.id("applications"), question: v.string() },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!isActive(application)) throw userError("This application has ended.");
    const sent = await sendInformationRequest(ctx, application._id, text(args.question, "The question", 1000), byMember(ctx));
    return { outcome: sent.ok ? ("sent" as const) : ("refused" as const), detail: sent.detail };
  },
});

export const rescreen = managerMutation({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const screeningId = await runScreening(ctx, application._id);
    if (!screeningId) throw userError("Screening runs on a submitted application that is still being reviewed.");
    return screeningId;
  },
});

/**
 * A person's decision after reviewing an applicant. Interview: Recruiter starts coordinating one. Offer:
 * the application waits for an offer to be drafted and approved. Hold: it waits for you. Reject: it is
 * closed for the reason you give, and the applicant is told only if you say so.
 */
type HoldArgs = { dueAt?: number; missing?: string; assigneeId?: Id<"members">; waitlist?: { scope: "role" | "capacity" | "area"; area?: string; mayReconnect: boolean } };
type DecisionArgs = { decision: "interview" | "hold" | "offer" | "reject"; reason?: string; rejectReason?: "requirement_not_met" | "not_selected" | "no_response" | "other"; tellApplicant?: boolean; hold?: HoldArgs };

const holdArgs = v.object({
  /** When to look again. Seven days from now when left out. */
  dueAt: v.optional(v.number()),
  /** Exactly what they or you still owe, for example "Sunday hours". */
  missing: v.optional(v.string()),
  assigneeId: v.optional(v.id("members")),
  /** A place for later rather than a question now. `mayReconnect`: they said you may get back in touch. */
  waitlist: v.optional(v.object({ scope: v.union(v.literal("role"), v.literal("capacity"), v.literal("area")), area: v.optional(v.string()), mayReconnect: v.boolean() })),
});

export const decide = managerMutation({
  args: {
    applicationId: v.id("applications"),
    decision: v.union(v.literal("interview"), v.literal("hold"), v.literal("offer"), v.literal("reject")),
    reason: v.optional(v.string()),
    rejectReason: v.optional(v.union(v.literal("requirement_not_met"), v.literal("not_selected"), v.literal("no_response"), v.literal("other"))),
    tellApplicant: v.optional(v.boolean()),
    hold: v.optional(holdArgs),
  },
  handler: async (ctx, args) => decideOn(ctx, await owned(ctx, args.applicationId), args),
});

export async function decideOn(ctx: MutationCtx & MemberAccess, application: Doc<"applications">, args: DecisionArgs): Promise<null> {
  {
    const reviewable: Stage[] = ["screening", "interview", "decision_pending"];
    if (!reviewable.includes(application.stage)) throw userError("A decision is made on an application that has been submitted and screened.");
    const reason = optionalText(args.reason, "The reason", 2000);
    if ((args.decision === "reject" || args.decision === "hold") && !reason) throw userError("Give the reason, so the record shows why.");
    const actor = byMember(ctx);
    const screening = await latestScreening(ctx, application);
    await ctx.db.insert("hiringDecisions", { companyId: ctx.companyId, applicationId: application._id, decision: args.decision, reason, screeningId: screening?._id, decidedBy: ctx.member._id, at: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: `application.decided_${args.decision}`, actor, subject: { table: "applications", id: application._id } });
    await settleTask(ctx, application, "review", `${ctx.member.name} decided: ${args.decision}.`, actor);
    await settleTask(ctx, application, "decision", `${ctx.member.name} decided: ${args.decision}.`, actor);
    // A person decided, so the role's automatic path is done with this one. An offer made by hand goes on to the same
    // onboarding, so there the path only waits (lib/recruiter/match/route.ts).
    if (args.decision !== "offer") await leaveRoute(ctx, application, `${ctx.member.name} decided: ${args.decision}.`);
    if (args.decision !== "hold" && application.hold) await ctx.db.patch(application._id, { hold: undefined });

    if (args.decision === "reject") {
      await closeApplication(ctx, application, args.rejectReason ?? "not_selected", actor, { note: reason, by: ctx.member._id });
      if (args.tellApplicant) await sendDecline(ctx, application, actor);
      return null;
    }
    if (args.decision === "hold") {
      const input = args.hold ?? {};
      const now = Date.now();
      const dueAt = input.dueAt ?? now + 7 * DAY;
      if (!Number.isFinite(dueAt) || dueAt <= now || dueAt > now + 366 * DAY) throw userError("Choose a day in the next year to look at this again.");
      const assignee = input.assigneeId ? await owned(ctx, input.assigneeId) : ctx.member;
      if (assignee.status !== "active") throw userError("That person is not an active member.");
      const missing = optionalText(input.missing, "What is missing", 300);
      const area = optionalText(input.waitlist?.area, "The area", 80);
      if (input.waitlist?.scope === "area" && !area) throw userError("Name the area they are waiting for.");
      await ctx.db.patch(application._id, {
        hold: { kind: input.waitlist ? "waitlist" : "hold", reason: reason!, ...(missing ? { missing } : {}), dueAt, assigneeId: assignee._id, ...(input.waitlist ? { scope: input.waitlist.scope, mayReconnect: input.waitlist.mayReconnect, ...(area ? { area } : {}) } : {}), by: ctx.member._id, at: now },
      });
      const who = assignee._id === ctx.member._id ? "" : ` ${assignee.name} looks at it then.`;
      await setNextAction(ctx, (await ctx.db.get(application._id))!, { what: input.waitlist ? `On the waitlist: ${reason}` : `On hold: ${reason}${missing ? ` Waiting for: ${missing}.` : ""}${who}`, by: "owner", dueAt });
      return null;
    }
    if (args.decision === "interview") {
      const staged = application.stage === "interview" ? application : await setStage(ctx, application, "interview", actor, { nextAction: { what: "Arrange the interview", by: "recruiter", dueAt: Date.now() + 2 * DAY } });
      await startInterview(ctx, staged, actor);
      return null;
    }
    const dueAt = Date.now() + 2 * DAY;
    const staged = application.stage === "decision_pending" ? application : await setStage(ctx, application, "decision_pending", actor, { nextAction: undefined });
    await setNextAction(ctx, staged, { what: "Draft the offer from the role's approved terms, then approve sending it", by: "owner", dueAt });
    await askPerson(ctx, staged, { what: "decision", title: "Draft and approve the offer", question: "You decided to make an offer. Draft it from the role's approved terms; it is sent only after you approve it.", dueAt, completionCondition: "The offer was sent, or the decision was changed", actor });
    return null;
  }
}

/** Takes someone off hold or the waitlist, for a person to look at again. Nothing is sent. */
export const releaseHold = managerMutation({
  args: { applicationId: v.id("applications"), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (!application.hold) return null;
    if (!isActive(application)) throw userError("This application has ended.");
    const note = optionalText(args.note, "The note", 300);
    await ctx.db.patch(application._id, { hold: undefined });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.hold_released", actor: byMember(ctx), subject: { table: "applications", id: application._id }, data: { was: application.hold.kind } });
    await setNextAction(ctx, (await ctx.db.get(application._id))!, { what: note ?? "Off hold. Decide the next step", by: "owner", dueAt: Date.now() + 2 * DAY });
    return null;
  },
});

/**
 * Looks at a closed application again, as a new one that names it. The earlier application, its decision and its reason
 * stay exactly as they were, and none of its links open again. Never for someone who withdrew, asked not to be
 * contacted, or whose details were removed: only they can start again.
 */
export const reopen = managerMutation({
  args: { applicationId: v.id("applications"), reason: v.string() },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const applicant = await ctx.db.get(application.applicantId);
    const need = application.needId ? await ctx.db.get(application.needId) : null;
    const reason = text(args.reason, "The reason", 500);
    if (application.redactedAt || !applicant || applicant.redactedAt) throw userError("This applicant's details were removed, so there is nothing to look at again.");
    if (application.stage === "withdrawn") throw userError("They withdrew. If they want to apply again, send them the role's application link.");
    if (application.stage !== "closed") throw userError("Only a closed application can be looked at again.");
    if (application.closure?.reason === "hired") throw userError("They were hired. Their worker record is in Cleaners.");
    if (applicant.doNotContact) throw userError("They asked not to be contacted. Record that they changed their mind first, if they did.");
    if (!need || need.status === "closed") throw userError("That role is closed. Open it, or add them to another role.");
    const theirs = await ctx.db.query("applications").withIndex("by_company_applicant", (q) => q.eq("companyId", ctx.companyId).eq("applicantId", applicant._id)).take(50);
    const open = theirs.find((other) => other.needId === need._id && isActive(other));
    if (open) return { applicationId: open._id, already: true };
    const now = Date.now();
    const session = await ctx.db.query("formSessions").withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id)).first();
    const newId = await ctx.db.insert("applications", {
      companyId: ctx.companyId, applicantId: applicant._id, needId: need._id, roleSeen: application.roleSeen, source: application.source, appliedAt: now,
      stage: session?.submittedAt ? "application_submitted" : "received",
      contact: application.contact, facts: application.facts, reopenedFrom: application._id, followUpsSent: 0,
      ...(session?.submittedAt ? { formStartedAt: session.startedAt, submittedAt: session.submittedAt } : {}),
      createdAt: now,
    });
    // What they submitted comes along as they submitted it, on the same form and rules.
    if (session?.submittedAt) await ctx.db.insert("formSessions", { companyId: ctx.companyId, applicationId: newId, answers: session.answers, ...(session.form ? { form: session.form } : {}), ...(session.rubric !== undefined ? { rubric: session.rubric } : {}), startedAt: session.startedAt, savedAt: now, submittedAt: session.submittedAt });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.reopened", actor: byMember(ctx), subject: { table: "applications", id: newId }, data: { from: application._id, reason } });
    if (session?.submittedAt) await runScreening(ctx, newId);
    else await routeApplication(ctx, newId);
    return { applicationId: newId, already: false };
  },
});

/**
 * A card moved on the pipeline board (lib/recruiter/board.ts). Each move is the same as its button: the
 * link, a decision or closing, with the same checks. A move the board doesn't allow is refused here too.
 */
export const move = managerMutation({
  args: {
    applicationId: v.id("applications"),
    to: literals(COLUMN_IDS),
    reason: v.optional(v.string()),
    closure: v.optional(closureReasonValidator),
    note: v.optional(v.string()),
    tellApplicant: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const plan = moveFor(application.stage, args.to);
    if (!plan) throw userError("An application can't be moved there from where it is.");
    const actor = byMember(ctx);
    switch (plan.move) {
      case "invite": {
        const sent = await sendInvitation(ctx, application._id, actor);
        if (!sent.ok) throw userError(sent.detail);
        await settleTask(ctx, application, "invitation", `${ctx.member.name} sent the application link.`, actor);
        await refresh(ctx, application._id);
        return { detail: sent.detail };
      }
      case "invite_again":
        await sendNewLink(ctx, application);
        return { detail: "A new application link was sent." };
      case "interview":
        await decideOn(ctx, application, { decision: "interview" });
        return { detail: "Recruiter is arranging the interview." };
      case "offer":
        await decideOn(ctx, application, { decision: "offer" });
        return { detail: "Draft the offer from the role's approved terms, then approve sending it." };
      case "hold": {
        await decideOn(ctx, application, { decision: "hold", reason: args.reason });
        const fresh = (await ctx.db.get(application._id))!;
        if (fresh.stage !== "decision_pending") await setStage(ctx, fresh, "decision_pending", actor, { nextAction: fresh.nextAction });
        return { detail: "Held for a decision." };
      }
      case "close": {
        if (!args.closure) throw userError("Choose why the application is closing.");
        if (args.closure === "hired") throw userError("An application is closed as hired by completing its onboarding handoff.");
        await closeApplication(ctx, application, args.closure, actor, { note: optionalText(args.note, "The note", 2000), by: ctx.member._id });
        if (args.tellApplicant) await sendDecline(ctx, application, actor);
        await settleTask(ctx, application, "review", `${ctx.member.name} closed the application.`, actor);
        await settleTask(ctx, application, "decision", `${ctx.member.name} closed the application.`, actor);
        return { detail: args.tellApplicant ? "Closed, and the applicant is being told." : "Closed." };
      }
    }
  },
});

/** Ends an application for a stated reason without contacting the applicant. */
export const close = managerMutation({
  args: { applicationId: v.id("applications"), reason: closureReasonValidator, note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    if (args.reason === "hired") throw userError("An application is closed as hired by completing its onboarding handoff.");
    await closeApplication(ctx, application, args.reason, byMember(ctx), { note: optionalText(args.note, "The note", 2000), by: ctx.member._id });
    return null;
  },
});

/** The applicant told someone they are withdrawing. */
export const recordWithdrawal = managerMutation({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    await withdrawApplication(ctx, await owned(ctx, args.applicationId), byMember(ctx), `recorded by ${ctx.member.name}`);
    return null;
  },
});

/** The person asked not to be contacted, or changed their mind. */
export const setDoNotContact = managerMutation({
  args: { applicantId: v.id("applicants"), doNotContact: v.boolean(), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const applicant = await owned(ctx, args.applicantId);
    const reason = optionalText(args.reason, "The reason", 300) ?? `Recorded by ${ctx.member.name}.`;
    const recordedBy = { kind: "member" as const, memberId: ctx.member._id };
    if (args.doNotContact) await stopContact(ctx, applicant, reason, { source: "staff", evidence: reason, recordedBy }, byMember(ctx));
    else await ctx.db.patch(applicant._id, { doNotContact: undefined });
    // The person said they may be contacted again: email about their application. Texting needs their own tick again.
    if (!args.doNotContact) await setPermission(ctx, { companyId: ctx.companyId, recipient: { kind: "applicant", id: applicant._id }, channel: "email", category: "recruiting", status: "granted", source: "staff", evidence: reason, recordedBy, at: Date.now(), actor: byMember(ctx) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.doNotContact ? "applicant.do_not_contact" : "applicant.contact_allowed", actor: byMember(ctx), subject: { table: "applicants", id: applicant._id } });
    return null;
  },
});

/** A deletion request: removes everything personal about this applicant now. */
export const removeApplicantData = managerMutation({
  args: { applicantId: v.id("applicants") },
  handler: async (ctx, args) => {
    const applicant = await owned(ctx, args.applicantId);
    const done = await redactApplicant(ctx, applicant._id, byMember(ctx));
    if (!done.ok) throw userError(done.why ?? "This applicant's details could not be removed.");
    return null;
  },
});
