/**
 * Demand against capacity, day by day, for the days ahead (Situational Awareness, scenario A). Deterministic: it
 * reads the same supply the booking calendar and Dispatch use (lib/booking/capacity.ts `loadSupply`) and does
 * arithmetic on it. No model is called, and no record is changed.
 *
 * Per company-local day:
 *   available  = minutes the ready team said it can work (weekly windows), less time off and unavailable exceptions
 *   committed  = minutes of visits a ready cleaner has accepted
 *   open       = minutes of crew places nobody has accepted yet, and of customers' live booking holds
 *   short      = committed + open beyond available
 *
 * This is company-wide. It does not yet split by service area or skill, so a day can show room overall while one
 * area is short; Dispatch's own per-visit check (lib/dispatch/workflow.ts) still catches that visit by visit.
 */
import type { Span } from "../lib/availability";
import { localParts } from "../lib/availability";
import type { Supply } from "../lib/booking/capacity";
import { addLocalDays, atLocalMinute, startOfLocalDay } from "../lib/time";
import type { ReliabilityLevel, Severity } from "./schema";

/** Names these rules. Change it whenever a threshold below changes, so a stored situation says which rules found it. */
export const CAPACITY_RULES_VERSION = "capacity-2026-12-09";
export const HORIZON_DAYS = 14;
/** Days this close with a shortfall make it critical: there is little time left to hire or move work. */
export const CRITICAL_WITHIN_DAYS = 3;
/** At or above this share of the team's time on two or more days, the business is near capacity. */
export const NEAR_CAPACITY = 0.9;
/** A working day for a cleaner when the team's own windows can't tell (nobody has said when they work). */
export const FALLBACK_DAY_MINUTES = 8 * 60;

const MINUTE = 60_000;

/** A company-local day (YYYY-MM-DD) as people say it: "Tue, Mar 2". */
export function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, 12)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
}

export type CapacityDay = {
  day: string;
  availableMinutes: number;
  committedMinutes: number;
  openMinutes: number;
  openVisits: number;
  utilization: number | null;
  shortMinutes: number;
};

export type Forecast = {
  days: CapacityDay[];
  cleaners: number;
  /** The team's average working day in minutes, over the days anyone works. */
  averageDayMinutes: number;
  /** Set when the read of visits or holds was cut short: nothing past it is known. */
  through?: number;
  holdsOnlyShortDays: string[];
};

function overlapMinutes(a: Span, b: Span): number {
  return Math.max(0, Math.min(a.endsAt, b.endsAt) - Math.max(a.startsAt, b.startsAt)) / MINUTE;
}

/** The minutes of `span` not covered by any of `cut` (which may overlap one another). */
function minutesLess(span: Span, cut: Span[]): number {
  const pieces = cut
    .map((c) => ({ startsAt: Math.max(span.startsAt, c.startsAt), endsAt: Math.min(span.endsAt, c.endsAt) }))
    .filter((c) => c.endsAt > c.startsAt)
    .sort((a, b) => a.startsAt - b.startsAt);
  let covered = 0;
  let reach = span.startsAt;
  for (const piece of pieces) {
    const from = Math.max(piece.startsAt, reach);
    if (piece.endsAt > from) covered += piece.endsAt - from;
    reach = Math.max(reach, piece.endsAt);
  }
  return Math.max(0, span.endsAt - span.startsAt - covered) / MINUTE;
}

