import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { INTEGRATIONS } from "@/lib/app/integrations";
import { AGENT_PAGES } from "@/lib/marketing/agent-pages";
import { availabilityOf } from "@/lib/marketing/catalog";
import { WHO } from "@/lib/marketing/content";

import { CATEGORY_LABELS, FULLY_SUPPORTED } from "../../../convex/lib/services/spec";
import { TEMPLATES } from "../../../convex/lib/services/templates";
import { WhoItsFor } from "./who-its-for";

const html = renderToStaticMarkup(<WhoItsFor />);
const text = html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("Who Selestial is for", () => {
  it("has every kind of company's words in the page, not only the one that shows", () => {
    for (const place of WHO.places) {
      for (const words of [place.label, place.who, place.line, ...place.jobs.map((job) => job.does)]) expect(text, words).toContain(words);
    }
    for (const item of WHO.sizes.items) expect(text).toContain(item.does);
    expect(html.match(/type="radio"/g)).toHaveLength(WHO.places.length);
    expect(html.match(/data-place-panel="[a-z]+"/g)).toHaveLength(WHO.places.length);
    expect(html.match(/hidden=""/g)).toHaveLength(WHO.places.length - 1);
  });

  it("names the kinds of company the product fully supports, and starting services for the rest", () => {
    expect(WHO.places).toHaveLength(FULLY_SUPPORTED.length);
    const others = TEMPLATES.filter((template) => !FULLY_SUPPORTED.includes(template.category));
    const offered = others.map((template) => `${CATEGORY_LABELS[template.category]} ${template.name}`).join(" ").toLowerCase();
    for (const item of WHO.also.items) expect(offered, item).toContain(item.toLowerCase().replace(/s$/, ""));
  });

  it("shows only agents a company can have today", () => {
    for (const job of WHO.places.flatMap((place) => [...place.jobs])) {
      expect(AGENT_PAGES[job.agent].status, job.agent).toBe("live");
      expect(availabilityOf(job.agent).kind, job.agent).not.toMatch(/not_released|not_on_sale/);
    }
  });

  it("says who should look elsewhere, and is still right about what doesn't connect", () => {
    for (const item of WHO.notFor.items) expect(text).toContain(item);
    // When one of these connects, the line on the homepage has to go.
    expect(INTEGRATIONS.filter((item) => /airbnb|vrbo/i.test(item.name))).toEqual([]);
  });

  it("claims no number, ranking or promise of coverage", () => {
    expect(text).not.toMatch(/\d+%|\bbest\b|#1|guarantee|always covered|never miss/i);
  });
});
