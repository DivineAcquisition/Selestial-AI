import { unstable_rethrow } from "next/navigation";

import { docsOrigin, loadDocs } from "@/lib/docs/load";

import { llmsIndex } from "../../../convex/lib/docs/catalog";

/** An index of the published documentation for AI tools, linking each page's Markdown copy. Published pages only. */
export const revalidate = 60;

export async function GET() {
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
  return new Response(`${llmsIndex(pages, origin)}\n${api}`, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=60" } });
}
