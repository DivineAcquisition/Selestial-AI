/**
 * What Sales says to a customer. Every message starts here, written by the company's templates from
 * facts that are already checked: the price is the quote's, the date is the record's, the questions are
 * the service's. An AI reader may reword a draft; `acceptWording` then holds the rewording against the
 * draft and keeps it only if it added no number, no link and no promise.
 *
 * Sales never pretends to be a person. It introduces itself once as the company's assistant (lib/messaging/smsVoice.ts).
 */
import { greetingName, knownFirstName } from "../greeting";
import { introducesSender, introduction, signedAs, styleProblem, voiceProblem } from "../messaging/smsVoice";
import { formatCents } from "../services/words";
import { cleanDesign, compose, QUOTE_REMINDER_SPEC, type MergeValues, type MessageDesign } from "../workflows/messageDesign";
import type { Requirement } from "./facts";

/** "Mar 12", for a date a message names. */
export const shortDate = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(at));

export type Voice = {
  /** The name messages are sent as: the company's configured sender, or its own name. */
  company: string;
  /** The name the Owner gave the assistant, if they did (lib/messaging/sender.ts#agentName). */
  assistant?: string | null;
  tone: "warm" | "direct" | "formal";
  signature: string | null;
  firstContact: boolean;
  channel: "sms" | "email";
  /** Someone wrote in this conversation in the last day (lib/messaging/smsVoice.ts#threadActive). */
  active?: boolean;
};

/** How a message starts, with the space after it. Nothing, in a text conversation already under way. */
function opener(name: string, voice: Voice): string {
  const hello = `${voice.tone === "formal" ? "Hello" : "Hi"} ${greetingName(name)}`;
  // The first message says who is writing. A text also says how to stop them, once.
  if (voice.firstContact) return `${hello}, ${introduction(voice.company, voice.assistant)} `;
  // A text shows no sender name, so one after a quiet spell says again which business it is from.
  if (voice.channel === "sms") return voice.active ? "" : `${hello}, it's ${signedAs(voice.company, voice.assistant)}. `;
  return `${hello}${voice.tone === "formal" ? "." : "!"} `;
}

export function closer(voice: Voice): string {
  const sign = voice.signature ? `\n${voice.signature}` : voice.channel === "email" ? `\n${voice.company}` : "";
  const stop = voice.firstContact && voice.channel === "sms" ? " Reply STOP to opt out." : "";
  return `${stop}${sign}`;
}

const count = (value: number, one: string) => `${value} ${value === 1 ? one : `${one}s`}`;

/** "Got it, 3 bedrooms.": said once, in the reply to the message that gave the count. Null when it gave none. */
export function roomsHeard(rooms: { bedrooms?: unknown; bathrooms?: unknown }): string | null {
  const said = [typeof rooms.bedrooms === "number" && rooms.bedrooms > 0 ? count(rooms.bedrooms, "bedroom") : null, typeof rooms.bathrooms === "number" && rooms.bathrooms > 0 ? count(rooms.bathrooms, "bathroom") : null].filter(Boolean);
  return said.length ? `Got it, ${said.join(" and ")}.` : null;
}

const spaced = (words: string | null | undefined) => (words ? `${words} ` : "");

/** What one text asks for: the next detail, or bedrooms and bathrooms together, which people answer in one breath. */
export function askTogether<R extends Pick<Requirement, "key">>(missing: readonly R[]): R[] {
  const [first, second] = missing;
  return first?.key === "bedrooms" && second?.key === "bathrooms" ? [first, second] : first ? [first] : [];
}

/** One question, in the customer's words. */
function question(ask: readonly Pick<Requirement, "key" | "ask">[]): string {
  return ask.length > 1 && ask[0].key === "bedrooms" ? "How many bedrooms and bathrooms? Count a half bath as 0.5." : (ask[0]?.ask ?? "");
}

