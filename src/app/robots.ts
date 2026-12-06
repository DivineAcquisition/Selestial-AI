import type { MetadataRoute } from "next";
import { headers } from "next/headers";

import { presenterDemoBuild } from "@/lib/app/presenter-demo";
import { hostMap, indexable, publicOrigin } from "@/lib/hosts";

/** Crawler rules for the host being asked. Only the public site is indexed (src/lib/hosts.ts). */
export default async function robots(): Promise<MetadataRoute.Robots> {
  // The presenter demo is private: nothing on it is for search engines (src/lib/app/presenter-demo.ts).
  if (presenterDemoBuild()) return { rules: { userAgent: "*", disallow: "/" } };
  const map = hostMap(process.env);
  const host = (await headers()).get("host") ?? "";
  if (!indexable(host, map)) return { rules: { userAgent: "*", disallow: "/" } };
  // Every indexable host, the docs host included, names the one sitemap; it lists the guides at the docs address.
  const origin = publicOrigin(map);
  return { rules: { userAgent: "*", allow: "/", disallow: ["/app", "/staff", "/login", "/signup", "/auth", "/forgot-password", "/reset-password", "/invite", "/c"] }, ...(origin ? { sitemap: `${origin}/sitemap.xml` } : {}) };
}
