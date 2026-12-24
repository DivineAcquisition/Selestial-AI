/**
 * When each message around a sales call is due, and dates as the person who booked reads them. Pure.
 *
 * Times are stored in UTC and read in the attendee's own IANA time zone. A zone that can't be read is never guessed:
 * founder emails then wait for staff, and texts go by email instead.
 */
import type { StepKind } from "./schema";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export type Window = { startHour: number; endHour: number };
export type Timing = {
  prepDelayMinutes: number;
  prepMinRemainingMinutes: number;
  dayReminderMinNoticeHours: number;
  joinLeadMinutes: number;
  joinMinNoticeMinutes: number;
  spacingHours: number;
  checkInBusinessDays: number;
  founderWindow: Window;
  smsWindow: Window;
};

export const DEFAULT_TIMING: Timing = {
  prepDelayMinutes: 10,
  prepMinRemainingMinutes: 120,
  dayReminderMinNoticeHours: 36,
  joinLeadMinutes: 15,
  joinMinNoticeMinutes: 60,
  spacingHours: 3,
  checkInBusinessDays: 2,
  founderWindow: { startHour: 8, endHour: 18 },
  smsWindow: { startHour: 9, endHour: 19 },
};

export function validZone(zone: string | null | undefined): zone is string {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function parts(at: number, zone: string) {
  const out = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" }).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return { date: `${out.year}-${out.month}-${out.day}`, hour: Number(out.hour), weekday: out.weekday };
}

export const within = (at: number, zone: string, window: Window) => {
  const { hour } = parts(at, zone);
  return hour >= window.startHour && hour < window.endHour;
};

/** `at` itself when it is inside the window, otherwise the moment the window next opens there (to the minute, DST included). */
export function nextIn(at: number, zone: string, window: Window): number {
  if (within(at, zone, window)) return at;
  // Every zone's offset is a whole number of quarter hours, so its wall-clock hour starts on one.
  for (let t = Math.ceil(at / (15 * MINUTE)) * 15 * MINUTE; t < at + 2 * DAY; t += 15 * MINUTE) if (within(t, zone, window)) return t;
  return at;
}

/** The same local time `days` business days later (Monday to Friday), found in the zone's own calendar. */
export function businessDaysLater(at: number, zone: string, days: number): number {
  let t = at;
  for (let left = days; left > 0; ) {
    t += DAY;
    if (!["Sat", "Sun"].includes(parts(t, zone).weekday)) left -= 1;
  }
  return t;
}

/** Whether `at` falls on the calendar day before `start`, where the person is. */
export function isTomorrow(at: number, start: number, zone: string): boolean {
  const day = (value: number) => Date.parse(`${parts(value, zone).date}T00:00:00Z`);
  return day(start) - day(at) === DAY;
}

const format = (at: number, zone: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options }).format(new Date(at)).replace(/[\u202f\u00a0]/g, " ");

export type When = { weekday: string; monthDay: string; fullDate: string; time: string; range: string; zone: string; minutes: number };

export function whenOf(start: number, end: number, zone: string): When {
  const time = (at: number) => format(at, zone, { hour: "numeric", minute: "2-digit" });
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(new Date(start)).find((p) => p.type === "timeZoneName")?.value ?? zone;
  const [from, to] = [time(start), time(end)];
  // "2:00–2:30 PM", and "11:45 AM–12:15 PM" when the halves differ.
  const range = from.slice(-2) === to.slice(-2) ? `${from.slice(0, -3)}–${to}` : `${from}–${to}`;
  return { weekday: format(start, zone, { weekday: "long" }), monthDay: format(start, zone, { month: "long", day: "numeric" }), fullDate: format(start, zone, { weekday: "long", month: "long", day: "numeric", year: "numeric" }), time: from, range, zone: name, minutes: Math.round((end - start) / MINUTE) };
}

// ── The plan ─────────────────────────────────────────────────────────────────────────────────────

export type Planned = { kind: StepKind; dueAt: number; skip?: string };

/**
 * The messages one appointment time gets, decided when it is booked or moved. A step that can't be useful is planned as
 * skipped, with why, and is never brought back later. `introDueAt`: when the prep note already goes, or went.
 */
export function planOccurrence(input: { now: number; start: number; zone: string | null; timing: Timing; occurrence: number; introAt: number | null; introPossible: boolean }): Planned[] {
  const { now, start, zone, timing, occurrence } = input;
  const left = start - now;
  const out: Planned[] = [];
  let intro = input.introAt;
  if (occurrence === 1) {
    out.push({ kind: "confirmation", dueAt: now });
    const wanted = now + timing.prepDelayMinutes * MINUTE;
    const due = zone ? nextIn(wanted, zone, timing.founderWindow) : wanted;
    const useful = start - due >= timing.prepMinRemainingMinutes * MINUTE;
    out.push({ kind: "prep", dueAt: due, ...(useful ? {} : { skip: `Too close to the call: less than ${words(timing.prepMinRemainingMinutes)} would be left to read it` }) });
    if (useful && input.introPossible) intro = due;
  } else out.push({ kind: "rescheduled", dueAt: now });
  const day = start - DAY;
  const crowded = intro !== null && Math.abs(day - intro) < timing.spacingHours * HOUR;
  if (left < timing.dayReminderMinNoticeHours * HOUR) out.push({ kind: "reminder_day", dueAt: Math.max(day, now), skip: `Booked less than ${timing.dayReminderMinNoticeHours} hours ahead` });
  else out.push({ kind: "reminder_day", dueAt: day, ...(crowded ? { skip: `Within ${timing.spacingHours} hours of Malik’s note` } : {}) });
  const join = start - timing.joinLeadMinutes * MINUTE;
  out.push({ kind: "join", dueAt: Math.max(join, now), ...(left < timing.joinMinNoticeMinutes * MINUTE ? { skip: `${occurrence === 1 ? "Booked" : "Moved"} less than ${words(timing.joinMinNoticeMinutes)} ahead` } : {}) });
  return out;
}

const words = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60} ${minutes === 60 ? "hour" : "hours"}` : `${minutes} minutes`);

/** The last moment a step is still worth sending. After it the step is skipped, never sent late. */
export function lastUseful(kind: StepKind, times: { dueAt: number; start: number; timing: Timing }): number {
  switch (kind) {
    case "prep":
      return times.start - times.timing.prepMinRemainingMinutes * MINUTE;
    case "reminder_day":
      return Math.min(times.dueAt + 4 * HOUR, times.start - times.timing.spacingHours * HOUR);
    case "join":
      return times.start - MINUTE;
    case "confirmation":
    case "rescheduled":
    case "text_confirmation":
    case "text_rescheduled":
      return Math.min(times.start, times.dueAt + 6 * HOUR);
    case "canceled":
    case "text_canceled":
      return times.dueAt + 6 * HOUR;
    case "no_show":
      return times.dueAt + 2 * DAY;
    case "check_in":
      return times.dueAt + 2 * DAY;
    case "recap":
      return times.dueAt + 7 * DAY;
  }
}
