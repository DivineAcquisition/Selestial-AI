import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CompareDetailView, CompareHubView } from "@/components/marketing/compare-page";

import { SOURCE_CARDS } from "../../../convex/lib/migration/sources";
import { PUBLIC_PAGES } from "../seo/public-pages";
import { CHECKED_ON, COMPARE_IDS, COMPARE_PATH, COMPETITORS, SELESTIAL, compareFaq, comparePath, moving } from "./compare";

const OWN_DOMAIN: Record<string, string> = { jobber: "getjobber.com", "housecall-pro": "housecallpro.com", bookingkoala: "bookingkoala.com", launch27: "launch27.com", zenmaid: "zenmaid.com" };

describe("comparison pages", () => {
  it("describes each product only from its maker's own pages", () => {
    for (const id of COMPARE_IDS) {
      const c = COMPETITORS[id];
      expect(c.sources.length, id).toBeGreaterThan(0);
      for (const source of c.sources) {
        const host = new URL(source.url).hostname;
        expect(source.url.startsWith("https://"), source.url).toBe(true);
        expect(host === OWN_DOMAIN[id] || host.endsWith(`.${OWN_DOMAIN[id]}`), source.url).toBe(true);
      }
    }
  });

  it("states no price, rating, customer count or superiority claim about anyone", () => {
    for (const id of COMPARE_IDS) {
      const c = COMPETITORS[id];
      const theirs = [c.summary, c.ai ?? "", ...c.rows.map((row) => row.them), ...c.fitsBetter].join(" ");
      expect(theirs, id).not.toMatch(/\$\s?\d|\d+(\.\d+)?\s?%|★|\brated\b|\breviews?\b|\d[\d,]*\+? (users|customers|businesses)/i);
      const all = [theirs, ...c.rows.map((row) => row.selestial), ...compareFaq(id).map((item) => item.a)].join(" ");
      expect(all, id).not.toMatch(/\b(best|better than|#1|number one|leading|outperform)/i);
      expect(c.fitsBetter.length, id).toBeGreaterThan(0);
    }
  });

  it("never presents another product as an integration", () => {
    for (const id of COMPARE_IDS) {
      const html = renderToStaticMarkup(CompareDetailView({ c: COMPETITORS[id] }));
      const text = html.replace(/<[^>]+>/g, " ");
      expect(text, id).toContain(`There's no live connection to ${COMPETITORS[id].name}`.replace("'", "&#x27;"));
      expect(text, id).not.toMatch(new RegExp(`integrat\\w* (with|for) ${COMPETITORS[id].name}|${COMPETITORS[id].name} integration|(?<!Does Selestial )connects? (to|with) ${COMPETITORS[id].name}`, "i"));
      expect(compareFaq(id).find((item) => item.q.startsWith("Does Selestial connect"))?.a.startsWith("No."), id).toBe(true);
    }
  });

  it("takes the moving-over facts from the migration's own export guides", () => {
    for (const id of COMPARE_IDS) {
      const move = moving(id);
      const card = SOURCE_CARDS[COMPETITORS[id].source];
      expect(move.summary).toBe(card.summary);
      const verified = Object.values(card.guides).filter((guide) => guide?.status === "verified").length;
      expect(move.documented.length, id).toBe(verified);
    }
    expect(moving("jobber").noExport).toEqual(["cleaners"]);
    expect(moving("launch27").documented).toEqual([]);
  });

  it("states Selestial's price from the catalog", () => {
    expect(compareFaq("jobber").find((item) => item.q === "What does Selestial cost?")?.a).toContain(SELESTIAL.price);
  });

  it("lists every comparison in the sitemap, dated from when the pages were read", () => {
    for (const path of [COMPARE_PATH, ...COMPARE_IDS.map(comparePath)]) {
      const page = PUBLIC_PAGES.find((entry) => entry.path === path);
      expect(page?.lastModified, path).toBe(CHECKED_ON);
    }
  });

  it("renders the hub with a link to every comparison", () => {
    const html = renderToStaticMarkup(CompareHubView());
    for (const id of COMPARE_IDS) expect(html).toContain(`href="${comparePath(id)}"`);
  });
});
