/**
 * Jobs: the service a customer is due. A job's status is only about the service. Whether a cleaner has
 * accepted it is read from its assignments, and nothing here knows about payment. Whenever a job is
 * created, changed, moved, cancelled or closed, Dispatch looks at it in the same step. A visit is closed
 * by a person's review of the crew's report, or by an override that says why there was none.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { companyMutation, companyQuery, managerMutation, type MemberAccess } from "./lib/builders";
import { coverageOf, requiredCrew, staffing, type Coverage } from "./lib/dispatch/crew";
import { issueLink } from "./lib/dispatch/links";
import { reviewKey } from "./lib/dispatch/live";
import { dispatchPolicy } from "./lib/dispatch/policy";
import { returnedSms } from "./lib/dispatch/sms";
import { queueMessage } from "./lib/messaging/outbox";
import { commitMove, planMove } from "./lib/dispatch/reschedule";
import { SCOPE_LIMIT } from "./lib/booking/summary";
import { withdrawOpenOffers } from "./lib/dispatch/assignmentState";
import { afterWorkChanged, coverJob } from "./lib/dispatch/workflow";
import { crewAffected } from "./lib/dispatch/displaced";
import { visitReviewed } from "./lib/notices/crew";
import { userError } from "./lib/errors";
import { choiceValidator, previewCancelled, previewMoved, resultOf, tellCancelled, tellMoved } from "./lib/notices/visitChange";
import { rememberCancelledDay } from "./lib/clients/plans";
import { cancelVisit, createVisit, createVisitArgs } from "./lib/jobs/visits";
import { byMember, recordEvent } from "./lib/events";
import { enqueueRun } from "./lib/retention/runs";
import { copyVisitPhotos } from "./googleDrive";
import { onVisitEnded } from "./lib/quality/requests";
import { onReturned } from "./lib/quality/workflow";
import { businessSettingsOf, checkArea, checkHours } from "./lib/settings/business";
import { visitFinished } from "./lib/finance/savedCard";
import { bookedAnotherWay } from "./lib/sales/agentOpportunity";
import { ACTIVE_ASSIGNMENT, assertChange, JOB_CHANGES, jobStatusValidator, type JobStatus } from "./lib/statuses";
import { liveTaskByKey, setTaskState } from "./lib/taskState";
import { cents, instant, optionalText, tags, text } from "./lib/text";
import { clock, dayName } from "./lib/time";

export { coverageOf, type Coverage };
export { createVisitArgs };

async function assignmentsOf(ctx: (QueryCtx | MutationCtx) & MemberAccess, job: Doc<"jobs">) {
  return ctx.db
    .query("assignments")
    .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
    .take(100);
}

function span(startsAt: number, endsAt: number) {
  const start = instant(startsAt, "The start time");
  const end = instant(endsAt, "The end time");
  if (start >= end) throw userError("A job must start before it ends.");
  if (end - start > 24 * 60 * 60 * 1000) throw userError("A job cannot be longer than a day.");
  return { startsAt: start, endsAt: end };
}

function checkedCrew(crew: number): number {
  if (!Number.isInteger(crew) || crew < 1 || crew > 12) throw userError("A job needs a whole number of cleaners, from 1 to 12.");
  return crew;
}

function checkedArrival(minutes: number): number {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 12 * 60) throw userError("The arrival window must be a whole number of minutes, up to 12 hours.");
  return minutes;
}


/** The most visits `jobs.list` returns. A longer range uses `jobs.listPage`, which says when more remain. */
export const LIST_CAP = 200;

