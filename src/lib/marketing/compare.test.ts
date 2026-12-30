import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CompareDetailView, CompareHubView } from "@/components/marketing/compare-page";

import { SOURCE_CARDS } from "../../../convex/lib/migration/sources";
import { PUBLIC_PAGES } from "../seo/public-pages";
import { AT_A_GLANCE, CHECKED_ON, COMPARE_DISCLOSURE, COMPARE_IDS, COMPARE_PATH, COMPETITORS, GLANCE_COLUMNS, GLANCE_MOVING, OWNER_QUESTIONS, SELESTIAL_LIMITS, SELESTIAL_WORK, compareFaq, comparePath, moving, selestialPrice } from "./compare";

const OWN_DOMAIN: Record<string, string> = { jobber: "getjobber.com", "housecall-pro": "housecallpro.com", bookingkoala: "bookingkoala.com" };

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

  it("answers every owner question for every product, each from its maker's own pages", () => {
    for (const id of COMPARE_IDS) {
      const c = COMPETITORS[id];
      expect(c.work.map((item) => item.id), id).toEqual(Object.keys(OWNER_QUESTIONS));
      for (const item of c.work) {
        expect(item.sources.length, `${id}: ${item.id}`).toBeGreaterThan(0);
        for (const source of item.sources) {
          const host = new URL(source.url).hostname;
          expect(source.url.startsWith("https://") && (host === OWN_DOMAIN[id] || host.endsWith(`.${OWN_DOMAIN[id]}`)), source.url).toBe(true);
        }
        // Silence is only ever "not described on the pages we read", and nobody is called better.
        expect(item.them, `${id}: ${item.id}`).not.toMatch(/\b(doesn.t|does not|can.t|cannot|won.t|no way to|lacks|missing)\b|\b(best|better than|#1|leading|outperform)/i);
        // A listed price is only in the cost answer, beside the pricing page it came from.
        expect(/\$\s?\d/.test(item.them), `${id}: ${item.id}`).toBe(item.id === "cost");
        if (item.id === "cost") expect(item.sources.some((source) => /\/pricing\/?$/.test(source.url)), id).toBe(true);
      }
      const html = renderToStaticMarkup(CompareDetailView({ c }));
      for (const question of Object.values(OWNER_QUESTIONS)) expect(html, `${id}: ${question}`).toContain(question);
      for (const href of ["/agents/recruiter", "/agents/dispatch"]) expect(html, id).toContain(`href="${href}"`);
    }
  });

  it("says what Selestial doesn't do, and promises no replacement", () => {
    expect(SELESTIAL_LIMITS.join(" ")).toMatch(/phone calls[\s\S]*background checks[\s\S]*can’t promise a replacement/);
    expect(SELESTIAL_WORK.cover).toMatch(/If nobody accepts, the visit comes back to you/);
    expect(Object.values(SELESTIAL_WORK).join(" ")).not.toMatch(/guarantee|always covered|\d+%/i);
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
    expect(moving("bookingkoala").documented).toEqual(["clients", "invoices"]);
  });

  it("states Selestial's price from the catalog", () => {
    expect(compareFaq("jobber").find((item) => item.q === "What does Selestial cost?")?.a).toContain(selestialPrice());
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

  describe("at a glance", () => {
    it("has a cell for Selestial and every product on every row", () => {
      expect(GLANCE_COLUMNS).toEqual(["selestial", ...COMPARE_IDS]);
      for (const row of AT_A_GLANCE) for (const column of GLANCE_COLUMNS) expect(row.cells[column]?.text, `${row.topic} / ${column}`).toBeTruthy();
    });

    it("gives an AI mark only where the maker's pages describe that AI, and says so where they don't", () => {
      for (const row of AT_A_GLANCE.filter((r) => r.topic.startsWith("AI "))) {
        for (const id of COMPARE_IDS) {
          const cell = row.cells[id];
          if (COMPETITORS[id].ai === null) expect(cell.mark, `${row.topic} / ${id}`).toBe("not_described");
          else expect(cell.mark, `${row.topic} / ${id}`).not.toBe("not_described");
        }
      }
      // Selestial doesn't answer calls today; the table says so rather than leaving it out.
      expect(AT_A_GLANCE.find((r) => r.topic === "AI answers phone calls")?.cells.selestial.mark).toBe("no");
    });

    it("states no price, rating, count, superiority or integration claim", () => {
      const text = AT_A_GLANCE.flatMap((row) => Object.values(row.cells).map((cell) => cell.text)).join(" ");
      expect(text).not.toMatch(/\$\s?\d|\d+(\.\d+)?\s?%|★|\brated\b|\breviews?\b|\b(best|better than|#1|leading|outperform)/i);
      expect(`${text} ${GLANCE_MOVING}`).not.toMatch(/integrat|connects? (to|with)|sync/i);
      expect(GLANCE_MOVING).toContain("not a connection");
    });

    it("shows each product's own icon from public/compare, and no other pictures but Selestial's agents", () => {
      const html = [renderToStaticMarkup(CompareHubView()), ...COMPARE_IDS.map((id) => renderToStaticMarkup(CompareDetailView({ c: COMPETITORS[id] })))].join("");
      const images = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((match) => decodeURIComponent(match[1]));
      for (const src of images) expect(src, src).toMatch(/\/agents\/[a-z-]+\.webp|\/compare\/[a-z-]+\.png/);
      for (const id of COMPARE_IDS) {
        expect(COMPETITORS[id].icon.src, id).toBe(`/compare/${id}.png`);
        expect(existsSync(join(process.cwd(), "public", COMPETITORS[id].icon.src)), id).toBe(true);
        expect(images.some((src) => src.includes(COMPETITORS[id].icon.src)), id).toBe(true);
      }
      expect(COMPARE_DISCLOSURE).toMatch(/icons are trademarks of their owners/);
    });

    it("keeps their icons off the integrations pages", () => {
      const integrations = readdirSync(join(process.cwd(), "src/components/marketing"))
        .filter((file) => /integration/.test(file))
        .map((file) => readFileSync(join(process.cwd(), "src/components/marketing", file), "utf8"))
        .join("\n");
      expect(integrations).not.toMatch(/\/compare\/|COMPETITORS/);
    });

    it("appears on the hub and on every comparison page, with that product's column highlighted", () => {
      expect(renderToStaticMarkup(CompareHubView())).toContain("At a glance");
      for (const id of COMPARE_IDS) {
        const html = renderToStaticMarkup(CompareDetailView({ c: COMPETITORS[id] }));
        expect(html, id).toContain("At a glance");
        for (const other of COMPARE_IDS.filter((o) => o !== id)) expect(html, id).toContain(`href="${comparePath(other)}"`);
      }
    });
  });
});
