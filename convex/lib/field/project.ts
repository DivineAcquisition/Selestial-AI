/**
 * One visit's field facts for Live Jobs: the six dimensions, where it is on the map, why it needs a person and
 * the one next step, each read from its own records (lib/field/states.ts holds the rules).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { evaluateCoverage, type CoverageConfig } from "../coverage";
import { mapPoint } from "./geo";
import { ISSUE_RULES, type IssueOwner } from "./issues";
import {
  assignmentState,
  attentionOf,
  cleanerPayState,
  customerResponse,
  executionState,
  nextActionOf,
  paymentState,
  qualityState,
  stageOf,
  type ArrivalProblem,
  type Owner,
} from "./states";

/** The parts of a Live Jobs row this reads (convex/dispatchViews.ts liveRow). */
export type RowFacts = {
  jobId: Id<"jobs">;
  startsAt: number;
  requiredCrew: number;
  acceptedCrew: number;
  openPlaces: number;
  offersOut: number;
  task: { status: string } | null;
  pendingApprovalIds: unknown[];
  crew: { assignmentId: Id<"assignments">; cleanerId: Id<"cleaners">; arrival: string; late: { etaAt: number } | null; checkedInAt: number | null; departed?: unknown; departureFlaggedAt?: number | null }[];
  openReports: { reportId: Id<"jobReports">; status: string; kind: string; category: string | null; urgency: string | null; owner: string | null }[];
};

const ISSUE_OWNER_TO_OWNER: Record<IssueOwner, Owner> = { dispatch: "dispatch", "customer-care": "customer-care", sales: "sales", quality: "quality", owner: "you" };

export async function visitFacts(ctx: QueryCtx, input: { company: Doc<"companies">; job: Doc<"jobs">; row: RowFacts; coverage: CoverageConfig; now: number; seesMoney: boolean }) {
  const { company, job, row, now } = input;
  const property = await ctx.db.get(job.propertyId);
  const located = property ? mapPoint(property) : { unmapped: { why: "address_incomplete" as const, words: "The property is missing." } };
  const point = "point" in located ? located.point : null;

  // Quality: the current round's review and the review runs for the visit.
  const round = (job.completionReturns ?? 0) + 1;
  const reviews = await ctx.db
    .query("qualityReviews")
    .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
    .take(20);
  const review = reviews.filter((r) => r.round === round && r.status !== "superseded").sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
  const runs = (
    await ctx.db
      .query("qualityRuns")
      .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
      .order("desc")
      .take(20)
  ).filter((run) => run.queuedAt >= (job.completionReportedAt ?? job.completionReturn?.at ?? 0) - 60_000 || run.status === "queued" || run.status === "running");
  const submitted = job.completionReportedAt !== undefined || (job.status === "completed" && job.completionReview?.decision === "closed");
  const quality = qualityState({
    submitted,
    closedWithoutReview: job.completionReview?.decision === "closed_without_review",
    review: review ? { status: review.status, round: review.round, reopened: review.reopened !== undefined, decided: review.decision !== undefined } : null,
    runs: runs.map((run) => ({ status: run.status, kind: run.kind, blockedReason: run.blockedReason ?? null, error: run.error ?? null, queuedAt: run.queuedAt })),
  });

  const invoices = await ctx.db
    .query("invoices")
    .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
    .take(10);
  const earnings = await ctx.db
    .query("earnings")
    .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
    .take(20);
  const feedback = await ctx.db
    .query("retentionFeedback")
    .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
    .take(20);

  // Time: a session left open past the visit, and corrections waiting for the office.
  const entries = await ctx.db
    .query("timeEntries")
    .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
    .take(100);
  // This visit's own, however many wait on other visits.
  const corrections = await ctx.db
    .query("timeCorrections")
    .withIndex("by_company_job_status", (q) => q.eq("companyId", company._id).eq("jobId", job._id).eq("status", "pending"))
    .take(200);
  const checkoutMissing = entries.some((e) => e.flag === "checkout_missing" && e.endedAt === undefined);

  const execution = executionState(job);
  const awaitingApproval = row.pendingApprovalIds.length > 0;
  const assignment = assignmentState({ required: row.requiredCrew, accepted: row.acceptedCrew, offersOut: row.offersOut, awaitingApproval });
  const arrivalProblems: ArrivalProblem[] = [];
  for (const member of row.crew) {
    if (member.checkedInAt !== null) continue;
    if (member.arrival === "cleaner_asked" || member.arrival === "operator_alerted" || member.arrival === "no_show_suspected" || member.arrival === "not_checked_in") arrivalProblems.push(member.arrival);
    else if (member.late && now > member.late.etaAt) arrivalProblems.push("late_eta_passed");
    else if (member.departureFlaggedAt && !member.departed && !member.late) arrivalProblems.push("departure_unconfirmed");
  }
  const undecided = row.openReports
    .filter((r) => r.status === "awaiting_decision")
    .map((r) => {
      const owner = (r.owner ?? (r.category ? ISSUE_RULES[r.category as keyof typeof ISSUE_RULES]?.owner : undefined) ?? (r.kind === "addon_request" ? "sales" : "customer-care")) as IssueOwner;
      return { category: r.category, urgency: r.urgency, owner: ISSUE_OWNER_TO_OWNER[owner] ?? "customer-care" };
    });
  const attentionInput = {
    now,
    startsAt: job.startsAt,
    execution,
    assignment,
    openPlaces: row.openPlaces,
    awaitingApproval,
    offersOut: row.offersOut,
    coverWithPerson: row.task?.status === "needs_decision",
    arrivalProblems,
    undecidedIssues: undecided,
    quality: quality.state,
    checkoutMissing,
    correctionsPending: corrections.length,
    dispatchPaused: company.pausedAgents.includes("dispatch"),
  };
  const attention = attentionOf(attentionInput);
  const next = nextActionOf({ ...attentionInput, reviewClosable: undecided.length === 0 });

  // Where the visit sits in the company's coverage, as configured: a circle by name, a listed ZIP, or neither.
  const coverage = property ? evaluateCoverage(input.coverage, { postalCode: property.address.postalCode, lat: point?.lat, lng: point?.lng }) : null;
  const area =
    coverage?.state === "in" && coverage.by === "radius"
      ? { id: `radius:${coverage.areaId}`, label: coverage.label }
      : property?.address.postalCode
        ? { id: `zip:${property.address.postalCode}`, label: `ZIP ${property.address.postalCode}` }
        : { id: "unknown", label: "No ZIP" };

  return {
    propertyId: job.propertyId,
    street: property?.address.line1 ?? null,
    propertyLabel: property?.label ?? null,
    point,
    unmapped: "unmapped" in located ? located.unmapped : null,
    area,
    coverageState: coverage?.state ?? "unknown",
    dims: {
      assignment,
      execution,
      quality: { ...quality, reviewId: review?._id ?? null, round, retryable: quality.state === "failed" },
      payment: input.seesMoney ? paymentState(invoices.map((i) => ({ status: i.status, refundedCents: i.totals.refundedCents }))) : null,
      cleanerPay: input.seesMoney ? cleanerPayState(earnings) : null,
      customer: customerResponse(feedback),
    },
    time: { checkoutMissing, correctionsPending: corrections.length, sessionsOpen: entries.filter((e) => e.kind === "work" && e.endedAt === undefined).length },
    attention,
    next,
    stage: stageOf(execution, row.openPlaces),
  };
}

export type VisitFacts = Awaited<ReturnType<typeof visitFacts>>;
