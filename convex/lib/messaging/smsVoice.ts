/**
 * How an agent introduces itself and speaks to someone outside the company, in one place for every path that writes:
 * Sales' and Care's own templates, an AI rewording, what AI writes into a workflow message, and the agent runtime's
 * tools. Three rules:
 *
 *  - the business is named on first contact, and an active text thread is not introduced again;
 *  - the sender is the business or its assistant. Never an invented person, and never an agent's job title;
 *  - a person is greeted by a first name only when the record has one that reads like a name.
 *
 * `voiceProblem` recognises common English introductions. It can't judge every paraphrase or another language: a
 * person reviews those. Someone who asks whether they are talking to a machine is always told the truth.
 *
 * Pure: no database, safe to load in the browser.
 */

/** An active thread: someone wrote in it within this long. After it, a text says again which business it is from. */
export const ACTIVE_THREAD_MS = 24 * 60 * 60_000;

export function threadActive(lastAt: number | undefined, now: number): boolean {
  return lastAt !== undefined && now - lastAt < ACTIVE_THREAD_MS;
}

/** Where a conversation stands, for an agent about to write in it. "quiet": they have heard from us, but not in the last day. */
export function threadState(state: { first: boolean; active: boolean }): "first" | "active" | "quiet" {
  return state.first ? "first" : state.active ? "active" : "quiet";
}

const plain = (text: string) => text.replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, '"');
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ── Names ────────────────────────────────────────────────────────────────────────────────────────

/** Records made from a call, a form or an import carry these where a name should be. */
const PLACEHOLDER_NAME = /^(unknown|unnamed|anonymous|undefined|null|none|nil|n\/?a|tbd|test|lead|customer|client|prospect|applicant|candidate|cleaner|guest|visitor|caller|user|contact|homeowner|resident|tenant|there|name|first ?name|(no|new|website|web|wireless|private|blocked|sms|text|phone|valued|dear)\s.*)$/i;
const PLACEHOLDER_FIRST = /^(unknown|unnamed|anonymous|undefined|null|lead|customer|client|prospect|applicant|candidate|cleaner|visitor|caller|homeowner)$/i;
const TITLE = /^(mr|mrs|ms|miss|mx|dr|prof|rev|sir|madam)\.?$/i;
const BUSINESS_NAME = /\b(llc|l\.l\.c|inc|ltd|corp|gmbh|plc)\b\.?/i;

