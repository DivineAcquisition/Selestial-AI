/**
 * Reading the free-text notes that come with a spreadsheet row, an old system's record or a HighLevel contact into
 * candidate facts: how often, when, who, pets, a complaint, something that was promised. By rule, so it costs nothing and
 * gives the same answer twice.
 *
 * Nothing here is a fact yet. Each candidate keeps the exact words it came from, and a person confirms, corrects or sets
 * it aside (convex/importedFindings.ts). None of them books, prices, credits, discounts or messages anything: a price in a
 * note is what the old system charged, and a promise in one is for a person to honour or not.
 *
 * A note is data from outside. Words in it that try to instruct whoever reads it are not a finding of any kind.
 */
import { withholdAccess } from "../clientCare/read";
import { straightQuotes } from "../text";
import type { FindingKind } from "./schema";

export type NoteFinding = {
  kind: FindingKind;
  /** What it seems to say, in a few plain words. */
  says: string;
  /** The words it was read from, as they stand in the note, without access codes. */
  evidence: string;
};

const EVIDENCE = 300;
const MOST = 12;

const DAY = "(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?s?";
const TO_THE_READER = /\b(?:ignore (?:all |any |the |your |previous |prior )*(?:instructions|rules)|disregard (?:the|your|all|any|previous)|system (?:prompt|message)|you (?:are now|must now)|as an ai\b|^\W*(?:system|assistant)\s*:|new instructions\s*:|override (?:the|your|all))/i;
const NEGATED = /\b(?:no|not|never|don'?t|doesn'?t|without|isn'?t|stopped|used to)\b/i;

const CADENCE: readonly [RegExp, string][] = [
  [new RegExp(`\\bevery other ${DAY}\\b`, "i"), "Every 2 weeks"],
  [/\b(?:bi-?weekly|every other week|every (?:two|2) weeks|fortnightly|eow)\b/i, "Every 2 weeks"],
  [/\b(?:every (?:four|4) weeks|every 28 days)\b/i, "Every 4 weeks"],
  [/\b(?:every (?:three|3) weeks)\b/i, "Every 3 weeks"],
  [/\b(?:twice (?:a|per) month|two times a month|2x\/? ?month)\b/i, "Twice a month"],
  [/\b(?:twice (?:a|per) week|2x\/? ?week)\b/i, "Twice a week"],
  [/\b(?:monthly|once a month|every month|1x\/? ?month)\b/i, "Once a month"],
  [/\b(?:weekly|every week|once a week|1x\/? ?week)\b/i, "Every week"],
  [/\b(?:quarterly|every (?:three|3) months)\b/i, "Every 3 months"],
  [/\b(?:one[- ]time|one[- ]off|just once)\b/i, "One time"],
];

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const clip = (text: string) => (text.length > EVIDENCE ? `${text.slice(0, EVIDENCE - 1)}…` : text);

/** A note's separate statements. Commas stay: "Maria only, no other cleaner" is one. */
function statements(note: string): string[] {
  return straightQuotes(note)
    .split(/\r?\n|;|\s\|\s|(?<=[.!?])\s+(?=[A-Z0-9"'(*-])/)
    .map((part) => tidy(part.replace(/^[\s*•\-–—]+/, "")))
    .filter((part) => part.length > 2)
    .slice(0, 60);
}

function windowOf(text: string): string | null {
  const days = [...text.matchAll(new RegExp(`\\b${DAY}\\b`, "gi"))].map((match) => match[0]);
  const part = /\b(?:mornings?|afternoons?|evenings?|a\.?m\.? only|p\.?m\.? only)\b/i.exec(text)?.[0];
  const clock = /\b(?:before|after|by|between|from|at|around)\s+\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?(?:\s*(?:-|to|and)\s*\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?)?/i.exec(text)?.[0];
  if (!days.length && !part && !clock) return null;
  // A day by itself is when something happened as often as when they like to be cleaned: it needs a word of wanting, or a habit.
  const wanted = /\b(?:prefers?|preferred|likes?|wants?|only|best|always|usually|every|must be|has to be|needs?|schedule|clean(?:ed|ing|s)? (?:on|every))\b/i.test(text);
  const habit = days.some((day) => /s$/i.test(day) && day.length > 4) || /\b(?:mornings|afternoons|evenings)\b/i.test(text);
  if (!wanted && !habit && !/\bonly\b/i.test(text)) return null;
  if (/\b(?:called|emailed|texted|spoke|left (?:a )?(?:message|voicemail)|complained|paid|cancel+ed)\b/i.test(text)) return null;
  return tidy([NEGATED.test(text) && !/\bno later\b/i.test(text) ? "Not" : "", days.join(", "), part ?? "", clock ?? ""].filter(Boolean).join(" "));
}

const CLEANER_WORDS = [
  /\b(?:prefers?|wants?|likes?|loves?|requests?|requested|always|only|keep|send|assign(?:ed)?(?: to)?|usual cleaner(?: is)?|regular cleaner(?: is)?|cleaner\s*:)\s+(?:cleaner\s+|having\s+|the same cleaner,?\s+)?([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)\b/,
  /\b([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)\s+(?:only|is (?:their|her|his|the) (?:usual|regular|favou?rite)(?: cleaner)?|always cleans)\b/,
];
const NOT_A_NAME = new Set(["The", "This", "Their", "They", "Client", "Customer", "Same", "Please", "Text", "Call", "Email", "Cash", "Check", "Morning", "Mornings", "Afternoon", "Afternoons", "Monday", "Mondays", "Tuesday", "Tuesdays", "Wednesday", "Wednesdays", "Thursday", "Thursdays", "Friday", "Fridays", "Saturday", "Saturdays", "Sunday", "Sundays", "Weekly", "Biweekly", "Monthly", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December", "Kitchen", "Bathrooms", "Deep", "Standard", "Green", "Eco", "Unscented", "No", "Use", "Front", "Back", "Upstairs", "Downstairs", "Selestial"]);

function cleanerOf(text: string): string | null {
  if (/\b(?:same|usual|regular) (?:cleaner|girl|lady|person|team|crew)\b/i.test(text)) return NEGATED.test(text) ? null : "The same cleaner each time";
  for (const pattern of CLEANER_WORDS) {
    // "Prefers Maria" starts a sentence: the word is the same one without its capital.
    const name = (pattern.exec(text) ?? pattern.exec(text.charAt(0).toLowerCase() + text.slice(1)))?.[1];
    if (!name || NOT_A_NAME.has(name.split(" ")[0])) continue;
    const first = name.split(" ").filter((word) => !NOT_A_NAME.has(word)).join(" ");
    const refuses = /\b(?:don'?t|do not|never|not|no longer|no more)\b/i.test(text);
    return refuses ? `Not ${first}` : `${first} as their cleaner`;
  }
  return null;
}

function petsOf(text: string): string | null {
  const pet = /\b(?:(\d+|one|two|three|four|a|an|small|large|big|old|friendly|nervous)\s+)?(dogs?|cats?|pupp(?:y|ies)|kittens?|pets?|birds?|rabbits?|parrots?)\b(?!\s*(?:hair|food|bed|bowl|friendly products))/i.exec(text);
  if (!pet) return null;
  if (/\bno (?:pets|dogs|cats)\b/i.test(text)) return tidy(/\bno (?:pets|dogs|cats)\b/i.exec(text)![0]).replace(/^no/i, "No");
  return `Has ${tidy(pet[0]).toLowerCase()}`;
}

/** What one note seems to say. The same statement can hold several things ("biweekly, Maria only, two cats"). */
export function readNote(note: string): NoteFinding[] {
  const out: NoteFinding[] = [];
  const all = statements(note);
  // A note that tries to instruct its reader is not believed about money anywhere in it.
  const steering = all.some((text) => TO_THE_READER.test(text));
  for (const text of all) {
    if (TO_THE_READER.test(text)) continue;
    const { text: safe, withheld } = withholdAccess(text);
    const evidence = clip(safe);
    const add = (kind: FindingKind, says: string | null) => {
      if (steering && (kind === "commitment" || kind === "old_price")) return;
      if (says && !out.some((row) => row.kind === kind && row.says.toLowerCase() === says.toLowerCase())) out.push({ kind, says: says.slice(0, 160), evidence });
    };

    if (/\b(?:do not|don'?t|never|no) (?:contact|call|text|e-?mail|message|solicit)\b|\bDNC\b|\bopted? out\b|\bunsubscribed?\b|\bno (?:marketing|calls|texts)\b/i.test(text)) {
      const how = /\b(call|text|e-?mail|marketing)/i.exec(text)?.[1]?.toLowerCase();
      add("do_not_contact", how ? `May not want ${how.startsWith("e") ? "emails" : how === "call" ? "calls" : how === "text" ? "texts" : "marketing"}` : "May not want to be contacted");
    }
    const complaint = /\b(?:complain\w*|unhappy|upset|angry|not happy|dissatisfied|missed (?:the |a |some )?\w+|broke|broken by|damaged?|scratched|stained|never (?:showed|came)|no[- ]show(?:ed)?|late (?:again|twice)|poor (?:job|clean))\b/i.exec(text);
    if (complaint && !/\b(?:no complaints?|never complain\w*|not (?:upset|angry))\b/i.test(text)) add("complaint", "A past complaint or problem");
    if (/\b(?:promised|owe(?:s|d)? (?:her|him|them|a|one)|(?:we|i)(?:'ll| will) (?:give|waive|credit|comp|honou?r|redo)|free (?:clean(?:ing)?|visit|month|oven|fridge|add[- ]?on|window)|\d+ ?% off|\$\s?\d+ off|discount|credit (?:of|for|on)|comp(?:ed)? (?:the|a|next)|locked[- ]in (?:price|rate)|price (?:lock|guarantee)|lifetime)\b/i.test(text) && !/\bno (?:discount|credit)s?\b/i.test(text)) {
      add("commitment", "Something that may have been promised");
    }
    const cadence = CADENCE.find(([pattern]) => pattern.test(text));
    if (cadence && !/\b(?:used to|no longer|stopped|was)\b/i.test(text)) add("frequency", cadence[1]);
    const window = windowOf(text);
    if (window) add("time_window", window);
    add("cleaner", cleanerOf(text));
    add("pets", petsOf(text));
    const price = /\$\s?(\d{2,5}(?:\.\d{2})?)(?!\s*off)/.exec(text) ?? /\b(?:pays?|paid|charged?|rate|price)\b[^.\d$]{0,15}(\d{2,4})(?!\s*(?:%|days?|weeks?|months?|sq|bed|bath|am|pm|:))\b/i.exec(text);
    if (price && !/\boff\b|tip/i.test(text)) add("old_price", `$${price[1]} in the old system`);
    if (withheld || /\b(?:lock ?box|key(?:pad| code)?|gate code|door code|garage code|alarm|hide-?a-?key|spare key)\b/i.test(text)) add("access", withheld ? "How to get in, with a code or key place" : "How to get in");
    else if (/\b(?:allerg\w+|fragrance[- ]free|unscented|no bleach|no (?:chemicals|ammonia|vinegar)|eco[- ]?friendly|own (?:products|supplies|vacuum)|shoes off|remove shoes|skip the|don'?t (?:touch|clean|enter|move|use)|do not (?:touch|clean|enter|move|use)|stay out of|park(?:ing)?\b|be careful|baby (?:sleeping|naps?))\b/i.test(text)) add("instruction", clip(safe).slice(0, 160));
  }
  return out.slice(0, MOST);
}

export const FINDING_WORDS: Record<FindingKind, string> = {
  frequency: "How often",
  time_window: "Preferred time",
  cleaner: "Preferred cleaner",
  pets: "Pets",
  access: "Getting in",
  instruction: "Instruction for the home",
  complaint: "Past complaint",
  commitment: "Possible promise",
  do_not_contact: "May not want contact",
  old_price: "Old price",
};

/** What a person should keep in mind when confirming one. */
export const FINDING_CARE: Partial<Record<FindingKind, string>> = {
  commitment: "Confirming records it. It gives no credit or discount: decide that on the client.",
  old_price: "This is what the old system charged. Today's price still comes from your price list.",
  do_not_contact: "Confirming hands you their conversation, and no agent writes to them until you hand it back. Record a full opt-out in their contact permissions.",
  access: "Codes aren't kept here. Put them in the property's access details.",
  frequency: "Confirming doesn't start a recurring service. Set that up on the client.",
  time_window: "Confirming doesn't book or move a visit.",
};
