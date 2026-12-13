/**
 * The one input both chats use to propose or change an objective (Company Chat's objective tools and every agent's
 * runtime tools), so the same request makes the same record wherever it's asked. The model fills the fields from the
 * person's words; the engine checks every one, resolves dates in the company's time and computes every number.
 */
import type { Field } from "../chat/fields";
import type { Id } from "../../_generated/dataModel";
import type { PrepareRequest } from "./engine";
import type { Control } from "./engine";
import { KIND_KEYS } from "./registry";
import type { Scope } from "./schema";

export const PLAN_DESCRIPTION =
  "Propose an objective the owner wants accomplished, or change one, as a plan card they review before anything starts. Use it only when the person asks for a measurable result over time (\"get three weekday cleaners ready in Baltimore within 21 days\"); never for a question, and never for a one-off task the app's other tools can do now (building a form: draft it with those tools instead). Supported now: recruiter.ready_cleaners (a number of cleaners ready for work by a date). If the person gave no number or no deadline, ask them first with one short question; never invent one. mode \"add\" means that many more than today; \"reach\" means that total. Give the deadline as days from today or a YYYY-MM-DD date exactly as they said it; the card shows the resolved date. The card's Start button is the only way it starts: never say it has started. To change a running objective, pass its objectiveId and the reason in the person's words; the change waits for their review.";

export const PLAN_INPUT: Extract<Field, { type: "object" }> = {
  type: "object",
  properties: {
    kind: { type: "string", enum: KIND_KEYS, description: "The kind of objective." },
    request: { type: "string", max: 1000, description: "What the person asked, in their words." },
    mode: { type: "string", enum: ["add", "reach"], description: "add: this many more than today. reach: this total." },
    amount: { type: "number", min: 1, max: 1000000, description: "How many (a whole number for people)." },
    days: { type: "number", integer: true, min: 1, max: 366, optional: true, description: "Deadline as days from today, when they said 'within N days'." },
    date: { type: "string", max: 10, optional: true, description: "Deadline as YYYY-MM-DD, when they named a date." },
    place: { type: "string", max: 80, optional: true, description: "Town or area they named, e.g. Baltimore." },
    areas: { type: "array", items: { type: "string", max: 10 }, maxItems: 30, optional: true, description: "Postal codes, only if they named them." },
    weekdays: { type: "array", items: { type: "number", integer: true, min: 0, max: 6 }, maxItems: 7, optional: true, description: "Days of work they need, 0 Sunday to 6 Saturday. 'Weekday' is [1,2,3,4,5]." },
    objectiveId: { type: "string", max: 64, optional: true, description: "Change this existing objective instead of proposing a new one." },
    reason: { type: "string", max: 300, optional: true, description: "For a change: what changed, in the person's words." },
  },
};

export function requestFrom(args: Record<string, unknown>, dedupKey: string): PrepareRequest {
  const scope: Scope = {};
  if (typeof args.place === "string" && args.place.trim()) scope.place = args.place.trim();
  if (Array.isArray(args.areas) && args.areas.length) scope.areas = (args.areas as string[]).map((a) => a.trim()).filter(Boolean);
  if (Array.isArray(args.weekdays) && args.weekdays.length) scope.weekdays = [...new Set(args.weekdays as number[])].sort();
  return {
    kind: String(args.kind),
    request: String(args.request ?? ""),
    target: { mode: args.mode === "reach" ? "reach" : "add", amount: Number(args.amount), unit: "cleaner" },
    deadline: typeof args.date === "string" && args.date ? { date: args.date } : typeof args.days === "number" ? { days: args.days } : undefined,
    scope,
    objectiveId: typeof args.objectiveId === "string" && args.objectiveId ? (args.objectiveId as Id<"objectives">) : undefined,
    reason: typeof args.reason === "string" ? args.reason : undefined,
    dedupKey,
  };
}

export const CONTROL_INPUT: Extract<Field, { type: "object" }> = {
  type: "object",
  properties: {
    objectiveId: { type: "string", max: 64, description: "The objective's id." },
    action: { type: "string", enum: ["pause", "resume", "cancel"], description: "What the person asked for." },
    untilDate: { type: "string", max: 10, optional: true, description: "For a pause with an end: YYYY-MM-DD, when they said 'until Monday'." },
  },
};

export type ControlArgs = { objectiveId: Id<"objectives">; action: Control; untilDate?: string };

export function controlFrom(args: Record<string, unknown>): ControlArgs {
  return { objectiveId: String(args.objectiveId) as Id<"objectives">, action: String(args.action) as Control, untilDate: typeof args.untilDate === "string" && args.untilDate ? args.untilDate : undefined };
}

export const READ_INPUT: Extract<Field, { type: "object" }> = {
  type: "object",
  properties: {
    objectiveId: { type: "string", max: 64, optional: true, description: "One objective to explain. Leave out to list the open ones." },
  },
};
