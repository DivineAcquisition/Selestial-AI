import { describe, expect, it } from "vitest";

import { releaseDefaults } from "../../../convex/lib/docs/catalog";
import { AGENT_PAGES } from "../marketing/agent-pages";
import { FAQ, PRICING } from "../marketing/content";
import { pricingView } from "../pricing/view";
import { agentPageGraph, docGraph, faqPage, ids, jsonLd, offers, organization, software, website } from "./structured-data";

const ORIGIN = "https://www.example.test";
const view = pricingView(null, null, Date.parse("2026-12-14T00:00:00Z"));

function walk(value: unknown, visit: (key: string, value: unknown) => void) {
  if (Array.isArray(value)) value.forEach((item) => walk(item, visit));
  else if (value && typeof value === "object") for (const [key, inner] of Object.entries(value)) {
    visit(key, inner);
    walk(inner, visit);
  }
}

describe("structured data", () => {
  const home = [organization(ORIGIN), website(ORIGIN), software(ORIGIN, view), faqPage(`${ORIGIN}/`, FAQ.items)];

  it("is one schema.org graph whose references all resolve", () => {
    const parsed = JSON.parse(jsonLd(home));
    expect(parsed["@context"]).toBe("https://schema.org");
    const defined = new Set(parsed["@graph"].map((node: { "@id"?: string }) => node["@id"]).filter(Boolean));
    walk(parsed["@graph"], (key, value) => {
      if (value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 1 && "@id" in value) expect(defined.has((value as { "@id": string })["@id"]), key).toBe(true);
    });
    expect(defined.has(ids(ORIGIN).organization)).toBe(true);
  });

  it("can't be closed early by text inside it", () => {
    expect(jsonLd([{ "@type": "Thing", name: "</script><script>alert(1)</script>" }])).not.toContain("</script>");
  });

  it("claims no review, rating, customer count or social profile", () => {
    const keys = new Set<string>();
    walk(home, (key) => keys.add(key));
    for (const banned of ["aggregateRating", "review", "reviewRating", "sameAs", "numberOfEmployees", "award"]) expect(keys.has(banned), banned).toBe(false);
  });

  it("offers only plans that can be bought, at the price the pricing page shows", () => {
    const sold = view.cards.filter((card) => card.price && card.cta.kind === "checkout");
    const made = offers(view, ORIGIN);
    expect(made).toHaveLength(sold.length);
    expect(made.length).toBeGreaterThan(0);
    for (const [index, card] of sold.entries()) {
      expect(made[index].name).toBe(card.name);
      expect(Number(made[index].price) * 100).toBe(card.price!.cents);
    }
    // Waitlisted plans (Expand, Enterprise) are never offered.
    for (const offer of made) expect(["Expand", "Enterprise"]).not.toContain(offer.name);
    expect(software(ORIGIN, null)).not.toHaveProperty("offers");
  });

  it("lists only released agents as features", () => {
    const features = software(ORIGIN, view).featureList as string[];
    for (const page of Object.values(AGENT_PAGES)) expect(features.some((line) => line.startsWith(`${page.name} agent:`)), page.id).toBe(page.status === "live");
  });

  it("marks up exactly the questions each page shows", () => {
    expect((faqPage(`${ORIGIN}/`, FAQ.items).mainEntity as unknown[]).length).toBe(FAQ.items.length);
    expect((faqPage(`${ORIGIN}/pricing`, PRICING.faqs).mainEntity as unknown[]).length).toBe(PRICING.faqs.length);
  });

  it("gives agent pages and guides the breadcrumb their pages show", () => {
    const [page, crumbs] = agentPageGraph(AGENT_PAGES.prospector, ORIGIN);
    // Released December 17, 2026: no "(coming soon)" in its name any more.
    expect(page.name).not.toContain("(coming soon)");
    expect((crumbs.itemListElement as { name: string }[]).map((item) => item.name)).toEqual(["Agents", "Prospector"]);
    const guide = releaseDefaults(Date.now())[0];
    const [article] = docGraph(guide, "https://docs.example.test", ORIGIN);
    expect(article["@type"]).toBe("TechArticle");
    expect(String(article.url).startsWith("https://docs.example.test/")).toBe(true);
    if ("dateModified" in article) expect(article.dateModified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
