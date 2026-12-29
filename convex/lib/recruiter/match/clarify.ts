/**
 * Asking for what is missing, once, in one message, and taking the answers. The applicant answers the same questions
 * the application asked, on their own link, so an answer arrives in a form that can be screened without anyone retyping
 * it. A reply in an email is still only something to read: a person records what it says.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { countSends, sendsLeft } from "../../../agents/runtime/unfinished";
import { requestApproval } from "../../approvalQueue";
import { authorityFor, pausedWords, UNFINISHED } from "../../authority";
import { reportAction } from "../../controls/report";
import type { CarriedOut } from "../../dispatch/workflow";
import type { Actor } from "../../events";
import { recordEvent } from "../../events";
import { isActive, RECRUITER, setNextAction, settleTask } from "../applications";
import type { Answer } from "../schema";
import { issueApplicantLink } from "../links";
import { queueApplicantMessage } from "../outbox";
import { DAY, HOUR, recruiterSettings } from "../settings";
import { clarificationEmail, partsFor } from "../words";
import { clarification } from "./evaluate";
import { isLive, lookAgain, routeOf } from "./route";
import { syncSearch } from "./search";
import { latestEvaluation, matchOf, recordEvidence, screenByRules, type Learned } from "./store";
import type { EvidenceSource } from "./shapes";

const COLLECT = "recruiter.acknowledge_and_collect";

/** What this applicant would be asked now, or null when nothing is missing. */
export async function questionFor(ctx: QueryCtx | MutationCtx, application: Doc<"applications">): Promise<{ fields: string[]; question: string; evidenceRev: number } | null> {
  const evaluation = await latestEvaluation(ctx, application);
  const asked = evaluation ? clarification(matchOf(evaluation)) : null;
  return asked ? { ...asked, evidenceRev: evaluation!.evidenceRev } : null;
}

/** Emails one question with their own link to answer it. The same question about the same gap is one message, however often it is asked for. */
export async function sendClarification(ctx: MutationCtx, applicationId: Id<"applications">, fields: string[], question: string, actor: Actor): Promise<CarriedOut> {
  const application = await ctx.db.get(applicationId);
  const applicant = application ? await ctx.db.get(application.applicantId) : null;
  const company = application ? await ctx.db.get(application.companyId) : null;
  const need = application?.needId ? await ctx.db.get(application.needId) : null;
  if (!application || !applicant || !company || !need || !isActive(application)) return { ok: false, detail: "The application has ended." };
  // Something may have answered it between asking and approving.
  const now = await questionFor(ctx, application);
  const still = now ? fields.filter((field) => now.fields.includes(field)) : [];
  if (!now || still.length === 0) return { ok: false, detail: "They have answered this since. Nothing was sent." };
  const settings = recruiterSettings(company);
  const link = await issueApplicantLink(ctx, { application, purpose: "clarify", expiresAt: Date.now() + settings.linkTtlDays * DAY, actor, asks: still });
  const email = clarificationEmail({ ...partsFor(company, settings.fromName, applicant, need.title), question: (still.length === fields.length ? question : now.question).slice(0, 1500) });
  const message = await queueApplicantMessage(ctx, { company, application, applicant, purpose: "information_request", channel: "email", subject: email.subject, body: email.body, link, dedupeKey: `clarify:${application._id}:${now.evidenceRev}:${[...still].sort().join(",")}`, actor });
  if (message.status === "not_sent") return { ok: false, detail: message.problem ?? "The question could not be sent." };
  if (!isLive(await routeOf(ctx, application._id))) await setNextAction(ctx, application, { what: "Answer the question we emailed", by: "applicant", dueAt: Date.now() + 3 * DAY });
  return { ok: true, detail: "The question was handed to the email service, with their own link to answer it." };
}

