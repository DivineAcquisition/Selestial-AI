/**
 * What a role can be screened on (docs/recruiter/15-screening-and-hiring-path.md). A rule reads one approved,
 * structured question of the role's application and tests the answer in code. No model writes, reads or weighs
 * a rule, and free text, files, contact details and addresses can never be one.
 *
 * A rule is one of three things, never two at once:
 *  - required: must be met. No number of points makes up for one that is not.
 *  - preferred: worth its weight. Weights are whole numbers that sum to 100. They order a list; they decide nothing.
 *  - manual: a person looks at the answer and records what they found.
 *
 * Availability is a weekly pattern on the company's own clock. Nothing here converts a time zone, so the weeks
 * the clocks change read the same as any other.
 */
import { userError } from "../../errors";
import { protectedWording } from "../fairness";
import type { Field } from "../form";
import { sensitiveWording, WEEKDAYS, type Knockout } from "../formDefinition";
import type { Criterion } from "../schema";
import { EQUIPMENT_WORDS, RUBRIC_VERSION, type Rubric, type Rule, type RuleTest } from "./shapes";

export { EQUIPMENT, EQUIPMENT_WORDS, RUBRIC_VERSION, RULE_USES, ruleTestValidator, ruleValidator, rubricValidator } from "./shapes";
export type { Equipment, Rubric, Rule, RuleTest, RuleUse } from "./shapes";

export const RUBRIC_LIMITS = { rules: 30, label: 160, ask: 400, because: 300 } as const;

// ── Which questions may be read ──────────────────────────────────────────────────────────────────

/** Standard fields a rule may read. The rest of the standard fields are about who someone is, not the job. */
export const MATCHABLE_BUILTINS = ["experienceYears", "availableDays", "availableHours", "hoursPerWeek", "jobsPerWeek", "serviceAreas"] as const;
const MATCHABLE_KINDS = ["yes_no", "choice", "multi", "number", "date", "hours"] as const;

/**
 * Wording that never earns points: who someone is, where they live, how they write or come across, what they
 * would accept in pay, and anything about papers, photos or consent. Some of it may still be asked, and a
 * place they agree to cover may still be required; none of it may be weighed.
 */
const NO_POINTS: { pattern: RegExp; about: string }[] = [
  { pattern: /\b(zip|postal ?code|post ?code|address|neighbou?rhood|where (do )?(you|they) live|lives? (in|near|nearby|close|local\w*)|nearby|locals?|distance|commute|miles? (away|from)|how far)\b/i, about: "where someone lives" },
  { pattern: /\b(first name|last name|surname|full name|maiden)\b/i, about: "someone's name" },
  { pattern: /\b(selfie|head ?shot|(photo|picture|video)s? of (you|yourself|them|the applicant)|(your|their) (photo|picture|video)|social media|facebook|instagram|tiktok|linkedin)\b/i, about: "photos or social media" },
  { pattern: /\b(grammar|spelling|spoken|speaks?|fluent|english|spanish|language|handwriting|well[- ]spoken|articulate)\b/i, about: "how someone speaks or writes" },
  { pattern: /\b(pay (expectation|requirement|flexib\w*)|salary|lowest|cheap\w*|accepts? (less|lower)|willing to (take|accept) less|wage)\b/i, about: "what pay someone would accept" },
  { pattern: /\b(personality|attitude|trustworth\w*|honest\w*|friendly|friendliness|likeable|culture fit|outgoing|cheerful|energetic|smile|confident|vibe|loyal\w*|aptitude|iq)\b/i, about: "personality" },
  { pattern: /\b(resume|cv|cover letter|references|background check|driving record)\b/i, about: "documents or checks" },
  { pattern: /\b(consent|agree(s|d)? to (be )?(text|email|contact)\w*|sms|text messages?|how (fast|quickly) (they|you) (reply|respond)|response time|job board|indeed|ziprecruiter|source)\b/i, about: "consent, response speed or where they applied" },
];

