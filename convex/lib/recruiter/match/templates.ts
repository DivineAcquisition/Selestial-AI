/**
 * Where a role's screening can start from. Each template writes rules and, where the application doesn't ask what a
 * rule needs, the question that would. All of it is a draft: the Owner changes the points, the shifts and what is
 * required, and nothing is used until they approve it.
 *
 * Job relevance, for the Owner's record and for whoever reviews it (docs/recruiter/15-screening-and-hiring-path.md):
 * every rule here is about when the work happens, where, what the work is, or how much of it someone can take. None
 * assumes a contractor, a car, or that a cleaner brings their own supplies.
 */
import { BUILTINS, type FormDefinition, type FormField, type FieldKind } from "../formDefinition";
import { clockWords, RUBRIC_VERSION, type Equipment, type Rubric, type Rule } from "./rules";

export const SCREENING_TEMPLATES = [
  { key: "recurring_residential", name: "Recurring homes", serviceTypes: ["residential"], blurb: "Regular weekday homes: the days and hours, the areas, and experience with occupied homes." },
  { key: "turnover", name: "Short-term rental turnovers", serviceTypes: ["short_term_rental"], blurb: "Same-day turnovers between check-out and check-in, usually on weekends." },
  { key: "evening_commercial", name: "Evening offices and commercial", serviceTypes: ["commercial"], blurb: "After-hours shifts at offices and other sites, including ones that run past midnight." },
  { key: "lead_cleaner", name: "Lead cleaner", serviceTypes: ["residential", "commercial"], blurb: "Works alongside a crew, checks the work and reports problems." },
] as const;
export type TemplateKey = (typeof SCREENING_TEMPLATES)[number]["key"];
export const TEMPLATE_KEYS = SCREENING_TEMPLATES.map((row) => row.key) as unknown as readonly [TemplateKey, TemplateKey, ...TemplateKey[]];

export type Shift = {
  /** Weekday names the shift needs. */
  days: string[];
  /** Every one of these days, or any of them. The difference decides who appears ready. */
  match: "all" | "any";
  /** Minutes into the company's day. Null: the Owner hasn't said, so only days are checked. */
  from: number | null;
  to: number | null;
};

export type TemplateInput = {
  shift: Shift;
  /** The role's coverage areas. Empty: no area rule. */
  areas: string[];
  /** At least this many jobs a week, when the Owner named one. */
  jobsPerWeek?: number;
  equipment?: Equipment;
  /** Prior experience is only preferred unless the Owner says otherwise. */
  experience?: "preferred" | "required";
};

const own = (id: string, kind: FieldKind, label: string, extra: Partial<FormField> = {}): FormField => ({ id, builtin: false, kind, label, help: "", placeholder: "", required: true, options: [], ...extra });
const standard = (id: string, required = true): FormField => ({ id, builtin: true, kind: BUILTINS[id].kind, label: BUILTINS[id].label, help: BUILTINS[id].help ?? "", placeholder: "", required, options: [] });

