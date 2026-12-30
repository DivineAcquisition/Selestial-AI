/**
 * The booking calendar of a large company (convex/bookingSessions.ts days): a month of times against every cleaner. Convex stops
 * a function after one second of its own work, and on December 30, 2026 the development deployment did, at 52 cleaners.
 * Reading a time zone's clock is the slow part, so that is what is counted here.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../_generated/dataModel";
import type { WeeklyWindow } from "../availability";
import { addLocalDays, startOfLocalDay } from "../time";
import { candidateStarts, occupied, spareCrew, type CleanerSupply, type Need, type Supply } from "./capacity";

const TZ = "America/Los_Angeles";
const HOUR = 3_600_000;
const week = (startMinute: number, endMinute: number): WeeklyWindow[] => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute, endMinute }));
const need: Need = { crew: 1, skills: ["home"], postalCode: "02108", elapsedMinutes: 60, windowMinutes: 60 };
const from = Date.UTC(2026, 11, 30, 8);

/** Everyone is on another visit all month, so no day has a free time and every start is looked at. */
function company(cleaners: number, windows = week(0, 1440)): Supply {
  const busy = [{ startsAt: from - 24 * HOUR, endsAt: from + 40 * 24 * HOUR }];
  return {
    timezone: TZ, bufferMinutes: 30,
    cleaners: Array.from({ length: cleaners }, (_, i): CleanerSupply => ({ id: `c${i}` as Id<"cleaners">, skills: ["home"], areas: ["02108"], windows, off: [], busy })),
    demand: Array.from({ length: 200 }, (_, i) => ({ span: { startsAt: from + i * 3 * HOUR, endsAt: from + i * 3 * HOUR + HOUR }, crew: 1 })),
  };
}
/** What the calendar works out: each day of the next month, and whether any time on it is free. */
function month(supply: Supply): boolean[] {
  const days: boolean[] = [];
  let day = startOfLocalDay(from, TZ);
  for (let i = 0; i < 30; i += 1, day = addLocalDays(day, 1, TZ)) {
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(day + 12 * HOUR));
    const starts = candidateStarts({ date, hours: week(0, 1440), slotMinutes: 60, earliest: from, need, timezone: TZ });
    days.push(starts.some((at) => spareCrew(supply, occupied(at, need), need) >= 1));
  }
  return days;
}

afterEach(() => void vi.restoreAllMocks());
describe("a month of times for a large company", () => {
  it("reads the company's clock no more often for 300 cleaners than for one", () => {
    const count = (cleaners: number) => {
      const clock = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
      expect(month(company(cleaners))).toEqual(Array.from({ length: 30 }, () => false));
      const times = clock.mock.calls.length;
      clock.mockRestore();
      return times;
    };
    const one = count(1);
    expect(count(300)).toBe(one);
  });
});
