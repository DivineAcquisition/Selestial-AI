/**
 * The owner's application reminder rule (Selestial Workflows › Recruiter › "Remind applicants to finish",
 * docs/workflows/05-application-reminders.md). Recruiter keeps the one reminder path it has: the sweep
 * (lib/recruiter/invitations.ts#followUpSweep) finds who is due, the finding prepares the reminder, the Owner's
 * switch and permission decide whether it goes by itself, and the outbox checks it again at the moment it goes. The
 * rule only says how many reminders follow the application link and when each goes, in hours after the link was
 * sent, like the Playbook's own reminder times.
 *
 * An application keeps the rule it was invited under (`ReminderPin`, stored on the application when the link is
 * accepted by the email service), so publishing a new revision changes invitations sent from then on. Switching
 * Workflows off stops the rule at once: Recruiter goes back to the Playbook's reminder times. Everything that stops a
 * reminder (the form finished, a question, a withdrawal, do-not-contact, a person stepping in, a closed role or link)
 * is Recruiter's own check and is never relaxed by a rule.
 *
 * The rule can also say how the reminder is worded (lib/workflows/messageDesign.ts): Recruiter's standard words, the
 * owner's exact words, or a template AI personalizes. An application keeps the wording it was invited under too. A rule
 * published before wording was part of it says nothing about wording: the Playbook's reminder template applies.
 *
 * Pure, and safe to load in the browser: the Playbook checks a draft with the same function as the backend.
 */
import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import { workflowPaused, workflowsOn } from "../dispatch/coverRule";
import { messageDesignValidator, STANDARD, type MessageDesign } from "../workflows/messageDesign";
import { testTagValidator } from "../workflows/testTag";
import { applyTest } from "../workflows/tests";
import { recruiterSettings } from "./settings";

/**
 * The waits an application runs under: the revision, the hours after the link for each reminder, and the wording.
 * `endedAt`: the workflow was stopped then, and `hours` was cut to the reminders already sent (lib/workflows/running.ts).
 * `test`: on an application only, the one-setting test it was assigned to and which side.
 */
export const reminderPinValidator = v.object({ revision: v.number(), hours: v.array(v.number()), message: v.optional(messageDesignValidator), endedAt: v.optional(v.number()), test: v.optional(testTagValidator) });
export type ReminderPin = typeof reminderPinValidator.type;

/** The Playbook's own limits for reminder times (convex/recruiter.ts#updatePlaybook). */
export const REMINDER_LIMITS = { reminders: 5, minHours: 12, maxHours: 720 } as const;

/** Checks the reminder times. Returns the words a person reads, or null. */
export function reminderHoursProblem(hours: readonly number[]): string | null {
  if (hours.length > REMINDER_LIMITS.reminders) return `At most ${REMINDER_LIMITS.reminders} reminders.`;
  for (const [index, value] of hours.entries()) {
    if (!Number.isInteger(value) || value < REMINDER_LIMITS.minHours || value > REMINDER_LIMITS.maxHours) return `Reminder ${index + 1}: from 12 hours to 30 days after the link, in whole hours.`;
    if (index > 0 && value <= hours[index - 1]) return `Reminder ${index + 1} has to come after reminder ${index}.`;
  }
  return null;
}

/**
 * What an application invited now would be pinned to, or nothing: the Playbook's times apply. With `applicationKey`,
 * a one-setting test running on this workflow assigns the application a side (lib/workflows/tests.ts).
 */
export function reminderPinFor(company: Pick<Doc<"companies">, "workflows" | "applicationReminderRule" | "pausedWorkflows" | "workflowTests">, applicationKey?: string): ReminderPin | undefined {
  const live = company.applicationReminderRule;
  if (!workflowsOn(company) || workflowPaused(company, "recruiter.application_reminders") || !live) return undefined;
  const rule = applyTest(company, "recruiter.application_reminders", live, applicationKey);
  return { revision: rule.revision, hours: [...rule.hours], ...(rule.message ? { message: { ...rule.message } } : {}), ...(rule.test ? { test: rule.test } : {}) };
}

/** The Playbook's reminder wording as a design: the company's own words where it set them, otherwise Recruiter's. */
export function playbookReminderDesign(company: Pick<Doc<"companies">, "recruiter">): MessageDesign {
  const own = company.recruiter?.templates?.followUp;
  return own ? { mode: "exact", subject: own.subject, body: own.body } : STANDARD;
}

/**
 * How this application's reminder is worded. One that was invited keeps the wording it was invited under; one not
 * invited yet would follow what is live. With Workflows off, or a rule that says nothing about wording, the Playbook's.
 */
export function reminderDesignFor(company: Pick<Doc<"companies">, "recruiter" | "workflows" | "applicationReminderRule" | "pausedWorkflows">, application: Pick<Doc<"applications">, "invitedAt" | "reminderRule">): { design: MessageDesign; revision: number | null } {
  if (workflowsOn(company)) {
    const pinned = application.invitedAt ? application.reminderRule : reminderPinFor(company);
    if (pinned?.message) return { design: pinned.message, revision: pinned.revision };
  }
  return { design: playbookReminderDesign(company), revision: null };
}

/** The published rule's wording, when Workflows are on and it has some: the Playbook's own template then waits. */
export function workflowWording(company: Pick<Doc<"companies">, "workflows" | "applicationReminderRule" | "pausedWorkflows">): { revision: number; design: MessageDesign } | null {
  const rule = company.applicationReminderRule;
  return workflowsOn(company) && !workflowPaused(company, "recruiter.application_reminders") && rule?.message ? { revision: rule.revision, design: rule.message } : null;
}

/**
 * The reminder times this application follows, in hours after its link, and the revision they come from (null: the
 * Playbook's). One that was invited keeps what it was invited under; one not invited yet would follow what is live.
 */
export function remindersFor(company: Pick<Doc<"companies">, "name" | "recruiter" | "workflows" | "applicationReminderRule" | "pausedWorkflows">, application: Pick<Doc<"applications">, "invitedAt" | "reminderRule">): { hours: number[]; revision: number | null } {
  if (workflowsOn(company)) {
    const pinned = application.invitedAt ? application.reminderRule : reminderPinFor(company);
    if (pinned) return { hours: pinned.hours, revision: pinned.revision };
  }
  const settings = recruiterSettings(company);
  return { hours: settings.followUpHours.slice(0, settings.maxFollowUps), revision: null };
}

/**
 * The number of the next reminder for an application: those sent, plus those a person skipped, plus one. Each reminder
 * keeps its own time from the invitation, so skipping one never moves the next.
 */
export function nextReminderAttempt(application: Pick<Doc<"applications">, "followUpsSent" | "remindersSkipped">): number {
  return application.followUpsSent + (application.remindersSkipped ?? 0) + 1;
}
