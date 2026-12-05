import { describe, expect, it } from "vitest";

import { coverageAnswer, evaluateCoverage, milesBetween, parseBulkZips, zipsToAdd, type CoverageConfig } from "./coverage";
import { checkArea, overrideHolds, propertyCoverage, type BusinessSettings } from "./settings/business";
import { parseCensus, censusUrl } from "./geocode";
import { stateCode, zipSpelling } from "./usStates";

const AUSTIN = { lat: 30.2672, lng: -97.7431 };
const config = (patch: Partial<CoverageConfig> = {}): CoverageConfig => ({ serviceAreas: [], excludedAreas: [], radii: [], ...patch });
const office = { id: "main-office", label: "Main office", ...AUSTIN, miles: 10 };

describe("coverage: one evaluator, each rule named", () => {
  it("serves anywhere when nothing is listed, and still refuses an excluded ZIP", () => {
    expect(evaluateCoverage(config(), { postalCode: "10001" })).toEqual({ state: "anywhere" });
    expect(evaluateCoverage(config({ excludedAreas: ["78758"] }), { postalCode: "78758" })).toMatchObject({ state: "out", why: "excluded" });
  });

  it("decides a listed ZIP by ZIP, and an unlisted one as outside when there are no circles", () => {
    expect(evaluateCoverage(config({ serviceAreas: ["78701"] }), { postalCode: "78701-1234" })).toEqual({ state: "in", by: "zip", postalCode: "78701" });
    expect(evaluateCoverage(config({ serviceAreas: ["78701"] }), { postalCode: "78702" })).toEqual({ state: "out", why: "not_listed", postalCode: "78702" });
  });

  it("measures a circle in straight-line miles, inside at the edge and outside past it", () => {
    const near = { postalCode: "78745", lat: 30.2072, lng: -97.7431 }; // about 4.1 mi south
    expect(evaluateCoverage(config({ radii: [office] }), near)).toMatchObject({ state: "in", by: "radius", areaId: "main-office", limit: 10 });
    const far = { postalCode: "78664", lat: 30.5083, lng: -97.6789 }; // Round Rock, about 17 mi
    const out = evaluateCoverage(config({ radii: [office] }), far);
    expect(out).toMatchObject({ state: "out", why: "beyond_radius", label: "Main office" });
    expect(out.state === "out" && out.why === "beyond_radius" ? out.miles : 0).toBeGreaterThan(10);
    const edge = { postalCode: "x", lat: AUSTIN.lat, lng: AUSTIN.lng };
    expect(evaluateCoverage(config({ radii: [{ ...office, miles: 0.5 }] }), edge).state).toBe("in");
  });

  it("never treats a circle and a ZIP list as the same promise: a listed ZIP wins without a location, an exclusion wins inside a circle", () => {
    expect(evaluateCoverage(config({ serviceAreas: ["78664"], radii: [office] }), { postalCode: "78664" })).toMatchObject({ state: "in", by: "zip" });
    expect(evaluateCoverage(config({ excludedAreas: ["78745"], radii: [office] }), { postalCode: "78745", lat: 30.2072, lng: -97.7431 })).toMatchObject({ state: "out", why: "excluded" });
  });

  it("says it can't tell when a circle needs a map location the address does not have", () => {
    const answer = evaluateCoverage(config({ radii: [office] }), { postalCode: "78745" });
    expect(answer).toEqual({ state: "unknown", why: "needs_location" });
    expect(coverageAnswer(answer)).toBeNull();
  });

  it("picks the circle the address is deepest inside when there are several locations", () => {
    const north = { id: "north", label: "North", lat: 30.5083, lng: -97.6789, miles: 5 };
    expect(evaluateCoverage(config({ radii: [office, north] }), { postalCode: "x", lat: 30.51, lng: -97.68 })).toMatchObject({ state: "in", areaId: "north" });
  });

  it("measures distances on the globe", () => {
    expect(milesBetween(AUSTIN, { lat: 29.7604, lng: -95.3698 })).toBeGreaterThan(140);
    expect(milesBetween(AUSTIN, { lat: 29.7604, lng: -95.3698 })).toBeLessThan(150);
  });
});