/** The first name to greet by, or null when the record has only a number, an address or a placeholder for the person. */
export function usableFirstName(name: string | null | undefined): string | null {
  const whole = plain(name ?? "").trim().replace(/\s+/g, " ");
  if (!whole || PLACEHOLDER_NAME.test(whole) || BUSINESS_NAME.test(whole)) return null;
  // "Lopez, Maria", as many systems export a name.
  const listed = /^[^,]+,\s*([^,]+)$/.exec(whole)?.[1] ?? whole;
  const first = listed.trim().split(" ")[0].replace(/[,;:]+$/, "");
  if (PLACEHOLDER_FIRST.test(first) || TITLE.test(first)) return null;
  // Letters in any script, with the marks names carry. A number, an address, a link or a merge field has others.
  return /^\p{L}[\p{L}\p{M}'.-]*$/u.test(first) && (first.length > 1 || !/^[a-z]$/i.test(first)) ? first : null;
}

/** The first name, or "there": what "Hi ..." uses. */
export function greetingName(name: string | null | undefined): string {
  return usableFirstName(name) ?? "there";
}

// ── What templates say ───────────────────────────────────────────────────────────────────────────

/** The company's configured sender name, or its own name. */
export function senderNameOf(profile: { messaging: { senderName?: string } }, company: { name: string }): string {
  return profile.messaging.senderName?.trim() || company.name;
}

/** The one introduction, for a first contact: "this is Alpha Cleaning's assistant." */
export function introduction(company: string): string {
  return `this is ${company}'s assistant.`;
}

/** The honest answer to "is this a bot?", with the way to a person. */
export function automationAnswer(company: string): string {
  return `Yes, this is ${company}'s automated assistant. If you'd rather have a person, just say so.`;
}

const FILLER = String.raw`(?:(?:just|like|really|actually|even|all|some|some kind of|kind of|using|an?|the|guys|text|message|number|chat|reply|you) )*`;
const MACHINE = String.raw`(?:ai|a\.i\.|chat ?bots?|bots?|robots?|machines?|computers?|automated|automation)(?!\s*(?:vacuum|mop|clean|bill|pay|charge|renew))`;
const ASKS_AUTOMATED = [
  new RegExp(String.raw`\b(?:are|r) (?:you|u) ${FILLER}${MACHINE}(?!\w)`, "i"),
  new RegExp(String.raw`\b(?:is|was) (?:this|it|that) ${FILLER}${MACHINE}(?!\w)`, "i"),
  /\bam i (?:talking|speaking|chatting|texting) (?:to|with) /i,
  /\b(?:are|r) (?:you|u) (?:an? )?(?:real|human|actual person|live person)\b/i,
  /\bis (?:this|it|that|there) (?:an? )?(?:(?:real|actual|live) (?:person|human)|human|person)\b(?! (?:per|for))/i,
];

/** Whether the person is asking if they are talking to a machine. */
export function asksIfAutomated(text: string): boolean {
  const words = plain(text);
  return ASKS_AUTOMATED.some((pattern) => pattern.test(words));
}

const PERSON = String.raw`(?:(?:an? )?(?:real |actual |live )*(?:person|human)(?: being)?|your (?:owner|manager|boss))`;
const ASKS_PERSON = [
  new RegExp(String.raw`\b(?:talk|speak|chat|text) (?:to|with) ${PERSON}\b`, "i"),
  /\b(?:can|could|may) i (?:please )?(?:talk|speak) (?:to|with) (?:the|a|an) (?:owner|manager|representative|rep)\b/i,
  new RegExp(String.raw`\b(?:get|give|connect|transfer|put) me (?:to |with |through to )?${PERSON}\b`, "i"),
  new RegExp(String.raw`\b(?:have|can|could) ${PERSON} (?:please )?(?:call|text|contact|reach|email|reply)\b`, "i"),
  new RegExp(String.raw`^\s*(?:i(?:'d| would)? (?:want|like|need|prefer|rather have) )?${PERSON}(?:,? please)?[.!\s]*$`, "i"),
];

/** Whether the person asks for a person. */
export function asksForPerson(text: string): boolean {
  const words = plain(text);
  return ASKS_PERSON.some((pattern) => pattern.test(words)) && !/\bam i (?:talking|speaking|chatting|texting)\b/i.test(words);
}

// ── What a writer may not say ────────────────────────────────────────────────────────────────────

/** Claiming to be a person. */
const HUMAN_CLAIM = /\b((?:i'm|i am) (?:an? )?(?:(?:real|actual|live) )?(?:person|human)|(?:i'm|i am) not (?:an? )?(?:bot|ai|robot|machine|automated)|this is(?: not|n't) (?:an? )?(?:bot|ai|robot|automated)|not an? (?:ai|bot|robot)|(?:you're|you are) (?:talking|speaking|chatting|texting) (?:to|with) (?:an? )?(?:(?:real|actual|live) )?(?:person|human))\b/i;

export function claimsHuman(text: string): boolean {
  return HUMAN_CLAIM.test(plain(text));
}

/** Stands for any of the company's names while a text is read. A private-use character no message contains. */
const CO = "\uE000";
const GENERIC = /[\s,]+(cleaning|cleaners|cleaner|cleans|clean|janitorial|maids?|housekeeping|services?|service|company|co|group|solutions|llc|inc|ltd|corp)\.?$/i;

/** The company's names, and each without its generic ending: "Alpha Cleaning LLC" is also "Alpha". */
function shortNames(names: readonly string[]): string[] {
  const out = new Set<string>();
  for (const name of names) {
    let rest = plain(name).trim();
    while (rest) {
      out.add(rest);
      const shorter = rest.replace(GENERIC, "").trim();
      if (shorter === rest || shorter.length < 3 || /^the$/i.test(shorter)) break;
      rest = shorter;
    }
  }
  return [...out].sort((a, b) => b.length - a.length);
}

function withCompany(text: string, names: readonly string[]): string {
  let out = plain(text);
  const full = new Set(names.map((name) => plain(name).trim()));
  for (const name of shortNames(names)) out = out.replace(new RegExp(`(?<![\\p{L}\\d])${literal(name)}(?![\\p{L}\\d])`, full.has(name) ? "giu" : "gu"), CO);
  return out;
}

const LEAD = String.raw`(?:this is|it's|it is|i'm|i am|my name is|my name's)`;
/** Ends an introduction's subject: "with ...", punctuation, or the end. Not "'s", so "this is Maria's visit" isn't one. */
const AFTER = String.raw`(?=\s+(?:with|from|at|of|for|over at|here|again|and|reaching|writing|texting|following|checking|calling)\b|\s*[.,!?:;()\n-]|\s*$)`;
const ROLE_WORDS = String.raw`(?:sales|care|customer|client|account|scheduling|booking|dispatch|retention|recruit(?:ing|ment|er)?|hiring|quality|office|support|service|team|success|operations|general|cleaning|ai|virtual)`;
const ROLE = String.raw`(?:agent|coordinator|manager|rep|representative|specialist|associate|scheduler|dispatcher|recruiter|receptionist|advisor|consultant)`;
/** "I'm the scheduling coordinator", "this is Alpha Cleaning's sales agent". */
const ROLE_INTRO = new RegExp(String.raw`\b${LEAD} (?:(?:(?:the|your|an?|our|one of the) )?(?:${CO}(?:'s)? )?(?:${ROLE_WORDS} )*${ROLE}|(?:the|your) (?:owner|boss))${AFTER}`, "i");
/** "this is Sales", "it's Care from ...": an agent's name in place of the business. */
const AGENT_INTRO = new RegExp(String.raw`\b(?:[Tt]his is|[Ii]t's|[Ii]'m) (?:the )?(?:${CO}(?:'s)? )?(?:Sales|Care|Customer Care|Dispatch|Retention|Recruiter|Quality|Prospector)${AFTER}`);
const ASSISTANT_INTRO = new RegExp(String.raw`\b${LEAD} (?:(?:the|your|an?) )?(?:${CO}(?:'s)? )?(?:[a-z]+ ){0,2}(?:assistant|automated system)\b`, "i");
const BUSINESS_INTRO = new RegExp(String.raw`\b(?:this is|it's|it is|i'm|i am|we're|we are) (?:(?:the (?:team|office|crew|folks)|your friends) (?:at|from|with) |the )?${CO}${AFTER}`, "i");

const NAME = String.raw`(\p{Lu}[\p{L}'-]*\p{L}(?:\s\p{Lu}[\p{L}'-]*\.?)?)`;
const GREETING = String.raw`(?:[Hh]i|[Hh]ey|[Hh]ello)\b[^.!?\n]{0,30}[,!.]?\s+`;
const SELF = String.raw`(?:[Tt]his is|I'm|I am|i'm)`;
const ITS = String.raw`(?:[Ii]t's|[Ii]t is)`;
const PERSON_INTROS = [
  // "this is Jess with ...", "I'm Jess here at ..."
  new RegExp(String.raw`\b${SELF} ${NAME}(?=\s+(?:with|from|at|here|again)\b)`, "gu"),
  // "this is Jess.", "I'm Jess, your ..."
  new RegExp(String.raw`(?:^|[.!?,\n]\s*|${GREETING})${SELF} ${NAME}(?=\s*[.,!\n(]|\s+and\b|\s*$)`, "gu"),
  new RegExp(String.raw`\b[Mm]y name(?: is|'s) ${NAME}`, "gu"),
  // "Hi Dana, it's Jess". On its own, "It's Maria" may answer who is coming.
  new RegExp(String.raw`(?:^|\n|[.!?]\s+)${GREETING}${ITS} ${NAME}(?=\s*[.,!\n(]|\s+(?:and|with|from|at|here|again)\b|\s*$)`, "gu"),
  new RegExp(String.raw`\b${ITS} ${NAME}(?=\s+(?:with|from|at) ${CO})`, "gu"),
  // "Jess here", "Hi Dana, Jess with Novara."
  new RegExp(String.raw`(?:^|[.!,\n]\s*)${NAME} here\b(?=\s*[.,!]|\s+(?:with|from|at) ${CO})`, "gu"),
  new RegExp(String.raw`(?:^|[.!,\n]\s*)${NAME} (?:with|from|at) ${CO}(?=\s*[.,!:]|\s*$)`, "gu"),
];
/** A sign-off on a line of its own: "- Jess", "Jess, Novara", "Jess at Novara". */
const SIGN_OFF = new RegExp(String.raw`\n\s*[-\u2013\u2014~]?\s*${NAME}(?:\s*,\s*${CO}|\s+(?:with|from|at) ${CO})?\s*$`, "u");
/** Capitalised words that open a sentence or name a day, not a person. */
const NOT_NAMES = /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|today|tomorrow|christmas|thanksgiving|easter|ok|okay|great|good|perfect|sorry|glad|happy|thanks|thank|best|cheers|regards|sincerely|warmly|talk|see|yes|no|sure|just|the|your|our|we|you|also|and|or|if|reply|everything|someone|somebody|nobody|everyone|anyone|parking|standard|deep|move|office|house|home|cleaning|street|apartment)$/i;

