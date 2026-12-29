/**
 * Every message Recruiter sends to an applicant, as code. Each names the company, has one purpose, and
 * uses only details that are on the record: the first name and the job board are left out when they are
 * not known. None says the applicant is shortlisted, approved or hired, and none promises an interview
 * or work. A model does not write these.
 */
import type { Doc } from "../../_generated/dataModel";
import { APPLICATION_REMINDER_SPEC, compose, type MessageDesign } from "../workflows/messageDesign";
import { firstName } from "./applications";
import type { Source } from "./schema";

const SOURCE_WORDS: Partial<Record<Source, string>> = { indeed: "Indeed", ziprecruiter: "ZipRecruiter" };

type Words = { subject: string; body: string };
type Parts = { company: string; fromName: string; name?: string; role: string; templates?: { followUp?: Words; interviewInvite?: Words } };

const greeting = (name: string | undefined) => {
  const first = firstName(name);
  return first ? `Hi ${first},` : "Hello,";
};

/** Who is writing, and how to stop it. On every email. */
export const footer = (parts: Pick<Parts, "fromName" | "company">) =>
  `${parts.fromName}\n\nThis message was sent by ${parts.company}'s hiring assistant, an automated system. If you no longer want to hear from us about this application, reply to say so.`;

export function invitationEmail(parts: Parts & { source: Source }): { subject: string; body: string } {
  const via = SOURCE_WORDS[parts.source] ? ` through ${SOURCE_WORDS[parts.source]}` : "";
  return {
    subject: `Next step for your ${parts.role} application at ${parts.company}`,
    body: `${greeting(parts.name)}\n\nThank you for applying for the ${parts.role} position at ${parts.company}${via}.\n\nPlease complete our application so we can review your experience and availability:\n{link}\n\nIf you have any questions, reply to this email.\n\n${footer(parts)}`,
  };
}

/**
 * The invitation in the company's own words, from its application form. "{first_name}", "{role}" and
 * "{company}" are filled in and "{link}" is kept for the sender. The footer saying who is writing and how
 * to stop is always added.
 */
export function customInvitationEmail(parts: Parts, words: { subject: string; body: string }): { subject: string; body: string } {
  const fillIn = (value: string) => value.replace(/\{first_name\}/g, firstName(parts.name) ?? "there").replace(/\{role\}/g, parts.role).replace(/\{company\}/g, parts.company);
  return { subject: fillIn(words.subject), body: `${fillIn(words.body)}\n\n${footer(parts)}` };
}

/** Someone typed this address on the public application page for a role it has already applied for. */
export function resumeEmail(parts: Parts): { subject: string; body: string } {
  return {
    subject: `Continue your ${parts.role} application at ${parts.company}`,
    body: `${greeting(parts.name)}\n\nSomeone asked to apply for the ${parts.role} position at ${parts.company} with this email address, and you already have an application for it. You can pick up where you left off here:\n{link}\n\nIf that wasn't you, you can ignore this email.\n\n${footer(parts)}`,
  };
}

export function followUpEmail(parts: Parts): { subject: string; body: string } {
  if (parts.templates?.followUp) return customInvitationEmail(parts, parts.templates.followUp);
  return {
    subject: `Reminder: your ${parts.role} application at ${parts.company}`,
    body: `${greeting(parts.name)}\n\nYour application for the ${parts.role} position at ${parts.company} is not finished yet. You can pick up where you left off:\n{link}\n\nIf you have any questions, reply to this email.\n\n${footer(parts)}`,
  };
}

/**
 * The reminder as a published workflow words it (lib/workflows/messageDesign.ts). Standard is Recruiter's own words
 * above; anything else is filled in from the template, with what AI wrote where code accepted it (`written`), and the
 * footer saying who is writing and how to stop is always added. Without what AI wrote, a personalized template goes
 * without its personal line, and "write from instructions" goes in Recruiter's standard words: `fallback` says so.
 */
