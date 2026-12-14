import type { MetadataRoute } from "next";

import { pagePath } from "../../../convex/lib/docs/catalog";
import type { DocPage } from "../../../convex/lib/docs/model";
import type { HostMap } from "../hosts";
import { canonicalUrl, DOCS_HOMES, PUBLIC_PAGES, type PublicPage } from "./public-pages";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The sitemap's rows. Pure, so the tests and the staff audit read exactly what crawlers read. */
export function sitemapEntries(map: HostMap, fallbackOrigin: string, guides: readonly DocPage[]): MetadataRoute.Sitemap {
  const row = (page: PublicPage) => ({
    url: canonicalUrl(page.path, map, fallbackOrigin),
    changeFrequency: page.changeFrequency,
    priority: page.priority,
    ...(page.lastModified && DATE.test(page.lastModified) ? { lastModified: page.lastModified } : {}),
  });
  const entries = [...PUBLIC_PAGES.map(row), ...DOCS_HOMES.map(row)];
  for (const guide of guides) {
    entries.push({
      url: canonicalUrl(pagePath(guide), map, fallbackOrigin),
      changeFrequency: "monthly",
      priority: 0.5,
      // The date the guide was last checked against the product, which is when its words last changed.
      ...(DATE.test(guide.verifiedOn) ? { lastModified: guide.verifiedOn } : {}),
    });
  }
  // One row per address, the first kept.
  const seen = new Set<string>();
  return entries.filter((entry) => (seen.has(entry.url) ? false : (seen.add(entry.url), true)));
}
