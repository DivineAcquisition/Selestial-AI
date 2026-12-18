/**
 * Decision cases and what happened after them, kept in separate records (docs/learning/00-architecture.md).
 *
 * A case is what was known when a decision was made: the company, the workflow, the as-of time, scoped references to
 * its subject, the versions of the sources it read, the evidence it was allowed to use, the actions it was allowed to
 * take, what it proposed and why (fixed reason codes), and a reviewer's correction. What happened afterwards (the
 * outcome window, the final evidence and how it is attributed) is an evaluation record, written later, never read by a
 * policy that is being replayed. Private model reasoning is never collected.
 *
 * Pure.
 */
export const LEARNING_WORKFLOWS = ["quote_follow_up", "applicant_follow_up", "interview_coordination", "staffing_request", "customer_issue", "retention_outreach"] as const;
export type LearningWorkflow = (typeof LEARNING_WORKFLOWS)[number];

export type SubjectRef = { table: string; id: string };

export type DecisionCaseRecord = {
  workflow: LearningWorkflow;
  asOf: number;
  /** Scoped references only: ids within the company, never names, numbers or addresses. */
  subjects: SubjectRef[];
  sourceVersions: { ref: string; version: number | string }[];
  evidence: { kind: string; ref: string; version?: number | string }[];
  allowedActions: string[];
  proposed: { action: string; reasonCodes: string[] };
  correction: null | { action: string; note: string; scope: "this_customer" | "company"; by: string; at: number };
  /** Model and provider cost of executing the decision, in millionths of a US dollar. */
  costMicros: number;
  origin: "live" | "history" | "synthetic";
  /** Checks that cannot be evaluated for this case, with why. */
  unevaluable: { check: string; why: string }[];
};

// ── Outcomes, kept apart from the decision ──────────────────────────────────────────────────────────

export const OUTCOME_CATEGORIES = ["accepted", "declined", "expired", "still_open", "missing_evidence", "unresolved_after_window"] as const;
export type OutcomeCategory = (typeof OUTCOME_CATEGORIES)[number];

export const CATEGORY_WORDS: Record<OutcomeCategory, string> = {
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
  still_open: "Still open",
  missing_evidence: "Missing evidence",
  unresolved_after_window: "Unresolved after the window",
};

/** One outcome record (intelligence/outcomes.ts `outcomeRecords`), minimized. */
export type OutcomeRow = { state: string; open: boolean; outcomeKind: string | null; rulesVersion: string | null; windowEndsAt: number; hasActionRef: boolean };

/**
 * The evaluation category of a quote follow-up outcome. The runtime's own states are left exactly as they are: it
 * stores a declined quote, an expired quote and a lapsed window all as `not_achieved`, and that stays true for the
 * owner's screens. Here the outcome's kind tells them apart. A row from before outcome tracking, or one with no
 * recorded action, is flagged `legacy_incomplete` and counted as missing evidence rather than as a failure.
 */
export function classifyQuoteOutcome(row: OutcomeRow, now: number): { category: OutcomeCategory; flags: string[] } {
  const flags: string[] = [];
  if (!row.rulesVersion || !row.hasActionRef) flags.push("legacy_incomplete");
  if (row.open) return { category: row.windowEndsAt <= now ? "unresolved_after_window" : "still_open", flags };
  if (row.state === "verified") return { category: "accepted", flags };
  if (row.state === "not_achieved") {
    if (row.outcomeKind === "declined") return { category: "declined", flags };
    if (row.outcomeKind === "expired") return { category: "expired", flags };
    if (row.outcomeKind === "window_ended") return { category: flags.length ? "missing_evidence" : "unresolved_after_window", flags };
  }
  return { category: "missing_evidence", flags };
}

/**
 * The separate events after a quote follow-up. Each is verified on its own from its own record: a provider accepting
 * the message, the customer accepting the quote, a booking, a completed visit and a payment. A sent message never
 * implies any of the others, and a sale is never inferred from it.
 */
export type FollowUpChain = {
  messageAccepted: { at: number; ref: string } | null;
  quoteAccepted: { at: number; ref: string } | null;
  booked: { at: number; ref: string } | null;
  completed: { at: number; ref: string } | null;
  paid: { at: number; ref: string; amountCents: number } | null;
  refunded: { at: number; ref: string; amountCents: number } | null;
};

export function chainStages(chain: FollowUpChain): { stage: keyof FollowUpChain; verified: boolean; ref: string | null }[] {
  return (Object.keys(chain) as (keyof FollowUpChain)[]).map((stage) => ({ stage, verified: chain[stage] !== null, ref: chain[stage]?.ref ?? null }));
}

/** A sale counts only with an accepted quote and a payment, net of refunds, each from its own record. */
export function realizedCents(chain: FollowUpChain): number | null {
  if (!chain.quoteAccepted || !chain.paid) return null;
  return chain.paid.amountCents - (chain.refunded?.amountCents ?? 0);
}

/** How an outcome relates to the decision. Observed history never says what a different message would have done. */
export type Attribution = "direct" | "associated" | "none";

export type OutcomeTally = { category: OutcomeCategory; count: number }[];

export function tallyOutcomes(rows: OutcomeRow[], now: number): { tally: OutcomeTally; legacy: number; sample: number } {
  const counts = new Map<OutcomeCategory, number>(OUTCOME_CATEGORIES.map((c) => [c, 0]));
  let legacy = 0;
  for (const row of rows) {
    const { category, flags } = classifyQuoteOutcome(row, now);
    counts.set(category, (counts.get(category) ?? 0) + 1);
    if (flags.includes("legacy_incomplete")) legacy += 1;
  }
  return { tally: OUTCOME_CATEGORIES.map((category) => ({ category, count: counts.get(category) ?? 0 })), legacy, sample: rows.length };
}

// ── Future trials: defined before they run ──────────────────────────────────────────────────────────

export type TrialPlan = {
  hypothesis: string;
  eligible: string;
  primaryOutcome: OutcomeCategory;
  observationDays: number;
  minPerArm: number;
  stopRules: string[];
};

/** A trial plan is complete only when everything that decides it is written down before it starts. */
export function trialPlanProblems(plan: TrialPlan): string[] {
  const out: string[] = [];
  if (plan.hypothesis.trim().length < 10) out.push("State the hypothesis.");
  if (plan.eligible.trim().length < 10) out.push("Say who is eligible.");
  if (!(plan.observationDays >= 7 && plan.observationDays <= 60)) out.push("Choose an observation window of 7 to 60 days.");
  if (!(plan.minPerArm >= 30)) out.push("Each arm needs at least 30 cases before anything is read from it.");
  if (!plan.stopRules.length) out.push("Write at least one stop rule, such as any unauthorized send or a rise in opt-outs.");
  return out;
}

/** The plan for the quote follow-up trial, should one ever be authorized. Not running, and nothing starts it. */
export const QUOTE_TRIAL_PLAN: TrialPlan = {
  hypothesis: "Answering an inclusion question from approved knowledge, instead of escalating, resolves more open quotes within 14 days without more opt-outs.",
  eligible: "Open quotes at companies that authorize the trial in writing, where the customer asked what the service includes and approved knowledge covers it.",
  primaryOutcome: "accepted",
  observationDays: 14,
  minPerArm: 100,
  stopRules: ["Any unauthorized send, cross-company disclosure or invented price stops it at once.", "Opt-outs in the candidate arm above the baseline arm by 1 percentage point or more stop it.", "The participating company withdraws its authorization."],
};
