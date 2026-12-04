/**
 * The arrival times a person can offer on a day. Only times when the whole visit fits inside operating
 * hours are candidates; whether a crew is actually free is checked separately for each one
 * (lib/sales/capacity.ts). Operating hours alone never make a time "available".
 *
 * Dates are calendar strings and instants come from localInstant, so a day across a daylight-saving
 * change still has its own hours.
 */
import type { WeeklyWindow } from "../availability";
import { weekdayOf } from "./cadence";

export type Candidate = { minute: number };

/** With no operating hours set, these are offered, and the screen says so. */
export const DEFAULT_DAY = { startMinute: 8 * 60, endMinute: 17 * 60 };

export function dayWindows(hours: Pick<WeeklyWindow, "weekday" | "startMinute" | "endMinute">[], date: string): { startMinute: number; endMinute: number }[] {
  if (!hours.length) return [DEFAULT_DAY];
  const weekday = weekdayOf(date);
  return hours.filter((h) => h.weekday === weekday).map((h) => ({ startMinute: h.startMinute, endMinute: h.endMinute }));
}

/**
 * Arrival starts every `step` minutes, so that the visit (`minutes` long) ends by closing. The arrival
 * window does not move the start: a crew arriving at the window's end still has the visit's length to
 * work, which is shown as the latest finish.
 */
export function candidates(hours: Pick<WeeklyWindow, "weekday" | "startMinute" | "endMinute">[], date: string, minutes: number, step = 60, max = 12): Candidate[] {
  const out: Candidate[] = [];
  for (const window of dayWindows(hours, date)) {
    const first = Math.ceil(window.startMinute / 30) * 30;
    for (let minute = first; minute + minutes <= window.endMinute && out.length < max; minute += step) out.push({ minute });
  }
  return out;
}

/** Three times spread over the day, for the two-week overview: morning, middle and the last start. */
export function sampleTimes(all: Candidate[]): Candidate[] {
  if (all.length <= 3) return all;
  return [all[0]!, all[Math.floor(all.length / 2)]!, all[all.length - 1]!];
}

export type SlotState = "fits" | "tight" | "full" | "closed" | "unknown";

/** A day in the overview: open when any time fits, limited when only the last crew is free. */
export function dayState(states: SlotState[]): "open" | "limited" | "full" | "closed" | "unknown" {
  if (!states.length) return "closed";
  if (states.some((s) => s === "fits")) return "open";
  if (states.some((s) => s === "tight")) return "limited";
  if (states.every((s) => s === "closed")) return "closed";
  if (states.some((s) => s === "unknown")) return "unknown";
  return "full";
}
