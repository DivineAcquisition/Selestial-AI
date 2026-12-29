/**
 * Reads what the weighted order needs about each cleaner who already qualifies (ranking.ts), and applies it. Only for a
 * company whose rules for this visit ask for it. Reads are capped per cleaner, newest first, so a long history costs no
 * more than a short one.
 *
 * What counts against nobody: an offer whose text never arrived or that the company ended (cancelled, never expired or
 * declined), an answer a person corrected after a dispute, and a visit with no check-in on record.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { localParts } from "../availability";
import { weekMinutes } from "../commercial/facilities";
import { GRACE_MINUTES, PERIOD_DAYS } from "../cleaners/performance";
import { arrivalEndsAt } from "./arrival";
import { orderByRank, type Candidate, type JobFacts } from "./eligibility";
import { heldSpans } from "./facts";
import { dispatchPolicy } from "./policy";
import { RANKED_AT_MOST, weigh, type RankingFacts } from "./ranking";
import { forVisit } from "./residential";
import { milesApart, pointOf, type Point } from "./travel";

type Ctx = QueryCtx | MutationCtx;

const DAY = 24 * 3_600_000;
/** The newest of each cleaner's answers and visits read for one comparison. */
const RECENT = 30;

/**
 * Miles, straight line, from this property to the nearest other visit the cleaner holds that day. Null when there is
 * none, or an address isn't on the map. A cleaner's home isn't on record, so it is never assumed.
 */
export async function milesFromNearestVisit(ctx: Ctx, company: Pick<Doc<"companies">, "_id" | "timezone">, job: Doc<"jobs">, cleanerId: Id<"cleaners">, here: Point | null): Promise<number | null> {
  if (!here) return null;
  const day = localParts(job.startsAt, company.timezone).day;
  let nearest: number | null = null;
  for (const other of await heldSpans(ctx, company._id, cleanerId, job._id, { startsAt: job.startsAt, endsAt: job.endsAt }, ["accepted"])) {
    if (localParts(other.startsAt, company.timezone).day !== day) continue;
    const miles = milesApart(here, pointOf(await ctx.db.get(other.propertyId)));
    if (miles !== null && (nearest === null || miles < nearest)) nearest = miles;
  }
  return nearest;
}

/** The distance an offer states, only for a company that keeps drives and only when it is known. */
export async function offerMiles(ctx: Ctx, company: Doc<"companies">, job: Doc<"jobs">, cleanerId: Id<"cleaners">): Promise<number | null> {
  const rules = await forVisit(ctx, company, job);
  if (!dispatchPolicy(rules).driveTime) return null;
  return milesFromNearestVisit(ctx, rules, job, cleanerId, pointOf(await ctx.db.get(job.propertyId)));
}

async function rankingFacts(ctx: Ctx, company: Doc<"companies">, job: Doc<"jobs">, cleanerId: Id<"cleaners">, here: Point | null, now: number): Promise<RankingFacts> {
  const since = now - PERIOD_DAYS * DAY;
  const recent = async (status: "accepted" | "declined" | "expired") =>
    (
      await ctx.db
        .query("assignments")
        .withIndex("by_company_cleaner_status", (q) => q.eq("companyId", company._id).eq("cleanerId", cleanerId).eq("status", status))
        .order("desc")
        .take(RECENT)
    ).filter((row) => row.offeredAt >= since);
  const [accepted, declined, expired] = [await recent("accepted"), await recent("declined"), await recent("expired")];
  const corrected = new Set(
    (
      await ctx.db
        .query("recordDisputes")
        .withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleanerId))
        .order("desc")
        .take(50)
    )
      .filter((row) => row.status !== "upheld")
      .map((row) => `${row.measure}:${row.assignmentId}`),
  );
  const stands = (measure: string, row: Doc<"assignments">) => !corrected.has(`${measure}:${row._id}`) && !corrected.has(`all:${row._id}`);
  const yes = accepted.filter((row) => row.respondedAt !== undefined && stands("responsiveness", row)).length;
  const no = [...declined, ...expired].filter((row) => stands("responsiveness", row)).length;

  let onTime = 0;
  let checkIns = 0;
  const stars: number[] = [];
  for (const row of accepted) {
    const visit = row.checkIn || row.completion ? await ctx.db.get(row.jobId) : null;
    if (!visit) continue;
    if (row.checkIn && stands("punctuality", row)) {
      checkIns += 1;
      if (row.checkIn.at <= arrivalEndsAt(visit) + GRACE_MINUTES * 60_000) onTime += 1;
    }
    const feedback = await ctx.db
      .query("retentionFeedback")
      .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", visit._id))
      .take(5);
    for (const answer of feedback) if (answer.rating !== undefined) stars.push(answer.rating);
  }

  return {
    milesFromOtherVisit: await milesFromNearestVisit(ctx, company, job, cleanerId, here),
    rating: stars.length ? { average: stars.reduce((sum, value) => sum + value, 0) / stars.length, count: stars.length } : null,
    weekMinutes: await weekMinutes(ctx, company, cleanerId, job.startsAt, job._id),
    offers: yes + no > 0 ? { accepted: yes, counted: yes + no } : null,
    onTime: checkIns > 0 ? { onTime, counted: checkIns } : null,
  };
}

/** The candidates in the order this visit's rules ask for: as they came, or by the Owner's weights. */
export async function inOrder(ctx: Ctx, company: Doc<"companies">, job: Doc<"jobs">, candidates: Candidate[], jobView: Pick<JobFacts, "timezone">): Promise<Candidate[]> {
  const rules = await forVisit(ctx, company, job);
  const policy = dispatchPolicy(rules);
  if (policy.ranking !== "weighted" || candidates.length < 2) return candidates;
  const here = pointOf(await ctx.db.get(job.propertyId));
  const now = Date.now();
  const rows: { id: string; facts: RankingFacts }[] = [];
  const on = { ...rules, timezone: jobView.timezone };
  for (const candidate of candidates.slice(0, RANKED_AT_MOST)) rows.push({ id: candidate.cleanerId, facts: await rankingFacts(ctx, on, job, candidate.cleanerId as Id<"cleaners">, here, now) });
  return orderByRank(candidates, weigh(rows, policy.weights, policy.weeklyHoursMark));
}
