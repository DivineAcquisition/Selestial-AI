/**
 * Bounded simulation for a capacity shortfall (docs/intelligence/00-architecture.md). For an open shortfall it tries a
 * few ways out on a copy of the forecast and says which would clear it:
 *
 *   add_one        one more cleaner, free on the short days for the team's average day, in the short areas, with the
 *                  short skills
 *   add_needed     the fewest such cleaners that clear every short day (at most MAX_EXTRA)
 *   move_visits    unaccepted visits moved from short days to the same time one to three days later, where that day
 *                  stays clear (at most MAX_MOVES)
 *
 * Deterministic and pure: the same forecast always gives the same options. Bounded: at most MAX_FORECASTS forecasts
 * per pass. Nothing is changed: moving a visit means asking the customer, and adding a cleaner means hiring, both of
 * which stay with the Owner and Recruiter. A simulated cleaner never stands for a real person.
 */
import type { Id } from "../_generated/dataModel";
import { localParts } from "../lib/availability";
import type { CleanerSupply, Demand, Supply } from "../lib/booking/capacity";
import { addLocalDays, startOfLocalDay } from "../lib/time";
import { forecastAreas, forecastCapacity, forecastSkills, HORIZON_DAYS, judgeCapacity, staffingDays, teamTime, type AreaDemand, type CapacityFinding, type TeamTime } from "./capacity";

export const MAX_EXTRA = 5;
export const MAX_MOVES = 10;
export const MAX_FORECASTS = 60;
const DAY = 86_400_000;

export type OptionKind = "add_one" | "add_needed" | "move_visits";

export type SimOption = {
  kind: OptionKind;
  label: string;
  /** Whether every short day in the horizon clears. */
  clears: boolean;
  /** Short days left, and minutes short across them (each day's worst group), if this were done. */
  shortDaysLeft: number;
  shortMinutesLeft: number;
  /** What it would take: cleaners added, or visits moved (start, then the day it would move to). */
  cleanersAdded?: number;
  moves?: { from: string; to: string }[];
  /** What must be true, and checked again, before anyone acts on it. A simulation is never proof it can be done. */
  evidenceNeeded: string[];
};

/**
 * How to read the options: what the schedule shows now, what went in, what was assumed, and what the forecast does
 * not model. Aggregate minutes are not an assignment: a day that "clears" may still have no cleaner who can take a
 * particular visit once travel and the order of visits are counted.
 */
export type Assessment = {
  current: string;
  inputs: string[];
  assumptions: string[];
  modeled: string[];
  notModeled: string[];
};

export type Simulation = { options: SimOption[]; assessment: Assessment | null; forecasts: number; capped: boolean };

const EVIDENCE: Record<OptionKind, string[]> = {
  add_one: [
    "A real cleaner is hired, onboarded and free on the short days, in the short areas, with the short skills.",
    "The schedule is checked again when they start: the shortfall may have changed by then.",
  ],
  add_needed: [
    "Each new cleaner is hired, onboarded and free on the short days, in the short areas, with the short skills.",
    "The schedule is checked again when they start: the shortfall may have changed by then.",
  ],
  move_visits: [
    "Each customer agrees to the new day before anything moves.",
    "Each moved visit gets a cleaner at its new time, checked by the normal assignment steps.",
  ],
};

const MODELED = [
  "Each cleaner's working hours, time off and visits already assigned",
  "Service areas: an area can be short even when the team's total fits",
  "Skills a visit needs",
];
const NOT_MODELED = [
  "Travel time between visits, and distance within an area",
  "Whether one particular cleaner can take each visit: the forecast adds up free and needed minutes, it doesn't build an assignment",
  "The order of visits within a cleaner's day, so overlaps beyond the minutes counted are not checked",
  "Hiring lead time and cost, and whether a customer accepts a new day",
  "Prices and pay: no option changes either",
];

