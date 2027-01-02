/**
 * What a run may not do, on top of everything the gate already checks (docs/agents/collaboration.md, "Limits"). Two kinds,
 * both decided by the server and carried on the run and its conversation, never by what a prompt or another agent says:
 *
 *   read only     a run answering a consultation. It looks things up and replies; every other tool is refused, whether it
 *                 is its own, borrowed, wrapped in another tool, or an internal write that names no catalog action.
 *   restrictions  what the person said not to do ("don't contact the customer or book anything yet"). Read from their own
 *                 words, and kept through every question, retry and continuation until their own words lift it.
 *
 * Under a restriction only look-ups, drafts and the record keeping below are open: a short list of what may happen is
 * safer than a list of everything that could reach a customer or take a slot.
 */
import type { Risk } from "../runtime/schema";
import { RESTRICTIONS, type Restriction } from "./schema";

export const RESTRICTION_WORDS: Record<Restriction, { short: string; refused: string; instruction: string }> = {
  no_contact: { short: "No contact yet", refused: "The person said not to contact anyone about this yet, so nothing is sent.", instruction: "Don't contact the customer or anyone else outside the company." },
  no_booking: { short: "No booking yet", refused: "The person said not to book anything yet, so nothing is booked, held, offered or assigned.", instruction: "Don't book, hold, offer or assign anything." },
};

/** The replies a consultation needs. ask_agent is held to another consultation (tools/workspace.ts). */
export const REPLY_TOOLS: ReadonlySet<string> = new Set(["reply_to_agent", "request_clarification", "ask_agent"]);

/** Internal record keeping that reaches nobody and takes no slot, open under a person's restriction. */
const SAFE_WRITES: ReadonlySet<string> = new Set([...REPLY_TOOLS, "remember", "notify_owner", "prepare_draft", "prepare_quote", "follow_up_later", "share_context", "subscribe_to_event", "cancel_subscription", "submit_assessment_section"]);
/** The one app action that isn't a draft but only writes to the company's own task list. */
const SAFE_APP_ACTIONS: ReadonlySet<string> = new Set(["create_task"]);

type Ceiling = { readOnly?: boolean; restrictions?: readonly Restriction[] };
type Called = { name: string; risk: Risk };

export const READ_ONLY_WHY = "Another agent asked you a question, so you may look things up and reply, and nothing else. Say in your reply what you would do instead.";

/**
 * Why this run may not use this tool, or null. `tool` is the tool that would really run (use_agent_tool already opened);
 * `appAction` is the action inside use_app_action, with whether it only drafts.
 */
export function ceilingReason(run: Ceiling, tool: Called, appAction?: { name: string; draft: boolean }): string | null {
  if (run.readOnly && tool.risk !== "read" && !REPLY_TOOLS.has(tool.name)) return READ_ONLY_WHY;
  const limits = run.restrictions ?? [];
  if (!limits.length || tool.risk === "read" || SAFE_WRITES.has(tool.name)) return null;
  if (tool.name === "use_app_action" && appAction && (appAction.draft || SAFE_APP_ACTIONS.has(appAction.name))) return null;
  // A send breaks "don't contact"; anything else that changes the outside world breaks "don't book".
  const broken = tool.risk === "external_send" && limits.includes("no_contact") ? "no_contact" : (limits.find((limit) => limit === "no_booking") ?? limits[0]);
  return RESTRICTION_WORDS[broken].refused;
}

// ── What a person's words forbid ─────────────────────────────────────────────────────────────────
//
// A limit is a hard stop on the whole chat, so it is set only by a plain instruction: the forbidden thing right after the
// "don't", with nothing that narrows it. "Don't forget to text Sam", "don't call before 9" and "don't assign Maria" name no
// limit here. The agent still reads them, and approvals still apply.

type Kind = Restriction;
const KINDS: readonly Kind[] = ["no_contact", "no_booking"];

