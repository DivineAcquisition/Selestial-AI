/**
 * What a cleaner can see and do through an action link, with no sign-in. Every function here goes
 * through `linkQuery` or `linkMutation`, so the token is the only way in, the link's own company,
 * cleaner and assignment are the only records reached, and no argument names a record outside them.
 *
 * Reads change nothing. An offer shows the area, never the street: the address and the way in are
 * shown only on the job page, and only while the cleaner is the accepted cleaner on it. What the job
 * page shows and does is shared with My Work (lib/field/visit.ts), so both ways in are held to the
 * same checks.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { jobFacts } from "./lib/dispatch/facts";
import { AREA_OUTCOMES } from "./lib/checklist/areas";
import { atSiteClock, shiftWords } from "./lib/commercial/facilities";
import { linkMutation, linkQuery, type LinkAccess } from "./lib/builders";
import { answerOffer } from "./lib/dispatch/assignmentState";
import { requiredCrew } from "./lib/dispatch/crew";
import { assignmentLinks, linkState, liveLink, opensJob, photoKindsFor, tokenFor } from "./lib/dispatch/links";
import { cannotAttend, checkIn, confirmAttendance, etaWords, recordDeparture, reportDelay, submitCompletion } from "./lib/dispatch/live";
import { money } from "./lib/dispatch/pay";
import { offerMiles } from "./lib/dispatch/rankingFacts";
import { areaWords, milesWords, roleWords } from "./lib/dispatch/sms";
import { whenWords } from "./lib/dispatch/workflow";
import { notAllowed, notFound, userError } from "./lib/errors";
import { type Actor } from "./lib/events";
import { ISSUE_CATEGORIES, ISSUE_URGENCIES } from "./lib/field/schema";
import {
  attachPhoto as attach,
  backOnSite,
  categoryForKind,
  confirmArea as confirm,
  photoUploadUrl as uploadUrl,
  removePhoto as remove,
  reportIssue,
  setChecklistItem as setItem,
  visitBreak,
  visitCheckOut,
  visitDetail,
  visitState,
  visitTimeCorrection,
  type VisitCaller,
  type VisitPageState,
} from "./lib/field/visit";
import { placeLines } from "./lib/properties/requirements";
import { allow } from "./lib/rateLimit";
import { literals } from "./lib/statuses";
import { suggestInstruction } from "./lib/knowledge/improve";
import { recordVisitGuidance, visitGuidance } from "./lib/knowledge/use";

const photoKind = v.union(v.literal("before"), v.literal("after"), v.literal("item"), v.literal("issue"));
const issueCategory = literals(ISSUE_CATEGORIES);

const asCleaner = (ctx: LinkAccess): Actor => ({ kind: "cleaner", cleanerId: ctx.link.cleanerId, linkId: ctx.link._id });
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

async function linked(ctx: QueryCtx & LinkAccess) {
  const assignment = await ctx.db.get(ctx.link.assignmentId);
  const job = await ctx.db.get(ctx.link.jobId);
  const cleaner = await ctx.db.get(ctx.link.cleanerId);
  // The link's own records must still be in its company. Anything else is treated as a link to nothing.
  if (!assignment || !job || !cleaner || assignment.companyId !== ctx.companyId || job.companyId !== ctx.companyId || cleaner.companyId !== ctx.companyId) notFound();
  return { assignment, job, cleaner };
}

export type OfferState = "open" | "accepted" | "declined" | "expired" | "filled" | "withdrawn" | "job_cancelled";

function offerState(assignment: Doc<"assignments">, job: Doc<"jobs">, now: number): OfferState {
  if (job.status === "cancelled") return "job_cancelled";
  if (assignment.status === "offered") return now > assignment.respondBy ? "expired" : "open";
  if (assignment.status === "accepted") return "accepted";
  if (assignment.status === "declined") return "declined";
  if (assignment.status === "expired") return "expired";
  if (assignment.endCause === "job_covered") return "filled";
  if (assignment.endCause === "job_cancelled") return "job_cancelled";
  return "withdrawn";
}

// ── The offer ────────────────────────────────────────────────────────────────────────────────────

/** The offer page. Opening it changes nothing. Once the offer is no longer open, only its state is shown. */
export const offer = linkQuery({
  args: {},
  handler: async (ctx) => {
    if (ctx.link.purpose !== "offer") notFound();
    const { assignment, job, cleaner } = await linked(ctx);
    const now = Date.now();
    const state = offerState(assignment, job, now);
    const base = { company: ctx.company.name, cleanerFirstName: firstName(cleaner.name), state, asOf: now };
    if (state === "accepted") {
      // The offer link itself is spent. The way into the job is the job link, which has its own life.
      // Only the job link issued on acceptance is handed out here. Once a job link has been revoked or
      // replaced (a lost phone, a link passed on), the old offer text must not lead to the new one.
      const replaced = (await assignmentLinks(ctx, assignment)).some((row) => row.purpose === "job" && row.revokedAt !== undefined);
      const jobLink = replaced ? null : await liveLink(ctx, assignment, "job");
      return { ...base, offer: null, jobToken: jobLink ? await tokenFor(jobLink) : null };
    }
    if (state !== "open") return { ...base, offer: null, jobToken: null };
    const tz = ctx.company.timezone;
    const site = await atSiteClock(ctx, ctx.company, job);
    const crew = requiredCrew(job);
    return {
      ...base,
      jobToken: null,
      offer: {
        backup: assignment.offerKind === "backup",
        serviceType: job.serviceType,
        scope: assignment.scope,
        requiredSkills: (await jobFacts(ctx, ctx.company, job)).requiredSkills,
        ...(await shiftWords(ctx, ctx.company, job)),
        mustFinishBy: job.hardDeadlineAt ? `${whenWords(job.hardDeadlineAt, site.timezone)}${site.zone ? ` ${site.zone}` : ""}` : null,
        /** Size and timing, so the cleaner can judge the work. Never access information. */
        place: placeLines(job.placeDetails),
        /** City and postal code only. The street and the way in come after acceptance. */
        area: areaWords(await ctx.db.get(job.propertyId)),
        /** How far it is from their other visit that day, only when it is known. */
        distance: await offerMiles(ctx, ctx.company, job, cleaner._id).then((miles) => (miles === null ? null : milesWords(miles))),
        role: roleWords(assignment.role, crew),
        crewSize: crew,
        estimatedPay: money(assignment.payCents),
        respondBy: assignment.respondBy,
        respondByWords: whenWords(assignment.respondBy, tz),
      },
    };
  },
});

