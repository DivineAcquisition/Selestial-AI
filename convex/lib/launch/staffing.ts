/**
 * The seven-day staffing plan, worked out from what is on record. Pure.
 *
 * Hours are cleaner-hours: two people for three hours is six. A visit's time on the clock is said apart from it. Nothing
 * is filled in: with no cleaners on record the hours you have are unknown (null), not zero, and the plan says what the
 * work would need instead. Someone who was only offered a visit hasn't taken it.
 */
import { localParts, type Span, type WeeklyWindow } from "../availability";
import { dayNumber, dayString } from "../services/engine";

export type PlanCleaner = { id: string; name: string; windows: WeeklyWindow[]; off: Span[]; exceptions: { date: string; kind: "available" | "unavailable"; startMinute?: number; endMinute?: number }[] };
export type PlanVisit = { id: string; label: string; startsAt: number; endsAt: number; crew: number; accepted: string[]; offered: number };
export type Target = { label: string; visitsPerWeek: number; elapsedMinutes: number; crew: number };
export type PlanInput = { now: number; startDay: string; timezone: string; cleaners: PlanCleaner[]; visits: PlanVisit[]; targets: Target[]; workdays: number[]; dayMinutes: number; travelBufferMinutes: number };

export type PlanDay = {
  day: string;
  weekday: number;
  works: boolean;
  /** Minutes cleaners said they can work, less time off. Null while nobody's hours are on record. */
  availableMinutes: number | null;
  /** Minutes accepted visits take, travel between visits included. */
  committedMinutes: number;
  /** Minutes the day's visits need in all, whoever takes them. */
  neededMinutes: number;
  remainingMinutes: number | null;
  visits: number;
  uncovered: { id: string; label: string; startsAt: number; short: number; offered: number }[];
  conflicts: { cleaner: string; words: string }[];
};
export type Shift = { label: string; people: number; days: number; hoursEach: number };
export type StaffingPlan = {
  basis: "records" | "target" | "empty";
  days: PlanDay[];
  cleaners: number;
  withoutHours: string[];
  /** For the work on record, or the week they want to staff for. */
  weeklyNeedMinutes: number;
  weeklyHaveMinutes: number | null;
  shifts: Shift[];
  /** Days that need more people than there are, busiest first. */
  short: { day: string; minutes: number }[];
  assumptions: string[];
  next: { words: string; label: string; href: string };
};

const overlap = (a: Span, b: Span) => Math.max(0, Math.min(a.endsAt, b.endsAt) - Math.max(a.startsAt, b.startsAt));

/** Minutes one person can work on one day: their week, that date's changes, less time off. */
export function minutesOn(cleaner: PlanCleaner, day: string, weekday: number, timezone: string): number {
  const changes = cleaner.exceptions.filter((row) => row.date === day);
  if (changes.some((row) => row.kind === "unavailable" && row.startMinute === undefined)) return 0;
  const free = new Uint8Array(24 * 60);
  for (const window of cleaner.windows) if (window.weekday === weekday) free.fill(1, window.startMinute, window.endMinute);
  for (const row of changes) free.fill(row.kind === "available" ? 1 : 0, row.startMinute ?? 0, row.endMinute ?? 24 * 60);
  for (const off of cleaner.off) {
    const from = localParts(off.startsAt, timezone);
    const to = localParts(off.endsAt, timezone);
    if (to.day < day || from.day > day) continue;
    free.fill(0, from.day < day ? 0 : from.minute, to.day > day ? 24 * 60 : to.minute);
  }
  return free.reduce((sum, value) => sum + value, 0);
}

