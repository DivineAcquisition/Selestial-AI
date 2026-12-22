import { existsSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { DOCUMENT_KINDS, DOCUMENT_VERSIONS, inForce, versionById } from "../../../../convex/lib/trust/documents";
import { DOCUMENT_TEXTS, textFor } from "./index";

const LINK = /\[([^\]]+)\]\(([^)]+)\)/g;

/** The page a site path is served from, under src/app. */
const pageExists = (href: string) => existsSync(path.join(process.cwd(), "src/app", href.split(/[?#]/)[0], "page.tsx"));

describe("the public documents", () => {
  it("has text for every listed version, and a page for every kind", () => {
    for (const version of DOCUMENT_VERSIONS) expect(DOCUMENT_TEXTS[version.id], version.id).toBeDefined();
    for (const kind of DOCUMENT_KINDS) expect(pageExists(`/${kind}`), kind).toBe(true);
  });

  it("names Selestial LLC in every current text, and leaves the earlier versions as people accepted them", () => {
    for (const kind of ["terms", "privacy", "messaging", "eula"] as const) {
      const now = JSON.stringify(textFor(kind));
      expect(now, kind).toContain("Selestial LLC");
      expect(now, kind).not.toContain("Divine Agency LLC");
      expect(textFor(kind).versionId).toBe(`${kind}-2026-12-22`);
      const before = DOCUMENT_VERSIONS.filter((row) => row.kind === kind).at(-2)!;
      expect(JSON.stringify(DOCUMENT_TEXTS[before.id]).replaceAll("Divine Agency LLC", "Selestial LLC").replace(before.id, `${kind}-2026-12-22`)).toBe(now);
    }
  });

  it("keeps links out of the lead, where they are not turned into links", () => {
    for (const kind of DOCUMENT_KINDS) expect(textFor(kind).lead, kind).not.toMatch(LINK);
  });

  it("links only to pages that exist, or to an email address", () => {
    for (const kind of DOCUMENT_KINDS) {
      const paragraphs = textFor(kind).sections.flatMap((section) => section.blocks.flatMap((block) => ("p" in block ? [block.p] : "list" in block ? block.list : "note" in block ? [block.note] : [])));
      for (const text of paragraphs) {
        for (const [, , href] of text.matchAll(LINK)) {
          if (href.startsWith("mailto:")) continue;
          expect(pageExists(href), `${kind}: ${href}`).toBe(true);
        }
      }
    }
  });

  it("states the EULA's license, restrictions and ownership of output, and defers to the Terms", () => {
    const eula = textFor("eula");
    const all = JSON.stringify(eula.sections);
    expect(eula.sections.map((section) => section.id)).toEqual(expect.arrayContaining(["license", "restrictions", "your-content-and-output", "our-property-and-feedback", "warranty-liability-law"]));
    expect(all).toContain("non-exclusive, non-transferable, non-sublicensable and revocable license");
    expect(all).toMatch(/benchmarks/);
    expect(all).toMatch(/scrape/);
    expect(all).toContain("we assign them to your business");
    expect(all).toContain("the Terms of Service apply");
  });

  it("publishes the cookie page that lists the campaign cookie and the server-side Meta events", () => {
    const cookies = textFor("cookies");
    expect(cookies.versionId).toBe("cookies-2026-11-29");
    expect(inForce(versionById("cookies-2026-11-29")!, [])).toBe(true);
    const all = JSON.stringify(cookies.sections);
    expect(all).toContain("selestial_attr, kept for 90 days");
    expect(all).toContain("Measurement from our servers");
    expect(all).toContain("nothing is sent from our servers either");
    // The earlier version's text is unchanged.
    expect(JSON.stringify(DOCUMENT_TEXTS["cookies-2026-11-16"].sections)).not.toContain("selestial_attr");
  });

  it("puts the owner-approved EULA in force, until staff withdraw it, and leaves other versions to staff", () => {
    const eula = versionById("eula-2026-11-24")!;
    const terms = versionById("terms-2026-11-16")!;
    expect(inForce(eula, [])).toBe(true);
    expect(inForce(eula, [{ documentId: eula.id, status: "withdrawn" }])).toBe(false);
    expect(inForce(eula, [{ documentId: eula.id, status: "published" }])).toBe(true);
    expect(inForce(terms, [])).toBe(false);
    expect(inForce(terms, [{ documentId: terms.id, status: "published" }])).toBe(true);
  });
});
