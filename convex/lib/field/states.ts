/**
 * One visit, six independent dimensions. Each is worked out from its own records and never from another
 * dimension: a completed visit is not a reviewed one, a reviewed one is not a paid one, and a paid one says
 * nothing about the cleaner's pay. Pure, so every rule is tested (convex/fieldStates.test.ts).
 *
 * | Dimension          | Read from                                   | Values |
 * |--------------------|---------------------------------------------|--------|
 * | Assignment         | assignments + approvals (lib/dispatch/crew)  | unassigned, awaiting_approval, offered, partially_accepted, accepted |
 * | Execution          | jobs.status + jobs.completionReportedAt      | scheduled, in_progress, submitted, completed, canceled |
 * | Quality            | qualityReviews + qualityRuns                 | not_submitted, pending, reviewing, needs_evidence, concern, human_decision, complete, blocked, failed |
 * | Payment            | invoices                                     | not_invoiced, unpaid, paid, refunded |
 * | Cleaner pay        | earnings                                     | not_calculated, unreviewed, approved, paid |
 * | Customer response  | retentionFeedback                            | no_feedback, satisfied, concern |
 *
 * Quality's "complete" means a review ran against the evidence on record and the standard that applied and
 * detected nothing that needs a person. A blocked, failed, queued or missing review is never "complete".
 */

export type AssignmentState = "unassigned" | "awaiting_approval" | "offered" | "partially_accepted" | "accepted";
export type ExecutionState = "scheduled" | "in_progress" | "submitted" | "completed" | "canceled";
export type QualityState = "not_submitted" | "pending" | "reviewing" | "needs_evidence" | "concern" | "human_decision" | "complete" | "blocked" | "failed";
export type PaymentState = "not_invoiced" | "unpaid" | "paid" | "refunded";
export type CleanerPayState = "not_calculated" | "unreviewed" | "approved" | "paid";
export type CustomerResponse = "no_feedback" | "satisfied" | "concern";

export type Owner = "dispatch" | "quality" | "customer-care" | "sales" | "retention" | "cleaner" | "you";

export function assignmentState(input: { required: number; accepted: number; offersOut: number; awaitingApproval: boolean }): AssignmentState {
  if (input.accepted >= input.required) return "accepted";
  if (input.accepted > 0) return "partially_accepted";
  if (input.offersOut > 0) return "offered";
  if (input.awaitingApproval) return "awaiting_approval";
  return "unassigned";
}

export function executionState(job: { status: "scheduled" | "in_progress" | "completed" | "cancelled"; completionReportedAt?: number | null }): ExecutionState {
  if (job.status === "cancelled") return "canceled";
  if (job.status === "completed") return "completed";
  if (job.completionReportedAt !== undefined && job.completionReportedAt !== null) return "submitted";
  return job.status === "in_progress" ? "in_progress" : "scheduled";
}

export type ReviewFacts = { status: "queued" | "ready" | "waiting_on_evidence" | "needs_decision" | "approved" | "case_opened" | "superseded" | "not_reviewed"; round: number; reopened: boolean; decided: boolean };
export type RunFacts = { status: "queued" | "running" | "done" | "skipped" | "blocked" | "failed" | "cancelled"; kind: string; blockedReason?: string | null; error?: string | null; queuedAt: number };

export type QualityProjection = { state: QualityState; why: string | null };

/**
 * The visit's Quality state for its current completion round. `review` is the current round's review, if any;
 * `runs` are the review runs for the visit (completion_submitted and evidence_added), newest first.
 */
