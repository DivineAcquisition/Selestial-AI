/**
 * The words of every message around a booked sales call (docs/sales/demo-follow-up.md, "Copy"). Pure.
 *
 * Two voices. "Selestial" sends the appointment's facts, as a small designed email. "Malik @ Selestial" sends a short
 * plain note with one question. Every sentence here is written by a person and chosen by rules; nothing is generated
 * when a message goes. A detail that isn't known is left out, and everything a person typed is escaped.
 */
import { cleanAnswer, displayCompany, firstName, type DemoTopic } from "../answers";
import type { DemoFocus } from "../booking";
import { sha256 } from "../../agreements/hash";
import { action, divider, escapeHtml, facts, FONT, lead, oneLine, paragraph, renderEmail, TOKENS, webAddress, type Block } from "../../email/kit";
import type { StepKind } from "./schema";
import { isTomorrow, whenOf, type When } from "./time";

export const FOUNDER = "Malik Sannie";
export const FOUNDER_NAME = "Malik @ Selestial";

// ── Links ────────────────────────────────────────────────────────────────────────────────────────

const MEETING_HOSTS: { host: RegExp; name: string }[] = [
  { host: /^meet\.google\.com$/, name: "Google Meet" },
  { host: /^([a-z0-9-]+\.)?zoom\.us$/, name: "Zoom" },
  { host: /^teams\.(microsoft|live)\.com$/, name: "Microsoft Teams" },
  { host: /^(app\.)?cal\.com$/, name: "Cal Video" },
];

/** A join link only when it is https, on a meeting service Selestial knows, and names a meeting. Anything else is no link. */
export function joinLink(url: string | null | undefined): { url: string; name: string } | null {
  const safe = webAddress(url);
  if (!safe) return null;
  try {
    const at = new URL(safe);
    if (at.protocol !== "https:" || at.username || at.password || at.port || at.pathname.length < 2) return null;
    const known = MEETING_HOSTS.find((row) => row.host.test(at.hostname));
    return known ? { url: at.toString(), name: known.name } : null;
  } catch {
    return null;
  }
}

