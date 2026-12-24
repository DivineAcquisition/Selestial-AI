/**
 * One definition of a hiring role, shared by every way a company sets up Recruiter: the company's general
 * setup (activation), Recruiter's own guided setup and the setup workspace's role list (convex/recruiterRoles.ts).
 *
 * A role is what one group of hires has in common: the title, whether they are employees or contractors,
 * how many are needed, the kinds of cleaning, where, which days and which part of the day, how pay is
 * worked out, and anything they must have. A company that needs evening contractors for offices and a
 * daytime employee for homes has two roles, never one role with both mixed in.
 *
 * Nothing here is invented. A choice the Owner hasn't made stays unmade (`rolesFromFacts` asks instead of
 * guessing), and pay is never a number here: only how it is worked out, which the Owner chooses. Pay
 * amounts are approved on the role itself, as before.
 */
import type { Criterion, Question } from "./schema";
import { WEEKDAYS } from "./formDefinition";
import { CATEGORY_CHOICES } from "../setup/facts";

export const ROLE_SHIFTS = ["daytime", "evening", "overnight", "flexible"] as const;
export type RoleShift = (typeof ROLE_SHIFTS)[number];
export const SHIFT_WORDS: Record<RoleShift, string> = { daytime: "daytime", evening: "evenings, after business hours", overnight: "overnight", flexible: "flexible hours" };

/** How pay is worked out. "unknown" means the Owner hasn't decided yet, and the role says so. */
export const PAY_BASES = ["hourly", "share", "per_job", "salary", "unknown"] as const;
export type PayBasis = (typeof PAY_BASES)[number];
export const PAY_BASIS_WORDS: Record<PayBasis, string> = { hourly: "paid by the hour", share: "paid a share of each job", per_job: "paid a set amount per job", salary: "paid a salary", unknown: "pay not decided yet" };

export const ENGAGEMENTS = ["employee", "contractor"] as const;
export type Engagement = (typeof ENGAGEMENTS)[number];

export const SERVICE_TYPES = CATEGORY_CHOICES.map((choice) => choice.value);
export const MAX_ROLES = 10;
export const MAX_OPENINGS = 500;

export type RoleDefinition = {
  /** The Owner's screen names each row; the same key always means the same role, so saving twice never makes two. */
  key: string;
  title: string;
  engagement: Engagement;
  openings: number;
  serviceTypes: string[];
  location: string;
  /** 0 = Monday … 6 = Sunday, as WEEKDAYS. */
  days: number[];
  shift: RoleShift;
  payBasis: PayBasis;
  /** Must-haves in the Owner's words, each reviewed by a person. Never decided by code. */
  requirements: string[];
};

export type RoleInput = { [K in keyof RoleDefinition]?: unknown };

