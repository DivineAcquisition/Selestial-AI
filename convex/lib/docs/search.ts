/**
 * Documentation search: ranking published pages for a query. Kept apart from the catalog so the search box in the
 * browser loads only this, never the pages it isn't showing.
 */
import type { DocAudience } from "./model";

/** The words a page is found by. Only published pages are ever indexed (the caller passes resolvePublished's). */
export type SearchEntry = { id: string; audience: DocAudience; title: string; summary: string; path: string; collection: string; text: string };

const lower = (text: string) => text.toLowerCase();
const STOP = new Set(["a", "an", "and", "the", "to", "of", "in", "on", "for", "my", "i", "is", "it", "how", "do", "does", "can", "what", "why", "with", "me", "we", "you", "your", "be"]);

export function terms(query: string): string[] {
  return [...new Set(lower(query).split(/[^a-z0-9]+/).filter((term) => term.length > 1 && !STOP.has(term)))];
}

/** Ranks published pages for a query: title first, then summary, then everything else. Pure, for the search box and tests. */
export function searchPages(index: SearchEntry[], query: string, audience?: DocAudience, limit = 8): SearchEntry[] {
  const words = terms(query);
  if (!words.length) return [];
  return index
    .filter((entry) => !audience || entry.audience === audience)
    .map((entry) => {
      const title = lower(entry.title);
      const summary = lower(entry.summary);
      const text = lower(entry.text);
      let score = 0;
      let matched = 0;
      for (const word of words) {
        const hit = (title.includes(word) ? 6 : 0) + (summary.includes(word) ? 3 : 0) + (text.includes(word) ? 1 : 0);
        if (hit) matched += 1;
        score += hit;
      }
      // Every word should appear somewhere; a page that matches only some ranks below one that matches all.
      return { entry, score: matched === words.length ? score * 2 : score };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((row) => row.entry);
}
