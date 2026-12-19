/** Words and tones for the visit states the server reports (convex/lib/field/states.ts). Display only. */
import type { Tone } from "../components/ui";

export const ASSIGNMENT_WORDS: Record<string, [string, Tone]> = {
  unassigned: ["Not covered", "warning"],
  awaiting_approval: ["Waiting for your OK", "accent"],
  offered: ["Offer out", "accent"],
  partially_accepted: ["Partly covered", "warning"],
  accepted: ["Covered", "success"],
};

export const EXECUTION_WORDS: Record<string, [string, Tone]> = {
  scheduled: ["Scheduled", "neutral"],
  in_progress: ["In progress", "accent"],
  submitted: ["Submitted", "success"],
  completed: ["Completed", "success"],
  canceled: ["Cancelled", "neutral"],
};

export const QUALITY_WORDS: Record<string, [string, Tone]> = {
  not_submitted: ["Not submitted", "neutral"],
  pending: ["Review queued", "accent"],
  reviewing: ["Being reviewed", "accent"],
  needs_evidence: ["Needs evidence", "warning"],
  concern: ["Concern", "danger"],
  human_decision: ["Needs a person", "warning"],
  complete: ["Review complete", "success"],
  blocked: ["Review blocked", "warning"],
  failed: ["Review failed", "danger"],
};

export function words(map: Record<string, [string, Tone]>, key: string | null | undefined): [string, Tone] {
  return (key && map[key]) || [key ?? "Unknown", "neutral"];
}
