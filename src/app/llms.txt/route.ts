import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";

import { SITE_ORIGIN } from "@/lib/constants";
import { docsOrigin, loadDocs } from "@/lib/docs/load";
import { hostMap, roleOfHost } from "@/lib/hosts";
import { loadSale } from "@/lib/pricing/load";
import { siteLlmsTxt } from "@/lib/seo/llms";

import { llmsIndex } from "../../../convex/lib/docs/catalog";

/**
 * The llms.txt convention's file, one per host (src/lib/hosts.ts):
 *  - the public site (and any host before the docs host is set): who Selestial is, its agents and their availability,
 *    pricing and the authoritative pages (src/lib/seo/llms.ts);
 *  - the docs host: an index of the published documentation, linking each page's Markdown copy. Published pages only.
 */
export const revalidate = 60;

const TEXT = { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300, s-maxage=300" };

export async function GET() {
  const map = hostMap(process.env);
  const host = (await headers()).get("host") ?? "";
  if (!map.docs || roleOfHost(host, map) !== "docs") return new Response(siteLlmsTxt(map, SITE_ORIGIN, await loadSale()), { headers: TEXT });
  let pages;
  try {
    pages = await loadDocs();
  } catch (error) {
    unstable_rethrow(error);
    return new Response("The documentation is unavailable right now.\n", { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "retry-after": "60" } });
  }
  const origin = docsOrigin();
  // The Selestial API reference isn't a docs page: it is generated from the API's contract, with its OpenAPI document.
  const api = ["## Selestial API", "", `- [Selestial API reference](${origin}/developers): invite-only v1. Send inquiries and applications, read their status, receive signed webhooks.`, `- [OpenAPI 3.1 document](${origin}/developers/openapi.json)`, ""].join("\n");
  const site = map.public ? ["## About Selestial", "", `- [Selestial](${map.public}/llms.txt): what Selestial is, its agents, pricing and public pages.`, `- [Every published guide in one file](${origin}/llms-full.txt)`, ""].join("\n") : "";
  return new Response(`${llmsIndex(pages, origin)}\n${api}${site ? `\n${site}` : ""}`, { headers: { ...TEXT, "cache-control": "public, max-age=60, s-maxage=60" } });
}
