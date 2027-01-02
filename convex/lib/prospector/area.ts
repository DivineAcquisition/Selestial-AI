/**
 * Where Prospector may look: the company's own service area (Settings › Company profile: ZIP codes, exclusions and
 * radius circles, lib/coverage.ts) less the ZIP codes Prospector's strategy leaves out. An address that can't be
 * placed is never treated as inside.
 */
import type { Doc } from "../../_generated/dataModel";
import { coverageAnswer, evaluateCoverage, hasCoverage, normalizePostalCode, type CoverageConfig } from "../coverage";
import { businessSettingsOf, coverageConfig } from "../settings/business";

export { businessSettingsOf, coverageConfig };

export function hasCoverageConfig(config: CoverageConfig): boolean {
  return hasCoverage(config);
}

/** The company's area with Prospector's own exclusions added. No area at all means nowhere, never "anywhere". */
export function prospectingArea(company: Doc<"companies">, settings: Pick<Doc<"prospectorSettings">, "excludedPostalCodes">): CoverageConfig {
  const base = coverageConfig(businessSettingsOf(company));
  return { ...base, excludedAreas: [...new Set([...base.excludedAreas, ...settings.excludedPostalCodes])] };
}

export type AreaAnswer = { inside: boolean | null; words: string };

/** Inside, outside, or unknown (no postal code or location to tell by). */
export function areaAnswer(config: CoverageConfig, address: { postalCode?: string; lat?: number; lng?: number } | undefined): AreaAnswer {
  if (!hasCoverage(config)) return { inside: false, words: "No service area is set, so nothing is inside it." };
  const postalCode = normalizePostalCode(address?.postalCode ?? "");
  if (!postalCode && (address?.lat === undefined || address?.lng === undefined)) return { inside: null, words: "No address to place it by." };
  const coverage = evaluateCoverage(config, { postalCode, lat: address?.lat, lng: address?.lng });
  const inside = coverageAnswer(coverage);
  switch (coverage.state) {
    case "in":
      return { inside: true, words: coverage.by === "zip" ? `${coverage.postalCode} is in your service area.` : `${coverage.miles} miles from ${coverage.label}, inside your ${coverage.limit}-mile area.` };
    case "out":
      return { inside: false, words: coverage.why === "excluded" ? `${coverage.postalCode} is excluded.` : coverage.why === "not_listed" ? `${coverage.postalCode} is outside your service area.` : `${coverage.miles} miles from ${coverage.label}, beyond your ${coverage.limit}-mile area.` };
    case "unknown":
      return { inside: null, words: coverage.why === "needs_location" ? "Its location isn't known yet, so it can't be placed in your radius." : "No postal code to place it by." };
    default:
      return { inside, words: "No service area is set." };
  }
}
