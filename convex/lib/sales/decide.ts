/**
 * The Sales agent's decisions that depend only on facts already read, kept pure so the live run (agent.ts,
 * agentFollowUps.ts) and the offline replay (lib/learning/quoteFollowUp.ts) call the same code. Nothing here reads
 * the database, sends, schedules or charges: the callers do that, with what this returns.
 */
import type { FollowUpPurpose, Stage } from "./agentSchema";
import type { SalesSettings } from "./settings";

/** Questions the agent answers by doing its job: what it costs, and whether the company takes this kind of work. */
export const PRICE_QUESTION = /\b(how much|price[sd]?|pricing|costs?|quotes?|estimates?|rates?|charge[sd]?|fees?|do you (clean|offer|do|provide|service|have)|can you (clean|do|help)|are you (taking|accepting))\b/i;

const WORDS = (text: string) => new Set(text.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((word) => word.length > 3));

/** An approved answer for what the customer asked, when the Playbook has one that plainly covers it. */
export function approvedAnswer(questions: string[], answers: Pick<SalesSettings["answers"][number], "topic" | "question" | "answer">[]): { question: string; answer: string; topic: string } | null {
  for (const question of questions) {
    const asked = WORDS(question);
    let best: { score: number; row: (typeof answers)[number] } | null = null;
    for (const row of answers) {
      const have = WORDS(`${row.topic} ${row.question}`);
      const score = [...asked].filter((word) => have.has(word)).length;
      if (score >= 2 || (score === 1 && asked.has(row.topic.toLowerCase()))) if (!best || score > best.score) best = { score, row };
    }
    if (best) return { question, answer: best.row.answer, topic: best.row.topic };
  }
  return null;
}

/** A "thanks" or an "ok" and nothing more: it asks for nothing, so nobody is asked to answer it. */
export const isAcknowledgement = (text: string): boolean => /^(?:(?:ok(?:ay)?|k|thanks?|thank you|thx|ty|so much|very much|great|perfect|awesome|got it|cool|yes|yep|yeah|sure|sounds good|looks good|will do|you too|have a (?:great|good|nice) (?:day|one|weekend|evening))[\s,.!]*)+$/i.test(text.trim());

/** What `reminderProblem` reads: the opportunity, the reminder and the current quote, as they are at that moment. */
export type ReminderFacts = {
  stage: Stage;
  takeover: boolean;
  nextBy: "owner" | "sales" | "customer" | null;
  lastInboundAt: number | null;
  open: boolean;
  followUp: { purpose: FollowUpPurpose; basis: { lastInboundAt?: number; quoteId?: string } };
  /** Read only for a quote reminder; null when there is no current quote. */
  quote: { id: string; status: string; expiresAt: number } | null;
  now: number;
};

/**
 * Why a reminder that has come due must not go, or null when it still should. The live check (`dueProblem`) reads
 * the records and calls this; the order of the checks is the order the live check has always used.
 */
export function reminderProblem(facts: ReminderFacts): string | null {
  const { stage, followUp } = facts;
  if (facts.takeover) return "A person took over the conversation.";
  if (stage === "won") return "The booking was confirmed.";
  if (stage === "closed_lost") return "The opportunity was closed.";
  if ((facts.lastInboundAt ?? 0) > (followUp.basis.lastInboundAt ?? 0)) return "The customer replied after this reminder was planned.";
  if (facts.nextBy === "owner") return "The opportunity is waiting on a person's decision.";
  const purpose = followUp.purpose;
  if (purpose === "requested_date" || purpose === "deferred") return stage === "deferred" ? null : "The opportunity was picked back up before the date.";
  if (!facts.open) return "The opportunity is no longer open.";
  // The reminder about booking details after the quote was accepted (it names that quote) goes while the booking is
  // pending; the agent reads what is still missing when it runs (platform review P2-031: it was always stopped).
  const bookingDetails = stage === "booking_pending" && followUp.basis.quoteId !== undefined;
  if (purpose === "missing_info" && stage !== "new" && stage !== "qualifying" && !bookingDetails) return "The missing details arrived.";
  if (purpose === "quote") {
    const quote = facts.quote;
    if (stage !== "quote_sent" || !quote || quote.status !== "sent") return "The quote is no longer waiting on the customer.";
    if (followUp.basis.quoteId !== undefined && quote.id !== followUp.basis.quoteId) return "The quote was revised after this reminder was planned.";
    if (quote.expiresAt <= facts.now) return "The quote expired.";
  }
  if ((purpose === "agreement" || purpose === "deposit") && stage !== "booking_pending") return "The booking step is no longer waiting.";
  return null;
}
