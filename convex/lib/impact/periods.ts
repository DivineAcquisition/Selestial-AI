/**
 * The periods the Impact report can show, with real boundaries: Autumn's billing cycle when it is on record,
 * the last 30 days, or a custom range of the company's own calendar days. A period still running is "partial".
 */
import { addLocalDays, startOfDate, startOfLocalDay } from "../time";

export const PERIOD_KINDS = ["current_cycle", "previous_cycle", "last_30", "custom"] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];

export type Period = { kind: PeriodKind; from: number; to: number; partial: boolean; basis: "billing_cycle" | "calendar_days" };

const DAY = 86_400_000;
export const MAX_RANGE_DAYS = 366;

/**
 * The same moment `months` months away in UTC, with the day clamped to the month's length: one month before
 * March 31 is February 28 (or 29), never March 3.
 */
export function addMonths(at: number, months: number): number {
  const d = new Date(at);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target.getTime();
}

/**
 * The billing cycle containing `now` and the one before, counted back from the cycle's end as Autumn reported it.
 * Each start is counted from the same end, so a cycle anchored on the 31st doesn't drift to the 28th.
 */
export function billingCycles(periodEnd: number, now: number): { current: Period; previous: Period } {
  // Every boundary is counted from the stored end (k months away), so stepping never drifts. A stored end already
  // passed (the record hasn't refreshed since renewal) steps forward; one far ahead steps back.
  let k = 0;
  for (let i = 0; i < 36 && addMonths(periodEnd, k) <= now; i += 1) k += 1;
  for (let i = 0; i < 36 && addMonths(periodEnd, k - 1) > now; i += 1) k -= 1;
  const end = addMonths(periodEnd, k);
  const start = addMonths(periodEnd, k - 1);
  return {
    current: { kind: "current_cycle", from: start, to: Math.min(end, now), partial: now < end, basis: "billing_cycle" },
    previous: { kind: "previous_cycle", from: addMonths(periodEnd, k - 2), to: start, partial: false, basis: "billing_cycle" },
  };
}

/** The last 30 of the company's days, today included. */
export function last30(now: number, timezone: string): Period {
  const today = startOfLocalDay(now, timezone);
  return { kind: "last_30", from: addLocalDays(today, -29, timezone), to: now, partial: true, basis: "calendar_days" };
}

/** From the start of `from` to the end of `to`, both YYYY-MM-DD on the company's clock. */
export function customRange(from: string, to: string, timezone: string, now: number): Period | { problem: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return { problem: "Choose a start and an end date." };
  const start = startOfDate(from, timezone);
  const end = addLocalDays(startOfDate(to, timezone), 1, timezone);
  if (end <= start) return { problem: "The end date must be on or after the start date." };
  if (end - start > MAX_RANGE_DAYS * DAY + DAY) return { problem: `Choose a range of ${MAX_RANGE_DAYS} days or fewer.` };
  if (start > now) return { problem: "The range starts in the future." };
  return { kind: "custom", from: start, to: Math.min(end, now), partial: end > now, basis: "calendar_days" };
}