/** Asks for everything missing: sent, put in front of a person, or refused, as the Owner's permission to write to applicants says. */
export async function askMissing(ctx: MutationCtx, application: Doc<"applications">, actor: Actor): Promise<{ outcome: "sent" | "proposed" | "refused"; detail: string }> {
  const asked = await questionFor(ctx, application);
  if (!asked) return { outcome: "refused", detail: "Nothing is missing." };
  const applicant = await ctx.db.get(application.applicantId);
  const company = (await ctx.db.get(application.companyId))!;
  if (actor.kind !== "member") {
    let authority = await authorityFor(ctx, application.companyId, COLLECT);
    // While Recruiter does this in its own runs, the older paths leave it alone. Someone on a role's hiring path is the
    // path's to ask, as the Owner approved it, and the runs leave them alone (agents/tools/recruiter.ts applicantSend).
    // It counts toward Recruiter's daily limit all the same.
    const now = Date.now();
    const ownRuns = authority.kind === "paused" && authority.by === "run" && isLive(await routeOf(ctx, application._id));
    if (ownRuns) authority = await authorityFor(ctx, application.companyId, COLLECT, now, UNFINISHED);
    if (authority.kind === "paused") return { outcome: "refused", detail: pausedWords("Recruiter", authority.by) };
    if (authority.kind !== "level" || authority.level === "off") return { outcome: "refused", detail: "Recruiter may not write to applicants." };
    if (ownRuns && authority.level !== "propose" && (await sendsLeft(ctx, application.companyId, "recruiter", now)) <= 0) return { outcome: "refused", detail: "Recruiter has sent as many messages as you allow it in a day." };
    if (authority.level === "propose") {
      const waiting = (
        await ctx.db
          .query("approvals")
          .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", application.companyId).eq("status", "pending"))
          .take(500)
      ).some((row) => row.proposal?.kind === "request_information" && row.proposal.applicationId === application._id);
      if (!waiting) {
        await requestApproval(ctx, {
          companyId: application.companyId, action: COLLECT,
          summary: `Ask ${applicant?.name ?? "an applicant"} what's missing from their application`,
          reason: `The role needs answers they left out. The question: "${asked.question.slice(0, 500)}"`,
          authorizes: `One email to ${application.contact.address ?? "the applicant"} with this question and their own link to answer it. Nothing else.`,
          ifWaiting: "Nothing is sent, and the application waits.",
          decideBy: Date.now() + recruiterSettings(company).decideWithinHours * HOUR,
          proposal: { kind: "request_information", applicationId: application._id, question: asked.question.slice(0, 1000), fields: asked.fields },
          about: { table: "applications", id: application._id },
        });
      }
      return { outcome: "proposed", detail: "The question is waiting for a person's approval." };
    }
    const sent = await sendClarification(ctx, application._id, asked.fields, asked.question, actor);
    if (sent.ok && ownRuns) await countSends(ctx, application.companyId, "recruiter", now, 1);
    if (sent.ok) await reportAction(ctx, { companyId: application.companyId, agent: "recruiter", action: COLLECT, level: authority.level, subject: { table: "applications", id: application._id }, ref: `${application._id}:${asked.evidenceRev}`, stage: "queued", kind: "clarification", data: { applicationId: application._id } });
    return { outcome: sent.ok ? "sent" : "refused", detail: sent.detail };
  }
  const sent = await sendClarification(ctx, application._id, asked.fields, asked.question, actor);
  return { outcome: sent.ok ? "sent" : "refused", detail: sent.detail };
}

/**
 * Something was learned about a submitted application: it is screened again, once, and whatever was waiting on it goes
 * on. The hiring path takes its next step; without one, the person reviewing sees what the result says now.
 */
export async function afterLearning(ctx: MutationCtx, applicationId: Id<"applications">, actor: Actor, by?: Id<"members">, reason?: string): Promise<{ standing: Doc<"matchEvaluations">["standing"] | null }> {
  const screened = await screenByRules(ctx, applicationId, { trigger: "corrected", actor, by, reason });
  await syncSearch(ctx, applicationId);
  if (!screened.ok) return { standing: null };
  const route = await routeOf(ctx, applicationId);
  if (route && isLive(route)) await lookAgain(ctx, applicationId);
  else {
    const application = (await ctx.db.get(applicationId))!;
    if (application.stage === "screening" && !application.hold && application.withPersonSince === undefined) await setNextAction(ctx, application, { what: screened.evaluation.nextStep, by: "owner", dueAt: application.nextAction?.by === "owner" && application.nextAction.dueAt ? application.nextAction.dueAt : Date.now() + 2 * DAY });
  }
  return { standing: screened.evaluation.standing };
}

/** The applicant's own answers to what they were asked again. Each is their submission, dated, beside the first one. */
export async function takeAnswers(ctx: MutationCtx, application: Doc<"applications">, link: Doc<"applicantLinks">, answers: Record<string, Answer>, actor: Actor): Promise<{ recorded: number }> {
  let recorded = 0;
  for (const key of link.asks ?? []) {
    if (answers[key] === undefined) continue;
    const learned: Learned = { kind: "answer", key, value: answers[key] };
    const done = await recordEvidence(ctx, (await ctx.db.get(application._id))!, learned, { source: "applicant_link" as EvidenceSource });
    if (done.ok) recorded += 1;
  }
  if (recorded === 0) return { recorded };
  await recordEvent(ctx, { companyId: application.companyId, type: "application.clarified", actor, subject: { table: "applications", id: application._id }, data: { answers: recorded } });
  await settleTask(ctx, application, "reply", "The applicant answered on their own link.");
  await afterLearning(ctx, application._id, RECRUITER);
  return { recorded };
}
