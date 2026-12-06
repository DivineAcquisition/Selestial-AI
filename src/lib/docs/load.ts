import "server-only";

import { ConvexHttpClient } from "convex/browser";
import { connection } from "next/server";
import { cache } from "react";

import { serverBackendUrl } from "@/lib/app/server-backend";
import { hostMap } from "@/lib/hosts";
import { SITE_ORIGIN } from "@/lib/constants";

import { api } from "../../../convex/_generated/api";
import { resolvePublished, releaseDefaults, searchIndex } from "../../../convex/lib/docs/catalog";
import type { DocPage } from "../../../convex/lib/docs/model";
import type { State } from "../../../convex/lib/tutorials/catalog";
import type { ContentRow } from "../../../convex/lib/tutorials/content";

/**
 * The published documentation, as the deployment says it is (docs/docs-hub/00-architecture.md).
 *
 * - With no backend configured (local development, a preview without one), the release's own defaults are shown.
 * - With one configured, its publication state decides. If it can't be reached, this throws instead of guessing:
 *   showing the release defaults could bring back a page staff withdrew. Pages are regenerated every minute
 *   (`revalidate` on each route), and a failed regeneration keeps the last good page, so an outage never shows an
 *   unpublished page and rarely shows an error. If it can't be reached while the site is being built, the page is
 *   rendered at request time instead (connection() below), so a release whose backend ships after its site still builds.
 */
export class DocsUnavailable extends Error {}

const TIMEOUT_MS = 5000;

export const loadDocs = cache(async (): Promise<DocPage[]> => {
  const url = serverBackendUrl();
  const now = Date.now();
  if (!url) return releaseDefaults(now);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const client = new ConvexHttpClient(url);
    const result = await Promise.race([
      client.query(api.docs.publication, {}),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), TIMEOUT_MS);
      }),
    ]);
    const states = new Map<string, State>(result.states.map((row) => [row.id, row.state]));
    // Only what the guide window needs from staff's edits: the published words and the review date.
    const contents = new Map<string, ContentRow>(
      result.edits.map((row) => [row.tutorialId, { tutorialId: row.tutorialId, base: row.base, reviewedOn: row.reviewedOn ?? undefined, live: row.live ? { ...row.live, by: "", at: 0 } : undefined } as unknown as ContentRow]),
    );
    return resolvePublished({ states, contents, now });
  } catch (error) {
    // While the site is built, the backend may not have this release's functions yet: on a production build
    // Convex pushes them only after the site builds (scripts/build.mjs). Then the page waits for a request
    // instead of failing the build or guessing. At request time this does nothing, and the error below stands.
    await connection();
    throw new DocsUnavailable(error instanceof Error ? error.message : "unreachable");
  } finally {
    clearTimeout(timer);
  }
});

export async function loadSearchIndex() {
  return searchIndex(await loadDocs());
}

/** Where the documentation lives, for canonical links, Markdown copies and llms.txt. */
export function docsOrigin(): string {
  const map = hostMap(process.env);
  return map.docs ?? map.public ?? SITE_ORIGIN;
}
