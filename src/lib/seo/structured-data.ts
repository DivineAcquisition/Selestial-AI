/**
 * schema.org structured data (JSON-LD) for the public pages, built from the same definitions the pages render, so it
 * can only say what the page says (docs/website/02-search-visibility.md).
 *
 * One entity graph with stable ids: the Organization (Selestial), the WebSite, and the SoftwareApplication (the
 * product), which every page refers to by id instead of restating it. There is no review, rating, customer count or
 * social profile here: none is published, so none is claimed. A price appears only when the pricing page shows it.
 */
import { servicePagePath, type ServicePage } from "../marketing/service-pages";
import { AUDIENCE_INFO, type DocPage } from "../../../convex/lib/docs/model";
import { pagePath } from "../../../convex/lib/docs/catalog";
import { AGENT_PAGES, agentHeading, agentPagePath, type AgentPage } from "../marketing/agent-pages";
import { COMPARE_HUB, COMPARE_PATH, compareDescription, compareFaq, comparePath, type Competitor } from "../marketing/compare";
import { availabilityOf, type AgentId, type Sale } from "../marketing/catalog";
import { SITE_DESCRIPTION } from "../marketing/content";
import type { PricingView } from "../pricing/view";
import { resourcePath, RESOURCES_HUB, RESOURCES_PATH, type Resource } from "../resources/content";
import { IDENTITY, SERVES } from "./llms";

type Json = Record<string, unknown>;

export const ids = (origin: string) => ({
  organization: `${origin}/#organization`,
  website: `${origin}/#website`,
  software: `${origin}/#software`,
});

export function organization(origin: string): Json {
  return {
    "@type": "Organization",
    "@id": ids(origin).organization,
    name: "Selestial",
    url: `${origin}/`,
    logo: { "@type": "ImageObject", url: `${origin}/brand/selestial-logo.png` },
    description: IDENTITY,
  };
}

export function website(origin: string): Json {
  return { "@type": "WebSite", "@id": ids(origin).website, name: "Selestial", url: `${origin}/`, inLanguage: "en-US", publisher: { "@id": ids(origin).organization } };
}

/** The plans a company can buy today, at the price the page shows. Waitlisted plans have no offer. */
export function offers(view: PricingView, origin: string): Json[] {
  return view.cards
    .filter((card) => card.price !== null && card.cta.kind === "checkout")
    .map((card) => ({
      "@type": "Offer",
      name: card.name,
      url: `${origin}/pricing`,
      price: (card.price!.cents / 100).toFixed(2),
      priceCurrency: "USD",
      availability: "https://schema.org/InStock",
      priceSpecification: { "@type": "UnitPriceSpecification", price: (card.price!.cents / 100).toFixed(2), priceCurrency: "USD", unitCode: "MON", referenceQuantity: { "@type": "QuantitativeValue", value: 1, unitCode: "MON" } },
    }));
}

const released = (id: AgentId) => availabilityOf(id).kind !== "not_released";

export function software(origin: string, view: PricingView | null): Json {
  const features = Object.values(AGENT_PAGES)
    .filter((page) => released(page.id as AgentId))
    .map((page) => `${page.name} agent: ${page.headline}`);
  const sold = view ? offers(view, origin) : [];
  return {
    "@type": "SoftwareApplication",
    "@id": ids(origin).software,
    name: "Selestial",
    url: `${origin}/`,
    applicationCategory: "BusinessApplication",
    applicationSubCategory: "AI office software for cleaning companies",
    operatingSystem: "Web",
    description: SITE_DESCRIPTION,
    publisher: { "@id": ids(origin).organization },
    audience: { "@type": "BusinessAudience", audienceType: `Owners and operators of ${SERVES.join(", ")}` },
    featureList: features,
    ...(sold.length ? { offers: sold.length === 1 ? sold[0] : sold } : {}),
  };
}

export function breadcrumbs(items: { name: string; url: string }[]): Json {
  return { "@type": "BreadcrumbList", itemListElement: items.map((item, index) => ({ "@type": "ListItem", position: index + 1, name: item.name, item: item.url })) };
}

export function faqPage(url: string, items: readonly { q: string; a: string }[]): Json {
  return { "@type": "FAQPage", "@id": `${url}#faq`, url, mainEntity: items.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })) };
}

export function webPage(url: string, origin: string, page: { name: string; description: string }): Json {
  return { "@type": "WebPage", "@id": url, url, name: page.name, description: page.description, isPartOf: { "@id": ids(origin).website }, about: { "@id": ids(origin).software } };
}

