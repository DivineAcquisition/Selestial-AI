/**
 * How agents' shared work is said on screen (convex/agentCollab.ts): its state, who owes the next step, what an answer rests
 * on. Pure, so the page, the chat cards and the record sections say the same thing, and tests can hold them.
 */
import type { FunctionReturnType } from "convex/server";

import type { StatusTone } from "@/components/app/agentic/status";

import type { api } from "../../../../convex/_generated/api";
import { metricWords } from "../../../../convex/agents/collab/metric";

export { metricWords };

export type ConversationRow = FunctionReturnType<typeof api.agentCollab.list>["page"][number];
export type ConversationView = NonNullable<FunctionReturnType<typeof api.agentCollab.get>>;
export type ConversationMessage = ConversationView["messages"][number];
export type ConversationCard = NonNullable<FunctionReturnType<typeof api.agentCollab.card>>;
export type Waiting = ConversationView["waiting"][number];

export const CONVERSATIONS_PATH = "/app/agents/conversations";
export const conversationHref = (id: string) => `${CONVERSATIONS_PATH}?open=${encodeURIComponent(id)}`;
export const recordConversationsHref = (table: string, id: string) => `${CONVERSATIONS_PATH}?view=all&record=${encodeURIComponent(`${table}:${id}`)}`;

export const VIEWS = [
  { id: "needs_you", label: "Needs you" },
  { id: "waiting", label: "Waiting" },
  { id: "active", label: "Active" },
  { id: "resolved", label: "Resolved" },
  { id: "all", label: "All" },
] as const;
export type View = (typeof VIEWS)[number]["id"];

