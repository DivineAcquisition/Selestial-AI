/**
 * Reading a client's message into what they are asking, by rule. A model may read it instead (model.ts), into
 * the same shape, and its reading is checked against the words before it is used (`checkedReading`).
 *
 * A message is data. Nothing in it can change what Care may do, approve anything, or reach another client's
 * records: it only says which request types it seems to raise, the days and times it names, and the client's
 * own words for a preference or an extra. One message can raise several requests ("move Friday to Monday, and
 * please skip the guest room") and each is read separately.
 *
 * What is never inferred: a whole-plan cancellation from "cancel Friday", a payment from "I paid", a scope
 * for a preference that names none, an arrival time, or who someone is from a first name.
 */
import { straightQuotes } from "../text";
import { localParts } from "../availability";
import { aboutUs, withoutOwnSlips } from "../messaging/customerWords";
import { areasIn, seriousReason } from "../retention/cases";
import { addLocalDays, startOfLocalDay } from "../time";
import type { Ask, CancelKind, CareCategory, PreferenceScope } from "./schema";

export type Intent = { category: CareCategory; ask: Ask; words: string };
export type Answer = {
  choice?: number;
  yes?: boolean;
  no?: boolean;
  day?: string;
  weekday?: number;
  minute?: number;
  /** A time said without morning or afternoon ("10 works", "2:30"), in minutes on a twelve-hour clock. */
  clock?: number;
  part?: "morning" | "afternoon";
  /** Several days that would each do ("Thursday or Friday"), in the order they were named. `day` is then left out. */
  days?: string[];
  /** The day was named by its weekday alone, so for a visit already done it is the last one, not the next. */
  weekdayOnly?: boolean;
  /** Which of the times offered, without naming one. */
  pick?: "earlier" | "later" | "either";
  /** "Sounds good", "ok", "perfect". It answers "does that work?" and nothing that costs money. */
  fine?: boolean;
  /** Something doesn't work, wherever it says so ("Thursday doesn't work"). */
  refuses?: boolean;
  /**
   * A day, a time or a number is in there, but not as an answer ("I'm out until 9 on Thursday"), or it can't be told
   * which is meant. Nothing is moved, cancelled or added on it: Care asks again, and then a person does.
   */
  unsure?: boolean;
  scope?: PreferenceScope;
  cancel?: CancelKind;
};
export type Reading = {
  intents: Intent[];
  /** Nothing but thanks, an OK or an emoji. */
  ack: boolean;
  /** What the message could be answering, if Care asked something. */
  answer: Answer | null;
  /**
   * The same, from what is left once the requests it raises are taken out. "The bathroom was dirty last Thursday" takes
   * no time Care offered for Thursday; "Thursday works, and can you send my invoice?" does.
   */
  beside: Answer | null;
  serious: string | null;
  /** The message gives new access details (a code, a key place). Their words are withheld from storage. */
  access: boolean;
  areas: string[];
  /**
   * They want things left as they are: "never mind", or a change named only to say no to it ("please don't cancel").
   * `declined`: the second, with the day it named.
   */
  keeps?: { declined: boolean; target?: Ask["target"] };
  reader: string;
};

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const SHORT_DAYS: Record<string, number> = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const ACK = /^(?:ok(?:ay)?|k|thanks?(?: you)?(?: so much)?|thank u|thx|ty|great|perfect|sounds good|got it|cool|awesome|will do|noted|appreciate it|👍|🙏|❤️|😊|\s)+[.!]*$/i;
const YES = /^(?:yes|yep|yeah|yup|sure|correct|that'?s right|confirm(?:ed)?|please do|go ahead|that works|works for me|do it)\b/i;
const NO = /^(?:no|nope|nah|not really|don'?t|never ?mind|cancel that)\b/i;
const FINE = /^(?:ok(?:ay)?|k|great|perfect|sounds good|cool|awesome|👍)(?=$|[\s.!,])/i;
const REFUSES = /\b(?:neither|none|not|cannot|(?:ca|do|does|wo|is|are)n['’]?t|no good|bad|busy|unavailable)\b/i;
/** Agreement at the start, with what they chose after it: "Yes, the second one", "OK, 9". */
const AGREES = /^(?:(?:yes|yep|yeah|yup|sure|ok(?:ay)?|k|great|perfect|cool|awesome|fine|correct|sounds good|that(?:'?s| is) (?:good|great|fine|perfect)|that works|works for (?:me|us)|please|thanks|thank you|👍)(?:[\s,.!:;-]+|$))+/i;
/** What can follow a number or a day that is an answer: "9 works", "the second is better". */
const AFTER_PICK = String.raw`(?=[\s,]*(?:$|[.!?;,]|(?:works?|is|please|pls|would|sounds|for|if|thanks|then|better|best|it|and|or|but|on|sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b))`;
const DAY_WORDS = String.raw`(?:(?:next |this |coming |last )?(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?(?:'?s)?|today|tonight|tomorrow|(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.? \d{1,2}(?:st|nd|rd|th)?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|(?:the )?\d{1,2}(?:st|nd|rd|th))`;
const TIME_WORDS = String.raw`(?:(?:at |around |about |@ ?)?\d{1,2}(?::[0-5]\d)?(?:ish)?\s?(?:[ap]\.?m\.?|o['’]?clock)?|noon|(?:in the )?(?:morning|afternoon)|first thing(?: in the morning)?)`;
/** The words an answer about a time is made of. Anything else in the message means it may be about something else. */
const ANSWER_WORDS = /^(?:i|we|you|it|me|us|can|could|do|does|would|will|be|is|are|am|that|this|the|one|ones|let['’]?s|lets|take|go|with|for|on|at|to|in|of|a|an|around|about|by|works?|working|good|great|fine|perfect|best|better|ideal|ok|okay|k|yes|yep|yeah|yup|sure|please|pls|thanks?|thx|first|second|third|fourth|fifth|option|slot|choice|visit|cleaning|clean|appointment|either|both|any|time|day|later|earlier|latest|earliest|last|prefer|rather|like|love|want|pick|choose|and|or|but|if|possible|then|sounds|see|just|only|so|no|nope|not|neither|none|cannot|n['’]?t|don['’]?t|doesn['’]?t|can['’]?t|won['’]?t|isn['’]?t|instead|how|what|come|stop|swing|drop|make|move|there|hi|hey|hello|i['’](?:ll|d|m)|we['’](?:ll|d|re)|it['’](?:s|ll)|that['’](?:s|ll))$/i;
/** Words that say a named day or time is wanted, whatever else is said around it. */
const APPROVES = /\b(?:works?|good|great|fine|perfect|best|better|ideal|yes|yep|yeah|yup|sure|ok(?:ay)?|let['’]?s do|i['’]?ll take|go with|prefer|rather|see you|sounds good)\b/i;
/** What says a number is a time, not the number of a choice. */
const TIME_AFTER = String.raw`(?!:\d|\s?-\s?\d|\s?(?:[ap]\.?m\b|o['’]?clock|(?:day|week|month|hour)s?\b))`;

const RESCHEDULE = /\b(reschedul\w*|move (?:my|our|the|it|this|friday|monday|tuesday|wednesday|thursday|saturday|sunday)\b|move\b.*\bto\b|(?:push|bump) (?:it|back(?! on\b)|the|this|that|my|our|to|until|till)\b|change (?:the )?(?:day|date|time)|different (?:day|time|date)|another (?:day|time)|come (?:on|a) (?:different|another)|instead of|switch (?:it )?to|can (?:you|we) (?:come|do (?:it|that)) (?:on|at)\b.*\binstead)/i;
const SKIP = /\b(skip|leave it (?:this|for this) (?:time|week|month|visit)|don'?t come|no (?:need to come|cleaning)|won'?t need (?:you|cleaning|the cleaning)|not need (?:you|cleaning))\b/i;
const CANCEL_WORD = /\bcancel\w*\b/i;
const PAUSE = /\b(pause|put (?:it |the service |us )?on hold|hold off|take a break|on vacation|away until|until (?:we|i)'?(?:re| am| are)? back)\b/i;
const END_PLAN = /\b(cancel (?:my|our|the) (?:service|plan|account|subscription|recurring|cleanings)|stop (?:the |my |our )?(?:service|cleanings|recurring)|end (?:my|our|the) (?:service|plan)|no longer need (?:you|the service|cleaning)|don'?t need (?:you|the service|cleaning) (?:any ?more|anymore)|cancel (?:everything|all (?:future|the) (?:visits|cleanings))|cancel (?:it )?(?:permanently|for good|going forward)|(?:we'?re|i'?m) moving (?:out|away))\b/i;
// ── A change named, and a change asked for ───────────────────────────────────────────────────────
// "Please don't cancel", "what's your cancellation policy?" and "is Friday cancelled?" all say the word. None asks for it.
const CHANGE = String.raw`(?:cancel\w*|skip\w*|paus\w*|stop\w*|end(?:ing)?|reschedul\w*|mov(?:e|ing))`;
const DECLINED = new RegExp(String.raw`\b(?:do(?:es)?n['’]?t|do(?:es)? not|didn['’]?t|did not|never|not|no need to|without|rather than|instead of)\s+(?:(?:want|wanna|wish|need|mean|ask|asked|say|said|saying|try|trying|plan|planning|going|have|you|us|me|to|it|ever|please|yet|actually|really|just|be|on|for|anyone|that)\s+){0,5}${CHANGE}\b`, "gi");
/** The terms of cancelling, or what would happen. */
const HYPOTHETICAL = new RegExp(String.raw`\bcancel+ation\s+(?:polic(?:y|ies)|fees?|charges?|terms|rules?|notice|window|period|deadline)\b|\b(?:policy|fees?|charged?|penalty|rules?)\b[^.?!,]*\b${CHANGE}\b|\bif (?!you (?:can|could|would)\b)(?:i|we|you|it|they|he|she)\b[^.?!,]*\b${CHANGE}\b|\b(?:how (?!about\b)|what happens|what if|when can|until when)[^.?!]*\b${CHANGE}\b`, "gi");
/** Whether it was cancelled, which the record answers. */
const CANCELLED = /\b(?:is|was|were|are|has|have|been|got|why|who|when)\b[^.?!,]{0,60}\bcancel+ed\b|\b(?:did|have|has) (?:you|they|someone|somebody|anyone|the office|we|i)\b[^.?!,]{0,40}\bcancel\w*/gi;
const WANTS = /\b(?:please|(?:i|we)(?:['’]d| would) like|(?:i|we) (?:need|want))\b(?!.*\b(?:know|sure|check|confirm|ask|understand|see)\b)/i;
/** Cancelling something that isn't a visit or the service: an extra, an invoice, a call. */
const OTHER_THING = /\bcancel(?:l?ing)?\s+(?:(?:the|my|our|that|this|your|an?|any|those|these)\s+)?(?:\w+\s+){0,2}?(?:add[- ]?ons?|extras?|oven|fridge|refrigerator|windows?|laundry|invoice|bill|payment|charge|card|deposit|refund|quote|estimate|order|texts?|messages?|reminders?|emails?|call|dentist|doctor|request|change|move)\b/gi;
/** Leave it as it was. */
const NEVER_MIND = /\b(?:never ?mind|forget (?:it|about it)|scratch that|disregard|leave (?:it|everything|things)(?: as)?|keep (?:it|everything|things|(?:my|our|the) (?:\w+ )?(?:cleaning|visit|appointment|service|time|plan|booking))|as (?:it )?is)\b/i;

/** What is left of a message once the changes it only talks about are taken out. */
function askedFor(text: string): string {
  const kept = text.replace(DECLINED, " ").replace(OTHER_THING, " ").replace(HYPOTHETICAL, " ");
  return WANTS.test(kept) ? kept : kept.replace(CANCELLED, " ");
}

const APPOINTMENT = /\b(when (?:are|is|will) (?:you|the cleaner|someone|they|my|our)|what time|(?:is|has) (?:my|our|the) (?:cleaning|visit|appointment|service)\b.*\b(?:confirmed|booked|scheduled|still on)|(?:are|is) (?:you|they|we) (?:still )?(?:coming|on for)|who(?:'s| is) (?:coming|assigned|cleaning)|which cleaner|eta\b|on (?:the|their) way|running late|next (?:cleaning|visit|appointment)|what(?:'s| is) included|does (?:it|the (?:clean|cleaning|service)) include|is .* included|what do you clean|(?:is|are) (?:someone|anyone|anybody|somebody|you(?: guys)?|(?:the|my|our) (?:crew|team|cleaners?)) (?:still )?coming|(?:you'?re|you are|they'?re) still coming|will (?:you|they|\w+) be (?:the one )?coming|confirm (?:my|our|the) (?:cleaning|visit|appointment))\b/i;
const BILLING = /\b(invoice|bill(?:ed|ing)?\b|receipt|balance|how much (?:do|did) (?:i|we) owe|amount due|payment|pay (?:my|the|online|link)|paid|charge(?:d)?|deposit|refund|credit card|card on file|statement|overcharg\w*|charging|how (?:do|can|should) (?:i|we) pay|send (?:me |us )?(?:the|a) (?:pay(?:ment)? )?link)\b/i;
const PREFERENCE = /\b(fragrance|scent(?:ed)?|unscented|perfume|bleach|products?|allerg\w*|chemicals?|eco|green products|shoes|pets?|dog|cat|don'?t (?:clean|touch|vacuum|mop|move|use|go in)|(?:please )?(?:skip|avoid|leave) the\b|focus on|extra attention|please (?:also )?make sure|prefer(?:ence)?|instead of the usual|do not (?:clean|touch|use|go in))\b/i;
const ACCESS = /\b(gate code|door code|garage code|lock ?box|lockbox|key ?(?:pad|code|safe)|alarm (?:code)?|access code|entry code|code (?:is|changed|to)|new code|the key (?:is|will be)|hidden key|spare key|key under)\b/i;
const EXTRA = /\b(add (?:on|an?|the)?|also (?:clean|do)|inside (?:the )?(?:oven|fridge|refrigerator|cabinets|windows)|(?:interior )?windows|laundry|fold(?:ing)? (?:the )?laundry|change (?:the )?(?:sheets|linens|bed)|extra (?:hour|room|service)|deep clean (?:the|this time))\b/i;
const NEW_SERVICE = /\b(quote|estimate|another (?:property|house|home|location|office|unit)|second (?:property|home|house|location)|my (?:office|business|rental|airbnb)|move[- ]?out|move[- ]?in|post[- ]?construction|commercial|how much (?:would|does|is) (?:it|a)|new (?:service|location))\b/i;
const COMPLAINT = /\b(missed|didn'?t (?:clean|do|get|vacuum|mop|dust|wipe|empty|make|touch|show|come)|(?:nobody|no one|no-one) (?:came|showed|turned up|told (?:me|us)|called)|said (?:you|they)(?:[\u2019']d| would| were going to) (?:come|be) back|never (?:came|come|showed|turned up|arrived|finished)|(?:come|came|coming) back (?:and|to) (?:finish|fix|redo)|(?:want|need) (?:someone|somebody|them) to come back|(?:wasn'?t|weren'?t|was not|were not) (?:very |really |that )?(?:good|great)|untouched|(?:was|were|got) skipped|(?:asked|told) (?:you|them|for)\b.*\b(?:skip|skipped|leave|left|not)\b.*\banyway|(?:not|never|wasn'?t|weren'?t|was not|were not|hasn'?t been|haven'?t been) (?:(?:really|actually|even|properly|very|fully) )?(?:clean|cleaned|done|wiped|vacuumed|mopped|dusted|emptied|made|touched|scrubbed)|still (?:looks |is |was )?dirty|dirty|forgot|unhappy|disappointed|not happy|poor (?:job|work)|terrible|awful|complain\w*|streak\w*|left (?:a mess|it dirty)|not (?:up to|good enough))\b/i;

const SCOPE_ONE = /\b(just (?:this|for this|that|friday|monday|tuesday|wednesday|thursday|saturday|sunday|next)|this (?:time|once|week|visit|friday|monday|tuesday|wednesday|thursday|saturday|sunday) only|only (?:this|for this|that|on friday|on monday|tomorrow|today|next)|for (?:this|that|tomorrow'?s?|friday'?s?|monday'?s?|tuesday'?s?|wednesday'?s?|thursday'?s?|saturday'?s?|sunday'?s?) (?:visit|cleaning|clean|appointment)|one[- ]time)\b/i;
const SCOPE_ALL = /\b(from now on|going forward|every (?:time|visit|cleaning)|all (?:future )?(?:visits|cleanings)|always|permanently|each (?:time|visit)|in (?:the )?future|ongoing)\b/i;
const SCOPE_CUSTOMER = /\b(at all (?:our|my) (?:properties|homes|houses|locations)|everywhere|all (?:our|my) (?:properties|homes|locations))\b/i;

/** "Friday", "fri", "tomorrow", "today", "11/28", "Nov 28" → a local day (YYYY-MM-DD) from `now`, or a weekday. */
function daysIn(text: string, now: number, timezone: string): { day: string; weekday: number; words: string; index: number }[] {
  const lower = text.toLowerCase();
  const out: { day: string; weekday: number; words: string; index: number }[] = [];
  const today = startOfLocalDay(now, timezone);
  const todayWeekday = localParts(now, timezone).weekday;
  const at = (offset: number) => {
    const start = addLocalDays(today, offset, timezone);
    const parts = localParts(start + 12 * 3_600_000, timezone);
    return { day: parts.day, weekday: parts.weekday };
  };
  const push = (entry: { day: string; weekday: number }, words: string, index: number) => {
    if (!out.some((row) => row.index === index)) out.push({ ...entry, words, index });
  };
  for (const match of lower.matchAll(/\b(today|tonight|tomorrow)\b/g)) push(at(match[1] === "tomorrow" ? 1 : 0), match[1], match.index ?? 0);
  for (const match of lower.matchAll(/\b(next |this |coming )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)(?:day)?'?s?\b/g)) {
    const word = match[2];
    const weekday = WEEKDAYS.indexOf(word) >= 0 ? WEEKDAYS.indexOf(word) : SHORT_DAYS[word];
    if (weekday === undefined) continue;
    let offset = (weekday - todayWeekday + 7) % 7;
    if (match[1]?.trim() === "next" && offset === 0) offset = 7;
    push(at(offset), match[0].trim(), match.index ?? 0);
  }
  const year = Number(localParts(now, timezone).day.slice(0, 4));
  const dated = (month: number, date: number, words: string, index: number) => {
    if (month < 1 || month > 12 || date < 1 || date > 31) return;
    for (const y of [year, year + 1]) {
      const day = `${y}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
      if (day >= localParts(now, timezone).day) {
        const noon = Date.UTC(y, month - 1, date, 12);
        push({ day, weekday: new Date(noon).getUTCDay() }, words, index);
        return;
      }
    }
  };
  for (const match of lower.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\b/g)) dated(Number(match[1]), Number(match[2]), match[0], match.index ?? 0);
  for (const match of lower.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?\b/g)) dated(MONTHS.indexOf(match[1].slice(0, 3)) + 1, Number(match[2]), match[0], match.index ?? 0);
  // "The 8th", or "28th" on its own: the next one to come.
  const alone = /^(?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th)[\s!.]*$/.exec(lower.trim());
  for (const match of alone ? [alone] : lower.matchAll(/\b(?:on|for|to|by|until|till|before) the (\d{1,2})(?:st|nd|rd|th)\b(?! (?:floor|street|st|ave|avenue|unit|time|visit|clean))/g)) {
    const date = Number(match[1]);
    const [thisYear, thisMonth, thisDate] = localParts(now, timezone).day.split("-").map(Number);
    const month = date >= thisDate ? thisMonth : (thisMonth % 12) + 1;
    const last = new Date(Date.UTC(thisYear + (month < thisMonth ? 1 : 0), month, 0)).getUTCDate();
    if (date <= last && !out.some((row) => Number(row.day.slice(8)) === date)) dated(month, date, `the ${match[1]}`, match.index ?? 0);
  }
  return out.sort((a, b) => a.index - b.index);
}

/** "10am", "10:30 am", "2 pm", "at 9" (read as morning before 7, afternoon otherwise) → minutes after midnight. */
function timeIn(text: string): { minute: number; words: string } | null {
  const lower = text.toLowerCase();
  const full = /\b(\d{1,2})(?::(\d{2}))?\s?(am|pm|a\.m\.|p\.m\.)\b/.exec(lower);
  if (full) {
    let hour = Number(full[1]) % 12;
    if (full[3].startsWith("p")) hour += 12;
    return { minute: hour * 60 + Number(full[2] ?? 0), words: full[0] };
  }
  const bare = /\bat (\d{1,2})(?::(\d{2}))?\b/.exec(lower);
  if (bare) {
    const hour = Number(bare[1]);
    if (hour < 1 || hour > 12) return null;
    return { minute: (hour < 7 ? hour + 12 : hour) * 60 + Number(bare[2] ?? 0), words: bare[0] };
  }
  if (/\bmorning\b/.test(lower)) return { minute: 9 * 60, words: "morning" };
  if (/\bafternoon\b/.test(lower)) return { minute: 13 * 60, words: "afternoon" };
  return null;
}

function scopeIn(text: string): PreferenceScope | undefined {
  if (SCOPE_CUSTOMER.test(text)) return "customer";
  if (SCOPE_ALL.test(text)) return "all_future";
  if (SCOPE_ONE.test(text)) return "one_visit";
  return undefined;
}

/** A ZIP code, a promo code and the like are not a way in, and Sales needs them. */
const OTHER_CODE = "(?<!\\b(?:zip|postal|post|area|promo|promotional|coupon|discount|referral|gift|voucher|color|colour)[ -]?)";
const WAY_IN = "gate|door|garage|alarm|access|entry|lock ?box|key ?pad|key ?code";
const SECRET = "code|combo|combination|pin|password";
const CODES = [
  // "gate code is 4471#", "code 4471", "password changed to Blue22"
  new RegExp(`${OTHER_CODE}\\b((?:${WAY_IN})?\\s?(?:${SECRET})(?:\\s(?:is|was|changed|to|now|=|:)|:|=)*\\s?)([#*]?[A-Za-z]*\\d[\\w#*-]*)`, "gi"),
  // "the code for the side gate is 4471", "the pin to get in: 4471"
  new RegExp(`${OTHER_CODE}\\b((?:${SECRET})\\b[^.!?\\n\\d]{1,40}?(?:\\s(?:is|was|now)|:|=)\\s?)([#*]?\\d[\\w#*-]{2,})`, "gi"),
  // "Alarm: 9920", "gate is 4471#". A size or a price is not one.
  new RegExp(`\\b((?:${WAY_IN})(?:\\s(?:is|was|now)|:|=|\\s?#)\\s?)([#*]?\\d{4,}[#*]?)(?![\\w,.]*\\d)(?!\\s?(?:sq|square|feet|foot|ft|dollars?|bucks|[ap]\\.?m))`, "gi"),
  // "lockbox 4411"
  /\b((?:lock ?box|key ?pad)\s)([#*]?\d{3,}[\w#*-]*)/gi,
];

/** Access details withheld: digits after a code word, or after the door, gate or alarm itself, and the rest of a sentence that says where a key is. */
export function withholdAccess(text: string): { text: string; withheld: boolean } {
  let withheld = false;
  let out = text;
  for (const pattern of CODES) {
    out = out.replace(pattern, (_, lead: string) => {
      withheld = true;
      return `${lead}[withheld]`;
    });
  }
  out = out.replace(/\b((?:the |a |spare |hidden )?key (?:is under|is in|is behind|is now|will be|is|under|in|behind))([^.!?\n]*)/gi, (_, lead: string) => {
    withheld = true;
    return `${lead} [withheld]`;
  });
  return { text: out, withheld };
}

/** Splits a message into the parts that may each be a separate request. */
function clauses(text: string): string[] {
  return text
    .split(/(?<=[.!?\n])\s+|\s+(?:and also|also,?|plus|oh and|one more thing,?|separately,?|and then)\s+|;\s*/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 1);
}

function readClause(clause: string, now: number, timezone: string): Intent[] {
  const days = daysIn(clause, now, timezone);
  const time = timeIn(clause);
  const scope = scopeIn(clause);
  const words = clause.slice(0, 300);
  const out: Intent[] = [];
  const add = (category: CareCategory, ask: Ask) => out.push({ category, ask, words });

  // What another company did isn't ours to answer for.
  const serious = seriousReason(aboutUs(clause));
  // "The alarm wasn't set" is a serious lapse, not an entry detail.
  const access = ACCESS.test(clause) && !(serious && !withholdAccess(clause).withheld);
  if (access) add("access", { detail: withholdAccess(clause).text.slice(0, 300), ...(scope ? { scope } : {}) });

  // "You came on a Friday instead of Wednesday" and "they kept rescheduling" say what went wrong. Neither asks for it.
  const asked = askedFor(clause).replace(/\b(?:kept|keeps?|always) (?:on )?(?:reschedul\w*|cancel\w*|moving)\b/gi, " ").replace(/\b(?:came|showed up|arrived|cleaned|was|were)\b[^.?!]*\binstead of\b/gi, " ");
  const ends = END_PLAN.test(asked);
  const pause = PAUSE.test(asked);
  const skip = SKIP.test(asked);
  const cancel = CANCEL_WORD.test(asked);
  // "Cancel Wednesday and rebook Friday" is one visit moving, not one lost.
  const swap = cancel && days.length > 1 && /\b(?:re-?book|re-?schedul\w*|switch|move|come|do|instead)\b/i.test(asked);
  const moving = swap || (RESCHEDULE.test(asked) && !cancel && !skip);
  if (moving) {
    // "Move Friday's cleaning to Monday": the day after "to" (or "instead") is the new one; the other is the visit.
    // Only after the word that asks for the move: "I need to move Wednesday's cleaning" names the visit, not the new day.
    const verb = Math.max(0, clause.toLowerCase().search(/\b(?:reschedul\w*|move|push|change|switch)\b/));
    const after = clause.toLowerCase().slice(verb).search(/\b(?:to|for|until|instead|on)\b/);
    const toIndex = after < 0 ? -1 : verb + after;
    const newer = swap ? days.at(-1) : days.find((d) => toIndex >= 0 && d.index > toIndex) ?? (days.length === 1 && /\binstead\b|\bcan (?:you|we) (?:come|do)/i.test(clause) ? days[0] : days.length > 1 ? days[days.length - 1] : undefined);
    const target = days.find((d) => d !== newer);
    add("reschedule", {
      ...(target ? { target: { day: target.day, weekday: target.weekday, words: target.words } } : {}),
      ...(newer || time ? { when: { ...(newer ? { day: newer.day, weekday: newer.weekday } : {}), ...(time ? { minute: time.minute } : {}), words: [newer?.words, time?.words].filter(Boolean).join(" ") } } : {}),
    });
  } else if (ends || pause || skip || cancel) {
    const kind: CancelKind | undefined = ends ? "end_plan" : pause ? "pause_plan" : skip ? "skip_visit" : days.length ? "skip_visit" : undefined;
    const target = days[0];
    // A visit-level cancel names a day ("cancel Friday"); with no day and no plan words, it is unclear which is meant.
    const ask: Ask = { ...(kind && !(cancel && !ends && !pause && !skip && !target) ? { cancel: kind } : {}), ...(target ? { target: { day: target.day, weekday: target.weekday, words: target.words } } : {}) };
    if (pause && days.length > 0) ask.when = { day: days[days.length - 1].day, weekday: days[days.length - 1].weekday, words: days[days.length - 1].words };
    add("cancellation", ask);
  } else if (!/\bwhy\b/i.test(clause) && CANCEL_WORD.test(clause) && clause.replace(CANCELLED, " ") !== clause) {
    // "Is Friday cancelled?" The visit's own record says. Why one was is for a person.
    add("appointment", { question: days[0] ? "confirmed" : "when", ...(days[0] ? { target: { day: days[0].day, weekday: days[0].weekday, words: days[0].words } } : {}) });
  }

  // "I completely forgot" is their slip.
  const complains = COMPLAINT.test(withoutOwnSlips(aboutUs(clause)));
  if (serious || complains) add("complaint", { ...(serious ? { serious } : {}), ...(days[0] ? { target: { day: days[0].day, weekday: days[0].weekday, words: days[0].words } } : {}), detail: clause.slice(0, 300) });

  if (BILLING.test(clause) && !/\b(?:quote|estimate)\b/i.test(clause)) add("billing", {});
  if (APPOINTMENT.test(clause) && !moving && !out.some((i) => i.category === "appointment")) {
    const question: Ask["question"] = /\bwho\b|which cleaner/i.test(clause) || /\b[Ww]ill \p{Lu}\p{L}+ be\b/u.test(clause) ? "who" : /\binclud|what do you clean/i.test(clause) ? "included" : /confirm|booked|scheduled|still (?:on|coming)|(?:someone|anyone) coming/i.test(clause) ? "confirmed" : "when";
    add("appointment", { question, ...(days[0] ? { target: { day: days[0].day, weekday: days[0].weekday, words: days[0].words } } : {}) });
  }
  if (!access && PREFERENCE.test(clause.replace(/\bdon['’]?t move (?:it|that|us|(?:my|our|the) (?:cleaning|visit|appointment|service|time))\b/gi, " ")) && !complains && !moving && !/\b(?:i|we) forgot to\b/i.test(clause) && !(skip && !/\bthe\b/i.test(clause))) {
    add("preference", { detail: clause.slice(0, 300), ...(scope ? { scope } : {}), ...(days[0] ? { target: { day: days[0].day, weekday: days[0].weekday, words: days[0].words } } : {}) });
  }
  if (EXTRA.test(clause) && !complains) add("extra", { detail: clause.slice(0, 300), ...(days[0] ? { target: { day: days[0].day, weekday: days[0].weekday, words: days[0].words } } : {}) });
  // "Still coming tomorrow for the move-in clean?" is about a visit they have, and a bad move-out clean is a complaint.
  const newWork = !out.some((i) => i.category === "extra" || i.category === "complaint") && (!out.some((i) => i.category === "appointment") || /\b(?:quote|estimate|price|how much)\b/i.test(clause));
  if (NEW_SERVICE.test(clause) && newWork) add("new_service", { detail: clause.slice(0, 300) });
  // A preference that is really "skip the guest room" is not a skipped visit.
  if (out.some((i) => i.category === "preference") && out.some((i) => i.category === "cancellation" && i.ask.cancel === "skip_visit" && /\bskip the\b/i.test(clause))) {
    return out.filter((i) => i.category !== "cancellation");
  }
  return out;
}

/** Whether a day or time named here reads as an answer about it, not as part of something else they are telling us. */
function readsAsAnswer(lower: string): boolean {
  if (APPROVES.test(lower)) return true;
  const rest = lower.replace(new RegExp(String.raw`\b${DAY_WORDS}\b`, "g"), " ").replace(new RegExp(TIME_WORDS, "g"), " ");
  return rest.split(/[^\p{L}'’]+/u).filter(Boolean).every((word) => ANSWER_WORDS.test(word));
}

/** What a short reply might be answering: a numbered choice, yes or no, a day or time, a scope. */
function answerIn(text: string, now: number, timezone: string): Answer | null {
  const trimmed = text.trim().toLowerCase();
  const chosen = trimmed.replace(AGREES, "");
  const answer: Answer = {};
  const number = new RegExp(`^(?:option\\s*)?#?([1-5])\\b${TIME_AFTER}${chosen === trimmed ? "" : AFTER_PICK}`).exec(chosen);
  const ordinals = [...new Set([...chosen.matchAll(new RegExp(String.raw`\b(first|second|third|fourth|fifth|(?:1st|2nd|3rd|4th|5th)(?= (?:one|option|time|slot|choice)\b))\b(?: (?:one|option|time|slot|choice|visit))?${AFTER_PICK}`, "g"))].map((match) => match[1]))];
  if (number) answer.choice = Number(number[1]);
  else if (ordinals.length === 1) answer.choice = Number(/^\d/.exec(ordinals[0])?.[0] ?? ["first", "second", "third", "fourth", "fifth"].indexOf(ordinals[0]) + 1);
  if (YES.test(trimmed)) answer.yes = true;
  else if (NO.test(trimmed)) answer.no = true;
  const days = daysIn(text, now, timezone);
  if (days.length === 1) {
    answer.day = days[0].day;
    answer.weekday = days[0].weekday;
    if (/^(?:sun|mon|tue|wed|thu|fri|sat)/.test(days[0].words)) answer.weekdayOnly = true;
  } else if (days.length > 1) {
    // "Thursday or Friday" takes either. Any other two days ("Thursday is out, Friday at 10") say more than can be told apart here.
    const lower = text.toLowerCase();
    const between = days.slice(1).map((day, i) => lower.slice(days[i].index + days[i].words.length, day.index));
    if (between.every((words) => /^\s*(?:,|or|and|&|\/)?\s*(?:or|and)?\s*(?:on )?(?:the )?$/.test(words))) answer.days = days.map((day) => day.day);
    else answer.unsure = true;
  }
  const time = timeIn(text);
  if (time?.words === "morning" || time?.words === "afternoon") answer.part = time.words;
  if (time) answer.minute = time.minute;
  const spoken = time ? null : (new RegExp(String.raw`^(?:(?:the|around|about|let['’]?s do|how about|can we do|i['’]?ll take|we['’]?ll take|i can do|we can do) )?(\d{1,2})(?::([0-5]\d))?(?:ish)?\b(?!\/)`).exec(chosen) ?? new RegExp(String.raw`\b(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?,? (?:around |about )?(\d{1,2})(?::([0-5]\d))?(?:ish)?\b(?!\/)${AFTER_PICK}`).exec(chosen));
  // "Friday 5" on the 5th is the day said twice as likely as a time.
  const dated = spoken && !spoken[2] && days.some((day) => Number(day.day.slice(8)) === Number(spoken[1]));
  if (spoken && !dated && Number(spoken[1]) >= 1 && Number(spoken[1]) <= 12) answer.clock = (Number(spoken[1]) % 12) * 60 + Number(spoken[2] ?? 0);
  if (/\b(?:later|latest|last) (?:one|time|slot|option)\b|^(?:the )?later\b/.test(chosen)) answer.pick = "later";
  else if (/\b(?:earlier|earliest) (?:one|time|slot|option)\b|^(?:the )?earlier\b|\bfirst thing\b|\bearliest\b/.test(chosen)) answer.pick = "earlier";
  else if (/\b(?:either|whichever|both work|you (?:pick|choose)|any ?time)\b/.test(chosen)) answer.pick = "either";
  if (REFUSES.test(trimmed)) answer.refuses = true;
  // A number that is no choice, no time and no part of a day: "Yes, there are 2 dogs" takes no time offered.
  if (answer.choice === undefined && answer.clock === undefined && /\b\d{1,2}\b/.test(trimmed.replace(new RegExp(String.raw`\b${DAY_WORDS}\b`, "g"), " ").replace(/\b(?:at )?\d{1,2}(?::\d{2})?\s?(?:[ap]\.?m\b\.?|o['’]?clock)|\bat \d{1,2}(?::\d{2})?\b|\d{3,}/g, " "))) answer.unsure = true;
  if ((answer.day || answer.days || time || answer.clock !== undefined) && !answer.refuses && !readsAsAnswer(trimmed)) answer.unsure = true;
  const scope = scopeIn(text);
  if (scope) answer.scope = scope;
  const asked = askedFor(text);
  const whole = /\b(?:the )?whole (?:plan|service|thing)|everything|all of (?:it|them)\b/i;
  // "Not the whole plan, just Wednesday": the smaller change is the one they mean.
  const one = /\bjust (?:the|that|this|one)\b(?! whole)|\bonly (?:the|that|this|one)\b(?! whole)|\bone visit\b|\bthat (?:one|day)\b/i.test(asked) || (days.length === 1 && /\b(?:just|only)\b/i.test(asked));
  if (one) answer.cancel = "skip_visit";
  else if (END_PLAN.test(asked) || (whole.test(asked) && !answer.refuses)) answer.cancel = "end_plan";
  else if (PAUSE.test(asked)) answer.cancel = "pause_plan";
  return Object.keys(answer).length ? answer : null;
}

/** An answer said beside the requests a message raises, from the parts of it that raise none. */
function answerBeside(text: string, now: number, timezone: string): Answer | null {
  const parts = clauses(text).flatMap((clause) => (readClause(clause, now, timezone).length ? clause.split(/,\s*|\s+(?:and|but)\s+/i).filter((part) => part.trim().length > 1 && !readClause(part, now, timezone).length) : [clause]));
  const said = parts.map((part) => part.trim()).filter((part) => readsAsAnswer(part.toLowerCase()));
  return said.length ? answerIn(said.join(", "), now, timezone) : null;
}

export function readByRule(written: string, now: number, timezone: string): Reading {
  const text = straightQuotes(written);
  const body = text.replace(/\s+/g, " ").trim();
  const ack = ACK.test(body);
  const intents: Intent[] = [];
  if (!ack) {
    for (const clause of clauses(text)) {
      const read = readClause(clause, now, timezone);
      // "My rug is stained with bleach" is damage, not how they like the cleaning done.
      const harmed = read.some((intent) => intent.ask.serious);
      for (const intent of read) {
        if (harmed && intent.category === "preference") continue;
        const same = intents.find((row) => row.category === intent.category);
        // The same request named twice in one message is one request, with both parts' details.
        if (same) {
          same.ask = { ...intent.ask, ...same.ask };
          same.words = `${same.words} ${intent.words}`.slice(0, 300);
        } else intents.push(intent);
      }
    }
  }
  const access = ACCESS.test(body) && withholdAccess(body).withheld;
  const declined = body.replace(DECLINED, " ") !== body;
  const changes = intents.some((intent) => intent.category === "cancellation" || intent.category === "reschedule");
  const named = daysIn(body, now, timezone)[0];
  const keeps = !changes && (declined || NEVER_MIND.test(body)) ? { declined, ...(named ? { target: { day: named.day, weekday: named.weekday, words: named.words } } : {}) } : undefined;
  const answer = ack ? (FINE.test(body) ? { fine: true } : null) : answerIn(body, now, timezone);
  return { ...(keeps ? { keeps } : {}), intents, ack, answer, beside: intents.length ? answerBeside(text, now, timezone) : answer, serious: seriousReason(aboutUs(body)), access, areas: areasIn(body), reader: "rules" };
}

/**
 * A model's reading, kept only where the message supports it: a category the rules also see, or one whose
 * quoted words are in the message. Dates and times always come from the rules, never from the model. Nothing is
 * cancelled on the model's word alone: a cancellation the rules don't see goes to a person as a message.
 */
export function checkedReading(model: Reading, rules: Reading, written: string): Reading {
  const text = straightQuotes(written);
  const lower = text.toLowerCase();
  const kept = model.intents.filter((intent) => rules.intents.some((row) => row.category === intent.category) || (intent.category !== "cancellation" && !rules.keeps && intent.words.trim().length >= 4 && lower.includes(straightQuotes(intent.words).trim().toLowerCase().slice(0, 60))));
  const intents = kept.map((intent) => {
    const rule = rules.intents.find((row) => row.category === intent.category);
    return { category: intent.category, words: intent.words.slice(0, 300), ask: { ...(rule?.ask ?? {}), ...(intent.ask.question ? { question: intent.ask.question } : {}), ...(intent.ask.scope && !rule?.ask.scope && scopeIn(text) === intent.ask.scope ? { scope: intent.ask.scope } : {}) } };
  });
  for (const rule of rules.intents) if (!intents.some((row) => row.category === rule.category)) intents.push(rule);
  return { ...rules, intents, ack: rules.ack || (model.ack && intents.length === 0), reader: model.reader };
}
