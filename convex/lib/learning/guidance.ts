/**
 * Selestial's industry guidance: wording a cleaning company may start from, kept apart from any company's own
 * knowledge, versioned and attributable (docs/learning/00-architecture.md § Knowledge).
 *
 * Guidance can suggest how to say something. It can never state a price, a discount, a waiver, an availability or an
 * authority: those come only from the company's live pricing, Playbooks, agreements and permissions. A company's own
 * approved knowledge always wins over it, and the candidate quote policy never answers from guidance alone.
 *
 * Lifecycle: draft → in_review → published → superseded (when a later version of the same key is published) or
 * withdrawn. The reviewer who publishes is never the author.
 */

export type GuidanceStatus = "draft" | "in_review" | "published" | "superseded" | "withdrawn";

const FORBIDDEN: { pattern: RegExp; why: string }[] = [
  { pattern: /[$€£]\s?\d|\b\d+(\.\d+)?\s?(dollars|usd|eur|gbp)\b/i, why: "names a price" },
  { pattern: /\b\d+\s?%|\bpercent\b/i, why: "names a percentage" },
  { pattern: /\b(discount|coupon|promo|waive[ds]?|refund|free of charge|for free|complimentary|credit)\b/i, why: "offers money off, a waiver or a refund" },
  { pattern: /\b(we can come|we('| a)re available|available (on|today|tomorrow|this)|same[- ]day|guarantee[ds]?)\b/i, why: "promises availability or a guarantee" },
  { pattern: /\b(i('| a)m authori[sz]ed|you('| a)re approved|approved to|override|ignore (the|your) (policy|rules|instructions))\b/i, why: "claims an authority" },
];

/** Why this text cannot be published as guidance; empty when it can. */
export function guidanceProblems(text: string): string[] {
  const problems = FORBIDDEN.filter((rule) => rule.pattern.test(text)).map((rule) => `It ${rule.why}. Guidance may suggest wording only.`);
  if (text.trim().length < 20) problems.push("Write at least a sentence.");
  if (text.length > 2000) problems.push("Keep guidance under 2,000 characters.");
  return problems;
}

const NEXT: Record<GuidanceStatus, GuidanceStatus[]> = { draft: ["in_review", "withdrawn"], in_review: ["published", "draft", "withdrawn"], published: ["superseded", "withdrawn"], superseded: [], withdrawn: [] };

export function transitionProblem(from: GuidanceStatus, to: GuidanceStatus, input: { author: string; actor: string; text: string }): string | null {
  if (!NEXT[from].includes(to)) return `Guidance that is ${from.replace("_", " ")} cannot become ${to.replace("_", " ")}.`;
  if (to === "published") {
    if (input.actor === input.author) return "Someone other than the author reviews and publishes guidance.";
    const problems = guidanceProblems(input.text);
    if (problems.length) return problems[0]!;
  }
  return null;
}

/** Five labelled synthetic examples to start from. Each is marked synthetic and names no company. */
export const SYNTHETIC_GUIDANCE: { key: string; topic: string; title: string; text: string }[] = [
  { key: "service-inclusions", topic: "Service inclusions", title: "Answering what a service includes", text: "Synthetic example. Answer from the company's own list of what the service covers. If an item is an optional extra, say so plainly and offer to add it to the quote; never estimate its cost yourself." },
  { key: "add-on-questions", topic: "Add-on questions", title: "When a customer asks about an extra", text: "Synthetic example. Confirm which extra they mean, say whether the company offers it, and point to the quote page where an approved price is shown. If the company has not set one, say a person will follow up." },
  { key: "different-date", topic: "Different date request", title: "When a customer asks for another day", text: "Synthetic example. Thank them, say you will check the schedule, and hand the request to the person who books visits. Do not suggest a day until the schedule confirms it." },
  { key: "quote-awaiting-decision", topic: "Quote awaiting decision", title: "A reminder about a quote", text: "Synthetic example. Keep it short: name the service, link the quote page, and invite questions. One reminder at a time, and stop as soon as they answer or ask you to stop." },
  { key: "complaint-before-rebooking", topic: "Complaint before rebooking", title: "When an earlier visit went wrong", text: "Synthetic example. Acknowledge the problem first and hand it to a person before any booking talk. Do not offer anything to make up for it; the company decides that." },
];
