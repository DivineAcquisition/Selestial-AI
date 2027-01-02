/**
 * Messages that mean nothing by themselves: "Yes.", "Let's do it.", "Same as last time.", "Friday instead.", "How much was
 * it again?". Each leans on something said or done before it. This says which, and finds what it leans on, so a reader
 * sees both together and a person who gets it isn't left guessing.
 *
 * Nothing here decides what the client meant. What was said before is shown, never acted on: a yes still books, charges,
 * cancels and signs nothing by itself.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Agent } from "../statuses";
import { straightQuotes } from "../text";
import { clientConversation, type Conversation, type Line } from "./said";

export type Leaning = "answer" | "last_time" | "price" | "move" | "paid" | "no_show";

const SHORT = 90;
const YES = /^(?:(?:ok(?:ay)?|k|yes|yep|yeah|yup|sure|correct|right|no|nope|please|thanks?|thank you|great|perfect|that|works|this|for (?:me|us)|sounds good|looks good|let'?s (?:do (?:it|that|this)|book it|go ahead)|go ahead|book it|do it|i'?ll take it|i'?m in|deal|fine|good|either(?: one)?|the (?:first|second|last|other|later|earlier) (?:one|option|time)|first one|second one|both|neither|of course|absolutely|definitely|👍|👌|is|it|we|i|accept|agree|will)[\s,.!]*)+$/i;
/** Thanks answers nothing. */
const THANKS = /^(?:(?:thanks?|thank you|thx|ty|so much|very much|great|perfect|ok(?:ay)?)[\s,.!]*)*(?:thanks?|thank you|thx|ty)(?:[\s,.!]*(?:so much|very much|great|perfect))*[\s,.!]*$/i;
const LAST_TIME = /\b(?:same (?:as|thing as|one as|time as|deal as)\s+(?:last|before|usual|always)|like (?:last time|before|usual)|the usual|as (?:usual|always|before)|same (?:again|thing|time|place|cleaner|lady|girl|person|team)|last time)\b/i;
const PRICE = /\b(?:how much (?:was|is) (?:it|that)|what (?:was|is) (?:the|that|my) (?:price|quote|total|cost|amount)|(?:price|quote|amount|total) again|what did (?:you|we) (?:say|quote|agree)|too (?:expensive|much|pricey|high)|out of (?:my|our) budget)\b/i;
const MOVE = /^(?:(?:can|could) (?:we|you|i) (?:move|change|switch|push|reschedule) (?:it|that|this)\b|(?:actually,? |maybe |how about |what about )?(?:mon|tues|wednes|thurs|fri|satur|sun)day(?: (?:morning|afternoon|evening))? (?:instead|works?(?: better)?|is better|then)\b)/i;
const PAID = /\b(?:(?:i|we)(?:'ve| have)? (?:already )?(?:paid|sent (?:it|the (?:money|payment|check)))|already paid|paid (?:it|that|already|last|yesterday|in cash|by check))\b/i;
const NO_SHOW = /\b(?:(?:she|he|they|nobody|no one|no-one|the cleaners?|your (?:cleaner|team|crew|girl|guy)s?) (?:never|didn'?t|did not|hasn'?t|haven'?t|has not|have not)? ?(?:showed?(?: up)?|came|come|arrived?|turned? up|shown(?: up)?)|no[- ]show)\b/i;

/** What a message leans on, or null when it stands by itself. */
export function leaningOf(message: string): Leaning | null {
  const text = straightQuotes(message).replace(/\s+/g, " ").trim();
  if (!text || text.length > 240) return null;
  if (NO_SHOW.test(text)) return "no_show";
  if (PAID.test(text)) return "paid";
  if (text.length > SHORT) return null;
  if (LAST_TIME.test(text)) return "last_time";
  if (PRICE.test(text)) return "price";
  if (MOVE.test(text)) return "move";
  return YES.test(text) && !THANKS.test(text) ? "answer" : null;
}

/** Older than this, a reply isn't taken to be about it. It may be: that is for them or a person to say. */
const RECENT_MS = 21 * 24 * 3_600_000;
const SHOWN = 4;

export type Before = {
  /** The last few things said before the message, oldest first. */
  lines: Line[];
  /** Ours, and the last thing said before they wrote: what a short reply most likely answers. Null when the last word was theirs, or too long ago. */
  ours: Line | null;
  /** That message asked them something, or offered them something. */
  asks: boolean;
  gap: Conversation["gap"];
};

const ASKS = /\?|\b(?:let (?:me|us) know|reply (?:yes|y|with)|would you like|do you want|shall (?:we|i)|are you (?:free|available|ok|okay)|does that work|can you confirm|please confirm|we can (?:do|offer|come)|i can (?:do|offer|come))\b|\$\s?\d/i;
const SELF = (line: Line, text: string, at: number) => line.from === "client" && Math.abs(line.at - at) < 5 * 60_000 && text.toLowerCase().replace(/\s+/g, " ").includes(line.text.toLowerCase().replace(/\s+/g, " ").slice(0, 60));

/** What was said with this client just before one message of theirs. */
export async function saidBefore(ctx: QueryCtx | MutationCtx, customer: Doc<"customers">, message: { text: string; at: number }, agent: Agent): Promise<Before> {
  const conversation = await clientConversation(ctx, customer, { owner: false, limit: 30, agent });
  const lines = conversation.lines.filter((line) => line.at <= message.at && !SELF(line, message.text, message.at));
  const last = lines.at(-1);
  const ours = last && last.from === "us" && message.at - last.at <= RECENT_MS ? last : null;
  return { lines: lines.slice(-SHOWN), ours, asks: ours !== null && ASKS.test(ours.text), gap: conversation.gap };
}

const quoted = (line: Line, max = 200) => `"${line.text.replace(/\s+/g, " ").slice(0, max)}${line.text.length > max ? "…" : ""}"`;
const day = (at: number, timezone: string) => new Date(at).toLocaleDateString("en-US", { timeZone: timezone, month: "long", day: "numeric" });

/** For a person or an agent picking it up: what came just before, or plainly that nothing did. */
export function beforeWords(before: Before, timezone: string): string {
  const said = before.ours
    ? `Just before it, on ${day(before.ours.at, timezone)}, ${before.ours.who} wrote: ${quoted(before.ours)}`
    : before.lines.length
      ? `The last thing said before it, on ${day(before.lines.at(-1)!.at, timezone)}, was ${before.lines.at(-1)!.from === "client" ? "theirs" : `from ${before.lines.at(-1)!.who}`}: ${quoted(before.lines.at(-1)!)}`
      : "Nothing said before it can be seen here, so what it answers isn't known.";
  return before.gap?.unfinished ? `${said} ${before.gap.words}` : said;
}
