/**
 * Whether somebody changed these answers somewhere else: what the server says now, against what it said before.
 *
 * Never against what is typed on the page. The server keeps an answer tidied (a phone number in full, no stray spaces) and hands the
 * answers back in its own order, so until December 31, 2026 an applicant's own save read as a change "in another window".
 */
import type { Answers } from "./form/fields";

/** `mine`: the questions this page has just sent or is still typing in. A difference there is its own. Pure. */
export function changedElsewhere(before: Answers, now: Answers, mine: ReadonlySet<string>): boolean {
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].some((key) => !mine.has(key) && JSON.stringify(before[key]) !== JSON.stringify(now[key]));
}
