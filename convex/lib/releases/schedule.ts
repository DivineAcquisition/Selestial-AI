/** When product news goes: Fridays at 10, the first Monday of the month at 10, on HQ's clock. Right on the days the clocks change. */
import { localParts } from "../availability";
import { addLocalDays, atLocalMinute, startOfLocalDay } from "../time";

export const DEFAULT_TIMEZONE = "America/New_York";
export const DEFAULT_WEEKLY = { prepare: false, weekday: 5, minute: 600 } as const;
export const DEFAULT_MONTHLY = { prepare: false, minute: 600 } as const;

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** A digest is drafted this long before it is due, so a person has time to read it. */
export const PREPARE_AHEAD = 2 * DAY;
/** A scheduled email that couldn't go within this long of its time doesn't go: a person picks another. */
export const WINDOW = 6 * HOUR;
/** An approval to send as soon as it is live lasts this long. */
export const LIVE_WITHIN = 14 * DAY;
export const FURTHEST = 60 * DAY;

function nextDay(now: number, timezone: string, minute: number, fits: (day: { weekday: number; date: number }) => boolean): number {
  let day = startOfLocalDay(now, timezone);
  for (let i = 0; i < 45; i += 1) {
    const at = atLocalMinute(day, minute, timezone);
    const { weekday, day: iso } = localParts(day + 12 * HOUR, timezone);
    if (at > now && fits({ weekday, date: Number(iso.slice(8)) })) return at;
    day = addLocalDays(day, 1, timezone);
  }
  throw new Error("No such day.");
}

export const nextWeekly = (now: number, timezone: string, weekly: { weekday: number; minute: number }) => nextDay(now, timezone, weekly.minute, (day) => day.weekday === weekly.weekday);
export const nextMonthly = (now: number, timezone: string, monthly: { minute: number }) => nextDay(now, timezone, monthly.minute, (day) => day.weekday === 1 && day.date <= 7);

/** "Friday, January 8, 2027 at 10:00 AM EST" */
export function sendTimeWords(at: number, timezone: string): string {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(at);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(at);
  return `${day} at ${time}`;
}

export const localDay = (at: number, timezone: string) => localParts(at, timezone).day;
