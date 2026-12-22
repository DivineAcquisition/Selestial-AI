/**
 * "Tell us what you need" in the Owner's own words, read by rules only (no model, no paid call, nothing sent), into
 * suggestions the Owner confirms one by one. Pure, so the screen shows exactly what the server would accept.
 *
 * Only plain, unambiguous details are suggested: a count next to "cleaners", day words, an outcome named in so many
 * words, a place after "in". Anything else stays open for the form. A suggestion never spends, sends or decides how a
 * worker is engaged: "contractor" in the text is never read as the role's engagement, because that is a decision the
 * Owner makes on the hiring question itself. The original text is kept as typed (setup.firstRequest).
 */
import type { Priority } from "./schema";

export type Suggestion = {
  key: string;
  /** What the chip says, e.g. "3 openings". */
  label: string;
  /** What confirming it writes into the same structured form the worker reads. */
  apply: { outcome?: Priority; answers?: Record<string, string | string[]>; facts?: Record<string, string | string[]> };
};

const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1, an: 1 };

const OUTCOME_WORDS: [Priority, RegExp, string][] = [
  ["recruiter", /\b(hire|hiring|recruit|recruiting|applicants?)\b/i, "Hire cleaners"],
  ["sales", /\b(quotes?|quoting|leads?|inquir(y|ies)|bookings?)\b/i, "Answer leads and prepare quotes"],
  ["dispatch", /\b(call[- ]?outs?|coverage|cover (my |the )?jobs|no[- ]shows?|dispatch)\b/i, "Keep jobs covered"],
  ["retention", /\b(bring (customers |clients )?back|win[- ]back|repeat (customers|clients)|retention)\b/i, "Bring customers back"],
  ["marketing", /\b(campaign|marketing|promot(e|ion))\b/i, "Plan a campaign"],
  ["prospector", /\b(commercial clients|commercial accounts|prospect(ing|s)?|find (new )?(office|commercial) (clients|accounts|jobs))\b/i, "Find commercial clients"],
  ["care", /\b(customer requests|complaints?|customer service)\b/i, "Handle customer requests"],
  ["quality", /\b(inspect(ion|ions)?|quality checks?|check (completed |finished )?cleans)\b/i, "Check completed cleans"],
];

const DAYS: [string, RegExp, string][] = [
  ["weekdays", /\bweek ?days?\b|\bmonday (to|through|-) friday\b/i, "Weekdays"],
  ["weekends", /\bweekends?\b/i, "Weekends"],
  ["evenings", /\bevenings?\b|\bnights?\b/i, "Evenings"],
  ["overnight", /\bovernight\b/i, "Overnight"],
];

/** Suggestions from the Owner's words, each one confirmed or dismissed on its own. Empty when nothing is plain enough. */
export function suggestionsFrom(text: string): Suggestion[] {
  const words = text.trim();
  if (!words) return [];
  const out: Suggestion[] = [];
  for (const [outcome, pattern, label] of OUTCOME_WORDS) if (pattern.test(words)) out.push({ key: `outcome:${outcome}`, label, apply: { outcome } });

  const hiring = OUTCOME_WORDS[0][1].test(words);
  const count = words.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|an?)\s+(?:(?:new|more|part[- ]time|full[- ]time|weekday|weekend|evening|residential|commercial|office)\s+){0,3}(cleaners?|people|openings?|hires?|team members?)\b/i);
  if (hiring && count) {
    const n = /^\d+$/.test(count[1]) ? Number(count[1]) : NUMBERS[count[1].toLowerCase()];
    if (n !== undefined && n >= 1 && n <= 50) out.push({ key: "hiring.openings", label: `${n} ${n === 1 ? "opening" : "openings"}`, apply: { answers: { "hiring.openings": String(n) } } });
  }
  const days = DAYS.filter(([, pattern]) => pattern.test(words));
  if (hiring && days.length) out.push({ key: "hiring.days", label: days.map(([, , label]) => label).join(" and "), apply: { answers: { "hiring.days": days.map(([value]) => value) } } });

  if (/\b(office|offices|commercial)\b/i.test(words)) out.push({ key: "category:commercial", label: "Commercial cleaning", apply: { facts: { "services.categories": ["commercial"] } } });

  // A place after "in": a capitalized name of one to three words, e.g. "in Baltimore" or "in Ellicott City". A place is
  // shown for confirmation only as an area served; it never becomes the business address or the governing state.
  const place = words.match(/\bin ((?:[A-Z][a-z]+)(?: [A-Z][a-z]+){0,2})\b/);
  if (place) out.push({ key: "company.areas", label: place[1], apply: { facts: { "company.areas": place[1] } } });
  return out;
}

/** The chips as one line: "3 openings · Weekdays · Baltimore". */
export function suggestionLine(suggestions: readonly Suggestion[]): string {
  return suggestions.filter((row) => !row.key.startsWith("outcome:")).map((row) => row.label).join(" · ");
}
