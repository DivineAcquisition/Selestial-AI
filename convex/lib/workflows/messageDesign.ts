/**
 * How one workflow message is written: the communication designer's model (docs/workflows/06-communication-designer.md).
 * Each message a workflow sends is written one of four ways, chosen by the owner and published with the workflow:
 *
 *  - standard: the agent's own wording, exactly as before. The default.
 *  - exact ("Use my exact words"): a fixed template with approved merge fields. Code fills them in; nothing else changes.
 *  - personalize ("Personalize this template"): the template stays as written, and AI writes only the one sentence
 *    at {personal_line}, from approved facts and the owner's note.
 *  - instructions ("Write from instructions"): AI writes the body from the owner's instructions and approved facts.
 *    Prices, dates and the link go in as merge fields that code fills in, so AI never types them.
 *
 * Everything AI writes is checked by code before it can be used (`aiTextProblem`). Anything that fails falls back:
 * the personal line is left out, or the standard wording is used, and the reason is kept. A link stays "{link}" until
 * the outbox resolves it at the moment the message goes, so a template, a model's input, a Test run or a preview never
 * holds a live token. Footers that say who is writing and how to stop are added by the agent's own code, always.
 *
 * Pure, and safe to load in the browser: the editor checks and previews with the same functions the server uses.
 */
import { v } from "convex/values";

import { introducesSender, styleProblem, voiceProblem } from "../messaging/smsVoice";

export const MESSAGE_MODES = ["standard", "exact", "personalize", "instructions"] as const;
export type MessageMode = (typeof MESSAGE_MODES)[number];
export const AI_MODES: readonly MessageMode[] = ["personalize", "instructions"];

export const messageDesignValidator = v.object({
  mode: v.union(v.literal("standard"), v.literal("exact"), v.literal("personalize"), v.literal("instructions")),
  subject: v.optional(v.string()),
  body: v.optional(v.string()),
  /** personalize: what the personal line should do. instructions: what the message should say. */
  instructions: v.optional(v.string()),
});
export type MessageDesign = typeof messageDesignValidator.type;

export const STANDARD: MessageDesign = { mode: "standard" };

/** The writing modes in the owner's words, in the order the editor offers them. */
export const MODE_WORDS: Record<MessageMode, { label: string; detail: string }> = {
  standard: { label: "Standard wording", detail: "The agent's own wording, the same for everyone. No AI writes it." },
  exact: { label: "Use my exact words", detail: "Your template, with the details filled in. No AI writes it." },
  personalize: { label: "Personalize this template", detail: "Your template stays as written. AI adds one sentence where you put the personal line, checked before it's used." },
  instructions: { label: "Write from instructions", detail: "AI writes the message from your instructions and approved details. Prices, dates and the link are filled in by Selestial, never typed by AI." },
};

/** A detail a template may use. Code fills it in from the record; AI never types it. */
export type MergeField = {
  /** "{first_name}" */
  token: string;
  label: string;
  /** A fictional example, for previews and the Test run. */
  sample: string;
  /** What is used when the record has none, or null when the record always has one. */
  fallback: string | null;
  /** The body must include it. */
  required?: boolean;
  /** A fact the owner approved elsewhere (a price, a date): AI may place it, never type or change it. */
  protected?: boolean;
  /** Only in the body: a link has no place in a subject. */
  bodyOnly?: boolean;
};

export const PERSONAL_LINE = "{personal_line}";
export const LINK = "{link}";
/** What a preview, a Test run or a model ever sees in place of a private link. */
export const LINK_PREVIEW = "[secure link]";

export type MessageKind = "application_reminder" | "quote_reminder" | "proposal_reminder" | "inquiry_follow_up" | "client_update" | "client_check_in";

export type MessageSpec = {
  kind: MessageKind;
  /** "application reminder" */
  label: string;
  /** Who it goes to, in the owner's words. */
  audience: string;
  fields: MergeField[];
  /** The agent's standard wording, as a template: shown in the editor and used to start an exact template. */
  standard: { subject: string; body: string };
  /** What the agent's code adds to every message, in the owner's words. */
  locked: string[];
  limits: { subject: number; body: number; line: number; instructions: number };
  /** A figure in a template: prices must be the merge field, so a reminder always shows the record's own. */
  typedPrice: boolean;
  /** Labeled examples the Test run shows in place of AI writing. Never written by a model. */
  fixtures: { line: string; body: string };
};

