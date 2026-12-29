/**
 * Every page Selestial offers to search engines, in one list: the sitemap is built from it, llms.txt links from it,
 * the tests check each one is allowed by robots.txt and has its canonical address, and the staff audit fetches each
 * one. A page belongs here only when it is public, indexable, and its address is the canonical one (no redirect, no
 * query string). Documentation guides are added by the sitemap from the published list (src/lib/docs/load.ts).
 *
 * Dates: a page gets `lastModified` only when there is a real date behind it (a legal document's effective date, a
 * guide's check date). Marketing pages have none, so they carry none: a made-up date teaches crawlers to ignore it.
 */
import { CHANGELOG } from "../../../convex/lib/docs/changelog";
import { weeksOf } from "../../../convex/lib/docs/weeks";
import { currentVersion, type DocumentKind } from "../../../convex/lib/trust/documents";
import { FOUNDING_PATH, hostMap, hrefFor, type HostMap } from "../hosts";
import { AGENT_PAGE_IDS, AGENT_PAGES, agentPagePath } from "../marketing/agent-pages";
import { BOOK_CALL_PATH } from "../marketing/content";
import { CHECKED_ON, COMPARE_IDS, COMPARE_PATH, COMPETITORS, comparePath } from "../marketing/compare";
import { INTEGRATIONS_PATH } from "../marketing/integrations-page";
import { SERVICE_PAGE_IDS, SERVICE_PAGES, servicePagePath } from "../marketing/service-pages";
import { PRICING_PATH } from "../pricing/paths";
import { publishedResources, resourcePath, RESOURCES_PATH } from "../resources/content";

export type SitemapSection = "pages" | "agents" | "resources" | "trust" | "docs" | "programs";

export type PublicPage = {
  /** The path in the app. Where it is shown depends on the host map (hrefFor). */
  path: string;
  section: SitemapSection;
  title: string;
  changeFrequency: "weekly" | "monthly";
  priority: number;
  /** YYYY-MM-DD, only when a real date exists. */
  lastModified?: string;
};

const legal = (kind: DocumentKind, path: string): PublicPage => {
  const version = currentVersion(kind);
  return { path, section: "trust", title: version.title, changeFrequency: "monthly", priority: 0.4, lastModified: version.effectiveOn };
};

