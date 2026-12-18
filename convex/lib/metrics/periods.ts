/**
 * Reporting periods on the company's calendar. Pure.
 *
 * Every period is half-open, [from, to), with both ends at the company's local midnight (or at "now" for a period
 * still running), so daylight-saving days are 23 or 25 hours long and months keep their own lengths. The default is
 * the last 30 completed local days against the 30 before. A period still running (today, week/month/quarter/year to
 * date) is compared with the same elapsed time of the period before it, never with the whole of it.
 */
import { localParts } from "../availability";
import { addLocalDays, atLocalMinute, startOfDate, startOfLocalDay } from "../time";
import type { Window } from "./result";

export const PRESETS = ["today", "yesterday", "last_7", "last_30", "last_90", "wtd", "mtd", "qtd", "ytd", "previous_month", "custom"] as const;
export type Preset = (typeof PRESETS)[number];
export const COMPARISONS = ["previous_period", "prior_year", "none"] as const;
export type Comparison = (typeof COMPARISONS)[number];

export const DEFAULT_PRESET: Preset = "last_30";
export const DEFAULT_COMPARISON: Comparison = "previous_period";
/** The longest period a person may choose, in days. Longer reads are not bounded well enough to be exact. */
export const MAX_DAYS = 400;

export const PRESET_LABELS: Record<Preset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  last_7: "Last 7 days",
  last_30: "Last 30 days",
  last_90: "Last 90 days",
  wtd: "Week to date",
  mtd: "Month to date",
  qtd: "Quarter to date",
  ytd: "Year to date",
  previous_month: "Previous month",
  custom: "Custom",
};
export const COMPARISON_LABELS: Record<Comparison, string> = { previous_period: "Previous period", prior_year: "Same period last year", none: "No comparison" };

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar date moved by whole years, months and days. A day past the end of the month lands on its last day (Feb 29 → Feb 28). */
export function shiftDay(day: string, by: { years?: number; months?: number; days?: number }): string {
  const match = DAY_RE.exec(day);
  if (!match) throw new Error(`Not a date: ${day}`);
  let y = Number(match[1]) + (by.years ?? 0);
  let m = Number(match[2]) - 1 + (by.months ?? 0);
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const d = Math.min(Number(match[3]), last);
  const out = new Date(Date.UTC(y, m, d) + (by.days ?? 0) * 86_400_000);
  return out.toISOString().slice(0, 10);
}

export function isDay(day: string): boolean {
  const match = DAY_RE.exec(day);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === day;
}

/** Whole local days from one midnight to another, counted on the calendar (a 23-hour day is still one day). */
export function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000);
}

function windowOf(fromDay: string, endDayExclusive: string, tz: string, cutAt?: number): Window {
  const from = startOfDate(fromDay, tz);
  const fullEnd = startOfDate(endDayExclusive, tz);
  const to = cutAt !== undefined && cutAt < fullEnd ? cutAt : fullEnd;
  const lastDay = localParts(to - 1, tz).day;
  return { from, to, fromDay, lastDay, days: daysBetween(fromDay, lastDay) + 1, partial: to < fullEnd };
}

export type PeriodInput = { preset: Preset; from?: string; to?: string };

