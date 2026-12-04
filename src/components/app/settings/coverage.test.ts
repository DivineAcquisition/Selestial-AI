import { describe, expect, it } from "vitest";

import { coverageChanges } from "@/components/app/settings/coverage";
import { fitZoom, radiusPixels, worldPixel } from "@/components/app/settings/map-preview";

const saved = { serviceAreas: ["78701", "78702"], excludedAreas: [], radii: [{ id: "a", label: "Main office", lat: 30.27, lng: -97.74, miles: 10 }] };

describe("coverage review before saving", () => {
  it("names what saving adds, removes and changes", () => {
    const draft = { serviceAreas: ["78702", "78703"], excludedAreas: ["78704"], radii: [{ ...saved.radii[0], miles: 15 }, { id: "b", label: "North base", lat: 30.5, lng: -97.7, miles: 5 }] };
    expect(coverageChanges(saved, draft)).toEqual(["Serve 1 more ZIP code (78703)", "Stop serving 1 ZIP code (78701)", "Never serve 1 ZIP code (78704)", "Change Main office: 15 mi", "Add North base: 5 mi"]);
  });

  it("says nothing when nothing changed, and names a removed circle", () => {
    expect(coverageChanges(saved, saved)).toEqual([]);
    expect(coverageChanges(saved, { ...saved, radii: [] })).toEqual(["Remove Main office"]);
  });

  it("summarizes long lists instead of listing every code", () => {
    const many = Array.from({ length: 40 }, (_, i) => String(10000 + i));
    expect(coverageChanges({ ...saved, serviceAreas: [] }, { ...saved, serviceAreas: many })).toEqual(["Serve 40 more ZIP codes"]);
  });
});

describe("coverage map preview", () => {
  it("puts the null island at the middle of the world", () => {
    const p = worldPixel(0, 0, 0);
    expect(p.x).toBeCloseTo(128);
    expect(p.y).toBeCloseTo(128);
  });

  it("fits the whole circle in the preview, closer in for a small one", () => {
    const small = fitZoom(30.27, 2);
    const large = fitZoom(30.27, 60);
    expect(small).toBeGreaterThan(large);
    expect(radiusPixels(30.27, 60, large)).toBeLessThanOrEqual(91);
    expect(radiusPixels(30.27, 2, small)).toBeLessThanOrEqual(91);
  });
});