/**
 * One question, in the order the service needs them (`askTogether`). What the customer asked is answered first
 * (`answered`), then the room count they just gave is acknowledged (`heard`).
 */
export function questionMessage(name: string, voice: Voice, input: { service: string | null; ask: Requirement[]; answered: string | null; heard?: string | null }): string {
  const lead = voice.firstContact ? `Happy to get you a price${input.service ? ` for ${input.service}` : ""}. ` : !input.answered && !input.heard && voice.tone === "warm" ? "Thanks! " : "";
  return `${opener(name, voice)}${lead}${spaced(input.answered)}${spaced(input.heard)}${question(input.ask)}${closer(voice)}`;
}

export function serviceQuestion(name: string, voice: Voice, services: string[], answered: string | null = null): string {
  const list = services.length > 0 ? ` We offer ${services.slice(0, 5).join(", ")}.` : "";
  return `${opener(name, voice)}${voice.firstContact ? "Thanks for getting in touch. " : ""}${spaced(answered)}Which service are you looking for?${list}${closer(voice)}`;
}

export function quoteMessage(name: string, voice: Voice, input: { service: string; totalCents: number; per: string; estimate: boolean; validUntil: string; depositCents?: number; ongoing?: { cents: number; cadence: string } | null; lead?: string | null; tax?: string | null }): string {
  // Recurring service: the first visit's price, then each visit after it, so neither is mistaken for the other.
  const price = input.ongoing
    ? `${input.estimate ? "an estimate of " : ""}${formatCents(input.totalCents)} for the first visit, then ${formatCents(input.ongoing.cents)} per visit, ${input.ongoing.cadence.toLowerCase()}`
    : `${input.estimate ? "an estimate of " : ""}${formatCents(input.totalCents)} per ${input.per}`;
  const deposit = input.depositCents ? ` A deposit of ${formatCents(input.depositCents)} holds your booking.` : "";
  return `${opener(name, voice)}${spaced(input.lead)}Your quote for ${input.service} is ready: ${price}${input.tax ? `, plus ${input.tax.toLowerCase()}` : ""}.${deposit} You can review what's included and accept it here: {link} It stays open until ${input.validUntil}. Any questions, just reply.${closer(voice)}`;
}

export function answerMessage(name: string, voice: Voice, answer: string, next: string | null): string {
  return `${opener(name, voice)}${answer}${next ? ` ${next}` : ""}${closer(voice)}`;
}

/** The price is more than they hoped: one question, no argument, and nothing about a discount nobody approved. */
export function priceQuestionMessage(name: string, voice: Voice): string {
  return `${opener(name, voice)}Totally fair, thanks for telling me. Is it more than you planned to spend, or are you comparing a couple of quotes?${closer(voice)}`;
}

/** They have the quote and are deciding: no push, and one easy way to ask. */
export function noRushMessage(name: string, voice: Voice): string {
  return `${opener(name, voice)}No rush at all. Is there anything I can clear up, like what's included or the timing?${closer(voice)}`;
}

/** A "yes" by text is not an acceptance: the quote page records exactly which version was accepted. */
export function acceptOnPageMessage(name: string, voice: Voice): string {
  return `${opener(name, voice)}Great, glad to hear it! Last step: accept it here so the price and the work are on record: {link}${closer(voice)}`;
}

/** Which reminder this is. The last one closes kindly, and nothing more is sent after it. */
export type Attempt = { attempt: number; last: boolean };

export function missingInfoReminder(name: string, voice: Voice, input: { service: string | null; ask: Requirement[]; turn?: Attempt }): string {
  const what = input.service ?? "your cleaning";
  const ask = question(input.ask);
  const words =
    input.turn && input.turn.attempt > 1 && input.turn.last
      ? `No worries if the timing isn't right. If you'd still like a price for ${what}, just text me this whenever you're ready: ${ask}`
      : `I can send your price for ${what} as soon as I know one thing: ${ask} No rush if now isn't a good time.`;
  return `${opener(name, voice)}${words}${closer(voice)}`;
}

