/**
 * Screening one application against its role's rules. Pure: the rules, the form it was answered on and the
 * recorded answers go in, and three separate findings come out.
 *
 *  1. Requirements: met, not met, unknown, conflicting, not applicable, or for a person. Points never touch these.
 *  2. Role match: the preferred rules' points, as a range while anything is unanswered. Never one number until
 *     every applicable preference is known, and never a zero where nothing was configured.
 *  3. Evidence: how much of the applicable points is known.
 *
 * The same answers give the same result whoever gave them: nothing here is passed a name, a contact, a source,
 * a time or a file, and nothing calls a model.
 */
import { answerIs } from "../formDefinition";
import { answerWords, visibleFields, type Field } from "../form";
import type { Answer, Answers } from "../schema";
import { daysCovered, expectation, readableFields } from "./rules";
import type { EvidenceSource, Rubric, Rule, RuleState, RuleTest, Standing } from "./shapes";

export { EVIDENCE_SOURCES, RULE_STATES, STANDINGS } from "./shapes";
export type { EvidenceSource, RuleState, Standing } from "./shapes";
export const SOURCE_NAMES: Record<EvidenceSource, string> = {
  form: "the application form",
  applicant_link: "a follow-up answer the applicant sent on their own link",
  phone: "a phone screen",
  email_reply: "the applicant's reply, checked by a person",
  document: "a document, checked by a person",
  office: "the office",
};

/** What is known, after corrections: the answers that stand, where each came from, and the ones two sources disagree on. */
export type Known = {
  answers: Answers;
  sources: Record<string, { source: EvidenceSource; at: number }>;
  conflicts: Record<string, { submitted: Answer; recorded: Answer; source: EvidenceSource }>;
  /** What a person found for a rule left to them. */
  checks: Record<string, "met" | "unmet">;
};

export type RuleResult = {
  key: string;
  label: string;
  use: Rule["use"];
  state: RuleState;
  /** The structured answer, as the applicant's own words or choices. */
  answer: string;
  needs: string;
  /** Why it stands where it does. */
  why: string;
  source: EvidenceSource | null;
  at: number | null;
  weight: number;
  earned: number;
  ask: string;
  field: string;
  /** The question whose missing answer leaves this unknown. Null when it is known, or was never asked. */
  missing: string | null;
};

export type Requirement = "met" | "unmet" | "conflicting" | "unknown" | "review" | "none";
export type Match = {
  results: RuleResult[];
  requirement: Requirement;
  /** Points: `applicable` is everything that counts for this person, `earned` what is met, `unknown` what isn't known. */
  points: { applicable: number; earned: number; unknown: number };
  /** Percent of the applicable points, unrounded. Null when the role gives no points. */
  low: number | null;
  high: number | null;
  /** Known applicable points over all applicable points, percent. Null when the role gives no points. */
  coverage: number | null;
  /** Every required and preferred rule is known, and nothing conflicts. */
  complete: boolean;
  /** Rules that can't be answered because the application never asked. A setup problem, never the applicant's. */
  notAsked: string[];
};

export function passes(test: RuleTest, value: Answer): boolean | null {
  switch (test.kind) {
    case "one_of":
      return test.values.some((wanted) => answerIs(value, wanted));
    case "at_least":
      return typeof value === "number" ? value >= test.value : null;
    case "includes": {
      if (!Array.isArray(value)) return null;
      const has = test.values.filter((wanted) => value.includes(wanted)).length;
      return test.match === "all" ? has === test.values.length : has >= (test.atLeast ?? 1);
    }
    case "hours": {
      if (!Array.isArray(value)) return null;
      const days = daysCovered(value, test);
      return test.match === "all" ? days.length === test.days.length : days.length >= (test.atLeast ?? 1);
    }
    case "by_date":
      return typeof value === "string" ? value <= test.date : null;
    case "person_reviews":
      return null;
  }
}

