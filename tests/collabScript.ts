/**
 * What the agents say in the acceptance scenario, as functions of what they were shown. No clock, no database and no test
 * runner in here: the tests (collabHarness.ts), the local sandbox (collab/) and the run against a real backend
 * (backend/collaboration/) all play the same agents.
 */
import type { LLMMessage, LLMTool } from "../convex/agents/runtime/provider";
import type { MockTurn } from "../convex/agents/runtime/providers/mock";

export type Shown = { system: string; messages: LLMMessage[]; tools: LLMTool[] };
/** What the model was last given: its goal (first message) and, after a tool, that tool's parsed answer. */
export const goalOf = (shown: Pick<Shown, "messages">) => (shown.messages[0].role === "user" ? shown.messages[0].text : "");
export const lastTools = (shown: Pick<Shown, "messages">): { status: string; result?: Record<string, unknown>; why?: string; summary?: string }[] => {
  const last = shown.messages[shown.messages.length - 1];
  return last.role === "tool" ? last.results.map((row) => JSON.parse(row.content)) : [];
};
export const calledBefore = (shown: Pick<Shown, "messages">, name: string) => shown.messages.some((row) => row.role === "assistant" && row.toolCalls.some((call) => call.name === name));
export const agentIn = (shown: Pick<Shown, "system">): string => /^You are ([^,]+),/.exec(shown.system)?.[1] ?? "";
export const requestIn = (text: string) => /requestId (\w+)/.exec(text)?.[1] ?? "";

// ── The acceptance scenario ──────────────────────────────────────────────────────────────────────

export const OWNER_ASKS = "Can we take a three-hour clean every Friday at 9 AM in Baltimore for the next eight weeks? If Friday is unreliable, find a better day. Don’t contact the customer or book anything yet.";
export const OWNER_ANSWERS = "Two cleaners. Keep the same lead if possible.";

/** Sales, as the scenario has it. */
export function sales(shown: Shown, s: { customerId: string; propertyId: string }): MockTurn {
  const goal = goalOf(shown);
  // The person answered while this run was still talking: their words came to it, with the question they answer.
  const added = shown.messages.slice(1).map((row) => (row.role === "user" ? row.text : "")).find((text) => text.includes("Waiting for this person to answer"));
  if (added && !calledBefore(shown, "reply_to_agent")) return { toolCalls: [{ name: "reply_to_agent", input: { requestId: requestIn(added), answer: "Two cleaners, same lead if possible." } }] };
  if (added) return { text: "Thanks. I'm checking the dates with that." };
  if (goal.includes("can't answer your question yet")) {
    // Its own missing detail: looks for it in the services, then asks the person once.
    if (!calledBefore(shown, "look_up")) return { toolCalls: [{ name: "look_up", input: { tool: "list_services" } }] };
    if (!calledBefore(shown, "request_clarification")) return { toolCalls: [{ name: "request_clarification", input: { requestId: requestIn(goal), question: "Does this clean need one cleaner or two?", field: "crew size", reason: "No quote or service on record says it.", askPerson: true } }] };
    return { text: "One question for you above, then I can finish checking." };
  }
  if (goal.includes("Your work in this chat was waiting for")) return { text: finalWords(goal) };
  if (goal.includes("Waiting for this person to answer")) {
    if (!calledBefore(shown, "reply_to_agent")) return { toolCalls: [{ name: "reply_to_agent", input: { requestId: requestIn(goal), answer: "Two cleaners, same lead if possible." } }] };
    return { text: "Thanks. I'm checking the dates with that." };
  }
  if (!calledBefore(shown, "ask_agent")) {
    return { toolCalls: [{ name: "ask_agent", input: { agent: "dispatch", needAnswer: true, task: "Can we cover all eight visits of a three-hour clean every Friday at 9 AM, including travel time? Compare Thursday if Friday has gaps.", expected: "Dates fully covered for each day, the conflicts, and whether one lead can take them all.", about: [`customers:${s.customerId}`, `properties:${s.propertyId}`] } }] };
  }
  return { text: "I'm checking the dates with Dispatch." };
}

export function dispatch(shown: Shown): MockTurn {
  const goal = goalOf(shown);
  const requestId = requestIn(goal);
  const crew = /answered: <said by="[^"]*">[^<]*\b(one|two|three|1|2|3)\b/i.exec(goal)?.[1]?.toLowerCase();
  const propertyId = /properties:(\w+)/.exec(goal)?.[1];
  const customerId = /customers:(\w+)/.exec(goal)?.[1];
  const last = lastTools(shown)[0];
  if (!calledBefore(shown, "check_recurring_coverage")) return { toolCalls: [{ name: "check_recurring_coverage", input: { weekdays: ["Friday", "Thursday"], time: "09:00", durationMinutes: 180, visits: 8, propertyId, customerId, ...(crew ? { crew: { one: 1, two: 2, three: 3 }[crew] ?? Number(crew), crewFrom: "person" } : {}) } }] };
  if (last?.status === "not_found") return { toolCalls: [{ name: "request_clarification", input: { requestId, question: "Does this require one cleaner or two? The quote has no crew size.", field: "crew size", reason: "Whether a date is covered depends on it." } }] };
  if (last?.status === "ok" && last.result?.findings) {
    const found = last.result.findings as Record<string, { value: number; outOf?: number }>;
    const best = String(last.result.stronger);
    return { toolCalls: [{ name: "reply_to_agent", input: { requestId, answer: `${best} is the stronger day: a full crew is free on ${best.startsWith("Thursday") ? found.thursdaysFullyCovered.value : found.fridaysFullyCovered.value} of 8 dates.`, findings: ["fridaysFullyCovered", "thursdaysFullyCovered"].map((metric) => ({ metric, value: String(found[metric].value), outOf: 8 })), unknowns: ["No cleaner has been asked or has accepted."], recommendation: `Offer ${best} after checking again.` } }] };
  }
  return { text: "Sent." };
}

/** Sales's final words, put together from what it was given: the stronger day and the figures the schedule shows. */
export function finalWords(goal: string): string {
  const line = (day: string) => new RegExp(`${day}s at 9:00 AM: full crew of (\\d+) free on (\\d+) of (\\d+) dates`).exec(goal);
  const thursday = line("Thursday");
  const friday = line("Friday");
  const best = /the stronger day is (\w+)s at/.exec(goal)?.[1];
  if (!thursday || !friday || !best) return "I couldn't confirm the dates.";
  const of = (day: RegExpExecArray) => `${day[2]} of ${day[3]}`;
  return `${best} at 9 AM is the stronger option. A crew of ${thursday[1]} is free on ${of(best === "Thursday" ? thursday : friday)} ${best}s and ${of(best === "Thursday" ? friday : thursday)} ${best === "Thursday" ? "Friday" : "Thursday"}s. No slots have been reserved. Would you like a draft proposal?`;
}