async function withCoverage(ctx: QueryCtx & MemberAccess, jobs: Doc<"jobs">[]) {
  const byJob = new Map<string, Doc<"assignments">[]>();
  if (jobs.length > 0) {
    const from = Math.min(...jobs.map((job) => job.startsAt));
    const to = Math.max(...jobs.map((job) => job.startsAt)) + 1;
    const wanted = new Set(jobs.map((job) => job._id as string));
    for (const status of ACTIVE_ASSIGNMENT) {
      const near = await ctx.db
        .query("assignments")
        .withIndex("by_company_status_start", (q) => q.eq("companyId", ctx.companyId).eq("status", status).gte("jobStartsAt", from - 86_400_000).lt("jobStartsAt", to + 86_400_000))
        .take(2000);
      for (const row of near) {
        if (!wanted.has(row.jobId)) continue;
        const list = byJob.get(row.jobId) ?? [];
        list.push(row);
        byJob.set(row.jobId, list);
      }
    }
  }
  return jobs.map((job) => ({ ...job, coverage: coverageOf(byJob.get(job._id) ?? [], job), requiredCrew: requiredCrew(job) }));
}

export const list = companyQuery({
  args: { from: v.number(), to: v.number(), status: v.optional(jobStatusValidator) },
  handler: async (ctx, args) => {
    const status = args.status;
    const rows = status
      ? await ctx.db
          .query("jobs")
          .withIndex("by_company_status_start", (q) => q.eq("companyId", ctx.companyId).eq("status", status).gte("startsAt", args.from).lt("startsAt", args.to))
          .take(LIST_CAP)
      : await ctx.db
          .query("jobs")
          .withIndex("by_company_start", (q) => q.eq("companyId", ctx.companyId).gte("startsAt", args.from).lt("startsAt", args.to))
          .take(LIST_CAP);
    return withCoverage(ctx, rows);
  },
});

/**
 * The same visits as `list`, one page at a time. A busy week is thousands of visits; the first page
 * alone would hide the rest, so the screen asks for the next page until `isDone`.
 */
export const listPage = companyQuery({
  args: { from: v.number(), to: v.number(), status: v.optional(jobStatusValidator), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const status = args.status;
    const opts = { ...args.paginationOpts, numItems: Math.min(Math.max(args.paginationOpts.numItems, 1), 100) };
    const page = status
      ? await ctx.db
          .query("jobs")
          .withIndex("by_company_status_start", (q) => q.eq("companyId", ctx.companyId).eq("status", status).gte("startsAt", args.from).lt("startsAt", args.to))
          .paginate(opts)
      : await ctx.db
          .query("jobs")
          .withIndex("by_company_start", (q) => q.eq("companyId", ctx.companyId).gte("startsAt", args.from).lt("startsAt", args.to))
          .paginate(opts);
    return { ...page, page: await withCoverage(ctx, page.page) };
  },
});

export const get = companyQuery({
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    const assignments = await assignmentsOf(ctx, job);
    // A cleaner's pay is the Owner's to see, as on the cleaner's own record and Dispatch's (platform review P4-031).
    const shown = ctx.role === "owner" ? assignments : assignments.map((row) => ({ ...row, payCents: null }));
    return { job, assignments: shown, coverage: coverageOf(assignments, job), staffing: staffing(job, assignments) };
  },
});

export const create = companyMutation({
  fullPlan: true,
  args: createVisitArgs,
  handler: async (ctx, args) => {
    const jobId = await createVisit(ctx, byMember(ctx), args);
    const [job, customer] = [(await ctx.db.get(jobId))!, await ctx.db.get(args.customerId)];
    await bookedAnotherWay(ctx, { companyId: ctx.companyId, customerIds: [args.customerId], words: `The office booked a visit for ${customer?.name ?? "the customer"} on ${dayName(job.startsAt, ctx.company.timezone)} at ${clock(job.startsAt, ctx.company.timezone)}`, actor: byMember(ctx) });
    return jobId;
  },
});

/**
 * What moving the visit would do, before anything is done: whose offers are withdrawn, who is asked to
 * confirm the new time, whose place reopens and why. Nothing is changed by looking.
 */
