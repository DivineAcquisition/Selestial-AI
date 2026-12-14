import type { MetadataRoute } from "next";
import { headers } from "next/headers";

import { presenterDemoBuild } from "@/lib/app/presenter-demo";
import { robotsFor } from "@/lib/seo/crawlers";

/**
 * Crawler rules for the host being asked (src/lib/seo/crawlers.ts). Only the public site, the docs, the access host and
 * the partners host are offered to crawlers, and only on production; every other host and every preview says
 * "Disallow: /".
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get("host") ?? "";
  return robotsFor({ host, env: process.env, presenterDemo: presenterDemoBuild() });
}
