/** How Chat's history is laid out: which day a conversation belongs under, and how its time is written. Pure. */
import { localDate } from "@/lib/app/format";

const DAY = 24 * 60 * 60 * 1000;

const month = (at: number, now: number, timezone: string) => {
  const year = (value: number) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric" }).format(new Date(value));
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "long", ...(year(at) === year(now) ? {} : { year: "numeric" }) }).format(new Date(at));
};

/** Whole days between two dates on the company's calendar, so a clock change never moves a conversation a day. */
function daysBetween(at: number, now: number, timezone: string): number {
  return Math.round((Date.parse(localDate(now, timezone)) - Date.parse(localDate(at, timezone))) / DAY);
}

export function dayGroup(at: number, now: number, timezone: string): string {
  const days = daysBetween(at, now, timezone);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Previous 7 days";
  return month(at, now, timezone);
}

/** Rows already in order, cut where the heading changes. */
export function groupByDay<Row extends { lastAt: number }>(rows: readonly Row[], now: number, timezone: string): { label: string; rows: Row[] }[] {
  const out: { label: string; rows: Row[] }[] = [];
  for (const row of rows) {
    const label = dayGroup(row.lastAt, now, timezone);
    const last = out.at(-1);
    if (last?.label === label) last.rows.push(row);
    else out.push({ label, rows: [row] });
  }
  return out;
}

/** "2:14 PM" today, "Tue" this week, "Mar 2" before that. */
export function rowTime(at: number, now: number, timezone: string): string {
  const days = daysBetween(at, now, timezone);
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, ...options }).format(new Date(at));
  if (days <= 0) return format({ hour: "numeric", minute: "2-digit" });
  if (days < 7) return format({ weekday: "short" });
  return format({ month: "short", day: "numeric" });
}

/** When something was said, in full: "Fri, Dec 12, 2:14 PM". */
export function saidAt(at: number, now: number, timezone: string): string {
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, ...options }).format(new Date(at));
  const time = format({ hour: "numeric", minute: "2-digit" });
  return daysBetween(at, now, timezone) <= 0 ? time : `${format({ weekday: "short", month: "short", day: "numeric" })}, ${time}`;
}
