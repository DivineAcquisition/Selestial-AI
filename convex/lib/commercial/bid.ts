/**
 * The commercial bid: what a month of a contract costs to deliver, and what to charge for it.
 *
 * One calculation for both ways of estimating. The money is worked out by the calculator the public bid page and Chat
 * already use (lib/chat/pricing.ts), so there is one set of formulas; this file only turns a site into its inputs.
 *
 *  - Quick: people × hours on the clock × visits.
 *  - Detailed: each task's own person-hours. A task's time is already people's time, so crew size is never multiplied
 *    in; it only says how long the shift lasts on the clock.
 *
 * Two prices, both shown, one chosen by a person (the Owner's decision of December 26, 2026):
 *  - on direct costs: direct costs ÷ (1 − target margin);
 *  - covering overhead: (direct costs + allocated overhead) ÷ (1 − target margin), as the public calculator prices.
 *
 * A cost nobody entered is null and listed as missing. It is never $0, and no price is given until it is known.
 * An average month (52 ÷ 12 weeks) is for bidding only: scheduling and invoicing use real dates.
 *
 * Internal: nothing here belongs on a customer's copy. Pure: the browser and the server run the same file.
 */
import { priceCheck, pricing } from "../chat/pricing";

/** Weeks in an average month. */
export const WEEKS_A_MONTH = 52 / 12;
export const MAX_MARGIN_PERCENT = 90;
/** The calculator prices up to 10,000 labor-hours at once. */
const MAX_MONTHLY_HOURS = 10_000;

/**
 * What an hour of cleaning costs the company. One or the other, never both: a loaded rate already holds payroll costs,
 * so they can't be added to it a second time.
 */
export type LaborRate =
  | { kind: "loaded"; loadedHourlyCents: number }
  | { kind: "wage"; hourlyCents: number; differentialCents?: number; payrollPercent: number };

export type BidTaskFrequency = { per: "visit" } | { per: "week"; times: number } | { per: "month"; times: number } | { per: "quarter"; times: number };

/** `area`: cleanable area ÷ the area one person cleans in an hour. `fixture`: how many × minutes for each. `minutes`: person-minutes as entered. */
export type BidTask = { id: string; label: string; frequency: BidTaskFrequency } & (
  | { basis: "area"; area: number; areaPerPersonHour: number }
  | { basis: "fixture"; quantity: number; minutesEach: number }
  | { basis: "minutes"; minutes: number }
);

export type BidLabor =
  | { mode: "quick"; people: number; hoursPerVisit: number }
  | { mode: "detailed"; people: number; tasks: BidTask[]; /** Person-minutes added to every visit: setup, and travel between sites. */ setupMinutes?: number; travelMinutes?: number };

/** Monthly amounts. Null: not known yet. */
export type BidCosts = { suppliesCents: number | null; equipmentCents: number | null; travelCents: number | null; subcontractCents: number | null; overheadCents: number | null };

export type BidInput = { labor: BidLabor; visitsPerWeek: number; rate: LaborRate | null; costs: BidCosts; targetMarginPercent: number; /** Rounds each price up to this many cents. 0: to the cent. */ roundToCents: number };

export type BidPrice = { rawCents: number; priceCents: number; profitCents: number; marginPercent: number; afterOverheadCents: number | null; afterOverheadPercent: number | null };

