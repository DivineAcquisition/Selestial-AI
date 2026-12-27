/**
 * The arithmetic of a contract's response and resolution times. Pure: a deadline is worked out from when the request came,
 * the agreed hours, and the time that doesn't count. A time the contract doesn't promise has no deadline.
 */
import { localParts } from "../availability";
import { addLocalDays, atLocalMinute, startOfLocalDay } from "../time";

const MINUTE = 60_000;
/** No promise runs longer than this many days, so a deadline is always found or known not to exist. */
const MAX_DAYS = 400;

export type Calendar = { kind: "always" } | { kind: "hours"; days: number[]; startMinute: number; endMinute: number };
export type Target = { respondMinutes?: number; resolveMinutes?: number };
export type Pause = { from: number; to?: number; why: "client" | "resolved" };

/** The part of a span that counts, in order, once pauses are taken out. */
function counted(span: { from: number; to: number }, pauses: readonly Pause[]): { from: number; to: number }[] {
  let left = [span];
  for (const pause of pauses) {
    const to = pause.to ?? Infinity;
    left = left.flatMap((part) => (to <= part.from || pause.from >= part.to ? [part] : [...(pause.from > part.from ? [{ from: part.from, to: pause.from }] : []), ...(to < part.to ? [{ from: to, to: part.to }] : [])]));
  }
  return left;
}

function* openSpans(from: number, calendar: Calendar, timezone: string): Generator<{ from: number; to: number }> {
  if (calendar.kind === "always") {
    yield { from, to: Infinity };
    return;
  }
  let day = startOfLocalDay(from, timezone);
  for (let i = 0; i < MAX_DAYS; i += 1) {
    if (calendar.days.includes(localParts(day + 12 * 60 * MINUTE, timezone).weekday)) {
      const span = { from: Math.max(from, atLocalMinute(day, calendar.startMinute, timezone)), to: atLocalMinute(day, calendar.endMinute, timezone) };
      if (span.to > span.from) yield span;
    }
    day = addLocalDays(day, 1, timezone);
  }
}

/** When `minutes` of counted time are used up. Null while a pause with no end stands in the way: the clock is stopped. */
export function dueAt(openedAt: number, minutes: number, calendar: Calendar, timezone: string, pauses: readonly Pause[]): number | null {
  let left = minutes * MINUTE;
  for (const span of openSpans(openedAt, calendar, timezone))
    for (const part of counted(span, pauses)) {
      if (part.to - part.from >= left) return part.from + left;
      left -= part.to - part.from;
    }
  return null;
}

export type ClockState = { openedAt: number; urgent: boolean; pauses: readonly Pause[]; respondedAt?: number; resolvedAt?: number; respondLate?: boolean; resolveLate?: boolean; closed: boolean };
export type Terms = { targets: { normal: Target; urgent: Target }; calendar: Calendar; timezone: string };
export type Standing = { due: number | null; state: "none" | "running" | "paused" | "met" | "late" | "missed" };

const NONE: Standing = { due: null, state: "none" };

/**
 * Where each promise stands. "late" is done after its deadline, "missed" is past it and still not done. Once late, always
 * late: a pause or a reopening afterwards doesn't undo it.
 */
export function standing(clock: ClockState, terms: Terms, now: number): { respond: Standing; resolve: Standing } {
  const target = clock.urgent ? terms.targets.urgent : terms.targets.normal;
  const one = (minutes: number | undefined, doneAt: number | undefined, already: boolean | undefined, pauses: readonly Pause[]): Standing => {
    if (minutes === undefined) return NONE;
    const due = dueAt(clock.openedAt, minutes, terms.calendar, terms.timezone, pauses);
    if (doneAt !== undefined) return { due, state: already || (due !== null && doneAt > due) ? "late" : "met" };
    // Closed without anything to do: there is nothing left to be late for.
    if (clock.closed) return { due: null, state: already ? "late" : "none" };
    if (already || (due !== null && now > due)) return { due, state: "missed" };
    return { due, state: due === null ? "paused" : "running" };
  };
  return {
    respond: one(target.respondMinutes, clock.respondedAt, clock.respondLate, clock.pauses.filter((row) => row.why === "client")),
    // While resolved, its own waiting period hasn't ended, so it says nothing about the deadline it met or missed.
    resolve: one(target.resolveMinutes, clock.resolvedAt, clock.resolveLate, clock.pauses.filter((row) => row.why === "client" || row.to !== undefined)),
  };
}

export function targetProblem(targets: Terms["targets"]): string | null {
  const all = [targets.normal.respondMinutes, targets.normal.resolveMinutes, targets.urgent.respondMinutes, targets.urgent.resolveMinutes];
  if (all.every((value) => value === undefined)) return "Enter at least one time the contract promises. Leave the others empty.";
  for (const value of all) if (value !== undefined && (!Number.isInteger(value) || value < 5 || value > 90 * 24 * 60)) return "Each time must be from 5 minutes to 90 days of the agreed hours.";
  for (const row of [targets.normal, targets.urgent]) if (row.respondMinutes !== undefined && row.resolveMinutes !== undefined && row.resolveMinutes < row.respondMinutes) return "The time to resolve can't be shorter than the time to respond.";
  return null;
}

export function calendarProblem(calendar: Calendar): string | null {
  if (calendar.kind === "always") return null;
  if (!calendar.days.length || new Set(calendar.days).size !== calendar.days.length || calendar.days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return "Choose the days the contract counts.";
  if (![calendar.startMinute, calendar.endMinute].every((minute) => Number.isInteger(minute) && minute >= 0 && minute <= 1440) || calendar.endMinute <= calendar.startMinute) return "The hours must end after they start.";
  return null;
}
