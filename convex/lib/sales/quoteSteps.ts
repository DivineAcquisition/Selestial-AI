/**
 * One wait in the owner's quote follow-up rule, its limits and its words (lib/sales/quoteRule.ts says how a wait is
 * counted). A leaf module, so the Sales Playbook can check a draft as it is typed without loading the backend.
 */
import { v } from "convex/values";

import { messageDesignValidator } from "../workflows/messageDesign";
import { testTagValidator } from "../workflows/testTag";

export const WAIT_UNITS = ["hours", "days", "business_days"] as const;
export type WaitUnit = (typeof WAIT_UNITS)[number];

/** One wait. Stored on the company's rule and on each reminder it plans. */
export const quoteStepValidator = v.object({ wait: v.number(), unit: v.union(v.literal("hours"), v.literal("days"), v.literal("business_days")) });
export type QuoteStep = typeof quoteStepValidator.type;
/**
 * What a reminder sequence runs under: the rule's revision, its waits and its wording (lib/workflows/messageDesign.ts;
 * absent: Sales' standard words, as for a sequence pinned before wording was part of the rule).
 */
/** `test`: on a reminder only, the one-setting test its quote was assigned to and which side. */
export const quotePinValidator = v.object({ revision: v.number(), steps: v.array(quoteStepValidator), message: v.optional(messageDesignValidator), test: v.optional(testTagValidator) });
export type QuotePin = typeof quotePinValidator.type;

export const QUOTE_RULE_LIMITS = {
  /** The most reminders after one quote: the Playbook's own limit (LIMITS.reminders in ./settings; a test keeps them equal). */
  steps: 4,
  hours: { min: 1, max: 14 * 24 },
  days: { min: 1, max: 30 },
  business_days: { min: 1, max: 10 },
} as const;

export function stepWords(step: QuoteStep, first: boolean): string {
  const n = step.wait;
  if (step.unit === "business_days") return n === 1 ? (first ? "The next business day" : "1 business day later") : `${n} business days later`;
  if (step.unit === "days") return `${n} ${n === 1 ? "day" : "days"} later`;
  return `${n} ${n === 1 ? "hour" : "hours"} later`;
}

/** Checks the waits. Returns the words a person reads, or null. */
export function stepsProblem(steps: readonly QuoteStep[]): string | null {
  if (steps.length > QUOTE_RULE_LIMITS.steps) return `At most ${QUOTE_RULE_LIMITS.steps} reminders.`;
  for (const [index, step] of steps.entries()) {
    const { min, max } = QUOTE_RULE_LIMITS[step.unit];
    const unit = step.unit === "business_days" ? "business days" : step.unit;
    if (!Number.isInteger(step.wait) || step.wait < min || step.wait > max) return `Reminder ${index + 1}: wait a whole number of ${unit} from ${min} to ${max}.`;
  }
  return null;
}
