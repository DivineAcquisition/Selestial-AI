/**
 * Recruiter's setup workspace, as pure rules (docs/recruiter/10-setup-workspace.md). Nothing here reads the
 * database: it describes a role's parts and where they came from, turns an owner's requests into checked
 * edits of the application draft, validates the owner's message wording, and says what a change touches.
 * The records themselves are the same hiring needs, forms and settings the rest of Recruiter uses.
 */
import type { Doc } from "../../_generated/dataModel";
import { userError } from "../errors";
import { fieldsFor } from "./form";
import { BUILTINS, CUSTOM_KINDS, sensitiveWording, type FieldKind, type FormDefinition, type FormField } from "./formDefinition";
import { assertJobRelated } from "./fairness";

// ── Role kinds and what Recruiter may suggest for them ──────────────────────────────────────────

export const ROLE_KINDS = {
  residential: {
    label: "Residential cleaner",
    title: "Residential Cleaner",
    suggestion: "Clean customers' homes to the company's checklist: kitchens, bathrooms, floors, dusting and tidying. Arrive on time, respect each home and report anything unusual.",
    skills: ["residential cleaning"],
  },
  commercial: {
    label: "Commercial or office cleaner",
    title: "Commercial Cleaner",
    suggestion: "Clean offices and commercial spaces to the company's checklist: trash, restrooms, floors, surfaces and common areas, often outside business hours. Follow each site's access rules.",
    skills: ["commercial cleaning"],
  },
  str_turnover: {
    label: "STR turnover cleaner",
    title: "Turnover Cleaner",
    suggestion: "Reset short-term rentals between guests: strip and remake beds, clean to the property's checklist, restock supplies and report damage or anything left behind, within tight check-out to check-in windows.",
    skills: ["turnover cleaning", "linen handling"],
  },
  other: { label: "Another role", title: "", suggestion: "", skills: [] as string[] },
} as const;
export type RoleKind = keyof typeof ROLE_KINDS;
export const ROLE_KIND_KEYS = ["residential", "commercial", "str_turnover", "other"] as const;

// ── A role's parts and where each came from ─────────────────────────────────────────────────────

export type PartState = "supplied" | "imported" | "company" | "suggested" | "missing" | "optional";
export type Part = { key: string; label: string; value: string | null; state: PartState; note: string | null };

const STATE_NOTE: Record<string, string> = { owner: "Your answer", company: "Company profile", imported: "Uploaded job description", suggested: "Recruiter's suggestion, accepted" };

const clean = (value: string | undefined | null) => (value ?? "").trim();

/** Whether this role came from the setup workspace, which keeps track of what the Owner has actually said. */
export const fromSetup = (need: Pick<Doc<"hiringNeeds">, "provenance">) => need.provenance !== undefined;

function sourceOf(need: Pick<Doc<"hiringNeeds">, "provenance">, field: string): { source: string; note?: string } | null {
  return need.provenance?.find((row) => row.field === field) ?? null;
}

export function payWords(need: Pick<Doc<"hiringNeeds">, "compensation" | "engagement">, owner: boolean): string | null {
  const pay = need.compensation?.pay;
  if (!pay) return null;
  if (!owner) return "Approved by the Owner";
  return pay.kind === "hourly" ? `$${(pay.hourlyCents / 100).toFixed(2)} an hour` : `${pay.shareBps / 100}% of each job`;
}