/** The forecast for `days` company-local days starting today. Today counts only from `now` on. Pure. */
export function forecastCapacity(supply: Supply, now: number, days = HORIZON_DAYS): Forecast {
  const tz = supply.timezone;
  const today = startOfLocalDay(now, tz);
  const out: CapacityDay[] = [];
  const holdsOnlyShortDays: string[] = [];
  let workedMinutes = 0;
  let workedDays = 0;
  for (let i = 0; i < days; i += 1) {
    const dayStart = addLocalDays(today, i, tz);
    const dayEnd = addLocalDays(dayStart, 1, tz);
    const window: Span = { startsAt: Math.max(dayStart, now), endsAt: dayEnd };
    const { weekday, day } = localParts(dayStart, tz);

    let available = 0;
    let committed = 0;
    for (const cleaner of supply.cleaners) {
      let mine = 0;
      for (const w of cleaner.windows) {
        if (w.weekday !== weekday) continue;
        const span = { startsAt: Math.max(atLocalMinute(dayStart, w.startMinute, tz), window.startsAt), endsAt: Math.min(atLocalMinute(dayStart, w.endMinute, tz), window.endsAt) };
        if (span.endsAt > span.startsAt) mine += minutesLess(span, cleaner.off);
      }
      if (mine > 0) {
        workedMinutes += mine;
        workedDays += 1;
      }
      available += mine;
      for (const busy of cleaner.busy) committed += overlapMinutes(busy, window);
    }

    let open = 0;
    let openFromVisits = 0;
    let openVisits = 0;
    for (const d of supply.demand) {
      const minutes = overlapMinutes(d.span, window) * d.crew;
      if (minutes <= 0) continue;
      open += minutes;
      if (d.holdId === undefined) {
        openFromVisits += minutes;
        openVisits += 1;
      }
    }

    const load = committed + open;
    const short = Math.max(0, Math.round(load - available));
    if (short > 0 && Math.round(committed + openFromVisits - available) <= 0) holdsOnlyShortDays.push(day);
    out.push({
      day,
      availableMinutes: Math.round(available),
      committedMinutes: Math.round(committed),
      openMinutes: Math.round(open),
      openVisits,
      utilization: available > 0 ? Math.round((load / available) * 100) / 100 : load > 0 ? null : 0,
      shortMinutes: short,
    });
  }
  return {
    days: out,
    cleaners: supply.cleaners.length,
    averageDayMinutes: workedDays > 0 ? Math.round(workedMinutes / workedDays) : FALLBACK_DAY_MINUTES,
    ...(supply.through !== undefined ? { through: supply.through } : {}),
    holdsOnlyShortDays,
  };
}

export type CapacityFinding = {
  severity: Severity;
  shortDays: CapacityDay[];
  nearDays: CapacityDay[];
  firstShortDay: string | null;
  /** Extra cleaner-days the shortest day needs, at the team's average working day. */
  cleanersNeeded: number;
  /** True when Recruiter should be asked for staffing: a real shortfall, not only a busy stretch. */
  needsStaffing: boolean;
};

/** Whether the forecast shows a situation, and how serious. Null when the days ahead fit. Pure. */
export function judgeCapacity(forecast: Forecast): CapacityFinding | null {
  const shortDays = forecast.days.filter((d) => d.shortMinutes > 0);
  const nearDays = forecast.days.filter((d) => d.shortMinutes === 0 && d.utilization !== null && d.utilization >= NEAR_CAPACITY);
  if (shortDays.length === 0 && nearDays.length < 2) return null;
  const maxShort = Math.max(0, ...shortDays.map((d) => d.shortMinutes));
  const cleanersNeeded = maxShort > 0 ? Math.ceil(maxShort / Math.max(60, forecast.averageDayMinutes)) : 0;
  const soon = new Set(forecast.days.slice(0, CRITICAL_WITHIN_DAYS).map((d) => d.day));
  const severity: Severity = shortDays.some((d) => soon.has(d.day)) ? "critical" : shortDays.length > 0 ? "warning" : "watch";
  return { severity, shortDays, nearDays, firstShortDay: shortDays[0]?.day ?? null, cleanersNeeded, needsStaffing: shortDays.length > 0 };
}

/**
 * How far the finding can be trusted, from the evidence itself (Decision Reliability). A cut-short read, a shortfall
 * that only customers' unfinished bookings make, and a shortfall only far ahead each lower it, with the reason said.
 */
export function capacityReliability(forecast: Forecast, finding: CapacityFinding): { level: ReliabilityLevel; reasons: string[] } {
  const reasons: string[] = [];
  let level: ReliabilityLevel = "high";
  const lower = (to: ReliabilityLevel) => {
    if (to === "low" || (to === "medium" && level === "high")) level = to;
  };
  if (forecast.through !== undefined) {
    lower("low");
    reasons.push("There were more visits than one read takes, so the days past the last one read are unknown.");
  }
  const holdOnly = finding.shortDays.filter((d) => forecast.holdsOnlyShortDays.includes(d.day));
  if (finding.shortDays.length > 0 && holdOnly.length === finding.shortDays.length) {
    lower("medium");
    reasons.push("The shortfall comes only from customers still finishing a booking; their holds may expire.");
  }
  const lateOnly = finding.shortDays.length > 0 && finding.shortDays.every((d) => forecast.days.indexOf(d) >= 7);
  if (lateOnly) {
    lower("medium");
    reasons.push("The shortfall is more than a week out, and availability can still change.");
  }
  if (forecast.cleaners === 0) reasons.push("No ready cleaner has said when they can work.");
  if (reasons.length === 0) reasons.push("Based on scheduled visits and the team's stated availability.");
  return { level, reasons };
}
