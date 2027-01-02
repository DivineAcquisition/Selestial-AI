/**
 * A long reply goes as two short texts, the way a person sends it: the answer, then the question. Only an agent's own
 * words in a conversation are split. A message with a link, a price or the STOP line stays whole, because those belong
 * with the words around them. It is never split where that would cost more segments than sending it whole.
 *
 * convex/messaging.ts splits as the first text is about to go and sends the second only once the provider took the
 * first, so a refusal or a failure never leaves half a message behind it.
 */
import { countSegments } from "../messagingBilling/segments";

/** Between the two texts. REPLY_PAUSE_MS shortens it too, and the tests set that to 0 (replyPace.ts). */
const BETWEEN_MS = 1_300;
export function betweenTexts(): number {
  const set = process.env.REPLY_PAUSE_MS?.trim();
  return set ? Math.min(BETWEEN_MS, Math.max(0, Math.floor(Number(set)) || 0)) : BETWEEN_MS;
}

/** Belongs with the words around it: a link, a detail still to fill in, a price, an opt-out, a signature's own line. */
const KEEP_WHOLE = /https?:|\{|\$|\bSTOP\b|\n/;
/** A full stop that doesn't end a sentence: "St. Mary", "9 a.m. Tuesday", "J. Lopez". */
const ABBREVIATED = /(?:\b(?:mr|mrs|ms|dr|jr|sr|st|ave|blvd|rd|ln|apt|ste|no|vs|approx|inc|llc|ltd|co|corp|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|mon|tues?|wed|thurs?|thu|fri|sat|sun)|\b\p{L}(?:\.\p{L})*)\.$/iu;

/** A second half shorter than this ("Reply with the number.") isn't worth a text of its own. */
const SHORTEST = 25;

/** The two texts, or null when it should go as one. */
export function splitReply(text: string): [string, string] | null {
  const whole = countSegments(text);
  if (whole.segments < 2 || KEEP_WHOLE.test(text)) return null;
  // The last place both halves fit in a text of their own, so the question that ends it goes by itself.
  let best: [string, string] | null = null;
  for (const gap of text.matchAll(/(?<=[.!?])\s+(?=["'(]?[\p{Lu}\d])/gu)) {
    const first = text.slice(0, gap.index).trim();
    const second = text.slice(gap.index).trim();
    if (!first || second.length < SHORTEST || ABBREVIATED.test(first)) continue;
    const [a, b] = [countSegments(first).segments, countSegments(second).segments];
    if (a === 1 && b === 1 && a + b <= whole.segments) best = [first, second];
  }
  return best;
}

/** A message's words with the half still waiting behind it, so nobody reads half of a reply that didn't go. */
export const wholeBody = (message: { body?: string; rest?: string }): string => [message.body ?? "", message.rest].filter(Boolean).join(" ");