/**
 * A quote reminder in Sales' own words. The first says the quote is there, a middle one asks one easy question they can
 * say no to, and the last leaves the door open. Each has the price, the date and the link.
 */
export function quoteReminder(name: string, voice: Voice, input: { service: string; totalCents: number; validUntil: string; turn?: Attempt }): string {
  const price = formatCents(input.totalCents);
  const { attempt, last } = input.turn ?? { attempt: 1, last: false };
  const words =
    attempt === 1
      ? `Checking in on your ${input.service} quote (${price}). It's open until ${input.validUntil}: {link} If you have a question about what's included, reply here and I'll answer it.`
      : last
        ? `No worries if the timing isn't right. Your ${input.service} quote (${price}) stays open until ${input.validUntil}: {link} Reply whenever you're ready. I won't keep reminding you.`
        : `About your ${input.service} quote (${price}): did you go with someone else, or is it just not a good time? Either is fine. It's open until ${input.validUntil}: {link}`;
  return `${opener(name, voice)}${words}${closer(voice)}`;
}

/** A quote reminder's details, by merge field. A record with no first name to greet by leaves it to the fallback. */
export function quoteReminderValues(name: string, voice: Pick<Voice, "company">, input: { service: string; totalCents: number; validUntil: string }): MergeValues {
  return { "{first_name}": knownFirstName(name), "{service}": input.service, "{price}": formatCents(input.totalCents), "{valid_until}": input.validUntil, "{company}": voice.company };
}

/**
 * A quote reminder in the owner's published wording (Selestial Workflows › "Follow up a sent quote", the
 * communication designer), with the voice's signature after it as for every Sales message. `written` is what AI
 * wrote and code accepted. Standard wording, and "Write from instructions" without AI's words, are Sales' own words.
 * The price, the service and the date are the quote's own: AI never types them.
 */
export function designedQuoteReminder(
  name: string,
  voice: Voice,
  input: { service: string; totalCents: number; validUntil: string; turn?: Attempt },
  design: MessageDesign | undefined,
  written?: { line?: string | null; body?: string | null },
): { subject: string; body: string; fallback: boolean } {
  const clean = cleanDesign(design);
  if (clean.mode === "standard") return { subject: `Your quote from ${voice.company}`, body: quoteReminder(name, voice, input), fallback: false };
  const words = compose(clean, QUOTE_REMINDER_SPEC, quoteReminderValues(name, voice, input), written);
  const body = clean.mode === "instructions" && words.fallback ? quoteReminder(name, voice, input) : `${words.body}${closer(voice)}`;
  return { subject: words.subject, body, fallback: words.fallback };
}

export function requestedDateMessage(name: string, voice: Voice, input: { service: string | null }): string {
  return `${opener(name, voice)}You asked us to check back about ${input.service ?? "your cleaning request"} around now. Would you like me to pick it back up? If plans changed, just say so and I'll close it out.${closer(voice)}`;
}

/** What still stands between an accepted quote and a confirmed booking, in the customer's terms. */
export function bookingStepsMessage(name: string, voice: Voice, steps: string[]): string {
  const list = steps.length === 1 ? steps[0] : steps.map((step, index) => `${index + 1}) ${step}`).join(" ");
  return `${opener(name, voice)}Thanks for accepting your quote. Before we can confirm your booking: ${list} You can do this on your quote page: {link} Your time is not confirmed until then.${closer(voice)}`;
}

/** The quote is accepted and a time is held; what still comes before the booking is confirmed. */
export function bookingHeldMessage(name: string, voice: Voice, input: { when: string; depositCents: number | null; agreement: boolean }): string {
  const steps: string[] = [];
  if (input.depositCents) steps.push(`a secure link to pay the ${formatCents(input.depositCents)} deposit`);
  if (input.agreement) steps.push("the service agreement to sign");
  const next = steps.length ? ` Next you'll get ${steps.join(" and ")}. Your booking is confirmed once that's done.` : " We'll confirm it shortly.";
  return `${opener(name, voice)}Thanks for accepting your quote. We're holding ${input.when} for you.${next}${closer(voice)}`;
}