/** The role, part by part, with its state: supplied, imported, suggested, missing. Pay is shown only to the Owner. */
export function roleParts(need: Doc<"hiringNeeds">, owner: boolean): Part[] {
  const setup = fromSetup(need);
  const part = (key: string, label: string, value: string, optional = false): Part => {
    const src = sourceOf(need, key);
    const suggestion = need.suggestions?.find((row) => (key === "responsibilities" && row.field === "responsibilities") || (key === "experience" && row.field === "experience"));
    if (clean(value)) return { key, label, value: clean(value), state: src ? (src.source === "owner" ? "supplied" : (src.source as PartState)) : "supplied", note: src ? (src.note ?? STATE_NOTE[src.source] ?? null) : setup ? null : "Saved in Recruiter's Playbook" };
    if (suggestion) return { key, label, value: suggestion.text, state: "suggested", note: suggestion.note ?? "Recruiter's suggestion. Accept it to use it." };
    return { key, label, value: null, state: optional ? "optional" : "missing", note: optional ? "Optional" : "Needs your input" };
  };
  const engagementSet = !setup || Boolean(sourceOf(need, "engagement"));
  const pay = payWords(need, owner);
  const requirements = [
    clean(need.experience) ? `Experience: ${clean(need.experience)}` : null,
    need.requiredSkills.length ? `Skills: ${need.requiredSkills.join(", ")}` : null,
    ...need.criteria.map((row) => `${row.fixed ? "Required" : "Preferred"}: ${row.label}`),
  ].filter(Boolean) as string[];
  return [
    part("title", "Role", need.title),
    { key: "openings", label: "Openings", value: String(need.openings), state: setup && !sourceOf(need, "openings") ? "missing" : "supplied", note: setup && !sourceOf(need, "openings") ? "Needs your input" : null },
    part("location", "Location or service area", [need.location, need.coverageAreas.length ? `(${need.coverageAreas.join(", ")})` : ""].join(" ")),
    engagementSet ? { key: "engagement", label: "Engagement", value: need.engagement === "contractor" ? "Independent contractor" : "Employee", state: "supplied", note: sourceOf(need, "engagement") ? (STATE_NOTE[sourceOf(need, "engagement")!.source] ?? null) : null } : { key: "engagement", label: "Engagement", value: null, state: "missing", note: "Needs your input. Recruiter won't choose contractor or employee for you." },
    pay ? { key: "compensation", label: "Compensation", value: pay, state: "supplied", note: "Approved by you" } : { key: "compensation", label: "Compensation", value: null, state: "missing", note: owner ? "Needs your input. It doesn't block sharing the application, but no offer can go out without it." : "The Owner sets pay." },
    part("requiredAvailability", "Availability", need.requiredAvailability),
    part("responsibilities", "Responsibilities", need.responsibilities),
    requirements.length ? { key: "requirements", label: "Requirements", value: requirements.join("\n"), state: "supplied", note: null } : { key: "requirements", label: "Requirements", value: null, state: "optional", note: "None yet. Say what's required or preferred." },
  ];
}

/** What stops this role from being opened, in plain words. Empty: it can be opened. */
export function roleBlockers(need: Doc<"hiringNeeds">): string[] {
  const out: string[] = [];
  if (!clean(need.title)) out.push("Name the role.");
  if (!clean(need.location)) out.push("Add the location or service area.");
  if (!clean(need.requiredAvailability)) out.push("Add the availability you need.");
  if (!clean(need.responsibilities)) out.push("Add the responsibilities.");
  if (fromSetup(need) && !sourceOf(need, "engagement")) out.push("Choose contractor or employee.");
  if (fromSetup(need) && !sourceOf(need, "openings")) out.push("Say how many people you're hiring.");
  return out;
}

export const RECRUITING_SNAPSHOT_FIELDS = ["title", "responsibilities", "location", "coverageAreas", "requiredAvailability", "requiredSkills", "experience", "equipment", "engagement", "openings", "criteria", "questions", "provenance", "suggestions"] as const;

export function snapshotOf(need: Doc<"hiringNeeds">): string {
  return JSON.stringify(Object.fromEntries(RECRUITING_SNAPSHOT_FIELDS.map((key) => [key, need[key] ?? null])));
}

/** Words for the parts that differ between two role snapshots. */
export function describeRoleChange(before: Doc<"hiringNeeds"> | null, after: Doc<"hiringNeeds">): string[] {
  const labels: Record<string, string> = { title: "Role title", responsibilities: "Responsibilities", location: "Location", coverageAreas: "Service area", requiredAvailability: "Availability", requiredSkills: "Skills", experience: "Experience", equipment: "Equipment", engagement: "Engagement", openings: "Openings", criteria: "Requirements", questions: "Role questions" };
  if (!before) return [`Started the role "${after.title}"`];
  const lines: string[] = [];
  for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
    if (JSON.stringify((before as Record<string, unknown>)[key] ?? null) !== JSON.stringify((after as Record<string, unknown>)[key] ?? null)) lines.push(`${labels[key]} updated`);
  }
  return lines;
}

