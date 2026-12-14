import { unstable_rethrow } from "next/navigation";

import { docsOrigin, loadDocs } from "@/lib/docs/load";

import { toMarkdown } from "../../../convex/lib/docs/catalog";

/**
 * Every published documentation page in one Markdown file, for AI tools that read a whole site at once (the llms.txt
 * convention's companion file). Exactly the Markdown copies served at "<page>.md", in the docs' own order. An
 * unpublished page is never in it; if publication can't be read, this fails closed like every docs route.
 */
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
  const head = ["# Selestial documentation, in full", "", `> Every published guide for cleaning companies using Selestial and for developers. The index is at ${origin}/llms.txt; each page also has its own Markdown copy.`, ""].join("\n");
  const body = pages.map((page) => toMarkdown(page, origin).trim()).join("\n\n---\n\n");
  return new Response(`${head}\n${body}\n`, { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=60" } });
}
