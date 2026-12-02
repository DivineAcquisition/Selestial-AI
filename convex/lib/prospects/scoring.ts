/**
 * Selestial's own call qualification (docs/sales/acquisition.md, "Qualification and scoring"). Pure rules.
 *
 *   Three required single-select questions. Each answer carries points; the question maximums (30, 50, 20) add to
 *   100, so a complete set of answers totals out of 100 with no further weighting. In iClosed every question is
 *   given the same weight (100) so its own score matches this one.
 *
 *   Missing answers never become a guess: with any question unanswered the result is "incomplete" with no score
 *   and no category. Answers that don't match a known option are kept raw and count as unanswered.
 *
 *   Categories are internal prioritisation assumptions, not proof of intent, and never stop anyone booking.
 *   Scores are never shown to the prospect or sent to analytics.
 */

export const SCORING_VERSION = "2026-12-02.v1";

export type QuestionId = "constraint" | "cleaners" | "platform";

type Option = { value: string; label: string; points: number; aliases?: readonly string[] };

export const QUESTIONS: Readonly<Record<QuestionId, { label: string; options: readonly Option[] }>> = {
  constraint: {
    label: "What takes the most time away from running and growing your cleaning business?",
    options: [
      { value: "lead_follow_up", label: "Following up with leads and quotes", points: 25 },
      { value: "recruiting", label: "Recruiting and onboarding cleaners", points: 15 },
      { value: "scheduling", label: "Scheduling cleaners and finding coverage", points: 25 },
      { value: "customer_messages", label: "Handling customer messages and requests", points: 20 },
      { value: "rebooking", label: "Getting customers to book again", points: 20 },
      { value: "doing_it_all", label: "I’m handling most of this myself", points: 30, aliases: ["I'm handling most of this myself"] },
    ],
  },
  cleaners: {
    label: "How many cleaners are currently working with you?",
    options: [
      { value: "just_me", label: "Just me", points: 5 },
      { value: "1_5", label: "1–5", points: 30, aliases: ["1-5", "1 - 5", "1 to 5"] },
      { value: "6_15", label: "6–15", points: 50, aliases: ["6-15", "6 - 15", "6 to 15"] },
      { value: "16_30", label: "16–30", points: 40, aliases: ["16-30", "16 - 30", "16 to 30"] },
      { value: "31_plus", label: "31+", points: 30, aliases: ["31 +", "31 or more", "31plus"] },
    ],
  },
  platform: {
    label: "How are you managing your cleaning business today?",
    options: [
      { value: "jobber", label: "Jobber", points: 20 },
      { value: "housecall_pro", label: "Housecall Pro", points: 20, aliases: ["HousecallPro", "Housecall"] },
      { value: "bookingkoala", label: "BookingKoala", points: 20, aliases: ["Booking Koala"] },
      { value: "zenmaid", label: "ZenMaid", points: 20, aliases: ["Zen Maid"] },
      { value: "other_platform", label: "Another platform", points: 20 },
      { value: "manual", label: "Spreadsheets, texts, and calendars", points: 15, aliases: ["Spreadsheets, texts and calendars"] },
    ],
  },
};

export const QUESTION_IDS = Object.keys(QUESTIONS) as QuestionId[];

export type Category = "strong_fit" | "potential_full_platform" | "focused_start";
export const CATEGORY_WORDS: Record<Category, string> = {
  strong_fit: "Strong fit",
  potential_full_platform: "Potential full-platform fit",
  focused_start: "Focused starting point",
};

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

/** Compares answer wording loosely: case, dashes, apostrophes and spacing don't matter. */
function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** The option an answer stands for, or null when it isn't one of the listed options. */
export function normalizeAnswer(question: QuestionId, raw: string | null | undefined): Answer | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim().slice(0, 200);
  if (!text) return null;
  const folded = fold(text);
  const option = QUESTIONS[question].options.find((item) => fold(item.label) === folded || item.value === folded || (item.aliases ?? []).some((alias) => fold(alias) === folded));
  return { raw: text, value: option?.value ?? null };
}

