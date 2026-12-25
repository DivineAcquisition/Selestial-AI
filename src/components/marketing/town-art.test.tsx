import { readFileSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ArrivalArt, DoorstepArt, FooterTown, KeysArt, MissingHouseArt, PhoneArt, TableTalkArt, WashingLineArt } from "@/components/marketing/town-art";

describe("the town's artwork", () => {
  it("is decorative everywhere: hidden from screen readers, with nothing to press", () => {
    for (const Art of [ArrivalArt, DoorstepArt, FooterTown, KeysArt, MissingHouseArt, PhoneArt, TableTalkArt, WashingLineArt]) {
      const html = renderToStaticMarkup(<Art />);
      expect(html, Art.name).toMatch(/^<[^>]+aria-hidden="true"/);
      expect(html, Art.name).not.toMatch(/<(a|button)[ >]/);
    }
  });

  it("moves only for visitors who allow motion", () => {
    const css = readFileSync(join(process.cwd(), "src/app/evening.css"), "utf8");
    let depth = 0;
    let allowed = 0;
    for (const line of css.split("\n")) {
      if (/^@media \(prefers-reduced-motion: no-preference\)/.test(line)) allowed = depth + 1;
      if (/^\s*animation/.test(line)) expect(allowed, line).toBeGreaterThan(0);
      depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
      if (depth < allowed) allowed = 0;
    }
  });
});
