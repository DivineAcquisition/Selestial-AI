/**
 * How an agent introduces itself and speaks to someone outside the company, in one place for every path that writes:
 * Sales' and Care's own templates, an AI rewording, what AI writes into a workflow message, and the agent runtime's
 * tools. Three rules:
 *
 *  - the business is named on first contact, and an active text thread is not introduced again;
 *  - the sender is the business or its assistant, by the name the Owner gave it if they did. Never a name nobody chose,
 *    and never an agent's job title;
 *  - a person is greeted by a first name only when the record has one that reads like a name (lib/greeting.ts).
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

// ── What templates say ───────────────────────────────────────────────────────────────────────────

/**
 * The one introduction, for a first contact: "this is Alpha Cleaning's assistant." With the name the Owner gave the
 * assistant, "this is Jess, Alpha Cleaning's assistant.": the first message always says it is an assistant.
 */
export function introduction(company: string, assistant?: string | null): string {
  return assistant ? `this is ${assistant}, ${company}'s assistant.` : `this is ${company}'s assistant.`;
}

/** Who a later message is from: "Jess with Alpha Cleaning", or "Alpha Cleaning" when the assistant has no name. */
export function signedAs(company: string, assistant?: string | null): string {
  return assistant ? `${assistant} with ${company}` : company;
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
  // "Am I talking to a real person?" asks what this is. "I need a real person" beside it still asks for one.
  const sentences = plain(text).split(/(?<=[.!?\n])\s+/).filter((sentence) => !/\bam i (?:talking|speaking|chatting|texting)\b/i.test(sentence));
  return sentences.some((sentence) => ASKS_PERSON.some((pattern) => pattern.test(sentence)));
}

// ── What a writer may not say ────────────────────────────────────────────────────────────────────

/** Claiming to be a person. */
const HUMAN_CLAIM = /\b((?:i'm|i am) (?:an? )?(?:(?:real|actual|live) )?(?:person|human)|(?:i'm|i am) not (?:an? )?(?:bot|ai|robot|machine|automated)|this is(?: not|n't) (?:an? )?(?:bot|ai|robot|automated)|not an? (?:ai|bot|robot)|(?:you're|you are) (?:talking|speaking|chatting|texting) (?:to|with) (?:an? )?(?:(?:real|actual|live) )?(?:person|human))\b/i;

