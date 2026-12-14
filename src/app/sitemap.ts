import type { MetadataRoute } from "next";
import { unstable_rethrow } from "next/navigation";

import { SITE_ORIGIN } from "@/lib/constants";
import { docsOrigin, loadDocs } from "@/lib/docs/load";
import { hostMap, publicOrigin } from "@/lib/hosts";
import { AGENT_PAGE_IDS, agentPagePath } from "@/lib/marketing/agent-pages";
import { BOOK_CALL_PATH } from "@/lib/marketing/content";
import { INTEGRATIONS_PATH } from "@/lib/marketing/integrations-page";
import { PRICING_PATH } from "@/lib/pricing/paths";

import { pagePath } from "../../convex/lib/docs/catalog";
import type { DocPage } from "../../convex/lib/docs/model";

/**
 * The public pages, always at the public site's address, and the published documentation at the docs address. The
 * workspace and link pages are never listed, and neither is a guide that isn't published.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = publicOrigin(hostMap(process.env)) ?? SITE_ORIGIN;
  const docs = docsOrigin();
  let guides: DocPage[] = [];
  try {
    guides = await loadDocs();
  } catch (error) {
    unstable_rethrow(error);
    guides = [];
  }
  return [
    { url: `${origin}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${origin}${PRICING_PATH}`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${origin}${BOOK_CALL_PATH}`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${origin}/agents`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${origin}${INTEGRATIONS_PATH}`, changeFrequency: "monthly", priority: 0.7 },
    ...AGENT_PAGE_IDS.map((id) => ({ url: `${origin}${agentPagePath(id)}`, changeFrequency: "monthly" as const, priority: 0.7 })),
    ...["/security", "/security/subprocessors", "/security/report", "/security/review", "/privacy", "/privacy/requests", "/terms", "/eula", "/cookies", "/messaging", "/sms-opt-in"].map((path) => ({ url: `${origin}${path}`, changeFrequency: "monthly" as const, priority: 0.4 })),
    ...["/using-selestial", "/developers", "/walkthroughs", "/changelog"].map((path) => ({ url: `${docs}${path}`, changeFrequency: "weekly" as const, priority: 0.6 })),
    ...guides.map((page) => ({ url: `${docs}${pagePath(page)}`, lastModified: page.verifiedOn, changeFrequency: "monthly" as const, priority: 0.5 })),
  ];
}
