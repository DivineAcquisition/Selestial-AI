/**
 * "Follow up a sent quote" (docs/workflows/04-quote-follow-up.md): Sales' first Selestial workflow. Its settings
 * compile into one rule Sales' reminder planner reads (companies.quoteRule, lib/sales/quoteRule.ts). Sales stays the
 * one owner of every reminder: it plans it, checks it again when it comes due, writes it, asks first where the
 * owner's permission says so, and sends it through the same messaging policy as any other message.
 *
 * Pure: the same functions validate a draft, describe a change, run the Test run and publish. The words a screen
 * also shows (what changed, when each reminder goes) are in ./quoteWords, which the browser can load on its own.
 */
import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import { userError } from "../errors";
import { quoteStepValidator, stepsProblem, type QuoteStep } from "../sales/quoteSteps";
import { salesSettings } from "../sales/settings";
import { serviceKindValidator, SERVICE_KINDS } from "../sales/serviceKinds";
import { KIND_WORDS, stepsSummary, type QuoteFollowUpSettings } from "./quoteWords";

export const QUOTE_FOLLOW_UP = "sales.quote_follow_up";

export const quoteFollowUpSettingsValidator = v.object({ kinds: v.array(serviceKindValidator), steps: v.array(quoteStepValidator) });

/** The Playbook's quote timing as steps: what Sales does for a quote no rule covers. */
export function playbookSteps(company: Pick<Doc<"companies">, "sales">): QuoteStep[] {
  return salesSettings(company as Doc<"companies">).followUp.quoteHours.map((hours) => ({ wait: hours, unit: "hours" as const }));
}

/**
 * What is live for this company now: the published rule, or, with none, the Playbook's quote timing for every kind
 * of work. Read from what Sales uses, so it cannot drift from it.
 */
export function liveQuoteFollowUp(company: Pick<Doc<"companies">, "sales" | "quoteRule">): { settings: QuoteFollowUpSettings; revision: number } {
  const rule = company.quoteRule;
  if (rule) return { settings: { kinds: [...rule.kinds], steps: rule.steps.map((step) => ({ ...step })) }, revision: rule.revision };
  return { settings: { kinds: [...SERVICE_KINDS], steps: playbookSteps(company) }, revision: 0 };
}

/** Checks a draft. Throws the words a person reads. */
export function checkedQuoteFollowUp(input: QuoteFollowUpSettings): QuoteFollowUpSettings {
  const kinds = SERVICE_KINDS.filter((kind) => input.kinds.includes(kind));
  if (kinds.length === 0) throw userError("Choose at least one kind of work these follow-ups are for.");
  const problem = stepsProblem(input.steps);
  if (problem) throw userError(problem);
  return { kinds, steps: input.steps.map((step) => ({ wait: step.wait, unit: step.unit })) };
}

export function quoteFingerprint(settings: QuoteFollowUpSettings): string {
  return `quote:v1|kinds=${[...settings.kinds].sort().join(",")}|steps=${settings.steps.map((step) => `${step.wait}${step.unit[0]}`).join(",")}`;
}

/** What the owner should know before publishing, given the company's other settings. Never blocks publishing. */
export function quoteNotes(settings: QuoteFollowUpSettings, facts: { followUpLevel: string; hoursListed: boolean; validDays: number; playbookSteps: QuoteStep[] }): string[] {
  const notes: string[] = [];
  if (facts.followUpLevel === "off") notes.push("Sales isn't allowed to send follow-ups (Permissions › Follow up is Off), so each reminder comes to you instead of going out.");
  if (facts.followUpLevel === "propose") notes.push("Sales asks you before each follow-up (Permissions › Follow up is Ask first), so each reminder waits for your approval.");
  if (settings.steps.some((step) => step.unit === "business_days")) {
    notes.push(facts.hoursListed ? "Business days are the days you list operating hours for in Business & hours; a business-day reminder goes when you open." : "You haven't listed operating hours, so business days are Monday to Friday and a business-day reminder goes at 9:00 AM.");
  }
  const left = SERVICE_KINDS.filter((kind) => !settings.kinds.includes(kind));
  if (left.length) notes.push(`${left.map((kind) => KIND_WORDS[kind]).join(" and ")} keep your Playbook's quote timing: ${stepsSummary(facts.playbookSteps).toLowerCase()}.`);
  notes.push(`A quote stays open ${facts.validDays} ${facts.validDays === 1 ? "day" : "days"} (Pricing & booking). A reminder that would come after that isn't sent.`);
  return notes;
}
