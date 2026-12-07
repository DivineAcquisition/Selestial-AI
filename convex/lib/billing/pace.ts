/**
 * Whether the company's current pace fits what is left of its credits this cycle, for the Owner's Usage
 * screen. An estimate, said as one: it needs real history first, it is a range rather than one number, and
 * it is rounded so it never looks more precise than it is.
 */

const DAY = 86_400_000;
/** No projection before a week of this cycle and two weeks of use overall: too little to go on. */
export const MIN_CYCLE_DAYS = 7;
export const MIN_HISTORY_DAYS = 14;
/** The projection is shown as this much either side of the straight-line pace. */
export const SPREAD = 0.15;

export type PaceInput = {
  now: number;
  cycleStart: number;
  /** When the monthly credits renew. Without it there is no cycle to project to. */
  nextResetAt: number | null;
  /** Credits used this cycle and still available now (monthly and purchased together). */
  used: number;
  available: number;
  firstUseAt: number | null;
};

export type Pace =
  | { state: "too_early"; words: string }
  | { state: "fits" | "tight" | "over"; low: number; high: number; allowance: number; runsOutAt: number | null; words: string };

/** Rounds to a step that suits the size of the number: no false precision. */
export function roundish(value: number): number {
  const step = value >= 5_000 ? 250 : value >= 1_000 ? 100 : value >= 200 ? 25 : 5;
  return Math.max(0, Math.round(value / step) * step);
}

const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

export function cyclePace(input: PaceInput): Pace {
  const elapsedDays = (input.now - input.cycleStart) / DAY;
  const history = input.firstUseAt === null ? 0 : (input.now - input.firstUseAt) / DAY;
  if (!input.nextResetAt || elapsedDays < MIN_CYCLE_DAYS || history < MIN_HISTORY_DAYS || input.used <= 0) {
    return { state: "too_early", words: "There isn't enough usage history yet to estimate this cycle. An estimate appears after a week of the cycle and two weeks of use." };
  }
  const allowance = input.used + input.available;
  const perDay = input.used / elapsedDays;
  const daysLeft = Math.max(0, (input.nextResetAt - input.now) / DAY);
  const projected = input.used + perDay * daysLeft;
  const low = roundish(projected * (1 - SPREAD));
  const high = roundish(projected * (1 + SPREAD));
  const runsOutAt = perDay > 0 && input.now + (input.available / perDay) * DAY < input.nextResetAt ? input.now + (input.available / perDay) * DAY : null;
  const range = low === high ? `about ${low.toLocaleString("en-US")}` : `about ${low.toLocaleString("en-US")} to ${high.toLocaleString("en-US")}`;
  if (projected * (1 + SPREAD) <= allowance) return { state: "fits", low, high, allowance, runsOutAt: null, words: `At this cycle's pace you'd use ${range} credits by ${day(input.nextResetAt)}, within the ${allowance.toLocaleString("en-US")} you have.` };
  if (projected * (1 - SPREAD) <= allowance) return { state: "tight", low, high, allowance, runsOutAt, words: `At this cycle's pace you'd use ${range} credits by ${day(input.nextResetAt)}. That's close to the ${allowance.toLocaleString("en-US")} you have, so credits may run short near the end of the cycle.` };
  return { state: "over", low, high, allowance, runsOutAt, words: `At this cycle's pace you'd need ${range} credits by ${day(input.nextResetAt)}, more than the ${allowance.toLocaleString("en-US")} you have.${runsOutAt ? ` Credits may run out around ${day(runsOutAt)}.` : ""}` };
}