export function qualityState(input: { submitted: boolean; closedWithoutReview: boolean; review: ReviewFacts | null; runs: RunFacts[] }): QualityProjection {
  const reviewRuns = input.runs.filter((run) => run.kind === "completion_submitted" || run.kind === "evidence_added");
  const latest = reviewRuns[0] ?? null;
  const active = reviewRuns.find((run) => run.status === "running") ?? reviewRuns.find((run) => run.status === "queued") ?? null;
  const review = input.review && input.review.status !== "superseded" ? input.review : null;
  if (!input.submitted && !review) {
    return { state: "not_submitted", why: input.closedWithoutReview ? "Closed by a person without a crew submission, so there was nothing for Quality to review." : null };
  }
  // A review that already concluded can be reopened by new evidence or a complaint: a person decides again.
  if (review && review.reopened) return { state: "human_decision", why: "New evidence or a complaint arrived after the review. A person decides again." };
  if (!review) {
    if (active) return active.status === "running" ? { state: "reviewing", why: null } : { state: "pending", why: null };
    if (latest?.status === "blocked") return { state: "blocked", why: latest.blockedReason ?? "Quality's agent work is not running." };
    if (latest?.status === "failed") return { state: "failed", why: latest.error ?? "The review did not finish after several attempts." };
    if (latest?.status === "cancelled" || latest?.status === "skipped") return { state: "failed", why: "The review was not carried out." };
    // Submitted with no review and no run at all: the record is missing a review. Never read as a pass.
    return { state: "pending", why: latest ? null : "No review has started for this submission yet." };
  }
  // New evidence for a concluded review is being read again.
  if (active && (review.status === "ready" || review.status === "approved")) return { state: active.status === "running" ? "reviewing" : "pending", why: "New evidence arrived; Quality is reading it with the rest." };
  switch (review.status) {
    case "queued":
      return { state: "pending", why: null };
    case "waiting_on_evidence":
      return { state: "needs_evidence", why: null };
    case "case_opened":
      return { state: "concern", why: null };
    case "needs_decision":
      return { state: "human_decision", why: null };
    case "ready":
    case "approved":
      // A newer run that is blocked or failed for evidence that arrived later keeps the earlier conclusion, and says so.
      if (latest && (latest.status === "blocked" || latest.status === "failed") && latest.kind === "evidence_added") return { state: "complete", why: `Newer evidence has not been reviewed: ${latest.status === "blocked" ? (latest.blockedReason ?? "Quality is not running") : "the review failed"}.` };
      return { state: "complete", why: null };
    case "not_reviewed":
      return { state: "failed", why: "Recorded as not reviewed." };
    default:
      return { state: "pending", why: null };
  }
}

export function paymentState(invoices: { status: "draft" | "open" | "paid" | "void"; refundedCents: number }[]): PaymentState {
  const live = invoices.filter((row) => row.status !== "void");
  if (live.length === 0) return "not_invoiced";
  if (live.some((row) => row.refundedCents > 0)) return "refunded";
  if (live.every((row) => row.status === "paid")) return "paid";
  return "unpaid";
}

export function cleanerPayState(earnings: { status: "calculated" | "needs_review" | "approved" | "payment_started" | "paid" | "void" }[]): CleanerPayState {
  const live = earnings.filter((row) => row.status !== "void");
  if (live.length === 0) return "not_calculated";
  if (live.every((row) => row.status === "paid")) return "paid";
  if (live.every((row) => row.status === "approved" || row.status === "payment_started" || row.status === "paid")) return "approved";
  return "unreviewed";
}

export function customerResponse(feedback: { rating?: number; issue?: unknown }[]): CustomerResponse {
  if (feedback.length === 0) return "no_feedback";
  if (feedback.some((row) => row.issue !== undefined || (row.rating !== undefined && row.rating <= 3))) return "concern";
  return "satisfied";
}

// ── Needs attention and the next action ───────────────────────────────────────────────────────────

export type ArrivalProblem = "not_checked_in" | "cleaner_asked" | "operator_alerted" | "no_show_suspected" | "late_eta_passed" | "departure_unconfirmed";

export type AttentionInput = {
  now: number;
  startsAt: number;
  execution: ExecutionState;
  assignment: AssignmentState;
  openPlaces: number;
  awaitingApproval: boolean;
  /** Offers nobody has answered yet. A crew that is partly accepted may have none out. */
  offersOut: number;
  /** Dispatch asked a person how to cover the open place: nothing more happens on its own. */
  coverWithPerson: boolean;
  arrivalProblems: ArrivalProblem[];
  undecidedIssues: { category: string | null; urgency: string | null; owner: Owner }[];
  quality: QualityState;
  checkoutMissing: boolean;
  correctionsPending: number;
  dispatchPaused: boolean;
};

