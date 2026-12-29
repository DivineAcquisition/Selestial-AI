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
 * Company-wide, and for scheduled visits per service area (`forecastAreas`) and per skill (`forecastSkills`): a group
 * is short when its unaccepted visits need more time than the cleaners who can serve it have free. Dispatch's own
 * per-visit check (lib/dispatch/workflow.ts) still catches each visit on its own.
 */
import type { Span } from "../lib/availability";
import { localParts } from "../lib/availability";
import type { CleanerSupply, Supply } from "../lib/booking/capacity";
import { addLocalDays, atLocalMinute, startOfLocalDay } from "../lib/time";
import type { CapacityRules } from "./improvement";
import type { ReliabilityLevel, Severity } from "./schema";

/** Names these rules. Change it whenever a threshold below changes, so a stored situation says which rules found it. */
export const CAPACITY_RULES_VERSION = "capacity-2026-12-09.skills";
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

/** One day of a forecast: from now, or midnight, to the next midnight on the company's clock. */
type ForecastDay = { day: string; weekday: number; dayStart: number; window: Span };
type CleanerMinutes = { available: number; busy: number };

/**
 * The days ahead, and what each cleaner has in each of them, worked out once and kept. Reading a clock is nearly all the
 * work in a forecast, and one pass asks for the same cleaners and days up to 180 times (the team, its areas and its
 * skills, for each way out simulate.ts tries). Asked afresh each time, a team of three ran past Convex's one second.
 */
export type TeamTime = { days: ForecastDay[]; of: (cleaner: CleanerSupply) => CleanerMinutes[] };

export function teamTime(timezone: string, now: number, days = HORIZON_DAYS): TeamTime {
  const today = startOfLocalDay(now, timezone);
  const ahead: ForecastDay[] = Array.from({ length: days }, (_, i) => {
    const dayStart = addLocalDays(today, i, timezone);
    const { weekday, day } = localParts(dayStart, timezone);
    return { day, weekday, dayStart, window: { startsAt: Math.max(dayStart, now), endsAt: addLocalDays(dayStart, 1, timezone) } };
  });
  // Most of a team starts and ends at the same few times.
  const edges = ahead.map(() => new Map<number, number>());
  const edge = (i: number, minute: number): number => {
    let at = edges[i]!.get(minute);
    if (at === undefined) edges[i]!.set(minute, (at = atLocalMinute(ahead[i]!.dayStart, minute, timezone)));
    return at;
  };
  const known = new Map<CleanerSupply, CleanerMinutes[]>();
  const work = (cleaner: CleanerSupply): CleanerMinutes[] =>
    ahead.map(({ weekday, window }, i) => {
      let available = 0;
      for (const w of cleaner.windows) {
        if (w.weekday !== weekday) continue;
        const span = { startsAt: Math.max(edge(i, w.startMinute), window.startsAt), endsAt: Math.min(edge(i, w.endMinute), window.endsAt) };
        if (span.endsAt > span.startsAt) available += minutesLess(span, cleaner.off);
      }
      let busy = 0;
      for (const b of cleaner.busy) busy += overlapMinutes(b, window);
      return { available, busy };
    });
  return {
    days: ahead,
    of: (cleaner) => {
      let minutes = known.get(cleaner);
      if (!minutes) known.set(cleaner, (minutes = work(cleaner)));
      return minutes;
    },
  };
}

