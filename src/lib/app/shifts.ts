/** A shift's times in words, on the building's clock. The end's day is said when it is not the day it starts. */
const words = (at: number, timezone: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, ...options }).format(new Date(at));
const DAY: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };
const CLOCK: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

export function shiftTime(shift: { startsAt: number; endsAt: number }, timezone: string, companyTimezone = timezone): string {
  const day = words(shift.startsAt, timezone, DAY);
  // A shift that ends exactly at midnight ends on its own day.
  const ends = words(shift.endsAt - 1, timezone, DAY);
  const zone = timezone === companyTimezone ? "" : ` ${words(shift.startsAt, timezone, { timeZoneName: "short" }).split(" ").pop()}`;
  return `${day}, ${words(shift.startsAt, timezone, CLOCK)} to ${ends === day ? "" : `${ends}, `}${words(shift.endsAt, timezone, CLOCK)}${zone}`;
}