/** The selected period. Throws in words for a custom range that is not a real one. */
export function resolvePeriod(input: PeriodInput, asOf: number, tz: string): Window {
  const today = localParts(asOf, tz).day;
  const tomorrow = shiftDay(today, { days: 1 });
  const { year, month } = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
  switch (input.preset) {
    case "today":
      return windowOf(today, tomorrow, tz, asOf);
    case "yesterday":
      return windowOf(shiftDay(today, { days: -1 }), today, tz);
    case "last_7":
      return windowOf(shiftDay(today, { days: -7 }), today, tz);
    case "last_30":
      return windowOf(shiftDay(today, { days: -30 }), today, tz);
    case "last_90":
      return windowOf(shiftDay(today, { days: -90 }), today, tz);
    case "wtd": {
      const weekday = localParts(startOfLocalDay(asOf, tz) + 12 * 3_600_000, tz).weekday;
      return windowOf(shiftDay(today, { days: -((weekday + 6) % 7) }), tomorrow, tz, asOf);
    }
    case "mtd":
      return windowOf(`${today.slice(0, 7)}-01`, tomorrow, tz, asOf);
    case "qtd": {
      const q = Math.floor((month - 1) / 3) * 3 + 1;
      return windowOf(`${year}-${String(q).padStart(2, "0")}-01`, tomorrow, tz, asOf);
    }
    case "ytd":
      return windowOf(`${year}-01-01`, tomorrow, tz, asOf);
    case "previous_month": {
      const first = `${today.slice(0, 7)}-01`;
      return windowOf(shiftDay(first, { months: -1 }), first, tz);
    }
    case "custom": {
      const from = input.from ?? "";
      const to = input.to ?? "";
      if (!isDay(from) || !isDay(to)) throw new Error("Choose a start and an end date.");
      if (to < from) throw new Error("The end date is before the start date.");
      if (from > today) throw new Error("The period starts in the future.");
      if (daysBetween(from, to) + 1 > MAX_DAYS) throw new Error(`Choose a period of ${MAX_DAYS} days or fewer.`);
      // A period reaching today is measured up to now, and compared with the same elapsed time.
      if (to >= today) return windowOf(from, tomorrow, tz, asOf);
      return windowOf(from, shiftDay(to, { days: 1 }), tz);
    }
  }
}

/**
 * The period to compare with. For a complete period, the same number of days immediately before it, or the same dates
 * a year earlier. For one still running, the same elapsed local days and time of day from the start of the period
 * before it (and never past that period's own end).
 */
export function comparisonWindow(current: Window, comparison: Comparison, preset: Preset, tz: string, asOf: number): Window | null {
  if (comparison === "none") return null;
  let startDay: string;
  if (comparison === "prior_year") startDay = shiftDay(current.fromDay, { years: -1 });
  else if (preset === "mtd") startDay = shiftDay(current.fromDay, { months: -1 });
  else if (preset === "qtd") startDay = shiftDay(current.fromDay, { months: -3 });
  else if (preset === "ytd") startDay = shiftDay(current.fromDay, { years: -1 });
  else startDay = shiftDay(current.fromDay, { days: -current.days });
  if (!current.partial) {
    const endDay = comparison === "prior_year" ? shiftDay(shiftDay(current.lastDay, { years: -1 }), { days: 1 }) : shiftDay(startDay, { days: current.days });
    return windowOf(startDay, endDay, tz);
  }
  // Elapsed: whole local days, then the same clock time on the next.
  const elapsedDays = current.days - 1;
  const minute = localParts(asOf, tz).minute;
  // The period before ends where this one starts: March 31 days into a month is compared with all of February.
  const naturalEnd = comparison === "previous_period" ? current.fromDay : null;
  const dayStart = startOfDate(shiftDay(startDay, { days: elapsedDays }), tz);
  let cut = atLocalMinute(dayStart, minute, tz);
  if (naturalEnd) cut = Math.min(cut, startOfDate(naturalEnd, tz));
  const endExclusive = shiftDay(startDay, { days: elapsedDays + 1 });
  return windowOf(startDay, endExclusive, tz, cut);
}

/** "Nov 1 – Nov 30, 2026", from the window's own dates. */
export function windowLabel(window: Pick<Window, "fromDay" | "lastDay">): string {
  const fmt = (day: string, withYear: boolean) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) });
  if (window.fromDay === window.lastDay) return fmt(window.fromDay, true);
  const sameYear = window.fromDay.slice(0, 4) === window.lastDay.slice(0, 4);
  return `${fmt(window.fromDay, !sameYear)} – ${fmt(window.lastDay, true)}`;
}

/** Each local day of a window, with its own half-open bounds. */
export function daysOf(window: Window, tz: string): { day: string; from: number; to: number }[] {
  const out: { day: string; from: number; to: number }[] = [];
  let start = window.from;
  for (let i = 0; i < window.days && start < window.to; i += 1) {
    const end = Math.min(addLocalDays(start, 1, tz), window.to);
    out.push({ day: localParts(start, tz).day, from: start, to: end });
    start = addLocalDays(start, 1, tz);
  }
  return out;
}
