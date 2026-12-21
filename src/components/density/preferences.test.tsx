import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DensityOptions, DensityPreferences, parseDensity } from "./preferences";

describe("density preference", () => {
  it("accepts the saved choice and treats anything else as comfortable", () => {
    expect(["compact", "comfortable", null, "dense", ""].map(parseDensity)).toEqual([
      "compact",
      "comfortable",
      "comfortable",
      "comfortable",
      "comfortable",
    ]);
  });
  it("renders without storage or a browser, comfortable chosen", () => {
    const html = renderToStaticMarkup(
      <>
        <DensityPreferences />
        <DensityOptions />
      </>,
    );
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html).toContain("Density on this device");
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="comfortable"/);
  });
});