export const APPLICATION_REMINDER_SPEC: MessageSpec = {
  kind: "application_reminder",
  label: "reminder",
  audience: "applicant",
  fields: [
    { token: "{first_name}", label: "Applicant first name", sample: "Maria", fallback: "there" },
    { token: "{role}", label: "Role", sample: "House Cleaner", fallback: null },
    { token: "{company}", label: "Company name", sample: "Oak Street Cleaning", fallback: null },
    { token: LINK, label: "Application link", sample: LINK_PREVIEW, fallback: null, required: true, bodyOnly: true },
  ],
  standard: {
    subject: "Reminder: your {role} application at {company}",
    body: "Hi {first_name},\n\nYour application for the {role} position at {company} is not finished yet. You can pick up where you left off:\n{link}\n\nIf you have any questions, reply to this email.",
  },
  locked: ["Every email ends with who is writing and how to stop: your sender name, and that it was sent by your hiring assistant."],
  limits: { subject: 160, body: 3000, line: 240, instructions: 600 },
  typedPrice: false,
  fixtures: {
    line: "Most applicants finish the form in about ten minutes.",
    body: "Hi {first_name},\n\nJust a reminder that your {role} application at {company} is waiting for you. It only takes a few minutes to finish:\n{link}\n\nReply to this email with any questions.",
  },
};

export const QUOTE_REMINDER_SPEC: MessageSpec = {
  kind: "quote_reminder",
  label: "quote reminder",
  audience: "customer",
  fields: [
    { token: "{first_name}", label: "Customer first name", sample: "Dana", fallback: "there" },
    { token: "{service}", label: "Service", sample: "Standard cleaning", fallback: null, protected: true },
    { token: "{price}", label: "Quote price", sample: "$180.00", fallback: null, protected: true },
    { token: "{valid_until}", label: "Quote open until", sample: "Friday, March 12", fallback: null, protected: true },
    { token: "{company}", label: "Company name", sample: "Oak Street Cleaning", fallback: null },
    { token: LINK, label: "Quote link", sample: LINK_PREVIEW, fallback: null, required: true, bodyOnly: true },
  ],
  standard: {
    subject: "Your quote from {company}",
    body: "Hi {first_name}, it's {company}. Checking in on your {service} quote ({price}). It's open until {valid_until}: {link} If you have a question about what's included, reply here and I'll answer it.",
  },
  locked: ["Your signature, or your company name on an email, is added after the message.", "The price, the service and the date come from the quote itself."],
  limits: { subject: 160, body: 640, line: 200, instructions: 600 },
  typedPrice: true,
  fixtures: {
    line: "If your plans have changed, just reply and I can adjust it.",
    body: "Hi {first_name}, a quick note about your {service} quote for {price}. It's open until {valid_until}, and you can review and accept it here: {link} Reply with any questions.",
  },
};

// The three below are used only by workflows a company makes itself (lib/workflows/custom).

export const PROPOSAL_REMINDER_SPEC: MessageSpec = {
  kind: "proposal_reminder",
  label: "proposal follow-up",
  audience: "customer",
  fields: [
    { token: "{first_name}", label: "Customer first name", sample: "Dana", fallback: "there" },
    { token: "{proposal}", label: "Proposal title", sample: "Office cleaning, 3 nights a week", fallback: "your proposal", protected: true },
    { token: "{valid_until}", label: "Proposal open until", sample: "Friday, March 12", fallback: "the date on the proposal", protected: true },
    { token: "{company}", label: "Company name", sample: "Oak Street Cleaning", fallback: null },
    { token: LINK, label: "Proposal link", sample: LINK_PREVIEW, fallback: null, required: true, bodyOnly: true },
  ],
  standard: {
    subject: "Your proposal from {company}",
    body: "Hi {first_name},\n\nI wanted to check in on the proposal we sent: {proposal}. It's open until {valid_until}, and you can read it and answer here:\n{link}\n\nIf you have a question about what's included, just reply to this email.",
  },
  locked: ["The proposal, its price and its date come from the proposal itself. The message never changes them."],
  limits: { subject: 160, body: 3000, line: 240, instructions: 600 },
  typedPrice: true,
  fixtures: {
    line: "If the schedule needs to change, tell me and I'll have it looked at.",
    body: "Hi {first_name}, a quick note about {proposal}. It's open until {valid_until}, and you can read it and answer here:\n{link}\n\nReply with any questions.",
  },
};