// ── Weekend-only and other effects on what is already prepared ─────────────────────────────────

const WEEKDAY_WORDS = /\b(weekday|weekdays|monday|tuesday|wednesday|thursday|friday|mon-fri|monday to friday|monday through friday)\b/i;
const WEEKEND_ONLY = /\bweekends?\s*(only)?\b/i;

/** Prepared words and records that no longer fit the role after its availability changed. Plain sentences. */
export function availabilityImpact(availability: string, wording: { label: string; text: string }[], sendDays: number[]): string[] {
  const out: string[] = [];
  const weekendsOnly = WEEKEND_ONLY.test(availability) && !WEEKDAY_WORDS.test(availability);
  if (!weekendsOnly) return out;
  for (const piece of wording) if (WEEKDAY_WORDS.test(piece.text)) out.push(`${piece.label} mentions weekdays and will need to change.`);
  if (sendDays.length && sendDays.every((day) => day >= 1 && day <= 5)) out.push("Recruiter's sending days are weekdays only, so reminders will wait until Monday. Change them in Recruiter controls if that's not what you want.");
  return out;
}

// ── The application draft ───────────────────────────────────────────────────────────────────────

export type FormOp =
  | { op: "add_question"; label: string; kind: FieldKind; options?: string[]; required?: boolean; help?: string }
  | { op: "remove_question"; match: string }
  | { op: "set_required"; match: string; required: boolean }
  | { op: "rename_question"; match: string; label: string }
  | { op: "shorten" }
  | { op: "move_question"; match: string; direction: "up" | "down" };

const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The field an owner means: its id, its label, or a label that contains what they said. */
export function findField(def: FormDefinition, match: string): { section: number; index: number; field: FormField } | null {
  const wanted = norm(match);
  if (!wanted) return null;
  const all = def.sections.flatMap((section, s) => section.fields.map((field, index) => ({ section: s, index, field })));
  return (
    all.find((row) => norm(row.field.id) === wanted) ??
    all.find((row) => norm(row.field.label) === wanted) ??
    all.find((row) => norm(row.field.label).includes(wanted) || (norm(BUILTINS[row.field.id]?.name ?? "").includes(wanted) && wanted.length > 2)) ??
    null
  );
}

const slug = (label: string) => norm(label).split(" ").slice(0, 4).join("_").replace(/^[^a-z]+/, "").slice(0, 30) || "question";

/** Optional standard questions a shorter application leaves out. Name, email, phone and permission to text stay. */
const TRIMMABLE = ["experienceSummary", "earliestStart", "city", "address", "resume", "hoursPerWeek"];

