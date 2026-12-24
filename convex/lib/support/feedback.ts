/**
 * Feedback forms (docs/support/01-live-chat.md): the kinds of question, the checks on a form and on an answer, and
 * the ready-made forms staff can start from. Pure: no database.
 *
 * A form's questions are fixed once it has been sent to anyone, so every answer to a question is an answer to the
 * same words. To change them, staff make a copy.
 */
export const QUESTION_KINDS = ["choice", "scale", "text"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
export const FORM_STATES = ["draft", "published", "archived"] as const;
export type FormState = (typeof FORM_STATES)[number];

export type Question = { id: string; kind: QuestionKind; label: string; options?: string[]; required: boolean };
export type Answer = { questionId: string; label: string; kind: QuestionKind; value: string | number };

export const FORM_LIMITS = { title: 80, intro: 400, questions: 12, label: 200, options: 8, option: 100, words: 2000, scale: 5 } as const;

export type Checked<T> = { ok: true; value: T } | { ok: false; problem: string };

/** A form as staff typed it, tidied, or the first thing wrong with it. */
export function checkedForm(input: { title: string; intro?: string; questions: Question[] }): Checked<{ title: string; intro?: string; questions: Question[] }> {
  const no = (problem: string) => ({ ok: false as const, problem });
  const title = input.title.trim();
  if (!title) return no("Give the form a name.");
  if (title.length > FORM_LIMITS.title) return no(`Keep the name under ${FORM_LIMITS.title} characters.`);
  const intro = input.intro?.trim() ?? "";
  if (intro.length > FORM_LIMITS.intro) return no(`Keep the introduction under ${FORM_LIMITS.intro} characters.`);
  if (!input.questions.length) return no("Add at least one question.");
  if (input.questions.length > FORM_LIMITS.questions) return no(`A form can have up to ${FORM_LIMITS.questions} questions.`);
  const seen = new Set<string>();
  const questions: Question[] = [];
  for (const [index, raw] of input.questions.entries()) {
    const where = `Question ${index + 1}`;
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(raw.id) || seen.has(raw.id)) return no(`${where} couldn't be saved. Remove it and add it again.`);
    seen.add(raw.id);
    const label = raw.label.trim();
    if (!label) return no(`${where} has no words.`);
    if (label.length > FORM_LIMITS.label) return no(`${where} is too long.`);
    if (raw.kind !== "choice") {
      questions.push({ id: raw.id, kind: raw.kind, label, required: raw.required });
      continue;
    }
    const options = (raw.options ?? []).map((option) => option.trim()).filter(Boolean);
    if (options.length < 2) return no(`${where} needs at least two choices.`);
    if (options.length > FORM_LIMITS.options) return no(`${where} can have up to ${FORM_LIMITS.options} choices.`);
    if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) return no(`${where} has the same choice twice.`);
    if (options.some((option) => option.length > FORM_LIMITS.option)) return no(`${where} has a choice that is too long.`);
    questions.push({ id: raw.id, kind: "choice", label, options, required: raw.required });
  }
  return { ok: true, value: { title, ...(intro ? { intro } : {}), questions } };
}

/** Answers checked against the form's own questions: anything not asked, or not one of the choices, is refused. */
export function checkedAnswers(questions: readonly Question[], given: readonly { questionId: string; value: string | number }[]): Checked<Answer[]> {
  const no = (problem: string) => ({ ok: false as const, problem });
  const byId = new Map(given.map((row) => [row.questionId, row.value]));
  if (byId.size !== given.length || given.some((row) => !questions.some((question) => question.id === row.questionId))) return no("This form changed. Reload it and try again.");
  const out: Answer[] = [];
  for (const question of questions) {
    const raw = byId.get(question.id);
    const value = typeof raw === "string" ? raw.trim() : raw;
    if (value === undefined || value === "") {
      if (question.required) return no(`Answer “${question.label}”.`);
      continue;
    }
    if (question.kind === "scale") {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > FORM_LIMITS.scale) return no(`Choose a number from 1 to ${FORM_LIMITS.scale} for “${question.label}”.`);
    } else if (typeof value !== "string") return no(`Answer “${question.label}”.`);
    else if (question.kind === "choice" && !question.options?.includes(value)) return no(`Choose one of the answers for “${question.label}”.`);
    else if (value.length > FORM_LIMITS.words) return no(`Your answer to “${question.label}” is too long.`);
    out.push({ questionId: question.id, label: question.label, kind: question.kind, value });
  }
  if (!out.length) return no("Answer at least one question.");
  return { ok: true, value: out };
}

export type QuestionResult = { id: string; label: string; kind: QuestionKind; answered: number; counts: { label: string; count: number }[]; words: { text: string; company: string; at: number }[] };

/** What came back for each question: how many picked each choice or number, and every written answer. No averages. */
export function resultsFor(questions: readonly Question[], rows: readonly { company: string; at: number; answers: readonly Answer[] }[]): QuestionResult[] {
  return questions.map((question) => {
    const given = rows.flatMap((row) => row.answers.filter((answer) => answer.questionId === question.id).map((answer) => ({ value: answer.value, company: row.company, at: row.at })));
    const labels = question.kind === "choice" ? (question.options ?? []) : question.kind === "scale" ? Array.from({ length: FORM_LIMITS.scale }, (_, index) => String(index + 1)) : [];
    return {
      id: question.id,
      label: question.label,
      kind: question.kind,
      answered: given.length,
      counts: labels.map((label) => ({ label, count: given.filter((row) => String(row.value) === label).length })),
      words: question.kind === "text" ? given.map((row) => ({ text: String(row.value), company: row.company, at: row.at })) : [],
    };
  });
}

/** Ready-made forms. Starting from one makes a draft staff can change before anyone sees it. */
export const STARTERS: readonly { key: string; title: string; intro: string; questions: Question[] }[] = [
  {
    key: "first_week",
    title: "Your first week",
    intro: "Three quick questions about getting started. It takes about a minute.",
    questions: [
      { id: "setup_ease", kind: "scale", label: "How easy was it to get set up? (1 is very hard, 5 is very easy)", required: true },
      { id: "goal", kind: "text", label: "What did you most want Selestial to take off your plate?", required: true },
      { id: "in_the_way", kind: "text", label: "What has got in your way so far?", required: false },
    ],
  },
  {
    key: "value_check",
    title: "How is Selestial working for you?",
    intro: "Your honest answer decides what we build next.",
    questions: [
      { id: "would_miss", kind: "choice", label: "How would you feel if you could no longer use Selestial?", options: ["Very disappointed", "Somewhat disappointed", "Not disappointed"], required: true },
      { id: "why", kind: "text", label: "Why is that?", required: true },
      { id: "main_benefit", kind: "text", label: "What is the main thing it does for your business today?", required: false },
      { id: "improve", kind: "text", label: "What one change would make it more useful to you?", required: false },
    ],
  },
  {
    key: "missing",
    title: "What are we missing?",
    intro: "Tell us about one thing you wish Selestial did.",
    questions: [
      { id: "job", kind: "text", label: "What were you trying to get done?", required: true },
      { id: "workaround", kind: "text", label: "How do you handle it today?", required: true },
      { id: "how_often", kind: "choice", label: "How often does it come up?", options: ["Every day", "Every week", "Every month", "Less often"], required: true },
      { id: "cost", kind: "text", label: "What does it cost you, in time or money?", required: false },
    ],
  },
];