describe("coverage: bulk ZIP entry", () => {
  it("accepts commas, spaces, tabs and new lines, flags bad and repeated entries, and adds only new valid ones", () => {
    const entries = parseBulkZips("78701, 78702\n78703\t787\n78701 787044 ABC!! 78705-1234", ["78705"]);
    expect(entries.map((e) => [e.input, e.code, e.problem !== null, e.duplicate])).toEqual([
      ["78701", "78701", false, false],
      ["78702", "78702", false, false],
      ["78703", "78703", false, false],
      ["787", null, true, false],
      ["78701", "78701", false, true],
      ["787044", null, true, false],
      ["ABC!!", null, true, false],
      ["78705-1234", "78705", false, true],
    ]);
    expect(zipsToAdd(entries)).toEqual(["78701", "78702", "78703"]);
  });
});

describe("coverage: owner overrides and every booking path", () => {
  const settings = (patch: Partial<BusinessSettings> = {}): BusinessSettings => ({ serviceAreas: ["78701"], excludedAreas: [], radii: [], hours: [], services: [], ...patch });
  const property = (postalCode: string, override?: { postalCode: string; line1: string; revokedAt?: number }) => ({
    address: { line1: "10 Main St", postalCode },
    ...(override ? { coverageOverride: { by: "m" as never, role: "owner" as const, at: 1, reason: "Long-time client", coverageWas: "x", ...override } } : {}),
  });

  it("refuses an address outside coverage with the rule that decided", () => {
    expect(() => checkArea(settings(), property("90210"))).toThrow(/does not work in 90210.*not one of the ZIP codes you serve/);
    expect(() => checkArea(settings(), "90210")).toThrow(/does not work in 90210/);
    expect(() => checkArea(settings(), property("78701"))).not.toThrow();
  });

  it("lets a standing Owner or Manager override through, only for the address it was made for", () => {
    expect(() => checkArea(settings(), property("90210", { postalCode: "90210", line1: "10 main st" }))).not.toThrow();
    expect(overrideHolds(property("90211", { postalCode: "90210", line1: "10 Main St" }))).toBe(false);
    expect(overrideHolds(property("90210", { postalCode: "90210", line1: "10 Main St", revokedAt: 5 }))).toBe(false);
    expect(propertyCoverage(settings(), property("90210", { postalCode: "90210", line1: "10 Main St" }))).toMatchObject({ overridden: true, coverage: { state: "out" } });
  });

  it("refuses an address a circle can't place yet, rather than guessing", () => {
    expect(() => checkArea(settings({ serviceAreas: [], radii: [office] }), property("78745"))).toThrow(/no map location/);
  });
});

describe("addresses: typed spellings and location lookup", () => {
  it("stores states as USPS codes and gives ZIP+4 its dash", () => {
    expect(stateCode("Texas")).toBe("TX");
    expect(stateCode("tx")).toBe("TX");
    expect(stateCode("new york")).toBe("NY");
    expect(stateCode("Ontario")).toBe("Ontario");
    expect(zipSpelling("78701 1234")).toBe("78701-1234");
    expect(zipSpelling("787011234")).toBe("78701-1234");
  });

  it("reads the Census geocoder's first match, and nothing from an empty answer", () => {
    expect(parseCensus({ result: { addressMatches: [{ matchedAddress: "10 MAIN ST, AUSTIN, TX, 78701", coordinates: { x: -97.74, y: 30.27 } }] } })).toEqual({ lat: 30.27, lng: -97.74, matched: "10 MAIN ST, AUSTIN, TX, 78701" });
    expect(parseCensus({ result: { addressMatches: [] } })).toBeNull();
    expect(parseCensus(null)).toBeNull();
    expect(censusUrl({ line1: "10 Main St", city: "Austin", region: "TX", postalCode: "78701" })).toContain("address=10+Main+St%2C+Austin%2C+TX+78701");
  });
});
