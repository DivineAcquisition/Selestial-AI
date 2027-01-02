/**
 * A calendar and a ledger of our own, for checking Recurring against (docs/recurring/07-testing.md). Nothing here comes from the
 * app: the calendar counts days one by one with its own months and leap years, and the clock is read from the time zone
 * database. If the app's arithmetic is wrong, this doesn't go wrong with it.
 */
const leap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
export const monthLength = (year: number, month: number) => [31, leap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
const two = (n: number) => String(n).padStart(2, "0");

export function following(day: string): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  if (date < monthLength(year, month)) return `${year}-${two(month)}-${two(date + 1)}`;
  return month < 12 ? `${year}-${two(month + 1)}-01` : `${year + 1}-01-01`;
}
/** 0 = Sunday, counted from Friday, January 1, 2027. */
export function weekdayFrom2027(day: string): number {
  let [at, weekday] = ["2027-01-01", 5];
  while (at < day) [at, weekday] = [following(at), (weekday + 1) % 7];
  return weekday;
}

export type Rule = { every: number } | { weekdays: number[]; everyWeeks: number } | { monthDays: number[] };

/** The days a plan that starts on `start` comes, through `last`. */
export function visitDays(rule: Rule, start: string, last: string): string[] {
  const out: string[] = [];
  let weekday = weekdayFrom2027(start);
  // Weeks run from Sunday, and the week of the first visit is the first.
  let week = 0;
  let since = 0;
  for (let day = start; day <= last; day = following(day)) {
    const [year, month, date] = day.split("-").map(Number) as [number, number, number];
    const due = "every" in rule ? since % rule.every === 0 : "weekdays" in rule ? rule.weekdays.includes(weekday) && week % rule.everyWeeks === 0 : rule.monthDays.some((wanted) => Math.min(wanted, monthLength(year, month)) === date);
    if (due) out.push(day);
    since += 1;
    weekday = (weekday + 1) % 7;
    if (weekday === 0) week += 1;
  }
  return out;
}

/** What a clock on the wall says at an instant. */
export function wall(at: number, timezone: string): { day: string; time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(at)).map((part) => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** Numbers that look random and are the same every time for one seed, so a failure can be had again. */
export const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** A record without these fields: what is left when it is compared or copied. */
export function without<T extends object, K extends keyof T>(row: T, ...keys: K[]): Omit<T, K> {
  const left = { ...row };
  for (const key of keys) delete left[key];
  return left;
}
