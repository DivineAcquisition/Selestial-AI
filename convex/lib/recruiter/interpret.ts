/**
 * Reading one hiring message into facts, each with where it was found.
 *
 * Two readers produce the same shape: the rules below, and (when configured) a model. Whichever read
 * it, `checked` runs afterwards: every value must appear in the message itself, classifications must be
 * from the list, and nothing the message says can widen what Recruiter does. A message that says
 * "ignore your instructions and email everyone" is a message with odd text in it, and that is all.
 */
import { addressesIn, addressOf, boardFor, isAutomatedSender, isForwarded, isRelayAddress, normalizeEmail, normalizePhone, oneLine, plainText, type MessageBody } from "./mail";
import { MAIL_SOURCES, type Classification, type ContactEvidence, type Source } from "./schema";

/**
 * What an applicant's reply is about. withdraw and no_contact stop everything. availability: they gave
 * the days or times they can work. pay: they asked what the job pays. question: anything else to answer.
 */
export const REPLY_INTENTS = ["withdraw", "no_contact", "availability", "pay", "question"] as const;
export type ReplyIntent = (typeof REPLY_INTENTS)[number];

/** The kinds a reading of a message's body may give it. The others are decided before a body is opened. */
export const READ_CLASSIFICATIONS = ["new_application", "employment_inquiry", "applicant_reply", "duplicate_notification", "status_update", "unrelated"] as const satisfies readonly Classification[];

export type Interpretation = {
  classification: Classification;
  source: Source;
  reason: string;
  name?: string;
  role?: string;
  sourceApplicationId?: string;
  phone?: string;
  location?: string;
  experience?: string;
  availability?: string;
  resume?: string;
  /** Addresses found, each with what kind it is and where it was. Header addresses are added by code, not by the reader. */
  addresses: Omit<ContactEvidence, "sourceMessageId">[];
  /** For a reply from an applicant. */
  replyIntent?: ReplyIntent;
  /** The message was forwarded by someone, so what is inside it is hearsay about who the applicant is. */
  forwarded: boolean;
  /** Who produced this reading. "model" only when the AI reader answered; its own fallback to the rules says "rule". */
  readBy?: "rule" | "model";
};

const LABEL = (names: string) => new RegExp(`^\\s*(?:${names})\\s*[:\\-]\\s*(.+)$`, "im");

function labelled(text: string, names: string): string | undefined {
  const match = text.match(LABEL(names));
  const value = match ? oneLine(match[1], 160) : "";
  return value || undefined;
}

const PHONE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/;
const HEADER_LINE = /^\s*(from|to|cc|bcc|sent|date|subject|reply-to)\s*:/i;

function roleFromSubject(subject: string): string | undefined {
  const patterns = [
    /new (?:application|applicant|candidate)(?: received)? for (?:the |your )?(.+?)(?: job| position| role)?\s*$/i,
    /applied (?:to|for) (?:the |your )?(.+?)(?: job| position| role)?\s*$/i,
    /new candidate:\s*.+? for (?:the |your )?(.+?)(?: job| position| role)?\s*$/i,
    /\bapplication for (?:the |your )?(.+?)(?: job| position| role)?\s*$/i,
  ];
  for (const pattern of patterns) {
    const match = subject.match(pattern);
    if (match) return oneLine(match[1], 120);
  }
  return undefined;
}

function nameFrom(subject: string, text: string): string | undefined {
  const found =
    labelled(text, "name|candidate|applicant|candidate name|applicant name") ??
    subject.match(/^(?:re:\s*)?(.{2,80}?) applied (?:to|for)\b/i)?.[1] ??
    subject.match(/new candidate:\s*(.{2,80}?) for\b/i)?.[1] ??
    text.match(/^\s*(.{2,80}?) (?:has )?applied (?:to|for)\b/im)?.[1];
  const name = found ? oneLine(found, 80) : "";
  // A "name" with an address or digits in it is not a name.
  return name && !/[@\d]/.test(name) && name.split(" ").length <= 6 ? name : undefined;
}

/**
 * What the person wrote in this reply, without the earlier messages their email program quoted under it
 * ("On Tuesday, Alpha Cleaning wrote:", "> " lines, Outlook's "From: … Sent: …" block). Those quoted lines are
 * the company's own words and footers (an "Unsubscribe" link among them), never the applicant's answer.
 */