/** An agent's page: the page, about the product, with its breadcrumb as the page shows it (Agents / Name). */
export function agentPageGraph(agent: AgentPage, origin: string): Json[] {
  const url = `${origin}${agentPagePath(agent.id)}`;
  return [
    // The heading and introduction the page shows, whichever kind of heading it has.
    webPage(url, origin, { name: agent.heading ? agentHeading(agent) : `${agent.name}${agent.status === "coming_soon" ? " (coming soon)" : ""}: AI agent for cleaning companies`, description: agent.intro ?? agent.pitch }),
    breadcrumbs([
      { name: "Agents", url: `${origin}/agents` },
      { name: agent.name, url },
    ]),
  ];
}

/** /commercial, /residential, /short-term-rentals: the page and its breadcrumb. No prices and no reviews. */
export function servicePageGraph(page: ServicePage, origin: string): Json[] {
  const url = `${origin}${servicePagePath(page.id)}`;
  return [webPage(url, origin, { name: page.name, description: page.lead }), breadcrumbs([{ name: page.name, url }])];
}

/** /compare: a page about Selestial, with its breadcrumb. Other products are named in text only, never as entities. */
export function compareHubGraph(origin: string): Json[] {
  const url = `${origin}${COMPARE_PATH}`;
  return [webPage(url, origin, { name: COMPARE_HUB.title, description: COMPARE_HUB.description }), breadcrumbs([{ name: "Compare", url }])];
}

/** /compare/<product>: the page, its breadcrumb and the questions it answers on the page. */
export function compareGraph(c: Competitor, origin: string, sale?: Sale): Json[] {
  const url = `${origin}${comparePath(c.id)}`;
  return [
    webPage(url, origin, { name: `Selestial vs ${c.name}`, description: compareDescription(c) }),
    breadcrumbs([
      { name: "Compare", url: `${origin}${COMPARE_PATH}` },
      { name: `Selestial vs ${c.name}`, url },
    ]),
    faqPage(url, compareFaq(c.id, sale)),
  ];
}

/** /resources: the list of free tools. */
export function resourcesHubGraph(origin: string): Json[] {
  const url = `${origin}${RESOURCES_PATH}`;
  return [{ ...webPage(url, origin, { name: RESOURCES_HUB.title, description: RESOURCES_HUB.description }), "@type": "CollectionPage" }, breadcrumbs([{ name: "Free resources", url }])];
}

/**
 * One free resource: the calculator as a free web application, a checklist or plan as an article. Published by Selestial
 * and dated from its last real check. Its questions are on the page but not marked up: Google stopped showing FAQ results
 * on May 7, 2026, and markup that does nothing isn't worth keeping true.
 */
export function resourceGraph(resource: Resource, origin: string): Json[] {
  const url = `${origin}${resourcePath(resource.id)}`;
  const publisher = { "@id": ids(origin).organization };
  const thing =
    resource.kind === "Calculator"
      ? { "@type": "WebApplication", "@id": `${url}#tool`, name: resource.name, url, description: resource.description, applicationCategory: "BusinessApplication", operatingSystem: "Any", browserRequirements: "Requires JavaScript", isAccessibleForFree: true, inLanguage: "en-US", publisher }
      : { "@type": "Article", "@id": `${url}#article`, headline: resource.title, name: resource.name, url, description: resource.description, dateModified: resource.checkedOn, isAccessibleForFree: true, inLanguage: "en-US", image: `${url}/opengraph-image`, author: publisher, publisher, mainEntityOfPage: { "@id": url } };
  return [
    { "@type": "WebPage", "@id": url, url, name: resource.title, description: resource.description, dateModified: resource.checkedOn, isPartOf: { "@id": ids(origin).website }, mainEntity: { "@id": thing["@id"] } },
    breadcrumbs([
      { name: "Free resources", url: `${origin}${RESOURCES_PATH}` },
      { name: resource.name, url },
    ]),
    thing,
  ];
}

/** A documentation guide: a technical article dated from its last check, with its breadcrumb as the page shows it. */
export function docGraph(page: DocPage, docsOrigin: string, siteOrigin: string): Json[] {
  const info = AUDIENCE_INFO[page.audience];
  const url = `${docsOrigin}${pagePath(page)}`;
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(page.verifiedOn) ? { dateModified: page.verifiedOn } : {};
  return [
    { "@type": "TechArticle", "@id": url, url, headline: page.title, description: page.summary, inLanguage: "en-US", ...dated, publisher: { "@id": ids(siteOrigin).organization }, about: { "@id": ids(siteOrigin).software } },
    breadcrumbs([
      { name: info.label, url: `${docsOrigin}${info.path}` },
      { name: page.title, url },
    ]),
  ];
}

/** The document a page embeds: one @graph, safe to place inside a <script> tag. */
export function jsonLd(graph: Json[]): string {
  return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c");
}