export const PUBLIC_PAGES: readonly PublicPage[] = [
  { path: "/", section: "pages", title: "Selestial", changeFrequency: "weekly", priority: 1 },
  { path: PRICING_PATH, section: "pages", title: "Pricing", changeFrequency: "weekly", priority: 0.9 },
  ...SERVICE_PAGE_IDS.map((id): PublicPage => ({ path: servicePagePath(id), section: "pages", title: SERVICE_PAGES[id].name, changeFrequency: "monthly", priority: 0.8 })),
  { path: "/agents", section: "agents", title: "The agents", changeFrequency: "monthly", priority: 0.8 },
  ...AGENT_PAGE_IDS.map((id): PublicPage => ({ path: agentPagePath(id), section: "agents", title: `${AGENT_PAGES[id].name} agent`, changeFrequency: "monthly", priority: 0.7 })),
  { path: INTEGRATIONS_PATH, section: "pages", title: "Integrations", changeFrequency: "monthly", priority: 0.7 },
  // Dated from when the other products' pages were last read for them.
  { path: COMPARE_PATH, section: "pages", title: "Compare Selestial", changeFrequency: "monthly", priority: 0.6, lastModified: CHECKED_ON },
  ...COMPARE_IDS.map((id): PublicPage => ({ path: comparePath(id), section: "pages", title: `Selestial vs ${COMPETITORS[id].name}`, changeFrequency: "monthly", priority: 0.6, lastModified: CHECKED_ON })),
  // The free resources: only the published ones, each dated from the day its words and links were last checked.
  { path: RESOURCES_PATH, section: "resources", title: "Free resources", changeFrequency: "monthly", priority: 0.7, lastModified: publishedResources().map((resource) => resource.checkedOn).sort().at(-1) },
  ...publishedResources().map((resource): PublicPage => ({ path: resourcePath(resource.id), section: "resources", title: resource.name, changeFrequency: "monthly", priority: 0.7, lastModified: resource.checkedOn })),
  { path: BOOK_CALL_PATH, section: "pages", title: "Book a call", changeFrequency: "monthly", priority: 0.6 },
  legal("security", "/security"),
  { path: "/security/subprocessors", section: "trust", title: "Subprocessors", changeFrequency: "monthly", priority: 0.4 },
  { path: "/security/report", section: "trust", title: "Report a security issue", changeFrequency: "monthly", priority: 0.3 },
  { path: "/security/review", section: "trust", title: "Security review", changeFrequency: "monthly", priority: 0.3 },
  legal("privacy", "/privacy"),
  { path: "/privacy/requests", section: "trust", title: "Privacy requests", changeFrequency: "monthly", priority: 0.3 },
  legal("terms", "/terms"),
  legal("eula", "/eula"),
  legal("cookies", "/cookies"),
  legal("messaging", "/messaging"),
  { path: "/sms-opt-in", section: "trust", title: "Text message opt-in", changeFrequency: "monthly", priority: 0.3 },
  { path: "/sms-opt-in/calls", section: "trust", title: "Texts about your booked call", changeFrequency: "monthly", priority: 0.2 },
  // Founding Access on the access host, and the Selestial Partners program page on the partners host.
  { path: FOUNDING_PATH, section: "programs", title: "Founding Access", changeFrequency: "weekly", priority: 0.6 },
  { path: "/partners", section: "programs", title: "Selestial Partners", changeFrequency: "monthly", priority: 0.5 },
];

/** The documentation's own front pages and the weekly updates; each published guide is added from the published list. */
export const DOCS_HOMES: readonly PublicPage[] = [
  { path: "/using-selestial", section: "docs", title: "Using Selestial", changeFrequency: "weekly", priority: 0.6 },
  { path: "/developers", section: "docs", title: "Developers", changeFrequency: "weekly", priority: 0.6 },
  { path: "/walkthroughs", section: "docs", title: "Walkthroughs", changeFrequency: "weekly", priority: 0.5 },
  { path: "/changelog", section: "docs", title: "Changelog", changeFrequency: "weekly", priority: 0.5 },
  { path: "/updates", section: "docs", title: "Updates, week by week", changeFrequency: "weekly", priority: 0.6, lastModified: weeksOf(CHANGELOG)[0]?.entries.map((entry) => entry.date).sort().at(-1) },
  ...weeksOf(CHANGELOG).map((week): PublicPage => ({ path: `/updates/${week.week}`, section: "docs", title: `Updates, ${week.words}`, changeFrequency: "monthly", priority: 0.4, lastModified: week.entries.map((entry) => entry.date).sort().at(-1) })),
];

/**
 * The absolute address a page is indexed at: on the host that serves it (the access host shows /founding at
 * /founding, the partners host shows /partners at its root), else on the public site.
 */
export function canonicalUrl(path: string, map: HostMap, fallbackOrigin: string): string {
  // Founding Access is reached only at its own address on the access host (src/lib/hosts.ts decide).
  if (map.founding && (path === FOUNDING_PATH || path.startsWith(`${FOUNDING_PATH}/`))) return `${map.founding}${path}`;
  const href = hrefFor(path, map);
  if (/^https?:\/\//.test(href)) return href;
  return `${map.public ?? fallbackOrigin}${href === "/" ? "/" : href}`;
}

export function canonicalUrls(env: Record<string, string | undefined>, fallbackOrigin: string): string[] {
  const map = hostMap(env);
  return PUBLIC_PAGES.map((page) => canonicalUrl(page.path, map, fallbackOrigin));
}
