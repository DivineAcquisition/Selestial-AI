/**
 * Dates for objectives, on the company's clock. "Within 21 days" ends at the close of the 21st local day after
 * today; "by March 21" ends at the close of March 21. The resolved date is shown to the person before activation.
 */
import { localParts } from "../availability";
import { addLocalDays, startOfDate, startOfLocalDay } from "../time";

export const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_DAYS = 366;

/** `at`: an instant already resolved and shown to the person (a saved plan being re-checked). */
export type Deadline = { kind: "days"; days: number } | { kind: "date"; date: string } | { kind: "at"; at: number };

/** The instant the objective's deadline falls: the end of that local day (the start of the next). */
export function resolveDeadline(deadline: Deadline, now: number, timezone: string): number | { error: string } {
  if (deadline.kind === "at") {
    if (!Number.isFinite(deadline.at) || deadline.at <= now) return { error: "That date has already passed." };
    return deadline.at;
  }
  if (deadline.kind === "days") {
    const days = Math.floor(deadline.days);
    if (!Number.isFinite(days) || days < 1) return { error: "Give at least one day." };
    if (days > MAX_DAYS) return { error: "Objectives can run for up to a year." };
    return addLocalDays(startOfLocalDay(now, timezone), days + 1, timezone);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline.date)) return { error: "Give the date as YYYY-MM-DD." };
  const start = startOfDate(deadline.date, timezone);
  if (!Number.isFinite(start) || localParts(start, timezone).day !== deadline.date) return { error: "That date isn't valid." };
  const end = addLocalDays(start, 1, timezone);
  if (end <= now) return { error: "That date has already passed." };
  if (end - now > (MAX_DAYS + 1) * DAY_MS) return { error: "Objectives can run for up to a year." };
  return end;
}

/** The last day included, as the person reads it ("Mar 21"). */
export function deadlineWords(endExclusive: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: timezone }).format(new Date(endExclusive - 1));
}
