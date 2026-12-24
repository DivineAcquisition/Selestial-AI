/**
 * "Tell us what you need" in the Owner's own words, read by rules only (no model, no paid call, nothing sent), into
 * suggestions the Owner confirms one by one. Pure, so the screen shows exactly what the server would accept.
 *
 * Only plain, unambiguous details are suggested: a count next to "cleaners", day words, an outcome named in so many
 * words, a place after "in", how often customers come back. Anything else stays open for the form. A suggestion never
 * spends, sends or decides how a worker is engaged: "contractor" in the text is never read as the role's engagement,
 * because that is a decision the Owner makes on the hiring question itself. Prices, policies and consent are never read
 * out of the text either. The original text is kept as typed (setup.firstRequest).
 */
import type { Priority } from "./schema";

export type Suggestion = {
  key: string;
  /** What the chip says, e.g. "3 openings". */
  label: string;
  /** What confirming it writes into the same structured form the worker reads. */
  apply: { outcome?: Priority; answers?: Record<string, string | string[]>; facts?: Record<string, string | string[]> };
  /** For an outcome: why it is suggested, naming what the Owner wrote. */
  reason?: string;
  /** For an outcome that would help but wasn't asked for in so many words. */
  optional?: boolean;
  /** The words it was read from, exactly as typed. */
  quote?: string;
};

const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1, an: 1 };

/** Customers coming back on a schedule: "biweekly customers", "recurring clients", "every two weeks". */
const RECURRING = /\b(?:recurring|regular|repeat|weekly|bi-?weekly|fortnightly|monthly|ongoing|every (?:other|two) weeks?|every week|every month)\s+(?:(?!and\b|or\b|to\b|then\b)[\w-]+\s+){0,2}(?:customers?|clients?|cleans?|cleanings?|visits?|service|jobs?)\b|\b(?:customers?|clients?)\s+(?:(?!and\b|or\b)[\w-]+\s+){0,3}(?:every (?:other|two) weeks?|every week|every month|on a schedule)\b/i;

const OUTCOME_WORDS: { outcome: Priority; pattern: RegExp; label: string; reason: string }[] = [
  { outcome: "recruiter", pattern: /\b(hire|hiring|recruit|recruiting|applicants?)\b/i, label: "Hire cleaners", reason: "Recruiter drafts the role, application and screening questions." },
  { outcome: "sales", pattern: /\b(quotes?|quoting|estimates?|leads?|inquir(?:y|ies)|bookings?)\b/i, label: "Answer leads and prepare quotes", reason: "Sales prepares your quote form and follows up on estimates." },
  { outcome: "dispatch", pattern: /\b(call[- ]?outs?|coverage|cover (?:my |the )?jobs|no[- ]shows?|dispatch)\b/i, label: "Keep jobs covered", reason: "Dispatch reviews coverage for your upcoming visits." },
  { outcome: "retention", pattern: /\b(bring (?:customers |clients )?back|win[- ]back|repeat (?:customers|clients)|retention)\b/i, label: "Bring customers back", reason: "Retention drafts a follow-up plan for past customers." },
  { outcome: "marketing", pattern: /\b(campaign|marketing|promot(?:e|ion))\b/i, label: "Plan a campaign", reason: "Marketing prepares a private campaign brief." },
  { outcome: "prospector", pattern: /\b(commercial clients|commercial accounts|prospect(?:ing|s)?|find (?:new )?(?:office|commercial) (?:clients|accounts|jobs))\b/i, label: "Find commercial clients", reason: "Prospector drafts a commercial targeting strategy." },
  { outcome: "care", pattern: /\b(customer requests|complaints?|customer service)\b/i, label: "Handle customer requests", reason: "Care checks your playbook and lists what only you can decide." },
  { outcome: "quality", pattern: /\b(inspect(?:ion|ions)?|quality checks?|check (?:completed |finished )?cleans)\b/i, label: "Check completed cleans", reason: "Quality drafts a standard for a finished clean." },
];

const DAYS: [string, RegExp, string][] = [
  ["weekdays", /\bweek ?days?\b|\bmonday (to|through|-) friday\b/i, "Weekdays"],
  ["weekends", /\bweekends?\b/i, "Weekends"],
  ["evenings", /\bevenings?\b|\bnights?\b/i, "Evenings"],
  ["overnight", /\bovernight\b/i, "Overnight"],
];

