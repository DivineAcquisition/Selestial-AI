/** Money, times and dates, always in the company's own timezone (the day the server means is the company's day). */

export function money(cents: number | null | undefined, currency = "USD"): string {
  if (cents === null || cents === undefined) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 }).format(cents / 100);
}

export function time(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(at);
}

export function timeRange(from: number, to: number, timeZone: string): string {
  return `${time(from, timeZone)} – ${time(to, timeZone)}`;
}

export function day(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone }).format(at);
}

export function longDay(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone }).format(at);
}

/** "Good morning" by the hour where the company is. */
export function greeting(at: number, timeZone: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone }).format(at));
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** Today's date key (YYYY-MM-DD) in a timezone. */
export function dateKey(at: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The instant a local day starts in a timezone (DST-safe: searches the offset at that instant). */
export function startOfDay(at: number, timeZone: string): number {
  const key = dateKey(at, timeZone);
  const [y, m, d] = key.split("-").map(Number);
  let guess = Date.UTC(y, m - 1, d);
  for (let i = 0; i < 3; i += 1) {
    const offset = offsetMinutes(guess, timeZone);
    guess = Date.UTC(y, m - 1, d) - offset * 60_000;
  }
  return guess;
}

export function addDays(dayStart: number, days: number, timeZone: string): number {
  // Noon avoids DST edges, then snap back to that day's start.
  return startOfDay(dayStart + days * 86_400_000 + 12 * 3_600_000, timeZone);
}

function offsetMinutes(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return Math.round((asUtc - at) / 60_000);
}

export function relative(at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000);
  if (Math.abs(minutes) < 1) return "just now";
  if (minutes > 0 && minutes < 60) return `${minutes} min ago`;
  if (minutes < 0 && minutes > -60) return `in ${-minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours > 0 && hours < 24) return `${hours} h ago`;
  if (hours < 0 && hours > -24) return `in ${-hours} h`;
  const days = Math.round(hours / 24);
  return days > 0 ? `${days} d ago` : `in ${-days} d`;
}

/** The instant a clock time ("HH:MM", 24h) happens on the local day of `dayAt` in a timezone, or null if unreadable. */
export function atLocalTime(dayAt: number, clock: string, timeZone: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  const key = dateKey(dayAt, timeZone);
  const [y, m, d] = key.split("-").map(Number);
  let guess = Date.UTC(y, m - 1, d, hours, minutes);
  for (let i = 0; i < 3; i += 1) guess = Date.UTC(y, m - 1, d, hours, minutes) - offsetMinutes(guess, timeZone) * 60_000;
  return guess;
}

/** "HH:MM" (24h) for an instant in a timezone; the inverse of atLocalTime. */
export function clockOf(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(at);
}

/** "2 h 15 min" from minutes. */
export function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
}

/** "Dec 2" from a "YYYY-MM-DD" date key (a calendar date, so no timezone shift). */
export function shortDate(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  if (!y || !m || !d) return key;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: y === new Date().getFullYear() ? undefined : "numeric", timeZone: "UTC" }).format(Date.UTC(y, m - 1, d));
}

/** "(212) 555-0142" for a US number in E.164; anything else as stored. */
export function phone(value: string): string {
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(value);
  return us ? `(${us[1]}) ${us[2]}-${us[3]}` : value;
}