export const INQUIRY_FOLLOW_UP_SPEC: MessageSpec = {
  kind: "inquiry_follow_up",
  label: "inquiry follow-up",
  audience: "customer",
  fields: [
    { token: "{first_name}", label: "Customer first name", sample: "Dana", fallback: "there" },
    { token: "{service}", label: "Service", sample: "Standard cleaning", fallback: "cleaning", protected: true },
    { token: "{company}", label: "Company name", sample: "Oak Street Cleaning", fallback: null },
  ],
  standard: {
    subject: "Your cleaning request with {company}",
    body: "Hi {first_name}! It's {company}, following up on your {service} request. Reply here with a good time or any questions, and I'll take it from there.",
  },
  locked: ["Your signature, or your company name on an email, is added after the message."],
  limits: { subject: 160, body: 640, line: 200, instructions: 600 },
  typedPrice: true,
  fixtures: { line: "A few details about your home are all I need to give you a price.", body: "Hi {first_name}, it's {company}. I'm following up on your {service} request. Reply here with any questions." },
};

export const CLIENT_UPDATE_SPEC: MessageSpec = {
  kind: "client_update",
  label: "client message",
  audience: "client",
  fields: [
    { token: "{first_name}", label: "Client first name", sample: "Dana", fallback: "there" },
    { token: "{service}", label: "Service", sample: "Standard cleaning", fallback: "cleaning", protected: true },
    { token: "{visit_day}", label: "Visit day", sample: "Friday, March 12", fallback: "your visit day", protected: true },
    { token: "{visit_time}", label: "Visit time", sample: "9:00 AM", fallback: "the time on your visit", protected: true },
    { token: "{arrival}", label: "Arrival time or window", sample: "between 9:00 AM and 10:00 AM", fallback: "at the time you booked", protected: true },
    { token: "{sender}", label: "Who it is from", sample: "Oak Street Cleaning", fallback: null },
    { token: "{company}", label: "Company name", sample: "Oak Street Cleaning", fallback: null },
  ],
  standard: {
    subject: "About your visit with {company}",
    body: "Hi {first_name}, it's {company} about your {service} visit on {visit_day} at {visit_time}. Reply here with any questions.",
  },
  locked: ["The service, the day and the time come from the visit itself."],
  limits: { subject: 160, body: 640, line: 200, instructions: 600 },
  typedPrice: true,
  fixtures: { line: "Let us know if anything has changed at your home.", body: "Hi {first_name}, it's {company}. A note about your {service} visit on {visit_day} at {visit_time}. Reply with any questions." },
};

export const CLIENT_CHECK_IN_SPEC: MessageSpec = {
  kind: "client_check_in",
  label: "check-in",
  audience: "client",
  fields: [
    { token: "{first_name}", label: "Client first name", sample: "Dana", fallback: "there" },
    { token: "{company}", label: "Company name", sample: "Oak Street Cleaning", fallback: null },
  ],
  standard: {
    subject: "How is your cleaning going?",
    body: "Hi {first_name}, it's {company}. How is everything with your cleaning? Reply here and tell us if anything could be better. A person on our team reads every answer.",
  },
  locked: ["No offer, credit or discount can go out this way."],
  limits: { subject: 160, body: 640, line: 200, instructions: 600 },
  typedPrice: true,
  fixtures: { line: "We'd like your next visit to be just right.", body: "Hi {first_name}, it's {company}. We'd like to know how your cleaning is going. Reply here any time." },
};

export const MESSAGE_SPECS: Record<MessageKind, MessageSpec> = {
  application_reminder: APPLICATION_REMINDER_SPEC,
  quote_reminder: QUOTE_REMINDER_SPEC,
  proposal_reminder: PROPOSAL_REMINDER_SPEC,
  inquiry_follow_up: INQUIRY_FOLLOW_UP_SPEC,
  client_update: CLIENT_UPDATE_SPEC,
  client_check_in: CLIENT_CHECK_IN_SPEC,
};

/** What the agent's standard wording is, as a design an owner can start editing from. */
export function startingTemplate(spec: MessageSpec): { subject: string; body: string } {
  return { ...spec.standard };
}

const tokensIn = (text: string) => [...text.matchAll(/\{([^{}]*)\}/g)].map((match) => `{${match[1]}}`);
const count = (text: string, token: string) => text.split(token).length - 1;
const PRICE = /[$€£]\s?\d|\d\s?(dollars|usd)\b/i;