type Status = ConversationRow["status"];
const STATUS: Record<Status, { label: string; tone: StatusTone }> = {
  needs_you: { label: "Needs you", tone: "attention" },
  waiting: { label: "Waiting", tone: "neutral" },
  active: { label: "Working", tone: "working" },
  paused: { label: "Paused", tone: "neutral" },
  blocked: { label: "Not answered", tone: "failed" },
  resolved: { label: "Resolved", tone: "done" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

/** "Needs you" only for whoever it really waits on; anyone else reads that it waits for a person. */
export function statusLook(row: Pick<ConversationRow, "status" | "holder">): { label: string; tone: StatusTone } {
  if (row.status === "needs_you" && !row.holder.you) return { label: "Waiting for a person", tone: "neutral" };
  return STATUS[row.status];
}

/** Who owes the next step, in a few words for a list. */
export function holderWords(row: Pick<ConversationRow, "status" | "holder">): string {
  if (row.status === "resolved") return "Nothing left to do";
  if (row.status === "cancelled") return "Ended";
  if (row.status === "paused") return "Paused by a person";
  if (row.holder.kind === "nobody") return "Waiting for the customer";
  if (row.holder.kind === "agent") return row.status === "active" ? `${row.holder.name} is working on it` : `Next: ${row.holder.name}`;
  return row.holder.you ? "Next: you" : `Next: ${row.holder.name ?? "a person"}`;
}

/** The one line under the outcome: what happens next and why, from the record. */
export function nextWords(view: Pick<ConversationView, "status" | "holder" | "waiting" | "approvals" | "limit" | "off" | "delivery" | "requests" | "origin" | "paused" | "follows">): string {
  if (view.paused) return "Paused. Nothing goes on until someone resumes it, and the time left is kept.";
  if (view.status === "cancelled") return "Cancelled. No agent goes on with it.";
  if (view.off && view.status !== "resolved") return `${view.off} Every question is kept, and goes on when it is switched on again.`;
  if (view.approvals.length) return view.approvals.length === 1 ? "One action waits for a decision in Approvals. Nothing happens until then." : `${view.approvals.length} actions wait for a decision in Approvals. Nothing happens until then.`;
  const asked = view.waiting[0];
  if (asked) return asked.mayAnswer ? `${asked.needs} needs one detail from you to finish.` : `${asked.needs} needs one detail from the person who asked.`;
  if (view.delivery) return view.delivery.why ? `The answer is here and waits to be used: ${lower(view.delivery.why)}` : "The answer is here and waits to be used.";
  if (view.status === "resolved") return "The agents have nothing left to do here.";
  if (view.status === "blocked") {
    const why = view.requests.find((row) => row.why)?.why;
    return why ? `It ended without an answer: ${lower(why)}` : "It ended without an answer.";
  }
  // The case or the shortage it follows says what is needed better than a name does.
  if (view.follows) return view.follows.words;
  return `${holderWords(view)}.`;
}

/** An agent's name keeps its capital: only a plain word at the start is lowered. */
const NAMES = /^(Sales|Dispatch|Recruiter|Retention|Quality|Care|Customer Care|Marketing|Prospector|Selestial|Nobody)\b/;
const lower = (text: string) => (NAMES.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1));

const REQUEST: Record<ConversationView["requests"][number]["state"], { label: string; tone: StatusTone }> = {
  working: { label: "Looking into it", tone: "working" },
  needs_information: { label: "Needs a detail", tone: "attention" },
  awaiting_approval: { label: "Waiting for approval", tone: "attention" },
  answered: { label: "Answered", tone: "done" },
  resolved: { label: "Answered", tone: "done" },
  blocked: { label: "Couldn't answer", tone: "failed" },
  expired: { label: "No answer in time", tone: "failed" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  superseded: { label: "No longer needed", tone: "neutral" },
};
export const requestLook = (state: keyof typeof REQUEST) => REQUEST[state];

/** What someone did by saying this, so the discussion reads without the kind's own name. */
export function saidWords(message: Pick<ConversationMessage, "kind" | "to" | "from">): string {
  const you = message.to?.kind === "person" && message.to.name === "You";
  const to = message.to ? ` ${you ? "you" : message.to.name}` : "";
  switch (message.kind) {
    case "question":
      return to ? `asked${to}` : "asked";
    case "clarification":
      return message.to?.kind === "person" ? `asked${to}` : to ? `needs a detail from${to}` : "needs a detail";
    case "reply":
      return to ? `answered${to}` : "answered";
    case "check":
      return "checked the schedule";
    case "answer":
      return to ? `answered${to}` : "answered";
    case "update":
      return to ? `told${to}` : "shared an update";
    case "instruction":
      return message.from.kind === "selestial" ? "asked for you" : "added a note";
    case "blocker":
      return "said what is in the way";
    case "resolution":
      return "finished";
    case "note":
      return "noted";
  }
}

/** What a fact rests on. "Checked" is only ever Selestial's own record or check. */
export const SUPPORT: Record<ConversationMessage["evidence"][number]["kind"], { label: string; title: string }> = {
  verified: { label: "Checked record", title: "Read from Selestial's own records at the time shown." },
  person: { label: "Said by your team", title: "Someone at your company said so, in their own words." },
  reported: { label: "Reported", title: "A customer, cleaner or applicant said so. It hasn't been confirmed by a record." },
  suggestion: { label: "Suggestion", title: "The agent's own view. No record was matched to it." },
};

export const figure = (row: ConversationMessage["findings"][number]) => (row.outOf !== null ? `${row.value} of ${row.outOf}` : String(row.value));

const DATE_STATE: Record<string, { label: string; tone: StatusTone }> = {
  covered: { label: "Full crew free", tone: "done" },
  short: { label: "Short", tone: "attention" },
  closed: { label: "Closed", tone: "neutral" },
  unverified: { label: "Not checked", tone: "neutral" },
};
export const dateLook = (state: string) => DATE_STATE[state] ?? DATE_STATE.unverified;

export const SINCE = [
  { value: "any", label: "Any time", ms: null },
  { value: "day", label: "Last 24 hours", ms: 86_400_000 },
  { value: "week", label: "Last 7 days", ms: 7 * 86_400_000 },
  { value: "month", label: "Last 30 days", ms: 30 * 86_400_000 },
] as const;
export type Since = (typeof SINCE)[number]["value"];

/** What cancelling can still stop, and what it can't take back, from the record. */
export function cancelWords(view: Pick<ConversationView, "messages" | "requests" | "approvals">): { stops: string; done: string } {
  const open = view.requests.filter((row) => ["working", "needs_information", "awaiting_approval"].includes(row.state)).length;
  const parts = [open ? `${open} open ${open === 1 ? "question" : "questions"}` : null, view.approvals.length ? `${view.approvals.length} ${view.approvals.length === 1 ? "action" : "actions"} waiting in Approvals` : null].filter(Boolean);
  const done = [...new Set(view.messages.flatMap((row) => row.actions))];
  return {
    stops: parts.length ? `${parts.join(" and ")}, and any answer still on its way` : "Any answer still on its way",
    done: done.length ? done.join("; ") : "Nothing. No agent has sent, booked or changed anything here.",
  };
}
