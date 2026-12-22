/**
 * Care objective: "respond to routine requests within N business minutes" (a standard). Measured per request, never
 * as an average that could hide a miss:
 *
 *   - Eligible: a request created after the start, normal urgency, not a complaint (complaints and urgent requests go
 *     to a person and are tracked by Care's own escalation), not staff-entered.
 *   - The clock starts when the client wrote (the request's createdAt) and counts only the company's business hours,
 *     on its own clock: a message after hours starts the clock at the next opening, and a daylight-saving change is
 *     the company's local hours either way. A hand-off to another agent or a person never restarts it.
 *   - It stops at the first reply that actually went to the client for this request (a Care step that sent a message
 *     the provider accepted), or at a phone call a person logged where they spoke with the client, at the time of
 *     the call. A relay to the team, a hand-off, an internal note, a thanks-only acknowledgment, a voicemail or an
 *     unanswered call never stops it. A reply that failed to send doesn't either.
 *   - Within: stopped at or before N business minutes. Missed: stopped later, or still unanswered past N. Waiting:
 *     still inside N and unanswered: not judged yet.
 *
 * The level is within ÷ judged over a rolling window. Reopened requests and resolution are shown apart; they don't
 * change the first-response result.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { WeeklyWindow } from "../availability";
import { localInstant } from "../sales/cadence";

export const CARE_KIND = "care.first_response";
export const CARE_METRIC = { key: "first_response_within", version: "first-response-2026-12-14", unit: "%" } as const;
export const CARE_ACTIONS = ["care.answer_question", "care.reschedule_visit", "care.send_update", "care.update_access", "care.update_preferences", "care.hand_off"] as const;
/** An automatic acknowledgment ("we got your message") is courtesy, not a response: it never stops the clock. */
export const ACKNOWLEDGE = "care.acknowledge";
export const CARE_WITH_YOU = ["Complaints, urgent requests and anything sensitive: a person answers them.", "Refunds, credits and exceptions to your policies."];
/** Step kinds that put an answer in front of the client. */
export const REPLY_STEPS = new Set(["reply", "reschedule", "skip_visit", "cancel_visit", "plan_change", "preference", "access", "invoice_link", "update", "extra"]);
const SENT = new Set(["sent", "delivered", "sending", "unconfirmed"]);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const dateIn = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
const nextDate = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) + DAY).toISOString().slice(0, 10);

/**
 * Business minutes between two instants, on the company's weekly hours in its own time zone. Windows are local wall
 * clock (so a daylight-saving day is still 9 to 5 local), merged per weekday. Bounded to 60 days of calendar.
 */
export function businessMinutes(from: number, to: number, hours: WeeklyWindow[], timezone: string): number {
  if (to <= from || !hours.length) return 0;
  let total = 0;
  let date = dateIn(from, timezone);
  for (let i = 0; i < 61; i += 1) {
    const weekday = weekdayOf(date);
    for (const window of hours) {
      if (window.weekday !== weekday || window.endMinute <= window.startMinute) continue;
      const open = localInstant(date, window.startMinute, timezone);
      const close = localInstant(date, window.endMinute, timezone);
      const start = Math.max(open, from);
      const end = Math.min(close, to);
      if (end > start) total += (end - start) / MINUTE;
    }
    if (localInstant(date, 0, timezone) > to) break;
    date = nextDate(date);
  }
  return Math.floor(total);
}

/** The instant N business minutes after `from`: when a request becomes overdue. Null if the hours never open. */
export function dueAfter(from: number, minutes: number, hours: WeeklyWindow[], timezone: string): number | null {
  if (!hours.length) return null;
  let left = minutes;
  let date = dateIn(from, timezone);
  for (let i = 0; i < 61; i += 1) {
    const weekday = weekdayOf(date);
    const windows = hours.filter((window) => window.weekday === weekday && window.endMinute > window.startMinute).sort((a, b) => a.startMinute - b.startMinute);
    for (const window of windows) {
      const open = localInstant(date, window.startMinute, timezone);
      const close = localInstant(date, window.endMinute, timezone);
      const start = Math.max(open, from);
      if (close <= start) continue;
      const available = (close - start) / MINUTE;
      if (available >= left) return start + left * MINUTE;
      left -= available;
    }
    date = nextDate(date);
  }
  return null;
}

export type Judged = { requestId: Id<"careRequests">; createdAt: number; repliedAt: number | null; minutes: number | null; state: "within" | "missed" | "waiting"; dueAt: number | null; reopened: number };