const trimmed = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/** Checks one role as typed. Every problem is returned in words, at once, so the Owner fixes them together. */
export function checkRole(input: RoleInput): { ok: true; role: RoleDefinition } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const key = trimmed(input.key);
  if (!/^[a-z0-9_-]{1,40}$/i.test(key)) problems.push("Each role needs a short key of letters, numbers, - or _.");
  const title = trimmed(input.title);
  if (!title) problems.push("Name the role.");
  else if (title.length > 120) problems.push("Keep the role's name under 120 characters.");
  const engagement = input.engagement;
  if (!ENGAGEMENTS.includes(engagement as Engagement)) problems.push(`Choose whether "${title || "this role"}" is for employees or contractors.`);
  const openings = input.openings;
  if (typeof openings !== "number" || !Number.isInteger(openings) || openings < 1 || openings > MAX_OPENINGS) problems.push(`Enter how many people "${title || "this role"}" needs, as a whole number from 1 to ${MAX_OPENINGS}.`);
  const serviceTypes = Array.isArray(input.serviceTypes) ? [...new Set(input.serviceTypes.filter((v): v is string => typeof v === "string"))] : [];
  if (!serviceTypes.length) problems.push(`Choose at least one kind of cleaning for "${title || "this role"}".`);
  if (serviceTypes.some((value) => !SERVICE_TYPES.includes(value))) problems.push("One of the kinds of cleaning isn't one Selestial knows.");
  const location = trimmed(input.location);
  if (!location) problems.push(`Say where "${title || "this role"}" works.`);
  else if (location.length > 200) problems.push("Keep the location under 200 characters.");
  const days = Array.isArray(input.days) ? [...new Set(input.days)].filter((d): d is number => typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b) : [];
  if (!days.length || (Array.isArray(input.days) && days.length !== new Set(input.days).size)) problems.push(`Choose the days "${title || "this role"}" works.`);
  if (!ROLE_SHIFTS.includes(input.shift as RoleShift)) problems.push(`Choose when in the day "${title || "this role"}" works.`);
  if (!PAY_BASES.includes(input.payBasis as PayBasis)) problems.push(`Choose how "${title || "this role"}" is paid, or "Not decided yet".`);
  else if (input.payBasis === "share" && engagement === "employee") problems.push(`An employee role isn't paid a share of each job. Choose another way "${title || "this role"}" is paid.`);
  const requirements = Array.isArray(input.requirements) ? [...new Set(input.requirements.map(trimmed).filter(Boolean))] : [];
  if (requirements.length > 10) problems.push("List up to 10 must-haves per role.");
  if (requirements.some((r) => r.length > 60)) problems.push("Keep each must-have under 60 characters.");
  if (problems.length) return { ok: false, problems };
  return { ok: true, role: { key, title, engagement: engagement as Engagement, openings: openings as number, serviceTypes, location, days, shift: input.shift as RoleShift, payBasis: input.payBasis as PayBasis, requirements } };
}

/** Checks a whole list: each role, and that no two share a key. */
export function checkRoles(inputs: RoleInput[]): { ok: true; roles: RoleDefinition[] } | { ok: false; problems: string[] } {
  if (!inputs.length) return { ok: false, problems: ["Add at least one role."] };
  if (inputs.length > MAX_ROLES) return { ok: false, problems: [`Set up to ${MAX_ROLES} roles at a time.`] };
  const problems: string[] = [];
  const roles: RoleDefinition[] = [];
  for (const input of inputs) {
    const checked = checkRole(input);
    if (checked.ok) roles.push(checked.role);
    else problems.push(...checked.problems);
  }
  const keys = roles.map((r) => r.key);
  if (new Set(keys).size !== keys.length) problems.push("Two roles have the same key.");
  return problems.length ? { ok: false, problems: [...new Set(problems)] } : { ok: true, roles };
}

/** "Monday to Friday", "Saturday and Sunday", "Monday, Wednesday and Friday". */
export function daysWords(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 7) return "every day";
  const run = sorted.length >= 3 && sorted.every((d, i) => i === 0 || d === sorted[i - 1] + 1);
  if (run) return `${WEEKDAYS[sorted[0]]} to ${WEEKDAYS[sorted[sorted.length - 1]]}`;
  const names = sorted.map((d) => WEEKDAYS[d]);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function availabilityWords(role: Pick<RoleDefinition, "days" | "shift">): string {
  return `${daysWords(role.days)}, ${SHIFT_WORDS[role.shift]}`;
}

const kindWords = (serviceTypes: string[]) => serviceTypes.map((value) => CATEGORY_CHOICES.find((c) => c.value === value)?.label.toLowerCase() ?? value).join(", ");

/**
 * The role as a hiring need's fields (convex/hiringNeeds.ts checkedNeed): its own questions and screening. Every
 * requirement is reviewed by a person except getting to jobs, which the applicant answers yes or no; none is fixed,
 * so nobody is declined by code from a role made here.
 */
