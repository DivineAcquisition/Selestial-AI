import "server-only";

import { resolveLink } from "@/components/docs/article";
import type { UpdateWeek } from "@/components/updates/week";
import { loadDocs } from "@/lib/docs/load";
import { updatesLink } from "@/lib/updates";

import { CHANGELOG } from "../../convex/lib/docs/changelog";
import { AREA_LABEL, CATEGORY_LABEL, entryRevision } from "../../convex/lib/docs/releaseNotes";
import { weekSummary, weeksOf } from "../../convex/lib/docs/weeks";

/** Every week with an update, as the pages show it. A guide that isn't published loses its link, never the note. */
export async function loadWeeks(): Promise<UpdateWeek[]> {
  const pages = await loadDocs();
  return weeksOf(CHANGELOG).map((week) => ({
    week: week.week,
    words: week.words,
    summary: weekSummary(week),
    items: week.entries.map((entry) => ({
      id: entry.id,
      revision: entryRevision(entry),
      date: entry.date,
      category: entry.category ? { id: entry.category, label: CATEGORY_LABEL[entry.category] } : null,
      area: entry.area ? AREA_LABEL[entry.area] : null,
      title: entry.title,
      body: entry.body,
      steps: entry.steps ?? [],
      who: entry.who ?? null,
      links: entry.links.flatMap((link) => {
        const to = resolveLink(link, pages);
        return to ? [{ label: link.label, to: updatesLink(to) }] : [];
      }),
    })),
  }));
}