export type Attention = { code: string; words: string };

/** Hours before the start within which an unstaffed visit needs attention. */
export const STAFFING_ATTENTION_HOURS = 24;

/** Why the visit needs a person, each reason on its own. Empty means nothing needs a person now. */
export function attentionOf(input: AttentionInput): Attention[] {
  const out: Attention[] = [];
  if (input.execution === "canceled" || input.execution === "completed") {
    if (input.quality === "human_decision" || input.quality === "concern") out.push({ code: "quality_decision", words: "Quality needs a person's decision." });
    if (input.checkoutMissing) out.push({ code: "checkout_missing", words: "A cleaner's check-out is missing." });
    if (input.correctionsPending) out.push({ code: "time_correction", words: `${input.correctionsPending} time ${input.correctionsPending === 1 ? "correction waits" : "corrections wait"} for a decision.` });
    return out;
  }
  if (input.awaitingApproval) out.push({ code: "approval", words: "Dispatch's proposal waits for your approval." });
  if (input.openPlaces > 0 && input.execution === "scheduled" && input.startsAt - input.now <= STAFFING_ATTENTION_HOURS * 3_600_000) {
    out.push({ code: "staffing", words: `${input.openPlaces} ${input.openPlaces === 1 ? "place is" : "places are"} not accepted yet, within a day of the visit.` });
  }
  if (input.openPlaces > 0 && input.execution === "in_progress" && input.coverWithPerson) out.push({ code: "staffing", words: `${input.openPlaces} ${input.openPlaces === 1 ? "place has" : "places have"} no cleaner on a visit that is under way.` });
  const worst = ["no_show_suspected", "operator_alerted", "cleaner_asked", "late_eta_passed", "not_checked_in"].find((code) => input.arrivalProblems.includes(code as ArrivalProblem));
  if (!worst && input.arrivalProblems.includes("departure_unconfirmed")) out.push({ code: "departure", words: "It starts soon, and a cleaner has not said they are on the way." });
  if (worst) out.push({ code: "arrival", words: worst === "no_show_suspected" ? "Possible no-show: a person confirms." : worst === "late_eta_passed" ? "A cleaner's ETA has passed without a check-in." : "A cleaner has not checked in after the arrival window." });
  for (const issue of input.undecidedIssues) out.push({ code: "issue", words: issue.urgency === "urgent" ? "An urgent issue from the crew is waiting for a response." : "An issue from the crew is waiting for a response." });
  if (input.quality === "human_decision" || input.quality === "concern") out.push({ code: "quality_decision", words: "Quality needs a person's decision." });
  if (input.quality === "blocked") out.push({ code: "quality_blocked", words: "Quality could not review this visit. A person reviews it." });
  if (input.quality === "failed") out.push({ code: "quality_failed", words: "Quality's review did not finish. Retry it or review it yourself." });
  if (input.checkoutMissing) out.push({ code: "checkout_missing", words: "A cleaner's check-out is missing." });
  if (input.correctionsPending) out.push({ code: "time_correction", words: `${input.correctionsPending} time ${input.correctionsPending === 1 ? "correction waits" : "corrections wait"} for a decision.` });
  return out;
}

export type NextAction = { words: string; owner: Owner };