export function staffingPlan(input: PlanInput): StaffingPlan {
  const first = dayNumber(input.startDay)!;
  const known = input.cleaners.filter((row) => row.windows.length > 0 || row.exceptions.some((e) => e.kind === "available"));
  const days: PlanDay[] = [];
  for (let i = 0; i < 7; i += 1) {
    const day = dayString(first + i);
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    const visits = input.visits.filter((row) => localParts(row.startsAt, input.timezone).day === day);
    let committed = 0;
    let needed = 0;
    const uncovered: PlanDay["uncovered"] = [];
    const conflicts: PlanDay["conflicts"] = [];
    const byCleaner = new Map<string, PlanVisit[]>();
    for (const visit of visits) {
      const minutes = Math.round((visit.endsAt - visit.startsAt) / 60_000);
      needed += minutes * visit.crew;
      committed += minutes * Math.min(visit.crew, visit.accepted.length);
      if (visit.accepted.length < visit.crew) uncovered.push({ id: visit.id, label: visit.label, startsAt: visit.startsAt, short: visit.crew - visit.accepted.length, offered: visit.offered });
      for (const id of visit.accepted) byCleaner.set(id, [...(byCleaner.get(id) ?? []), visit]);
    }
    for (const [id, taken] of byCleaner) {
      const name = input.cleaners.find((row) => row.id === id)?.name ?? "A cleaner";
      const sorted = [...taken].sort((a, b) => a.startsAt - b.startsAt);
      sorted.forEach((visit, at) => {
        const next = sorted[at + 1];
        if (!next) return;
        committed += input.travelBufferMinutes;
        if (overlap(visit, next) > 0) conflicts.push({ cleaner: name, words: `Accepted two visits at once: ${visit.label} and ${next.label}.` });
        else if (next.startsAt - visit.endsAt < input.travelBufferMinutes * 60_000) conflicts.push({ cleaner: name, words: `Only ${Math.round((next.startsAt - visit.endsAt) / 60_000)} minutes between ${visit.label} and ${next.label}.` });
      });
    }
    const available = known.length ? known.reduce((sum, row) => sum + minutesOn(row, day, weekday, input.timezone), 0) : null;
    days.push({ day, weekday, works: input.workdays.includes(weekday), availableMinutes: available, committedMinutes: committed, neededMinutes: needed, remainingMinutes: available === null ? null : available - committed, visits: visits.length, uncovered, conflicts });
  }

  const basis: StaffingPlan["basis"] = input.visits.length ? "records" : input.targets.some((row) => row.visitsPerWeek > 0) ? "target" : "empty";
  const need = basis === "records" ? days.reduce((sum, row) => sum + row.neededMinutes, 0) : input.targets.reduce((sum, row) => sum + row.visitsPerWeek * (row.elapsedMinutes + input.travelBufferMinutes) * row.crew, 0);
  const have = known.length ? days.reduce((sum, row) => sum + (row.availableMinutes ?? 0), 0) : null;
  const workdays = Math.max(1, input.workdays.length);
  const shifts: Shift[] = [];
  if (basis === "target")
    for (const row of input.targets.filter((t) => t.visitsPerWeek > 0)) {
      // How many visits one crew fits in a day decides how many crews, and each crew is its people.
      const perDay = Math.max(1, Math.floor(input.dayMinutes / (row.elapsedMinutes + input.travelBufferMinutes)));
      const crews = Math.max(1, Math.ceil(row.visitsPerWeek / (perDay * workdays)));
      const daysNeeded = Math.min(workdays, Math.ceil(row.visitsPerWeek / (perDay * crews)));
      shifts.push({ label: row.label, people: crews * row.crew, days: daysNeeded, hoursEach: Math.round((Math.min(perDay, Math.ceil(row.visitsPerWeek / (crews * daysNeeded))) * (row.elapsedMinutes + input.travelBufferMinutes)) / 6) / 10 });
    }
  const short = days.filter((row) => row.remainingMinutes !== null && row.neededMinutes > (row.availableMinutes ?? 0)).map((row) => ({ day: row.day, minutes: row.neededMinutes - (row.availableMinutes ?? 0) })).sort((a, b) => b.minutes - a.minutes);
  const uncovered = days.flatMap((row) => row.uncovered);
  const withoutHours = input.cleaners.filter((row) => !known.includes(row)).map((row) => row.name);
  const next = !input.cleaners.length
    ? { words: "Add your cleaners to see the hours you really have.", label: "Add or import cleaners", href: "/app/cleaners" }
    : uncovered.length
      ? { words: `${uncovered.length} ${uncovered.length === 1 ? "visit still needs" : "visits still need"} someone who has accepted.`, label: "Open Dispatch", href: "/app/agents/dispatch/dispatch-board" }
      : withoutHours.length
        ? { words: `${withoutHours.length === 1 ? `${withoutHours[0]} hasn't` : `${withoutHours.length} cleaners haven't`} said when they can work.`, label: "Add their hours", href: "/app/cleaners" }
        : days.some((row) => row.conflicts.length)
          ? { words: "Someone has visits that are too close together.", label: "Open the schedule", href: "/app/schedule" }
          : basis === "records"
            ? { words: "Every visit this week has someone who accepted it.", label: "Open the schedule", href: "/app/schedule" }
            : { words: "Add your first visits and this plan fills in by itself.", label: "Add a visit", href: "/app/schedule" };
  return {
    basis, days, cleaners: input.cleaners.length, withoutHours, weeklyNeedMinutes: need, weeklyHaveMinutes: have, shifts, short, next,
    assumptions: [
      `${input.travelBufferMinutes} minutes are kept between visits.`,
      ...(basis === "target" ? [`The week you want to staff for: ${input.targets.filter((t) => t.visitsPerWeek > 0).map((t) => `${t.visitsPerWeek} ${t.label.toLowerCase()} visits, about ${Math.round(t.elapsedMinutes / 6) / 10} hours each for ${t.crew} ${t.crew === 1 ? "person" : "people"}`).join("; ")}.`, `Days of ${Math.round(input.dayMinutes / 6) / 10} hours, ${workdays} days a week.`] : []),
      ...(known.length ? [] : ["The hours you have are unknown until your cleaners' hours are on record."]),
    ],
  };
}