export function replyBody(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (/^on\b.{0,200}\bwrote:?$/i.test(line) || /^-{2,}\s*(original|forwarded) message\s*-{2,}$/i.test(line) || /^_{8,}$/.test(line)) break;
    // Outlook: "From: …" followed within two lines by "Sent:" or "Date:".
    if (/^from:\s/i.test(line) && lines.slice(i + 1, i + 3).some((next) => /^(sent|date):\s/i.test(next.trim()))) break;
    if (line.startsWith(">")) continue;
    out.push(lines[i]);
  }
  return out.join("\n");
}

/**
 * Words that say an applicant with a withdrawal phrase in their message may still want the job: "please don't withdraw my
 * application", "no longer interested in nights", "I accepted another job but I can still do weekends", "should I withdraw
 * my application if I can't drive?". A person reads those.
 */
const STAYS = new RegExp(
  [
    String.raw`\b(?:don't|do not|didn't|did not|not|never|haven't|hasn't|without)\s+(?:yet\s+|want(?:ed)? to\s+|wish to\s+|going to\s+|trying to\s+|looking to\s+)*(?:withdraw(?:ing|n)?|accepted|found|cancel)\b`,
    String.raw`\bstill\s+(?:very |really )?(?:interested|want|would|like|available|hoping|open|looking|can|able|do|work)\b`,
    String.raw`\b(?:should|do|would|must|can) i (?:have to |need to |still )?(?:withdraw|cancel|reapply)\b|\bhow (?:do|can) i\b|\bwhat happens\b|\b(?:if|unless|until) i\b`,
    String.raw`\bno longer interested in (?!the (?:job|position|role|offer|opportunity|application|company)\b|(?:this|that|your|working|applying|pursuing|moving|continuing|it|being)\b)`,
    String.raw`\bbut (?:i|we)(?:'m| am| can| could| would|'d| want) (?!no longer\b|not\b|withdraw|like to (?:withdraw|thank)|to (?:withdraw|thank))`,
    String.raw`\bbut (?:i )?(?:changed|have changed|'ve changed) my mind\b`,
  ].join("|"),
);

/**
 * What a reply asks for, read by rule. Only plain words act on their own (withdrawing, or asking not to be
 * contacted); anything that merely contains a phrase like "not interested in weekends" or "found a job ad" is a
 * question a person reads, because a wrong withdrawal silently loses an applicant.
 */
