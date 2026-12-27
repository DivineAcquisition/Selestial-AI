/**
 * An Instant Form's questions, matched to what Sales works with (docs/marketing/04-meta-ads.md). Pure.
 *
 * The Owner says what each question means; Selestial suggests, and never changes an answer already given. Everything a person
 * typed on Meta is outside text: it is kept short, kept as data, and never read as an instruction. What can't be read is
 * left out of the facts and still shown as the answer it was.
 */
import type { Fact, ServiceKind } from "../sales/agentSchema";
import type { FormQuestion, RawLead } from "./metaLeads";

export const LEAD_FIELDS = ["full_name", "first_name", "last_name", "email", "phone", "postal_code", "city", "street_address", "company_name", "service_type", "frequency", "requested_date", "property_size", "bedrooms", "bathrooms", "building_type", "walkthrough", "answer", "ignore"] as const;
export type LeadField = (typeof LEAD_FIELDS)[number];
export const LEAD_FIELD_WORDS: Record<LeadField, string> = {
  full_name: "Full name",
  first_name: "First name",
  last_name: "Last name",
  email: "Email",
  phone: "Phone",
  postal_code: "ZIP code",
  city: "City",
  street_address: "Street address",
  company_name: "Business name",
  service_type: "Type of cleaning",
  frequency: "How often",
  requested_date: "Preferred date",
  property_size: "Size (square feet)",
  bedrooms: "Bedrooms",
  bathrooms: "Bathrooms",
  building_type: "Type of building",
  walkthrough: "Wants a walkthrough",
  answer: "Keep as an answer",
  ignore: "Don't keep",
};
/** One question can fill each of these. The rest may repeat. */
const SINGLE = new Set<LeadField>(LEAD_FIELDS.filter((f) => f !== "answer" && f !== "ignore"));

export type Mapping = { key: string; field: LeadField };

const BY_TYPE: Record<string, LeadField> = { FULL_NAME: "full_name", FIRST_NAME: "first_name", LAST_NAME: "last_name", EMAIL: "email", WORK_EMAIL: "email", PHONE: "phone", PHONE_OTP: "phone", USER_PROVIDED_PHONE_NUMBER: "phone", WORK_PHONE_NUMBER: "phone", WHATSAPP_NUMBER: "phone", ZIP: "postal_code", POST_CODE: "postal_code", CITY: "city", STREET_ADDRESS: "street_address", COMPANY_NAME: "company_name", DATE_TIME: "requested_date" };
const BY_WORDS: [RegExp, LeadField][] = [
  [/walk[\s_-]?through|site visit|tour the/i, "walkthrough"],
  [/square|sq\.?\s?ft|sqft|how (big|large)|size/i, "property_size"],
  [/bed\s?rooms?/i, "bedrooms"],
  [/bath\s?rooms?/i, "bathrooms"],
  [/how often|frequency|weekly|recurring/i, "frequency"],
  [/type of (building|facility|space|property)|building type|facility/i, "building_type"],
  [/(type|kind) of (cleaning|service)|which service|what service|service (do|are) you/i, "service_type"],
  [/when (would|do|should)|start date|preferred (date|day)|what day/i, "requested_date"],
  [/zip|postal/i, "postal_code"],
  [/(company|business|organi[sz]ation) name/i, "company_name"],
];

/** What each question probably means. Meta's own question types are certain; words are a guess the Owner checks. */
export function suggestMapping(questions: readonly FormQuestion[]): Mapping[] {
  const used = new Set<LeadField>();
  return questions.map((q) => {
    const guess = BY_TYPE[q.type.toUpperCase()] ?? BY_WORDS.find(([pattern]) => pattern.test(`${q.label} ${q.key}`))?.[1] ?? "answer";
    const field = SINGLE.has(guess) && used.has(guess) ? "answer" : guess;
    used.add(field);
    return { key: q.key, field };
  });
}

/** Why a mapping can't be saved, or null. A form with no way to reach the person can still be used: those leads wait for a person. */
export function mappingProblem(questions: readonly FormQuestion[], mapping: readonly Mapping[]): string | null {
  const keys = new Set(questions.map((q) => q.key));
  if (mapping.some((m) => !keys.has(m.key))) return "One of these questions isn't on the form any more. Refresh the forms and look again.";
  if (new Set(mapping.map((m) => m.key)).size !== mapping.length) return "A question is listed twice.";
  const single = mapping.filter((m) => SINGLE.has(m.field)).map((m) => m.field);
  const twice = single.find((f, i) => single.indexOf(f) !== i);
  if (twice) return `Two questions are both set to ${LEAD_FIELD_WORDS[twice].toLowerCase()}. Choose one and keep the other as an answer.`;
  return null;
}

/** A fingerprint of a form's questions: what they are and what they say. A change means the mapping is looked at again. */
export const questionsKey = (questions: readonly FormQuestion[]): string => JSON.stringify([...questions].map((q) => [q.key, q.type, q.label]).sort((a, b) => a[0].localeCompare(b[0])));