export const reschedulePreview = companyQuery({
  args: { jobId: v.id("jobs"), startsAt: v.number(), endsAt: v.number(), hardDeadlineAt: v.optional(v.union(v.number(), v.null())) },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    const { plan } = await planMove(ctx, ctx.company, job, { startsAt: args.startsAt, endsAt: args.endsAt, hardDeadlineAt: args.hardDeadlineAt });
    const notice = await previewMoved(ctx, ctx.company, job, args.startsAt, byMember(ctx));
    // The same answer Calendar gives for the same move: who the client's message goes to, how, and exactly what it says.
    return { ...plan, customerNotice: { ready: notice.ready, words: notice.ready && notice.message ? `${notice.words}: “${notice.message.body}”` : notice.words, channel: notice.channel, message: notice.message, ...(notice.nothing ? { nothing: true as const } : {}) } };
  },
});

/**
 * Moves a scheduled visit in one step. A cleaner agreed to a specific time, so nobody is moved
 * underneath their agreement: offers for the old time are withdrawn and everyone who had accepted is
 * asked again for the new one. `version` comes from the preview; if the visit changed since, the move is
 * refused and nothing happens. With no offers and no crew, it is simply a new time.
 */
export const reschedule = companyMutation({
  fullPlan: true,
  args: { jobId: v.id("jobs"), startsAt: v.number(), endsAt: v.number(), hardDeadlineAt: v.optional(v.union(v.number(), v.null())), version: v.optional(v.string()), /** What the person chose about the client after seeing the message. Absent: nobody was asked, and nobody is told from here. */ client: v.optional(choiceValidator) },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    const move = { ...span(args.startsAt, args.endsAt), hardDeadlineAt: args.hardDeadlineAt === undefined || args.hardDeadlineAt === null ? args.hardDeadlineAt : instant(args.hardDeadlineAt, "The deadline") };
    // The company's own rules for where and when it works apply to the new time too. Empty rules restrict nothing.
    const settings = businessSettingsOf(ctx.company);
    const property = await ctx.db.get(job.propertyId);
    if (property) checkArea(settings, property);
    checkHours(settings, move, ctx.company.timezone);
    const { plan } = await planMove(ctx, ctx.company, job, move);
    // A move that touches a cleaner's agreement must have been previewed: the version says which state was shown.
    const touches = plan.offersWithdrawn.length + plan.crew.length > 0;
    if (touches && args.version === undefined) throw userError("A cleaner has an offer or has accepted this time. Review what the move does to them, then confirm it.");
    await commitMove(ctx, ctx.company, job, move, args.version ?? plan.version, byMember(ctx));
    const customer = await ctx.db.get(job.customerId);
    const told = await tellMoved(ctx, ctx.company, (await ctx.db.get(job._id))!, job.startsAt, { actor: byMember(ctx), member: ctx.member, choice: args.client });
    return { customerNotice: resultOf(told, customer?.name ?? "The client"), offersWithdrawn: plan.offersWithdrawn.length, askedAgain: plan.crew.filter((row) => row.outcome === "asked_again").length, placesReopened: plan.crew.filter((row) => row.outcome === "place_reopens").length };
  },
});

/**
 * Changes a scheduled visit's details. What a cleaner was told when they were offered the job (the
 * service, the scope, the skills) cannot change while an offer is out or accepted: withdraw or release
 * first. `expectedStartsAt` guards against editing a visit someone else just moved.
 */
