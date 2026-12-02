/**
 * Qualification for Selestial's own prospects (docs/sales/acquisition.md). The questions, answer points, tiers and
 * flags are main's single scoring module, convex/lib/demo/fit.ts (the same table iClosed is configured with, every
 * question weight 100): this file only keeps the prospect record's shape on top of it, so there is one score.
 *
 *   Raw answer, normalized id, score, tier, flags, version and time are stored. Any missing or unrecognised answer
 *   makes the result "incomplete" with no score; nothing is guessed. Scores are internal and never block booking.
 */
import { FIT_QUESTIONS, FIT_SCORING_VERSION, FIT_TIER_WORDS, scoreFit, type FitQuestionId, type FitTier } from "../demo/fit";

export const SCORING_VERSION = FIT_SCORING_VERSION;

export type QuestionId = FitQuestionId;
export const QUESTION_IDS = FIT_QUESTIONS.map((question) => question.id) as QuestionId[];

export const QUESTIONS: Readonly<Record<QuestionId, { label: string; options: readonly { value: string; label: string; points: number }[] }>> = Object.fromEntries(
  FIT_QUESTIONS.map((question) => [question.id, { label: question.label, options: question.answers.map((answer) => ({ value: answer.id, label: answer.label, points: answer.points })) }]),
) as never;

export type Category = FitTier;
export const CATEGORY_WORDS: Record<Category, string> = FIT_TIER_WORDS;

export type Answer = { raw: string; value: string | null };
export type Qualification = {
  answers: Partial<Record<QuestionId, Answer>>;
  status: "complete" | "incomplete";
  score: number | null;
  category: Category | null;
  missing: QuestionId[];
  flags: { hiringFocused: boolean; largeTeam: boolean };
  version: string;
  calculatedAt: number;
};

/** Letters and digits only, lower case, as fit.ts compares wording. */
const loose = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]/g, "");

/** The option an answer stands for (by its id or its exact wording), or a raw answer with no value. */
export function normalizeAnswer(question: QuestionId, raw: string | null | undefined): Answer | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim().slice(0, 200);
  if (!text) return null;
  const option = QUESTIONS[question].options.find((item) => loose(item.value) === loose(text) || loose(item.label) === loose(text));
  return { raw: text, value: option?.value ?? null };
}

export function scoreAnswers(answers: Partial<Record<QuestionId, Answer>>, now: number): Qualification {
  const fit = scoreFit(Object.fromEntries(QUESTION_IDS.map((id) => [id, answers[id]?.value ?? undefined])));
  return {
    answers,
    status: fit.complete ? "complete" : "incomplete",
    score: fit.complete ? fit.score : null,
    category: fit.complete ? fit.tier : null,
    missing: fit.complete ? [] : fit.missing,
    flags: { hiringFocused: fit.flags.includes("hiring_focused"), largeTeam: fit.flags.includes("implementation_review") },
    version: fit.version,
    calculatedAt: now,
  };
}

/** A provider payload that leaves a question empty never erases an earlier answer. */
export function mergeAnswers(existing: Partial<Record<QuestionId, Answer>> | undefined, incoming: Partial<Record<QuestionId, Answer | null>>): Partial<Record<QuestionId, Answer>> {
  const out: Partial<Record<QuestionId, Answer>> = { ...(existing ?? {}) };
  for (const id of QUESTION_IDS) {
    const next = incoming[id];
    if (next) out[id] = next;
  }
  return out;
}

/** Finds the three answers in a provider's list of question/answer pairs by the question's exact wording. */
export function answersFromPairs(pairs: readonly { question: string; answer: string | null }[]): Partial<Record<QuestionId, Answer | null>> {
  const out: Partial<Record<QuestionId, Answer | null>> = {};
  for (const pair of pairs) {
    const id = QUESTION_IDS.find((qid) => loose(QUESTIONS[qid].label) === loose(pair.question) || loose(qid) === loose(pair.question));
    if (id && !out[id]) out[id] = normalizeAnswer(id, pair.answer);
  }
  return out;
}

/**
 * Agents to put first in the conversation. The whole platform is the offer; this only orders the discussion.
 */
export type AgentKey = "sales" | "recruiter" | "dispatch" | "retention";
export function recommendedAgents(answers: Partial<Record<QuestionId, Answer>>): AgentKey[] {
  const order: AgentKey[] = [];
  const add = (agent: AgentKey) => {
    if (!order.includes(agent)) order.push(agent);
  };
  switch (answers.time_drain?.value) {
    case "lead_follow_up":
      add("sales");
      break;
    case "recruiting":
      add("recruiter");
      break;
    case "scheduling":
      add("dispatch");
      add("recruiter");
      break;
    case "customer_messages":
      add("sales");
      add("retention");
      break;
    case "repeat_bookings":
      add("retention");
      break;
    default:
      break;
  }
  if (answers.team_size?.value === "16_30" || answers.team_size?.value === "31_plus") add("dispatch");
  for (const agent of ["sales", "recruiter", "dispatch", "retention"] as const) add(agent);
  return order;
}

export function answerLabel(question: QuestionId, answer: Answer | undefined): string | null {
  if (!answer) return null;
  return QUESTIONS[question].options.find((option) => option.value === answer.value)?.label ?? answer.raw;
}
