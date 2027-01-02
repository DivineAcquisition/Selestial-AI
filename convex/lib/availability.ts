/**
 * When a cleaner can work. Pure functions, so the same check runs in a mutation and in a test.
 * A cleaner is never offered a time they have not said they can work (brief, section 5).
 */
export type WeeklyWindow = { weekday: number; startMinute: number; endMinute: number };
export type Span = { startsAt: number; endsAt: number };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function isTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** One formatter per timezone, kept: making one takes about fifteen times as long as using it. */
const clocks = new Map<string, Intl.DateTimeFormat>();

function clockOf(timezone: string): Intl.DateTimeFormat {
  let clock = clocks.get(timezone);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    clocks.set(timezone, clock);
  }
  return clock;
}

/** The weekday (0 is Sunday), minute of the day and calendar day of an instant, on the company's clock. */
export function localParts(at: number, timezone: string): { weekday: number; minute: number; day: string } {
  const parts = clockOf(timezone).formatToParts(new Date(at));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    weekday: WEEKDAYS.indexOf(get("weekday")),
    minute: Number(get("hour")) * 60 + Number(get("minute")),
    day: `${get("year")}-${get("month")}-${get("day")}`,
  };
}

export function overlaps(a: Span, b: Span): boolean {
  return a.startsAt < b.endsAt && b.startsAt < a.endsAt;
}

/** The part of a span that falls on one local day, in minutes of that day. */
export type DayPart = { weekday: number; startMinute: number; endMinute: number };

/**
 * A span as the company's clock reads it, one part for each day it touches. Reading a clock is slow, so whoever compares many
 * people with the same span works this out once (lib/booking/capacity.ts). A span that ends exactly at midnight ends on its own
 * day, at minute 1440, as a window may (platform review P2-045). Null for one longer than any job.
 */
export function dayParts(span: Span, timezone: string): DayPart[] | null {
  const parts: DayPart[] = [];
  const end = localParts(span.endsAt, timezone);
  let at = span.startsAt;
  // A job is at most a day long, so it touches at most three days.
  for (let days = 0; days < 4; days += 1) {
    const start = localParts(at, timezone);
    const last = end.day === start.day || localParts(Math.max(at, span.endsAt - 1), timezone).day === start.day;
    parts.push({ weekday: start.weekday, startMinute: start.minute, endMinute: last && end.day === start.day ? end.minute : 1440 });
    if (last) return parts;
    at = nextMidnight(at, start, timezone);
  }
  return null;
}

/** True when these weekly windows cover every part. */
export const coversParts = (windows: readonly WeeklyWindow[], parts: DayPart[] | null): boolean =>
  parts !== null && parts.every((part) => windows.some((window) => window.weekday === part.weekday && window.startMinute <= part.startMinute && part.endMinute <= window.endMinute));

/**
 * True when the cleaner said they can work the whole span. Windows are per day, so a shift that crosses midnight on the
 * company's clock needs both: one that runs to midnight, and one from midnight on the next day.
 */
export function withinWeeklyWindows(windows: WeeklyWindow[], span: Span, timezone: string): boolean {
  return coversParts(windows, dayParts(span, timezone));
}

/** When the next local day begins. On a day the clocks change, it is not 24 hours after this one did. */
function nextMidnight(at: number, start: { minute: number; day: string }, timezone: string): number {
  let next = at - (at % 60_000) + (1440 - start.minute) * 60_000;
  const landed = localParts(next, timezone);
  if (landed.minute !== 0) next += (landed.day === start.day ? 1440 - landed.minute : -landed.minute) * 60_000;
  return next;
}

export type AvailabilityAnswer = { available: true } | { available: false; reason: "outside_hours" | "time_off" | "already_booked" };

export function availabilityFor(input: { windows: WeeklyWindow[]; timeOff: Span[]; booked: Span[]; span: Span; timezone: string }): AvailabilityAnswer {
  if (!withinWeeklyWindows(input.windows, input.span, input.timezone)) return { available: false, reason: "outside_hours" };
  if (input.timeOff.some((off) => overlaps(off, input.span))) return { available: false, reason: "time_off" };
  if (input.booked.some((other) => overlaps(other, input.span))) return { available: false, reason: "already_booked" };
  return { available: true };
}

export const UNAVAILABLE_WORDS: Record<"outside_hours" | "time_off" | "already_booked", string> = {
  outside_hours: "This cleaner has not said they can work at that time.",
  time_off: "This cleaner has time off then.",
  already_booked: "This cleaner already has an offer or a job that overlaps this one.",
};