export const edit = companyMutation({
  fullPlan: true,
  args: {
    jobId: v.id("jobs"),
    expectedStartsAt: v.number(),
    serviceType: v.optional(v.string()),
    scope: v.optional(v.string()),
    requiredSkills: v.optional(v.array(v.string())),
    priceCents: v.optional(v.union(v.number(), v.null())),
    requiredCrew: v.optional(v.number()),
    arrivalWindowMinutes: v.optional(v.number()),
    hardDeadlineAt: v.optional(v.union(v.number(), v.null())),
    instructions: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    if (job.status !== "scheduled") throw userError("Only a scheduled visit can be changed.");
    if (job.startsAt !== args.expectedStartsAt) throw userError("This visit was moved since you opened it. Open it again before changing it.");
    const assignments = await assignmentsOf(ctx, job);
    const active = assignments.some((row) => ACTIVE_ASSIGNMENT.includes(row.status));
    const patch: Partial<Doc<"jobs">> = {};
    const changed: string[] = [];
    const told = (field: string) => {
      if (active) throw userError(`A cleaner has an offer or has accepted this visit as it was described. Withdraw the offer or release the cleaner before changing the ${field}.`);
    };
    if (args.serviceType !== undefined && args.serviceType.trim() !== job.serviceType) {
      told("service");
      patch.serviceType = text(args.serviceType, "Service type", 80);
      changed.push("service");
    }
    if (args.scope !== undefined && args.scope.trim() !== job.scope) {
      told("scope");
      patch.scope = text(args.scope, "Scope", SCOPE_LIMIT);
      changed.push("scope");
    }
    if (args.requiredSkills !== undefined) {
      const next = tags(args.requiredSkills, "Required skills");
      if (next.join("|") !== job.requiredSkills.join("|")) {
        told("skills needed");
        patch.requiredSkills = next;
        changed.push("skills");
      }
    }
    if (args.priceCents !== undefined) {
      patch.priceCents = args.priceCents === null ? undefined : cents(args.priceCents, "The price");
      if (patch.priceCents !== job.priceCents) changed.push("price");
    }
    if (args.requiredCrew !== undefined && args.requiredCrew !== requiredCrew(job)) {
      const accepted = staffing(job, assignments).accepted;
      const crew = checkedCrew(args.requiredCrew);
      if (crew < accepted) throw userError(`${accepted} cleaners have already accepted this visit. Release one before lowering the number it needs.`);
      patch.requiredCrew = crew;
      changed.push("crew");
    }
    if (args.arrivalWindowMinutes !== undefined && args.arrivalWindowMinutes !== (job.arrivalWindowMinutes ?? 0)) {
      if (assignments.some((row) => row.status === "accepted")) throw userError("A cleaner accepted this arrival time. Move the visit to change when they arrive, so they are asked again.");
      patch.arrivalWindowMinutes = checkedArrival(args.arrivalWindowMinutes) || undefined;
      changed.push("arrival");
    }
    if (args.hardDeadlineAt !== undefined && (args.hardDeadlineAt ?? undefined) !== job.hardDeadlineAt) {
      if (args.hardDeadlineAt !== null && instant(args.hardDeadlineAt, "The deadline") < job.endsAt) throw userError("The service must be finished by a time at or after the visit's end.");
      patch.hardDeadlineAt = args.hardDeadlineAt ?? undefined;
      changed.push("deadline");
    }
    if (args.instructions !== undefined && args.instructions.trim() !== (job.instructions ?? "")) {
      patch.instructions = args.instructions.trim() ? text(args.instructions, "Instructions", 4000) : undefined;
      changed.push("instructions");
    }
    if (changed.length === 0) return { changed };
    await ctx.db.patch(job._id, patch);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "job.edited", actor: byMember(ctx), subject: { table: "jobs", id: job._id }, data: { changed: changed.join(", ") } });
    // Fewer places with every one of them taken: the offers still open are for places that no longer exist.
    if (patch.requiredCrew !== undefined && staffing({ ...job, ...patch }, assignments).open === 0) {
      await withdrawOpenOffers(ctx, ctx.company, job, assignments, byMember(ctx), "The visit needs fewer cleaners now.");
    }
    // Nobody is asked to approve, or approves, an offer for work or pay that is no longer the visit's.
    if (["service", "scope", "skills", "price"].some((field) => changed.includes(field))) await afterWorkChanged(ctx, job);
    // More places, or fewer, changes what Dispatch still has to fill.
    await coverJob(ctx, job._id);
    return { changed };
  },
});

