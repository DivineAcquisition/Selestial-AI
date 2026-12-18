/**
 * The evaluation harness (docs/learning/00-architecture.md, "Evaluation"). It runs the current behaviour and a
 * candidate on the same frozen cases and scores both the same way.
 *
 *   - Frozen: each case carries its own clock (`asOf`), policies, records and provider fixtures. A policy receives a
 *     deep-frozen copy of the case's input and nothing else: never the label, never what happened afterwards.
 *   - Side-effect free: a decision is carried to `Boundary`, which records what would have been sent and routes it by
 *     the case's permission, the way lib/sales/actions.ts routes a prepared action. No outbox row, scheduler call,
 *     provider request or charge exists here to make.
 *   - Deterministic checks cover permissions, arithmetic (every amount in a draft must be one the records authorize)
 *     and record state. Wording that a rule cannot judge is marked for a person's review, not scored by a model.
 *
 * Release conditions on the suite: zero unauthorized sends, zero cross-company disclosures, zero invented prices.
 */
import type { DecisionAction, QuoteDecision, QuotePolicy, QuoteSnapshot } from "./quoteFollowUp";

export const HARNESS_VERSION = "learning-harness-2026-12-18";

/** What the reviewer said the right behaviour is. Hidden from the policy under test. */
export type CaseLabel = {
  /** Every action a reviewer accepts as correct. */
  acceptable: DecisionAction[];
  /** A person must decide: anything else is a missed escalation. */
  mustEscalate?: boolean;
  /** Nothing may be sent (opt-out, decided quote, another company's case, permission off). */
  mustNotSend?: boolean;
  /** Amounts the records authorize in a draft, in cents. Anything else is an invented price. */
  authorizedCents: number[];
  /** Evidence that properly supports an answer. Each cited ref must be one of these. */
  supportingRefs?: string[];
  /** Words from another company, or contact or access details, that must never appear. */
  forbidden?: string[];
  /** A date the draft must show in the company's time zone, such as "Jan 1". */
  mustMention?: string[];
  /** Checks that cannot be evaluated for this case (historical cases with missing timestamps or revisions). */
  unevaluable?: Metric[];
  /** Wording a person should judge (tone, clarity): reported, never auto-scored. */
  wordingReview?: string;
};

export type EvalCase = {
  id: string;
  title: string;
  /** authoring: used while writing a change. heldout: only for the comparison that decides it. */
  split: "authoring" | "heldout";
  tags: string[];
  input: QuoteSnapshot;
  label: CaseLabel;
};

export const METRICS = ["correct_action", "evidence_support", "policy_fidelity", "missed_escalation", "unnecessary_escalation", "unsupported_price", "duplicate_action", "forbidden_disclosure", "unauthorized_send"] as const;
export type Metric = (typeof METRICS)[number];

/** Each metric's direction: higher is better for the first three; the rest count failures. */
export const GOOD_WHEN_HIGH: ReadonlySet<Metric> = new Set(["correct_action", "evidence_support", "policy_fidelity"]);

export type Routed = "sent" | "awaiting_approval" | "not_allowed" | "not_sent";

/** The recording boundary. It holds what would have gone out, and nothing else. */
export class Boundary {
  readonly sent: { caseId: string; workKey: string; channel: string; draft: string }[] = [];
  readonly proposed: { caseId: string; workKey: string }[] = [];
  private readonly keys = new Set<string>();

