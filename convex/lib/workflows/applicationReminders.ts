/**
 * "Remind applicants to finish" (docs/workflows/05-application-reminders.md): Recruiter's first Selestial workflow.
 * Its one setting, the reminder times after the application link, compiles into one rule Recruiter's reminder sweep
 * reads (companies.applicationReminderRule, lib/recruiter/reminderRule.ts). Recruiter stays the one owner of every
 * message: it sends the link, finds who is due, prepares each reminder, lets it go by itself only where the Owner's
 * switch and permission say so, and checks it again at the moment it goes.
 *
 * Pure, and safe to load in the browser: the same functions validate a draft, describe a change, run the Test run
 * and publish.
 */
import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import { userError } from "../errors";
import { assertJobRelated } from "../recruiter/fairness";
import { sensitiveWording } from "../recruiter/formDefinition";
import { playbookReminderDesign, reminderHoursProblem } from "../recruiter/reminderRule";
import { recruiterSettings } from "../recruiter/settings";
import { APPLICATION_REMINDER_SPEC, AI_MODES, cleanDesign, designFingerprint, designProblem, designSummary, messageDesignValidator, sameDesign, type MessageDesign } from "./messageDesign";

export const APPLICATION_REMINDERS = "recruiter.application_reminders";

/** What an owner edits. */
export type ApplicationReminderSettings = {
  /** Hours after the application link for each reminder, in order. Empty: no reminders. */
  hours: number[];
  /** How the reminder is worded (lib/workflows/messageDesign.ts). Absent: the Playbook's reminder wording. */
  message?: MessageDesign;
};

export const applicationReminderSettingsValidator = v.object({ hours: v.array(v.number()), message: v.optional(messageDesignValidator) });

/** The Playbook's reminder times: what Recruiter does when no workflow is published. */
export function playbookHours(company: Pick<Doc<"companies">, "name" | "recruiter">): number[] {
  const settings = recruiterSettings(company);
  return settings.followUpHours.slice(0, settings.maxFollowUps);
}

/** What is live for this company now: the published rule, or, with none, the Playbook's reminder times. */
export function liveApplicationReminders(company: Pick<Doc<"companies">, "name" | "recruiter" | "applicationReminderRule">): { settings: ApplicationReminderSettings; revision: number } {
  const rule = company.applicationReminderRule;
  // A rule published before wording was part of it: the Playbook's wording is what goes, so that is what is live.
  if (rule) return { settings: { hours: [...rule.hours], message: cleanDesign(rule.message ?? playbookReminderDesign(company)) }, revision: rule.revision };
  return { settings: { hours: playbookHours(company), message: playbookReminderDesign(company) }, revision: 0 };
}

/** Recruiter's own rules for words an applicant reads: nothing the application never asks for, and only about the job. */
function hiringWordsProblem(text: string): string | null {
  const wording = sensitiveWording(text);
  if (wording) return `The reminder asks for ${wording}. Recruiter's messages never do.`;
  try {
    assertJobRelated(text, "The reminder");
  } catch (error) {
    return (error as { data?: { message?: string } }).data?.message ?? "The reminder has to be about the job.";
  }
  return null;
}

/** Checks the wording of a draft. Returns the words a person reads, or null. */
export function reminderWordingProblem(input: MessageDesign | undefined): string | null {
  const design = cleanDesign(input);
  const problem = designProblem(design, APPLICATION_REMINDER_SPEC);
  if (problem) return problem;
  if (design.mode === "standard") return null;
  return hiringWordsProblem([design.subject, design.body, design.instructions].filter(Boolean).join(" "));
}

/** Checks a draft. Throws the words a person reads. */
export function checkedApplicationReminders(input: ApplicationReminderSettings): ApplicationReminderSettings {
  const problem = reminderHoursProblem(input.hours);
  if (problem) throw userError(problem);
  const wording = reminderWordingProblem(input.message);
  if (wording) throw userError(wording);
  return { hours: [...input.hours], ...(input.message ? { message: cleanDesign(input.message) } : {}) };
}

/** Standard wording adds nothing, so a rule that never changed its wording keeps the fingerprint it had. */
export function applicationFingerprint(settings: ApplicationReminderSettings): string {
  const words = designFingerprint(settings.message);
  return `application:v1|hours=${settings.hours.join(",")}${words === "standard" ? "" : `|words=${words}`}`;
}

/** Whether these settings have AI write any part of the reminder. */
export function usesAiWriting(settings: ApplicationReminderSettings): boolean {
  return AI_MODES.includes(cleanDesign(settings.message).mode);
}