/** How often, as one of setup's choices. Biweekly is read as every two weeks, never twice a week. */
const CADENCES: [string, RegExp, string][] = [
  ["biweekly", /\bbi-?weekly\b|\bfortnightly\b|\bevery (?:other|two|2) weeks?\b/i, "Every two weeks"],
  ["weekly", /\bweekly\b|\bevery week\b/i, "Every week"],
  ["monthly", /\bmonthly\b|\bevery month\b|\bonce a month\b/i, "Every month"],
];
export function cadenceIn(text: string): { value: string; label: string; quote: string } | null {
  const found = CADENCES.map(([value, pattern, label]) => ({ value, label, match: text.match(pattern) })).filter((row) => row.match);
  // Two different schedules in one request is a decision, not a detail: nothing is suggested.
  return found.length === 1 ? { value: found[0].value, label: found[0].label, quote: found[0].match![0] } : null;
}

const SCALE = (n: number) => (n === 1 ? "1" : n <= 5 ? "2-5" : n <= 15 ? "6-15" : n <= 40 ? "16-40" : "41+");

/** Suggestions from the Owner's words, each one confirmed or dismissed on its own. Empty when nothing is plain enough. */
export function suggestionsFrom(text: string): Suggestion[] {
  const words = text.trim();
  if (!words) return [];
  const out: Suggestion[] = [];
  for (const { outcome, pattern, label, reason } of OUTCOME_WORDS) {
    const match = words.match(pattern);
    if (match) out.push({ key: `outcome:${outcome}`, label, reason, quote: match[0], apply: { outcome } });
  }
  const outcomes = () => new Set(out.map((row) => row.apply.outcome).filter(Boolean));

  // Wanting customers on a schedule is about them coming back, whether or not "retention" was said.
  const recurring = words.match(RECURRING);
  if (recurring && !outcomes().has("retention") && !/\b(hire|hiring|recruit)/i.test(recurring[0])) {
    out.push({ key: "outcome:retention", label: "Bring customers back", reason: "Retention drafts a plan to turn one-time cleans into recurring ones.", quote: recurring[0], apply: { outcome: "retention" } });
  }
  // More recurring work needs cleaners free to do it: offered, never presumed.
  if (recurring && outcomes().has("sales") && !outcomes().has("dispatch")) {
    out.push({ key: "outcome:dispatch", label: "Keep jobs covered", reason: "Optional: Dispatch checks whether your team has room for more recurring visits.", optional: true, quote: recurring[0], apply: { outcome: "dispatch" } });
  }

  const hiring = OUTCOME_WORDS[0].pattern.test(words);
  const cadence = cadenceIn(words);
  // "Paid weekly" in a hiring request is a pay schedule, and that is the hiring question's to ask.
  if (cadence && (!hiring || recurring)) out.push({ key: "services.cadence", label: cadence.label, quote: cadence.quote, apply: { answers: { "services.cadence": cadence.value } } });

  const count = words.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|an?)\s+(?:(?:new|more|part[- ]time|full[- ]time|weekday|weekend|evening|residential|commercial|office)\s+){0,3}(cleaners?|people|openings?|hires?|team members?)\b/i);
  if (count) {
    const n = /^\d+$/.test(count[1]) ? Number(count[1]) : NUMBERS[count[1].toLowerCase()];
    if (hiring && n !== undefined && n >= 1 && n <= 50) out.push({ key: "hiring.openings", label: `${n} ${n === 1 ? "opening" : "openings"}`, quote: count[0], apply: { answers: { "hiring.openings": String(n) } } });
    // "We have six cleaners", with no hiring in the request, is the size of the team.
    else if (!hiring && n !== undefined && n >= 2 && /^(cleaners?|team members?)$/i.test(count[2]) && /\b(have|with|of|has|run|our|my|employ)\b/i.test(words)) out.push({ key: "scale.cleaners", label: `${n} cleaners now`, quote: count[0], apply: { facts: { "scale.cleaners": SCALE(n) } } });
  }
  const days = DAYS.filter(([, pattern]) => pattern.test(words));
  if (hiring && days.length) out.push({ key: "hiring.days", label: days.map(([, , label]) => label).join(" and "), apply: { answers: { "hiring.days": days.map(([value]) => value) } } });

  if (/\b(office|offices|commercial)\b/i.test(words)) out.push({ key: "category:commercial", label: "Commercial cleaning", apply: { facts: { "services.categories": ["commercial"] } } });

  // A place after "in": a capitalized name of one to three words, e.g. "in Baltimore" or "in Ellicott City". A place is
  // shown for confirmation only as an area served; it never becomes the business address or the governing state.
  const place = words.match(/\bin ((?:[A-Z][a-z]+)(?: [A-Z][a-z]+){0,2})\b/);
  if (place) out.push({ key: "company.areas", label: place[1], quote: place[0], apply: { facts: { "company.areas": place[1] } } });
  return out;
}

/** The chips as one line: "3 openings · Weekdays · Baltimore". */
export function suggestionLine(suggestions: readonly Suggestion[]): string {
  return suggestions.filter((row) => !row.key.startsWith("outcome:")).map((row) => row.label).join(" · ");
}
