/** US bank days: Monday to Friday without the Federal Reserve's holidays, on New York time, where ACH is settled. */
import { localDateKey, startOfLocalDate } from "./settings";

const ZONE = "America/New_York";
const HOUR = 3_600_000;

const day = (date: string) => new Date(`${date}T12:00:00Z`);
const keyOf = (d: Date) => d.toISOString().slice(0, 10);
const next = (date: string) => keyOf(new Date(day(date).getTime() + 24 * HOUR));

/** The nth weekday of a month (0 is Sunday). `nth` -1 is the last. */
function nth(year: number, month: number, weekday: number, n: number): string {
  if (n < 0) {
    const last = new Date(Date.UTC(year, month, 0, 12));
    return keyOf(new Date(last.getTime() - ((last.getUTCDay() - weekday + 7) % 7) * 24 * HOUR));
  }
  const first = new Date(Date.UTC(year, month - 1, 1, 12));
  return keyOf(new Date(first.getTime() + (((weekday - first.getUTCDay() + 7) % 7) + (n - 1) * 7) * 24 * HOUR));
}

/** The Fed closes on the Monday after a holiday that falls on a Sunday. One on a Saturday closes no weekday. */
export function bankHolidays(year: number): Set<string> {
  const fixed = [`${year}-01-01`, `${year}-06-19`, `${year}-07-04`, `${year}-11-11`, `${year}-12-25`].map((d) => (day(d).getUTCDay() === 0 ? next(d) : d));
  return new Set([...fixed, nth(year, 1, 1, 3), nth(year, 2, 1, 3), nth(year, 5, 1, -1), nth(year, 9, 1, 1), nth(year, 10, 1, 2), nth(year, 11, 4, 4)]);
}

export function isBankDay(date: string): boolean {
  const weekday = day(date).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !bankHolidays(Number(date.slice(0, 4))).has(date);
}

/** 9:00 in New York on the nth bank day after the day `from` falls on. */
export function bankDaysAfter(from: number, n: number): number {
  let date = localDateKey(from, ZONE);
  for (let left = n; left > 0; ) {
    date = next(date);
    if (isBankDay(date)) left -= 1;
  }
  return startOfLocalDate(date, ZONE) + 9 * HOUR;
}