/** A clean copy of a design: only the parts its mode uses, trimmed. */
export function cleanDesign(design: MessageDesign | undefined): MessageDesign {
  if (!design || design.mode === "standard") return STANDARD;
  const subject = (design.subject ?? "").replace(/[\r\n]+/g, " ").trim();
  const body = (design.body ?? "").replace(/\r\n/g, "\n").trim();
  const instructions = (design.instructions ?? "").replace(/\r\n/g, "\n").trim();
  if (design.mode === "exact") return { mode: "exact", subject, body };
  if (design.mode === "personalize") return { mode: "personalize", subject, body, ...(instructions ? { instructions } : {}) };
  return { mode: "instructions", subject, instructions };
}

/** Checks a design against its message. Returns the words a person reads, or null. */
const priceProblem = (spec: MessageSpec) => (spec.fields.some((field) => field.token === "{price}") ? "Use {price} instead of typing a price, so it always matches the quote." : "This message can't state a price.");

export function designProblem(input: MessageDesign | undefined, spec: MessageSpec): string | null {
  const design = cleanDesign(input);
  if (design.mode === "standard") return null;
  const label = spec.label;
  const subject = design.subject ?? "";
  if (!subject) return `Write the ${label}'s subject.`;
  if (subject.length > spec.limits.subject) return `The subject is too long: at most ${spec.limits.subject} characters.`;
  const known = new Set(spec.fields.map((field) => field.token));
  for (const token of tokensIn(subject)) {
    if (!known.has(token)) return `The subject uses ${token}, which Selestial can't fill in.`;
    if (spec.fields.find((field) => field.token === token)?.bodyOnly) return `${token} can't go in the subject. Put it in the message.`;
  }
  if (spec.typedPrice && PRICE.test(subject)) return priceProblem(spec);
  if (design.mode === "instructions") {
    const instructions = design.instructions ?? "";
    if (instructions.length < 20) return "Write a sentence or two of instructions: what the message should say, and how.";
    if (instructions.length > spec.limits.instructions) return `The instructions are too long: at most ${spec.limits.instructions} characters.`;
    if (/https?:\/\/|www\./i.test(instructions)) return "Instructions can't include a link. Selestial adds the right link itself.";
    return null;
  }
  const body = design.body ?? "";
  if (!body) return `Write the ${label}'s message.`;
  if (body.length > spec.limits.body) return `The message is too long: at most ${spec.limits.body} characters.`;
  for (const token of tokensIn(body)) {
    if (token === PERSONAL_LINE && design.mode === "personalize") continue;
    if (token === PERSONAL_LINE) return `${PERSONAL_LINE} is only for "Personalize this template".`;
    if (!known.has(token)) return `The message uses ${token}, which Selestial can't fill in. Use ${spec.fields.map((field) => field.token).join(", ")}.`;
  }
  for (const field of spec.fields) if (field.required && count(body, field.token) === 0) return `The message must include ${field.token}, the ${field.label.toLowerCase()}.`;
  if (count(body, LINK) > 1) return `Use ${LINK} once.`;
  if (spec.typedPrice && PRICE.test(body)) return priceProblem(spec);
  if (/https?:\/\/|www\./i.test(body)) return known.has(LINK) ? `Use ${LINK} instead of typing a link. Each person gets their own private link when the message goes.` : "This message can't include a link.";
  if (design.mode === "personalize") {
    if (count(body, PERSONAL_LINE) !== 1) return `Put ${PERSONAL_LINE} once in the message, where AI's sentence goes.`;
    const note = design.instructions ?? "";
    if (note.length > spec.limits.instructions) return `The note for AI is too long: at most ${spec.limits.instructions} characters.`;
    if (/https?:\/\/|www\./i.test(note)) return "The note for AI can't include a link.";
  }
  return null;
}

/** The values for one message, by token. Missing or empty means the record has none. */
export type MergeValues = Partial<Record<string, string | null>>;

/** The fictional values a preview and the Test run use, with the company's real name. */
export function sampleValues(spec: MessageSpec, company?: string): MergeValues {
  return Object.fromEntries(spec.fields.map((field) => [field.token, (field.token === "{company}" || field.token === "{sender}") && company ? company : field.sample]));
}

export type Rendered = { subject: string; body: string; missing: { token: string; label: string; used: string }[] };

