/**
 * A service in a glance: its price in one figure and a few words, the usual job, and what that job leaves.
 * Pure: the front page (convex/services.ts, `catalog`) and the screens read the same words from here.
 */
import { quote, trimNumber, type QuoteInput } from "./engine";
import { profitability, type Costs } from "./profit";
import type { Spec } from "./spec";
import { hasPrice, sampleInputs } from "./store";
import { formatCents, formatMillicents } from "./words";

/** "$140", or "$140.50" when there are cents. */
export function shortCents(cents: number): string {
  return formatCents(cents).replace(/\.00$/, "");
}

const an = (word: string) => (/^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`);

export type ShortPrice = { amount: string | null; unit: string };

/** The price as a card shows it: one figure, and what it buys. No amount when there is no real price yet. */
export function shortPrice(spec: Spec): ShortPrice {
  const p = spec.pricing;
  const visit = an(spec.visitWord);
  if (!hasPrice(spec)) return { amount: null, unit: visit };
  switch (p.method) {
    case "fixed":
      return { amount: shortCents(p.amountCents), unit: visit };
    case "hourly_per_cleaner":
      return { amount: shortCents(p.rateCents), unit: "an hour, each cleaner" };
    case "hourly_per_crew":
      return { amount: shortCents(p.rateCents), unit: `an hour, for ${p.crewSize}` };
    case "size_bands":
      return { amount: shortCents(Math.min(...p.bands.filter((band) => band.amountCents > 0).map((band) => band.amountCents))), unit: "and up, by size" };
    case "per_area": {
      const area = p.unit === "sq_m" ? "a sq m" : "a sq ft";
      return p.rateMillicents < 100_000 ? { amount: `${trimNumber(p.rateMillicents / 1000)}¢`, unit: area } : { amount: formatMillicents(p.rateMillicents), unit: area };
    }
    case "bed_bath":
      return { amount: shortCents(p.baseCents), unit: "and up" };
    case "per_unit":
      return { amount: shortCents(p.unitCents), unit: an(p.unitWord.trim() || "unit") };
    case "spaces":
      return { amount: shortCents(Math.min(...p.spaces.filter((space) => space.unitCents > 0).map((space) => space.unitCents))), unit: "a room, and up" };
    case "recurring_package":
      return { amount: shortCents(p.monthlyCents), unit: "a month" };
    case "custom_quote":
      return p.fromCents === null ? { amount: "Quoted", unit: "after you look" } : { amount: shortCents(p.fromCents), unit: "and up, after you look" };
  }
}

/** The job people mean by "a usual one": the middle sample, with the usual condition. */
export function usualJob(spec: Spec): { label: string; input: QuoteInput } {
  const samples = sampleInputs(spec);
  const sample = samples[Math.min(1, samples.length - 1)] ?? { label: `A usual ${spec.visitWord}`, input: {} };
  const level = spec.modifiers.condition.enabled ? spec.modifiers.condition.levels[0]?.id : undefined;
  return { label: sample.label.replace(/\b\d{4,}\b/g, (digits) => Number(digits).toLocaleString("en-US")), input: { ...sample.input, ...(level ? { condition: level } : {}) } };
}

export type Keeps = { label: string; priceCents: number; keepsCents: number; percent: number; /** Less than the Owner wants to keep. */ low: boolean; /** The least that keeps it, when it is low. */ leastCents: number | null };

/**
 * What a usual job leaves after its own costs. The Owner's alone, like the costs it comes from. Null when it
 * can't be said honestly: no price yet, or the Owner hasn't said what cleaners are paid.
 */
export function keepsOf(spec: Spec, costs: Costs): Keeps | null {
  if (!hasPrice(spec) || !costs.pay) return null;
  const { label, input } = usualJob(spec);
  const result = quote(spec, input);
  const profit = profitability(result, costs);
  if (!profit || profit.contributionMarginPercent === null || result.totalCents === null) return null;
  const low = costs.floorMarginPercent !== null && profit.contributionMarginPercent < costs.floorMarginPercent;
  return { label, priceCents: result.totalCents, keepsCents: profit.contributionCents, percent: Math.round(profit.contributionMarginPercent), low, leastCents: low ? profit.floorCents : null };
}
