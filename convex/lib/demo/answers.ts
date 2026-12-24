/**
 * The answers on Selestial's own demo booking form (docs/sales/demo-follow-up.md, "Booking questions"). Pure.
 *
 * Each field is read from its own question only: first by the question's stable Cal.com identifier, then by the
 * question's known wording. An answer to one question never fills another, and free text (notes, the meeting title,
 * a company's name) is never read as a choice. Answers are what a stranger typed: they are data, cleaned here, and
 * escaped again wherever they are shown.
 *
 * The identifiers and options are the ones the public event page showed on December 21, 2026. DEMO_CAL_FIELDS (JSON,
 * server-side) replaces an identifier when a question is remade in Cal.com.
 */
import { sha256 } from "../agreements/hash";

export type DemoTopic = "commercial" | "quality";
type Focus = "hiring" | "leads" | "team" | "retention" | "platform";

export type AnswerField = "company" | "teamSize" | "tools" | "interest";
export type FieldKeys = Record<AnswerField | "smsOptIn", string[]>;

export const DEFAULT_FIELD_KEYS: FieldKeys = {
  company: ["What-s-your-cleaning-company-called"],
  teamSize: ["How-many-cleaners-currently-work-with-you"],
  tools: ["What-do-you-currently-use-to-manage-the-business"],
  interest: ["What-would-you-most-like-help-with"],
  /** No such question exists on the live event yet. Text permission is then asked for on the confirmation page only. */
  smsOptIn: [],
};

/** Wordings each question is known by, compared without case, spaces or punctuation. */
const QUESTION_WORDS: Record<AnswerField, string[]> = {
  company: ["What's your cleaning company called?", "What is your cleaning company called?", "What is your company called?", "Company name", "Cleaning company name"],
  teamSize: ["How many cleaners currently work with you?", "How many cleaners work with you?", "Team size"],
  tools: ["What do you currently use to manage the business?", "What do you use to manage the business?"],
  interest: ["What would you most like help with?", "What would you most like Selestial to help with?"],
};

/** What each choice on "What would you most like help with?" means. Only ever compared with that question's answer. */
const INTEREST_ANSWERS: { words: string[]; focus: Focus; topic?: DemoTopic }[] = [
  { focus: "hiring", words: ["Hiring cleaners", "Hiring", "Hiring reliable cleaners", "Recruiting cleaners", "Recruiting"] },
  { focus: "leads", words: ["Following up with leads", "Leads", "Lead follow-up"] },
  { focus: "team", words: ["Scheduling and cleaner confirmations", "Coordinating my team", "Team", "Scheduling"] },
  { focus: "retention", words: ["Keeping customers", "Keeping customers coming back", "Retention"] },
  { focus: "platform", words: ["Bringing our operations together", "Understanding the full platform", "Platform"] },
  { focus: "leads", topic: "commercial", words: ["Commercial outreach", "Finding commercial clients", "Winning commercial accounts"] },
  { focus: "team", topic: "quality", words: ["Quality", "Quality control", "Quality checks"] },
];

export const TEAM_BANDS = ["Just me", "2–5", "6–15", "16–30", "31+"] as const;
export const TOOL_CHOICES = ["Jobber", "HouseCall Pro", "BookingKoala", "Spreadsheets/texts", "No system yet", "Other"] as const;

const loose = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
/** One line of plain text: control, formatting and direction characters out, spaces collapsed. */
export const cleanAnswer = (text: string, max = 120) =>
  text
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();

/** Every plain value inside an answer: "x", 4, true, { value: … }, { label, value }, ["x"], and those nested a few deep. */
function values(raw: unknown, depth = 0): (string | boolean)[] {
  if (depth > 4 || raw === null || raw === undefined) return [];
  if (typeof raw === "string") return cleanAnswer(raw) ? [cleanAnswer(raw)] : [];
  if (typeof raw === "number" && Number.isFinite(raw)) return [String(raw)];
  if (typeof raw === "boolean") return [raw];
  if (Array.isArray(raw)) return raw.slice(0, 10).flatMap((item) => values(item, depth + 1));
  if (typeof raw === "object") {
    const box = raw as Record<string, unknown>;
    // `label` beside a value is the question's or option's caption, never the answer.
    for (const name of ["value", "optionValue", "answer"]) if (name in box && values(box[name], depth + 1).length) return values(box[name], depth + 1);
  }
  return [];
}