/** Applies the requested edits to a copy of the draft. Nothing is saved here; the result says what was done and what was refused and why. */
export function applyFormOps(input: FormDefinition, ops: FormOp[]): { definition: FormDefinition; done: string[]; refused: string[] } {
  const def = structuredClone(input);
  const done: string[] = [];
  const refused: string[] = [];
  for (const op of ops) {
    if (op.op === "add_question") {
      const label = op.label.trim();
      if (!label) { refused.push("A question needs its words."); continue; }
      if (!CUSTOM_KINDS.includes(op.kind)) { refused.push(`"${label}" can't be that kind of question.`); continue; }
      if (findField(def, label) && norm(findField(def, label)!.field.label) === norm(label)) { refused.push(`The application already asks "${label}".`); continue; }
      const wording = sensitiveWording(label);
      if (wording) { refused.push(`"${label}" asks for ${wording}. The application never asks for that; onboarding collects it privately.`); continue; }
      let section = def.sections.find((row) => row.id === "role_questions");
      if (!section) { section = { id: "role_questions", title: "About this role", description: "", fields: [] }; def.sections.push(section); }
      const taken = new Set(def.sections.flatMap((row) => row.fields.map((field) => field.id)));
      let id = slug(label);
      for (let i = 2; taken.has(id); i += 1) id = `${slug(label).slice(0, 26)}_${i}`;
      const options = op.kind === "yes_no" ? [] : (op.options ?? []);
      section.fields.push({ id, builtin: false, kind: op.kind, label, help: op.help ?? "", placeholder: "", required: op.required ?? false, options });
      done.push(`Added "${label}"`);
    } else if (op.op === "remove_question") {
      const hit = findField(def, op.match);
      if (!hit) { refused.push(`No question matches "${op.match}".`); continue; }
      const locked = hit.field.builtin ? BUILTINS[hit.field.id]?.locked : undefined;
      if (hit.field.id === "fullName" || hit.field.id === "email") { refused.push(`"${hit.field.label}" can't be removed: every application needs it.`); continue; }
      def.sections[hit.section].fields.splice(hit.index, 1);
      const cascaded: string[] = [];
      if (hit.field.id === "phone") {
        for (const section of def.sections) section.fields = section.fields.filter((field) => { if (field.id === "smsConsent") { cascaded.push(field.label); return false; } return true; });
      }
      void locked;
      done.push(`Removed "${hit.field.label}"${cascaded.length ? ` (and "${cascaded[0]}", which needs the phone number)` : ""}`);
    } else if (op.op === "set_required") {
      const hit = findField(def, op.match);
      if (!hit) { refused.push(`No question matches "${op.match}".`); continue; }
      const locked = hit.field.builtin ? BUILTINS[hit.field.id]?.locked : undefined;
      if (locked?.includes("required")) { refused.push(`"${hit.field.label}" is always required.`); continue; }
      if (["consent", "statement"].includes(hit.field.kind) && !op.required) { refused.push(`"${hit.field.label}" can't be made optional.`); continue; }
      if (hit.field.required === op.required) { refused.push(`"${hit.field.label}" is already ${op.required ? "required" : "optional"}.`); continue; }
      hit.field.required = op.required;
      done.push(`Made "${hit.field.label}" ${op.required ? "required" : "optional"}`);
    } else if (op.op === "rename_question") {
      const hit = findField(def, op.match);
      if (!hit) { refused.push(`No question matches "${op.match}".`); continue; }
      const locked = hit.field.builtin ? BUILTINS[hit.field.id]?.locked : undefined;
      if (locked?.includes("wording")) { refused.push(`The wording of "${hit.field.label}" is fixed.`); continue; }
      const label = op.label.trim();
      if (!label) { refused.push("A question needs its words."); continue; }
      hit.field.label = label;
      done.push(`Reworded the question to "${label}"`);
    } else if (op.op === "move_question") {
      const hit = findField(def, op.match);
      if (!hit) { refused.push(`No question matches "${op.match}".`); continue; }
      const fields = def.sections[hit.section].fields;
      const to = hit.index + (op.direction === "up" ? -1 : 1);
      if (to < 0 || to >= fields.length) { refused.push(`"${hit.field.label}" is already at the ${op.direction === "up" ? "top" : "bottom"} of its section.`); continue; }
      [fields[hit.index], fields[to]] = [fields[to], fields[hit.index]];
      done.push(`Moved "${hit.field.label}" ${op.direction}`);
    } else {
      const removed: string[] = [];
      for (const section of def.sections) {
        section.fields = section.fields.filter((field) => {
          const trim = (field.builtin && TRIMMABLE.includes(field.id) && !field.required) || (!field.builtin && !field.required && field.kind !== "consent" && field.kind !== "statement");
          if (trim) removed.push(field.label);
          return !trim;
        });
      }
      def.sections = def.sections.filter((section) => section.fields.length > 0);
      if (removed.length) done.push(`Shortened the application: removed ${removed.length} optional question${removed.length === 1 ? "" : "s"} (${removed.slice(0, 4).join(", ")}${removed.length > 4 ? "…" : ""})`);
      else refused.push("Every remaining question is required, so there is nothing optional to remove.");
    }
  }
  return { definition: def, done, refused };
}

/** Screening requirements the application no longer asks the question for. They can't be checked until it does. */
export function criteriaConflicts(def: FormDefinition, need: Pick<Doc<"hiringNeeds">, "coverageAreas" | "questions" | "criteria">): { criterion: string; label: string; question: string }[] {
  const asked = new Set(fieldsFor(def, need).map((field) => field.key));
  return need.criteria.filter((criterion) => !asked.has(criterion.field)).map((criterion) => ({ criterion: criterion.key, label: criterion.label, question: BUILTINS[criterion.field]?.name ?? criterion.field }));
}