function hoursWords(minutes: number): string {
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/** The frame around the options: current condition, inputs, assumptions and limits. Pure. */
export function assessmentFor(supply: Supply, visits: AreaDemand[], finding: CapacityFinding, shortMinutes: number, dayMinutes: number): Assessment {
  const days = staffingDays(finding).length;
  return {
    current: `${days} ${days === 1 ? "day is" : "days are"} short in the next ${HORIZON_DAYS} days, ${hoursWords(shortMinutes)} short in total.`,
    inputs: [
      `${supply.cleaners.length} active ${supply.cleaners.length === 1 ? "cleaner" : "cleaners"} and their availability`,
      `${supply.demand.length} scheduled ${supply.demand.length === 1 ? "visit" : "visits"} in the next ${HORIZON_DAYS} days`,
      `${visits.length} of them not yet accepted by a cleaner, the only ones a move would touch`,
    ],
    assumptions: [
      `A simulated cleaner works from 8am for the team's average day (${hoursWords(dayMinutes)}), in every short area, with every short skill. No real person is meant.`,
      "A moved visit keeps its time and crew, one to three days later, and the customer agrees.",
      "Nothing else changes in the meantime: no cancellations, new bookings or time off.",
    ],
    modeled: MODELED,
    notModeled: NOT_MODELED,
  };
}

type World = { supply: Supply; visits: AreaDemand[] };

function outcome(world: World, now: number, time: TeamTime, budget: { left: number }): { finding: CapacityFinding | null; shortMinutes: number } {
  budget.left -= 1;
  const forecast = forecastCapacity(world.supply, now, HORIZON_DAYS, time);
  const finding = judgeCapacity(forecast, { areas: forecastAreas(world.supply, world.visits, now, HORIZON_DAYS, time), skills: forecastSkills(world.supply, world.visits, now, HORIZON_DAYS, time) });
  if (!finding || !finding.needsStaffing) return { finding: null, shortMinutes: 0 };
  // Per day, the worst of the team, its areas and its skills: one shortfall seen three ways counts once.
  const worst = new Map<string, number>();
  for (const row of [...finding.shortDays, ...finding.areaShort, ...finding.skillShort]) worst.set(row.day, Math.max(worst.get(row.day) ?? 0, row.shortMinutes));
  const minutes = [...worst.values()].reduce((a, b) => a + b, 0);
  return { finding, shortMinutes: minutes };
}

function summary(result: { finding: CapacityFinding | null; shortMinutes: number }) {
  const days = result.finding ? staffingDays(result.finding).length : 0;
  return { clears: days === 0, shortDaysLeft: days, shortMinutesLeft: result.shortMinutes };
}

/** A cleaner who could cover the short days: free all of each, in every short area, with every short skill. */
function extraCleaners(world: World, finding: CapacityFinding, count: number, now: number, dayMinutes: number): CleanerSupply[] {
  const tz = world.supply.timezone;
  const today = startOfLocalDay(now, tz);
  const shortDays = new Set(staffingDays(finding));
  const weekdays = new Set<number>();
  for (let i = 0; i < HORIZON_DAYS; i += 1) {
    const { weekday, day } = localParts(addLocalDays(today, i, tz), tz);
    if (shortDays.has(day)) weekdays.add(weekday);
  }
  const areas = [...new Set([...world.supply.cleaners.flatMap((c) => c.areas), ...finding.areaShort.map((a) => a.area)])];
  const skills = [...new Set(finding.skillShort.map((k) => k.skill))];
  const start = 8 * 60;
  const end = Math.min(24 * 60, start + Math.max(60, dayMinutes));
  return Array.from({ length: count }, (_, i) => ({
    id: `simulated-${i + 1}` as Id<"cleaners">,
    skills,
    areas,
    windows: [...weekdays].map((weekday) => ({ weekday, startMinute: start, endMinute: end })),
    off: [],
    busy: [],
  }));
}

function sameVisit(a: Demand, b: AreaDemand): boolean {
  return a.holdId === undefined && a.span.startsAt === b.span.startsAt && a.span.endsAt === b.span.endsAt && a.crew === b.crew;
}

/**
 * Ways out of a shortfall, tried on copies. `visits` are the unaccepted scheduled visits (situations.ts loadAreaDemand).
 * A copy keeps the same cleaners and changes only the work, so `time` holds for every one of them.
 */
export function simulateCapacity(supply: Supply, visits: AreaDemand[], now: number, time = teamTime(supply.timezone, now)): Simulation {
  const budget = { left: MAX_FORECASTS };
  const base: World = { supply, visits };
  const start = outcome(base, now, time, budget);
  if (!start.finding) return { options: [], assessment: null, forecasts: MAX_FORECASTS - budget.left, capped: false };
  const dayMinutes = forecastCapacity(supply, now, HORIZON_DAYS, time).averageDayMinutes;
  const options: SimOption[] = [];
  const withExtra = (n: number): World => ({ supply: { ...supply, cleaners: [...supply.cleaners, ...extraCleaners(base, start.finding!, n, now, dayMinutes)] }, visits });

  const one = summary(outcome(withExtra(1), now, time, budget));
  options.push({ kind: "add_one", label: "One more cleaner on the short days", cleanersAdded: 1, evidenceNeeded: EVIDENCE.add_one, ...one });

  if (!one.clears) {
    let found: SimOption | null = null;
    for (let n = 2; n <= MAX_EXTRA && budget.left > 0; n += 1) {
      const result = summary(outcome(withExtra(n), now, time, budget));
      if (result.clears) {
        found = { kind: "add_needed", label: `${n} more cleaners on the short days`, cleanersAdded: n, evidenceNeeded: EVIDENCE.add_needed, ...result };
        break;
      }
    }
    options.push(found ?? { kind: "add_needed", label: `More than ${MAX_EXTRA} cleaners would be needed`, cleanersAdded: MAX_EXTRA, evidenceNeeded: EVIDENCE.add_needed, ...summary(outcome(withExtra(MAX_EXTRA), now, time, budget)) });
  }

  // Move visits later, one at a time, keeping each move only if it leaves less short and the target day clear.
  let world: World = { supply: { ...supply, demand: [...supply.demand] }, visits: [...visits] };
  let current = start;
  const moves: { from: string; to: string }[] = [];
  const dayNames = new Map<number, string>();
  const dayOf = (at: number) => {
    let day = dayNames.get(at);
    if (day === undefined) dayNames.set(at, (day = localParts(at, supply.timezone).day));
    return day;
  };
  while (moves.length < MAX_MOVES && current.finding && budget.left > 0) {
    const short = new Set(staffingDays(current.finding));
    // The longest unaccepted visit on a short day first: it frees the most.
    const candidates = world.visits.filter((v) => short.has(dayOf(v.span.startsAt))).sort((a, b) => b.span.endsAt - b.span.startsAt - (a.span.endsAt - a.span.startsAt) || a.span.startsAt - b.span.startsAt);
    let moved = false;
    for (const visit of candidates) {
      for (let shift = 1; shift <= 3 && budget.left > 0; shift += 1) {
        const to = { ...visit, span: { startsAt: visit.span.startsAt + shift * DAY, endsAt: visit.span.endsAt + shift * DAY } };
        if (to.span.startsAt >= now + HORIZON_DAYS * DAY) break;
        const index = world.supply.demand.findIndex((d) => sameVisit(d, visit));
        const demand = [...world.supply.demand];
        if (index >= 0) demand.splice(index, 1, { span: to.span, crew: to.crew });
        const next: World = { supply: { ...world.supply, demand }, visits: world.visits.map((v) => (v === visit ? to : v)) };
        const result = outcome(next, now, time, budget);
        const targetShort = result.finding ? staffingDays(result.finding).includes(dayOf(to.span.startsAt)) : false;
        if (result.shortMinutes < current.shortMinutes && !targetShort) {
          world = next;
          current = result;
          moves.push({ from: dayOf(visit.span.startsAt), to: dayOf(to.span.startsAt) });
          moved = true;
          break;
        }
      }
      if (moved || budget.left <= 0) break;
    }
    if (!moved) break;
  }
  if (moves.length > 0) options.push({ kind: "move_visits", label: `Move ${moves.length} ${moves.length === 1 ? "visit" : "visits"} to a day with room`, moves, evidenceNeeded: EVIDENCE.move_visits, ...summary(current) });

  return { options, assessment: assessmentFor(supply, visits, start.finding, start.shortMinutes, dayMinutes), forecasts: MAX_FORECASTS - budget.left, capped: budget.left <= 0 };
}
