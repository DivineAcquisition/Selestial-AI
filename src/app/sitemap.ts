import type { MetadataRoute } from "next";
import { unstable_rethrow } from "next/navigation";

import { SITE_ORIGIN } from "@/lib/constants";
import { loadDocs } from "@/lib/docs/load";
import { hostMap } from "@/lib/hosts";
import { sitemapEntries } from "@/lib/seo/sitemap";

import type { DocPage } from "../../convex/lib/docs/model";

/**
 * Every public, indexable page at its canonical address (src/lib/seo/public-pages.ts), and every published guide at
 * the docs address. The workspace, link pages, campaign pages kept out of search and unpublished guides are never
 * listed. If the published guide list can't be read, the guides are left out rather than guessed.
 */
export const revalidate = 300;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  let guides: DocPage[] = [];
  try {
    guides = await loadDocs();
  } catch (error) {
    unstable_rethrow(error);
    guides = [];
  }
  return sitemapEntries(hostMap(process.env), SITE_ORIGIN, guides);
}