/** The forecast for `days` company-local days starting today. Today counts only from `now` on. Pure. */
export function forecastCapacity(supply: Supply, now: number, days = HORIZON_DAYS, time = teamTime(supply.timezone, now, days)): Forecast {
  const out: CapacityDay[] = [];
  const holdsOnlyShortDays: string[] = [];
  let workedMinutes = 0;
  let workedDays = 0;
  for (const [i, { day, window }] of time.days.entries()) {
    let available = 0;
    let committed = 0;
    for (const cleaner of supply.cleaners) {
      const mine = time.of(cleaner)[i]!;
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

/**
 * Crew places nobody has accepted yet on one scheduled visit, with the visit's postal code ("" when unknown) and the
 * skills it needs. Holds carry neither.
 */
export type AreaDemand = { postalCode: string; skills?: string[]; span: Span; crew: number };

/** One service area on one day: the free time of the cleaners who work there, against that area's unaccepted visits. */
export type AreaDay = { area: string; day: string; freeMinutes: number; openMinutes: number; shortMinutes: number; cleaners: number };

/** One skill on one day: the free time of the ready cleaners who have it, against the unaccepted visits that need it. */
export type SkillDay = { skill: string; day: string; freeMinutes: number; openMinutes: number; shortMinutes: number; cleaners: number };

type GroupDay = { group: string; day: string; freeMinutes: number; openMinutes: number; shortMinutes: number; cleaners: number };

/**
 * For each group with unaccepted visits (an area, a skill), per day: the free time of the cleaners who can serve it
 * (what they said they can work less what they accepted) against the visits it holds. Only short days are returned.
 */
function forecastGroups(supply: Supply, demand: AreaDemand[], groupsOf: (d: AreaDemand) => string[], serves: (c: CleanerSupply, group: string) => boolean, time: TeamTime): GroupDay[] {
  const groups = [...new Set(demand.filter((d) => d.crew > 0).flatMap(groupsOf))].sort();
  if (groups.length === 0) return [];
  const asked = demand.map((d) => ({ d, groups: [...new Set(groupsOf(d))] }));
  const serving = new Map(groups.map((group) => [group, supply.cleaners.filter((c) => serves(c, group))]));
  const out: GroupDay[] = [];
  for (const [i, { day, window }] of time.days.entries()) {
    const openOf = new Map<string, number>();
    for (const { d, groups: into } of asked) {
      const minutes = overlapMinutes(d.span, window) * d.crew;
      if (minutes > 0) for (const group of into) openOf.set(group, (openOf.get(group) ?? 0) + minutes);
    }
    for (const group of groups) {
      const open = openOf.get(group) ?? 0;
      if (open <= 0) continue;
      const team = serving.get(group)!;
      const freeMinutes = team.reduce((sum, c) => sum + Math.max(0, time.of(c)[i]!.available - time.of(c)[i]!.busy), 0);
      const short = Math.max(0, Math.round(open - freeMinutes));
      if (short > 0) out.push({ group, day, freeMinutes: Math.round(freeMinutes), openMinutes: Math.round(open), shortMinutes: short, cleaners: team.length });
    }
  }
  return out;
}

/**
 * Per service area, for the areas with unaccepted visits. A cleaner counts in every area they serve, so a cleaner
 * shared by two areas can hide a shortfall in one; that errs toward fewer false alarms. Pure.
 */
export function forecastAreas(supply: Supply, demand: AreaDemand[], now: number, days = HORIZON_DAYS, time = teamTime(supply.timezone, now, days)): AreaDay[] {
  return forecastGroups(supply, demand, (d) => (d.postalCode ? [d.postalCode] : []), (c, area) => c.areas.includes(area), time).map(({ group, ...rest }) => ({ area: group, ...rest }));
}

/**
 * Per skill a visit needs, matched exactly as Dispatch matches it (lib/dispatch/eligibility.ts). Each skill is
 * checked on its own: it can show that nobody with a skill is free, never that one cleaner covers two skills at once,
 * so a cleaner with several skills counts for each. Pure.
 */
export function forecastSkills(supply: Supply, demand: AreaDemand[], now: number, days = HORIZON_DAYS, time = teamTime(supply.timezone, now, days)): SkillDay[] {
  return forecastGroups(supply, demand, (d) => d.skills ?? [], (c, skill) => c.skills.includes(skill), time).map(({ group, ...rest }) => ({ skill: group, ...rest }));
}

export type Groups = { areas?: AreaDay[]; skills?: SkillDay[] };

export type CapacityFinding = {
  severity: Severity;
  shortDays: CapacityDay[];
  nearDays: CapacityDay[];
  firstShortDay: string | null;
  /** Extra cleaner-days the shortest day needs, at the team's average working day. */
  cleanersNeeded: number;
  /** Service areas short on a day, even when the company's total fits. */
  areaShort: AreaDay[];
  /** Skills short on a day: more visits need it than the cleaners who have it can take. */
  skillShort: SkillDay[];
  /** True when Recruiter should be asked for staffing: a real shortfall, not only a busy stretch. */
  needsStaffing: boolean;
};

/** Every day short anywhere, company-wide, in one area or for one skill, in order. */
export function staffingDays(finding: Pick<CapacityFinding, "shortDays" | "areaShort"> & { skillShort?: SkillDay[] }): string[] {
  return [...new Set([...finding.shortDays.map((d) => d.day), ...finding.areaShort.map((a) => a.day), ...(finding.skillShort ?? []).map((k) => k.day)])].sort();
}

/** The live thresholds. A shadow experiment (improvement.ts) judges the same forecast with others, and never acts on them. */
export const LIVE_RULES: CapacityRules = { nearCapacity: NEAR_CAPACITY, criticalWithinDays: CRITICAL_WITHIN_DAYS };

/** Whether the forecast shows a situation, and how serious. Null when the days ahead fit. Pure. */
export function judgeCapacity(forecast: Forecast, groups: Groups = {}, rules: CapacityRules = LIVE_RULES): CapacityFinding | null {
  const areaShort = groups.areas ?? [];
  const skillShort = groups.skills ?? [];
  const shortDays = forecast.days.filter((d) => d.shortMinutes > 0);
  const nearDays = forecast.days.filter((d) => d.shortMinutes === 0 && d.utilization !== null && d.utilization >= rules.nearCapacity);
  if (shortDays.length === 0 && areaShort.length === 0 && skillShort.length === 0 && nearDays.length < 2) return null;
  const perDay = Math.max(60, forecast.averageDayMinutes);
  const maxShort = Math.max(0, ...shortDays.map((d) => d.shortMinutes), ...areaShort.map((a) => a.shortMinutes), ...skillShort.map((k) => k.shortMinutes));
  const cleanersNeeded = maxShort > 0 ? Math.ceil(maxShort / perDay) : 0;
  const days = staffingDays({ shortDays, areaShort, skillShort });
  const soon = new Set(forecast.days.slice(0, rules.criticalWithinDays).map((d) => d.day));
  const severity: Severity = days.some((d) => soon.has(d)) ? "critical" : days.length > 0 ? "warning" : "watch";
  return { severity, shortDays, nearDays, firstShortDay: days[0] ?? null, cleanersNeeded, areaShort, skillShort, needsStaffing: days.length > 0 };
}

/**
 * How far the finding can be trusted, from the evidence itself (Decision Reliability). A cut-short read, a shortfall
 * that only customers' unfinished bookings make, and a shortfall only far ahead each lower it, with the reason said.
 */
export function capacityReliability(forecast: Forecast, finding: CapacityFinding, options: { areasCut?: boolean; sharedCleaners?: boolean; multiSkilled?: boolean } = {}): { level: ReliabilityLevel; reasons: string[] } {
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
  if (finding.shortDays.length > 0 && finding.areaShort.length === 0 && finding.skillShort.length === 0 && holdOnly.length === finding.shortDays.length) {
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
  if (options.areasCut && (finding.areaShort.length > 0 || finding.skillShort.length > 0)) {
    lower("medium");
    reasons.push("There were more visits than the area and skill read takes, so some later days were not split out.");
  }
  if (options.sharedCleaners && finding.areaShort.length > 0) reasons.push("A cleaner who serves more than one area is counted in each, so an area can be shorter than shown.");
  if (options.multiSkilled && finding.skillShort.length > 0) reasons.push("Each skill is checked on its own, so a cleaner with several skills counts for each and a skill can be shorter than shown.");
  if (forecast.cleaners === 0) reasons.push("No ready cleaner has said when they can work.");
  if (reasons.length === 0) reasons.push("Based on scheduled visits and the team's stated availability.");
  return { level, reasons };
}
