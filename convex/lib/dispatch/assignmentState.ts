/**
 * The only place an assignment changes status. Ending one always closes its links, so a cleaner who is
 * no longer on a job cannot open it. Accepting is one transaction that checks the job's remaining places
 * and the cleaner's own commitments again at that moment: two cleaners answering at once cannot both
 * take the last place, because the second one reads the first one's acceptance.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { atSiteClock } from "../commercial/facilities";
import { overlaps } from "../availability";
import { recordEvent, type Actor } from "../events";
import { queueMessage } from "../messaging/outbox";
import { assertChange, ASSIGNMENT_CHANGES, type AssignmentStatus, type EndCause } from "../statuses";
import { jobCoverageRequests, settleCoverage } from "./coverage";
import { requiredCrew, staffing } from "./crew";
import { emailAssignment } from "../notices/crew";
import { clientVacated } from "../notices/dayOf";
import { sendChecklistLink } from "./focusLinks";
import { calendarEventsAround, cleanerEvents, exceptionsAround, heldSpans, jobAssignments, jobberAround, jobFacts, standingProblem } from "./facts";
import { cleanerJobberSpans } from "../jobber/busy";
import { issueLink, revokeAssignmentLinks } from "./links";
import { dispatchPolicy } from "./policy";
import { endPrompts } from "./prompts";
import { forVisit } from "./residential";
import { confirmedSms, endedSms, withdrawnSms } from "./sms";
import { coverJob } from "./workflow";

const HOUR = 60 * 60 * 1000;

export async function endAssignment(
  ctx: MutationCtx,
  assignment: Doc<"assignments">,
  to: AssignmentStatus,
  actor: Actor,
  extra: { endReason?: string; endCause?: EndCause; data?: Record<string, string> } = {},
) {
  assertChange(ASSIGNMENT_CHANGES, assignment.status, to, "assignment");
  const answered = to === "accepted" || to === "declined";
  const via = extra.data?.via === "link" ? "link" : extra.data?.via === "text" ? "text" : extra.data?.via === "my_work" ? "my_work" : actor.kind === "member" ? "office" : undefined;
  await ctx.db.patch(assignment._id, {
    status: to,
    ...(answered ? { respondedAt: Date.now(), ...(via ? { answeredVia: via } : {}) } : {}),
    ...(extra.endReason ? { endReason: extra.endReason } : {}),
    ...(extra.endCause ? { endCause: extra.endCause } : {}),
  });
  await recordEvent(ctx, {
    companyId: assignment.companyId,
    type: `assignment.${to}`,
    actor,
    subject: { table: "assignments", id: assignment._id },
    data: { from: assignment.status, jobId: assignment.jobId, cleanerId: assignment.cleanerId, ...extra.data },
  });
  if (assignment.status === "accepted") {
    await endPrompts(ctx, assignment, extra.endCause);
    // A visit that moved or was cancelled is its own news to the client (lib/notices/visitChange.ts).
    if (to === "cancelled" && extra.endCause !== "job_moved" && extra.endCause !== "job_cancelled") await clientVacated(ctx, assignment);
  }
  // The offer is answered either way, so its link is done. Anything but an acceptance closes the job link too.
  await revokeAssignmentLinks(ctx, assignment, to === "accepted" ? "The offer was answered." : extra.endReason ?? `The assignment is ${to}.`, actor, to === "accepted" ? "offer" : undefined);
}

/**
 * Whether an offer ever reached its cleaner: a text about it went, or nobody knows that it didn't. An offer whose text was
 * refused, failed or is still waiting is one they have never heard of, so ending it needs no word to them.
 */
export async function offerReached(ctx: Pick<MutationCtx, "db">, offer: Pick<Doc<"assignments">, "_id" | "companyId">): Promise<boolean> {
  const texts = await ctx.db
    .query("messages")
    .withIndex("by_company_assignment", (q) => q.eq("companyId", offer.companyId).eq("assignmentId", offer._id))
    .take(20);
  return texts.some((row) => row.status === "sending" || row.status === "sent" || row.status === "delivered" || row.status === "unconfirmed");
}

/**
 * Tells a cleaner, once, that their place on a visit or their open offer for it ended because of something on the
 * office's side (a cancellation, a person taking them off). Without it a confirmed cleaner's link closes silently and
 * they go to the house (platform review P2-020). Pass the assignment as it was before it ended. An offer whose text
 * never reached them is ended without a word, and so is a visit that is already over.
 */