type Entry = { key: string; label: string | null; raw: unknown };

/** The form's responses as a list, whichever shape they came in: keyed (raw or wrapped), or a list of questions. */
function entries(...sources: unknown[]): Entry[] {
  const out: Entry[] = [];
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    if (Array.isArray(source)) {
      for (const item of source.slice(0, 60)) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        const text = (value: unknown) => (typeof value === "string" ? value : null);
        out.push({ key: text(row.name) ?? text(row.slug) ?? text(row.id) ?? "", label: text(row.label) ?? text(row.question), raw: row });
      }
      continue;
    }
    for (const [key, raw] of Object.entries(source as Record<string, unknown>).slice(0, 60)) {
      const label = raw && typeof raw === "object" && typeof (raw as { label?: unknown }).label === "string" ? (raw as { label: string }).label : null;
      out.push({ key, label, raw });
    }
  }
  return out;
}

export function fieldKeys(env: Record<string, string | undefined> = process.env): FieldKeys {
  const raw = env.DEMO_CAL_FIELDS?.trim();
  if (!raw) return DEFAULT_FIELD_KEYS;
  try {
    const set = JSON.parse(raw) as Record<string, unknown>;
    const list = (value: unknown) => (typeof value === "string" ? [value] : Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : null);
    return Object.fromEntries(Object.entries(DEFAULT_FIELD_KEYS).map(([name, keys]) => [name, list(set[name]) ?? keys])) as FieldKeys;
  } catch {
    return DEFAULT_FIELD_KEYS;
  }
}

/** The entries that are this question's: by its identifier when one is there, otherwise by its known wording. */
function answersTo(all: Entry[], field: AnswerField, keys: FieldKeys): Entry[] {
  const byKey = all.filter((entry) => keys[field].includes(entry.key));
  if (byKey.length) return byKey;
  const words = QUESTION_WORDS[field].map(loose);
  return all.filter((entry) => words.includes(loose(entry.key)) || (entry.label !== null && words.includes(loose(entry.label))));
}

export type Interest = { focus: Focus; topic: DemoTopic | null };

/** The choice an answer to the interest question names, or null. */
export function interestFor(answer: string): Interest | null {
  const found = INTEREST_ANSWERS.find((row) => row.words.some((word) => loose(word) === loose(answer)));
  return found ? { focus: found.focus, topic: found.topic ?? null } : null;
}

/** A team-size band. A bare number becomes the band it is in: an exact count is never kept or repeated. */
export function teamBand(answer: string): string | null {
  const text = answer.replace(/[‐-―−]/g, "–").replace(/\s*[–-]\s*/g, "–");
  const known = TEAM_BANDS.find((band) => loose(band.replace("–", "to")) === loose(text.replace("–", "to")) && band.endsWith("+") === text.trim().endsWith("+"));
  if (known) return known;
  if (!/^\d{1,4}$/.test(text.trim())) return null;
  const count = Number(text);
  return count <= 1 ? "Just me" : count <= 5 ? "2–5" : count <= 15 ? "6–15" : count <= 30 ? "16–30" : "31+";
}

export type FormAnswers = {
  company: string | null;
  teamSize: string | null;
  tools: string | null;
  /** What they chose, in the form's own words, and what it means here (null when it isn't a known choice). */
  interest: string | null;
  focus: Focus | null;
  topic: DemoTopic | null;
  /** Fields the delivery answered twice, differently. They are left empty rather than guessed. */
  conflicts: AnswerField[];
  /** The separate text-message checkbox on the form, only when one is configured and it was ticked. */
  smsOptIn: boolean;
  phone: string | null;
};

/** The questions whose words are never read as the demo interest, whatever they say. */
const NOT_INTEREST = new Set(["name", "email", "notes", "title", "guests", "location", "reschedulereason", "attendeephonenumber", "phone", "smsremindernumber"]);