const empty = (value: Answer | undefined) => value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

/** The percent as shown. Anything not whole keeps one decimal, so 79.6 is never shown as 80. */
export function percentWords(value: number): string {
  const tenths = Math.floor(value * 10 + 1e-9) / 10;
  return Number.isInteger(tenths) ? String(tenths) : tenths.toFixed(1);
}

export function matchWords(match: Pick<Match, "low" | "high">): string {
  if (match.low === null || match.high === null) return "No score configured";
  return match.low === match.high ? `${percentWords(match.low)}/100` : `${percentWords(match.low)}–${percentWords(match.high)} possible`;
}

export function evaluateMatch(rubric: Rubric, fields: Field[], known: Known): Match {
  const { answers } = known;
  // A question hidden by an earlier answer was not asked of this person: whatever was stored under it is not read.
  const shown = new Set(visibleFields(fields, answers).map((field) => field.key));
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const readable = new Set(readableFields(fields).map((field) => field.key));
  const notAsked: string[] = [];

  const results = rubric.rules.map((rule): RuleResult => {
    const field = byKey.get(rule.field);
    const value = shown.has(rule.field) ? answers[rule.field] : undefined;
    const from = value !== undefined ? (known.sources[rule.field] ?? { source: "form" as const, at: 0 }) : null;
    const base = { key: rule.key, label: rule.label, use: rule.use, field: rule.field, needs: expectation(rule.test), answer: answerWords(value, field?.kind), source: from?.source ?? null, at: from?.at || null, weight: rule.weight, earned: 0, ask: rule.ask };
    const done = (state: RuleState, why: string, missing: string | null = null): RuleResult => ({ ...base, state, why, missing, earned: state === "met" ? rule.weight : 0 });

    if (rule.onlyIf) {
      const parent = shown.has(rule.onlyIf.field) ? answers[rule.onlyIf.field] : undefined;
      if (known.conflicts[rule.onlyIf.field]) return done("conflicting", "It depends on an answer two sources disagree on.");
      if (empty(parent)) return done("unknown", "It depends on an answer that is missing.", byKey.has(rule.onlyIf.field) ? rule.onlyIf.field : null);
      if (!answerIs(parent, rule.onlyIf.equals)) return done("not_applicable", `Only counts when the answer to an earlier question is "${rule.onlyIf.equals}".`);
    }
    // A corrupt or no longer permitted rule is never guessed at.
    if (!field || !readable.has(rule.field)) {
      notAsked.push(rule.key);
      return done(rule.use === "manual" ? "review" : "unknown", "This application did not ask.");
    }
    if (!shown.has(rule.field)) return done("not_applicable", "An earlier answer means this wasn't asked.");
    if (rule.use === "manual" || rule.test.kind === "person_reviews") {
      const found = known.checks[rule.key];
      return found ? done(found, found === "met" ? "A person checked it." : "A person checked it, and it is not met.") : done("review", empty(value) ? "Not answered. A person checks it." : "A person checks this answer.");
    }
    const conflict = known.conflicts[rule.field];
    if (conflict) {
      // Two answers that lead to the same result still need a person: which one is true matters for the work itself.
      return done("conflicting", `The application says "${answerWords(conflict.submitted, field.kind)}"; ${SOURCE_NAMES[conflict.source]} says "${answerWords(conflict.recorded, field.kind)}".`);
    }
    if (empty(value)) return done("unknown", "Not answered.", rule.field);
    const passed = passes(rule.test, value!);
    return passed === null ? done("unknown", "The answer can't be read for this.") : done(passed ? "met" : "unmet", passed ? "The answer meets it." : "The answer doesn't meet it.");
  });

  const needed = results.filter((row) => row.use !== "preferred");
  const has = (state: RuleState) => needed.some((row) => row.state === state);
  // Requirements that all dropped out checked nothing about this person: that is for a person to look at, never "met".
  const requirement: Requirement = needed.every((row) => row.state === "not_applicable") ? (needed.length ? "review" : "none") : has("unmet") ? "unmet" : has("conflicting") ? "conflicting" : has("unknown") ? "unknown" : has("review") ? "review" : "met";

  const preferred = results.filter((row) => row.use === "preferred" && row.state !== "not_applicable");
  const sum = (rows: RuleResult[], pick: (row: RuleResult) => number) => rows.reduce((total, row) => total + pick(row), 0);
  const applicable = sum(preferred, (row) => row.weight);
  const earned = sum(preferred, (row) => row.earned);
  const unknown = sum(preferred.filter((row) => row.state === "unknown" || row.state === "conflicting" || row.state === "review"), (row) => row.weight);
  // Multiplied before dividing, so an exact 80 is exactly 80 and nothing below it ever rounds up to it.
  const percent = (part: number) => (applicable > 0 ? (part * 100) / applicable : null);
  return {
    results,
    requirement,
    points: { applicable, earned, unknown },
    low: percent(earned),
    high: percent(earned + unknown),
    coverage: percent(applicable - unknown),
    complete: results.every((row) => row.state !== "unknown" && row.state !== "conflicting"),
    notAsked,
  };
}

