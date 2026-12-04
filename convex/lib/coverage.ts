/**
 * Where a company works, and whether an address is inside it. One evaluator, used by onboarding, the
 * public booking form, internal booking, pricing, Sales' agent and every place a visit is made or moved
 * (lib/settings/business.ts checkArea). Pure, so every rule is tested.
 *
 * Coverage is made of three things the Owner sets in Settings › Business & hours:
 *   - ZIP codes served (the list companies already had);
 *   - ZIP codes never served (exclusions);
 *   - circles around operating locations: a center (a map location) and a distance in miles.
 *
 * How an address is evaluated, in this order:
 *   1. Its ZIP is excluded → outside. Exclusions always win, even inside a circle.
 *   2. Nothing is listed (no ZIPs, no circles) → anywhere (the long-standing meaning of an empty list).
 *   3. Its ZIP is listed → inside, "by ZIP".
 *   4. Circles exist and the address has a map location → inside when the straight-line distance to the
 *      nearest center is at most that circle's miles; otherwise outside, with the distance. Straight-line
 *      distance is not driving distance, and the screens say so.
 *   5. Circles exist but the address has no map location → unknown. It is never treated as inside or
 *      outside: the address is located (lib/geocode.ts) or a person decides.
 *   6. Only ZIPs are listed and this one is not → outside.
 *
 * A ZIP list and a circle are different promises and are reported differently ("by ZIP", "within
 * 12.4 mi of Main office"); one is never converted into the other.
 *
 * An address search suggestion is not a coverage check: a picked address only supplies the map location.
 *
 * Owner overrides: an Owner or Manager may book an address outside (or not yet known to be inside)
 * coverage with a reason. The override is kept on the property, with who, when and why, and holds only
 * while the property's address is the one that was overridden (lib/settings/business.ts).
 */
import { v } from "convex/values";

export const radiusValidator = v.object({
  /** Chosen once when the circle is made, so an evaluation can name it. */
  id: v.string(),
  label: v.string(),
  /** What the Owner entered as the center, for display. */
  address: v.optional(v.string()),
  lat: v.number(),
  lng: v.number(),
  miles: v.number(),
});

export type Radius = typeof radiusValidator.type;

export type CoverageConfig = {
  serviceAreas: string[];
  excludedAreas: string[];
  radii: Radius[];
};

export type Place = { postalCode: string; lat?: number; lng?: number };

export type Coverage =
  | { state: "anywhere" }
  | { state: "in"; by: "zip"; postalCode: string }
  | { state: "in"; by: "radius"; areaId: string; label: string; miles: number; limit: number }
  | { state: "out"; why: "excluded"; postalCode: string }
  | { state: "out"; why: "not_listed"; postalCode: string }
  | { state: "out"; why: "beyond_radius"; areaId: string; label: string; miles: number; limit: number }
  | { state: "unknown"; why: "needs_location" | "needs_postal_code" };

export const COVERAGE_LIMITS = {
  /** ZIP codes served. A metro area is a few hundred; a state is a couple of thousand. */
  areas: 2500,
  excluded: 500,
  radii: 10,
  miles: { min: 0.5, max: 150 },
} as const;

/** A postal code on one spelling: upper case, single spaces, ZIP+4 collapsed to five digits. */
export function normalizePostalCode(value: string): string {
  const trimmed = value.trim().toUpperCase().replace(/\s+/g, " ");
  return /^\d{5}-?\d{4}$/.test(trimmed) ? trimmed.slice(0, 5) : trimmed;
}

const EARTH_MILES = 3958.7613;

/** Great-circle distance in miles. */
export function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

const located = (place: Place): place is Place & { lat: number; lng: number } =>
  typeof place.lat === "number" && typeof place.lng === "number" && Number.isFinite(place.lat) && Number.isFinite(place.lng) && Math.abs(place.lat) <= 90 && Math.abs(place.lng) <= 180;

const round = (miles: number) => Math.round(miles * 10) / 10;

export function hasCoverage(config: CoverageConfig): boolean {
  return config.serviceAreas.length > 0 || config.radii.length > 0;
}

