/**
 * The quote follow-up's settings in words (docs/workflows/04-quote-follow-up.md): what a draft changes and when each
 * reminder goes. The Sales Playbook and the backend use the same words. A leaf module, so a screen can load it.
 */
import { stepWords, type QuoteStep } from "../sales/quoteSteps";
import { SERVICE_KINDS, type ServiceKind } from "../sales/serviceKinds";
import { designSummary, sameDesign, type MessageDesign } from "./messageDesign";

/** What an owner edits. */
export type QuoteFollowUpSettings = {
  /** The kinds of work whose quotes follow these steps. Quotes for the others keep the Playbook's quote timing. */
  kinds: ServiceKind[];
  /** The reminders after a quote, in order. Each wait counts from the message before it. */
  steps: QuoteStep[];
  /** How each reminder is worded (lib/workflows/messageDesign.ts). Absent: Sales' standard words. */
  message?: MessageDesign;
};

export const KIND_WORDS: Record<ServiceKind, string> = { residential: "Homes", short_term_rental: "Short-term rentals", commercial: "Commercial spaces" };

export type QuoteField = "kinds" | "steps" | "message";

/** The steps on the map each setting changes. */
export const QUOTE_FIELD_STEPS: Record<QuoteField, string[]> = { kinds: ["quote", "playbook"], steps: ["wait", "remind", "you"], message: ["remind"] };

export const QUOTE_FIELD_LABELS: Record<QuoteField, string> = { kinds: "Which quotes", steps: "Reminders", message: "Reminder wording" };

export function kindsWords(kinds: readonly ServiceKind[]): string {
  return kinds.length === SERVICE_KINDS.length ? "Every quote" : kinds.map((kind) => KIND_WORDS[kind]).join(", ");
}

export function stepsSummary(steps: readonly QuoteStep[]): string {
  if (steps.length === 0) return "No reminders";
  return steps.map((step, index) => stepWords(step, index === 0).replace(/^./, (c) => (index === 0 ? c : c.toLowerCase()))).join(", then ");
}

export function quoteFieldWords(field: QuoteField, settings: QuoteFollowUpSettings): string {
  return field === "kinds" ? kindsWords(settings.kinds) : field === "steps" ? stepsSummary(settings.steps) : designSummary(settings.message);
}

export type QuoteChange = { field: QuoteField; label: string; before: string; after: string; steps: string[] };

export function quoteChanges(before: QuoteFollowUpSettings, after: QuoteFollowUpSettings): QuoteChange[] {
  const out: QuoteChange[] = [];
  for (const field of ["kinds", "steps"] as const) {
    const a = quoteFieldWords(field, before);
    const b = quoteFieldWords(field, after);
    if (a === b) continue;
    out.push({ field, label: QUOTE_FIELD_LABELS[field], before: a, after: b, steps: QUOTE_FIELD_STEPS[field] });
  }
  if (!sameDesign(before.message, after.message)) {
    const a = quoteFieldWords("message", before);
    const b = quoteFieldWords("message", after);
    out.push({ field: "message", label: QUOTE_FIELD_LABELS.message, before: a, after: a === b ? `${b}, with new words` : b, steps: QUOTE_FIELD_STEPS.message });
  }
  return out;
}