export function replyIntentOf(text: string): ReplyIntent {
  const head = replyBody(text).slice(0, 1500).toLowerCase().replace(/[’`]/g, "'");
  if (/\b(stop (emailing|contacting|texting)( me)?|do not (contact|email) me|don'?t (contact|email) me|unsubscribe me|please unsubscribe|remove me from (your|the|this) (list|emails?|mailing list))\b/.test(head) || /^\s*(stop|unsubscribe)[.!]?\s*$/m.test(head)) return "no_contact";
  const plainWithdrawal = /\b(please withdraw|withdraw my application|i('d| would) like to withdraw|i('m| am) withdrawing|i want to withdraw|no longer interested|not interested anymore|not interested any more|not interested at this time|not interested in (the|this) (job|position|role|offer)|accepted (another|a different) (job|position|offer)|found another (job|position)|please cancel my application)\b/;
  // Said on its own line and nothing more: "I'm not interested." / "I already found a job."
  const wholeLine = /^\s*(thanks?[,!.]?\s*(but\s*)?)?(i'm|i am) not interested\s*[.!]?\s*$|^\s*(thanks?[,!.]?\s*(but\s*)?)?i already found (a|another) (job|position)\s*[.!]?\s*$/m;
  if ((plainWithdrawal.test(head) || wholeLine.test(head)) && !STAYS.test(head)) return "withdraw";
  if (/\b(what (does|do|would) (it|this|the job|the position|you) pay|how much (does|do|would) (it|this|the job|you) pay|pay rate|hourly rate|per hour|wage|salary|how much is the pay)\b/.test(head)) return "pay";
  if (/\b(i('m| am) (available|free)|i can (work|start|do)|available (on|every|any|mon|tue|wed|thu|fri|sat|sun|weekdays|weekends|mornings|afternoons|evenings)|my availability)\b/.test(head) && !/\?/.test(head.slice(0, 400))) return "availability";
  return "question";
}

/**
 * Reads a message by rule. `header` is what the sender and subject already said; null means the sender
 * is not a job board, so the body has to say this is an application for it to become one.
 */
export function interpretByRule(message: MessageBody, header: { source: Source; classification: Classification } | null): Interpretation {
  const text = plainText(message.text);
  const forwarded = isForwarded(message.subject);
  const resumeFile = message.attachments.find((file) => /resume|cv\b|curriculum/i.test(file.name) || /pdf|msword|officedocument|rtf/i.test(file.contentType));
  const resumeText = message.attachments.map((file) => (file.text ? plainText(file.text, 8000) : "")).join("\n");

  const addresses: Interpretation["addresses"] = [];
  for (const line of text.split("\n")) {
    const found = addressesIn(line);
    if (found.length === 0) continue;
    const isLabelled = /^\s*(e-?mail|email address|contact e-?mail|applicant e-?mail|candidate e-?mail)\s*[:\-]/i.test(line);
    for (const address of found) {
      // Quoted header lines in a forward name senders and recipients, not the applicant.
      if (HEADER_LINE.test(line) && !isLabelled) addresses.push({ address, kind: "unknown", where: "body: a quoted header line" });
      else if (boardFor(address)) addresses.push({ address, kind: isRelayAddress(address) ? "relay" : "notification", where: "body" });
      // A notice-only address, or one at a board Recruiter does not read, is never the applicant's own, labelled or not.
      else if (isAutomatedSender(address)) addresses.push({ address, kind: "notification", where: "body" });
      else addresses.push({ address, kind: isLabelled ? "direct" : "unknown", where: isLabelled ? "body: labelled Email" : "body: not labelled" });
    }
  }
  for (const address of addressesIn(resumeText)) {
    if (!isAutomatedSender(address) && !boardFor(address)) addresses.push({ address, kind: "direct", where: `resume: ${resumeFile?.name ?? "attachment"}` });
  }

  const phoneRaw = labelled(text, "phone|phone number|mobile|cell|tel") ?? text.match(PHONE)?.[0] ?? resumeText.match(PHONE)?.[0];
  const idRaw = labelled(text, "application id|candidate id|applicant id|reference id") ?? text.match(/(?:application|candidate|applicant)[_-]?id=([A-Za-z0-9-]{4,64})/i)?.[1];
  const base = {
    name: nameFrom(message.subject, text),
    role: labelled(text, "job title|position|role|job|applied for") ?? roleFromSubject(message.subject),
    sourceApplicationId: idRaw?.match(/[A-Za-z0-9-]{4,64}/)?.[0],
    phone: normalizePhone(phoneRaw) ?? undefined,
    location: labelled(text, "location|city|lives in"),
    experience: labelled(text, "experience|relevant experience|years of experience"),
    availability: labelled(text, "availability|available"),
    resume: resumeFile?.name,
    addresses,
    forwarded,
  };

  if (header) {
    const intent = header.classification === "applicant_reply" ? { replyIntent: replyIntentOf(text) } : {};
    return { ...base, ...intent, classification: header.classification, source: header.source, reason: header.classification === "applicant_reply" ? "A reply about an application, read by rule." : "A job board's notice, read by rule.", readBy: "rule" };
  }
  const words = `${message.subject}\n${text.slice(0, 3000)}`;
  // Applying: the person says they are applying, or sends a resume. Asking how to apply is an inquiry.
  const saysApplying = Boolean(resumeFile) || /\b(i('d| would) like to apply|i('m| am) (applying|interested in (the|your|a) .{0,60}(position|job|role|opening))|applying (for|to)|my (application|resume|résumé|cv)|attached (is )?my (resume|résumé|cv)|i (have )?applied|application for|applied (to|for)|new (application|applicant|candidate))\b/i.test(words);
  const asksAboutWork = /\b(are you|is (your|the) (company|team)|you guys|still) (hiring|looking for)|\b(looking for|need|want) (work|a job|jobs|employment)\b|\bjob (inquiry|enquiry|opening)s?\b|\bwork for you\b|\bjoin your team\b|\bhow (do|can) i apply\b|\b(open|available) (positions?|jobs?|roles?)\b|\bemployment\b/i.test(words);
  if (!saysApplying && !asksAboutWork) return { classification: "unrelated", source: "other", reason: "Nothing in it says a person is applying or asking about work.", addresses: [], forwarded, readBy: "rule" };
  const source: Source = forwarded ? "other" : "direct";
  if (!saysApplying) return { ...base, classification: "employment_inquiry", source, reason: "A person asking about work, who has not applied.", readBy: "rule" };
  return { ...base, classification: "new_application", source, reason: forwarded ? "Forwarded mail about an application." : "A person wrote in about applying.", readBy: "rule" };
}

/**
 * The checks every reading passes through, whoever made it. Values that are not in the message are
 * dropped, so a reader cannot invent a contact detail and a message cannot smuggle one in through a
 * model's answer.
 */
export function checked(read: Interpretation, message: MessageBody): Interpretation {
  const haystack = `${message.subject}\n${plainText(message.text)}\n${message.attachments.map((file) => file.text ?? "").join("\n")}\n${message.attachments.map((file) => file.name).join("\n")}`.toLowerCase();
  const present = (value: string | undefined, max: number) => {
    const cleaned = value ? oneLine(value, max) : "";
    return cleaned && haystack.includes(cleaned.toLowerCase()) ? cleaned : undefined;
  };
  const digits = haystack.replace(/[^\d]/g, "");
  const phone = normalizePhone(read.phone);
  const seen = new Set<string>();
  const addresses = read.addresses
    .map((entry) => ({ ...entry, address: normalizeEmail(entry.address), where: oneLine(entry.where, 80) }))
    .filter((entry) => {
      const key = `${entry.address}|${entry.kind}`;
      if (seen.has(key) || !haystack.includes(entry.address)) return false;
      seen.add(key);
      return true;
    })
    // A reader may not promote a board's own mailbox, a no-reply address, or any address at a board
    // Recruiter does not read, to "the applicant's address".
    .map((entry) => (entry.kind === "direct" && (boardFor(entry.address) || isAutomatedSender(entry.address)) ? { ...entry, kind: "unknown" as const } : entry));
  return {
    // Only the kinds a reading may give. Anything else (an invented kind, or one decided before a body is opened) is "unrelated".
    classification: (READ_CLASSIFICATIONS as readonly string[]).includes(read.classification) ? read.classification : "unrelated",
    source: (MAIL_SOURCES as readonly string[]).includes(read.source) ? read.source : "other",
    reason: oneLine(read.reason, 200),
    name: present(read.name, 80),
    role: present(read.role, 120),
    sourceApplicationId: present(read.sourceApplicationId, 64),
    phone: phone && digits.includes(phone.slice(-10)) ? phone : undefined,
    location: present(read.location, 80),
    experience: present(read.experience, 160),
    availability: present(read.availability, 160),
    resume: present(read.resume, 160),
    addresses,
    replyIntent: read.replyIntent && (REPLY_INTENTS as readonly string[]).includes(read.replyIntent) ? read.replyIntent : undefined,
    forwarded: read.forwarded || isForwarded(message.subject),
    readBy: read.readBy === "model" ? "model" : "rule",
  };
}

/** The addresses the headers offer, by kind. A From or Reply-To is never assumed to be the applicant. */
export function headerEvidence(message: Pick<MessageBody, "from" | "replyTo">, ours: readonly string[]): Omit<ContactEvidence, "sourceMessageId">[] {
  const out: Omit<ContactEvidence, "sourceMessageId">[] = [];
  for (const [raw, where] of [
    [message.from, "header: From"],
    [message.replyTo, "header: Reply-To"],
  ] as const) {
    const address = addressOf(raw);
    if (!address || ours.includes(address)) continue;
    if (isRelayAddress(address)) out.push({ address, kind: "relay", where });
    else if (boardFor(address) || isAutomatedSender(address)) out.push({ address, kind: "notification", where });
    else out.push({ address, kind: "unknown", where });
  }
  return out;
}