async function change(ctx: MutationCtx & MemberAccess, job: Doc<"jobs">, to: JobStatus, data?: Record<string, string>) {
  assertChange(JOB_CHANGES, job.status, to, "job");
  await ctx.db.patch(job._id, { status: to });
  await recordEvent(ctx, { companyId: ctx.companyId, type: `job.${to}`, actor: byMember(ctx), subject: { table: "jobs", id: job._id }, data: { from: job.status, ...data } });
  // A completed visit is Retention's to follow through: a first service, a correction, or the service after one.
  if (to === "completed") await enqueueRun(ctx, { companyId: ctx.companyId, kind: "service_completed", key: `completed:${job._id}`, jobId: job._id });
  // What the customer agreed to have charged once the work is done is looked at now (lib/finance/savedCard.ts).
  if (to === "completed") await visitFinished(ctx, (await ctx.db.get(job._id))!);
  if (to === "completed") await onVisitEnded(ctx, job, "closed");
  // Its photos are final now: they go to the Owner's Drive photos folder, when one is chosen.
  if (to === "completed") await copyVisitPhotos(ctx, job);
}

/** A job starts only with an accepted cleaner. Scheduled alone never meant covered. */
export const start = companyMutation({
  fullPlan: true,
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    if (coverageOf(await assignmentsOf(ctx, job), job) !== "covered") {
      throw userError(requiredCrew(job) === 1 ? "No cleaner has accepted this job yet, so it cannot start." : "Not every place on this job has an accepted cleaner yet, so it cannot start.");
    }
    await change(ctx, job, "in_progress");
    return null;
  },
});

/** Closes the review task that was opened when the crew reported, if it is still open. */
async function settleReview(ctx: MutationCtx & MemberAccess, job: Doc<"jobs">, outcome: string) {
  const task = await liveTaskByKey(ctx, ctx.companyId, reviewKey(job._id));
  if (task) await setTaskState(ctx, task, "done", { outcome, closedAt: Date.now(), withPersonSince: null }, byMember(ctx));
}

/**
 * A person's decision on the crew's report. Submitted work is not approved work: a visit is closed only
 * by this review, after every crew member reported and every report from the job was decided. Sending it
 * back clears the crew's reports so they can correct the work and submit again. Closing a visit approves
 * no payment and releases no payout.
 */
export const reviewCompletion = managerMutation({
  fullPlan: true,
  args: { jobId: v.id("jobs"), decision: v.union(v.literal("close"), v.literal("return")), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    if (job.status !== "in_progress") throw userError("Only a visit that is underway can be reviewed.");
    if (job.completionReportedAt === undefined) throw userError("The crew has not all reported this visit done yet, so there is nothing to review.");
    const note = optionalText(args.note, "The note", 1000);
    const now = Date.now();
    if (args.decision === "return") {
      if (!note || note.length < 3) throw userError("Say what needs correcting, so the crew knows.");
      const returns = (job.completionReturns ?? 0) + 1;
      // The crew has to be able to act on this: each cleaner who reported gets a text with a job link that is good
      // for a day from now (their first link may already have run out), and the page shows the note. The first link
      // keeps working until its own end, so a page the cleaner still has open is not cut off.
      const expiresAt = Math.max(job.endsAt + dispatchPolicy(ctx.company).jobAccessGraceHours * 60 * 60 * 1000, now + 24 * 60 * 60 * 1000);
      for (const row of await assignmentsOf(ctx, job)) {
        if (row.status !== "accepted" || !row.completion) continue;
        await ctx.db.patch(row._id, { completion: undefined });
        const cleaner = await ctx.db.get(row.cleanerId);
        if (!cleaner) continue;
        const link = await issueLink(ctx, { assignment: row, purpose: "job", expiresAt, actor: byMember(ctx) });
        if (link) await queueMessage(ctx, { companyId: ctx.companyId, purpose: "assignment_confirmed", cleaner, jobId: job._id, assignmentId: row._id, link, body: returnedSms({ company: ctx.company }), dedupeKey: `returned:${row._id}:${returns}`, actor: byMember(ctx) });
      }
      await ctx.db.patch(job._id, { completionReportedAt: undefined, completionReturns: returns, completionReturn: { note, at: now } });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "job.completion_returned", actor: byMember(ctx), subject: { table: "jobs", id: job._id }, data: { note } });
      await settleReview(ctx, job, `Sent back for correction: ${note}`);
      await onReturned(ctx, (await ctx.db.get(job._id))!);
      return { status: "returned" as const };
    }
    const undecided = (
      await ctx.db
        .query("jobReports")
        .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
        .take(100)
    ).filter((row) => row.status === "awaiting_decision").length;
    if (undecided > 0) throw userError(`${undecided} ${undecided === 1 ? "report from the crew is" : "reports from the crew are"} still waiting for a decision. Decide ${undecided === 1 ? "it" : "them"} before closing the visit.`);
    await ctx.db.patch(job._id, { completionReview: { decision: "closed", by: ctx.member._id, at: now, note } });
    await change(ctx, job, "completed", { review: "reviewed" });
    await settleReview(ctx, job, note ? `Reviewed and closed: ${note}` : "Reviewed and closed.");
    await visitReviewed(ctx, ctx.company, (await ctx.db.get(job._id))!, await assignmentsOf(ctx, job), byMember(ctx));
    await coverJob(ctx, job._id);
    return { status: "closed" as const };
  },
});

