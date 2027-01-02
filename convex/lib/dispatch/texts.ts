/**
 * The Owner's own words for the texts a cleaner gets about a visit they took. Only the middle is theirs to write: who it
 * is from always comes first and the way to answer always comes last, so no text can go without either. STOP, HELP and
 * the sending policy are the platform's and are not in the words at all.
 */
import { userError } from "../errors";
import type { TextKey } from "./policy";

/** What a cleaner's text may name, filled in from the visit. Anything else in braces is refused. */
export const TEXT_FIELDS = { first_name: "The cleaner's first name", when: "The day and arrival time", time: "The start time", service: "The service" } as const;
export type TextField = keyof typeof TEXT_FIELDS;

/** Selestial's words for each step. The reminder and the missing check-in read exactly as they did before. */
export const STANDARD_TEXTS: Record<TextKey, string> = {
  reconfirm: "are you still good for {when}? Tap to confirm, or tell us if something came up:",
  reminder: "your job is {when}. Open it to check in when you arrive, or to tell us if you're running late:",
  departure: "are you on your way to your {time} job? Tap to tell us, or say if you're running late or can't make it:",
  checkInNudge: "we don't have a check-in for your {time} job yet. Check in, send an ETA, or tell us you can't make it:",
};
/** What comes between the company's name and the words. */
const OPENING: Record<TextKey, string> = { reconfirm: ": ", reminder: " reminder: ", departure: ": ", checkInNudge: ": " };

/** One text segment is 160 characters. Two is the most an owner's words may run to, with the name and link in. */
export const TEXT_MAX = 220;

export function checkedText(words: string): string {
  const clean = words.replace(/\s+/g, " ").trim();
  if (clean.length < 10) throw userError("Write at least a few words, or leave it empty to use Selestial's.");
  if (clean.length > TEXT_MAX) throw userError(`Keep it to ${TEXT_MAX} characters, so it goes as one or two texts.`);
  for (const [, field] of clean.matchAll(/\{([^}]*)\}/g)) {
    if (field === "link" || field === "company") throw userError("Your company's name and the link are added for you, so leave them out.");
    if (!(field! in TEXT_FIELDS)) throw userError(`{${field}} isn't something a text can fill in. Use ${Object.keys(TEXT_FIELDS).map((name) => `{${name}}`).join(", ")}.`);
  }
  if (/[{}]/.test(clean.replace(/\{[a-z_]+\}/g, ""))) throw userError("Close each {field}, or take the brace out.");
  if (/https?:|www\.|\b[a-z0-9-]+\.(com|io|net|org|co|link)\b/i.test(clean)) throw userError("Leave web addresses out. The cleaner's own link is added for you.");
  return clean;
}

/** The whole text, with "{link}" where the sender puts the cleaner's own link. */
export function composeText(key: TextKey, own: string | undefined, company: string, fill: Record<TextField, string>): string {
  const words = (own?.trim() || STANDARD_TEXTS[key]).replace(/\{([a-z_]+)\}/g, (all, field: string) => fill[field as TextField] ?? all);
  return `${company}${OPENING[key]}${words} {link}`;
}