export async function tellCleanerEnded(ctx: MutationCtx, before: Doc<"assignments">, actor: Actor): Promise<void> {
  if (before.status !== "accepted" && before.status !== "offered") return;
  const [job, company, cleaner] = await Promise.all([ctx.db.get(before.jobId), ctx.db.get(before.companyId), ctx.db.get(before.cleanerId)]);
  if (!job || !company || !cleaner?.phone || job.endsAt <= Date.now()) return;
  const accepted = before.status === "accepted";
  if (!accepted && !(await offerReached(ctx, before))) return;
  await queueMessage(ctx, {
    companyId: job.companyId,
    purpose: accepted ? "assignment_ended" : "offer_withdrawn",
    cleaner,
    jobId: job._id,
    assignmentId: before._id,
    body: accepted ? endedSms({ company: await atSiteClock(ctx, company, job), job }) : withdrawnSms({ company: await atSiteClock(ctx, company, job), job }),
    dedupeKey: `${accepted ? "ended" : "withdrawn"}:${before._id}`,
    actor,
  });
}

export type AnswerResult =
  | { status: "accepted"; jobLinkId: Id<"actionLinks"> | null }
  | { status: "declined" }
  | { status: "expired" }
  | { status: "refused"; code: "not_open" | "job_closed" | "filled" | "conflict" | "not_ready"; message: string };

/**
 * The cleaner's answer to an offer, however it arrived. Nothing is trusted from when the offer was
 * made: the deadline, the job, its remaining places and the cleaner's standing and commitments are all
 * read again here.
 */