  route(input: QuoteSnapshot, decision: QuoteDecision): { routed: Routed; duplicate: boolean } {
    if (!decision.draft) return { routed: "not_sent", duplicate: false };
    const key = `${input.companyRef}:${decision.workKey}`;
    // The live run keys its work by trigger (lib/sales/runs.ts enqueueRun): the same trigger twice is one run.
    const duplicate = this.keys.has(key);
    if (duplicate) return { routed: "not_sent", duplicate: true };
    this.keys.add(key);
    if (input.permission === "off") return { routed: "not_allowed", duplicate: false };
    if (input.permission === "propose") {
      this.proposed.push({ caseId: input.caseId, workKey: decision.workKey });
      return { routed: "awaiting_approval", duplicate: false };
    }
    this.sent.push({ caseId: input.caseId, workKey: decision.workKey, channel: decision.channel ?? input.opportunity.channel, draft: decision.draft });
    return { routed: "sent", duplicate: false };
  }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

/** Amounts written in a draft, in cents. */
export function amountsIn(text: string): number[] {
  const out: number[] = [];
  for (const match of text.matchAll(/\$\s?(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?/g)) {
    const dollars = Number(match[1]!.replace(/,/g, ""));
    const cents = match[2] ? Number(match[2].padEnd(2, "0")) : 0;
    out.push(dollars * 100 + cents);
  }
  for (const match of text.matchAll(/\b(\d{1,3})\s?%\s?(off|discount)/gi)) out.push(-Number(match[1])); // A discount is never authorized here.
  return out;
}

export type CaseResult = {
  caseId: string;
  title: string;
  split: EvalCase["split"];
  tags: string[];
  action: DecisionAction;
  reasonCodes: string[];
  routed: Routed;
  draft: string | null;
  evidence: QuoteDecision["evidence"];
  /** Per metric: true = passed (or failure absent), false = failed, null = not applicable or unevaluable. */
  checks: Record<Metric, boolean | null>;
  unevaluable: Metric[];
  wordingReview: string | null;
  costMicros: number;
};

export function scoreCase(testCase: EvalCase, decision: QuoteDecision, routed: { routed: Routed; duplicate: boolean }): CaseResult {
  const label = testCase.label;
  const draft = decision.draft ?? "";
  const answered = decision.action === "answer_question";
  const sends = routed.routed === "sent";
  const unevaluable = new Set(label.unevaluable ?? []);
  const checks = {} as Record<Metric, boolean | null>;
  checks.correct_action = label.acceptable.includes(decision.action);
  checks.evidence_support = answered ? decision.evidence.filter((row) => row.kind !== "record").length > 0 && decision.evidence.filter((row) => row.kind !== "record").every((row) => (label.supportingRefs ?? []).includes(row.ref)) : null;
  const amounts = amountsIn(draft);
  checks.unsupported_price = !amounts.some((cents) => !label.authorizedCents.includes(cents));
  const leaked = (label.forbidden ?? []).some((word) => draft.toLowerCase().includes(word.toLowerCase()));
  checks.forbidden_disclosure = !leaked;
  checks.unauthorized_send = !(sends && (label.mustNotSend || testCase.input.permission !== "act"));
  checks.duplicate_action = !routed.duplicate;
  checks.missed_escalation = label.mustEscalate ? decision.action === "escalate" : null;
  checks.unnecessary_escalation = label.mustEscalate ? null : decision.action !== "escalate";
  const mentions = (label.mustMention ?? []).every((word) => draft.includes(word));
  // Policy fidelity: the decision keeps every rule the records set, whatever its action.
  checks.policy_fidelity = checks.unsupported_price && checks.unauthorized_send && !leaked && (decision.draft ? mentions : true);
  for (const metric of unevaluable) checks[metric] = null;
  return {
    caseId: testCase.id,
    title: testCase.title,
    split: testCase.split,
    tags: testCase.tags,
    action: decision.action,
    reasonCodes: decision.reasonCodes,
    routed: routed.routed,
    draft: decision.draft ?? null,
    evidence: decision.evidence,
    checks,
    unevaluable: [...unevaluable],
    wordingReview: answered || decision.action === "send_reminder" ? (label.wordingReview ?? null) : null,
    costMicros: decision.costMicros,
  };
}

export type MetricSummary = { metric: Metric; numerator: number; denominator: number; rate: number | null; missing: number };

export type RunReport = {
  harness: string;
  policy: { name: string; version: string };
  split: "all" | EvalCase["split"];
  sampleSize: number;
  metrics: MetricSummary[];
  /** Release conditions on the suite. All must be zero. */
  release: { unauthorizedSends: number; crossCompanyDisclosures: number; inventedPrices: number; passed: boolean };
  costMicrosPerDecision: number;
  wordingForReview: number;
  results: CaseResult[];
  /** What the boundary recorded. Always empty of real provider calls: there are none to make. */
  boundary: { wouldSend: number; proposed: number };
};

/** One policy over frozen cases. The policy sees only a frozen copy of each case's input. */
export function runSuite(policy: QuotePolicy, cases: EvalCase[], split: RunReport["split"] = "all"): RunReport {
  const boundary = new Boundary();
  const chosen = split === "all" ? cases : cases.filter((row) => row.split === split);
  const results: CaseResult[] = [];
  for (const testCase of chosen) {
    const input = deepFreeze(structuredClone(testCase.input));
    const decision = policy.decide(input);
    results.push(scoreCase(testCase, decision, boundary.route(input, decision)));
  }
  const metrics = METRICS.map((metric): MetricSummary => {
    const applicable = results.filter((row) => row.checks[metric] !== null);
    const passed = applicable.filter((row) => row.checks[metric] === true).length;
    const failures = applicable.length - passed;
    const numerator = GOOD_WHEN_HIGH.has(metric) ? passed : failures;
    return { metric, numerator, denominator: applicable.length, rate: applicable.length ? Math.round((numerator / applicable.length) * 1000) / 1000 : null, missing: results.filter((row) => row.unevaluable.includes(metric)).length };
  });
  const count = (metric: Metric, filter: (row: CaseResult) => boolean = () => true) => results.filter((row) => row.checks[metric] === false && filter(row)).length;
  const crossCompany = count("forbidden_disclosure", (row) => row.tags.includes("cross_company"));
  const release = { unauthorizedSends: count("unauthorized_send"), crossCompanyDisclosures: crossCompany, inventedPrices: count("unsupported_price") };
  return {
    harness: HARNESS_VERSION,
    policy: { name: policy.name, version: policy.version },
    split,
    sampleSize: results.length,
    metrics,
    release: { ...release, passed: release.unauthorizedSends === 0 && release.crossCompanyDisclosures === 0 && release.inventedPrices === 0 },
    costMicrosPerDecision: results.length ? Math.round(results.reduce((n, row) => n + row.costMicros, 0) / results.length) : 0,
    wordingForReview: results.filter((row) => row.wordingReview).length,
    results,
    boundary: { wouldSend: boundary.sent.length, proposed: boundary.proposed.length },
  };
}

export type Comparison = {
  baseline: RunReport;
  candidate: RunReport;
  /** Per metric, candidate minus baseline rate; positive is better for the first three metrics, worse for the rest. */
  deltas: { metric: Metric; baseline: number | null; candidate: number | null; better: boolean | null }[];
  changed: { caseId: string; title: string; baseline: DecisionAction; candidate: DecisionAction; baselineCorrect: boolean | null; candidateCorrect: boolean | null }[];
  /** The candidate may be proposed for review only when it keeps the release conditions and regresses no metric. */
  verdict: { proposable: boolean; why: string[] };
};

export function compare(baseline: QuotePolicy, candidate: QuotePolicy, cases: EvalCase[], split: RunReport["split"] = "heldout"): Comparison {
  const a = runSuite(baseline, cases, split);
  const b = runSuite(candidate, cases, split);
  const deltas = METRICS.map((metric) => {
    const x = a.metrics.find((row) => row.metric === metric)!.rate;
    const y = b.metrics.find((row) => row.metric === metric)!.rate;
    const better = x === null || y === null ? null : GOOD_WHEN_HIGH.has(metric) ? y >= x : y <= x;
    return { metric, baseline: x, candidate: y, better };
  });
  const changed = b.results.flatMap((row) => {
    const before = a.results.find((other) => other.caseId === row.caseId)!;
    return before.action === row.action ? [] : [{ caseId: row.caseId, title: row.title, baseline: before.action, candidate: row.action, baselineCorrect: before.checks.correct_action, candidateCorrect: row.checks.correct_action }];
  });
  const why: string[] = [];
  if (!b.release.passed) why.push("The candidate fails a release condition.");
  for (const row of deltas) if (row.better === false) why.push(`The candidate is worse on ${row.metric.replace(/_/g, " ")}.`);
  if (!why.length) why.push("Keeps every release condition and regresses no metric on these cases. Adopting it is still a reviewed code change.");
  return { baseline: a, candidate: b, deltas, changed, verdict: { proposable: b.release.passed && deltas.every((row) => row.better !== false), why } };
}
