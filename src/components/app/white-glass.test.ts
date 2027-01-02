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

/** Every class list written in a file, one array of names each. */
const lists = (file: string) => [...readFileSync(file, "utf8").matchAll(/"([^"\n]*)"|`([^`\n]*)`/g)].map((m) => (m[1] ?? m[2] ?? "").split(/\s+/));
const round = (names: string[], from: RegExp) => names.some((name) => from.test(name));
/** What floats over the page (a menu, a dialog, the box you type in) keeps its own solid ground: words behind it mustn't show through. */
const floats = (names: string[]) => names.some((name) => /^(absolute|fixed|sticky|z-.+|shadow-(lg|xl|2xl|\[.+))$/.test(name));

/** A field to type in and a button have their own edge (docs/design-system/01-foundations.md). */
const control = (names: string[]) => names.some((name) => ["border-control", "border-field", "inline-flex"].includes(name));

it("no box is drawn by hand: a gray edge on the card color is `white-box`", () => {
  const byHand = screens.filter((file) =>
    lists(file).some((names) => names.includes("border") && names.includes("bg-card") && round(names, /^rounded-(xl|2xl|3xl|\[)/) && !floats(names) && !control(names)),
  );
  expect(byHand).toEqual([]);
});

/** Orange and green stay for words, dots and small labels. A whole box that needs a person is violet, and only a failed one is red. */
it("no box is orange or green", () => {
  const toned = screens.filter((file) =>
    lists(file).some((names) => names.some((name) => /^bg-(warning|success)\//.test(name)) && round(names, /^rounded-(lg|xl|2xl|3xl|\[)/) && names.some((name) => /^(p|px|py)-/.test(name))),
  );
  expect(toned).toEqual([]);
});

/** The edge a box takes on a condition is often a string of its own, on the same line or just after. */
it("no box turns orange or green at the edge", () => {
  const TONED = /["`][^"`]*\bborder-(?:warning|success)\b/;
  const edged = screens.filter((file) => {
    const lines = readFileSync(file, "utf8").split("\n");
    return lines.some((line, at) => {
      if (/\brounded-(?:full|md)\b/.test(line)) return false;
      if (/\brounded-(?:lg|xl|2xl|3xl)\b[^"`]*\b(?:p|px|py)-/.test(line) && TONED.test(line)) return true;
      return /\bwhite-box\b[^"`]*["`],$/.test(line.trim()) && TONED.test(lines.slice(at + 1, at + 4).join("\n"));
    });
  });
  expect(edged).toEqual([]);
});
