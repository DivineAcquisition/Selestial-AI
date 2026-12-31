import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { EARLY_OFFER, PUBLIC_MONTHLY_CENTS } from "../../../convex/lib/billing/publicCatalog";
import { prefer720p } from "./tracked-video";

describe("the demo film's prices", () => {
  const said = readFileSync("public/videos/selestial-demo-film.en.vtt", "utf8");
  const dollars = (cents: number) => `$${cents / 100}`;

  // The film says these out loud: when a price changes, it needs a new cut (videos/demo/plans.js), not new captions alone.
  it("are the ones on sale", () => {
    expect(said).toContain(`Launch is ${dollars(PUBLIC_MONTHLY_CENTS.essentials)} a month.`);
    expect(said).toContain(`Operate is ${dollars(EARLY_OFFER.monthlyCents)} a month for your first ${EARLY_OFFER.months} months,`);
  });

  it("on its plan card are the ones on sale", () => {
    const film = readFileSync("videos/demo/plans.js", "utf8");
    expect(film).toContain(`launch: ${PUBLIC_MONTHLY_CENTS.essentials / 100}, operate: ${EARLY_OFFER.monthlyCents / 100}, after: ${PUBLIC_MONTHLY_CENTS.operate / 100}, months: ${EARLY_OFFER.months}, places: ${EARLY_OFFER.places},`);
  });
});

describe("demo video source choice", () => {
  it("uses 720p on a narrow screen, Save-Data, or a slow connection", () => {
    expect(prefer720p({ width: 390 })).toBe(true);
    expect(prefer720p({ width: 1280, saveData: true })).toBe(true);
    expect(prefer720p({ width: 1280, effectiveType: "3g" })).toBe(true);
    expect(prefer720p({ width: 1280, effectiveType: "4g" })).toBe(false);
  });
});
