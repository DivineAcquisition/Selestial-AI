/**
 * Quality objective: "review at least P% of completed visits within H hours, with the evidence the standard asks for"
 * (a standard). Each visit is checked once, at its checkpoint (the moment the crew reported it done, plus H hours):
 *
 *   - Reviewed: the latest review round has run (ready, needs a decision, approved, or a case opened) and no required
 *     evidence is missing. That's the only thing that counts.
 *   - An exception: no review yet, a review still waiting on evidence, or one that ran with a required photo or
 *     answer missing. It's recorded as an exception at the checkpoint and stays one, even if the photo arrives later
 *     (the same rule as Dispatch's checkpoints, D13): the point is reviews on time, with what the standard asks for.
 *   - Left out: imported, historical visits, and visits cancelled before they were done.
 *
 * The level is reviewed ÷ checked over a rolling window. Alerts are exceptions only: a level under the line, or
 * visits past their checkpoint without a complete review.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

export const QUALITY_KIND = "quality.review_coverage";
export const QUALITY_METRIC = { key: "reviewed_on_time", version: "reviewed-on-time-2026-12-14", unit: "%" } as const;
export const QUALITY_WINDOW_DAYS = 7;
export const QUALITY_ACTIONS = ["quality.review_completion", "quality.request_cleaner_evidence", "quality.remind_outstanding"] as const;
export const QUALITY_WITH_YOU = ["Closing each visit, and any finding, correction, refund or credit.", "Anything about a cleaner's pay, standing or employment."];
/** A review in one of these states has run. "queued" and "waiting_on_evidence" haven't finished; "not_reviewed" never will. */
export const RAN = new Set<Doc<"qualityReviews">["status"]>(["ready", "needs_decision", "approved", "case_opened"]);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

type Ctx = QueryCtx | MutationCtx;

export type QualityCheck = { jobId: Id<"jobs">; doneAt: number; checkpoint: number; state: "reviewed" | "exception" | "left_out"; words: string };

/** When the crew said the visit was done: the report, or the scheduled end for a visit closed as completed. */
export function doneAt(job: Pick<Doc<"jobs">, "completionReportedAt" | "status" | "endsAt">): number | null {
  if (job.completionReportedAt !== undefined) return job.completionReportedAt;
  return job.status === "completed" ? job.endsAt : null;
}

/** One visit at its checkpoint, from its latest review round. Pure. */
export function judgeVisit(review: Pick<Doc<"qualityReviews">, "status" | "completeness" | "historical"> | null, hours: number): { state: QualityCheck["state"]; words: string } {
  if (review?.historical) return { state: "left_out", words: "An imported visit: reviewed for the record only." };
  if (!review || review.status === "queued" || review.status === "superseded") return { state: "exception", words: `Not reviewed within ${hours} hours of being done.` };
  if (review.status === "not_reviewed") return { state: "exception", words: "Closed without a review." };
  const missing = review.completeness.missing;
  if (review.status === "waiting_on_evidence" || missing > 0) {
    return { state: "exception", words: missing > 0 ? `Reviewed with ${missing} required ${missing === 1 ? "item" : "items"} missing (a photo or an answer).` : "The review is still waiting on evidence." };
  }
  return RAN.has(review.status) ? { state: "reviewed", words: `Reviewed within ${hours} hours, with the evidence the standard asks for.` } : { state: "exception", words: `Not reviewed within ${hours} hours of being done.` };
}

/** The latest review round for a visit, or null. */
export async function latestReview(ctx: Ctx, companyId: Id<"companies">, jobId: Id<"jobs">): Promise<Doc<"qualityReviews"> | null> {
  return await ctx.db
    .query("qualityReviews")
    .withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId))
    .order("desc")
    .first();
}

/**
 * Visits done at or after `since` whose checkpoint fell in (from, to], judged now, and the next checkpoint after `to`.
 * Visits are found by start time (a visit is done after it starts), looking back a week for late reports.
 */
export async function qualityChecks(ctx: Ctx, companyId: Id<"companies">, hours: number, since: number, from: number, to: number): Promise<{ checks: QualityCheck[]; next: number | null; truncated: boolean }> {
  const lead = hours * HOUR;
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", companyId).gt("startsAt", from - 7 * DAY).lte("startsAt", to))
    .take(1001);
  const checks: QualityCheck[] = [];
  let next: number | null = null;
  for (const job of jobs.slice(0, 1000)) {
    if (job.status === "cancelled") continue;
    const done = doneAt(job);
    if (done === null || done < since) continue;
    const checkpoint = done + lead;
    if (checkpoint > to) {
      next = next === null ? checkpoint : Math.min(next, checkpoint);
      continue;
    }
    if (checkpoint <= from) continue;
    const verdict = judgeVisit(await latestReview(ctx, companyId, job._id), hours);
    checks.push({ jobId: job._id, doneAt: done, checkpoint, ...verdict });
  }
  return { checks, next, truncated: jobs.length > 1000 };
}

/** Visits whose checkpoint is behind us in the window and that still have no complete review now: the open exceptions. */
export async function openExceptions(ctx: Ctx, companyId: Id<"companies">, jobIds: Id<"jobs">[], hours: number): Promise<Id<"jobs">[]> {
  const open: Id<"jobs">[] = [];
  for (const jobId of jobIds.slice(0, 200)) {
    if (judgeVisit(await latestReview(ctx, companyId, jobId), hours).state === "exception") open.push(jobId);
  }
  return open;
}