/**
 * The override: closes a visit that was not reviewed, for example one done without the cleaner's link.
 * It needs a reason, is recorded as its own kind of closing, and is never shown as a review.
 */
export const closeWithoutReview = managerMutation({
  fullPlan: true,
  args: { jobId: v.id("jobs"), reason: v.string() },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    if (job.status !== "in_progress") throw userError("Only a visit that is underway can be closed.");
    const reason = text(args.reason, "The reason", 1000);
    if (reason.length < 10) throw userError("Give the reason this visit is closed without a review, in a sentence.");
    await ctx.db.patch(job._id, { completionReview: { decision: "closed_without_review", by: ctx.member._id, at: Date.now(), note: reason } });
    await change(ctx, job, "completed", { review: "none" });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "job.closed_without_review", actor: byMember(ctx), subject: { table: "jobs", id: job._id }, data: { reason, crewReported: job.completionReportedAt !== undefined } });
    await settleReview(ctx, job, `Closed without review: ${reason}`);
    await coverJob(ctx, job._id);
    return null;
  },
});

/** What cancelling would tell the client, and who on the crew it takes off, before anything is done. */
export const cancelPreview = companyQuery({
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    const notice = await previewCancelled(ctx, ctx.company, job, byMember(ctx));
    return {
      startsAt: job.startsAt,
      status: job.status,
      customerNotice: { ready: notice.ready, words: notice.ready && notice.message ? `${notice.words}: “${notice.message.body}”` : notice.words, channel: notice.channel, message: notice.message, ...(notice.nothing ? { nothing: true as const } : {}) },
      crew: await crewAffected(ctx, ctx.company, [job]),
    };
  },
});

/** Cancelling a job also ends every offer and acceptance on it, each with its own event. */
export const cancel = companyMutation({
  fullPlan: true,
  args: { jobId: v.id("jobs"), reason: v.string(), client: v.optional(choiceValidator), /** The start they were looking at. Moved since, the client would be told of a time that isn't theirs: it is shown again first. */ expectedStartsAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    if (args.expectedStartsAt !== undefined && args.expectedStartsAt !== job.startsAt) throw userError("This visit was moved since you opened it. Look at it again before cancelling it.", "conflict");
    const crew = await crewAffected(ctx, ctx.company, [job]);
    await cancelVisit(ctx, job, text(args.reason, "The reason", 500), byMember(ctx));
    await rememberCancelledDay(ctx, job);
    // The visit is cancelled whatever becomes of its notice.
    const customer = await ctx.db.get(job.customerId);
    const told = await tellCancelled(ctx, ctx.company, (await ctx.db.get(job._id))!, { actor: byMember(ctx), member: ctx.member, choice: args.client });
    return { customerNotice: resultOf(told, customer?.name ?? "The client"), crewTold: crew.length };
  },
});
