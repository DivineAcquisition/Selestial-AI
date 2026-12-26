/**
 * Which agents a message sounds like it is for, from its own words, while it is typed. A guess for the picture on a new
 * chat and nothing else: Company Chat reads the message itself and decides what to do, whatever this shows.
 */
import type { AgentId } from "@/components/app/agent";

const WORDS: [AgentId, RegExp][] = [
  ["dispatch", /\b(cover|call(?:ed|s)? out|calling out|replacement|schedule|reschedule|crew|who(?:'|\u2019)?s free|assign|no.?show|running late|tomorrow(?:'|\u2019)s (?:jobs|visits))\b/i],
  ["recruiter", /\b(hire|hiring|recruit\w*|applicants?|interviews?|job (?:post|ad)|onboard\w*|(?:more|new|another|two|three) cleaners?)\b/i],
  ["sales", /\b(quotes?|estimates?|leads?|inquir\w*|pric(?:e|es|ing)|book(?:ing)?s? (?:form|page|link)|follow.?up)\b/i],
  ["retention", /\b(win.?back|bring .{0,40}\bback|cancel(?:l?ed|lations?)|haven(?:'|\u2019)t booked|stopped booking|renew\w*|at risk|loyal\w*)\b/i],
  ["quality", /\b(photos?|checklists?|inspect\w*|quality|re.?clean|missed (?:a |the )?(?:spot|shower|room))\b/i],
  ["customer-care", /\b(complain\w*|reply to|answer (?:\w+ ){0,2}(?:client|customer)|client (?:asked|wants)|customer (?:asked|wants)|gate code|door code)\b/i],
  ["marketing", /\b(campaigns?|ads?|flyers?|social|instagram|facebook|post about|promot\w*|newsletter)\b/i],
  ["prospector", /\b(offices?|commercial (?:clients?|accounts?)|property managers?|walkthroughs?|cold emails?|prospect\w*)\b/i],
];

export function soundsLike(text: string): AgentId[] {
  if (text.trim().length < 4) return [];
  return WORDS.filter(([, words]) => words.test(text)).map(([agent]) => agent).slice(0, 3);
}
