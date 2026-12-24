/**
 * What setup suggests from the Owner's own words, as one typed proposal the Owner confirms piece by piece: which agents
 * would help and why, the details it read, and the exact words each came from. It is only ever a suggestion. Confirming
 * a piece goes through setup.save like any other answer; nothing here writes, sends, spends or starts work.
 *
 * Whatever proposes (today, plain rules: lib/setup/request.ts, with no model and nothing paid), the same check stands
 * between it and the screen. `checked` keeps only outcomes this company can choose, questions setup really asks and
 * values those questions accept. It drops anything about price, pay, how a cleaner is engaged, policies or contacting
 * people, because those are the Owner's to decide in their own question, however sure the text sounds. So text that
 * tries to give instructions can't choose, change or approve anything. A model would be another source behind this
 * check, and only once its use is metered and authorized (docs/setup/full-platform-onboarding.md). Pure.
 */
import { CATEGORY_CHOICES, SCALE_CHOICES } from "./facts";
import { SELECTABLE, OUTCOMES, outcomeOf, type OutcomeAccess, type OutcomeId } from "./outcomes";
import { checkAnswer, QUESTIONS } from "./path";
import { suggestionsFrom, type Suggestion } from "./request";
import type { Priority } from "./schema";

export type ProposedOutcome = { key: string; id: OutcomeId; priority: Priority; title: string; agentName: string; reason: string; quote: string | null; optional: boolean; /** What the current plan needs before this agent can start, in words; null when it is included. */ needs: string | null };
export type ProposedDetail = { key: string; label: string; quote: string | null; answers?: Record<string, string | string[]>; facts?: Record<string, string | string[]> };
export type Proposal = { source: "rules"; text: string; outcomes: ProposedOutcome[]; details: ProposedDetail[]; /** Things the text mentions that only the Owner can set, named so nothing seems to have been decided. */ yours: string[] };

/** The answers a proposal may fill in. Pay, engagement, prices and channels are not on it, whatever the text says. */
const ANSWERS = new Set(["services.cadence", "hiring.openings", "hiring.days"]);
const FACT_VALUES: Record<string, (value: string | string[]) => boolean> = {
  "services.categories": (value) => Array.isArray(value) && value.length > 0 && value.every((item) => CATEGORY_CHOICES.some((choice) => choice.value === item)),
  "scale.cleaners": (value) => SCALE_CHOICES.some((choice) => choice.value === value),
  "company.areas": (value) => typeof value === "string" && /^[A-Z][A-Za-z.' -]{1,60}$/.test(value),
};

function answerFits(id: string, value: string | string[]): boolean {
  const question = QUESTIONS.find((row) => row.id === id);
  if (!question || !ANSWERS.has(id)) return false;
  if (question.kind === "single") return typeof value === "string" && question.choices.some((choice) => choice.value === value);
  if (question.kind === "multi") return Array.isArray(value) && value.length > 0 && value.every((item) => question.choices.some((choice) => choice.value === item));
  return checkAnswer(question, value, {}) === null;
}

/** Keeps the parts of a set of suggestions this company could confirm, and nothing else. */
export function checked(suggestions: readonly Suggestion[], access: readonly OutcomeAccess[], text: string): Pick<Proposal, "outcomes" | "details"> {
  const outcomes: ProposedOutcome[] = [];
  const details: ProposedDetail[] = [];
  // A quote is shown as the Owner's words, so it must be in them.
  const quoted = (value: string | undefined) => (value && text.includes(value) ? value.slice(0, 80) : null);
  for (const row of suggestions) {
    const { outcome, answers, facts } = row.apply;
    if (outcome) {
      const id = outcomeOf(outcome);
      const at = access.find((item) => item.id === id);
      if (!at || !SELECTABLE.includes(at.state) || outcomes.some((item) => item.id === id)) continue;
      outcomes.push({ key: row.key, id, priority: id as Priority, title: OUTCOMES[id].title, agentName: at.agentName, reason: row.reason ?? OUTCOMES[id].promise, quote: quoted(row.quote), optional: row.optional === true, needs: at.state === "included" ? null : (at.plan?.name ? `Needs ${at.plan.name}` : at.words) });
      continue;
    }
    if (answers && !Object.entries(answers).every(([id, value]) => answerFits(id, value))) continue;
    if (facts && !Object.entries(facts).every(([key, value]) => FACT_VALUES[key]?.(value) === true)) continue;
    if (!answers && !facts) continue;
    details.push({ key: row.key, label: row.label.slice(0, 80), quote: quoted(row.quote), ...(answers ? { answers } : {}), ...(facts ? { facts } : {}) });
  }
  return { outcomes, details };
}

/** Subjects the text may mention that setup never reads an answer from. */
const YOURS: [RegExp, string][] = [
  [/\$\s?\d|\b\d+\s?(?:dollars|an hour|per hour|\/hr)\b|\b(?:price|prices|pricing|rate|rates|charge|discount)\b/i, "Your prices and pay"],
  [/\b(?:contractors?|1099|w-?2|employees?)\b/i, "How your cleaners are engaged"],
  [/\b(?:text|email|call|message|contact)\s+(?:all\s+)?(?:my|our|every|old|past)\b/i, "Who may be contacted, and when"],
  [/\b(?:guarantee|refund|cancellation|cancel(?:l?ation)? fee|policy|policies)\b/i, "Your policies"],
];

/** The proposal for what the Owner wrote, or null when there is nothing written. */
export function proposalFrom(request: string | null | undefined, access: readonly OutcomeAccess[]): Proposal | null {
  const text = request?.trim() ?? "";
  if (!text) return null;
  return { source: "rules", text, ...checked(suggestionsFrom(text), access, text), yours: YOURS.filter(([pattern]) => pattern.test(text)).map(([, words]) => words) };
}
