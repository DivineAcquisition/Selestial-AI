/**
 * Filling in a notice's words, and checking the ones a company writes. The same code makes the preview in Settings, the
 * captured test and the message that goes, so what somebody approved is what is sent.
 *
 * A value comes from the record and is never read as more template: a client called "{link}", or a service with an address
 * in its name, adds neither a link nor a place to put one. Pure, so the browser shows exactly what the server will say.
 */
import { userError } from "../errors";
import { countSegments } from "../messagingBilling/segments";
import { styleProblem } from "../messaging/smsVoice";
import { RULES, VARIABLES, type NoticeChannel, type RuleKey, type Variable, type Words } from "./catalog";

export type Vars = Partial<Record<Variable, string>>;

export const LIMITS: Record<keyof Words, number> = { sms: 320, subject: 120, preheader: 140, email: 1500, action: 40 };
/** The unfilled link, kept until the message goes. */
export const LINK = "{link}";
const FIELD = /\{([^{}]*)\}/g;
const ADDRESS = /https?:|www\.|\b[a-z0-9-]+\.(?:com|io|net|org|co|link|us|biz|info|app)\b/i;

/** One plain line from the record, without anything that could read as markup, a field or a web address. */
export function safeValue(value: string, max = 160): string {
  return value
    .replace(/https?:\/\/\S*/gi, " ")
    .replace(/[{}<>\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Fills the fields in once. A field the record has no value for is an error in the caller: nothing goes out with a hole in it. */
export function fill(text: string, vars: Vars): string {
  return text.replace(FIELD, (_, name: string) => {
    if (name === "link") return LINK;
    const value = vars[name as Variable];
    if (value === undefined || value.trim() === "") throw new Error(`This notice has no value for {${name}}.`);
    return safeValue(value, name === "change" ? 600 : 160);
  });
}

/** The fields a set of words uses, for the channel it is for. */
export function fieldsIn(words: Words, channel: NoticeChannel): Set<string> {
  const parts = channel === "sms" ? [words.sms] : [words.subject, words.preheader, words.email];
  return new Set(parts.flatMap((part) => [...part.matchAll(FIELD)].map((match) => match[1])));
}

export type Filled = { channel: NoticeChannel; body: string; subject?: string; frame?: { action?: string; preheader?: string } };

/** One notice in one channel's words, with the link still to come. */
export function compose(words: Words, channel: NoticeChannel, vars: Vars): Filled {
  if (channel === "sms") return { channel, body: fill(words.sms, vars) };
  const body = fill(words.email, vars);
  return {
    channel,
    body,
    subject: fill(words.subject, vars).slice(0, 200),
    frame: { ...(words.action.trim() && body.includes(LINK) ? { action: safeValue(words.action, LIMITS.action) } : {}), ...(words.preheader.trim() ? { preheader: fill(words.preheader, vars).slice(0, 200) } : {}) },
  };
}

export type WordsProblem = { part: keyof Words; words: string };

/** What is wrong with a company's own words, part by part. Empty: they can be published. */
export function problemsIn(rule: RuleKey, words: Words): WordsProblem[] {
  const info = RULES[rule];
  const out: WordsProblem[] = [];
  if (!info.words) return [{ part: "email", words: "These words are set somewhere else." }];
  const add = (part: keyof Words, why: string) => void out.push({ part, words: why });
  const parts: (keyof Words)[] = [...(info.channels.includes("sms") ? (["sms"] as const) : []), ...(info.channels.includes("email") ? (["subject", "preheader", "email", "action"] as const) : [])];
  for (const part of parts) {
    const text = words[part];
    if (text.length > LIMITS[part]) add(part, `Keep it to ${LIMITS[part]} characters.`);
    if (/[<>]/.test(text)) add(part, "Write plain text, without < or >.");
    if (ADDRESS.test(text)) add(part, "Leave web addresses out. The person's own private link is {link}.");
    for (const [, name] of text.matchAll(FIELD)) {
      if (!(name in VARIABLES)) add(part, `{${name}} isn't something this can fill in.`);
      else if (!info.variables.includes(name as Variable)) add(part, `{${name}} isn't known for this notice.`);
      else if (part !== "sms" && part !== "email" && name === "link") add(part, "The link goes in the message, not here.");
    }
    if (/[{}]/.test(text.replace(FIELD, ""))) add(part, "Close each {field}, or take the brace out.");
    if (/reply\s+["\u201c]?cancel\b/i.test(text)) add(part, "Don't ask for the word CANCEL: phone companies read it as a request to stop all texts. Point to the visit page instead.");
  }
  for (const channel of info.channels) {
    const part = channel === "sms" ? "sms" : "email";
    if (words[part].trim().length < 10) {
      add(part, "Write at least a few words.");
      continue;
    }
    const used = fieldsIn(words, channel);
    for (const name of info.required) if (!used.has(name)) add(part, `Include {${name}}: ${VARIABLES[name].charAt(0).toLowerCase()}${VARIABLES[name].slice(1)}.`);
    const style = styleProblem(words[part].replace(FIELD, "x"), channel);
    if (style) add(part, style);
    if ((words[part].match(/\{link\}/g) ?? []).length > 1) add(part, "Use {link} once.");
  }
  if (info.channels.includes("email") && !words.subject.trim()) add("subject", "Write a subject.");
  if (words.email.includes(LINK) && info.channels.includes("email")) {
    if (!words.action.trim()) add("action", "Name the button, for example \u201cManage visit\u201d.");
    if (!words.email.split("\n").some((line) => line.trim() === LINK)) add("email", "Put {link} on a line of its own. It becomes the button.");
  }
  if (/\b(?:powered by|selestial)\b/i.test(words.action)) add("action", "Name what the button does.");
  return out;
}

export function checkedWords(rule: RuleKey, words: Words): Words {
  const clean: Words = {
    sms: words.sms.replace(/\s+/g, " ").trim(),
    subject: words.subject.replace(/\s+/g, " ").trim(),
    preheader: words.preheader.replace(/\s+/g, " ").trim(),
    email: words.email.replace(/\r\n/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").trim(),
    action: words.action.replace(/\s+/g, " ").trim(),
  };
  const problem = problemsIn(rule, clean)[0];
  if (problem) throw userError(problem.words);
  return clean;
}

/** About how long a private link is, so an estimate counts it: the site's address, the path and a signed token. */
export const LINK_LENGTH = 96;

/** How a text will be billed: its segments, and the cost in units of $0.0001 at the company's rate. */
export function estimateSms(body: string, perSegment: number): { segments: number; encoding: "gsm7" | "ucs2"; characters: number; cost: number } {
  const text = body.replace(LINK, "x".repeat(LINK_LENGTH));
  const count = countSegments(text);
  return { segments: count.segments, encoding: count.encoding, characters: text.length, cost: count.segments * perSegment };
}

/** Made-up facts for a preview. Never a real client's. */
export const SAMPLE_VARS: Required<Vars> = {
  first_name: "Maya",
  company: "Your business",
  service: "Standard clean",
  when: "Thursday, January 14, between 9 and 11 AM",
  old_when: "Wednesday, January 13 at 9 AM",
  day: "Thursday, January 14",
  window: "between 9 and 11 AM",
  time: "9:12 AM",
  eta: "11:20 AM",
  who: "Your cleaner is",
  arrival: "around 9:40 AM",
  change: "Your service is paused from Monday, January 18. These visits won't happen: Jan 21 and Jan 28.",
  paid: "Nothing is due today.",
  deadline: "2:45 PM",
  link: LINK,
};
