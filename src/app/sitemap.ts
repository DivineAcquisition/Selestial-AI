import type { MetadataRoute } from "next";

import { SITE_ORIGIN } from "@/lib/constants";
import { hostMap, publicOrigin } from "@/lib/hosts";
import { AGENT_PAGE_IDS, agentPagePath } from "@/lib/marketing/agent-pages";
import { BOOK_CALL_PATH } from "@/lib/marketing/content";
import { INTEGRATIONS_PATH } from "@/lib/marketing/integrations-page";

/** The public pages, always at the public site's address. The workspace and link pages are never listed. */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = publicOrigin(hostMap(process.env)) ?? SITE_ORIGIN;
  return [
    { url: `${origin}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${origin}${BOOK_CALL_PATH}`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${origin}/agents`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${origin}${INTEGRATIONS_PATH}`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${origin}/developers`, changeFrequency: "monthly", priority: 0.5 },
    ...AGENT_PAGE_IDS.map((id) => ({ url: `${origin}${agentPagePath(id)}`, changeFrequency: "monthly" as const, priority: 0.7 })),
    ...["/security", "/security/subprocessors", "/security/report", "/security/review", "/privacy", "/privacy/requests", "/terms", "/eula", "/cookies", "/messaging", "/sms-opt-in"].map((path) => ({ url: `${origin}${path}`, changeFrequency: "monthly" as const, priority: 0.4 })),
  ];
}