export type BidResult = {
  visitsPerMonth: number;
  personHoursPerMonth: number;
  /** An average visit's person-hours, and how long that is on the clock for the crew. */
  personHoursPerVisit: number;
  shiftHours: number;
  /** An ordinary visit on the clock, without the work done monthly or quarterly. What a visit is booked for; those days are booked longer. */
  regularShiftHours: number;
  /** The longest visit: every task falling on one day. */
  longestShiftHours: number;
  tasks: { id: string; label: string; hoursEach: number; timesPerMonth: number; hoursPerMonth: number; costCents: number | null }[];
  loadedHourlyCents: number | null;
  laborCents: number | null;
  directCents: number | null;
  overheadCents: number | null;
  /** On direct costs. Null while a cost is missing. */
  onDirect: BidPrice | null;
  /** Covering allocated overhead too. Null while overhead is not known. */
  coveringOverhead: BidPrice | null;
  missing: string[];
};

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** What is wrong with the numbers, in words, or an empty list. An unknown cost is not a problem; a wrong one is. */
export function bidProblems(input: BidInput): string[] {
  const out: string[] = [];
  const between = (value: number, min: number, max: number, words: string) => {
    if (!finite(value) || value < min || value > max) out.push(words);
  };
  between(input.visitsPerWeek, 0.05, 21, "Visits a week must be more than 0 and at most 21.");
  if (!Number.isInteger(input.labor.people) || input.labor.people < 1 || input.labor.people > 60) out.push("The crew must be a whole number from 1 to 60.");
  if (input.labor.mode === "quick") between(input.labor.hoursPerVisit, 0.05, 24, "Hours each visit must be more than 0 and at most 24.");
  else {
    if (!input.labor.tasks.length) out.push("Add at least one task.");
    if (input.labor.tasks.length > 100) out.push("A bid can hold at most 100 tasks.");
    for (const task of input.labor.tasks) {
      const name = task.label.trim() || "A task";
      if (task.basis === "area") {
        between(task.area, 0.01, 10_000_000, `${name}: enter the area to clean.`);
        between(task.areaPerPersonHour, 1, 1_000_000, `${name}: enter how much one person cleans in an hour.`);
      } else if (task.basis === "fixture") {
        between(task.quantity, 0.01, 100_000, `${name}: enter how many.`);
        between(task.minutesEach, 0.01, 1_440, `${name}: enter the minutes for each.`);
      } else between(task.minutes, 0.01, 14_400, `${name}: enter the minutes it takes.`);
      if (task.frequency.per !== "visit") between(task.frequency.times, 0.01, 31, `${name}: say how often.`);
      // A task done on some visits can't be done more often than the crew comes.
      else continue;
      if (timesAMonth(task.frequency, input.visitsPerWeek) > input.visitsPerWeek * WEEKS_A_MONTH + 1e-9) out.push(`${name}: it can't be done more often than the crew visits.`);
    }
    for (const [value, words] of [[input.labor.setupMinutes, "Setup"], [input.labor.travelMinutes, "Travel"]] as const) if (value !== undefined) between(value, 0, 1_440, `${words} minutes must be from 0 to 1,440.`);
  }
  if (input.rate?.kind === "loaded") between(input.rate.loadedHourlyCents, 1, 100_000, "The loaded hourly cost must be more than $0.");
  if (input.rate?.kind === "wage") {
    between(input.rate.hourlyCents, 1, 100_000, "The hourly wage must be more than $0.");
    between(input.rate.payrollPercent, 0, 100, "Payroll costs must be from 0% to 100% of pay.");
    if (input.rate.differentialCents !== undefined) between(input.rate.differentialCents, 0, 100_000, "The shift differential can't be negative.");
  }
  for (const [key, value] of Object.entries(input.costs)) if (value !== null && (!Number.isInteger(value) || value < 0 || value > 100_000_000)) out.push(`${COST_WORDS[key as keyof BidCosts]} must be $0 or more.`);
  if (!finite(input.targetMarginPercent) || input.targetMarginPercent < 0 || input.targetMarginPercent > MAX_MARGIN_PERCENT) out.push(`The target margin must be from 0% to ${MAX_MARGIN_PERCENT}%: at 100% no price is high enough.`);
  if (!Number.isInteger(input.roundToCents) || input.roundToCents < 0 || input.roundToCents > 100_000) out.push("Round to a whole amount up to $1,000.");
  return out;
}

export const COST_WORDS: Record<keyof BidCosts, string> = { suppliesCents: "Supplies", equipmentCents: "Equipment", travelCents: "Travel", subcontractCents: "Subcontracted work", overheadCents: "Overhead" };

/** What one hour costs, rounded to the cent once. Null: no rate entered. */
export function loadedHourly(rate: LaborRate | null): number | null {
  if (!rate) return null;
  if (rate.kind === "loaded") return Math.round(rate.loadedHourlyCents);
  return Math.round(((rate.hourlyCents + (rate.differentialCents ?? 0)) * (100 + rate.payrollPercent)) / 100);
}

export function timesAMonth(frequency: BidTaskFrequency, visitsPerWeek: number): number {
  if (frequency.per === "visit") return visitsPerWeek * WEEKS_A_MONTH;
  if (frequency.per === "week") return frequency.times * WEEKS_A_MONTH;
  return frequency.per === "month" ? frequency.times : frequency.times / 3;
}

/** One doing of a task, in person-hours. */
export function taskHours(task: BidTask): number {
  if (task.basis === "area") return task.area / task.areaPerPersonHour;
  return (task.basis === "fixture" ? task.quantity * task.minutesEach : task.minutes) / 60;
}

export class BidError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join(" "));
  }
}

