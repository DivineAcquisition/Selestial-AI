/**
 * Company Chat in the presenter demo: prepared answers, never a model. The same question gives the same answer
 * every time, and every answer says it is prepared, so nobody watching takes it for live generation.
 * docs/presenter/00-architecture.md §8.
 */
import type { ChatModel } from "../chat/model";

export const PREPARED_LABEL = "prepared-demo";
export const PREPARED_PREFIX = "Prepared demonstration answer (no AI model was called):";

type Topic = { match: RegExp; answer: string };

/** In order: the first that matches answers. Figures are the demo dataset's, labelled as example data. */
const TOPICS: readonly Topic[] = [
  {
    match: /\b(tomorrow|schedule|today|visits?|jobs?)\b/i,
    answer: "Tomorrow's schedule is on the Calendar and the Dispatch board. Each visit shows its client, property, cleaner and status. Dispatch is watching for any visit still waiting on a cleaner and will offer it to the next eligible cleaner.",
  },
  {
    match: /\b(cleaner|available|cover|cancel)/i,
    answer: "Dispatch only offers work to cleaners who are ready, cover the property's ZIP code, have the needed skills and are free at that time. When someone cancels, it opens a coverage request and asks the next eligible cleaner, and you see every step on the job's record.",
  },
  {
    match: /\b(applicant|hire|hiring|recruit|interview)/i,
    answer: "Recruiter keeps every applicant at a stage: application, screening, interview, offer and onboarding. It can invite, screen and schedule on its own, but an offer is only sent after an Owner approves it in Approvals.",
  },
  {
    match: /\b(revenue|invoice|paid|payment|money|owe)/i,
    answer: "Finance shows each invoice with what is paid and what is still due. In this demo every amount is example data and every payment is simulated: no card was charged and no money moved.",
  },
  {
    match: /\b(quality|photo|review|complaint)/i,
    answer: "Quality reviews each completed visit against its checklist and photo requirements. When evidence is missing it asks the cleaner for it through a private link, and the review updates once the photos arrive.",
  },
];

const FALLBACK = "I can walk through tomorrow's schedule, cleaner coverage, hiring, invoices and quality reviews for Juniper Cleaning Co. Ask about any of those.";

export function preparedAnswer(question: string): string {
  const topic = TOPICS.find((row) => row.match.test(question));
  return `${PREPARED_PREFIX} ${topic ? topic.answer : FALLBACK}`;
}

function lastQuestion(messages: { role: string; content: unknown }[]): string {
  for (const message of [...messages].reverse()) {
    if (message.role !== "user") continue;
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      const text = message.content.map((part) => (part && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : "")).join(" ");
      if (text.trim()) return text;
    }
  }
  return "";
}

export const preparedChat: ChatModel = {
  name: PREPARED_LABEL,
  async respond(request) {
    const text = preparedAnswer(lastQuestion(request.messages as { role: string; content: unknown }[]));
    for (const piece of text.match(/[\s\S]{1,24}/g) ?? []) request.onText(piece);
    return { stop: "end", text, toolCalls: [], content: [{ type: "text", text }], usage: { inputTokens: 0, outputTokens: 0 }, model: PREPARED_LABEL };
  },
  toolResults(results) {
    return { role: "user", content: results.map((result) => ({ type: "tool_result", tool_use_id: result.id, content: result.content, is_error: result.isError })) };
  },
};
