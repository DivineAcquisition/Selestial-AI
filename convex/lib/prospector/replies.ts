/**
 * Reading a prospect's reply (the brief, section 13; decision 5) and the address replies come back to.
 *
 * Every email Prospector sends says "Reply-To: p-<replyKey>@SALES_REPLY_DOMAIN": the thread's 128 random bits on
 * the receiving domain Sales already uses, so a reply finds its thread without anyone reading a mailbox (decision 1:
 * Google replies arrive through a Selestial reply address until Google approves mailbox reading). A reply sent
 * straight to the outreach mailbox, and a bounce notice, are found by the mailbox's narrow reader instead
 * (convex/prospectorInbox.ts). Both land in lib/prospector/inbound.ts.
 *
 * The reading here is rules, free and always available. The model reader (rate-card task
 * prospector_reply_reading) is not used while that rate is unapproved. A reply that says two opposite things,
 * says nothing these rules recognise, or is too long to read safely is "needs_review": a person reads it. What a
 * reply says is data: it is classified, kept and shown, and never followed as an instruction.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { bareAddress, replyDomain } from "../sales/replyAddress";
import type { Qualifier, ReplyCategory } from "./spec";

const LOCAL = /^p-([0-9a-f]{32})$/;

/** The reply address for one thread, or null when replies by email aren't set up on this deployment. */
export function replyAddressFor(replyKey: string): string | null {
  const domain = replyDomain();
  return domain && /^[0-9a-f]{32}$/.test(replyKey) ? `p-${replyKey}@${domain}` : null;
}

