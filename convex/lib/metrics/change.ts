/**
 * How a figure moved against its comparison. Pure.
 *
 *   rates  → percentage points (pp): 28% to 32% is +4 pp, never "+14%"
 *   money  → relative percent, with the absolute difference kept beside it
 *   counts and minutes → absolute difference
 *
 * A change from zero is an absolute increase and never an infinite percentage. A rate with no denominator on either
 * side has no change. Tone follows the measure's direction; a "band" measure (capacity) is never simply good or bad.
 */
import type { Change, Direction, Unit } from "./result";

export type Side = { value: number | null; numerator: number | null; denominator: number | null };

export function computeChange(unit: Unit, direction: Direction, current: Side, previous: Side | null, withheld?: string): Change {
  if (withheld) return { kind: "none", reason: withheld };
  if (!previous) return { kind: "none", reason: "No comparison selected." };
  if (unit === "rate") {
    if (!current.denominator || current.numerator === null) return { kind: "none", reason: "Nothing to measure in this period." };
    if (!previous.denominator || previous.numerator === null) return { kind: "none", reason: "Nothing to compare with in the comparison period." };
    const pp = (current.numerator / current.denominator - previous.numerator / previous.denominator) * 100;
    return { kind: "pp", value: pp, absolute: pp, tone: toneOf(pp, direction) };
  }
  if (current.value === null || previous.value === null) return { kind: "none", reason: "One of the two periods has no figure." };
  const absolute = current.value - previous.value;
  if (unit === "cents" && previous.value !== 0) return { kind: "relative", value: (absolute / Math.abs(previous.value)) * 100, absolute, tone: toneOf(absolute, direction) };
  return { kind: "absolute", value: absolute, absolute, tone: toneOf(absolute, direction) };
}

function toneOf(delta: number, direction: Direction): "good" | "bad" | "neutral" {
  if (Math.abs(delta) < 1e-9 || direction === "neutral" || direction === "band") return "neutral";
  return (delta > 0) === (direction === "up_good") ? "good" : "bad";
}