export function designedFollowUpEmail(parts: Parts, design: MessageDesign, written?: { line?: string | null; body?: string | null }): { subject: string; body: string; fallback: boolean } {
  if (design.mode === "standard") return { ...followUpEmail({ ...parts, templates: { ...parts.templates, followUp: undefined } }), fallback: false };
  if (design.mode === "instructions" && !written?.body) return { ...followUpEmail({ ...parts, templates: { ...parts.templates, followUp: undefined } }), subject: compose(design, APPLICATION_REMINDER_SPEC, reminderValues(parts)).subject, fallback: true };
  const words = compose(design, APPLICATION_REMINDER_SPEC, reminderValues(parts), written);
  return { subject: words.subject, body: `${words.body}\n\n${footer(parts)}`, fallback: words.fallback };
}

/** The merge fields of a reminder, from the record. */
export function reminderValues(parts: Pick<Parts, "company" | "name" | "role">): Record<string, string | null> {
  return { "{first_name}": firstName(parts.name) ?? null, "{role}": parts.role, "{company}": parts.company };
}

/** The application link by text, for an applicant who agreed to be texted. Short enough for one or two segments. */
export function invitationText(parts: Parts): string {
  return `${parts.company}: thanks for your interest in the ${parts.role} role. Apply here: {link} Reply STOP to opt out.`;
}

export function followUpText(parts: Parts): string {
  return `${parts.company}: your ${parts.role} application is not finished yet. Continue here: {link} Reply STOP to opt out.`;
}

export function informationEmail(parts: Parts & { question: string }): { subject: string; body: string } {
  return {
    subject: `A question about your ${parts.role} application at ${parts.company}`,
    body: `${greeting(parts.name)}\n\nWe are reviewing your application for the ${parts.role} position at ${parts.company} and need one more thing from you:\n\n${parts.question}\n\nPlease reply to this email with your answer.\n\n${footer(parts)}`,
  };
}

/** One message for everything still missing, answered on their own link. */
export function clarificationEmail(parts: Parts & { question: string }): { subject: string; body: string } {
  return {
    subject: `A question about your ${parts.role} application at ${parts.company}`,
    body: `${greeting(parts.name)}\n\nThank you for applying for the ${parts.role} position at ${parts.company}. We need a little more from you:\n\n${parts.question}\n\nYou can answer here:\n{link}\n\nIf something on your application needs correcting, or you need help or a change to be able to apply, reply to this email.\n\n${footer(parts)}`,
  };
}

export function interviewInvitationEmail(parts: Parts): { subject: string; body: string } {
  if (parts.templates?.interviewInvite) return customInvitationEmail(parts, parts.templates.interviewInvite);
  return {
    subject: `Choose a time to talk about your ${parts.role} application at ${parts.company}`,
    body: `${greeting(parts.name)}\n\nWe would like to talk with you about your application for the ${parts.role} position at ${parts.company}. Please choose a time that works for you:\n{link}\n\nIf none of the times work, reply to this email.\n\n${footer(parts)}`,
  };
}

export function interviewConfirmationEmail(parts: Parts & { when: string; how?: string }): { subject: string; body: string } {
  return {
    subject: `Your interview with ${parts.company}: ${parts.when}`,
    body: `${greeting(parts.name)}\n\nYour interview for the ${parts.role} position at ${parts.company} is set for ${parts.when}.${parts.how ? `\n\n${parts.how}` : ""}\n\nTo change or cancel it:\n{link}\n\n${footer(parts)}`,
  };
}

/** The company cancelled a confirmed interview time: the applicant is told, and asked to choose another. */
export function interviewCancelledEmail(parts: Parts & { when: string }): { subject: string; body: string } {
  return {
    subject: `Your interview with ${parts.company} needs a new time`,
    body: `${greeting(parts.name)}\n\nWe're sorry: ${parts.company} had to cancel your interview for the ${parts.role} position on ${parts.when}. Please choose another time that works for you:\n{link}\n\nIf none of the times work, reply to this email.\n\n${footer(parts)}`,
  };
}

export function interviewReminderEmail(parts: Parts & { when: string }): { subject: string; body: string } {
  return {
    subject: `Reminder: your interview with ${parts.company}, ${parts.when}`,
    body: `${greeting(parts.name)}\n\nThis is a reminder of your interview for the ${parts.role} position at ${parts.company}, ${parts.when}.\n\nTo change or cancel it:\n{link}\n\n${footer(parts)}`,
  };
}