export const STANDING_WORDS: Record<Standing, string> = {
  ready: "Ready for review",
  needs_information: "Needs information",
  mismatch: "Requirement mismatch",
  conflict: "Answers conflict",
  person: "A person needs to check",
  not_scored: "Not screened by rules",
};

export function standingOf(match: Pick<Match, "requirement" | "complete" | "results">): Standing {
  if (match.requirement === "unmet") return "mismatch";
  if (match.results.some((row) => row.state === "conflicting")) return "conflict";
  if (!match.complete) return "needs_information";
  if (match.requirement === "review") return "person";
  return "ready";
}

export const NOTHING_APPLIED = "None of the role's requirements applied to them, so nothing was checked. Look at their answers and decide.";
/** Whether the role requires something, and none of it applied to this person. */
export function nothingApplied(match: Pick<Match, "results">): boolean {
  const needed = match.results.filter((row) => row.use !== "preferred");
  return needed.length > 0 && needed.every((row) => row.state === "not_applicable");
}

/** The next useful step for a person, and what could change the result. Never "decline". */
export function nextStepWords(match: Match): string {
  const names = (states: RuleState[], uses: Rule["use"][] = ["required", "preferred", "manual"]) => match.results.filter((row) => states.includes(row.state) && uses.includes(row.use)).map((row) => row.label);
  const unmet = names(["unmet"], ["required", "manual"]);
  if (unmet.length) return `Not met: ${unmet.join("; ")}. Check with them before deciding: a corrected answer changes this, points don't.`;
  const conflicting = names(["conflicting"]);
  if (conflicting.length) return `Two sources disagree on: ${conflicting.join("; ")}. Choose which one stands.`;
  if (match.notAsked.length) return "This application didn't ask everything the role screens on. Check those with them, or leave them to a person.";
  const unknown = names(["unknown"]);
  if (unknown.length) return `Ask about: ${unknown.join("; ")}.`;
  if (nothingApplied(match)) return NOTHING_APPLIED;
  const review = names(["review"]);
  if (review.length) return `A person needs to look at: ${review.join("; ")}.`;
  return "Everything the role asks for is met. Decide the next step.";
}

/** One consolidated question for everything still unanswered, in the Owner's approved wording. Null when nothing is missing. */
export function clarification(match: Match): { fields: string[]; question: string } | null {
  const missing = match.results.filter((row) => row.state === "unknown" && row.missing !== null);
  if (missing.length === 0) return null;
  const asks = [...new Set(missing.map((row) => row.ask || `${row.label}?`))];
  return { fields: [...new Set(missing.map((row) => row.missing!))], question: asks.join("\n") };
}
