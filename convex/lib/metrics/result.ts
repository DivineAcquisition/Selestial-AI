/**
 * What a measurement returns. Every figure the Performance dashboard, Home's weekly measures, the evidence drawer and
 * the export show is one of these. The state is explicit: a measured zero is never confused with missing setup, an
 * incomplete read or a restricted figure, and nothing good is ever inferred from missing evidence.
 *
 * Values are raw integers (cents, minutes, counts). Rates carry their numerator and denominator, summed before
 * dividing, and are rounded once, at presentation (src/components/app/performance/format.ts).
 */

export const METRIC_STATES = [
  /** The figure was measured from complete records. A measured zero is "measured" with value 0. */
  "measured",
  /** The part of the product that would know this is not set up or not connected. */
  "not_set_up",
  /** Records do not reach back far enough for this period. */
  "insufficient_history",
  /** The read was cut short or evidence is missing for some records: the figure is a lower bound, never a total. */
  "incomplete",
  /** A provider's sync is behind the period's end. */
  "delayed",
  /** A filter is on that this measure cannot apply. The company total is never shown in its place. */
  "unsupported_filter",
  /** The person's access does not include this figure. No value travels to the browser. */
  "restricted",
  /** The query failed. */
  "failed",
] as const;
export type MetricState = (typeof METRIC_STATES)[number];

export type Unit = "cents" | "count" | "rate" | "minutes";

/** Which way is better. "band" means neither extreme is good (capacity): no unconditional green. */
export type Direction = "up_good" | "down_good" | "band" | "neutral";

/** A period on the company's calendar. `from` is inclusive, `to` exclusive (half-open). */
export type Window = { from: number; to: number; fromDay: string; lastDay: string; days: number; partial: boolean };

export type Change =
  | { kind: "none"; reason: string }
  | {
      kind: "pp" | "relative" | "absolute";
      /** pp: percentage points. relative: percent. absolute: in the unit (cents, count, minutes). */
      value: number;
      /** The absolute difference in the unit, always kept beside a relative change. */
      absolute: number;
      tone: "good" | "bad" | "neutral";
    };

export type MetricResult = {
  id: string;
  version: number;
  state: MetricState;
  unit: Unit;
  /** Count, cents or minutes. For a rate: null; read numerator / denominator. */
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  previous: { value: number | null; numerator: number | null; denominator: number | null } | null;
  change: Change;
  /** One line under the figure: units, or numerator out of denominator, in words. */
  detail: string;
  /** What the figure leaves out or why it is not shown, in words. Null when complete and nothing is left out. */
  note: string | null;
  /** What a person can do to complete it, when something is missing. */
  remedy: { label: string; href: string } | null;
  /** True while a cohort is still open ("so far"). */
  soFar?: boolean;
  /** Counts kept beside the figure: open inquiries, unpriced visits, excluded records. */
  extras?: Record<string, number>;
};

const EMPTY = { value: null, numerator: null, denominator: null } as const;

/** A result that carries no value: restricted, not set up, failed, unsupported or insufficient. */
export function withoutValue(input: { id: string; version: number; unit: Unit; state: Exclude<MetricState, "measured">; detail: string; note: string; remedy?: MetricResult["remedy"] }): MetricResult {
  return { id: input.id, version: input.version, state: input.state, unit: input.unit, ...EMPTY, previous: null, change: { kind: "none", reason: input.note }, detail: input.detail, note: input.note, remedy: input.remedy ?? null };
}

/** A rate from raw counts: null when the denominator is zero (shown as an em dash, with why). */
export function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}