function personNamed(text: string, approved: string): string | null {
  const allowed = new Set(plain(approved).toLowerCase().match(/[\p{L}'-]+/gu) ?? []);
  const named = (match: RegExpMatchArray | null) => {
    const first = match?.[1].split(/\s/)[0].replace(/'s$/, "");
    return first && !NOT_NAMES.test(first) && !allowed.has(first.toLowerCase()) ? first : null;
  };
  for (const pattern of PERSON_INTROS) for (const match of text.matchAll(pattern)) if (named(match)) return named(match);
  return named(SIGN_OFF.exec(text));
}

/** A detail nobody filled in: "[Name]", "{first_name}". "{link}" is the sender's to fill. */
const UNFILLED = /\[[A-Za-z][A-Za-z _'-]{0,40}\]|\{(?!link\})[A-Za-z][A-Za-z _]{0,40}\}|\{\{[^}]*\}\}/;

export type VoiceRules = {
  /** Every name the business goes by: its configured sender, its own name. */
  names: readonly string[];
  /** first: nothing was sent to them yet. active: a thread in the last day. Absent: neither is known, or it has gone quiet. */
  thread?: "first" | "active";
  /** The person just asked whether this is a machine: saying what it is, is the answer, not a second introduction. */
  askedIfAutomated?: boolean;
  /** Words a person at the company wrote or approved: a name in them isn't invented. */
  approved?: string;
};

/**
 * Why these words can't go as an agent's message, in words a writer can act on, or null. For a message with a subject,
 * give the subject and the body as one text: the business has to be named once, not in each.
 */
export function voiceProblem(text: string, rules: VoiceRules): string | null {
  const business = rules.names[0] ?? "the company";
  if (UNFILLED.test(text)) return `The message has a detail nobody filled in (${UNFILLED.exec(text)![0]}). Write the detail from the record, or leave it out.`;
  if (claimsHuman(text)) return "The message claims to be a person. Agents never say they are human.";
  const read = withCompany(text, rules.names);
  // Asked whether it is a machine, "I'm an AI agent" is the honest answer.
  const says = rules.askedIfAutomated === true && /\b(ai|automated|virtual)\b/i.test(read);
  if (!says && (ROLE_INTRO.test(read) || AGENT_INTRO.test(read))) return `The message introduces the sender by a role. Write as ${business}: on first contact say "${introduction(business).replace(/^t/, "T")}", and in a conversation already under way don't introduce anyone.`;
  const person = personNamed(read, rules.approved ?? "");
  if (person) return `The message is written as a person named ${person}. No such sender is on record: write as ${business} or its assistant.`;
  if (rules.thread === "first" && !namesBusiness(text, rules.names) && !BUSINESS_INTRO.test(read)) return `This is the first message to them, so it has to say who is writing: "${introduction(business).replace(/^t/, "T")}"`;
  if (rules.thread === "active" && !rules.askedIfAutomated && introduces(read)) return "They are already in this conversation, so don't introduce the sender again. Start with what the message is about.";
  return null;
}

/** The business's name in full, anywhere. A short form ("Alpha") counts only in an introduction, where it can't be another word. */
const namesBusiness = (text: string, names: readonly string[]) => names.some((name) => name.trim() !== "" && plain(text).toLowerCase().includes(plain(name).trim().toLowerCase()));

const introduces = (read: string) => ASSISTANT_INTRO.test(read) || BUSINESS_INTRO.test(read);

/** Whether a text introduces its sender: the business, or an assistant. */
export function introducesSender(text: string, names: readonly string[]): boolean {
  return introduces(withCompany(text, names));
}
