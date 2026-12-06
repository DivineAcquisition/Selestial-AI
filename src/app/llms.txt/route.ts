import { docsOrigin, loadDocs } from "@/lib/docs/load";

import { llmsIndex } from "../../../convex/lib/docs/catalog";

/** An index of the published documentation for AI tools, linking each page's Markdown copy. Published pages only. */
export const revalidate = 60;

export async function GET() {
  let pages;
  try {
    pages = await loadDocs();
  } catch {
    return new Response("The documentation is unavailable right now.\n", { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "retry-after": "60" } });
  }
  return new Response(llmsIndex(pages, docsOrigin()), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=60" } });
}
