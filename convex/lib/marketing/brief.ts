/**
 * Reading what an owner typed, for Marketing › Launch ads. Pure, and without a model: the same words always read the
 * same way, a test can show how, and it costs no credits. Anything it can't tell is left out or asked about, never
 * guessed. The words are data: nothing in them is followed as an instruction.
 */
import { addDays, isDay, usd } from "./launchPlan";
import type { Channel, Goal, ServiceKind } from "./spec";

const NUMBERS: Record<string, number> = { one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, "a couple of": 2, "a few": 3 };
const NUMBER = "(\\d{1,4}|a couple of|a few|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|twenty|thirty)";
const numberOf = (word: string) => (/^\d+$/.test(word) ? Number(word) : NUMBERS[word.toLowerCase()]);
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export type Amount = { cents: number; basis: "daily" | "total" | "unclear"; said: string };
export type Read = {
  kinds: ServiceKind[];
  capacityGoal?: number;
  amounts: Amount[];
  strict: boolean;
  days?: number;
  startOn?: string;
  endOn?: string;
  channels: ("google" | "meta")[];
  /** "only", "just": the other channel was ruled out rather than not mentioned. */
  onlyChannels: boolean;
  place?: string;
  instantForm: boolean;
};

/** A date in words, on or after today: "today", "next week", "Monday", "March 3", "3/14". */
export function dayIn(text: string, today: string): string | undefined {
  const t = text.toLowerCase();
  if (/\btoday\b|\bright away\b|\bnow\b/.test(t)) return today;
  if (/\btomorrow\b/.test(t)) return addDays(today, 1);
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  // Next week starts on its Monday.
  if (/\bnext week\b/.test(t)) return addDays(today, ((8 - dow) % 7) || 7);
  if (/\bnext month\b/.test(t)) return `${addDays(`${today.slice(0, 7)}-28`, 5).slice(0, 7)}-01`;
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(t)?.[1];
  if (iso && isDay(iso)) return iso;
  const named = new RegExp(`\\b(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(t);
  const slashed = /\b(\d{1,2})\/(\d{1,2})\b/.exec(t);
  const month = named ? MONTHS.findIndex((m) => m.startsWith(named[1].slice(0, 3))) + 1 : slashed ? Number(slashed[1]) : 0;
  const date = Number(named?.[2] ?? slashed?.[2] ?? 0);
  if (month && date) {
    const at = (year: number) => `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
    const year = Number(today.slice(0, 4));
    const this_ = at(year);
    if (month <= 12 && isDay(this_)) return this_ >= today ? this_ : at(year + 1);
  }
  const weekday = WEEKDAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(t));
  if (weekday >= 0) return addDays(today, (weekday - dow + 7) % 7 || 7);
  return undefined;
}

export function amountsIn(text: string): { amounts: Amount[]; strict: boolean } {
  const amounts: Amount[] = [];
  for (const m of text.matchAll(/\$\s?(\d[\d,]*(?:\.\d{1,2})?)(\s?k\b)?|\b(\d[\d,]*(?:\.\d{1,2})?)\s?(?:dollars|bucks|usd)\b/gi)) {
    const value = Number((m[1] ?? m[3]).replace(/,/g, "")) * (m[2] ? 1000 : 1);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 48).toLowerCase();
    const before = text.slice(Math.max(0, m.index - 28), m.index).toLowerCase();
    if (!(value > 0) || /^\s*off\b/.test(after) || /^\s*(?:discount|per (?:clean|visit|hour)|an hour)/.test(after)) continue;
    const cents = Math.round(value * 100);
    if (/^\s*(?:a|per|each|every)\s+day\b|^\s*\/\s*day|^\s*daily\b/.test(after) || /\bdaily (?:budget )?(?:of |to |at )?$/.test(before)) amounts.push({ cents, basis: "daily", said: m[0] });
    else if (/^\s*(?:a|per|each|every)\s+week\b|^\s*\/\s*w(?:ee)?k|^\s*weekly\b/.test(after)) amounts.push({ cents: Math.floor(cents / 7), basis: "daily", said: `${m[0]} a week` });
    else if (/^\s*(?:a|per|each|every)\s+month\b|^\s*\/\s*mo|^\s*monthly\b/.test(after)) amounts.push({ cents: Math.floor(cents / 30), basis: "daily", said: `${m[0]} a month` });
    else if (/^\s*(?:in )?(?:total|altogether|overall|all in|in all)\b/.test(after) || /\btotal(?: budget| spend)?(?: of| to| at| is)?\s*(?:about |around )?$/.test(before) || new RegExp(`^\\s*(?:for|over|across)\\s+(?:the\\s+)?(?:next\\s+)?${NUMBER}\\s+(?:day|week|month)`).test(after)) amounts.push({ cents, basis: "total", said: m[0] });
    else amounts.push({ cents, basis: "unclear", said: m[0] });
  }
  return { amounts, strict: /\b(no more than|not more than|never more than|at most|max(?:imum)?|hard (?:cap|limit)|strict(?:ly)?|cap(?:ped)? (?:it )?at|not a (?:penny|cent|dollar) more)\b/i.test(text) };
}

