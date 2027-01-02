/**
 * The most one finished ad may cost at its providers' regular prices for the credits its rate charges, in millionths of a
 * dollar. Internal: kept out of the rate card, and never sent to a browser. Set when a rate is designed
 * (./creativePricing.ts) and never edited afterwards; a new rate card brings its own.
 *
 * A premium route may only be used under a rate that has one. No entry means nobody has shown the rate covers it.
 */
import type { Task } from "../billing/rateCards";

export const AD_CEILINGS: Record<string, Partial<Record<Task, number>>> = {
  // Test values for the sandbox card. They exercise the check and say nothing about a real rate.
  "fixture-2026-12s": { static_ad: 300_000, carousel_ad: 700_000, animated_ad: 600_000, narrated_ad: 2_000_000, cinematic_ad: 5_000_000 },
};

export const adCeilingMicros = (rateCard: string, task: Task): number | null => AD_CEILINGS[rateCard]?.[task] ?? null;