function refusalFor(code: "not_open" | "job_closed" | "filled" | "conflict" | "not_ready"): string {
  return {
    not_open: "This offer is no longer open.",
    job_closed: "This job is no longer scheduled.",
    filled: "This job has already been filled.",
    conflict: "You already have a job or time off at that time, so this one cannot be accepted.",
    not_ready: "You are not marked ready for work right now. Please contact the office.",
  }[code];
}

/** Accepting is its own request, never a page load. Everything is checked again at this moment. */
export const acceptOffer = linkMutation({
  action: "accept",
  args: {},
  handler: async (ctx) => {
    if (ctx.link.purpose !== "offer") notFound();
    const { assignment } = await linked(ctx);
    const result = await answerOffer(ctx, assignment, "accepted", asCleaner(ctx), { via: "link" });
    if (result.status === "refused") return { status: result.code === "filled" ? ("filled" as const) : ("refused" as const), message: refusalFor(result.code), jobToken: null };
    if (result.status !== "accepted") return { status: result.status, message: null, jobToken: null };
    const jobLink = result.jobLinkId ? await ctx.db.get(result.jobLinkId) : null;
    const accepted = await ctx.db.get(assignment.jobId);
    if (accepted) await recordVisitGuidance(ctx, accepted);
    return { status: "accepted" as const, message: null as string | null, jobToken: jobLink ? await tokenFor(jobLink) : null };
  },
  // A second tap after accepting (the offer link closes on acceptance): the same answer, not an error, and nothing
  // happens again. Only for this link's own cleaner and assignment, and only while it stays accepted.
  whenClosed: async (ctx) => {
    if (ctx.link.purpose !== "offer" || ctx.link.revokedAt === undefined) return null;
    const assignment = await ctx.db.get(ctx.link.assignmentId);
    if (!assignment || assignment.companyId !== ctx.companyId || assignment.cleanerId !== ctx.link.cleanerId || assignment.status !== "accepted") return null;
    const links = await ctx.db
      .query("actionLinks")
      .withIndex("by_company_assignment", (q) => q.eq("companyId", ctx.companyId).eq("assignmentId", assignment._id))
      .take(20);
    // As on the offer page: once a job link was revoked or replaced (a lost phone, a link passed on), the old offer
    // text never leads to the new one (platform review P4-011).
    const replaced = links.some((row) => row.purpose === "job" && row.revokedAt !== undefined);
    const jobLink = replaced ? undefined : links.find((row) => row.purpose === "job" && row.revokedAt === undefined && linkState(row, Date.now()) === "active");
    return { status: "accepted" as const, message: "You already accepted this job." as string | null, jobToken: jobLink ? await tokenFor(jobLink) : null };
  },
});