/** A starter application for a role: the short standard form, titled for the company. The owner edits from there. */
export function conflictWords(conflicts: ReturnType<typeof criteriaConflicts>): string[] {
  return conflicts.map((row) => `"${row.label}" can't be checked any more: the application no longer asks "${row.question}".`);
}

// ── Message wording ─────────────────────────────────────────────────────────────────────────────

/** The variables an owner sees by name, and the placeholder stored for each. */
export const VARIABLES = [
  { token: "{first_name}", label: "Applicant first name" },
  { token: "{role}", label: "Role" },
  { token: "{company}", label: "Company name" },
  { token: "{link}", label: "Application link" },
] as const;

export const toFriendly = (text: string) => VARIABLES.reduce((out, row) => out.split(row.token).join(`[${row.label}]`), text);
export const toStored = (text: string) => VARIABLES.reduce((out, row) => out.split(`[${row.label}]`).join(row.token), text);

export type Wording = { subject: string; body: string };

/** The owner's own words for a message, checked. The link must be there; nothing the application never asks for. */
export function checkedWording(input: Wording, label: string, needsLink = true): Wording {
  const subject = toStored(input.subject).trim();
  const body = toStored(input.body).trim();
  if (!subject || !body) throw userError(`Write both the subject and the text of the ${label}.`);
  if (subject.length > 160 || body.length > 3000) throw userError(`The ${label} is too long.`);
  const unknown = [...(subject + body).matchAll(/\{([^}]*)\}/g)].map((m) => `{${m[1]}}`).filter((token) => !VARIABLES.some((row) => row.token === token));
  if (unknown.length) throw userError(`The ${label} uses ${unknown[0]}, which Recruiter can't fill in. Use the applicant's first name, role, company or link.`);
  if (needsLink && !body.includes("{link}")) throw userError(`The ${label} must include the application link.`);
  const wording = sensitiveWording(`${subject} ${body}`);
  if (wording) throw userError(`The ${label} asks for ${wording}. Recruiter's messages never do.`);
  assertJobRelated(`${subject} ${body}`, `The ${label}`);
  return { subject, body };
}

/** Shorter reminders and one-reminder asks, as numbers. Hours between messages, at most five. */
export function checkedFollowUps(hours: number[], max: number): { followUpHours: number[]; maxFollowUps: number } {
  const clean = [...new Set(hours.map((h) => Math.round(h)))].filter((h) => h >= 1 && h <= 24 * 30).sort((a, b) => a - b);
  if (hours.length && clean.length === 0) throw userError("Reminders need to be between 1 hour and 30 days after the invitation.");
  if (clean.length > 5) throw userError("Recruiter sends at most five reminders.");
  if (!Number.isInteger(max) || max < 0 || max > clean.length) throw userError("The number of reminders can't be more than the times you set.");
  return { followUpHours: clean, maxFollowUps: max };
}

export const hoursWords = (hours: number) => (hours % 24 === 0 ? `${hours / 24} day${hours === 24 ? "" : "s"}` : `${hours} hour${hours === 1 ? "" : "s"}`);

/** The mode names Selestial uses everywhere. */
export const LEVEL_NAMES: Record<string, string> = { off: "Off", propose: "Ask me first", execute_and_report: "Act and notify me", execute: "Act automatically" };

/** Sending window: minutes into the company's day and the weekdays (0 is Sunday). */
export function checkedWindow(input: { sendFromMinute?: number; sendUntilMinute?: number; sendDays?: number[] }, current: { sendFromMinute: number; sendUntilMinute: number; sendDays: number[] }) {
  const sendFromMinute = input.sendFromMinute ?? current.sendFromMinute;
  const sendUntilMinute = input.sendUntilMinute ?? current.sendUntilMinute;
  const sendDays = [...new Set(input.sendDays ?? current.sendDays)].sort();
  if (![sendFromMinute, sendUntilMinute].every((m) => Number.isInteger(m) && m >= 0 && m <= 1440)) throw userError("Sending hours must be times of day.");
  if (sendFromMinute >= sendUntilMinute) throw userError("Sending must start before it ends.");
  if (sendDays.length === 0 || sendDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw userError("Choose at least one day to send on.");
  return { sendFromMinute, sendUntilMinute, sendDays };
}
