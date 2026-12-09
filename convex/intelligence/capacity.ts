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
 * Company-wide, and per service area for scheduled visits (`forecastAreas`): an area is short when its unaccepted
 * visits need more time than the cleaners who serve it have free. Skills are not split out; Dispatch's own per-visit
 * check (lib/dispatch/workflow.ts) still catches that visit by visit.
 */
import type { Span } from "../lib/availability";
import { localParts } from "../lib/availability";
import type { CleanerSupply, Supply } from "../lib/booking/capacity";
import { addLocalDays, atLocalMinute, startOfLocalDay } from "../lib/time";
import type { CapacityRules } from "./improvement";
import type { ReliabilityLevel, Severity } from "./schema";

/** Names these rules. Change it whenever a threshold below changes, so a stored situation says which rules found it. */
export const CAPACITY_RULES_VERSION = "capacity-2026-12-09.areas";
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

/** One cleaner's minutes on one company-local day: what they said they can work (less time off), and what is booked. */
function cleanerDay(cleaner: CleanerSupply, dayStart: number, window: Span, weekday: number, tz: string): { available: number; busy: number } {
  let available = 0;
  for (const w of cleaner.windows) {
    if (w.weekday !== weekday) continue;
    const span = { startsAt: Math.max(atLocalMinute(dayStart, w.startMinute, tz), window.startsAt), endsAt: Math.min(atLocalMinute(dayStart, w.endMinute, tz), window.endsAt) };
    if (span.endsAt > span.startsAt) available += minutesLess(span, cleaner.off);
  }
  let busy = 0;
  for (const b of cleaner.busy) busy += overlapMinutes(b, window);
  return { available, busy };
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
      const mine = cleanerDay(cleaner, dayStart, window, weekday, tz);
      if (mine.available > 0) {
        workedMinutes += mine.available;
        workedDays += 1;
      }
      available += mine.available;
      committed += mine.busy;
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

/** Crew places nobody has accepted yet on one scheduled visit, with the visit's postal code (holds carry none). */
export type AreaDemand = { postalCode: string; span: Span; crew: number };

/** One service area on one day: the free time of the cleaners who work there, against that area's unaccepted visits. */
export type AreaDay = { area: string; day: string; freeMinutes: number; openMinutes: number; shortMinutes: number; cleaners: number };

/**
 * Per service area, for the areas with unaccepted visits. A cleaner's free time is what they said they can work less
 * what they have accepted, and it counts in every area they serve, so a cleaner shared by two areas can hide a
 * shortfall in one; that errs toward fewer false alarms. Customers' holds carry no address and stay company-wide.
 * Only short days are returned. Pure.
 */
export function forecastAreas(supply: Supply, demand: AreaDemand[], now: number, days = HORIZON_DAYS): AreaDay[] {
  const tz = supply.timezone;
  const areas = [...new Set(demand.filter((d) => d.crew > 0 && d.postalCode !== "").map((d) => d.postalCode))].sort();
  if (areas.length === 0) return [];
  const today = startOfLocalDay(now, tz);
  const out: AreaDay[] = [];
  for (let i = 0; i < days; i += 1) {
    const dayStart = addLocalDays(today, i, tz);
    const window: Span = { startsAt: Math.max(dayStart, now), endsAt: addLocalDays(dayStart, 1, tz) };
    const { weekday, day } = localParts(dayStart, tz);
    const free = new Map<string, number>();
    for (const cleaner of supply.cleaners) {
      const mine = cleanerDay(cleaner, dayStart, window, weekday, tz);
      free.set(cleaner.id, Math.max(0, mine.available - mine.busy));
    }
    for (const area of areas) {
      let open = 0;
      for (const d of demand) if (d.postalCode === area) open += overlapMinutes(d.span, window) * d.crew;
      if (open <= 0) continue;
      const serving = supply.cleaners.filter((c) => c.areas.includes(area));
      const freeMinutes = serving.reduce((sum, c) => sum + (free.get(c.id) ?? 0), 0);
      const short = Math.max(0, Math.round(open - freeMinutes));
      if (short > 0) out.push({ area, day, freeMinutes: Math.round(freeMinutes), openMinutes: Math.round(open), shortMinutes: short, cleaners: serving.length });
    }
  }
  return out;
}

export type CapacityFinding = {
  severity: Severity;
  shortDays: CapacityDay[];
  nearDays: CapacityDay[];
  firstShortDay: string | null;
  /** Extra cleaner-days the shortest day needs, at the team's average working day. */
  cleanersNeeded: number;
  /** Service areas short on a day, even when the company's total fits. */
  areaShort: AreaDay[];
  /** True when Recruiter should be asked for staffing: a real shortfall, not only a busy stretch. */
  needsStaffing: boolean;
};

/** Every day short anywhere, company-wide or in one area, in order. */
export function staffingDays(finding: Pick<CapacityFinding, "shortDays" | "areaShort">): string[] {
  return [...new Set([...finding.shortDays.map((d) => d.day), ...finding.areaShort.map((a) => a.day)])].sort();
}

/** The live thresholds. A shadow experiment (improvement.ts) judges the same forecast with others, and never acts on them. */
export const LIVE_RULES: CapacityRules = { nearCapacity: NEAR_CAPACITY, criticalWithinDays: CRITICAL_WITHIN_DAYS };

/** Whether the forecast shows a situation, and how serious. Null when the days ahead fit. Pure. */
export function judgeCapacity(forecast: Forecast, areaShort: AreaDay[] = [], rules: CapacityRules = LIVE_RULES): CapacityFinding | null {
  const shortDays = forecast.days.filter((d) => d.shortMinutes > 0);
  const nearDays = forecast.days.filter((d) => d.shortMinutes === 0 && d.utilization !== null && d.utilization >= rules.nearCapacity);
  if (shortDays.length === 0 && areaShort.length === 0 && nearDays.length < 2) return null;
  const perDay = Math.max(60, forecast.averageDayMinutes);
  const maxShort = Math.max(0, ...shortDays.map((d) => d.shortMinutes), ...areaShort.map((a) => a.shortMinutes));
  const cleanersNeeded = maxShort > 0 ? Math.ceil(maxShort / perDay) : 0;
  const days = staffingDays({ shortDays, areaShort });
  const soon = new Set(forecast.days.slice(0, rules.criticalWithinDays).map((d) => d.day));
  const severity: Severity = days.some((d) => soon.has(d)) ? "critical" : days.length > 0 ? "warning" : "watch";
  return { severity, shortDays, nearDays, firstShortDay: days[0] ?? null, cleanersNeeded, areaShort, needsStaffing: days.length > 0 };
}

/**
 * How far the finding can be trusted, from the evidence itself (Decision Reliability). A cut-short read, a shortfall
 * that only customers' unfinished bookings make, and a shortfall only far ahead each lower it, with the reason said.
 */
export function capacityReliability(forecast: Forecast, finding: CapacityFinding, options: { areasCut?: boolean; sharedCleaners?: boolean } = {}): { level: ReliabilityLevel; reasons: string[] } {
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
  if (finding.shortDays.length > 0 && finding.areaShort.length === 0 && holdOnly.length === finding.shortDays.length) {
    lower("medium");
    reasons.push("The shortfall comes only from customers still finishing a booking; their holds may expire.");
  }
  const order = forecast.days.map((d) => d.day);
  const days = staffingDays(finding);
  const lateOnly = days.length > 0 && days.every((d) => order.indexOf(d) >= 7);
  if (lateOnly) {
    lower("medium");
    reasons.push("The shortfall is more than a week out, and availability can still change.");
  }
  if (options.areasCut && finding.areaShort.length > 0) {
    lower("medium");
    reasons.push("There were more visits than the area read takes, so some areas' later days were not split out.");
  }
  if (options.sharedCleaners && finding.areaShort.length > 0) reasons.push("A cleaner who serves more than one area is counted in each, so an area can be shorter than shown.");
  if (forecast.cleaners === 0) reasons.push("No ready cleaner has said when they can work.");
  if (reasons.length === 0) reasons.push("Based on scheduled visits and the team's stated availability.");
  return { level, reasons };
}