export const declineOffer = linkMutation({
  action: "decline",
  args: {},
  handler: async (ctx) => {
    if (ctx.link.purpose !== "offer") notFound();
    const { assignment } = await linked(ctx);
    const result = await answerOffer(ctx, assignment, "declined", asCleaner(ctx), { via: "link" });
    if (result.status === "refused") return { status: "refused" as const, message: refusalFor(result.code) };
    return { status: result.status, message: null };
  },
});

// ── The assigned job ─────────────────────────────────────────────────────────────────────────────

export type JobPageState = VisitPageState;

/** The visit as the link may reach it: its company, assignment and cleaner, and the cleaner acting. */
function caller(ctx: LinkAccess): VisitCaller {
  return { company: ctx.company, companyId: ctx.companyId, assignmentId: ctx.link.assignmentId, cleanerId: ctx.link.cleanerId, actor: asCleaner(ctx) };
}

/**
 * The assigned-job page. The address and the way in are returned only while this cleaner is the
 * accepted cleaner and the link is live. A link that was revoked or has run out gets the state and
 * nothing else. The detail is the same one My Work shows (lib/field/visit.ts).
 */
export const job = linkQuery({
  /** The page's current minute. Photo addresses are signed for it, so they refresh as time passes. */
  args: { asOf: v.optional(v.number()) },
  handler: async (ctx, args) => {
    if (!opensJob(ctx.link)) notFound();
    // A focused link (the checklist, or one kind of photo) gets what that task needs, not the way in or the pay.
    const focused = ctx.link.purpose !== "job";
    const { assignment, job: jobDoc, cleaner } = await linked(ctx);
    const now = Date.now();
    let state: JobPageState = visitState(assignment, jobDoc);
    if (state !== "job_cancelled" && ctx.linkState === "revoked") state = "ended";
    else if ((state === "active" || state === "submitted" || state === "closed") && ctx.linkState === "expired") state = "expired";
    const focus = { purpose: ctx.link.purpose as "job" | "checklist" | "photos", photoKind: ctx.link.photoKind ?? null, allowed: ctx.link.allowed };
    const base = { company: ctx.company.name, cleanerFirstName: firstName(cleaner.name), state, asOf: now, focus };
    if (state !== "active" && state !== "submitted") return { ...base, detail: null };
    const detail = await visitDetail(ctx, { company: ctx.company, assignment, job: jobDoc, cleaner, focused, ...(focused ? { focus: { purpose: ctx.link.purpose, kinds: photoKindsFor(ctx.link) } } : {}), asOf: args.asOf });
    return { ...base, detail: { ...detail, guidance: await visitGuidance(ctx, jobDoc) } };
  },
});

/** Only a link that opens the job acts on it; what each may do is its `allowed` list, checked by linkMutation. */
function jobLinkOnly(ctx: LinkAccess) {
  if (!opensJob(ctx.link)) notFound();
}

/** Only the full job link: time and issues are not a focused link's task. */
function fullJobLinkOnly(ctx: LinkAccess) {
  if (ctx.link.purpose !== "job") notAllowed();
}