/** "This is Jess, a real person at Alpha Cleaning." */
const NAMED_HUMAN = /\b(?:[Tt]his is|[Ii]t's|[Ii]'m|I am) \p{Lu}[\p{L}'-]+,? (?:an? )?(?:real |actual |live )?(?:person|human)\b/u;

export function claimsHuman(text: string): boolean {
  return HUMAN_CLAIM.test(plain(text)) || NAMED_HUMAN.test(plain(text));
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
/** "Alpha Cleaning's assistant here." */
const ASSISTANT_HERE = new RegExp(String.raw`${CO}'s (?:[a-z]+ )?assistant here\b`, "i");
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
const NOT_NAMES = /^(it|this|i'm|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|today|tomorrow|christmas|thanksgiving|easter|ok|okay|great|good|perfect|sorry|glad|happy|thanks|thank|best|cheers|regards|sincerely|warmly|talk|see|yes|no|sure|just|the|your|our|we|you|also|and|or|if|reply|everything|someone|somebody|nobody|everyone|anyone|parking|standard|deep|move|office|house|home|cleaning|street|apartment)$/i;

/** A first name said as the sender's, unless it is in `approved`. */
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
  /** The first name the Owner gave the assistant. Absent: it has none, and any name is invented. */
  assistant?: string | null;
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
  if (!says && (ROLE_INTRO.test(read) || AGENT_INTRO.test(read) || NAMED_ROLE.test(read))) return `The message introduces the sender by a role. Write as ${business}: on first contact say "${introduction(business, rules.assistant).replace(/^t/, "T")}", and in a conversation already under way don't introduce anyone.`;
  const intro = introduction(business, rules.assistant).replace(/^t/, "T");
  const person = personNamed(read, `${rules.approved ?? ""} ${rules.assistant ?? ""}`);
  if (person) return `The message is written as a person named ${person}. No such sender is on record: write as ${signedAs(business, rules.assistant)} or its assistant.`;
  if (rules.thread === "first" && !namesBusiness(text, rules.names) && !BUSINESS_INTRO.test(read)) return `This is the first message to them, so it has to say who is writing: "${intro}"`;
  // By name on a first contact, it also says what it is, so nobody thinks a person at the office is texting.
  if (rules.thread === "first" && rules.assistant && personNamed(read, rules.approved ?? "") && !/\bassistant\b/i.test(read)) return `This is the first message to them, so say that ${rules.assistant} is the assistant: "${intro}"`;
  if (rules.thread === "active" && !rules.askedIfAutomated && (introduces(read) || (rules.assistant && personNamed(read, rules.approved ?? "")))) return "They are already in this conversation, so don't introduce the sender again. Start with what the message is about.";
  return null;
}

/** The business's name in full, anywhere. A short form ("Alpha") counts only in an introduction, where it can't be another word. */
const namesBusiness = (text: string, names: readonly string[]) => names.some((name) => name.trim() !== "" && plain(text).toLowerCase().includes(plain(name).trim().toLowerCase()));

// ── How it reads ─────────────────────────────────────────────────────────────────────────────────

/** Phrases that give a bot away, chase without saying anything, or press people. */
const BANNED: readonly RegExp[] = [
  /\b(?:i )?hope (?:this|you)(?: \w+){0,3} (?:finds you|(?:are )?(?:doing )?well)\b/i,
  /\b(?:certainly|absolutely)!/i,
  /\bgreat question\b/i,
  /\b(?:i'd|i would|we'd|we would) be (?:happy|glad|delighted) to assist\b/i,
  /\bthank you for (?:reaching out|contacting us)\b/i,
  /\b(?:please )?(?:don't|do not) hesitate to\b/i,
  /\blet (?:me|us) know if you have any (?:other |further )?questions\b/i,
  /\bjust (?:checking in|following up|touching base|circling back)\b/i,
  /\bas an ai\b/i,
  /\bhas been successfully\b/i,
  /\breply [1c] to\b/i,
  /\b(?:final|last) attempt\b/i,
  /\b(?:dear )?valued customer\b/i,
];
const PRESSURE = /\b(?:last chance|act now|hurry|only valid today|today only|expires tonight|final notice|before it's too late|spots? (?:are )?(?:filling|going) fast)\b/i;
const LIST = /(?:^|\n)\s*(?:[-*\u2022]|\d+[.)])\s+\S/;
const MARKDOWN = /\*\*|__|(?:^|\n)#{1,4} |```/;
const EMOJI = /\p{Extended_Pictographic}/gu;
/** A door, gate or alarm code said in a message. */
const SPOKEN_CODE = /\b(?:code|combo|combination|passcode|password|pin)\b(?:\s+(?:for|to|on)\s+(?:the\s+)?\w+(?:\s\w+)?)?(?:\s+(?:is|was|:|=))*\s*[#*]?\d{3,}/i;
/** Asking for something that must never travel in a message: a card number, or a way through the door. */
const SECRET = String.raw`(?:card (?:number|details|info)|cvv|cvc|(?:door|gate|garage|alarm|entry|lockbox) code|password)\b`;
const ASKS_SECRET = new RegExp(String.raw`\b(?:(?:text|send|give|tell|message) (?:me|us)|(?:text|send|reply with|send over)(?= (?:the|your|a)\b)|what(?:'s| is|'s))\b[^.?!]{0,25}\b${SECRET}`, "i");
const DONT = /\b(?:don't|do not|never|please don't|no need to)\b/i;
/** Two texts' worth, with room for a link: longer than this isn't a text a person would send. */
export const TEXT_LIMIT = 420;

/**
 * Why these words don't read like something a friendly office would send, or null. The playbook an owner approved
 * (docs/agents/message-voice.md): short, plain, no stock phrases, no pressure, and never an access code.
 */
export function styleProblem(text: string, channel: "sms" | "email"): string | null {
  const words = plain(text);
  if (SPOKEN_CODE.test(words)) return "The message repeats an access code. Say that it was received, and never write the code itself.";
  const secret = words.split(/(?<=[.?!])\s+/).find((sentence) => ASKS_SECRET.test(sentence) && !DONT.test(sentence));
  if (secret) return "Don't ask for a card number or an entry code in a message. Send the secure link, or ask them to call the office.";
  const phrase = BANNED.map((pattern) => pattern.exec(words)?.[0]).find(Boolean);
  if (phrase) return `Leave out "${phrase.trim()}". Say what the message is about, in plain words.`;
  const press = PRESSURE.exec(words)?.[0];
  if (press) return `"${press}" presses them. Say what is true, and make it easy to say no or later.`;
  if (/[\u2014\u2013]|\s--\s/.test(text)) return "Use periods and commas instead of dashes.";
  if (MARKDOWN.test(text)) return "Write plain text: no bold, headings or other markup.";
  if ((words.match(EMOJI) ?? []).length > 1) return "Leave out the emoji, or use one at most.";
  if (channel === "email") return null;
  if (LIST.test(text)) return "A text has no lists. Say it in one or two sentences, and ask one thing.";
  if (text.length > TEXT_LIMIT) return `That is too long for a text (${text.length} characters). Keep it to one or two short sentences.`;
  if ((words.match(/\?/g) ?? []).length > 2) return "Ask one question at a time.";
  return null;
}

/** "I'm Jess, your scheduling coordinator." */
const NAMED_ROLE = new RegExp(String.raw`(?<!\p{L})(?:${SELF}|${ITS}) ${NAME},? (?:(?:the|your|an?|our) )?(?:${CO}(?:'s)? )?(?:${ROLE_WORDS} )*${ROLE}(?!\p{L})`, "u");
/** "This is Jess, Alpha Cleaning's assistant", "it's Jess with Alpha Cleaning". */
const NAMED_INTRO = new RegExp(String.raw`(?<!\p{L})(?:${SELF}|${ITS}) ${NAME}(?:\s+(?:with|from|at) ${CO}|,\s*(?:(?:the|your|${CO}'s) )?(?:[a-z]+ )?assistant)`, "u");
const introduces = (read: string) => NAMED_INTRO.test(read) || ASSISTANT_INTRO.test(read) || BUSINESS_INTRO.test(read) || ASSISTANT_HERE.test(read);

/** Whether a text introduces its sender: the business, or an assistant. */
export function introducesSender(text: string, names: readonly string[]): boolean {
  return introduces(withCompany(text, names));
}