export function needFieldsFor(role: RoleDefinition, companyName: string) {
  const questions: Question[] = [{ key: "transport", label: "Do you have reliable transportation to get to each job?", kind: "yes_no", required: true }];
  if (role.engagement === "contractor") questions.push({ key: "supplies", label: "Can you bring your own cleaning supplies and equipment?", kind: "yes_no", required: false });
  if (role.shift === "evening") questions.push({ key: "evenings", label: "Can you work evenings, after business hours?", kind: "yes_no", required: true });
  if (role.shift === "overnight") questions.push({ key: "overnight", label: "Can you work overnight shifts?", kind: "yes_no", required: true });
  if (role.serviceTypes.includes("short_term_rental")) questions.push({ key: "same_day", label: "Can you work same-day turnovers between guest check-out and check-in?", kind: "yes_no", required: false });

  const criteria: Criterion[] = [
    { key: "transport_ok", label: "Has reliable transportation", field: "q.transport", test: { kind: "is_true" }, fixed: false },
    { key: "availability", label: `Available ${availabilityWords(role)}`, field: "availableDays", test: { kind: "person_reviews" }, fixed: false },
    ...(role.shift === "evening" ? [{ key: "evenings_ok", label: "Can work evenings", field: "q.evenings", test: { kind: "is_true" as const }, fixed: false }] : []),
    ...(role.shift === "overnight" ? [{ key: "overnight_ok", label: "Can work overnight", field: "q.overnight", test: { kind: "is_true" as const }, fixed: false }] : []),
    { key: "experience", label: "Paid cleaning experience", field: "experienceYears", test: { kind: "person_reviews" }, fixed: false },
  ];

  return {
    title: role.title,
    responsibilities: `Clean ${kindWords(role.serviceTypes)} for ${companyName} to the company's checklist, ${SHIFT_WORDS[role.shift]}, arrive on time, and report anything unusual at a visit.`,
    serviceTypes: role.serviceTypes,
    location: role.location,
    requiredAvailability: availabilityWords(role),
    requiredSkills: role.requirements,
    engagement: role.engagement,
    openings: role.openings,
    questions,
    criteria,
  };
}

/** What a stored role says, for comparing an edit and for screens. */
export function definitionOf(need: { roleKey?: string; title: string; engagement: Engagement; openings: number; serviceTypes: string[]; location: string; requiredSkills: string[]; schedule?: { days: number[]; shift: RoleShift }; payBasis?: PayBasis }): Partial<RoleDefinition> {
  return { key: need.roleKey, title: need.title, engagement: need.engagement, openings: need.openings, serviceTypes: need.serviceTypes, location: need.location, requirements: need.requiredSkills, days: need.schedule?.days, shift: need.schedule?.shift, payBasis: need.payBasis };
}

/**
 * The role setup can draft from the company's confirmed facts, or why it must ask instead. Employees only, or
 * contractors only, give one role; anything else (both, a subcontractor company, nothing said) is the Owner's to
 * describe, role by role, and is never turned into a single employee vacancy.
 */
export function engagementFromFacts(workforce: string[]): { engagement: Engagement; confirmed: boolean } | { ask: string } {
  const employees = workforce.includes("employees");
  const contractors = workforce.includes("contractors");
  if (employees && contractors) return { ask: "You hire both employees and contractors. Tell Recruiter about each role, so each gets the right application and agreement." };
  if (employees) return { engagement: "employee", confirmed: true };
  if (contractors) return { engagement: "contractor", confirmed: true };
  if (workforce.includes("subcontractors")) return { ask: "Your cleaners come through subcontractor companies. Tell Recruiter whether this role is for employees or independent contractors." };
  // Nothing said: a draft can still be prepared, with the choice left open on the role (`UNCONFIRMED_PROVENANCE`), so it
  // can't be opened until the Owner chooses contractor or employee and how many people.
  return { engagement: "employee", confirmed: false };
}

/**
 * The provenance a drafted role carries when the kind of worker wasn't said: the parts setup filled in, and none for
 * engagement or openings, so the role shows them as needing the Owner and can't be opened until they are chosen
 * (lib/recruiter/setup.ts roleBlockers).
 */
export const UNCONFIRMED_PROVENANCE = [
  { field: "title", source: "suggested" as const, note: "Prepared by setup. Rename it if it isn't right." },
  { field: "location", source: "company" as const },
  { field: "requiredAvailability", source: "suggested" as const },
  { field: "responsibilities", source: "suggested" as const },
];
