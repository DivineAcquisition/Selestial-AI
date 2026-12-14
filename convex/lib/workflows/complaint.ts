/**
 * "Handle a client's complaint" (docs/workflows/12-complaint-handling.md): Customer Care's first Selestial workflow.
 * Its settings, when Care promises each update and how many check-ins it sends before the request comes to a person,
 * compile into one rule Care's complaint path reads (companies.complaintRule, lib/clientCare/complaintRule.ts). Care
 * stays the one owner of every message to the client, Retention and Quality own the review and any remedy, and the
 * permissions decide what goes by itself.
 *
 * Pure, and safe to load in the browser: the same functions validate a draft, describe a change, run the Test run
 * and publish.
 */
import type { Doc } from "../../_generated/dataModel";
import { COMPLAINT_HANDLING, complaintProblem, hoursWords, playbookComplaint, scheduleSummary, type ComplaintSettings } from "../clientCare/complaintRule";
import { userError } from "../errors";

export { COMPLAINT_HANDLING };

/** What is live for this company now: the published rule, or, with none, Care's Playbook schedule. */
export function liveComplaint(company: Pick<Doc<"companies">, "clientCare" | "retention" | "complaintRule">): { settings: ComplaintSettings; revision: number } {
  const rule = company.complaintRule;
  if (rule) return { settings: { waits: [...rule.waits], seriousHours: rule.seriousHours }, revision: rule.revision };
  return { settings: playbookComplaint(company), revision: 0 };
}

/** Checks a draft. Throws the words a person reads. */
export function checkedComplaint(input: ComplaintSettings): ComplaintSettings {
  const problem = complaintProblem(input);
  if (problem) throw userError(problem);
  return { waits: [...input.waits], seriousHours: input.seriousHours };
}

export function complaintFingerprint(settings: ComplaintSettings): string {
  return `complaint:v1|waits=${settings.waits.join(",")}|serious=${settings.seriousHours}`;
}

export type ComplaintField = "waits" | "seriousHours";

/** The steps on the map each setting changes. */
export const COMPLAINT_FIELD_STEPS: Record<ComplaintField, string[]> = { waits: ["wait", "check_in", "you"], seriousHours: ["owner"] };

export type ComplaintChange = { field: ComplaintField; label: string; before: string; after: string; steps: string[] };

export function seriousWords(hours: number): string {
  return `The Owner's check due within ${hoursWords(hours)}`;
}

export function complaintChanges(before: ComplaintSettings, after: ComplaintSettings): ComplaintChange[] {
  const changes: ComplaintChange[] = [];
  const a = scheduleSummary(before.waits);
  const b = scheduleSummary(after.waits);
  if (a !== b) changes.push({ field: "waits", label: "Updates to the client", before: a, after: b, steps: COMPLAINT_FIELD_STEPS.waits });
  if (before.seriousHours !== after.seriousHours) changes.push({ field: "seriousHours", label: "Serious concerns", before: seriousWords(before.seriousHours), after: seriousWords(after.seriousHours), steps: COMPLAINT_FIELD_STEPS.seriousHours });
  return changes;
}

/** What the Test run and the notes need to know about the company, read on the server. */
export type ComplaintFacts = {
  /** Whether Care acknowledges and opens the recovery case by itself: "Acknowledge a complaint" above Ask first. */
  intakeAutomatic: boolean;
  /** Whether a promised update goes by itself: "Send a promised update" above Ask first. */
  updatesAutomatic: boolean;
  /** Whether complaints are among the requests Care handles (Care Setup). */
  handlesComplaints: boolean;
  /** Care's Playbook interval, in hours. */
  updateEveryHours: number;
};

/** What the owner should know before publishing, given the company's other settings. Never blocks publishing. */
export function complaintNotes(settings: ComplaintSettings, facts: ComplaintFacts): string[] {
  const notes: string[] = [];
  if (!facts.handlesComplaints) notes.push("Complaints aren't among the requests Care handles (Care Setup › Requests Care handles), so they come straight to you and this schedule isn't used until you add them.");
  notes.push(
    facts.intakeAutomatic
      ? "Care acknowledges a complaint and opens the recovery case by itself (Permissions › Acknowledge a complaint). It never states findings, fault, refunds or a re-clean time: Quality and Retention own those."
      : "Each acknowledgment is prepared for you to approve, because Acknowledge a complaint is set to ask you first (Permissions).",
  );
  if (settings.waits.length > 1 && !facts.updatesAutomatic) notes.push("Check-ins are prepared for you to send, because Send a promised update is set to ask you first (Permissions).");
  notes.push("A complaint holds any Retention return offer until it is resolved, whatever this schedule says.");
  notes.push("A serious concern (safety, damage, theft, injury or conduct) goes straight to the Owner, who contacts the client directly. Care promises them no time.");
  if (settings.waits.some((hours) => hours < 4)) notes.push("An update due in under 4 hours can fall in quiet hours; a text due then waits for them to end.");
  return notes;
}
