import { unstable_rethrow } from "next/navigation";

import { docsOrigin, loadDocs } from "@/lib/docs/load";

import { toMarkdown } from "../../../../../convex/lib/docs/catalog";

/**
 * The Markdown copy of a published page, served at "<page>.md" (src/proxy.ts rewrites it here). Exactly what the
 * page shows; an unpublished page is "not found" here as everywhere else.
 */
export const revalidate = 60;

export async function GET(_request: Request, { params }: { params: Promise<{ audience: string; slug: string }> }) {
  const { audience, slug } = await params;
  let pages;
  try {
    pages = await loadDocs();
  } catch (error) {
    unstable_rethrow(error);
    return new Response("The documentation is unavailable right now.\n", { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "retry-after": "60" } });
  }
  const page = pages.find((row) => row.audience === audience && row.slug === slug);
  if (!page) return new Response("Not found.\n", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new Response(toMarkdown(page, docsOrigin()), {
    headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=60" },
  });
}
