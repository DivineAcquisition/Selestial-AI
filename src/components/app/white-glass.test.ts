/**
 * One look (docs/design-system/11-white-glass.md). Every screen has changed over to it, so neither of the two older looks may come
 * back: the dark violet panel and the clear violet sheet, by name or painted by hand.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const screens = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src/components/app"], { encoding: "utf8" })
  .split("\n")
  .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"));
const using = (look: RegExp) => screens.filter((file) => look.test(readFileSync(file, "utf8")));

it("no screen is drawn with an older look", () => {
  expect(screens.length).toBeGreaterThan(400);
  expect(using(/\b(VioletPanel|onViolet|onVioletQuiet)\b/)).toEqual([]);
});

/** A whole box painted with a gradient. A face, a bar or a drawing is not a box. */
const PAINTED = /["`][^"`]*\brounded-(?:2xl|3xl|\[(?:1\.[1-9]\d*|2)rem\])[^"`]*\bbg-(?:\[(?:repeating-)?(?:linear|radial)-gradient|gradient-to)[^"`]*["`]/;
/** The street outside a door, and the picture of the app on the page that sells a plan. */
const PICTURES = ["src/components/app/billing/paywall-art.tsx", "src/components/app/prospector/look.tsx"];

it("no box is painted: every box is the same white one", () => {
  expect(using(PAINTED)).toEqual(PICTURES);
});