/** One request against the target. Pure. */
export function judgeRequest(input: { requestId: Id<"careRequests">; createdAt: number; repliedAt: number | null; reopened: number }, target: number, hours: WeeklyWindow[], timezone: string, now: number): Judged {
  const dueAt = dueAfter(input.createdAt, target, hours, timezone);
  if (input.repliedAt !== null) {
    const minutes = businessMinutes(input.createdAt, input.repliedAt, hours, timezone);
    return { ...input, minutes, dueAt, state: minutes <= target ? "within" : "missed" };
  }
  const overdue = dueAt !== null && now > dueAt;
  return { ...input, minutes: overdue ? businessMinutes(input.createdAt, now, hours, timezone) : null, dueAt, state: overdue ? "missed" : "waiting" };
}

/** Whether a request is routine: what this standard measures. */
export function routine(request: Pick<Doc<"careRequests">, "urgency" | "category" | "origin">): boolean {
  return request.urgency === "normal" && request.category !== "complaint" && request.origin !== "staff";
}

/** How the first response reached the client: a sent message, a call a person logged, or the request's resolution. */
export type FirstResponse = { at: number; by: "message" | "call" | "resolution"; who?: Id<"members"> };

/**
 * The first reply that went to the client for this request, or null. Relays, hand-offs and failed sends don't count;
 * a logged call counts only when the person spoke with the client, at the time of the call.
 */
export async function firstReplyAt(ctx: QueryCtx | MutationCtx, request: Pick<Doc<"careRequests">, "_id">): Promise<FirstResponse | null> {
  const steps = await ctx.db
    .query("careSteps")
    .withIndex("by_request", (q) => q.eq("requestId", request._id))
    .take(50);
  let first: FirstResponse | null = null;
  for (const step of steps) {
    if (step.kind === "call") {
      const call = step.payload.call;
      if (step.status !== "done" || call?.outcome !== "reached") continue;
      if (first === null || call.at < first.at) first = { at: call.at, by: "call", who: step.createdBy.kind === "member" ? step.createdBy.memberId : undefined };
      continue;
    }
    if (!REPLY_STEPS.has(step.kind) || step.permission === ACKNOWLEDGE || !step.messageId) continue;
    const message = await ctx.db.get(step.messageId);
    if (!message || !SENT.has(message.status)) continue;
    const at = message.sentAt ?? message.queuedAt ?? step.updatedAt;
    if (first === null || at < first.at) first = { at, by: "message" };
  }
  return first;
}

export const CARE_WINDOW_DAYS = 7;

/** Why a request is left out of the standard, in words; null when it counts. */
export function excludedWhy(request: Pick<Doc<"careRequests">, "urgency" | "category" | "origin" | "status">, replied: boolean): string | null {
  if (request.origin === "staff") return "Entered by your team, not sent by the client.";
  if (request.category === "complaint") return "A complaint: a person answers it.";
  if (request.urgency !== "normal") return "Urgent: a person answers it.";
  if (request.status === "closed_no_action" && !replied) return "Needed no reply.";
  return null;
}

export type CareRow = { request: Doc<"careRequests">; repliedAt: number | null; replied: FirstResponse | null; excluded: string | null };

/**
 * Requests the client opened since `since`, with the first reply and whether each one counts. A request touched
 * after `since` was necessarily opened before its last touch, so the company's update index finds every one.
 * A resolution with nothing on record before it (no message, no logged call) stops the clock at the resolution.
 */
export async function careRequestsSince(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, since: number): Promise<{ rows: CareRow[]; truncated: boolean }> {
  const touched = await ctx.db
    .query("careRequests")
    .withIndex("by_company_updated", (q) => q.eq("companyId", companyId).gte("updatedAt", since))
    .take(1001);
  const rows: CareRow[] = [];
  for (const request of touched.slice(0, 1000)) {
    if (request.createdAt < since) continue;
    const replied = (await firstReplyAt(ctx, request)) ?? (request.resolution ? { at: request.resolution.at, by: "resolution" as const } : null);
    rows.push({ request, repliedAt: replied?.at ?? null, replied, excluded: excludedWhy(request, replied !== null) });
  }
  return { rows, truncated: touched.length > 1000 };
}

/** Plain words for a business-minute count: "45 business minutes", "2 business hours 10 minutes". */
export function minutesWords(minutes: number): string {
  if (minutes < 60) return `${minutes} business ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours} business ${hours === 1 ? "hour" : "hours"}${rest ? ` ${rest} min` : ""}`;
}
