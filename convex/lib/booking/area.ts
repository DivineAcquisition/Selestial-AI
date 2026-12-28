import { coverageAnswer, evaluateCoverage, normalizePostalCode, type CoverageConfig, type Place } from "../coverage";
import { zipSpelling } from "../usStates";

/** Accept ZIP+4 and preserve leading zeroes. A non-US postal code must contain a letter and a digit. */
export function bookingPostalCode(value: string): string | null {
  const code = normalizePostalCode(zipSpelling(value));
  if (/^\d{5}$/.test(code)) return code;
  // A letter typed for a digit ("021O8", "0210l") is a mistyped ZIP code, not another country's.
  if (/^[\dOILSB]{5}$/.test(code) && code.replace(/\D/g, "").length >= 3) return null;
  return /^(?=.*[A-Z])(?=.*\d)[A-Z0-9][A-Z0-9 -]{1,9}[A-Z0-9]$/.test(code) ? code : null;
}

/** For self-service, an explicit list is an allowlist. Radius-only businesses need an address. */
export function bookingArea(config: CoverageConfig, place: Place): boolean | undefined {
  const code = bookingPostalCode(place.postalCode);
  if (!code) return false;
  const rules = config.serviceAreas.length ? { ...config, radii: [] } : config;
  return coverageAnswer(evaluateCoverage(rules, { ...place, postalCode: code })) ?? undefined;
}
