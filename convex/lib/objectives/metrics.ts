/**
 * The arithmetic of an objective, as pure functions: targets, deadlines, progress, health and the result at the end.
 * Deterministic code decides all of it. A model may phrase a request; it never computes a date, a count or whether
 * a goal was met.
 */
import { localParts } from "../availability";
import { addLocalDays, startOfDate, startOfLocalDay } from "../time";
import type { Health, Result, Target } from "./schema";

const DAY = 24 * 60 * 60 * 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** The longest an objective may run without being renewed. */
export const MAX_OBJECTIVE_DAYS = 366;

/** The total the objective is reaching, given the baseline. "add 3" from 2 is 5; "reach 5" is 5. */
export function targetTotal(target: Target, baseline: number): number {
  return target.mode === "add" ? baseline + target.amount : target.amount;
}

/** How much has to be gained over the baseline. Never negative: a "reach" already passed needs nothing more. */
export function neededGain(target: Target, baseline: number): number {
  return Math.max(0, targetTotal(target, baseline) - baseline);
}

/** Owner-facing words for the target, keeping "add" and "reach" apart. */
export function targetWords(target: Target, unitPlural: string): string {
  return target.mode === "add" ? `${target.amount} more ${unitPlural}` : `${target.amount} ${unitPlural} in total`;
}

export type DeadlineInput = { days?: number; date?: string };
export type Resolved = { ok: true; deadline: number; day: string } | { ok: false; why: string };

/**
 * A deadline in the company's time: "within 21 days" is the end of the 21st local day after today; a date is the end
 * of that local day. The resolved day is shown to the owner before anything starts.
 */
export function resolveDeadline(input: DeadlineInput, now: number, timezone: string): Resolved {
  const today = startOfLocalDay(now, timezone);
  let dayStart: number;
  if (input.date !== undefined) {
    if (!DATE.test(input.date)) return { ok: false, why: "Give the date as YYYY-MM-DD." };
    dayStart = startOfDate(input.date, timezone);
    if (localParts(dayStart, timezone).day !== input.date) return { ok: false, why: `${input.date} isn't a real date.` };
  } else if (input.days !== undefined) {
    if (!Number.isInteger(input.days) || input.days < 1) return { ok: false, why: "The number of days must be a whole number of at least 1." };
    dayStart = addLocalDays(today, input.days, timezone);
  } else return { ok: false, why: "Say by when: a number of days or a date." };
  if (dayStart <= today) return { ok: false, why: "The deadline has to be after today." };
  if (dayStart - today > MAX_OBJECTIVE_DAYS * DAY) return { ok: false, why: `An objective can run for at most ${MAX_OBJECTIVE_DAYS} days. Renew it when it ends.` };
  const end = addLocalDays(dayStart, 1, timezone) - 1;
  return { ok: true, deadline: end, day: localParts(dayStart, timezone).day };
}

/** "Mar 21, 2027" from "2027-03-21". */
export function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

export type HealthInput = {
  now: number;
  startedAt: number;
  deadline: number | undefined;
  needed: number;
  gained: number;
  /** Every record the measure needs could be read. */
  complete: boolean;
  /**
   * People or records further along that could still count before the deadline (applicants past the interview),
   * or null when the kind has no such forecast.
   */
  pipeline: number | null;
  blocked: boolean;
};

export type HealthView = { health: Health; why: string };

/**
 * Health against time, with the reason in words. "On track" is said only when it can be supported: the pace so far
 * keeps up with the time used, and, where the kind can forecast, enough is in progress to cover what remains.
 */
export function healthOf(input: HealthInput): HealthView {
  const { now, startedAt, deadline, needed, gained, complete, pipeline, blocked } = input;
  if (!complete) return { health: "insufficient_data", why: "Some of the records this is measured from couldn't be read, so progress isn't shown as certain." };
  if (needed > 0 && gained >= needed) return { health: "met", why: "The target is reached, counted from your records." };
  if (blocked) return { health: "blocked", why: "Work is waiting on a decision or a connection before it can continue." };
  const remaining = Math.max(0, needed - gained);
  if (deadline === undefined) return { health: "on_track", why: "This is a standing responsibility with no end date." };
  const span = Math.max(1, deadline - startedAt);
  const used = Math.min(1, Math.max(0, (now - startedAt) / span));
  const expected = needed * used;
  const paceOk = gained >= Math.floor(expected);
  const short = pipeline !== null && pipeline < remaining;
  if (short && used >= 0.5) return { health: "behind", why: `${remaining} still needed and only ${pipeline} in progress, with ${Math.round((1 - used) * 100)}% of the time left.` };
  if (short) return { health: "at_risk", why: `${remaining} still needed and only ${pipeline} in progress. More candidates are needed to reach the target.` };
  if (!paceOk && expected - gained >= Math.max(1, needed * 0.25) && used >= 0.5) return { health: "behind", why: `${gained} of ${needed} so far, with ${Math.round(used * 100)}% of the time used.` };
  if (!paceOk) return { health: "at_risk", why: `${gained} of ${needed} so far; the pace is slower than the time used.` };
  if (pipeline === null && used < 0.25) return { health: "insufficient_data", why: "It's too early to tell whether this will be reached." };
  return { health: "on_track", why: pipeline !== null ? `${gained} of ${needed} so far, and ${pipeline} more in progress.` : `${gained} of ${needed} so far, keeping pace with the time used.` };
}

/** The result once the deadline passes: reached, partly, not at all, or not verifiable from the records. */
export function resultAtClose(needed: number, gained: number, complete: boolean): Result {
  if (!complete) return "unverified";
  if (gained >= needed) return "achieved";
  if (gained > 0) return "partially_met";
  return "missed";
}

/** Retries back off: 15 minutes, then doubling, at most a day. Bounded at `MAX_ATTEMPTS`. */
export const MAX_ATTEMPTS = 6;
export function backoffMs(attempt: number): number {
  return Math.min(DAY, 15 * 60 * 1000 * 2 ** Math.max(0, attempt - 1));
}

/** A stable short hash for binding an approval to what it was shown for (FNV-1a). */
export function bindHash(value: unknown): string {
  const text = JSON.stringify(value, Object.keys(flatten(value)).sort());
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function flatten(value: unknown, into: Record<string, true> = {}): Record<string, true> {
  if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      into[key] = true;
      flatten(inner, into);
    }
  }
  return into;
}