const TASKS: Record<TemplateKey, { id: string; label: string; options: string[]; needs: number; what: string }> = {
  recurring_residential: { id: "home_tasks", label: "Which of these have you done as paid work?", options: ["Recurring homes with people in them", "Homes with pets", "Deep cleans", "Move-out cleans", "None of these yet"], needs: 1, what: "Has cleaned occupied homes as paid work" },
  turnover: { id: "turnover_tasks", label: "Which of these have you done as paid work?", options: ["Short-term rental or hotel turnovers", "Making beds with fresh linen", "Laundry between guests", "Restocking supplies", "Reporting damage to a host or office", "None of these yet"], needs: 1, what: "Has done turnovers as paid work" },
  evening_commercial: { id: "site_tasks", label: "Which of these have you done as paid work?", options: ["Offices after hours", "Restrooms and break rooms", "Floor machines", "Medical or dental offices", "Locking up and alarms", "None of these yet"], needs: 1, what: "Has cleaned commercial sites as paid work" },
  lead_cleaner: { id: "lead_tasks", label: "Which of these have you done as paid work?", options: ["Checked other cleaners' work", "Trained a new cleaner", "Followed a written checklist with a crew", "Reported damage or a missed task", "None of these yet"], needs: 1, what: "Has checked or trained other cleaners" },
};
/** The task choices that count for each template's experience preference. */
const RELEVANT: Record<TemplateKey, string[]> = {
  recurring_residential: ["Recurring homes with people in them", "Homes with pets"],
  turnover: ["Short-term rental or hotel turnovers"],
  evening_commercial: ["Offices after hours", "Restrooms and break rooms", "Floor machines"],
  lead_cleaner: ["Checked other cleaners' work", "Trained a new cleaner", "Followed a written checklist with a crew"],
};
const TRAINING: Record<TemplateKey, { id: string; label: string; what: string }> = {
  recurring_residential: { id: "home_training", label: "Have you been trained on which cleaning products are safe for which surfaces?", what: "Trained on products and surfaces" },
  turnover: { id: "turnover_training", label: "Have you been trained to work from a turnover checklist?", what: "Trained to work from a turnover checklist" },
  evening_commercial: { id: "site_training", label: "Have you been trained on safe use of commercial cleaning chemicals?", what: "Trained on commercial cleaning chemicals" },
  lead_cleaner: { id: "lead_training", label: "Have you been trained to inspect a finished job against a checklist?", what: "Trained to inspect a finished job" },
};

const daysList = (days: string[], join: "and" | "or") => (days.length <= 1 ? (days[0] ?? "") : `${days.slice(0, -1).join(", ")} ${join} ${days[days.length - 1]}`);

/**
 * A starting rubric and the questions it needs. The points are the usual split (40 for hours beyond the required
 * shifts, 30 for relevant work, 20 for more jobs than needed, 10 for training), shared out again when the role
 * leaves one of them out, and always add up to 100.
 */