export function computeBid(input: BidInput): BidResult {
  const problems = bidProblems(input);
  if (problems.length) throw new BidError(problems);
  const { labor } = input;
  const visitsPerMonth = input.visitsPerWeek * WEEKS_A_MONTH;
  const hourly = loadedHourly(input.rate);
  const allowanceHours = labor.mode === "detailed" ? ((labor.setupMinutes ?? 0) + (labor.travelMinutes ?? 0)) / 60 : 0;
  const cost = (hours: number) => (hourly === null ? null : Math.round(hours * hourly));
  const tasks = (labor.mode === "detailed" ? labor.tasks : []).map((task) => {
    const hoursEach = taskHours(task);
    const timesPerMonth = timesAMonth(task.frequency, input.visitsPerWeek);
    return { id: task.id, label: task.label, hoursEach, timesPerMonth, hoursPerMonth: hoursEach * timesPerMonth, costCents: cost(hoursEach * timesPerMonth) };
  });
  const personHoursPerMonth = labor.mode === "quick" ? labor.people * labor.hoursPerVisit * visitsPerMonth : tasks.reduce((sum, task) => sum + task.hoursPerMonth, 0) + allowanceHours * visitsPerMonth;
  if (personHoursPerMonth > MAX_MONTHLY_HOURS) throw new BidError(["That's more than 10,000 hours a month. Price a site this big in parts."]);
  const personHoursPerVisit = personHoursPerMonth / visitsPerMonth;
  const longest = labor.mode === "quick" ? personHoursPerVisit : tasks.reduce((sum, task) => sum + task.hoursEach, 0) + allowanceHours;

  const periodic = labor.mode === "quick" ? 0 : labor.tasks.reduce((sum, task, i) => sum + (task.frequency.per === "month" || task.frequency.per === "quarter" ? tasks[i]!.hoursPerMonth : 0), 0);

  const { costs } = input;
  const missing = [...(hourly === null ? ["What an hour of cleaning costs you"] : []), ...(["suppliesCents", "equipmentCents", "travelCents", "subcontractCents"] as const).filter((key) => costs[key] === null).map((key) => COST_WORDS[key])];
  const laborCents = cost(personHoursPerMonth);
  const base = {
    visitsPerMonth,
    personHoursPerMonth,
    personHoursPerVisit,
    shiftHours: personHoursPerVisit / labor.people,
    regularShiftHours: (personHoursPerMonth - periodic) / visitsPerMonth / labor.people,
    longestShiftHours: longest / labor.people,
    tasks,
    loadedHourlyCents: hourly,
    laborCents,
    overheadCents: costs.overheadCents,
  };
  if (hourly === null || missing.length) return { ...base, directCents: null, onDirect: null, coveringOverhead: null, missing: [...missing, ...(costs.overheadCents === null ? [COST_WORDS.overheadCents] : [])] };

  const work = (overheadCents: number, roundToCents: number) =>
    pricing({
      laborHours: personHoursPerMonth,
      laborCostPerHourCents: hourly,
      suppliesCents: costs.suppliesCents!,
      travelCents: costs.travelCents!,
      otherDirectCents: costs.equipmentCents! + costs.subcontractCents!,
      overheadPerVisitCents: overheadCents,
      targetMarginPercent: input.targetMarginPercent,
      roundToCents,
    });
  const directCents = work(0, 0).directCents;
  const priceFor = (overheadCents: number): BidPrice => {
    const priceCents = work(overheadCents, input.roundToCents).priceAtMarginCents!;
    return { rawCents: work(overheadCents, 0).priceAtMarginCents!, priceCents, ...projected(directCents, costs.overheadCents, priceCents) };
  };
  return { ...base, directCents, onDirect: priceFor(0), coveringOverhead: costs.overheadCents === null ? null : priceFor(costs.overheadCents), missing: costs.overheadCents === null ? [COST_WORDS.overheadCents] : [] };
}

/** What any price leaves: after direct costs, and after overhead when it is known. */
export function projected(directCents: number, overheadCents: number | null, priceCents: number) {
  const direct = priceCheck(directCents, priceCents);
  const after = overheadCents === null ? null : priceCheck(directCents + overheadCents, priceCents);
  return { profitCents: direct.profitCents, marginPercent: direct.marginPercent, afterOverheadCents: after?.profitCents ?? null, afterOverheadPercent: after?.marginPercent ?? null };
}

/** A monthly price as a rate for each visit, over the average number of visits. */
export function perVisitRate(monthlyCents: number, visitsPerMonth: number): number {
  return Math.round(monthlyCents / visitsPerMonth);
}

/** The month as it went, beside the bid. Null hours or costs stay unknown: no margin is claimed from part of the costs. */
export function compareActual(bid: { directCents: number; personHours: number }, actual: { personHours: number | null; hourlyCents: number | null; otherDirectCents: number | null; earnedCents: number }) {
  if (actual.personHours === null || actual.hourlyCents === null || actual.otherDirectCents === null) return null;
  const costCents = Math.round(actual.personHours * actual.hourlyCents) + actual.otherDirectCents;
  const left = priceCheck(costCents, actual.earnedCents);
  return { costCents, profitCents: left.profitCents, marginPercent: left.marginPercent, excessHours: actual.personHours - bid.personHours, /** Above zero: it cost more than bid. */ varianceCents: costCents - bid.directCents };
}

/** What differs between two bids, line by line, for comparing a base scope with an alternative. */
export function compareBids(a: BidResult, b: BidResult) {
  const row = (key: string, label: string, unit: "count" | "hours" | "cents", from: number | null, to: number | null) => ({ key, label, unit, from, to, change: from === null || to === null ? null : to - from });
  return [
    row("visits", "Visits a month", "count", a.visitsPerMonth, b.visitsPerMonth),
    row("hours", "Person-hours a month", "hours", a.personHoursPerMonth, b.personHoursPerMonth),
    row("labor", "Labor", "cents", a.laborCents, b.laborCents),
    row("direct", "Direct costs", "cents", a.directCents, b.directCents),
    row("price", "Price on direct costs", "cents", a.onDirect?.priceCents ?? null, b.onDirect?.priceCents ?? null),
    row("covering", "Price covering overhead", "cents", a.coveringOverhead?.priceCents ?? null, b.coveringOverhead?.priceCents ?? null),
  ].filter((line) => line.change === null || Math.abs(line.change) > 1e-9);
}