/** A photo kind this link does not add is refused. */
function photoKindAllowed(ctx: LinkAccess, kind: Doc<"evidence">["kind"]) {
  if (!photoKindsFor(ctx.link).includes(kind)) notAllowed();
}

const positionArgs = { lat: v.optional(v.number()), lng: v.optional(v.number()), accuracyM: v.optional(v.number()) };

export const checkInJob = linkMutation({
  action: "check_in",
  args: positionArgs,
  handler: async (ctx, args) => {
    jobLinkOnly(ctx);
    return checkIn(ctx, ctx.link.assignmentId, args, asCleaner(ctx));
  },
});

/** Leaving the property. Time actions ride on the link's check-in permission, so links already sent keep working. */
export const checkOutJob = linkMutation({
  action: "check_in",
  args: positionArgs,
  handler: async (ctx, args) => {
    fullJobLinkOnly(ctx);
    return visitCheckOut(ctx, caller(ctx), args);
  },
});

export const backOnSiteJob = linkMutation({
  action: "check_in",
  args: positionArgs,
  handler: async (ctx, args) => {
    fullJobLinkOnly(ctx);
    return backOnSite(ctx, caller(ctx), args);
  },
});

export const setBreak = linkMutation({
  action: "check_in",
  args: { on: v.boolean() },
  handler: async (ctx, args) => {
    fullJobLinkOnly(ctx);
    return visitBreak(ctx, caller(ctx), args.on);
  },
});

export const requestTimeCorrection = linkMutation({
  action: "check_in",
  args: { entryId: v.optional(v.id("timeEntries")), kind: v.union(v.literal("work"), v.literal("break")), startedAt: v.optional(v.number()), endedAt: v.optional(v.number()), reason: v.string() },
  handler: async (ctx, args) => {
    fullJobLinkOnly(ctx);
    return visitTimeCorrection(ctx, caller(ctx), args);
  },
});

/** "I'm still coming", the day before. Said twice is once. It rides on the link's permission to say when they arrive. */
export const confirmAttendanceJob = linkMutation({
  action: "report_delay",
  args: {},
  handler: async (ctx) => {
    jobLinkOnly(ctx);
    return confirmAttendance(ctx, ctx.link.assignmentId, asCleaner(ctx), "link");
  },
});

/** "On my way", with a time if they give one. Not a check-in, and nothing about a teammate. */
export const onMyWayJob = linkMutation({
  action: "report_delay",
  args: { etaMinutes: v.optional(v.number()) },
  handler: async (ctx, args) => {
    jobLinkOnly(ctx);
    const result = await recordDeparture(ctx, ctx.link.assignmentId, args, asCleaner(ctx), "link");
    return { status: result.status, etaWords: result.etaAt === null ? null : await etaWords(ctx, ctx.company, ctx.link.assignmentId, result.etaAt), pastWindow: result.pastWindow };
  },
});

export const reportDelayJob = linkMutation({
  action: "report_delay",
  args: { etaMinutes: v.number(), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    jobLinkOnly(ctx);
    const result = await reportDelay(ctx, ctx.link.assignmentId, args, asCleaner(ctx));
    return { etaAt: result.etaAt, etaWords: await etaWords(ctx, ctx.company, ctx.link.assignmentId, result.etaAt) };
  },
});

export const cannotAttendJob = linkMutation({
  action: "cannot_attend",
  args: { reason: v.string() },
  handler: async (ctx, args) => {
    jobLinkOnly(ctx);
    return cannotAttend(ctx, ctx.link.assignmentId, args.reason, asCleaner(ctx));
  },
});

const checklistState = v.union(v.literal("pending"), v.literal("done"), v.literal("skipped"));

/** Marks one checklist item done, skipped with a reason, or not done. A teammate's newer answer is never overwritten. */
export const setChecklistItem = linkMutation({
  action: "checklist",
  args: { itemId: v.id("checklistItems"), state: checklistState, skipReason: v.optional(v.string()), expected: v.optional(checklistState), revision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    jobLinkOnly(ctx);
    return setItem(ctx, caller(ctx), args);
  },
});

