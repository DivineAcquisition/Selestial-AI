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

const NOT = String.raw`(?:do\s*n[o']?t|don.?t|do not|never|without|hold off(?: on)?|not yet|no need to|please avoid|avoid)`;
const CONTACT = /\b(contact\w*|text(?:ing)?|emails?|emailing|call(?:ing)?|messag\w*|reach(?:ing)? out|notify\w*|tell(?:ing)?|send(?:ing)?|reply(?:ing)?)\b/i;
const BOOK = /\b(book\w*|schedul(?:e|ing)|reserv\w*|hold(?:ing)? (?:a|the|any|that)\b|commit\w*|assign\w*|offer(?:ing)? (?:it|the|a|any))\b/i;
/** Where an instruction ends: "Don't text Sam, but call her" is about the text only. */
const CLAUSE = /[.;!?\n]|\bbut\b|\binstead\b|\bjust\b|,\s*(?:only|then)\b/i;

function clausesAfter(text: string): { before: string; after: string }[] {
  const out: { before: string; after: string }[] = [];
  const re = new RegExp(NOT, "gi");
  for (let match = re.exec(text); match; match = re.exec(text)) {
    const rest = text.slice(match.index + match[0].length);
    const end = rest.search(CLAUSE);
    // "Don't text Sam, email her instead" chooses a channel; it doesn't forbid contact.
    const sentence = rest.split(/[.;!?\n]/)[0];
    if (/\binstead\b/i.test(sentence)) continue;
    out.push({ before: text.slice(0, match.index), after: end === -1 ? rest : rest.slice(0, end) });
  }
  return out;
}

/** The limits a person's own words set. Pure. */
export function restrictionsIn(text: string): Restriction[] {
  const found = new Set<Restriction>();
  for (const { after } of clausesAfter(text)) {
    if (CONTACT.test(after)) found.add("no_contact");
    if (BOOK.test(after)) found.add("no_booking");
  }
  return RESTRICTIONS.filter((limit) => found.has(limit));
}

/** Plain go-aheads: "book it", "go ahead and text her", "send them the proposal". A question lifts nothing. */
const GO = {
  no_contact: /\b(?:go ahead and|please|you can|you may|ok(?:ay)?,?\s*(?:to)?|now)?\s*\b(?:contact|text|email|call|message|reach out to|send)\b\s+(?:it|them|her|him|the|my|a|this|that)\b/i,
  no_booking: /\b(?:go ahead and|please|you can|you may|ok(?:ay)?,?\s*(?:to)?|now)?\s*\b(?:book|schedule|reserve|confirm)\b\s+(?:it|them|her|him|the|this|that|all)\b/i,
} as const;

/** The earlier limits a person's new words lift. Only an instruction does: never a question, and never while the same words forbid it. */
export function liftedBy(text: string, earlier: readonly Restriction[]): Restriction[] {
  const again = restrictionsIn(text);
  const told = text
    .split(/(?<=[.!?\n])\s*/)
    .filter((sentence) => !sentence.trim().endsWith("?") && !new RegExp(NOT, "i").test(sentence))
    .join(" ");
  return earlier.filter((limit) => !again.includes(limit) && GO[limit].test(told));
}

/** What holds after a person's new words: what held before and wasn't lifted, and what they add now. */
export function restrictionsAfter(text: string, earlier: readonly Restriction[]): Restriction[] {
  const lifted = liftedBy(text, earlier);
  const now = new Set<Restriction>([...earlier.filter((limit) => !lifted.includes(limit)), ...restrictionsIn(text)]);
  return RESTRICTIONS.filter((limit) => now.has(limit));
}

export function joinRestrictions(...lists: (readonly Restriction[] | undefined)[]): Restriction[] {
  const all = new Set(lists.flatMap((list) => list ?? []));
  return RESTRICTIONS.filter((limit) => all.has(limit));
}
