import type { Metadata } from "next";

import { resolveLink, formatDay } from "@/components/docs/article";
import { ChangelogList, type ChangelogItem } from "@/components/docs/changelog-list";
import { docsOrigin, loadDocs } from "@/lib/docs/load";
import { appHref } from "@/components/docs/views";
import { updatesLink } from "@/lib/updates";

import { CHANGELOG } from "../../../../convex/lib/docs/changelog";
import { AREA_LABEL, CATEGORY_LABEL, entryRevision, newestFirst } from "../../../../convex/lib/docs/releaseNotes";
import { updateHref } from "../../../../convex/lib/docs/weeks";

export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  return { title: "Changelog", description: "What changed in Selestial, for people using it and for developers.", alternates: { canonical: `${docsOrigin()}/changelog` } };
}

/** Shipped changes only, newest first, each marked with who it's for. A guide that isn't published loses its link, never the note. */
export default async function ChangelogPage() {
  const pages = await loadDocs();
  const items: ChangelogItem[] = newestFirst(CHANGELOG).map((entry) => ({
    id: entry.id,
    revision: entryRevision(entry),
    date: entry.date,
    day: formatDay(entry.date),
    audience: entry.audience,
    category: entry.category ? { id: entry.category, label: CATEGORY_LABEL[entry.category] } : null,
    area: entry.area ? AREA_LABEL[entry.area] : null,
    title: entry.title,
    body: entry.body,
    who: entry.who ?? null,
    how: entry.steps?.length && entry.audience === "product" ? updatesLink(updateHref(entry)) : null,
    links: entry.links.flatMap((link) => {
      const to = resolveLink(link, pages);
      // A workspace page opens on the workspace's own host, as it does from every guide.
      return to ? [{ label: link.label, to: to.startsWith("/app") ? appHref(to) : to }] : [];
    }),
  }));
  return (
    <div className="mx-auto max-w-[760px] px-4 py-8 sm:px-8 sm:py-12">
      <header>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-strong">Changelog</h1>
        <p className="mt-3 text-[1.0625rem] leading-relaxed text-muted-foreground">What shipped, and when. Product changes and developer changes are marked apart; nothing upcoming is listed.</p>
      </header>
      <ChangelogList items={items} />
    </div>
  );
}