/** A wait in the owner's words: whole days as days, anything else as hours. */
export function waitWords(hours: number): string {
  return hours % 24 === 0 ? `${hours / 24} ${hours === 24 ? "day" : "days"}` : `${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/** When each reminder goes, in the owner's words: "1 day after the link", "2 days and 5 days after the link". */
export function remindersSummary(hours: readonly number[]): string {
  if (hours.length === 0) return "No reminders";
  const words = hours.map(waitWords);
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
  return `${list} after the link`;
}

export type ApplicationField = "hours" | "message";

/** The steps on the map each setting changes. */
export const APPLICATION_FIELD_STEPS: Record<ApplicationField, string[]> = { hours: ["wait", "remind", "you"], message: ["remind", "send_reminder"] };

export type ApplicationChange = { field: ApplicationField; label: string; before: string; after: string; steps: string[] };

export function applicationChanges(before: ApplicationReminderSettings, after: ApplicationReminderSettings): ApplicationChange[] {
  const changes: ApplicationChange[] = [];
  const a = remindersSummary(before.hours);
  const b = remindersSummary(after.hours);
  if (a !== b) changes.push({ field: "hours", label: "Reminders", before: a, after: b, steps: APPLICATION_FIELD_STEPS.hours });
  if (!sameDesign(before.message, after.message)) {
    const from = designSummary(before.message);
    const to = designSummary(after.message);
    changes.push({ field: "message", label: "Reminder wording", before: from, after: from === to ? `${to}, with new words` : to, steps: APPLICATION_FIELD_STEPS.message });
  }
  return changes;
}

/** What the Test run and the notes need to know about the company, read on the server. */
export type ApplicationFacts = {
  /** Whether a clear application's link goes by itself: automatic links on and "Send application links" above Ask first. */
  linksAutomatic: boolean;
  /** Whether a due reminder goes by itself: "Remind applicants" above Ask first. */
  remindersAutomatic: boolean;
  /** Whether Recruiter may decline someone who misses a fixed requirement without a person (above Ask first). */
  declinesAutomatic: boolean;
  sendFromMinute: number;
  sendUntilMinute: number;
  sendDays: number[];
  linkTtlDays: number;
  /** Whether AI writing can run now (lib/workflows/messageWriter.ts#aiWriting). Absent: not known, as in a test. */
  aiWriting?: { ready: boolean; credits: number | null; why: string | null };
};

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function minuteWords(minute: number): string {
  const hour = Math.floor(minute / 60) % 24;
  const rest = minute % 60;
  return `${hour % 12 === 0 ? 12 : hour % 12}:${String(rest).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** The sending hours in words: "Monday to Friday, 9:00 AM to 6:00 PM". */
export function sendingWords(facts: Pick<ApplicationFacts, "sendFromMinute" | "sendUntilMinute" | "sendDays">): string {
  const days = [...facts.sendDays].sort((a, b) => a - b);
  const weekdays = days.length === 5 && days.every((day, index) => day === index + 1);
  const dayWords = days.length === 7 ? "Every day" : weekdays ? "Monday to Friday" : days.map((day) => DAY_NAMES[day]).join(", ");
  return `${dayWords}, ${minuteWords(facts.sendFromMinute)} to ${minuteWords(facts.sendUntilMinute)}`;
}

/** What the owner should know before publishing, given the company's other settings. Never blocks publishing. */
export function applicationNotes(settings: ApplicationReminderSettings, facts: ApplicationFacts): string[] {
  const notes: string[] = [];
  notes.push(
    facts.linksAutomatic
      ? "Application links go by themselves for a clear application to an open role (What Recruiter sends › Send application links). Anything unclear is left for you."
      : "Application links are prepared for you to send: automatic links are off (What Recruiter sends › Send application links). Reminders start once the link has gone.",
  );
  if (settings.hours.length && !facts.remindersAutomatic) notes.push("Reminders are prepared for you to send, because Remind applicants is set to ask you first (What Recruiter sends).");
  notes.push(`Messages go only in your sending hours (${sendingWords(facts)}). A reminder due outside them waits for them to open, and is checked again just before it goes.`);
  const last = settings.hours.at(-1);
  if (last !== undefined && last >= facts.linkTtlDays * 24) notes.push(`An application link works for ${facts.linkTtlDays} days (Application & messages). A reminder after that isn't sent; it comes to you instead.`);
  if (facts.declinesAutomatic) notes.push("Recruiter may decline an applicant who misses a fixed requirement without asking you (Permissions). Everyone else waits for your decision.");
  const design = cleanDesign(settings.message);
  if (settings.hours.length && (design.mode === "personalize" || design.mode === "instructions")) {
    const what = design.mode === "personalize" ? "the personal line" : "the reminder";
    const fallback = design.mode === "personalize" ? "the reminder goes without the line" : "Recruiter's standard reminder goes";
    const ai = facts.aiWriting;
    notes.push(
      ai && !ai.ready
        ? `${ai.why ?? "AI writing can't run yet."} Until it can, ${fallback}.`
        : `AI writes ${what} for each applicant when the reminder is due${ai?.credits ? `, for ${ai.credits} ${ai.credits === 1 ? "credit" : "credits"} each` : ""}. Code checks it first: no figures, links, promises or hiring decisions you didn't approve. If it can't be used, ${fallback} and you see why.`,
    );
    if (!facts.remindersAutomatic) notes.push("You see the words AI wrote before you send each reminder.");
  }
  return notes;
}