/** The booking is confirmed: a job exists. It never says a cleaner is confirmed, because that is Dispatch's to say. */
export function bookingConfirmedMessage(name: string, voice: Voice, input: { service: string; when: string; where: string | null }): string {
  return `${opener(name, voice)}You're booked: ${input.service} on ${input.when}${input.where ? ` at ${input.where}` : ""}. Anything we should know about pets, parking or getting in? If your plans change, just reply here.${closer(voice)}`;
}

const NUMBERS = /\$?\d[\d,]*(?:\.\d+)?%?/g;
const PROMISES = /\b(guarantee[sd]?|discount(ed|s)?|% ?off|free|complimentary|promo(tion)?|coupon|special offer|limited time|only \d+ (spots?|slots?) left|confirmed (crew|cleaner|team)|your cleaner (is|will be)|we (have|do have) (availability|an opening)|available (on|at|this|next)|refund|insured|bonded|background[- ]checked|licensed)\b/gi;

const tokens = (value: string, pattern: RegExp) => new Set((value.match(pattern) ?? []).map((token) => token.toLowerCase().replace(/,/g, "")));

/**
 * A rewording is kept only if it says what the draft says and nothing it did not: every number in one is in the other
 * (the price, the deposit, the date), the link placeholder is where it was (once, or not at all), it carries no address
 * of its own, it makes no promise the draft did not make, and it is signed the same. It introduces the sender exactly
 * where the draft does, and never as a person or by a role (`goesBy`: the name or names of the business). Anything else and the
 * draft goes out as written.
 */
export function acceptWording(draft: string, candidate: string | null, channel: "sms" | "email", goesBy: string | readonly string[]): string | null {
  const names = typeof goesBy === "string" ? [goesBy] : goesBy;
  if (!candidate) return null;
  const text = candidate.trim();
  if (text.length < 10 || text.length > (channel === "sms" ? 640 : 2400)) return null;
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co)\b/i.test(text)) return null;
  const links = (value: string) => (value.match(/\{link\}/g) ?? []).length;
  if (links(text) !== links(draft)) return null;
  const allowed = tokens(draft, NUMBERS);
  const kept = tokens(text, NUMBERS);
  for (const number of kept) if (!allowed.has(number)) return null;
  for (const number of allowed) if (!kept.has(number)) return null;
  const promised = tokens(draft, PROMISES);
  for (const promise of tokens(text, PROMISES)) if (!promised.has(promise)) return null;
  // A message that says which company is writing must still say it, by that name.
  if (names.some((name) => name && draft.includes(name)) && !names.some((name) => name && text.includes(name))) return null;
  // A text that opted the person in to stopping must still say so.
  if (/Reply STOP/i.test(draft) && !/Reply STOP/i.test(text)) return null;
  // The signature is the line the draft ends with (`closer`).
  const signed = draft.includes("\n") ? draft.slice(draft.lastIndexOf("\n") + 1).trim() : "";
  if (signed && !text.endsWith(signed)) return null;
  // A style the draft itself has (its numbered steps) is not the rewording's fault.
  if (styleProblem(text, channel) && !styleProblem(draft, channel)) return null;
  const introduced = introducesSender(draft, names);
  if (/'s assistant\./.test(draft) && !/\bassistant\b/i.test(text)) return null;
  if (voiceProblem(text, { names, approved: draft, askedIfAutomated: draft.includes("automated assistant"), ...(introduced ? {} : { thread: "active" as const }) })) return null;
  return text;
}

/** Words for the owner: how one requirement reads once answered or still open. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