/** An age written as a number ("under 40"), which the shared wording check doesn't read. Not an amount of something, and not the legal minimum to work. */
const AGE = /\b(under|over|below|above|younger than|older than|at most|no older than|aged?)\s+(?!18\b|21\b)[2-7]\d\b(?!\s*(%|percent|hours?|hrs?|jobs?|homes?|units?|visits?|minutes?|mins?|lbs?|pounds?|kg|sq|square|feet|floors?|rooms?|miles?|days?|weeks?))/i;
const protectedOrAge = (text: string) => protectedWording(text) ?? (AGE.test(text) ? "age" : null);

/** Why this wording can't earn points, or null. */
export function unscorable(text: string): string | null {
  return protectedOrAge(text) ?? NO_POINTS.find((row) => row.pattern.test(text))?.about ?? null;
}

export type Readable = { key: string; label: string; kind: (typeof MATCHABLE_KINDS)[number]; options: string[]; required: boolean; showIf?: { key: string; equals: string }; knockout?: Knockout; weighable: boolean };

/** Why this question can't be read by a rule, or null when it can. */
export function unreadable(field: Pick<Field, "key" | "kind" | "label">): string | null {
  const own = field.key.startsWith("f.") || field.key.startsWith("q.");
  if (!own && !(MATCHABLE_BUILTINS as readonly string[]).includes(field.key)) return `"${field.label}" is about who the applicant is or how to reach them, so it is never screened on.`;
  if (!(MATCHABLE_KINDS as readonly string[]).includes(field.kind)) return `"${field.label}" is answered in the applicant's own words or with a file. A person reads those.`;
  const about = protectedOrAge(field.label) ?? sensitiveWording(field.label);
  return about ? `"${field.label}" appears to be about ${about}.` : null;
}

/** The questions on this application that a rule may read, with what each can be tested for. */
export function readableFields(fields: Field[]): Readable[] {
  return fields
    .filter((field) => unreadable(field) === null)
    .map((field) => ({
      key: field.key,
      label: field.label,
      kind: field.kind as Readable["kind"],
      options: field.kind === "yes_no" ? ["Yes", "No"] : (field.options ?? []),
      required: field.required,
      ...(field.showIf ? { showIf: field.showIf } : {}),
      ...(field.knockout ? { knockout: field.knockout } : {}),
      // Areas someone agrees to cover can be required. They never earn points: the choices are often postal codes.
      weighable: field.key !== "serviceAreas" && unscorable([field.label, ...(field.options ?? [])].join(" · ")) === null,
    }));
}

const FITS: Record<RuleTest["kind"], readonly string[]> = {
  one_of: ["yes_no", "choice"],
  at_least: ["number"],
  includes: ["multi"],
  hours: ["hours"],
  by_date: ["date"],
  person_reviews: MATCHABLE_KINDS,
};

// ── Days and hours ───────────────────────────────────────────────────────────────────────────────

