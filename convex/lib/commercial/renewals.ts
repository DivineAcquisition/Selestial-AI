/** When an agreement's term ends, and which internal reminders are due. Pure. Nothing here renews, extends or reprices. */
import { dayNumber } from "../sales/cadence";

export const DEFAULT_REMINDER_DAYS = [90, 60, 30] as const;

export function reminderProblem(days: readonly number[]): string | null {
  if (days.length > 6) return "Set up to 6 reminders.";
  if (!days.every((n) => Number.isInteger(n) && n >= 1 && n <= 365)) return "Each reminder is from 1 to 365 days before the end.";
  return new Set(days).size === days.length ? null : "Each reminder can be listed once.";
}

export const daysUntil = (end: string, today: string) => dayNumber(end)! - dayNumber(today)!;

/**
 * The reminder due now: the closest one passed that hasn't been given. The earlier ones it overtook are given with it, so
 * a contract found 40 days before its end is mentioned once, not twice.
 */
export function reminderDue(days: readonly number[], given: readonly number[], end: string, today: string): { at: number; all: number[] } | null {
  const left = daysUntil(end, today);
  if (left < 0) return null;
  const passed = days.filter((n) => left <= n && !given.includes(n));
  return passed.length && Math.min(...passed) === Math.min(...days.filter((n) => left <= n)) ? { at: Math.min(...passed), all: passed } : null;
}

/** Whole months after a date, ending the day before: 12 months from April 1 ends March 31. */
export function termEnd(start: string, months: number): string {
  const [y, m, d] = start.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  // A short month already ended on its last day; otherwise the term ends the day before.
  if (d <= last) target.setUTCDate(target.getUTCDate() - 1);
  return target.toISOString().slice(0, 10);
}