export function readAnswers(input: { responses?: unknown; userFieldsResponses?: unknown; customInputs?: unknown }, legacy: (value: string) => Focus | null, keys: FieldKeys = fieldKeys()): FormAnswers {
  const all = entries(input.responses, input.userFieldsResponses, input.customInputs);
  const conflicts: AnswerField[] = [];
  const claimed = new Set<Entry>();
  const one = (field: AnswerField): string | null => {
    const mine = answersTo(all, field, keys);
    mine.forEach((entry) => claimed.add(entry));
    const given = [...new Map(mine.flatMap((entry) => values(entry.raw)).filter((v): v is string => typeof v === "string").map((v) => [loose(v), v])).values()];
    if (given.length > 1) conflicts.push(field);
    return given.length === 1 ? given[0] : null;
  };
  const company = one("company");
  const teamSize = one("teamSize");
  const tools = one("tools");
  const interest = one("interest");
  let meaning = interest ? interestFor(interest) : null;
  // Older forms had no fixed question: an answer that is exactly one of the five page options still counts, but only
  // from a question that isn't one of the other known ones.
  if (!interest && !conflicts.includes("interest")) {
    for (const entry of all) {
      if (claimed.has(entry) || NOT_INTEREST.has(loose(entry.key))) continue;
      const value = values(entry.raw).find((v): v is string => typeof v === "string");
      const focus = value ? legacy(value) : null;
      if (focus) {
        meaning = { focus, topic: null };
        break;
      }
    }
  }
  const optIn = all.filter((entry) => keys.smsOptIn.includes(entry.key)).flatMap((entry) => values(entry.raw));
  const phone = all.filter((entry) => ["attendeephonenumber", "smsremindernumber"].includes(loose(entry.key))).flatMap((entry) => values(entry.raw)).find((v): v is string => typeof v === "string") ?? null;
  return {
    company,
    teamSize: teamSize ? teamBand(teamSize) : null,
    tools: tools ? (TOOL_CHOICES.find((choice) => loose(choice) === loose(tools)) ?? tools.slice(0, 60)) : null,
    interest,
    focus: meaning?.focus ?? null,
    topic: meaning?.topic ?? null,
    conflicts,
    smsOptIn: optIn.length > 0 && optIn.every((v) => v === true),
    phone,
  };
}

/** A phone number the booking gave, kept only as a one-way reference to compare with one typed later. */
export const phoneRef = (e164: string) => sha256(`selestial.demo-phone.v1:${e164}`);

// ── Whose word counts ────────────────────────────────────────────────────────────────────────────

export type AnswerSource = "booking" | "page" | "staff";
export type Answer = { value: string; source: AnswerSource; at: number };
const RANK: Record<AnswerSource, number> = { booking: 1, page: 2, staff: 3 };

/** A staff correction beats the person's latest choice on the prep page, which beats the booking form. Ties: the newer. */
export function strongest<T extends { source: AnswerSource; at: number }>(a: T | undefined, b: T | undefined): T | undefined {
  if (!a || !b) return a ?? b;
  if (RANK[a.source] !== RANK[b.source]) return RANK[a.source] > RANK[b.source] ? a : b;
  return b.at >= a.at ? b : a;
}

// ── Answers in a sentence ────────────────────────────────────────────────────────────────────────

/**
 * The company's name as it may appear in an email: exactly as they wrote it, or null when what they typed doesn't
 * read as a name (an address, a link, markup, a sentence). The email then says "your company".
 */
export function displayCompany(answer: string | null | undefined): string | null {
  const text = cleanAnswer(answer ?? "", 200);
  if (text.length < 2 || text.length > 60 || text.split(" ").length > 8) return null;
  if (/[<>{}[\]|\\^`"=;@]|https?:|www\.|:\/\//i.test(text) || !/\p{L}/u.test(text)) return null;
  if (/^(n\/?a|none|test|tbd|idk|no name|not sure|my company)$/i.test(text)) return null;
  return text;
}

/** The first name they gave, or null. Never worked out from an email address or a company's name. */
export function firstName(name: string | null | undefined, company?: string | null): string | null {
  const text = cleanAnswer(name ?? "", 120);
  if (!text || text.includes("@") || (company && loose(company) === loose(text))) return null;
  const first = text.split(" ")[0].replace(/[.,]+$/, "");
  return /^\p{L}[\p{L}'’-]{0,29}$/u.test(first) && !/^(mr|mrs|ms|dr|the|test)$/i.test(first) ? first : null;
}