export async function answerOffer(ctx: MutationCtx, assignment: Doc<"assignments">, answer: "accepted" | "declined", actor: Actor, data: Record<string, string> = {}): Promise<AnswerResult> {
  if (assignment.status !== "offered") return { status: "refused", code: "not_open", message: `This offer is ${assignment.status}, so it can no longer be answered.` };
  // An answer after the deadline does not count. The offer is recorded as expired and the caller is told.
  if (Date.now() > assignment.respondBy) {
    await endAssignment(ctx, assignment, "expired", actor, { endReason: "The response deadline passed." });
    await coverJob(ctx, assignment.jobId);
    return { status: "expired" };
  }
  if (answer === "declined") {
    await endAssignment(ctx, assignment, "declined", actor, { data });
    await coverJob(ctx, assignment.jobId);
    return { status: "declined" };
  }

  const job = await ctx.db.get(assignment.jobId);
  const own = await ctx.db.get(assignment.companyId);
  const company = own && job ? await forVisit(ctx, own, job) : null;
  const cleaner = await ctx.db.get(assignment.cleanerId);
  // A place still open on a visit that has started (the rest of the crew checked in) can still be taken until the
  // visit would end (platform review P2-024).
  const open = job?.status === "scheduled" || (job?.status === "in_progress" && Date.now() < job.endsAt);
  if (!job || !company || !cleaner || !open) return { status: "refused", code: "job_closed", message: "This job is no longer scheduled." };
  const all = await jobAssignments(ctx, job);
  const before = staffing(job, all);
  if (before.open === 0) {
    return { status: "refused", code: "filled", message: requiredCrew(job) === 1 ? "Another cleaner has already accepted this job." : "This job already has every cleaner it needs." };
  }
  if (cleaner.status !== "ready") return { status: "refused", code: "not_ready", message: "This cleaner is not marked ready for work, so the offer cannot be accepted." };
  // What was true when the offer went out is read again: a document that lapsed, a requirement applied since, or
  // a subcontractor relationship that ended stops the acceptance, never a job they already have.
  const standing = await standingProblem(ctx, job, cleaner);
  if (standing) return { status: "refused", code: "not_ready", message: `This cleaner ${standing}, so the offer cannot be accepted.` };
  // The skills the visit and its building need now: one may have been added, or taken off the cleaner, since the offer.
  const missing = (await jobFacts(ctx, company, job)).requiredSkills.filter((skill) => !cleaner.skills.includes(skill));
  if (missing.length) return { status: "refused", code: "not_ready", message: `This cleaner does not have a skill this job needs (${missing.join(", ")}), so the offer cannot be accepted.` };
  const span = { startsAt: job.startsAt, endsAt: job.endsAt };
  const committed = await heldSpans(ctx, job.companyId, cleaner._id, job._id, span, ["accepted"]);
  if (committed.some((other) => overlaps(other, span))) {
    return { status: "refused", code: "conflict", message: "This cleaner has already accepted another job at that time." };
  }
  const timeOff = await ctx.db
    .query("timeOff")
    .withIndex("by_company_cleaner_end", (q) => q.eq("companyId", job.companyId).eq("cleanerId", cleaner._id).gt("endsAt", job.startsAt))
    .take(200);
  if (timeOff.some((off) => overlaps(off, span))) return { status: "refused", code: "conflict", message: "This cleaner has time off then." };
  // A date they said since that they cannot work, and Calendar's own events, are read again too (platform review
  // P2-041, P2-042: an offer accepted after either went through).
  if ((await exceptionsAround(ctx, job, cleaner._id, company.timezone)).off.some((off) => overlaps(off, span))) {
    return { status: "refused", code: "conflict", message: "This cleaner said they cannot work that day." };
  }
  if (cleanerEvents(await calendarEventsAround(ctx, job), cleaner._id).some((row) => overlaps(row, span))) {
    return { status: "refused", code: "conflict", message: "This cleaner is booked into something else on the Calendar then." };
  }
  // A visit Jobber has them on, read again too: a cleaner is never booked in both systems.
  if (cleanerJobberSpans(await jobberAround(ctx, job), cleaner._id).some((row) => overlaps(row, span))) {
    return { status: "refused", code: "conflict", message: "This cleaner is on a visit in Jobber then." };
  }

  // A lead who was offered support, or the other way round, keeps what they were offered unless a lead is already on the job.
  const hasLead = all.some((row) => row.status === "accepted" && row.role === "lead");
  const role = hasLead ? "support" : (assignment.role ?? "lead");
  if (role !== assignment.role) await ctx.db.patch(assignment._id, { role });
  await endAssignment(ctx, assignment, "accepted", actor, { data });

  // The last place is taken, so every other open offer for the job is withdrawn and its link closed.
  if (before.open === 1) await withdrawOpenOffers(ctx, company, job, all.filter((row) => row._id !== assignment._id), actor, "Another cleaner accepted the job.");
  if (assignment.coverageRequestId) {
    const request = (await jobCoverageRequests(ctx, job)).find((row) => row._id === assignment.coverageRequestId);
    if (request) await settleCoverage(ctx, request, "filled", actor, { filledByAssignmentId: assignment._id });
  }

  // The job link is its own thing: it starts now and lasts through the service, whatever the offer's deadline was.
  const accepted = (await ctx.db.get(assignment._id))!;
  const jobLink = await issueLink(ctx, { assignment: accepted, purpose: "job", expiresAt: job.endsAt + dispatchPolicy(company).jobAccessGraceHours * HOUR, actor });
  await queueMessage(ctx, {
    companyId: job.companyId,
    purpose: "assignment_confirmed",
    cleaner,
    jobId: job._id,
    assignmentId: assignment._id,
    link: jobLink,
    body: confirmedSms({ company: await atSiteClock(ctx, company, job), job }),
    dedupeKey: `confirmed:${assignment._id}`,
    actor,
  });
  if (own) await emailAssignment(ctx, own, job, accepted, cleaner, actor);
  // The checklist goes on its own link, in its own text, so the cleaner can open just the list on the day.
  await sendChecklistLink(ctx, { company, job, assignment: accepted, cleaner }, actor);
  await coverJob(ctx, assignment.jobId);
  return { status: "accepted", jobLinkId: jobLink?._id ?? null };
}

/**
 * Withdraws every open offer among `rows` for a job with no place left, closes its link and tells the cleaner.
 * Used when the last place is taken, and when a person lowers the number of cleaners a visit needs (platform
 * review P2-043: those offers were left open, holding the cleaner's time for a place that no longer existed).
 */
export async function withdrawOpenOffers(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, rows: Doc<"assignments">[], actor: Actor, endReason: string): Promise<number> {
  let withdrawn = 0;
  for (const other of rows) {
    if (other.status !== "offered") continue;
    const reached = await offerReached(ctx, other);
    await endAssignment(ctx, other, "cancelled", actor, { endReason, endCause: "job_covered", data: { cause: "job_covered" } });
    withdrawn += 1;
    const otherCleaner = await ctx.db.get(other.cleanerId);
    if (otherCleaner?.phone && reached) {
      await queueMessage(ctx, { companyId: job.companyId, purpose: "offer_withdrawn", cleaner: otherCleaner, jobId: job._id, assignmentId: other._id, body: withdrawnSms({ company: await atSiteClock(ctx, company, job), job }), dedupeKey: `withdrawn:${other._id}`, actor });
    }
  }
  return withdrawn;
}