export function interviewReminderText(parts: Parts & { when: string }): string {
  return `${parts.company}: reminder of your interview for the ${parts.role} position, ${parts.when}. Change or cancel: {link} Reply STOP to opt out.`;
}

export function offerEmail(parts: Parts): { subject: string; body: string } {
  return {
    subject: `An offer from ${parts.company} for the ${parts.role} position`,
    body: `${greeting(parts.name)}\n\n${parts.company} would like to make you an offer for the ${parts.role} position. The terms are on this page, where you can accept or decline:\n{link}\n\nOpening the page does not accept anything. If you have questions, reply to this email.\n\n${footer(parts)}`,
  };
}

export function declineEmail(parts: Parts): { subject: string; body: string } {
  return {
    subject: `Your ${parts.role} application at ${parts.company}`,
    body: `${greeting(parts.name)}\n\nThank you for your interest in the ${parts.role} position at ${parts.company}. We will not be moving forward with your application for this role.\n\nWe appreciate the time you took to apply.\n\n${footer(parts)}`,
  };
}

export function urgentOutreachEmail(parts: Parts): { subject: string; body: string } {
  return {
    subject: `Your ${parts.role} application at ${parts.company}`,
    body: `${greeting(parts.name)}\n\nWe are looking at applications for the ${parts.role} position at ${parts.company} now. If you are still interested, reply to this email and tell us your availability this week.\n\nThis is not an offer of work. The usual application and onboarding steps still apply.\n\n${footer(parts)}`,
  };
}

/** The open roles, one per line, from the records. Nothing about a role is said that is not on it. */
const roleLines = (roles: { title: string; location: string }[]) => roles.map((role) => `- ${role.title}${role.location ? `, ${role.location}` : ""}`).join("\n");

/** To a person who asked about work. With one open role it carries the application link; with several it asks which. */
export function inquiryReplyEmail(parts: Omit<Parts, "role"> & { roles: { title: string; location: string }[]; withLink: boolean }): { subject: string; body: string } {
  const one = parts.roles.length === 1;
  const ask = parts.withLink
    ? `To apply for the ${parts.roles[0].title} position, please complete our application:\n{link}`
    : one
      ? "Reply to this email if you would like to apply, and we will send you the application."
      : "Reply to tell us which of these you would like to apply for, and we will send you the application.";
  return {
    subject: `Working at ${parts.company}`,
    body: `${greeting(parts.name)}\n\nThank you for asking about work at ${parts.company}. We are hiring for:\n${roleLines(parts.roles)}\n\n${ask}\n\n${footer(parts)}`,
  };
}

/** The pay for a role, exactly as the Owner approved it. Sent only when there is an approved figure. */
export function payReplyEmail(parts: Parts & { pay: string; note?: string; applyLink: boolean }): { subject: string; body: string } {
  return {
    subject: `Re: the ${parts.role} position at ${parts.company}`,
    body: `${greeting(parts.name)}\n\nThank you for asking. The ${parts.role} position at ${parts.company} pays ${parts.pay}.${parts.note ? ` ${parts.note}` : ""}${parts.applyLink ? `\n\nIf you have not finished your application yet, you can do it here:\n{link}` : ""}\n\nIf you have any other questions, reply to this email.\n\n${footer(parts)}`,
  };
}

/** A reply a person or the drafting assistant wrote, wrapped in the same greeting and footer as every message. */
export function replyEmail(parts: Parts & { text: string; subject?: string }): { subject: string; body: string } {
  return { subject: parts.subject ?? `Re: your ${parts.role} application at ${parts.company}`, body: `${greeting(parts.name)}\n\n${parts.text.trim()}\n\n${footer(parts)}` };
}

export function partsFor(company: Doc<"companies">, fromName: string, applicant: Doc<"applicants">, role: string): Parts {
  return { company: company.name, fromName, name: applicant.name, role, templates: company.recruiter?.templates };
}