/** Text with any web address taken down to its site, for a log or a staff screen. */
export const maskLinks = (text: string) => text.replace(/https?:\/\/([^\s/<>"]+)[^\s<>"]*/g, "https://$1/…");
export const maskEmail = (email: string) => email.replace(/^(.)[^@]*(@.*)$/, "$1•••$2");
export const maskPhone = (phone: string) => `•••${phone.slice(-4)}`;

// ── What a message may know ──────────────────────────────────────────────────────────────────────

export type Known = {
  name: string | null;
  company: string | null;
  focus: DemoFocus | null;
  topic: DemoTopic | null;
  tools: string | null;
  teamSize: string | null;
};

/** What a founder draft was written from. When it changes, the draft is out of date. */
export const basisOf = (known: Known) => sha256(JSON.stringify([known.company, known.focus, known.topic, known.tools, known.teamSize])).slice(0, 24);

export type Appointment = { now: number; start: number; end: number; zone: string; joinUrl: string | null; reschedule: string | null; cancel: string | null; manage: string | null };
export type Rendered = { sender: "selestial" | "malik"; subject: string; preheader: string; text: string; html: string };

const companyOr = (known: Known, otherwise = "your company") => displayCompany(known.company) ?? otherwise;
const hi = (known: Known, word: "Hi" | "Hey") => `${word} ${firstName(known.name, known.company) ?? "there"},`;
const subjectLine = (text: string) => oneLine(cleanAnswer(text, 200));

// ── Selestial: the appointment ───────────────────────────────────────────────────────────────────

/** What the call will cover, one line, only for a stated interest. */
function agendaLine(known: Known): string {
  const company = companyOr(known);
  if (known.topic === "commercial") return `We’ll spend the call on how ${company} could reach more commercial properties and follow up with them.`;
  if (known.topic === "quality") return `We’ll spend the call on how ${company} could check that each job was done before it’s marked complete.`;
  switch (known.focus) {
    case "hiring":
      return `We’ll spend the call on how ${company} could handle cleaner applications, from the first response to scheduling an interview.`;
    case "leads":
      return `We’ll spend the call on how ${company} could handle a new inquiry, from the first question to a quote and the follow-up.`;
    case "team":
      return `We’ll spend the call on what happens at ${company} when a cleaner calls out, from finding a replacement to updating the customer.`;
    case "retention":
      return `We’ll spend the call on how ${company} could follow up when a customer cancels or skips a clean.`;
    default:
      return "We’ll start with whichever part of your week you’d like to see first.";
  }
}

/** The day-before line about what they'll see. Left out when what they want isn't known. */
function sampleLine(known: Known): string | null {
  if (known.topic) return null;
  switch (known.focus) {
    case "hiring":
      return "We’ll use a sample cleaner application so you can see the steps an applicant would take. You don’t need to bring any applicant information.";
    case "leads":
      return "We’ll use a sample inquiry so you can see it go from the first question to a quote. You don’t need to bring any customer information.";
    case "team":
      return "We’ll use a sample callout so you can see how a replacement is found. You don’t need to bring any schedule or team information.";
    case "retention":
      return "We’ll use a sample cancellation so you can see the follow-up. You don’t need to bring any customer information.";
    default:
      return null;
  }
}

function links(rows: { label: string; url: string | null }[]): Block {
  const safe = rows.map((row) => ({ ...row, url: webAddress(row.url) })).filter((row) => row.url);
  if (!safe.length) return { html: "", text: "" };
  return {
    html: `<p style="margin:0;font-family:${FONT};font-size:14px;line-height:22px;color:${TOKENS.secondary};" class="sx-sub">${safe.map((row) => `<a href="${escapeHtml(row.url!)}" target="_blank" style="color:${TOKENS.violetDeep};text-decoration:underline;" class="sx-link">${escapeHtml(row.label)}</a>`).join(" &middot; ")}</p>`,
    text: safe.map((row) => `${row.label}: ${row.url}`).join("\n"),
  };
}

const NO_LINK = "Your meeting link isn’t ready yet. We’re adding it to your booking, and you can check it there.";

export type AppointmentKind = Extract<StepKind, "confirmation" | "reminder_day" | "join" | "rescheduled" | "canceled">;

/** `postal` is Selestial's address, shown with why they got it. Null when the message can't honestly be written (a join reminder with no link). */
export function appointmentEmail(kind: AppointmentKind, known: Known, at: Appointment, frame: { postal: string; markUrl: string | null }): Rendered | null {
  const when = whenOf(at.start, at.end, at.zone);
  const join = joinLink(at.joinUrl);
  const change = [
    { label: "Reschedule", url: at.reschedule },
    { label: "Cancel", url: at.cancel },
  ];
  const lines = (...text: string[]): Block => ({ html: text.map((line) => lead(line).html).join(""), text: text.join("\n") });
  const missing = at.manage ? [paragraph(NO_LINK), links([{ label: "Your booking", url: at.manage }])] : [];
  const out = (subject: string, preheader: string, blocks: Block[]): Rendered => {
    const mail = renderEmail({ identity: { kind: "platform", markUrl: frame.markUrl }, preheader, blocks, surface: "white", footer: { reason: `You’re getting this because you booked a call with Selestial. Selestial, ${frame.postal}` } });
    return { sender: "selestial", subject: subjectLine(subject), preheader, text: mail.text, html: mail.html };
  };
  const sign = paragraph("Selestial");
  switch (kind) {
    case "confirmation": {
      const table = facts([
        { label: "Date", value: when.fullDate },
        { label: "Time", value: `${when.range} ${when.zone}` },
        { label: "With", value: `${FOUNDER}, founder of Selestial` },
        ...(join ? [{ label: "Where", value: join.name }] : []),
      ]);
      return out(`Your call with Malik is confirmed for ${when.weekday}, ${when.monthDay}`, `${when.time} ${when.zone} · ${when.minutes} minutes with ${FOUNDER}`, [
        lead(hi(known, "Hi")),
        lead(`You’re booked with ${FOUNDER}, founder of Selestial.`),
        table,
        paragraph(agendaLine(known)),
        ...(join ? [action({ label: `Join ${join.name}`, url: join.url })] : missing),
        links(change),
        divider(),
        sign,
      ]);
    }
    case "reminder_day": {
      const tomorrow = isTomorrow(at.now, at.start, at.zone);
      const sample = sampleLine(known);
      return out(tomorrow ? `Tomorrow at ${when.time} ${when.zone} with Malik` : `${when.weekday} at ${when.time} ${when.zone} with Malik`, `${when.weekday}, ${when.monthDay} · ${when.range} ${when.zone}`, [
        lead(hi(known, "Hi")),
        lead(`Your Selestial call is ${tomorrow ? `tomorrow, ${when.weekday}, ${when.monthDay},` : `on ${when.weekday}, ${when.monthDay},`} at ${when.time} ${when.zone}.`),
        ...(sample ? [paragraph(sample)] : []),
        ...(join ? [action({ label: "Join meeting", url: join.url })] : missing),
        links(change),
        divider(),
        sign,
      ]);
    }
    case "join": {
      if (!join) return null;
      return out(`Your meeting link for ${when.time} ${when.zone}`, `Your call with Malik starts at ${when.time} ${when.zone}`, [
        lead(hi(known, "Hi")),
        lead(`Your call with Malik starts at ${when.time} ${when.zone}.`),
        action({ label: "Join meeting", url: join.url }),
        ...(at.reschedule ? [links([{ label: "Need another time? Reschedule here", url: at.reschedule }])] : []),
        divider(),
        sign,
      ]);
    }
    case "rescheduled":
      return out(`Your new time with Malik is ${when.weekday}, ${when.monthDay} at ${when.time}`, `${when.range} ${when.zone}`, [
        lines(`${hi(known, "Hi")} your call has moved to ${when.fullDate} at ${when.time} ${when.zone}.`),
        ...(join ? [action({ label: "Join meeting", url: join.url })] : missing),
        ...(join ? [links([{ label: "Manage booking", url: at.manage }])] : []),
        divider(),
        sign,
      ]);
    case "canceled":
      return out("Your Selestial call has been canceled", `${when.weekday}, ${when.monthDay} at ${when.time} ${when.zone}`, [
        lines(`${hi(known, "Hi")} the call scheduled for ${when.weekday}, ${when.monthDay} at ${when.time} ${when.zone} has been canceled. We’ve stopped reminders for this appointment.`),
        divider(),
        sign,
      ]);
  }
}

// ── Malik: a personal note ───────────────────────────────────────────────────────────────────────

export type Note = { subject: string; body: string };
export type HiringVersion = "preferred" | "tools" | "role";

const SIGNATURE = "Malik\nFounder, Selestial";
const usesTexts = (tools: string | null) => tools === "Spreadsheets/texts";

/**
 * The one note before the call: what they said they want, one question only they can answer, and what the demo will do
 * with the answer. The recruiting video belongs to hiring and nothing else, once.
 */
export function prepNote(known: Known, options: { video: string | null; hiringVersion: HiringVersion }): Note {
  const hey = hi(known, "Hey");
  const company = companyOr(known);
  const named = displayCompany(known.company);
  const note = (subject: string, ...paragraphs: (string | null)[]): Note => ({ subject: subjectLine(subject), body: [hey, ...paragraphs.filter((p): p is string => p !== null), SIGNATURE].join("\n\n") });
  const video = webAddress(options.video);

  if (known.topic === "commercial")
    return note("Which properties do you want to reach?", "You mentioned commercial work is what you’d like help with. Which type of property do you most want to reach first: offices, medical, apartments, something else?", "I’ll use that one on our call and show you how you’d find them and follow up.");
  if (known.topic === "quality")
    return note("How do you know a job is done?", "You mentioned quality is what you’d like to cover. What do you need to see before you mark a job complete?", "I’ll set up the demo job that way, so you can see what your cleaner would send and what you’d check.");

  switch (known.focus) {
    case "hiring": {
      if (options.hiringVersion === "tools" && usesTexts(known.tools))
        return note(
          "A question before we talk about hiring",
          `You mentioned using spreadsheets and texts to run ${company}. Do you keep track of applicants there too, or do you have a separate process for hiring?`,
          "I’m asking because I’d like to show you where a new application would go and how you’d know who’s ready for an interview.",
          video ? `Here’s a recruiting video if you’re curious before the call: ${video}` : null,
        );
      if (options.hiringVersion === "role")
        return note(
          named ? `Who does ${named} need to hire next?` : "Who do you need to hire next?",
          "I’d like to use a role you’re actually filling. What hours do you need the next cleaner to cover?",
          "I’ll set up the demo application around those hours, then show you how you’d check availability and book the interview.",
          video ? `Here’s a video on recruiting cleaners if you want a look before we meet: ${video}` : null,
        );
      return note(
        `How do you decide who to interview${named ? ` at ${named}` : ""}?`,
        `You mentioned hiring cleaners is what you’d like to cover. For ${company}, I’d like to walk through one application with you, from the first response to deciding who’s worth a call.`,
        "When someone applies, what’s the first thing you usually ask them before you set up an interview?",
        video ? `Here’s a video on recruiting cleaners if you want a look before we meet: ${video}\nNo need to watch it beforehand.` : null,
      );
    }
    case "leads":
      return note("What do you ask before you quote?", "You mentioned following up with leads. Let’s use a real type of job you quote. When someone asks for a price, what do you need to know before you can give them one?", "I’ll use your answer on the call and take one inquiry from the first question to the quote and the follow-up.");
    case "team":
      return note("When a cleaner calls out", "I’d like to walk through a cleaner calling out before a job. Who usually finds coverage when that happens?", "On the call I’ll show you how a replacement gets found and what the customer hears.");
    case "retention":
      return note("When a customer cancels a recurring clean", "You mentioned keeping customers. When someone cancels a recurring clean, how do you decide when to reach back out?", "I’ll take one cancellation on our call and show you what the follow-up could look like.");
    default:
      return note("What would you want to see first?", "If we walked through just one part of your week together, what would you want to see first?", "Tell me and I’ll start the call there.");
  }
}

/** The note built on one checked fact about their business. It takes the standard note's place; there is never both. */
export function researchedNote(known: Known, observation: { subject: string; sentence: string; question: string; offer: string }, options: { video: string | null }): Note {
  const video = known.focus === "hiring" && !known.topic ? webAddress(options.video) : null;
  const paragraphs = [hi(known, "Hey"), `${observation.sentence} ${observation.question}`, observation.offer, ...(video ? [`Here’s a video on recruiting cleaners if you’d like a preview: ${video}`] : []), SIGNATURE];
  return { subject: subjectLine(observation.subject.replace("{{company}}", companyOr(known))), body: paragraphs.join("\n\n") };
}

export function noShowNote(known: Known, bookingUrl: string): Note {
  const what = known.topic
    ? { could: "could work with Selestial", part: "part" }
    : known.focus === "hiring"
      ? { could: "could handle cleaner applications", part: "part of hiring" }
      : known.focus === "leads"
        ? { could: "could handle new inquiries", part: "part of following up with leads" }
        : known.focus === "team"
          ? { could: "could handle a callout", part: "part of scheduling" }
          : known.focus === "retention"
            ? { could: "could follow up with customers who cancel", part: "part of keeping customers" }
            : { could: "could use Selestial", part: "part of your week" };
  return {
    subject: "Would another time work?",
    body: [hi(known, "Hey"), `Looks like we missed each other. If you’d still like to walk through how ${companyOr(known)} ${what.could}, here’s my calendar: ${bookingUrl}`, `You can also reply with the ${what.part} you wanted to see and I’ll start there.`, "Malik"].join("\n\n"),
  };
}

export type CallNotes = { topic: string; process: string; obstacle: string; recommendation: string; nextStep?: string; nextStepUrl?: string; sharedItem?: string; detail?: string };
const sentence = (text: string) => {
  const clean = cleanAnswer(text, 600);
  return /[.!?]$/.test(clean) ? clean : `${clean}.`;
};
const phrase = (text: string) => cleanAnswer(text, 300).replace(/[.!?]+$/, "");

/** Built only from what Malik wrote down after the call. */
export function recapNote(known: Known, notes: CallNotes): Note {
  const next = notes.nextStep ? [sentence(notes.nextStep) + (webAddress(notes.nextStepUrl) ? ` ${notes.nextStepUrl}` : "")] : [];
  const named = displayCompany(known.company);
  return {
    subject: subjectLine(named ? `${named}’s next step for ${phrase(notes.topic)}` : `Your next step for ${phrase(notes.topic)}`),
    body: [hi(known, "Hey"), `Thanks for walking me through ${phrase(notes.process)}. You mentioned that ${sentence(notes.obstacle)}`, sentence(notes.recommendation), ...next, "Malik"].join("\n\n"),
  };
}

/** Only when something was really shared and there is something specific to offer. Null otherwise: no "just checking in". */
export function checkInNote(known: Known, notes: CallNotes): Note | null {
  if (!notes.sharedItem?.trim() || !notes.detail?.trim()) return null;
  const item = phrase(notes.sharedItem);
  const capital = item.replace(/^(the|a|an|your) /i, "").replace(/^./, (c) => c.toUpperCase());
  return { subject: subjectLine(`${capital} for ${companyOr(known)}`), body: [`${hi(known, "Hey")} did you get a chance to look at ${item}? I’m happy to adjust ${phrase(notes.detail)} if that would make it more useful for your team.`, "Malik"].join("\n\n") };
}

/** A founder note as an ordinary email: the words, plain links, and one quiet line on who sent it and how to stop. */
export function founderEmail(note: Note, postal: string): Rendered {
  const linked = (text: string) =>
    text
      .split(/(https?:\/\/[^\s<>"']+)/g)
      .map((part, i) => (i % 2 ? `<a href="${escapeHtml(part)}" style="color:${TOKENS.violetDeep};">${escapeHtml(part)}</a>` : escapeHtml(part)))
      .join("")
      .replace(/\n/g, "<br>");
  const footer = `Selestial, ${postal}. You booked a call with me, so I wrote. Reply “unsubscribe” and I won’t send notes like this; emails about your appointment still come.`;
  const paragraphs = note.body.split(/\n{2,}/).map((block) => `<p style="margin:0 0 16px 0;">${linked(block)}</p>`);
  return {
    sender: "malik",
    subject: subjectLine(note.subject),
    preheader: "",
    text: `${note.body}\n\n--\n${footer}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subjectLine(note.subject))}</title></head><body style="margin:0;padding:20px;background-color:#FFFFFF;font-family:${FONT};font-size:16px;line-height:24px;color:${TOKENS.text};"><div style="max-width:600px;">${paragraphs.join("")}<p style="margin:28px 0 0 0;font-size:12px;line-height:18px;color:${TOKENS.secondary};">${escapeHtml(footer)}</p></div></body></html>`,
  };
}

// ── Appointment texts ────────────────────────────────────────────────────────────────────────────

export const SMS_WORDING_VERSION = "2026-12-21";
/** Exactly what the person ticks. Must match the opt-in wording on the registered campaign before texts are turned on. */
export const SMS_WORDING =
  "I agree to receive texts from Selestial about this appointment, including reminders and schedule changes. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is optional.";

export type TextKind = "text_confirmation" | "join" | "text_rescheduled" | "text_canceled";

/** Plain ASCII, so a text stays in the cheaper alphabet. Never an answer from the form, never a shortened link. */
export function appointmentText(kind: TextKind, at: Appointment, options: { linksAllowed: boolean; inviteVerified: boolean }): string | null {
  const when: When = whenOf(at.start, at.end, at.zone);
  const date = `${when.weekday}, ${when.monthDay}`;
  switch (kind) {
    case "text_confirmation":
      return `Selestial: Your call with Malik is confirmed for ${date} at ${when.time} ${when.zone}. Details are in your email. Reply STOP to opt out.`;
    case "join": {
      const join = joinLink(at.joinUrl);
      if (join && options.linksAllowed) return `Selestial: Your call with Malik starts at ${when.time} ${when.zone}. Join here: ${join.url} Reply STOP to opt out.`;
      return join && options.inviteVerified ? `Selestial: Your call with Malik starts at ${when.time} ${when.zone}. The link is in your calendar invite. Reply STOP to opt out.` : null;
    }
    case "text_rescheduled":
      return `Selestial: Your call with Malik has moved to ${date} at ${when.time} ${when.zone}. Check your updated invite. Reply STOP to opt out.`;
    case "text_canceled":
      return `Selestial: Your call with Malik on ${date} has been canceled. No more reminders for this booking.`;
  }
}