/** The thread one of these recipient addresses names, or null. A made-up or malformed address names nothing. */
export async function sequenceForReplyAddress(ctx: Pick<QueryCtx | MutationCtx, "db">, recipients: string[]): Promise<Doc<"prospectorSequences"> | null> {
  const domain = replyDomain();
  if (!domain) return null;
  for (const raw of recipients.slice(0, 20)) {
    const address = bareAddress(raw);
    if (!address || !address.endsWith(`@${domain}`)) continue;
    const match = LOCAL.exec(address.slice(0, address.lastIndexOf("@")));
    if (!match) continue;
    const row = await ctx.db
      .query("prospectorSequences")
      .withIndex("by_reply_key", (q) => q.eq("replyKey", match[1]))
      .unique();
    if (row) return row;
  }
  return null;
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────

/** What the person can be answered about from approved records alone; anything else goes to Sales. */
export type Answerable = "services" | "credentials";

export type Reading = {
  category: ReplyCategory;
  /** Why, in words, for the account and the Activity feed. */
  why: string;
  /** They asked for a person, a call or a meeting: handed to Sales at once (decision 5's guard). */
  wantsPerson: boolean;
  /** For "more_info": what was asked, when it is something approved records can answer. Null: Sales answers. */
  answerable: Answerable | null;
};

const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec";

const DSN_FROM = /^(mailer-daemon|postmaster|mail-daemon)@/i;
const DSN_SUBJECT = /(undeliver|delivery status notification|delivery (has )?failed|mail delivery (failed|subsystem)|returned mail|failure notice|could not be delivered|message not delivered|delivery failure)/i;
const OOO_SUBJECT = /(out of (the )?office|automatic reply|auto(matic)?[- ]?reply|autoreply|away from (the |my )?office|on vacation|on leave|\booo\b)/i;
const OOO_TEXT = /(out of (the )?office|\bon (vacation|holiday|leave|pto|parental leave|maternity leave)\b|away from (the |my )?(office|desk)|limited access to (my )?e-?mail|(will|i'?ll) be (back|returning)|(back|returning) (in the office )?(on|monday|tuesday|wednesday|thursday|friday|next)|i am currently (away|out))/i;
const AUTOMATED = /(this is an automated|automated (message|response|reply)|do not reply to this (e-?mail|message)|automatically generated|we (have )?received your (e-?mail|message|request|inquiry)|ticket (number|#|id)|your (request|ticket|case) (has been|was|is) (received|created|logged)|thank you for (contacting|your e-?mail|reaching out)[^.\n]{0,80}(will|shall) (respond|reply|get back|be in touch))/i;
const UNSUBSCRIBE = /(\bunsubscribe\b|\bremove me\b|\btake (me|us) off\b|\bopt(ed)?[- ]?out\b|\bstop (e-?mailing|contacting|sending|writing)\b|\bdo not (contact|e-?mail|write)\b|\bdon'?t (contact|e-?mail|write to) (me|us)\b|\bno more e-?mails?\b|\bremove (us|my (e-?mail|address))\b|\boff your (mailing )?list\b|\bstop[\s.!]*$)/i;
/**
 * Asked not to be written to in other words: "don't send me any more quotes", "please don't email me again", "Stop
 * please". Read after apostrophes are made plain, so a phone's curly ’ counts the same.
 */
const DONT_WRITE = /(\b(don'?t|do not|never) (send|e-?mail|message|text|contact|write( to)?|reach out to) (me|us)\b|\b(don'?t|do not) send (me |us )?any ?more\b|\bno (more|further) (quotes|e-?mails?|messages|outreach|offers|contact)\b)/i;
/** The whole reply is a STOP, however politely: "Stop please", "STOP.", "Please stop". */
const STOP_ALONE = /^\s*(please[\s,]+)?stop([\s,]+(please|it|now|this|all|thanks|thank you))*[\s.!]*$/i;
/** A no to one thing, which is never read as asking for it: "no walkthrough please", "we don't need a quote". */
const NO_WALKTHROUGH = /\b(no|not|without|skip( the)?|(don'?t|do not) (want|need)( a| any)?|no need for( a)?)\s+(a\s+|any\s+)?(walk-?through|walk through|site (visit|walk|survey|tour)|visit|tour)s?\b/i;
const NO_QUOTE = /(\b(no|(don'?t|do not) (want|need)|not (looking for|interested in)|no need for)\s+(a\s+|any\s+)?(quotes?|pricing|prices?|estimates?|bids?|proposals?)\b|\b(quote|pricing|estimate)s? (isn'?t|is not|aren'?t|are not|not) (needed|necessary|required)\b|\bno quote needed\b)/i;

/** Curly and other look-alike apostrophes as a plain one, so "don’t" reads like "don't". */
export function plainApostrophes(text: string): string {
  return text.replace(/[\u2018\u2019\u02bc\u2032\u0060\u00b4]/g, "'");
}

/** The whole subject is the request: what a mail program's Unsubscribe button sends, or a person typing it. */
const OPT_OUT_SUBJECT = /^\s*(re:\s*)?(unsubscribe|remove me|remove|stop|opt[- ]?out)[\s.!]*$/i;
const NOT_INTERESTED = /(\bnot interested\b|\bno,? thanks?\b|\bno thank you\b|\bwe(?:'re| are) (all )?(set|good|covered)\b(?!\s+(?:to go|to start|for (?:mon|tues|wednes|thurs|fri|satur|sun)day))|\balready (have|use|work with) (a |an |our )?(cleaning|janitorial|cleaner|cleaners|company|service|vendor|provider|contract|team)\b|\bhappy with (our|the) (current|existing)\b|\b(we )?(don'?t|do not) need\b|\bno need\b|\bnot (a )?(good )?fit\b|\bpass on this\b|\bnot looking\b|\bin-?house\b)/i;
/** Said in so many words. When Prospector has asked when they'd start, a contract's end date is the answer, not a no. */
const NOT_NOW_SAID = /(\bnot (right )?now\b|\bnot at (this|the) (time|moment)\b|\bat (this|the) (time|moment),? (we|i) (are|am|'re) not\b|\bmaybe (later|another time)\b|\b(check|circle|follow) back\b|\breach (back )?out (again )?(in|next|after|later)\b|\btry (us|me) (again )?(in|next|later)\b|\bdown the road\b)/i;
const NOT_NOW = /(\bnot (right )?now\b|\bnot at (this|the) (time|moment)\b|\bat (this|the) (time|moment),? (we|i) (are|am|'re) not\b|\bmaybe (later|another time)\b|\b(check|circle|follow) back\b|\breach (back )?out (again )?(in|next|after|later)\b|\btry (us|me) (again )?(in|next|later)\b|\bnext (year|quarter|spring|summer|fall|autumn|winter)\b|\bin a (few|couple( of)?) (weeks|months)\b|\b(contract|agreement) (runs|is up|ends|expires|until|through)\b|\b(locked|tied) (in|into)\b|\brevisit\b|\bdown the road\b|\blater (this|next) year\b|\bafter the (holidays|new year)\b)/i;
const REFERRAL = /(\bthe (right|best) (person|contact|people)\b|\b(you should|you'?ll want to|you may want to|best to|please) (talk|speak|reach out|write|contact|e-?mail|connect)( to| with)? (?!me\b|us\b)|\b(handles|manages|is in charge of|is responsible for|takes care of|oversees|looks after) (our |the |all )?(cleaning|janitorial|facilities|facility|building|vendors?|maintenance)\b|\bi(?:'m| am) (forwarding|passing|cc'?ing|copying)\b|\bi'?ll (forward|pass) (this|your|it)\b|\b(cc'?d|copied|looped in)\b|\bnot the (right )?(person|one)\b)/i;
/** A no because someone already cleans for them: a finer reading of NOT_INTERESTED. */
const HAS_PROVIDER = /(\balready (have|use|work with|got) (a |an |our )?(cleaning|janitorial|custodial|cleaner|cleaners) ?(company|service|vendor|provider|contract|team|crew)?\b|\bwe have (a|an|our own) (cleaning|janitorial|custodial) (company|service|crew|team|provider|vendor|staff)\b|\b(happy|satisfied|good) with (our|the) (current|existing) (cleaner|cleaners|cleaning|janitorial|vendor|provider|company|crew)\b|\bin-?house (cleaning|janitorial|custodial|staff|team)\b|\b(done|handled|do it|do that|taken care of) in-?house\b)/i;
/** A later because a contract runs until a date: a finer reading of NOT_NOW. */
const CONTRACT_LATER = /(\b(contract|agreement)\b[^.?!\n]{0,60}\b(runs|is up|ends|expires|until|through|renews|renewal)\b|\b(locked|tied) (in|into)\b|\bup for renewal\b)/i;
/** The person written to isn't the one, and names nobody: a finer reading of REFERRAL. */
const WRONG_CONTACT = /(\bnot the (right )?(person|one|contact)\b|\bwrong (person|contact|department|email)\b|\bi (don'?t|do not) (handle|manage|deal with|make decisions (about|on)|decide on) (that|this|cleaning|vendors|facilities)\b|\bnot my (department|area|call)\b|\b(no longer|doesn'?t|does not) work (here|there|at)\b|\bleft the company\b)/i;
/** Words that point somewhere else, so a "not the right person" is a referral rather than a dead end. */
const POINTS_ELSEWHERE = /\b(contact|talk to|speak (to|with)|reach out to|write to|e-?mail (him|her|them)|handles|manages|in charge|responsible|forward(ing)?|passing|cc'?d?|copied|looped in)\b/i;
/** A complaint about being written to. A person reads it, and the person is never written to again. */
const COMPLAINT = /(\bspam(ming|med)?\b|\bhow did you get (my|this|our) (e-?mail|address|contact)\b|\bharass(ing|ment)?\b|\breport(ing|ed)? (you|this|your company)\b|\b(this is|this was) (unsolicited|inappropriate|unwanted)\b|\bi never (signed up|gave you|asked)\b|\bfil(e|ing) a complaint\b|\bcomplain(t|ing)? (to|about)\b)/i;
const WALKTHROUGH = /(\bwalk-?through\b|\bwalk through\b|\bsite (visit|walk|survey|tour|assessment)\b|\bcome (by|out|over|in|and see|take a look|look)\b|\bstop by\b|\btake a look at (the|our) (space|building|office|offices|facility|site|property|clinic)\b|\bsee the (space|building|site|property|facility)\b|\btour\b|\bassessment\b)/i;
const PRICING = /(\b(?:do|would|will|could) you charge\b|\bcharge (?:for|per)\b|\bpric(e|es|ing)\b|\bquotes?\b|\bquotation\b|\bcosts?\b|\brates?\b|\bhow much\b|\bestimates?\b|\bbid\b|\bproposal\b|\bbudget\b|\bper (hour|visit|month|week|sq))/i;
const PERSON = /(\bcall me\b|\bgive (me|us) a (call|ring)\b|\b(my|our) (cell|number|phone|direct line)\b|\btalk to (someone|a person|a real person|your (manager|owner|team|sales))\b|\bspeak (to|with) (someone|a person|your)\b|\bset up (a|some) (call|time|meeting)\b|\b(schedule|book) a (call|meeting|time)\b|\bmeet (with|in person)\b|\b\d{3}[-. )]\s?\d{3}[-. ]\d{4}\b)/i;
const SERVICES_Q = /(\bmore (info|information|details)\b|\btell me more\b|\bsend (me |us |over )?(some |more |any )?(info|information|details|a brochure|materials)\b|\bwhat (services|kind of (cleaning|services)|do you (offer|do|provide|include))\b|\bwhich services\b|\bwhat'?s included\b)/i;
const CREDENTIALS_Q = /\b(insured|insurance|bonded|licensed|background[- ]check(ed|s)?)\b/i;
const QUESTION = /\?/;
/** Interest said outright, not a bare "yes" that may begin "yes, we already have someone". */
const SAYS_INTERESTED = /((?<!\bnot |n't |no longer |not really )\binterested\b|\bwould (like|love) to\b|\blet'?s (talk|chat|connect)\b|\b(happy|glad|open) to (talk|chat|hear|connect|discuss)\b)/i;
const INTERESTED = /((?<!\bnot |n't |no longer |not really )\binterested\b|\bsounds (good|great|interesting|helpful)\b|\blet'?s (talk|chat|connect|do it)\b|\b(happy|glad|open) to (talk|chat|hear|connect|discuss|learn|look)\b|\bwould (like|love) to\b|\byes\b|\bsure\b|\bplease do\b|\bwe(?:'re| are) (looking|searching|shopping)\b|\bwe need\b|\bwe could use\b|\bgood timing\b|\btiming is (good|great|perfect)\b|\bworth a (conversation|chat|look)\b|\bkeep (me|us) posted\b)/i;

/**
 * Still wants a cleaner, whatever else the reply says: "not happy with our current cleaners", "we're looking for a new
 * company", "in-house isn't working". With a no beside it the reply says two things, and a person reads it: a no leaves the
 * business alone for weeks and nobody is told.
 */
const STILL_WANTS = /(\b(?:not|aren't|isn't|never|no longer|weren't)\s+(?:\w+\s+)?(?:happy|satisfied|impressed|thrilled)\b|\b(?:unhappy|frustrated|fed up|disappointed)\b|\b(?:isn't|is not|aren't|hasn't been|not)\s+(?:really\s+)?working(?: out)?\b|\bwe(?:'re| are) (?:looking|searching|shopping) for\b|\b(?:we|i) (?:do |still |really |also )?need (?!to\b)\w+|\bwe could use\b|\btell me more\b|\blet's (?:do it|go|start|get started|book)\b|\b(?:sounds|looks) (?:good|great)\b|(?<!\bnot |n't |never )\b(?:looking|open|ready|want|planning) to (?:switch|change|replace)\b)/i;
/** A person writing from their own hands about being away: "I'm on leave next week, can we talk after?" */
const WRITING_THEMSELVES = /\b(?:can|could|shall|should) (?:we|you|i)\b[^.?!\n]*\?/i;
/** Asked for another way to be reached while opting out: "don't email me, call me". */
const ANOTHER_WAY = /(\b(?:call|text|phone|ring) me\b|\bgive (?:me|us) a (?:call|ring)\b|\b(?:write|e-?mail|send (?:it|them|this)) (?:to )?(?:me at )?\S+@\S+|\buse (?:this|my other) (?:e-?mail|address)\b|(?<!\bnot |n't |no longer |not really )\binterested\b)/i;

/** Lines that come from Prospector's own email (a quote the cut missed): never read as the person's words. */
const OUR_LINES = /(this is a business offer from|if you'?d rather not hear from us|reply "unsubscribe"|\/prospector\/unsubscribe)/i;

/** The person's own words: the quoted earlier email is already cut; any of Prospector's own lines left are dropped. */
export function theirWords(text: string): string {
  return plainApostrophes(text)
    .split("\n")
    .filter((line) => !OUR_LINES.test(line))
    .join("\n")
    .trim();
}

/** Asked not to be written to, in any of the ways the rules know. */
function optsOut(words: string): boolean {
  return UNSUBSCRIBE.test(words) || DONT_WRITE.test(words) || STOP_ALONE.test(words);
}

const reading = (category: ReplyCategory, why: string, extra: Partial<Reading> = {}): Reading => ({ category, why, wantsPerson: false, answerable: null, ...extra });

/**
 * Reads one reply. `automatic` is what the mail itself says (Auto-Submitted, Precedence, a no-reply sender);
 * `from` is the sender as the provider gives it; `asked` is whether Prospector's answer in this thread asked them
 * what Sales needs to know.
 */
export function readReply(input: { text: string; subject: string; from: string; automatic: boolean; asked?: boolean }): Reading {
  const words = theirWords(input.text);
  const subject = plainApostrophes(input.subject ?? "");
  const sender = bareAddress(input.from) ?? input.from.toLowerCase();

  // What a mail server or a mail program wrote is not the person speaking.
  if (DSN_FROM.test(sender) || (input.automatic && DSN_SUBJECT.test(subject))) return reading("delivery_failure", "A mail server's notice that the email wasn't delivered.");
  // An opt-out is honoured however it arrives, before an out-of-office or automatic reply is set aside. A mail
  // program's own Unsubscribe button (the List-Unsubscribe mailto) sends subject "unsubscribe" in an email marked
  // automatic, often "automatically generated"; a person may ask to be taken off the list inside an out-of-office
  // note. Words alone count only from a person, so an auto-responder's footer ("unsubscribe from these alerts") doesn't.
  if (OPT_OUT_SUBJECT.test(subject) || (!input.automatic && optsOut(words))) return reading("unsubscribe", "Asked not to be contacted.", { wantsPerson: !input.automatic && ANOTHER_WAY.test(words) });
  if (OOO_SUBJECT.test(subject) || (OOO_TEXT.test(words) && (input.automatic || (words.length < 600 && !SAYS_INTERESTED.test(words) && !WRITING_THEMSELVES.test(words))))) return reading("out_of_office", "An out-of-office reply.");
  if (input.automatic || AUTOMATED.test(words)) return reading("automated", "An automatic reply, not the person.");

  // Opting out wins over anything else in the message: the law is the same however it's asked.
  if (optsOut(words)) return reading("unsubscribe", "Asked not to be contacted.");
  if (!words) return reading("needs_review", "The reply has no words of their own (perhaps only an attachment).");
  if (words.length > 2000) return reading("needs_review", "A long reply: a person reads it rather than the rules.");

  // A no to a walkthrough or a quote is set aside before asking whether they want one, so "no walkthrough, just send
  // a quote" asks only for the quote and "we don't need a quote" asks for nothing.
  const refusedWalkthrough = NO_WALKTHROUGH.test(words);
  const refusedQuote = NO_QUOTE.test(words);
  const asks = words.replace(new RegExp(NO_WALKTHROUGH.source, "gi"), " ").replace(new RegExp(NO_QUOTE.source, "gi"), " ");
  const walkthrough = WALKTHROUGH.test(asks);
  const pricing = PRICING.test(asks);
  const wantsPerson = PERSON.test(words);
  const servicesQ = SERVICES_Q.test(words);
  const credentialsQ = CREDENTIALS_Q.test(words) && QUESTION.test(words);
  const question = QUESTION.test(words);
  const interested = INTERESTED.test(words);
  const saysInterested = SAYS_INTERESTED.test(words);
  const notNow = (input.asked ? NOT_NOW_SAID : NOT_NOW).test(words);
  const notInterested = NOT_INTERESTED.test(words);

  // A complaint about being written to: never argued with, never followed up, and a person reads it.
  if (COMPLAINT.test(words)) return reading("complaint", "Complained about being written to.");
  // "Not interested, but send a price" says two things: a person decides which.
  if ((notNow || notInterested) && (walkthrough || pricing || wantsPerson || saysInterested || STILL_WANTS.test(words))) return reading("needs_review", "The reply says two different things; a person reads it.");
  if (notNow) return CONTRACT_LATER.test(words) ? reading("renewal_later", "Their contract runs for now; asked to be left until it's up.") : reading("not_now", "Asked to be left for now.");
  if (notInterested) return HAS_PROVIDER.test(words) ? reading("has_provider", "Already has a cleaning provider.") : reading("not_interested", "Said they aren't interested.");
  if (REFERRAL.test(words) && !walkthrough && !pricing && !saysInterested) {
    const named = referredAddress(input.text, [sender]);
    return !named && WRONG_CONTACT.test(words) && !POINTS_ELSEWHERE.test(words) ? reading("wrong_contact", "Not the right person, and named nobody else.") : reading("referral", "Pointed to someone else.");
  }
  if (WRONG_CONTACT.test(words) && !walkthrough && !pricing && !saysInterested) {
    // "Wrong person, contact our facilities manager" points somewhere: a referral, which a person checks before anyone new is written to.
    return POINTS_ELSEWHERE.test(words) ? reading("referral", "Pointed to someone else.") : reading("wrong_contact", "Not the right person, and named nobody else.");
  }

  if (walkthrough) return reading("walkthrough", "Asked about a walkthrough.", { wantsPerson });
  if (pricing) return reading("pricing", refusedWalkthrough ? "Asked for a quote, and said no to a walkthrough." : "Asked about pricing.", { wantsPerson });
  // Said no to the walkthrough or the quote and asked for nothing else: a clear no, never a lead.
  if ((refusedWalkthrough || refusedQuote) && !servicesQ && !credentialsQ && !saysInterested && !wantsPerson) return reading("not_interested", refusedWalkthrough ? "Said no to a walkthrough." : "Said they don't need a quote.");
  if (servicesQ || credentialsQ) return reading("more_info", "Asked for more information.", { wantsPerson, answerable: credentialsQ ? "credentials" : "services" });
  if (interested || wantsPerson) return reading(question ? "more_info" : "interested", wantsPerson ? "Asked to talk." : question ? "Interested, with a question Sales answers." : "Said they're interested.", { wantsPerson });
  // Prospector asked about the space, timing and who decides, and they told it: the conversation goes on.
  if (input.asked && !question && qualifiersIn(words).length) return reading("interested", "Answered Prospector's questions.");
  // A bare question ("who is this?") isn't interest: a person reads it, and can hand it to Sales.
  return reading("needs_review", question ? "Asked something the rules can't place; a person reads it." : "The rules couldn't tell what the reply means; a person reads it.");
}

// ── What Sales needs (decision 5) ─────────────────────────────────────────────────────────────────────

const SIZE = /(\b\d[\d,.]*\s*(k\s*)?(sq\.?\s*ft|square\s*f(?:ee|oo)t|sf|sqft|square met(?:er|re)s?|m2)\b|\b\d+\s*(floors?|stor(?:e)?ys?|offices?|rooms?|suites?|units?|bathrooms?|restrooms?|locations?|buildings?|employees?|staff|people|exam rooms?|classrooms?)\b)/i;
const FREQUENCY = /(\bdaily\b|\bnightly\b|\bevery (day|night|week|other week|weekday|evening)\b|\bweekly\b|\bbi-?weekly\b|\btwice (a|per) (week|month)\b|\b(once|one time|two times|three times|\d+ (times|x|days|nights)) (a|per) (week|month)\b|\bmonthly\b|\bon weekends\b|\b(one|two|three|four|five|six|seven|\d) (days|nights) (a|per) week\b|\b[1-7]x\b)/i;
const TIMING = new RegExp(
  `(\\basap\\b|\\bas soon as possible\\b|\\bright away\\b|\\bimmediately\\b|\\bthis (week|month|quarter)\\b|\\bnext (week|month|quarter|year)\\b|\\b(start|starting|begin|beginning|switch|switching) (in|on|next|this|by|around|after)\\b|\\b(our|the) (current )?(contract|agreement) (ends|expires|is up|runs out|renews)\\b|\\bq[1-4]\\b|\\b(by|in|from|after|before) (early |mid-?|late )?(${MONTHS})\\b)`,
  "i",
);
const ROLE = /(\bi(?:'m| am) the (office|facilit(?:y|ies)|property|building|operations|general|practice|plant|site) manager\b|\bi (manage|run|oversee|handle|decide|own)\b|\bi(?:'m| am) (the )?(owner|decision[- ]maker|one who decides|in charge|responsible)\b|\bmy (boss|manager|owner|director|board|partner|team) (decides|makes|will|would|needs|has to)\b|\b(the )?decision (is|would be|will be) (mine|made by|up to)\b|\b(i|we) (would|will) need (approval|sign-?off|to check with)\b|\bi make (the )?(call|decisions?)\b)/i;

/** The sentence around a match, at most 200 characters, so Sales and the Owner can check the reading. */
function excerpt(text: string, match: RegExpExecArray): string {
  const start = Math.max(text.lastIndexOf(".", match.index) + 1, text.lastIndexOf("\n", match.index) + 1, 0);
  const ends = [text.indexOf(".", match.index + match[0].length), text.indexOf("\n", match.index + match[0].length)].filter((at) => at >= 0);
  const end = ends.length ? Math.min(...ends) + 1 : text.length;
  return text.slice(start, end).replace(/\s+/g, " ").trim().slice(0, 200);
}

/** What a reply says about the details Sales needs: size and frequency, timing, and the person's part in the decision. */
export function qualifiersIn(text: string): { qualifier: Qualifier; words: string }[] {
  const words = theirWords(text);
  const out: { qualifier: Qualifier; words: string }[] = [];
  const size = SIZE.exec(words) ?? FREQUENCY.exec(words);
  if (size) out.push({ qualifier: "size", words: excerpt(words, size) });
  const timing = TIMING.exec(words);
  if (timing) out.push({ qualifier: "timing", words: excerpt(words, timing) });
  const role = ROLE.exec(words);
  if (role) out.push({ qualifier: "role", words: excerpt(words, role) });
  return out;
}

/** Another person's address in a referral, when the reply gives one that isn't the sender's or the company's own. */
export function referredAddress(text: string, exclude: readonly string[]): string | null {
  const skip = new Set(exclude.map((row) => row.toLowerCase()));
  for (const found of theirWords(text).matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g)) {
    const address = found[0].toLowerCase().replace(/[.]+$/, "");
    if (!skip.has(address) && !DSN_FROM.test(address) && !/^(no-?reply|donotreply)/.test(address)) return address;
  }
  return null;
}

/** A bounce notice that says the address doesn't exist (permanent), or only that delivery is delayed (temporary). */
export function bounceKind(text: string, subject: string): "permanent" | "temporary" {
  const all = `${subject}\n${text}`;
  if (/(\b5\.\d\.\d+\b|\b55[0-4]\b|does ?n[o']t exist|no such (user|mailbox|address)|user unknown|unknown user|address not found|recipient address rejected|mailbox (unavailable|not found|disabled)|invalid (recipient|address|mailbox)|account (has been )?(disabled|closed|suspended)|address couldn'?t be found|wasn'?t found at)/i.test(all)) return "permanent";
  return /(\b4\.\d\.\d+\b|\bdelay(ed)?\b|will (retry|keep trying|try again)|temporar(y|ily)|not yet delivered)/i.test(all) ? "temporary" : "permanent";
}