/** Fills in a template's fields. "{link}" is kept for the sender, which puts each person's own link in at send time. */
export function fillIn(text: string, spec: MessageSpec, values: MergeValues, missing: Rendered["missing"] = []): string {
  return text.replace(/\{([^{}]*)\}/g, (whole) => {
    if (whole === LINK) return LINK;
    const field = spec.fields.find((row) => row.token === whole);
    if (!field) return whole;
    const value = values[whole]?.trim();
    if (value) return value;
    const used = field.fallback ?? "";
    if (!missing.some((row) => row.token === whole)) missing.push({ token: whole, label: field.label, used });
    return used;
  });
}

/** Takes the personal line out of a template, with the space it leaves: what goes when AI's sentence can't be used. */
export function withoutPersonalLine(body: string): string {
  return body
    .replace(/[ \t]*\{personal_line\}[ \t]*/g, (match, offset: number, whole: string) => {
      const before = whole[offset - 1];
      const after = whole[offset + match.length];
      return before && before !== "\n" && after && after !== "\n" ? " " : "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The words of one message under a design. `written` is what AI wrote and code accepted: the personal line, or the
 * body. Without it, personalize leaves the line out and instructions uses the standard wording.
 */
export function compose(input: MessageDesign | undefined, spec: MessageSpec, values: MergeValues, written?: { line?: string | null; body?: string | null }): Rendered & { fallback: boolean } {
  const design = cleanDesign(input);
  const missing: Rendered["missing"] = [];
  const subjectOf = (template: string) => fillIn(template, spec, values, missing).replace(/\s+/g, " ").trim();
  if (design.mode === "standard" || (design.mode === "instructions" && !written?.body)) {
    const subject = design.mode === "instructions" ? design.subject! : spec.standard.subject;
    return { subject: subjectOf(subject), body: fillIn(spec.standard.body, spec, values, missing), missing, fallback: design.mode === "instructions" };
  }
  if (design.mode === "instructions") return { subject: subjectOf(design.subject!), body: fillIn(written!.body!, spec, values, missing), missing, fallback: false };
  const template = design.body!;
  if (design.mode === "personalize") {
    const line = written?.line?.trim();
    const body = line ? template.replace(PERSONAL_LINE, line) : withoutPersonalLine(template);
    return { subject: subjectOf(design.subject!), body: fillIn(body, spec, values, missing), missing, fallback: !line };
  }
  return { subject: subjectOf(design.subject!), body: fillIn(template, spec, values, missing), missing, fallback: false };
}

/** For a screen: the words with the link shown as "[secure link]". */
export function forDisplay(text: string): string {
  return text.split(LINK).join(LINK_PREVIEW);
}

// ── What AI wrote, checked by code ────────────────────────────────────────────────────────────────

const PROMISE = /\bguarantee|\bpromise\b|\bdefinitely\b|\bfor sure\b|\bdiscount|\bfree\b|\bcoupon|\bdeal\b|\bspecial offer|\blimited time\b|\bwaive/i;
const HIRING = /\b(hired|you'?re hired|offer(ed)?|congratulations|shortlist(ed)?|approved|accepted|rejected|not (moving|selected)|guarantee[ds]?)\b/i;
const PRESSURE = /\b(last chance|act now|hurry|expires? (today|tonight|soon)|final notice|urgent)\b/i;

/**
 * Whether what AI wrote may be used. `part` says what it wrote: one sentence, or the whole body. `approved` is the
 * text the owner approved for it (their note or instructions, the role's details): a figure must come from there.
 * `company` is the name the message is sent as. Returns why not, or null.
 */
export function aiTextProblem(text: string, spec: MessageSpec, part: "line" | "body", approved: string, company = ""): string | null {
  const words = text.trim();
  if (!words) return "AI wrote nothing.";
  const limit = part === "line" ? spec.limits.line : spec.limits.body;
  if (words.length > limit) return "What AI wrote was too long.";
  if (/https?:\/\/|www\.|\.(com|net|org|io)\b/i.test(words)) return "What AI wrote contained a link.";
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(words)) return "What AI wrote contained an email address.";
  if (/(\+?\d[\d\s().-]{7,}\d)/.test(words)) return "What AI wrote contained a phone number.";
  if (/\bstop\b/i.test(words) && /\breply\b/i.test(words)) return "What AI wrote told them how to opt out. Selestial adds that itself.";
  const tokens = tokensIn(words);
  if (part === "line" && tokens.length) return "The personal line used a merge field. It must be plain words.";
  if (part === "line" && words.split(/(?<=[.!?])\s+/).filter(Boolean).length > 2) return "The personal line was more than one or two sentences.";
  if (part === "body") {
    const known = new Set(spec.fields.map((field) => field.token));
    const unknown = tokens.find((token) => !known.has(token));
    if (unknown) return `What AI wrote used ${unknown}, which Selestial can't fill in.`;
    for (const field of spec.fields) if (field.required && count(words, field.token) !== 1) return `What AI wrote didn't include ${field.token} exactly once.`;
  }
  // Who is writing: the company or its assistant, never an invented person or a role. The other fields are code's to fill.
  const names = [company || "The company"];
  const read = words.replaceAll("{company}", names[0]).replaceAll("{sender}", names[0]).replace(/\{[a-z_]+\}/g, "them");
  if (part === "line" && (/^(hi|hey|hello|dear)\b/i.test(words) || introducesSender(read, names))) return "The personal line greeted them or said who is writing. The template around it already does.";
  const voice = voiceProblem(read, { names, approved });
  if (voice) return `What AI wrote can't be used. ${voice}`;
  // Prices, dates and other figures come from the record through merge fields. AI may not type one, unless the owner's
  // own approved words state it.
  const lower = approved.toLowerCase();
  for (const figure of words.match(/[$€£]\s?\d[\d,.]*|\d[\d,.:]*\s?(%|am|pm|hours?|days?|weeks?|minutes?)?/gi) ?? []) {
    const digits = figure.match(/\d[\d,.:]*/)?.[0] ?? figure;
    if (!lower.includes(figure.toLowerCase().trim()) && !lower.includes(digits)) return `What AI wrote stated "${figure.trim()}", which isn't in what you approved. Prices and dates come from the record.`;
  }
  if (PROMISE.test(words) && !PROMISE.test(approved)) return "What AI wrote made a promise or an offer you didn't approve.";
  if (PRESSURE.test(words)) return "What AI wrote pressured them.";
  const style = styleProblem(read, spec.limits.body > 1000 ? "email" : "sms");
  if (style) return `What AI wrote can't be used. ${style}`;
  if (spec.kind === "application_reminder" && HIRING.test(words)) return "What AI wrote spoke of a hiring decision, which only a person makes.";
  return null;
}

// ── For the editor ────────────────────────────────────────────────────────────────────────────────

/** Where a design's words come from when the owner switches mode: keep what they wrote where it still fits. */
export function switchMode(design: MessageDesign | undefined, mode: MessageMode, spec: MessageSpec): MessageDesign {
  const current = design ?? STANDARD;
  if (mode === "standard") return STANDARD;
  const start = startingTemplate(spec);
  const subject = current.subject || start.subject;
  if (mode === "instructions") return { mode, subject, instructions: current.instructions ?? "" };
  const body = current.body || start.body;
  if (mode === "exact") return { mode, subject, body: withoutPersonalLine(body) };
  const withLine = body.includes(PERSONAL_LINE) ? body : insertPersonalLine(body);
  return { mode, subject, body: withLine, ...(current.instructions ? { instructions: current.instructions } : {}) };
}

/** Puts the personal line after the first paragraph, or after the first sentence of a one-paragraph message. */
export function insertPersonalLine(body: string): string {
  const paragraphs = body.split(/\n\n/);
  if (paragraphs.length > 2) return [paragraphs[0], paragraphs[1], PERSONAL_LINE, ...paragraphs.slice(2)].join("\n\n");
  if (paragraphs.length === 2) return [paragraphs[0], PERSONAL_LINE, paragraphs[1]].join("\n\n");
  const at = body.search(/(?<=[.!?])\s+/);
  return at === -1 ? `${body} ${PERSONAL_LINE}` : `${body.slice(0, at)} ${PERSONAL_LINE}${body.slice(at)}`;
}

/** One line for a review: how the message is written. */
export function designSummary(input: MessageDesign | undefined): string {
  const design = cleanDesign(input);
  return MODE_WORDS[design.mode].label;
}

/** A fingerprint of the words, so a change to them is a change to the workflow. */
export function designFingerprint(input: MessageDesign | undefined): string {
  const design = cleanDesign(input);
  if (design.mode === "standard") return "standard";
  let hash = 0;
  for (const ch of JSON.stringify(design)) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) | 0;
  return `${design.mode}:${(hash >>> 0).toString(36)}`;
}

/** Whether two designs say the same thing. */
export function sameDesign(a: MessageDesign | undefined, b: MessageDesign | undefined): boolean {
  return JSON.stringify(cleanDesign(a)) === JSON.stringify(cleanDesign(b));
}
