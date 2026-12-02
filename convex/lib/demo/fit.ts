/**
 * The /ai-team booking questions and Selestial's internal fit score (docs/marketing/ai-team-campaign.md).
 *
 * Three required single-select questions are asked INSIDE the scheduler (iClosed on the access host; the main
 * site's GoHighLevel calendar may ask them too). Selestial never shows the score to the prospect, never disqualifies or redirects anyone
 * because of it, and treats it as an initial fit assumption, not a validated purchase prediction.
 *
 * Every question has weight 100 in iClosed. The different maximum answer points (30 / 50 / 20) give the
 * intended 30% / 50% / 20% influence, so the score is simply the sum of the three answers' points (0–100).
 * The same table is used for both providers, so a score means the same thing whichever calendar took it.
 *
 * Answers are stored as stable ids (never the wording, which may be edited in a provider). A booking missing
 * any answer is `incomplete`: it has no score, never a silent zero.
 */

/** Raise when a question, an answer, a point value or a band changes. Stored with every score. */
export const FIT_SCORING_VERSION = "ai-team-fit.v1";

export const FIT_QUESTIONS = [
  {
    id: "time_drain",
    label: "What takes the most time away from running and growing your cleaning business?",
    answers: [
      { id: "lead_follow_up", label: "Following up with leads and quotes", points: 25 },
      { id: "recruiting", label: "Recruiting and onboarding cleaners", points: 15 },
      { id: "scheduling", label: "Scheduling cleaners and finding coverage", points: 25 },
      { id: "customer_messages", label: "Handling customer messages and requests", points: 20 },
      { id: "repeat_bookings", label: "Getting customers to book again", points: 20 },
      { id: "owner_does_all", label: "I’m handling most of this myself", points: 30 },
    ],
  },
  {
    id: "team_size",
    label: "How many cleaners are currently working with you?",
    answers: [
      { id: "just_me", label: "Just me", points: 5 },
      { id: "1_5", label: "1–5 cleaners", points: 30 },
      { id: "6_15", label: "6–15 cleaners", points: 50 },
      { id: "16_30", label: "16–30 cleaners", points: 40 },
      { id: "31_plus", label: "31+ cleaners", points: 30 },
    ],
  },
  {
    id: "current_system",
    label: "How are you managing your cleaning business today?",
    answers: [
      { id: "jobber", label: "Jobber", points: 20 },
      { id: "housecall_pro", label: "Housecall Pro", points: 20 },
      { id: "bookingkoala", label: "BookingKoala", points: 20 },
      { id: "zenmaid", label: "ZenMaid", points: 20 },
      { id: "another_platform", label: "Another platform", points: 20 },
      { id: "manual", label: "Spreadsheets, texts and calendars", points: 15 },
    ],
  },
] as const;

/** iClosed: every question gets this weight. Do NOT also apply 30/50/20 weights. */
export const ICLOSED_QUESTION_WEIGHT = 100;

export type FitQuestionId = (typeof FIT_QUESTIONS)[number]["id"];
export type FitAnswers = Partial<Record<FitQuestionId, string>>;
export type FitTier = "strong" | "potential" | "focused";
export type FitFlag = "hiring_focused" | "implementation_review";

export type FitResult =
  | { version: string; complete: true; answers: Record<FitQuestionId, string>; score: number; tier: FitTier; flags: FitFlag[] }
  | { version: string; complete: false; answers: FitAnswers; missing: FitQuestionId[]; flags: FitFlag[] };

/** 80–100 strong full-platform fit; 60 to under 80 potential; under 60 explore a focused starting point. */
export function fitTier(score: number): FitTier {
  return score >= 80 ? "strong" : score >= 60 ? "potential" : "focused";
}

export const FIT_TIER_WORDS: Record<FitTier, string> = {
  strong: "Strong full-platform fit",
  potential: "Potential full-platform fit",
  focused: "Explore a focused starting point",
};

export const FIT_FLAG_WORDS: Record<FitFlag, string> = {
  hiring_focused: "Hiring-focused",
  implementation_review: "Implementation review",
};