const DAY = 24 * 60;
const WEEK = 7 * DAY;
const HOURS = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) ([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

/** One stretch of one day, "Saturday 10:00-15:00". Ending at or before the start runs into the next day. */
export function parseHours(entry: string): { day: number; from: number; to: number } | null {
  const found = HOURS.exec(entry);
  if (!found) return null;
  const from = Number(found[2]) * 60 + Number(found[3]);
  const to = Number(found[4]) * 60 + Number(found[5]);
  if (from === to) return null;
  return { day: WEEKDAYS.indexOf(found[1] as (typeof WEEKDAYS)[number]), from, to };
}

type Interval = [number, number];

/** A stretch as minutes into the week, split where it crosses the end of Sunday. */
function onWeek(day: number, from: number, to: number): Interval[] {
  const start = day * DAY + from;
  const end = start + (to > from ? to - from : DAY - from + to);
  return end <= WEEK ? [[start, end]] : [[start, WEEK], [0, end - WEEK]];
}

function merged(intervals: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const [from, to] of [...intervals].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/** Minutes of this window the person is free for. */
function covered(free: Interval[], day: number, from: number, to: number): number {
  let total = 0;
  for (const [start, end] of onWeek(day, from, to)) for (const [a, b] of free) total += Math.max(0, Math.min(end, b) - Math.max(start, a));
  return total;
}

export const windowLength = (from: number, to: number) => (to > from ? to - from : DAY - from + to);

/** The days of the window the free time covers, each day's own rule applied. */
export function daysCovered(free: string[], test: Extract<RuleTest, { kind: "hours" }>): string[] {
  const intervals = merged(free.flatMap((entry) => {
    const parsed = parseHours(entry);
    return parsed ? onWeek(parsed.day, parsed.from, parsed.to) : [];
  }));
  const needed = Math.min(test.minutes ?? Infinity, windowLength(test.from, test.to));
  return test.days.filter((day) => covered(intervals, WEEKDAYS.indexOf(day as (typeof WEEKDAYS)[number]), test.from, test.to) >= needed);
}

export function clockWords(minute: number): string {
  const hour = Math.floor(minute / 60) % 24;
  const rest = minute % 60;
  return `${hour % 12 === 0 ? 12 : hour % 12}${rest ? `:${String(rest).padStart(2, "0")}` : ""}${hour < 12 ? "am" : "pm"}`;
}

const list = (values: string[], join: "and" | "or") => (values.length <= 1 ? (values[0] ?? "") : `${values.slice(0, -1).join(", ")} ${join} ${values[values.length - 1]}`);

/** What the rule needs, in a sentence a person reads. */
export function expectation(test: RuleTest): string {
  switch (test.kind) {
    case "one_of":
      return `Answers ${list(test.values.map((value) => `"${value}"`), "or")}`;
    case "at_least":
      return `At least ${test.value}`;
    case "includes":
      return test.match === "all" ? `Includes ${test.values.length > 1 ? "all of " : ""}${list(test.values, "and")}` : `Includes ${test.atLeast && test.atLeast > 1 ? `at least ${test.atLeast} of ${list(test.values, "and")}` : list(test.values, "or")}`;
    case "hours": {
      const overnight = test.to <= test.from ? " (overnight)" : "";
      const part = test.minutes !== undefined && test.minutes < windowLength(test.from, test.to) ? `at least ${test.minutes % 60 === 0 ? `${test.minutes / 60} hour${test.minutes === 60 ? "" : "s"}` : `${test.minutes} minutes`} between` : "free from";
      const days = test.match === "all" ? `${test.days.length > 1 ? "both ".repeat(test.days.length === 2 ? 1 : 0) : ""}${list(test.days, "and")}` : test.atLeast && test.atLeast > 1 ? `at least ${test.atLeast} of ${list(test.days, "and")}` : list(test.days, "or");
      return `${days}, ${part} ${clockWords(test.from)} ${part.startsWith("at least") ? "and" : "to"} ${clockWords(test.to)}${overnight}`;
    }
    case "by_date":
      return `Can start by ${test.date}`;
    case "person_reviews":
      return "A person looks at this answer";
  }
}

// ── Checking a rubric before anyone is screened on it ────────────────────────────────────────────

export type ProblemCode =
  | "question_missing" | "question_type" | "choice_missing" | "unsafe" | "no_points" | "double_count" | "duplicate" | "gate_conflict" | "fixed_conflict"
  | "impossible" | "contradiction" | "hidden_question" | "weights" | "days_without_hours" | "empty";
/** `rule` names the row it belongs beside. `fix` says what to change. */
export type Problem = { code: ProblemCode; rule: string | null; words: string; fix: string };

const KEY = /^[a-z][a-z0-9_]{1,39}$/;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const subset = (a: string[], b: string[]) => a.every((value) => b.includes(value));

/** True when everyone who passes `strict` also passes `loose`: counting both would count one answer twice. */
export function implies(strict: RuleTest, loose: RuleTest): boolean {
  if (strict.kind !== loose.kind) return false;
  if (strict.kind === "one_of" && loose.kind === "one_of") return subset(strict.values, loose.values);
  if (strict.kind === "at_least" && loose.kind === "at_least") return strict.value >= loose.value;
  if (strict.kind === "by_date" && loose.kind === "by_date") return strict.date <= loose.date;
  if (strict.kind === "includes" && loose.kind === "includes") {
    if (strict.match === "all") return loose.match === "all" ? subset(loose.values, strict.values) : strict.values.filter((value) => loose.values.includes(value)).length >= (loose.atLeast ?? 1);
    return loose.match === "any" && subset(strict.values, loose.values) && (strict.atLeast ?? 1) >= (loose.atLeast ?? 1);
  }
  if (strict.kind === "hours" && loose.kind === "hours") {
    // Only a strict rule that needs the whole window on every day named says which hours are certainly free.
    if (strict.match !== "all" || strict.minutes !== undefined) return same(strict, loose);
    const free = strict.days.map((day) => hoursEntry(day, strict.from, strict.to));
    const days = daysCovered(free, loose);
    return loose.match === "all" ? days.length === loose.days.length : days.length >= (loose.atLeast ?? 1);
  }
  return false;
}

const two = (value: number) => String(value).padStart(2, "0");
export const hoursEntry = (day: string, from: number, to: number) => `${day} ${two(Math.floor(from / 60) % 24)}:${two(from % 60)}-${two(Math.floor(to / 60) % 24)}:${two(to % 60)}`;

function impossible(test: RuleTest): string | null {
  if (test.kind === "one_of" && test.values.length === 0) return "It accepts no answer.";
  if (test.kind === "at_least" && (!Number.isFinite(test.value) || test.value < 0 || test.value > 10_000)) return "The minimum must be from 0 to 10,000.";
  if (test.kind === "includes") {
    if (test.values.length === 0) return "It names no choices.";
    if (test.atLeast !== undefined && (!Number.isInteger(test.atLeast) || test.atLeast < 1 || test.atLeast > test.values.length)) return `It needs ${test.atLeast} of ${test.values.length} choices.`;
  }
  if (test.kind === "hours") {
    if (test.days.length === 0) return "It names no days.";
    if (![test.from, test.to].every((minute) => Number.isInteger(minute) && minute >= 0 && minute < DAY)) return "The times must be times of day.";
    if (test.from === test.to) return "The shift starts and ends at the same time.";
    if (test.minutes !== undefined && (!Number.isInteger(test.minutes) || test.minutes <= 0 || test.minutes > windowLength(test.from, test.to))) return "The hours needed are longer than the shift.";
    if (test.atLeast !== undefined && (!Number.isInteger(test.atLeast) || test.atLeast < 1 || test.atLeast > test.days.length)) return `It needs ${test.atLeast} of ${test.days.length} days.`;
  }
  if (test.kind === "by_date" && (!/^\d{4}-\d{2}-\d{2}$/.test(test.date) || Number.isNaN(Date.parse(test.date)))) return "The date isn't a date.";
  return null;
}

/** The answers a form's own gate ends an application on, as yes/no and choice values. */
const gateValue = (knockout: Knockout) => (knockout.test.kind === "equals" ? knockout.test.value : null);

export type CheckAgainst = { fields: Field[]; criteria: Criterion[] };

/**
 * Tidies a rubric and finds everything that would make it unfair, unanswerable or impossible, all at once and each
 * beside its rule. Wording that may never be used is refused outright, whoever sends it (`throwUnsafe`).
 */
export function checkRubric(input: Rubric, against: CheckAgainst): { rubric: Rubric; problems: Problem[] } {
  if (input.version > RUBRIC_VERSION) throw userError("This screening was saved by a newer version of Selestial. Reload the page.");
  if (input.rules.length > RUBRIC_LIMITS.rules) throw userError(`A role can have at most ${RUBRIC_LIMITS.rules} screening rules.`);
  const problems: Problem[] = [];
  const add = (code: ProblemCode, rule: Rule | null, words: string, fix: string) => problems.push({ code, rule: rule?.key ?? null, words, fix });
  const readable = new Map(readableFields(against.fields).map((field) => [field.key, field]));
  const seen = new Set<string>();
  const rules = input.rules.map((raw): Rule => {
    if (!KEY.test(raw.key) || seen.has(raw.key)) throw userError("Each screening rule needs its own short key of lower-case letters, digits and underscores.");
    seen.add(raw.key);
    const text = (value: string, max: number) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
    const label = text(raw.label, RUBRIC_LIMITS.label);
    if (!label) throw userError("Name every screening rule.");
    const rule: Rule = { ...raw, label, ask: text(raw.ask, RUBRIC_LIMITS.ask), weight: raw.use === "preferred" ? raw.weight : 0, test: raw.use === "manual" ? { kind: "person_reviews" } : raw.test, ...(raw.because ? { because: text(raw.because, RUBRIC_LIMITS.because) } : {}) };
    // Words about who someone is are refused in every rule, wherever it was written: the screen, chat, an agent or the API.
    const about = protectedOrAge(label) ?? protectedOrAge(rule.ask) ?? protectedOrAge(rule.because ?? "");
    if (about) throw userError(`"${label}" appears to be about ${about}. Recruiter does not ask about or screen on that. If you believe this is a lawful, job-related requirement, have it reviewed by counsel first.`);
    if (rule.use === "preferred") {
      const why = rule.field === "serviceAreas" ? "where someone lives" : unscorable(label);
      if (why) throw userError(`"${label}" is about ${why}, which never earns points. Make it required or for a person to look at, or remove it.`);
    }
    return rule;
  });

  for (const rule of rules) {
    const field = readable.get(rule.field);
    if (!field) {
      const asked = against.fields.find((row) => row.key === rule.field);
      const why = asked ? unreadable(asked) : null;
      if (why) throw userError(why);
      add("question_missing", rule, "The published application no longer asks this question.", "Add the question to the application, or remove this rule.");
      continue;
    }
    if (!FITS[rule.test.kind].includes(field.kind)) {
      const days = rule.test.kind === "hours" && field.key === "availableDays";
      add(days ? "days_without_hours" : "question_type", rule, days ? "The application asks which days, not which hours, so hours can't be checked from it." : `"${field.label}" can't be tested that way.`, days ? "Add the “Days and hours” question, or check only the days." : "Choose a test that fits the question.");
      continue;
    }
    const cant = impossible(rule.test);
    if (cant) add("impossible", rule, cant, "Change the rule so someone could meet it.");
    if (rule.use === "preferred" && !field.weighable) add("no_points", rule, `Answers to "${field.label}" never earn points.`, "Make it required or for a person to look at.");
    const values = rule.test.kind === "one_of" || rule.test.kind === "includes" ? rule.test.values : [];
    const gone = values.filter((value) => !field.options.includes(value));
    if (gone.length) add("choice_missing", rule, `The question doesn't offer ${list(gone.map((value) => `"${value}"`), "or")}.`, "Use the question's own choices.");
    if (rule.onlyIf) {
      const parent = readable.get(rule.onlyIf.field);
      if (!parent) add("question_missing", rule, "The answer it depends on isn't asked.", "Remove the condition, or add that question.");
      else if (parent.options.length && !parent.options.includes(rule.onlyIf.equals)) add("choice_missing", rule, `"${parent.label}" doesn't offer "${rule.onlyIf.equals}".`, "Use one of that question's own answers.");
    }
    // A question shown to only some applicants can't be required of all of them.
    if (field.showIf && rule.use === "required" && !same(rule.onlyIf, { field: field.showIf.key, equals: field.showIf.equals })) {
      add("hidden_question", rule, `Only applicants who answer "${field.showIf.equals}" to an earlier question see this one, so the others could never meet it.`, "Ask everyone, or apply the rule only to those who see it.");
    }
    if (field.knockout?.outcome === "gate") {
      const ends = gateValue(field.knockout);
      if (rule.test.kind === "one_of" && ends !== null && rule.test.values.includes(ends)) add("gate_conflict", rule, `The application itself ends on "${ends}", which this rule accepts.`, "Change one of them, so they agree.");
      else if (rule.use === "preferred") add("fixed_conflict", rule, "The application already ends on this answer, so points for it would count one answer twice.", "Keep the application's own rule and remove the points, or ask Recruiter to draft replacing it with a person's review.");
    }
    const fixed = against.criteria.find((criterion) => criterion.fixed && criterion.field === rule.field);
    if (fixed && rule.use === "preferred") add("fixed_conflict", rule, `"${fixed.label}" is already a fixed requirement on this answer.`, "Keep one rule: the fixed requirement, or a person's review.");
  }

  for (const [index, rule] of rules.entries()) {
    for (const other of rules.slice(index + 1)) {
      if (rule.field !== other.field || !same(rule.onlyIf, other.onlyIf)) continue;
      if (same(rule.test, other.test) && rule.test.kind !== "person_reviews") {
        add("duplicate", other, `This tests the same thing as "${rule.label}".`, "Remove one of them.");
        continue;
      }
      const [required, preferred] = rule.use === "required" && other.use === "preferred" ? [rule, other] : other.use === "required" && rule.use === "preferred" ? [other, rule] : [null, null];
      if (required && preferred && implies(required.test, preferred.test)) add("double_count", preferred, `Everyone who meets "${required.label}" meets this too, so the points would count one answer twice.`, "Make the preference go beyond the requirement, or remove it.");
      if (rule.use === "preferred" && other.use === "preferred" && (implies(rule.test, other.test) || implies(other.test, rule.test))) add("double_count", other, `This and "${rule.label}" give points for the same answer.`, "Keep one of them.");
      if (rule.use === "required" && other.use === "required" && rule.test.kind === "one_of" && other.test.kind === "one_of") {
        const accepted = rule.test.values;
        if (!other.test.values.some((value) => accepted.includes(value))) add("contradiction", other, `Nobody can meet this and "${rule.label}" together.`, "Change one of them.");
      }
    }
  }

  const preferred = rules.filter((rule) => rule.use === "preferred");
  for (const rule of preferred) if (!Number.isInteger(rule.weight) || rule.weight <= 0) add("weights", rule, "Points must be a whole number above zero.", "Give it points, or make it required or for a person to look at.");
  const total = preferred.reduce((sum, rule) => sum + (Number.isFinite(rule.weight) ? rule.weight : 0), 0);
  if (preferred.length && total !== 100) add("weights", null, `The points add up to ${total}, not 100.`, "Adjust the points so they add up to 100.");
  if (rules.length === 0) add("empty", null, "There is nothing to screen on yet.", "Start from a template, or add a rule.");
  if (!Number.isInteger(input.threshold) || input.threshold < 0 || input.threshold > 100) throw userError("The view's line must be a whole number from 0 to 100.");
  return { rubric: { version: RUBRIC_VERSION, template: input.template.slice(0, 40), equipment: input.equipment, threshold: input.threshold, rules }, problems };
}

/** A role's screening as a person reads it, one line a rule. Used in approvals, diffs and chat. */
export function ruleWords(rule: Rule): string {
  const use = rule.use === "required" ? "Required" : rule.use === "preferred" ? `Preferred, ${rule.weight} points` : "A person looks at it";
  return `${use}: ${rule.label}${rule.use === "manual" ? "" : ` (${expectation(rule.test).replace(/^./, (first) => first.toLowerCase())})`}${rule.onlyIf ? `, only when "${rule.onlyIf.equals}"` : ""}`;
}

/** What changed between two rubrics, in words, one line each. */
export function rubricChanges(before: Rubric | null, after: Rubric): string[] {
  if (!before) return after.rules.map((rule) => `Added. ${ruleWords(rule)}`);
  const out: string[] = [];
  for (const rule of after.rules) {
    const was = before.rules.find((row) => row.key === rule.key);
    if (!was) out.push(`Added. ${ruleWords(rule)}`);
    else if (!same(was, rule)) out.push(`Changed. ${ruleWords(was)} → ${ruleWords(rule)}`);
  }
  for (const rule of before.rules) if (!after.rules.some((row) => row.key === rule.key)) out.push(`Removed. ${ruleWords(rule)}`);
  if (before.threshold !== after.threshold) out.push(`The “Ready to interview” view's line: ${before.threshold} → ${after.threshold}`);
  if (before.equipment !== after.equipment) out.push(`${EQUIPMENT_WORDS[before.equipment]} → ${EQUIPMENT_WORDS[after.equipment]}`);
  return out;
}
