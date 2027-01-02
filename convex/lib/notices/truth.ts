/**
 * Whether a notice is still true, asked from the record at the moment it would go. A visit moves again, a cleaner arrives,
 * a booking is finished: the words written before that are wrong, and nothing wrong is sent (docs/notifications/01-matrix.md).
 *
 * Each answer is a sentence for the visit's own timeline. Null: still true.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { liveLink, issueLink } from "../dispatch/links";
import { dispatchPolicy } from "../dispatch/policy";
import type { Actor } from "../events";
import { openConcernsFor } from "../retention/concerns";
import { visitPageLink } from "./facts";

type Ctx = QueryCtx | MutationCtx;
type Obligation = Doc<"noticeObligations">;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const crewOf = async (ctx: Ctx, companyId: Id<"companies">, jobId: Id<"jobs">) =>
  ctx.db
    .query("assignments")
    .withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId))
    .take(100);

export async function stillTrue(ctx: Ctx, row: Obligation, now: number): Promise<string | null> {
  const company = await ctx.db.get(row.companyId);
  if (!company || company.closingAt !== undefined || company.deletedAt !== undefined) return "The company's workspace is closed.";
  if (row.expiresAt !== undefined && now >= row.expiresAt) return "It waited until it was no longer any use to them.";
  const job = row.jobId ? await ctx.db.get(row.jobId) : null;
  if (row.jobId && (!job || job.companyId !== row.companyId)) return "The visit no longer exists.";
  if (job?.migration?.held) return "This visit came from a migration and is held until you release it.";
  const assignment = row.assignmentId ? await ctx.db.get(row.assignmentId) : null;
  if (row.cleanerId && row.assignmentId && assignment?.cleanerId !== row.cleanerId) return "This cleaner is no longer on the visit.";
  switch (row.rule) {
    case "visit_moved":
      if (job!.status === "cancelled") return "The visit was cancelled before this went.";
      return job!.startsAt === row.visitAt ? null : "The visit moved again before this went.";
    case "plan_changed": {
      const newest = row.planRef
        ? await ctx.db
            .query("noticeObligations")
            .withIndex("by_company_plan", (q) => q.eq("companyId", row.companyId).eq("planRef", row.planRef))
            .order("desc")
            .first()
        : null;
      return newest && newest._id !== row._id ? "Their service changed again before this went." : null;
    }
    case "visit_cancelled":
      return job!.status === "cancelled" ? null : "The visit is no longer cancelled.";
    case "reminder_early":
    case "reminder_day_before":
    case "reminder_morning":
    case "reminder_arrival": {
      if (job!.status === "cancelled") return "The visit was cancelled before this went.";
      if (job!.startsAt !== row.visitAt) return "The visit moved before this reminder went.";
      return job!.status !== "scheduled" || now >= job!.startsAt ? "The visit had started before this reminder went." : null;
    }
    case "on_the_way": {
      if (job!.status === "cancelled" || job!.status === "completed") return "The visit was over or cancelled before this went.";
      if (!assignment || assignment.status !== "accepted" || !assignment.departed) return "That cleaner is no longer on their way to this visit.";
      if (job!.startsAt !== row.visitAt) return "The visit moved before this went.";
      return (await crewOf(ctx, row.companyId, job!._id)).some((one) => one.status === "accepted" && one.checkIn) ? "Someone had already arrived when this was due." : null;
    }
    case "running_late": {
      if (job!.status === "cancelled" || job!.status === "completed") return "The visit was over or cancelled before this went.";
      if (!assignment || assignment.status !== "accepted") return "That cleaner is no longer on the visit, so their arrival time is no longer right.";
      if (assignment.checkIn) return "They had arrived before this went.";
      if (!assignment.late || Math.abs(assignment.late.etaAt - row.etaAt!) >= MINUTE) return "They gave another arrival time before this went.";
      return null;
    }
    case "arrived":
      return assignment?.checkIn && job!.status !== "cancelled" ? null : "There is no check-in on the visit any more.";
    case "visit_summary": {
      if (job!.status !== "completed" || job!.completionReview?.decision !== "closed") return "The visit isn't reviewed and closed.";
      return (await openConcernsFor(ctx, row.companyId, job!.customerId)).count > 0 ? "The client has an open concern, so this didn't go." : null;
    }
    case "booking_confirmed": {
      if (row.bookingSessionId) return (await ctx.db.get(row.bookingSessionId))?.status === "confirmed" && job!.status !== "cancelled" && job!.startsAt === row.visitAt ? null : "The booking changed before this went.";
      return job && job.status !== "cancelled" && job.startsAt === row.visitAt ? null : "The booking changed before this went.";
    }
    case "hold_expiring":
    case "hold_released": {
      const booking = row.bookingId ? await ctx.db.get(row.bookingId) : null;
      if (!booking || booking.status === "cancelled" || booking.status === "confirmed") return "They finished or closed the booking before this went.";
      const holds = await ctx.db
        .query("capacityHolds")
        .withIndex("by_company_booking", (q) => q.eq("companyId", booking.companyId).eq("bookingId", booking._id))
        .take(20);
      const live = holds.some((hold) => hold.status === "held" && hold.expiresAt > now);
      if (row.rule === "hold_expiring") return live ? null : "The hold had ended before this went.";
      return live ? "The time is held for them again." : booking.requirements.payment.state === "paid" ? "They paid before this went." : null;
    }
    case "booking_recovery": {
      const session = row.bookingSessionId ? await ctx.db.get(row.bookingSessionId) : null;
      if (!session || session.revokedAt || session.expiresAt <= now) return "The booking's link has ended.";
      return session.status === "active" ? null : "They finished or closed the booking before this went.";
    }
    case "assignment_email":
      if (job!.status !== "scheduled" && job!.status !== "in_progress") return "The visit was over or cancelled before this went.";
      return assignment?.status === "accepted" && job!.startsAt === row.visitAt ? null : "This cleaner is no longer on the visit at that time.";
    case "completion_missing":
      if (!assignment || assignment.status !== "accepted") return "This cleaner is no longer on the visit.";
      if (assignment.completion || job!.completionReportedAt !== undefined) return "They had already reported the visit.";
      return job!.status === "in_progress" ? null : "The visit is already closed.";
    case "report_approved":
      return job!.status === "completed" && job!.completionReview?.decision === "closed" ? null : "The visit isn't reviewed and closed.";
    case "pay_sent":
    case "pay_problem": {
      const payment = row.teamPaymentId ? await ctx.db.get(row.teamPaymentId) : null;
      if (!payment) return "The payment no longer exists.";
      const problem = payment.status === "canceled" || payment.provider?.state === "failed" || payment.provider?.state === "returned";
      return row.rule === "pay_sent" ? (payment.status === "paid" && !problem ? null : "The payment is no longer recorded as paid.") : problem ? null : "The payment went through after all.";
    }
    default:
      return null;
  }
}

/** The private link a notice's words may carry, made or found again for another try. */
export async function linksFor(ctx: MutationCtx, company: Doc<"companies">, row: Obligation, actor: Actor): Promise<{ careLinkId?: Id<"retentionLinks">; actionLinkId?: Id<"actionLinks"> }> {
  const job = row.jobId ? await ctx.db.get(row.jobId) : null;
  if (!job) return {};
  if (row.customerId) return { careLinkId: await visitPageLink(ctx, company, job, actor) };
  const assignment = row.assignmentId ? await ctx.db.get(row.assignmentId) : null;
  if (!assignment || assignment.status !== "accepted") return {};
  const link = (await liveLink(ctx, assignment, "job")) ?? (await issueLink(ctx, { assignment, purpose: "job", expiresAt: Math.max(job.endsAt + dispatchPolicy(company).jobAccessGraceHours * HOUR, Date.now() + 24 * HOUR), actor }));
  return link ? { actionLinkId: link._id } : {};
}
