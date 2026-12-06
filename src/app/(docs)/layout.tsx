import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";

import { DocsShell } from "@/components/docs/shell";
import { apiSearchEntries, docsNav } from "@/components/docs/views";
import { loadDocs } from "@/lib/docs/load";

import { searchIndex } from "../../../convex/lib/docs/catalog";
import type { DocPage } from "../../../convex/lib/docs/model";

/**
 * The documentation (docs/docs-hub/00-architecture.md): readable without signing in, with no trackers, no consent
 * banner and no account data. Only published pages reach the navigation and the search index.
 */
export const metadata: Metadata = {
  title: { default: "Selestial Docs", template: "%s · Selestial Docs" },
  description: "How cleaning companies set up and work with Selestial, and what developers can connect to.",
};

export default async function DocsLayout({ children }: { children: React.ReactNode }) {
  // The page below throws if publication can't be read, and shows the error page; the frame stays empty instead.
  let pages: DocPage[] = [];
  try {
    pages = await loadDocs();
  } catch (error) {
    unstable_rethrow(error);
    pages = [];
  }
  return (
    <DocsShell nav={docsNav(pages)} index={[...apiSearchEntries(), ...searchIndex(pages)]}>
      {children}
    </DocsShell>
  );
}