export function evaluateCoverage(config: CoverageConfig, place: Place): Coverage {
  const zip = normalizePostalCode(place.postalCode ?? "");
  if (zip && config.excludedAreas.includes(zip)) return { state: "out", why: "excluded", postalCode: zip };
  if (!hasCoverage(config)) return { state: "anywhere" };
  if (zip && config.serviceAreas.includes(zip)) return { state: "in", by: "zip", postalCode: zip };
  if (config.radii.length > 0) {
    if (!located(place)) return { state: "unknown", why: "needs_location" };
    // The circle the address is deepest inside (or closest to the edge of, when outside all of them).
    const nearest = config.radii
      .map((radius) => ({ radius, miles: milesBetween(place, radius) }))
      .reduce((best, row) => (row.miles - row.radius.miles < best.miles - best.radius.miles ? row : best));
    const base = { areaId: nearest.radius.id, label: nearest.radius.label, miles: round(nearest.miles), limit: nearest.radius.miles };
    return nearest.miles <= nearest.radius.miles ? { state: "in", by: "radius", ...base } : { state: "out", why: "beyond_radius", ...base };
  }
  if (!zip) return { state: "unknown", why: "needs_postal_code" };
  return { state: "out", why: "not_listed", postalCode: zip };
}

/** True inside or anywhere, false outside, null when it cannot be told yet. */
export function coverageAnswer(coverage: Coverage): boolean | null {
  return coverage.state === "in" || coverage.state === "anywhere" ? true : coverage.state === "out" ? false : null;
}

/** One sentence for staff, saying which rule decided. */
export function coverageWords(coverage: Coverage): string {
  switch (coverage.state) {
    case "anywhere":
      return "No coverage is set, so every address is accepted.";
    case "in":
      return coverage.by === "zip" ? `${coverage.postalCode} is one of the ZIP codes you serve.` : `${coverage.miles} mi from ${coverage.label}, inside its ${coverage.limit} mi (straight-line).`;
    case "out":
      return coverage.why === "excluded"
        ? `${coverage.postalCode} is on your list of ZIP codes you never serve.`
        : coverage.why === "not_listed"
          ? `${coverage.postalCode} is not one of the ZIP codes you serve.`
          : `${coverage.miles} mi from ${coverage.label}, beyond its ${coverage.limit} mi (straight-line).`;
    case "unknown":
      return coverage.why === "needs_location"
        ? "This address has no map location yet, so it can't be checked against your service radius. Pick it from address search, or confirm it."
        : "Add a ZIP code to check coverage.";
  }
}

/** What a customer on the public form is told. Never names the company's internal rules. */
export function customerCoverageWords(coverage: Coverage): string {
  if (coverage.state === "out") return "Sorry, this address is outside the area we serve.";
  if (coverage.state === "unknown") return "We're checking that we serve this address.";
  return "We serve this address.";
}

// ── Owner input ───────────────────────────────────────────────────────────────────────────────────

const POSTAL = /^[A-Z0-9][A-Z0-9 -]{1,9}[A-Z0-9]$/;
const US_ZIP = /^\d{5}$/;

export type BulkEntry = { input: string; code: string | null; problem: string | null; duplicate: boolean };

/**
 * Splits what an Owner pasted (commas, spaces, semicolons, tabs or new lines; a spreadsheet column
 * works) into entries, each checked, without changing anything. The review screen shows every entry;
 * only valid, new ones are added.
 */
export function parseBulkZips(text: string, existing: readonly string[] = []): BulkEntry[] {
  const seen = new Set(existing.map(normalizePostalCode));
  const raw = text
    .split(/[\s,;|]+/)
    .map((part) => part.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
  const out: BulkEntry[] = [];
  const thisPaste = new Set<string>();
  for (const input of raw) {
    const code = normalizePostalCode(input);
    let problem: string | null = null;
    if (/^\d+$/.test(code) && !US_ZIP.test(code)) problem = code.length < 5 ? "Too short: a ZIP code has 5 digits." : "Too long: a ZIP code has 5 digits.";
    else if (!POSTAL.test(code)) problem = "Not a ZIP code.";
    const duplicate = problem === null && (seen.has(code) || thisPaste.has(code));
    if (problem === null) thisPaste.add(code);
    out.push({ input, code: problem ? null : code, problem, duplicate });
  }
  return out;
}

/** The ZIP codes a paste would add: valid and not already listed. */
export function zipsToAdd(entries: BulkEntry[]): string[] {
  return [...new Set(entries.filter((e) => e.code && !e.problem && !e.duplicate).map((e) => e.code as string))];
}
