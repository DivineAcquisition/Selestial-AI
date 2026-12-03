/** Days and clock times on the company's clock. Code produces every date and time a person reads. */
import { localParts } from "./availability";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The instant the company's local day containing `at` began. */
export function startOfLocalDay(at: number, timezone: string): number {
  let start = Math.floor(at / MINUTE) * MINUTE - localParts(at, timezone).minute * MINUTE;
  // On a day the clocks change, the first guess can land an hour off midnight.
  const minute = localParts(start, timezone).minute;
  if (minute !== 0) start += (minute > 720 ? 1440 - minute : -minute) * MINUTE;
  return start;
}

/**
 * The instant a calendar date (YYYY-MM-DD) begins on the company's clock. Noon UTC on that date is already the next
 * day east of UTC+12 (Auckland in summer), so it steps to the day that has this date (platform review P3-051).
 */
export function startOfDate(date: string, timezone: string): number {
  const [y, m, d] = date.split("-").map(Number);
  let start = startOfLocalDay(Date.UTC(y, m - 1, d, 12), timezone);
  for (let i = 0; i < 2 && localParts(start, timezone).day !== date; i += 1) start = addLocalDays(start, localParts(start, timezone).day < date ? 1 : -1, timezone);
  return start;
}

/** The start of the local day `days` after the day that starts at `dayStart`. */
export function addLocalDays(dayStart: number, days: number, timezone: string): number {
  return startOfLocalDay(dayStart + days * DAY + DAY / 2, timezone);
}

/**
 * The instant in the local day that starts at `dayStart` when the company's clock reads `minute` (minutes after
 * midnight; 1440 is the end of the day). Adding minutes to midnight is an hour off on a day the clocks change.
 */
export function atLocalMinute(dayStart: number, minute: number, timezone: string): number {
  if (minute >= 1440) return addLocalDays(dayStart, 1, timezone) + (minute - 1440) * MINUTE;
  const guess = dayStart + minute * MINUTE;
  let off = localParts(guess, timezone).minute - minute;
  if (off > 720) off -= 1440;
  if (off < -720) off += 1440;
  return guess - off * MINUTE;
}

export function clock(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(at));
}

export function dayName(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(at));
}

/** "today at 2:00 PM", "tomorrow at 9:00 AM" or "Tue, Mar 2 at 9:00 AM", relative to `asOf`. */
export function when(at: number, asOf: number, timezone: string): string {
  const today = startOfLocalDay(asOf, timezone);
  const day = startOfLocalDay(at, timezone);
  const time = clock(at, timezone);
  if (day === today) return `today at ${time}`;
  if (day === addLocalDays(today, 1, timezone)) return `tomorrow at ${time}`;
  if (day === addLocalDays(today, -1, timezone)) return `yesterday at ${time}`;
  return `${dayName(at, timezone)} at ${time}`;
}