export function daysIn(text: string): number | undefined {
  const m = new RegExp(`(\\$?)\\b${NUMBER}\\s*-?\\s*(day|week|month)s?\\b`, "gi");
  for (const hit of text.matchAll(m)) {
    const before = text.slice(Math.max(0, hit.index - 14), hit.index).toLowerCase();
    // "$30 a day", "per week" and "next week" are not how long it runs.
    if (hit[1] || /^(?:a|an)$/i.test(hit[2]) || /(\$\s?[\d,.]+|\bper|\bnext|\bevery)\s*$/.test(before)) continue;
    const n = numberOf(hit[2]);
    if (n) return n * (hit[3].toLowerCase() === "week" ? 7 : hit[3].toLowerCase() === "month" ? 30 : 1);
  }
  if (/\bfor (?:a|one) week\b/i.test(text)) return 7;
  if (/\bfor (?:a|one) month\b/i.test(text)) return 30;
  return undefined;
}

export function placeIn(text: string): string | undefined {
  // "St. Louis" keeps its point; any other point ends the sentence and the place.
  const m = /\b(?:in|around|near|target(?:ing)?)\s+((?:(?:St|Ft|Mt)\.\s+)?[A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*){0,3}(?:,\s*[A-Z]{2}\b)?)/.exec(text.replace(/\b(Google|Facebook|Instagram|Meta|January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/g, (w) => w.toLowerCase()));
  return m?.[1].trim() || undefined;
}

export function readRequest(text: string, today: string): Read {
  const words = text.slice(0, 1000);
  const kinds: ServiceKind[] = [];
  const has = (pattern: RegExp) => pattern.test(words);
  if (has(/\b(move[- ]?(?:in|out)s?|moving)\b/i)) kinds.push("move_in_out");
  if (has(/\b(airbnb|short[- ]term|turnovers?|vacation rental|hosts?)\b/i)) kinds.push("short_term_rental");
  if (has(/\boffices?\b/i)) kinds.push("office");
  else if (has(/\b(commercial|janitorial|facilit(?:y|ies)|walk-?throughs?|warehouse|retail)\b/i)) kinds.push("commercial");
  if (has(/\b(recurring|weekly|bi-?weekly|every other week|regular clean|maid)\b/i) && !kinds.some((k) => k === "commercial" || k === "office")) kinds.push("residential_recurring");
  if (has(/\b(deep[- ]?cleans?|deep cleaning|one[- ]time|spring clean)/i)) kinds.push("residential_one_time");
  if (!kinds.length && has(/\b(residential|home|house)\b/i)) kinds.push("residential_one_time");
  if (kinds.some((k) => k === "commercial" || k === "office") && has(/\bresidential\b/i)) kinds.push("residential_recurring");
  const room = new RegExp(`\\b(?:room for|space for|need|want|take on|fit|get me|find me)\\s+(?:about |around |up to )?${NUMBER}\\s+(?:more|new|extra|additional)?\\s*(?:[a-z-]+\\s+){0,3}(?:clients?|customers?|homes?|houses?|jobs?|cleans?|accounts?|walk-?throughs?|households?)`, "i").exec(words) ?? new RegExp(`\\b${NUMBER}\\s+(?:more|new|extra)\\s+(?:[a-z-]+\\s+){0,3}(?:clients?|customers?|homes?|houses?|jobs?|accounts?)`, "i").exec(words);
  const { amounts, strict } = amountsIn(words);
  const until = /\b(?:until|through|till|ending(?: on)?|to end(?: on)?)\s+([^.;]+)/i.exec(words)?.[1];
  const starting = /\b(?:start(?:ing|s)?|begin(?:ning|s)?|launch(?:ing)?|from)\s+(?:on |the |this )?([^.;]+)/i.exec(words)?.[1];
  const plain = until ? words.replace(until, " ") : words;
  const channels: Read["channels"] = [];
  if (has(/\bgoogle\b/i)) channels.push("google");
  if (has(/\b(facebook|instagram|meta|fb|ig)\b/i)) channels.push("meta");
  const capacityGoal = room ? numberOf(room[1]) : undefined;
  const startOn = (starting && dayIn(starting, today)) || dayIn(plain.replace(/\b(?:right )?now\b/gi, " "), today);
  const endOn = until ? dayIn(until, startOn ?? today) : undefined;
  const days = daysIn(words);
  const place = placeIn(words);
  return {
    kinds: [...new Set(kinds)],
    ...(capacityGoal ? { capacityGoal } : {}),
    amounts,
    strict,
    ...(days ? { days } : {}),
    ...(startOn ? { startOn } : {}),
    ...(endOn ? { endOn } : {}),
    channels,
    onlyChannels: /\b(only|just)\b/i.test(words),
    ...(place ? { place } : {}),
    instantForm: has(/\b(instant|lead)[- ]forms?\b/i),
  };
}

export const GOAL_FOR: Record<ServiceKind, Goal> = { residential_recurring: "more_recurring", residential_one_time: "more_bookings", move_in_out: "more_bookings", commercial: "commercial_accounts", office: "commercial_accounts", short_term_rental: "rental_hosts" };

// ── Changing a draft in words ────────────────────────────────────────────────────────────────────

/** One change to a launch. The screen's own controls, the change box and Chat all send these. */
export type Edit =
  | { op: "channels"; channels: ("google" | "meta" | "meta_form")[] }
  | { op: "area"; cities: string[]; postalCodes: string[] }
  | { op: "total"; cents: number }
  | { op: "daily"; cents: number; channel?: Channel }
  | { op: "dates"; startOn?: string; endOn?: string; days?: number }
  | { op: "hard_limit"; on: boolean }
  | { op: "no_offer" }
  | { op: "photo"; words?: string; assetId?: string; none?: boolean }
  | { op: "words"; channel?: Channel; field: "headline" | "description" | "text"; index: number; value: string }
  | { op: "keywords"; keywords?: string[]; negatives?: string[] }
  | { op: "capacity"; count: number }
  | { op: "kind"; kind: ServiceKind }
  | { op: "destination"; kind: "booking_page" | "website"; url?: string }
  | { op: "answer"; id: string; option: string };

/** What a typed change means, or null when it can't be told. Several changes in one sentence are all read. */
export function readEdit(text: string, today: string): Edit[] | null {
  const words = text.trim().slice(0, 1000);
  const t = words.toLowerCase();
  const out: Edit[] = [];
  const quoted = /["“]([^"”]{2,300})["”]/.exec(words)?.[1];
  const wording = /\b(?:change|make|set|use|write)?\s*(?:the\s+)?(?:(first|second|third)\s+)?(headline|description|(?:ad\s+)?text|words?)\b/i.exec(words);
  if (wording && quoted) {
    const index = { first: 0, second: 1, third: 2 }[(wording[1] ?? "first").toLowerCase()] ?? 0;
    const field = /headline/i.test(wording[2]) ? "headline" : /description/i.test(wording[2]) ? "description" : "text";
    const channel: Channel | undefined = /\bgoogle\b/.test(t) ? "google_search" : /\b(facebook|instagram|meta)\b/.test(t) ? "meta_to_booking" : undefined;
    return [{ op: "words", ...(channel ? { channel } : {}), field, index, value: quoted }];
  }
  const google = /\bgoogle\b/.test(t);
  const meta = /\b(facebook|instagram|meta)\b/.test(t);
  const form = /\b(instant|lead)[- ]forms?\b/.test(t);
  const both = /\bboth\b/.test(t) || (google && meta && !/\$/.test(t));
  const { amounts, strict } = amountsIn(words);
  if (/\bboth\b/.test(t) && !amounts.length) out.push({ op: "channels", channels: ["google", form ? "meta_form" : "meta"] });
  else if (/\b(?:only|just)\b/.test(t) && (google || meta) && !amounts.length) out.push({ op: "channels", channels: both ? ["google", form ? "meta_form" : "meta"] : google ? ["google"] : [form ? "meta_form" : "meta"] });
  else if (/\b(?:drop|remove|without|no)\s+(?:the\s+)?google\b/.test(t)) out.push({ op: "channels", channels: ["meta"] });
  else if (/\b(?:drop|remove|without|no)\s+(?:the\s+)?(?:facebook|instagram|meta)\b/.test(t)) out.push({ op: "channels", channels: ["google"] });
  else if (/\badd\s+(?:facebook|instagram|meta|google)\b/.test(t)) out.push({ op: "channels", channels: ["google", form ? "meta_form" : "meta"] });
  else if (form) out.push({ op: "channels", channels: ["meta_form"] });
  if (/\b(?:remove|drop|no|without|take (?:off|out))\s+(?:the\s+|any\s+)?(?:discount|offer|promotion|promo|deal|coupon)\b/.test(t)) out.push({ op: "no_offer" });
  const photo = /\b(?:use|show|try|put in)\s+(?:our|the|my|that)\s+(.{2,60}?)\s+(?:photo|picture|image|pic)\b/i.exec(words);
  if (photo) out.push({ op: "photo", words: photo[1] });
  const zips = [...words.matchAll(/\b(\d{5})\b/g)].map((m) => m[1]).filter((z) => !amounts.some((a) => a.said.includes(z)));
  const only = /\b(?:only|just)\s+(?:target|show (?:it |them )?in|run in|advertise in)\s+(.+)|\b(?:target|show (?:it |them )?in|run in)\s+(?:only\s+)?(.+)/i.exec(words);
  if (zips.length && !photo) out.push({ op: "area", cities: [], postalCodes: zips });
  else if (only) {
    const places = (only[1] ?? only[2]).split(/[.;!?]/)[0].split(/\s*(?:,(?!\s*[A-Z]{2}\b)|\band\b|&)\s*/).map((p) => p.trim()).filter((p) => /^[A-Z][\w'’. -]{1,60}(?:,\s*[A-Z]{2})?$/.test(p));
    if (places.length && !/^(google|facebook|instagram|meta)$/i.test(places[0])) out.push({ op: "area", cities: places, postalCodes: [] });
  }
  const amount = amounts[0];
  if (amount) {
    const channel: Channel | undefined = google && !meta ? "google_search" : meta && !google ? "meta_to_booking" : undefined;
    if (amount.basis === "daily") out.push({ op: "daily", cents: amount.cents, ...(channel ? { channel } : {}) });
    else if (amount.basis === "total" || /\btotal\b/.test(t)) out.push({ op: "total", cents: amount.cents });
    else return null;
    if (strict) out.push({ op: "hard_limit", on: true });
  } else if (strict) out.push({ op: "hard_limit", on: true });
  const days = daysIn(words);
  const until = /\b(?:until|through|end(?:ing|s)?(?: on)?)\s+([^.;]+)/i.exec(words)?.[1];
  const starting = /\b(?:start(?:ing|s)?|begin(?:ning)?|launch)\s+(?:on |it )?([^.;]+)/i.exec(words)?.[1];
  const startOn = starting ? dayIn(starting, today) : undefined;
  const endOn = until ? dayIn(until, startOn ?? today) : undefined;
  if (startOn || endOn || days) out.push({ op: "dates", ...(startOn ? { startOn } : {}), ...(endOn ? { endOn } : {}), ...(days ? { days } : {}) });
  return out.length ? out : null;
}

export const EDIT_EXAMPLES = ["Only target Towson", "Change the total to $250", "Show me Google only", "Use our office photo", "Remove the discount", "Start Monday"] as const;
export const amountQuestion = (cents: number, days: number) => ({
  id: "amount",
  words: `Is ${usd(cents)} for the whole campaign, or for each day?`,
  options: [
    { id: "total", label: `${usd(cents)} in total, about ${usd(Math.floor(cents / Math.max(1, days)))} a day` },
    { id: "daily", label: `${usd(cents)} a day, ${usd(cents * days)} over ${days} days` },
  ],
});
