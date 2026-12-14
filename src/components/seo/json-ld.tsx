import { jsonLd } from "@/lib/seo/structured-data";

/**
 * Structured data for one page (src/lib/seo/structured-data.ts), in the HTML the server sends, so crawlers read it
 * without running scripts. `<` is escaped, so no text in it can close the tag.
 */
export function JsonLd({ graph }: { graph: Record<string, unknown>[] }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(graph) }} />;
}