export type MappedLead = {
  name: string;
  email?: string;
  phone?: string;
  postalCode?: string;
  city?: string;
  company?: string;
  kind: ServiceKind;
  walkthrough: boolean;
  timing?: string;
  facts: Fact[];
  answers: { question: string; answer: string }[];
  /** Answers whose question isn't in the mapping the Owner checked: the form changed. */
  unknown: string[];
};

const clean = (value: string, max: number) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
const isYes = (value: string) => /^(y|yes|yeah|true|1|sure|please)\b/i.test(value.trim());

/** The largest plain number in an answer such as "1,500 - 2,000 sq ft". Null when there is none. */
export function numberIn(value: string): number | null {
  const found = [...value.replace(/(\d),(?=\d{3}\b)/g, "$1").matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0])).filter((n) => Number.isFinite(n));
  return found.length ? Math.max(...found) : null;
}

const COMMERCIAL = /\b(office|commercial|janitorial|retail|warehouse|medical|clinic|school|church|gym|facility|building)\b/i;
const RENTAL = /\b(airbnb|vrbo|short[\s-]?term|vacation rental|turnover)\b/i;

/** One lead's answers as Sales reads them. `at` is when the person sent the form. */
export function mapLead(lead: Pick<RawLead, "answers" | "id">, input: { mapping: readonly Mapping[]; questions: readonly FormQuestion[]; kind: ServiceKind; at: number }): MappedLead {
  const fieldOf = new Map(input.mapping.map((m) => [m.key, m.field]));
  const labelOf = new Map(input.questions.map((q) => [q.key, q.label]));
  const got = new Map<LeadField, string>();
  const answers: MappedLead["answers"] = [];
  const unknown: string[] = [];
  for (const row of lead.answers) {
    const value = clean(row.values.join(", "), 400);
    if (!value) continue;
    const field = fieldOf.get(row.name);
    if (field === undefined) unknown.push(clean(row.name.replace(/_/g, " "), 120));
    if (field === "ignore") continue;
    if (field === undefined || field === "answer") answers.push({ question: clean(labelOf.get(row.name) ?? row.name.replace(/_/g, " "), 160), answer: value });
    else if (!got.has(field)) got.set(field, value);
  }
  const email = got.get("email")?.toLowerCase();
  const phone = got.get("phone")?.replace(/^p:/i, "");
  const digits = (phone ?? "").replace(/\D/g, "");
  const service = got.get("service_type") ?? "";
  const building = got.get("building_type") ?? "";
  // The form says which kind of work it is for. The person's own answer decides only when it plainly says otherwise.
  const kind: ServiceKind = RENTAL.test(`${service} ${building}`) ? "short_term_rental" : COMMERCIAL.test(`${service} ${building}`) ? "commercial" : input.kind;
  const facts: Fact[] = [];
  const add = (key: string, value: string | number, excerpt: string) => facts.push({ key, value, source: { kind: "form", ref: `meta-lead:${lead.id}`, excerpt: excerpt.slice(0, 200) }, status: "stated", at: input.at });
  const postal = got.get("postal_code")?.toUpperCase().match(/\b(\d{5})(?:-\d{4})?\b|\b([A-Z]\d[A-Z]\s?\d[A-Z]\d)\b/);
  const postalCode = postal ? (postal[1] ?? postal[2]) : undefined;
  if (postalCode) add("postalCode", postalCode, got.get("postal_code")!);
  for (const [field, key, most] of [["property_size", "area", 2_000_000], ["bedrooms", "bedrooms", 30], ["bathrooms", "bathrooms", 30]] as const) {
    const said = got.get(field);
    const n = said ? numberIn(said) : null;
    if (n !== null && n >= 0 && n <= most) add(key, n, said!);
  }
  // Shown with the inquiry whether or not they became a fact, in the person's own words.
  for (const field of ["service_type", "building_type", "frequency", "requested_date", "property_size", "bedrooms", "bathrooms", "walkthrough", "city", "street_address"] as const) {
    const said = got.get(field);
    if (said) answers.push({ question: LEAD_FIELD_WORDS[field], answer: said });
  }
  const name = got.get("full_name") ?? [got.get("first_name"), got.get("last_name")].filter(Boolean).join(" ");
  const company = got.get("company_name");
  return {
    name: clean(name || company || "", 160),
    ...(email && isEmail(email) ? { email } : {}),
    ...(phone && digits.length >= 7 && digits.length <= 15 ? { phone } : {}),
    ...(postalCode ? { postalCode } : {}),
    ...(got.get("city") ? { city: got.get("city") } : {}),
    ...(company ? { company } : {}),
    kind,
    walkthrough: got.has("walkthrough") ? isYes(got.get("walkthrough")!) : /walk[\s-]?through/i.test(service),
    ...(got.get("requested_date") ? { timing: got.get("requested_date") } : {}),
    facts,
    answers: answers.slice(0, 20),
    unknown,
  };
}

/** Meta's testing tool fills a form with this text unless someone types their own. */
export const looksLikeTest = (lead: Pick<RawLead, "answers">): boolean => lead.answers.some((a) => a.values.some((v) => /^<test lead: dummy data for /i.test(v)));