const VERB: Record<Kind, RegExp> = {
  no_contact: /^(?:contact(?:ing|ed)?|text(?:ing|ed)?|e-?mail(?:ing|ed)?|call(?:ing|ed)?(?!\s+(?:it|this|that)\s+(?:a|an|the|off)\b)|messag(?:e|ing|ed)|reach(?:ing)?\s+out|notify(?:ing)?|notified|tell(?:ing)?|send(?:ing)?|reply(?:ing)?)\b/i,
  no_booking: /^(?:(?:re)?book(?:ing|ed)?|(?:re)?schedul(?:e|ing|ed)|reserv(?:e|ing|ed|ation)|commit(?:ting)?|assign(?:ing|ed)?|hold(?:ing)?\s+(?:a|the|any|that|this)\s+(?:slot|time|spot|place|date|day|visit)|offer(?:ing)?\s+(?:(?:it|them)\b|(?:a|the|any|this|that)\s+(?:visit|job|shift|slot|time|date|day)))\b/i,
};
/** "Don't", as people type it, and the words that work the same way. */
const NOT = /(?:\bdo\s*n[o'’]?t\b|\bdon.?t\b|\bdo not\b|\bnever\b|\bwithout\b|\bhold(?:ing)? off(?:\s+(?:on|with))?\b|\bno need to\b|\bavoid\b|\blet'?s not\b|\bstop(?=\s+\w+ing\b)|\brather (?:you|we) didn.?t\b|\b(?:asked|told|said|want|wants|prefer|prefers|like|please)\s+(?:\w+\s+){0,2}(?:not to|to not)\b)/gi;
/** Who it is said about, when it isn't an instruction: "they don't text back". */
const SUBJECT = /\b(?:they|she|he|we|i|who|customers|clients|cleaners|people|folks)\s*$/i;
/** Between the "don't" and what is forbidden, without changing it: "don't actually send", "I don't want you to text". */
const FILLER = /^(?:please|actually|ever|even|yet|just|go ahead and|go and|start|try(?:ing)? to|bother(?:\s+(?:with|to))?|let\s+(?:anyone|anybody|them|her|him)|be|the|any)\s+/i;
const WISH = /^(?:want|need|think|have)\s+(?:(?:you|anyone|anybody|us|them|her|him|it|we|i)\s+)?(?:to\s+|should\s+)?(?:be\s+)?/i;
/** Where what was forbidden ends. */
const ENDS = /[.;!?\n]|\b(?:but|instead|just|so|then|because|since|please)\b/i;
/** For now, or until someone says so: a limit, whatever else is named. */
const HOLDS = /\b(?:yet|for now|right now|at all|today|tonight|until|till|before\s+(?:i|we|you)|without\s+(?:asking|checking|telling|approval|permission|my|me))\b/i;
/** All of it, named as nothing in particular: "don't do anything yet". */
const ANYTHING = /^(?:do\s+(?:anything|it|this|that)|act|proceed|go ahead|start)\b(?!\s+and\b)/i;
/** Only part of it: a time, a condition, a way or a subject. Not a limit on all of it. */
const NARROWS = /\b(?:before|after|on|at|during|between|unless|if|when|while|with|without|first|else|twice|mornings?|afternoons?|evenings?|nights?|weekends?|back to back|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|tomorrow|early|late|for\s+(?:\w+day|less|more|under|over)|about\s+(?!(?:this|it|that|any of)\b))\b/i;
/** What isn't to be said, not that nothing is: "don't tell her the price". */
const TOPIC = /^(?:tell(?:ing)?|text(?:ing)?|e-?mail(?:ing)?|messag(?:e|ing)|call(?:ing)?)\s+(?:her|him|them|it|the\s+\w+|[a-z]+)\s+(?:the|that|about\s+(?!(?:this|it|that)\b)|how|why|what|we|our|a|an)\b/i;
/** Another way to reach them is fine, so contact isn't off. */
const OTHER_WAY = /\bprefers?\s+(?:a\s+)?(?:texts?|calls?|e-?mails?|messages?)\b|\b(?:texts?|emails?|calls?|messages?)\s+(?:is|are|only|works?)\b/i;

/** What a plain instruction may start with. */
const LEAD = /^(?:(?:yes|yeah|yep|ok(?:ay)?|sure|great|good|perfect|fine|thanks|thank you|now|then|and|also|just|only|instead|please|kindly|go ahead and|go and|you can|you may|you should|let'?s|(?:can|could|will|would) you)\b[\s,]*)+/i;
/** Said to the person themselves or to another agent, which reaches nobody outside. */
const INSIDE = /^\S+(?:\s+out)?\s+(?:to\s+)?(?:me|us|sales|dispatch|recruiter|care|quality|retention|marketing|finance|selestial)\b|\bto\s+(?:me|us)\b/i;
/** It takes something: "text her", "book Friday", "send the quote". "Email looks good" is no instruction. */
const TAKES = /^\S+(?:\s+out)?\s+(?:to\s+)?(?!(?:is|are|was|were|looks?|seems?|should|would|could|can|has|had|went|and|or|but|yet|still)\b)\w+/i;

const clauses = (sentence: string) => sentence.split(/[,;]|\b(?:but|so|then|instead|because|since)\b|(?<!\bgo\s)(?<!\bgo ahead\s)\band\b(?=\s+(?:please\s+)?(?:text|e-?mail|call|message|send|book|schedule|assign|tell|contact|confirm)\b)/i);
const sentences = (text: string) => text.split(/(?<=[.!?\n])\s*/);
/** What `after` says before its sentence, or its half of one, ends. */
function firstPart(after: string): string {
  const end = after.search(/[.;!?\n]/);
  return end === -1 ? after : after.slice(0, end);
}

/** Whether these words plainly tell someone to do it. A question about it doesn't, a polite request does. */
function told(text: string, kind: Kind): boolean {
  for (const sentence of sentences(text)) {
    if (sentence.trim().endsWith("?") && !/\b(?:can|could|will|would) you\b/i.test(sentence)) continue;
    for (const clause of clauses(sentence)) {
      // What follows a "don't" in the same clause is what isn't to happen.
      if (new RegExp(NOT.source, "i").test(clause)) continue;
      const rest = clause.trim().replace(LEAD, "").replace(/^please\s+/i, "");
      const said = kind === "no_booking" ? /^(?:confirm)\s+(?:it|them|the|this|that)\b/i.test(rest) || VERB.no_booking.test(rest) : VERB.no_contact.test(rest);
      if (said && !/^\w+(?:ing|ed)\b/i.test(rest) && !INSIDE.test(rest) && TAKES.test(rest)) return true;
    }
  }
  return false;
}

/** What one "don't" forbids: the first thing named right after it, and what is listed with it ("text, call or email her"). */
function forbidden(after: string): Set<Kind> {
  const found = new Set<Kind>();
  let rest = after.trimStart();
  if (ANYTHING.test(rest) && HOLDS.test(firstPart(after))) return new Set(KINDS);
  const thought = /^think\b/i.test(rest);
  rest = rest.replace(WISH, "");
  // "I don't think we contacted her" is what they believe happened.
  if (thought && /^\w+ed\b/i.test(rest)) return found;
  for (let i = 0; i < 4 && FILLER.test(rest); i++) rest = rest.replace(FILLER, "");
  const first = KINDS.find((kind) => VERB[kind].test(rest));
  if (!first) return found;
  const end = rest.search(ENDS);
  const all = end === -1 ? rest : rest.slice(0, end);
  // A comma ends it unless it is a list: "don't call, text or email her" against "don't text her, she's at work".
  const parts = all.split(/,\s*/);
  const held = HOLDS.test(all);
  const list = parts.length > 1 && /^(?:or|nor|and)\b|\b(?:or|nor)\b/i.test(parts[parts.length - 1]!);
  for (const [at, part] of (list ? parts : parts.slice(0, 1)).entries()) {
    for (const [nth, item] of part.split(/\b(?:or|nor|and)\b/i).entries()) {
      const words = item.trim().replace(/^(?:to|on)\s+/i, "");
      const kind = KINDS.find((one) => VERB[one].test(words));
      if (!kind) continue;
      const untilThen = list || nth > 0 || part.includes(" or ") ? held : HOLDS.test(words);
      if (!untilThen && (NARROWS.test(words) || TOPIC.test(words) || /^assign(?:ing)?\s+(?!(?:it|them|anyone|anybody|this|that|the|a|any)\b)\w+/i.test(words))) continue;
      if (at === 0 || list) found.add(kind);
    }
  }
  return found;
}

/** The limits a person's own words set. Pure. */
export function restrictionsIn(text: string): Restriction[] {
  const found = new Set<Restriction>();
  // The sentence being read and the last "instead" in it, kept from one "don't" to the next. Looking for them from the
  // start each time made a message of nothing but "don't" take time by the square of its length.
  let read = 0;
  let began = 0;
  let ends = -1;
  let instead = -1;
  for (const match of text.matchAll(NOT)) {
    const from = match.index + match[0].length;
    if (from > ends) {
      const part = firstPart(text.slice(from));
      ends = from + part.length;
      const last = [...part.matchAll(/\binstead\b/gi)].at(-1);
      instead = last ? from + last.index : -1;
    }
    // What ends a sentence right against the "don't" ends the one it is in, as sentences() has it.
    const since = text.slice(read, Math.max(read, match.index - 1));
    began = Math.max(began, ...[".", "!", "?", "\n"].map((mark) => read + since.lastIndexOf(mark) + 1).filter((at) => at > read));
    read += since.length;
    const before = text.slice(0, match.index);
    const after = text.slice(from);
    const word = match[0].toLowerCase();
    const sentence = text.slice(began, match.index);
    // "Don't send it without calling" asks for the call, and "don't stop texting" for the texts.
    if (word === "without" && new RegExp(NOT.source, "i").test(sentence)) continue;
    if (word === "stop" && /(?:n[o'’]?t|never)\s*$/i.test(before)) continue;
    // They were asked not to be contacted, whoever says so.
    if (/^\s*(?:want|like|wish)\s+(?:to be|being)\s+(?:contacted|texted|called|e-?mailed|messaged)\b/i.test(after)) found.add("no_contact");
    // "They don't text back" is about them. Only "don't" and "never" take a subject.
    if (/^(?:do|never)/.test(word) && SUBJECT.test(before.trimEnd().slice(-20)) && !(/\b(?:we|i)\s*$/i.test(before) && WISH.test(after.trimStart()))) continue;
    if (instead >= from) continue;
    // "If she doesn't confirm, don't book it" depends on something: not a limit unless it also says until when.
    if (/^\s*(?:and\s+|but\s+)?(?:if|unless|when|whenever|once)\b/i.test(sentence) && !HOLDS.test(text.slice(from, ends))) continue;
    // "Hold off" alone, or for now: from all of it.
    if (word.startsWith("hold") && /^\s*(?:$|[.,;!?\n]|(?:please\s+)?(?:for now|until|till|for a (?:bit|while)|a (?:bit|while))\b)/i.test(after)) for (const kind of KINDS) found.add(kind);
    for (const kind of forbidden(after)) found.add(kind);
  }
  // The same message also asks for one: it isn't off altogether.
  return RESTRICTIONS.filter((limit) => found.has(limit) && !told(text, limit) && !(limit === "no_contact" && OTHER_WAY.test(text)));
}

const YES_WORD = String.raw`(?:yes|yeah|yep|yup|ok(?:ay)?|sure|great|perfect|sounds good|absolutely|definitely|please do|do (?:it|that|so)|go (?:ahead|for it)|that works|approved?|confirmed)`;
/** Nothing but a yes. What separates the words is matched one way only, so a long run of them is read as fast as a short one. */
const YES = new RegExp(String.raw`^\s*${YES_WORD}\b(?:[\s,.!]+(?:${YES_WORD}|please|thanks|thank you|now)\b)*[\s,.!]*$`, "i");
const NAMES: Record<Kind, RegExp> = {
  no_contact: /\b(?:contact|text|e-?mail|call|messag|reach(?:ing)? out|notify|send|sent|tell)/i,
  no_booking: /\b(?:book|schedul|reserv|assign|hold (?:the|a|that)|offer (?:it|the visit))/i,
};
/** What a bare "yes" answers: the question the agent ended with, or, when it asked none, the last thing it said. */
function askedAbout(words: string): string {
  const all = sentences(words).filter((sentence) => sentence.trim());
  return all.findLast((sentence) => sentence.trim().endsWith("?")) ?? all.slice(-2).join(" ");
}

/**
 * The earlier limits a person's new words lift: an instruction to do it, or a plain "yes, do it" to an agent that has just
 * said what it is held from (`lastWords`). Never a question, and never while the same words forbid it.
 */
export function liftedBy(text: string, earlier: readonly Restriction[], lastWords = ""): Restriction[] {
  const again = restrictionsIn(text);
  const yes = YES.test(text) && lastWords ? askedAbout(lastWords) : "";
  return earlier.filter((limit) => !again.includes(limit) && (told(text, limit) || (yes !== "" && NAMES[limit].test(yes))));
}

/** What holds after a person's new words: what held before and wasn't lifted, and what they add now. */
export function restrictionsAfter(text: string, earlier: readonly Restriction[], lastWords = ""): Restriction[] {
  const lifted = liftedBy(text, earlier, lastWords);
  const now = new Set<Restriction>([...earlier.filter((limit) => !lifted.includes(limit)), ...restrictionsIn(text)]);
  return RESTRICTIONS.filter((limit) => now.has(limit));
}

export function joinRestrictions(...lists: (readonly Restriction[] | undefined)[]): Restriction[] {
  const all = new Set(lists.flatMap((list) => list ?? []));
  return RESTRICTIONS.filter((limit) => all.has(limit));
}