/** The crew lead confirms one area of the visit: complete, partial or not done. Part of working the checklist. */
export const confirmArea = linkMutation({
  action: "checklist",
  args: { areaKey: v.string(), status: literals(AREA_OUTCOMES), note: v.optional(v.string()), revision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    jobLinkOnly(ctx);
    return confirm(ctx, caller(ctx), args);
  },
});

/** A one-time address the phone uploads one photo to. The photo counts only once `attachPhoto` records it. */
export const photoUploadUrl = linkMutation({
  action: "photos",
  args: { kind: v.optional(photoKind) },
  handler: async (ctx, args) => {
    jobLinkOnly(ctx);
    if (args.kind) photoKindAllowed(ctx, args.kind);
    return uploadUrl(ctx, caller(ctx), args.kind);
  },
});

/**
 * Records an uploaded photo against the job. `clientKey` is chosen by the phone for each photo, so a
 * retry on a bad connection, or a page reopened half way, never records the same photo twice.
 */
export const attachPhoto = linkMutation({
  action: "photos",
  args: { storageId: v.id("_storage"), kind: photoKind, clientKey: v.string(), itemId: v.optional(v.id("checklistItems")), areaKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    jobLinkOnly(ctx);
    photoKindAllowed(ctx, args.kind);
    return attach(ctx, caller(ctx), args);
  },
});

/** Removes a photo the same cleaner added, before they submit. */
export const removePhoto = linkMutation({
  action: "photos",
  args: { evidenceId: v.id("evidence") },
  handler: async (ctx, args) => {
    jobLinkOnly(ctx);
    return remove(ctx, caller(ctx), args, photoKindsFor(ctx.link));
  },
});

/**
 * Reports something from the job (the earlier two kinds). Kept for pages that still send them; it is the
 * same report as `reportIssue`, so it has the same owner and the same answer.
 */
export const report = linkMutation({
  action: "report",
  args: { kind: v.union(v.literal("condition"), v.literal("addon_request")), text: v.string() },
  handler: async (ctx, args) => {
    jobLinkOnly(ctx);
    const result = await reportIssue(ctx, caller(ctx), { category: categoryForKind(args.kind), text: args.text });
    return { reportId: result.reportId, status: result.status };
  },
});

/** "Report an issue": a category, how urgent, and whether work can continue. One owner answers it. */
export const reportIssueJob = linkMutation({
  action: "report",
  args: { category: issueCategory, text: v.string(), urgency: v.optional(literals(ISSUE_URGENCIES)), canContinue: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    fullJobLinkOnly(ctx);
    return reportIssue(ctx, caller(ctx), args);
  },
});

/**
 * "Suggest an instruction": something the crew should know next time. It waits in Company knowledge's Needs review
 * and reaches no one until an Owner or Manager approves it.
 */
export const suggestInstructionJob = linkMutation({
  action: "report",
  args: { text: v.string() },
  handler: async (ctx, args) => {
    fullJobLinkOnly(ctx);
    const assignment = await ctx.db.get(ctx.link.assignmentId);
    const job = assignment ? await ctx.db.get(assignment.jobId) : null;
    const cleaner = await ctx.db.get(ctx.link.cleanerId);
    if (!assignment || !job || !cleaner || assignment.companyId !== ctx.companyId || job.companyId !== ctx.companyId || cleaner.companyId !== ctx.companyId) notFound();
    if (!(await allow(ctx, `knowledge.suggest:${cleaner._id}`, 10, 24 * 60 * 60 * 1000))) throw userError("You've sent a lot of suggestions today. Try again tomorrow.");
    return suggestInstruction(ctx, { job, cleaner, text: args.text, actor: asCleaner(ctx) });
  },
});

/** Submits the job as complete, or as complete with something left. The answer is "submitted for review", nothing more. */
export const submitJob = linkMutation({
  action: "complete",
  args: { incomplete: v.boolean(), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    jobLinkOnly(ctx);
    return submitCompletion(ctx, ctx.link.assignmentId, args, asCleaner(ctx));
  },
});
export { linkState };