/** One next step and who owns it. Worked out in order of what blocks the visit most. */
export function nextActionOf(input: AttentionInput & { reviewClosable: boolean }): NextAction | null {
  if (input.execution === "canceled") return null;
  if (input.awaitingApproval) return { words: "Approve or change Dispatch's proposed cleaner.", owner: "you" };
  if (input.execution === "scheduled" && input.openPlaces > 0) {
    if (input.offersOut > 0) return { words: "Waiting for the offered cleaner to answer.", owner: "dispatch" };
    if (input.coverWithPerson) return { words: input.openPlaces === 1 ? "Decide how to cover the open place." : "Decide how to cover the open places.", owner: "you" };
    return input.dispatchPaused ? { words: "Dispatch is paused. Offer the visit to a cleaner yourself.", owner: "you" } : { words: "Find a cleaner for the open place.", owner: "dispatch" };
  }
  if (input.execution === "in_progress" && input.openPlaces > 0 && input.coverWithPerson) return { words: input.openPlaces === 1 ? "Decide how to cover the open place." : "Decide how to cover the open places.", owner: "you" };
  if (input.arrivalProblems.includes("no_show_suspected")) return { words: "Confirm the no-show or record that the cleaner is coming.", owner: "you" };
  if (input.arrivalProblems.includes("operator_alerted")) return { words: "Call the cleaner: they have not checked in.", owner: "you" };
  if (input.arrivalProblems.some((problem) => problem !== "departure_unconfirmed")) return { words: "Reach the cleaner who has not checked in.", owner: "dispatch" };
  if (input.arrivalProblems.length) return { words: "Check that the cleaner is on the way.", owner: "you" };
  const issue = input.undecidedIssues[0];
  if (issue) return { words: "Respond to the crew's issue.", owner: issue.owner };
  if (input.execution === "scheduled") return { words: "Crew arrives in the window.", owner: "cleaner" };
  if (input.execution === "in_progress") return { words: "Crew finishes and submits the visit.", owner: "cleaner" };
  switch (input.quality) {
    case "pending":
    case "reviewing":
      return { words: "Quality reviews the submission.", owner: "quality" };
    case "needs_evidence":
      return { words: "Cleaner sends the evidence Quality asked for.", owner: "cleaner" };
    case "concern":
    case "human_decision":
      return { words: "Decide on Quality's finding.", owner: "you" };
    case "blocked":
      return { words: "Review the visit yourself: Quality could not run.", owner: "you" };
    case "failed":
      return { words: "Retry Quality's review, or review the visit yourself.", owner: "you" };
    default:
      break;
  }
  if (input.checkoutMissing || input.correctionsPending) return { words: "Settle the crew's time record.", owner: "you" };
  if (input.execution === "submitted" && input.reviewClosable) return { words: "Close the visit. Closing it approves no pay.", owner: "you" };
  return null;
}

// ── Summary figures ────────────────────────────────────────────────────────────────────────────────

/**
 * The day's figures. They overlap on purpose and are never added together:
 *  - scheduled: every visit in the range that is not canceled.
 *  - awaitingConfirmation: not canceled or completed, and at least one required place is not accepted.
 *  - inProgress: a cleaner checked in (or the office started it) and the crew has not all submitted.
 *  - qualityPending: submitted, and Quality has not concluded (pending, reviewing, waiting on evidence).
 *  - needsAttention: at least one reason in attentionOf.
 *  - completed: closed by a person (execution "completed").
 */
export type Summary = { scheduled: number; awaitingConfirmation: number; inProgress: number; qualityPending: number; needsAttention: number; completed: number };

export function summarize(rows: { execution: ExecutionState; openPlaces: number; quality: QualityState; attention: Attention[] }[]): Summary {
  const live = rows.filter((row) => row.execution !== "canceled");
  return {
    scheduled: live.length,
    awaitingConfirmation: live.filter((row) => row.execution !== "completed" && row.openPlaces > 0).length,
    inProgress: live.filter((row) => row.execution === "in_progress").length,
    qualityPending: live.filter((row) => row.quality === "pending" || row.quality === "reviewing" || row.quality === "needs_evidence").length,
    needsAttention: live.filter((row) => row.attention.length > 0).length,
    completed: live.filter((row) => row.execution === "completed").length,
  };
}

/** The board's operational columns. Quality is shown on each card, not as a column. */
export type Stage = "unconfirmed" | "confirmed" | "in_progress" | "submitted" | "completed";
export function stageOf(execution: ExecutionState, openPlaces: number): Stage | null {
  if (execution === "canceled") return null;
  if (execution === "completed") return "completed";
  if (execution === "submitted") return "submitted";
  if (execution === "in_progress") return "in_progress";
  return openPlaces > 0 ? "unconfirmed" : "confirmed";
}