export function pointsOf(question: QuestionId, value: string | null): number | null {
  if (!value) return null;
  return QUESTIONS[question].options.find((option) => option.value === value)?.points ?? null;
}

export function categoryOf(score: number): Category {
  if (score >= 80) return "strong_fit";
  if (score >= 60) return "potential_full_platform";
  return "focused_start";
}

/** Scores a set of answers. Unrecognised answers stay raw and count as missing. */
export function scoreAnswers(answers: Partial<Record<QuestionId, Answer>>, now: number): Qualification {
  const missing = QUESTION_IDS.filter((id) => pointsOf(id, answers[id]?.value ?? null) === null);
  const complete = missing.length === 0;
  const score = complete ? QUESTION_IDS.reduce((sum, id) => sum + (pointsOf(id, answers[id]!.value) ?? 0), 0) : null;
  return {
    answers,
    status: complete ? "complete" : "incomplete",
    score,
    category: score === null ? null : categoryOf(score),
    missing,
    // Independent of completeness: each flag reads its own answer.
    flags: { hiringFocused: answers.constraint?.value === "recruiting", largeTeam: answers.cleaners?.value === "31_plus" },
    version: SCORING_VERSION,
    calculatedAt: now,
  };
}

/**
 * Merges newly received answers over the ones already kept. A provider payload that leaves a question empty never
 * erases an earlier answer.
 */
export function mergeAnswers(existing: Partial<Record<QuestionId, Answer>> | undefined, incoming: Partial<Record<QuestionId, Answer | null>>): Partial<Record<QuestionId, Answer>> {
  const out: Partial<Record<QuestionId, Answer>> = { ...(existing ?? {}) };
  for (const id of QUESTION_IDS) {
    const next = incoming[id];
    if (next) out[id] = next;
  }
  return out;
}

/**
 * Finds the three answers in a provider's list of question/answer pairs by matching the question's wording.
 * Questions are matched on distinctive words so a small edit in the provider's form still lines up.
 */
const QUESTION_MATCH: Record<QuestionId, RegExp> = {
  constraint: /most time|takes the most|running and growing/i,
  cleaners: /how many cleaners|cleaners are currently/i,
  platform: /managing your cleaning business|how are you managing/i,
};

export function answersFromPairs(pairs: readonly { question: string; answer: string | null }[]): Partial<Record<QuestionId, Answer | null>> {
  const out: Partial<Record<QuestionId, Answer | null>> = {};
  for (const pair of pairs) {
    for (const id of QUESTION_IDS) {
      if (out[id]) continue;
      if (QUESTION_MATCH[id].test(pair.question)) out[id] = normalizeAnswer(id, pair.answer);
    }
  }
  return out;
}

/**
 * Agents to put first in the conversation, from what the prospect told us. The whole platform is the offer; this
 * only orders the discussion. Never shown as a promise of results.
 */
export type AgentKey = "sales" | "recruiter" | "dispatch" | "retention";
export function recommendedAgents(answers: Partial<Record<QuestionId, Answer>>): AgentKey[] {
  const order: AgentKey[] = [];
  const add = (agent: AgentKey) => {
    if (!order.includes(agent)) order.push(agent);
  };
  switch (answers.constraint?.value) {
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
    case "rebooking":
      add("retention");
      break;
    default:
      break;
  }
  if (answers.cleaners?.value === "16_30" || answers.cleaners?.value === "31_plus") add("dispatch");
  for (const agent of ["sales", "recruiter", "dispatch", "retention"] as const) add(agent);
  return order;
}

export function answerLabel(question: QuestionId, answer: Answer | undefined): string | null {
  if (!answer) return null;
  return QUESTIONS[question].options.find((option) => option.value === answer.value)?.label ?? answer.raw;
}