function questionOf(id: FitQuestionId) {
  return FIT_QUESTIONS.find((question) => question.id === id)!;
}

/** Scores stable answer ids. Unknown ids count as missing. */
export function scoreFit(input: FitAnswers): FitResult {
  const answers: FitAnswers = {};
  const missing: FitQuestionId[] = [];
  let score = 0;
  for (const question of FIT_QUESTIONS) {
    const given = input[question.id];
    const answer = question.answers.find((option) => option.id === given);
    if (!answer) {
      missing.push(question.id);
      continue;
    }
    answers[question.id] = answer.id;
    score += answer.points;
  }
  const flags: FitFlag[] = [];
  if (answers.time_drain === "recruiting") flags.push("hiring_focused");
  if (answers.team_size === "31_plus") flags.push("implementation_review");
  if (missing.length) return { version: FIT_SCORING_VERSION, complete: false, answers, missing, flags };
  return { version: FIT_SCORING_VERSION, complete: true, answers: answers as Record<FitQuestionId, string>, score, tier: fitTier(score), flags };
}

// ── Reading a provider's answers ─────────────────────────────────────────────────────────────────

/** Letters and digits only, lower case: "1–5 cleaners", "1-5 Cleaners" and "1 5 cleaners" read the same. */
const loose = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]/g, "");

function answerIdFor(questionId: FitQuestionId, value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = loose(value);
  if (!text) return null;
  const question = questionOf(questionId);
  return question.answers.find((answer) => loose(answer.id) === text || loose(answer.label) === text)?.id ?? null;
}

function questionIdFor(label: unknown): FitQuestionId | null {
  if (typeof label !== "string") return null;
  const text = loose(label);
  if (!text) return null;
  return FIT_QUESTIONS.find((question) => loose(question.id) === text || loose(question.label) === text)?.id ?? null;
}

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj => (value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {});
const valueOf = (raw: unknown): unknown => (raw && typeof raw === "object" && !Array.isArray(raw) ? ((raw as Obj).value ?? (raw as Obj).answer ?? (raw as Obj).response) : Array.isArray(raw) && raw.length === 1 ? raw[0] : raw);

/**
 * The three answers from whatever a provider sent, matched by exact question and answer wording (or the stable
 * ids). Reads, from any object in `sources`:
 *   - label-keyed pairs: { "How many cleaners…?": "6–15 cleaners" } or { team_size: "6_15" };
 *   - numbered pairs, as iClosed's webhook sends them: { "1_question": "…", "1_response": "…" };
 *   - lists of { question|label|name, answer|response|value }.
 * Nothing is guessed: wording that doesn't match exactly (ignoring case, spaces and punctuation) is missing.
 */
export function fitAnswersFrom(...sources: unknown[]): FitAnswers {
  const found: FitAnswers = {};
  const take = (question: FitQuestionId | null, raw: unknown) => {
    if (!question || found[question]) return;
    const id = answerIdFor(question, valueOf(raw));
    if (id) found[question] = id;
  };
  const visit = (source: unknown, depth: number) => {
    if (depth > 3 || !source || typeof source !== "object") return;
    if (Array.isArray(source)) {
      for (const item of source.slice(0, 50)) {
        const entry = obj(item);
        take(questionIdFor(entry.question ?? entry.label ?? entry.name ?? entry.title), entry.answer ?? entry.response ?? entry.value);
        visit(item, depth + 1);
      }
      return;
    }
    const record = source as Obj;
    for (const [key, raw] of Object.entries(record).slice(0, 200)) {
      const numbered = /^(\d{1,2})_question$/i.exec(key);
      if (numbered) take(questionIdFor(raw), record[`${numbered[1]}_response`] ?? record[`${numbered[1]}_answer`]);
      else take(questionIdFor(key), raw);
      if (raw && typeof raw === "object") visit(raw, depth + 1);
    }
  };
  for (const source of sources) visit(source, 0);
  return found;
}