export function fromTemplate(key: TemplateKey, input: TemplateInput): { rubric: Rubric; questions: FormField[] } {
  const { shift } = input;
  const questions: FormField[] = [];
  const rules: Rule[] = [];
  const timed = shift.from !== null && shift.to !== null && shift.from !== shift.to;
  const days = daysList(shift.days, shift.match === "all" ? "and" : "or");
  if (timed) {
    questions.push(standard("availableHours"));
    rules.push({
      key: "shift", use: "required", weight: 0, field: "availableHours",
      label: `Can work ${days}, ${clockWords(shift.from!)} to ${clockWords(shift.to!)}`,
      test: { kind: "hours", days: shift.days, from: shift.from!, to: shift.to!, match: shift.match },
      ask: `Which hours can you work on ${daysList(shift.days, "and")}? The shift is ${clockWords(shift.from!)} to ${clockWords(shift.to!)}.`,
      because: "The work happens in these hours.",
    });
  } else if (shift.days.length) {
    questions.push(standard("availableDays"));
    rules.push({
      key: "days", use: "required", weight: 0, field: "availableDays",
      label: `Can work ${days}`,
      test: { kind: "includes", values: shift.days, match: shift.match },
      ask: `Can you work ${days}?`,
      because: "The work happens on these days.",
    });
  }
  if (input.areas.length) {
    rules.push({
      key: "areas", use: "required", weight: 0, field: "serviceAreas",
      label: "Agrees to work in an area the role covers",
      test: { kind: "includes", values: input.areas, match: "any" },
      ask: "Which of our areas can you work in?",
      because: "Jobs are in these areas. This is what they agree to cover, never where they live.",
    });
    questions.push(standard("serviceAreas"));
  }
  if (key === "turnover") {
    questions.push(own("same_day", "yes_no", "Can you finish a turnover the same day, between check-out and check-in?"));
    rules.push({ key: "same_day", use: "required", weight: 0, field: "f.same_day", label: "Can do same-day turnovers", test: { kind: "one_of", values: ["Yes"] }, ask: "Can you finish a turnover the same day, between check-out and check-in?", because: "The next guest arrives the same day." });
  }
  if (input.jobsPerWeek) {
    questions.push(standard("jobsPerWeek"));
    rules.push({ key: "jobs", use: "required", weight: 0, field: "jobsPerWeek", label: `Can take at least ${input.jobsPerWeek} jobs a week`, test: { kind: "at_least", value: input.jobsPerWeek }, ask: "How many jobs could you take in a usual week?", because: "The role needs this many covered." });
  }

  const tasks = TASKS[key];
  const training = TRAINING[key];
  questions.push(own(tasks.id, "multi", tasks.label, { options: tasks.options }), own(training.id, "yes_no", training.label, { required: false }));
  if (!questions.some((row) => row.id === "jobsPerWeek")) questions.push(standard("jobsPerWeek", false));
  if (input.experience === "required") rules.push({ key: "experience", use: "required", weight: 0, field: `f.${tasks.id}`, label: tasks.what, test: { kind: "includes", values: RELEVANT[key], match: "any" }, ask: tasks.label, because: "The Owner needs someone who has done this work." });

  const preferred: Rule[] = [];
  if (timed && shift.to! > shift.from!) {
    // Beyond the required shift, never the shift again: an hour either side on the same days.
    const from = Math.max(0, shift.from! - 60);
    const to = Math.min(24 * 60 - 1, shift.to! + 60);
    preferred.push({ key: "more_hours", use: "preferred", weight: 40, field: "availableHours", label: `Also free from ${clockWords(from)} to ${clockWords(to)} on ${days}`, test: { kind: "hours", days: shift.days, from, to, match: shift.match }, ask: `Could you start an hour earlier or finish an hour later on ${daysList(shift.days, "and")}?`, because: "Room for a turnover that runs long or starts early." });
  }
  if (input.experience !== "required") preferred.push({ key: "experience", use: "preferred", weight: 30, field: `f.${tasks.id}`, label: tasks.what, test: { kind: "includes", values: RELEVANT[key], match: "any" }, ask: tasks.label, because: "They need less time to learn this work." });
  preferred.push({ key: "more_jobs", use: "preferred", weight: 20, field: "jobsPerWeek", label: `Could take ${(input.jobsPerWeek ?? 2) + 1} or more jobs a week`, test: { kind: "at_least", value: (input.jobsPerWeek ?? 2) + 1 }, ask: "How many jobs could you take in a usual week?", because: "Room to grow with the schedule." });
  preferred.push({ key: "training", use: "preferred", weight: 10, field: `f.${training.id}`, label: training.what, test: { kind: "one_of", values: ["Yes"] }, ask: training.label, because: "Less to cover before the first job." });

  return { rubric: { version: RUBRIC_VERSION, template: key, equipment: input.equipment ?? "not_said", threshold: 80, rules: [...rules, ...shared(preferred)] }, questions };
}

/** Shares 100 points out in the proportions given, in whole numbers, the remainder to the largest first. */
export function shared(rules: Rule[]): Rule[] {
  const total = rules.reduce((sum, rule) => sum + rule.weight, 0);
  if (!rules.length || total === 100) return rules;
  const exact = rules.map((rule) => (rule.weight * 100) / total);
  const whole = exact.map(Math.floor);
  let left = 100 - whole.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const row of order) if (left-- > 0) whole[row.index] += 1;
  return rules.map((rule, index) => ({ ...rule, weight: whole[index] }));
}

/** The application with the questions a rubric needs added, and what was added in words. Nothing already asked is changed. */
export function withQuestions(definition: FormDefinition, questions: FormField[]): { definition: FormDefinition; added: string[] } {
  const def = structuredClone(definition);
  const have = new Set(def.sections.flatMap((section) => section.fields.map((field) => field.id)));
  const missing = questions.filter((question) => !have.has(question.id));
  if (missing.length === 0) return { definition, added: [] };
  let section = def.sections.find((row) => row.id === "role_questions");
  if (!section) {
    section = { id: "role_questions", title: "About this role", description: "", fields: [] };
    // Before the applicant's own words and files, so the quick answers come first.
    const at = def.sections.findIndex((row) => row.id === "in_your_words");
    if (at >= 0) def.sections.splice(at, 0, section);
    else def.sections.push(section);
  }
  section.fields.push(...missing);
  return { definition: def, added: missing.map((question) => question.label) };
}
