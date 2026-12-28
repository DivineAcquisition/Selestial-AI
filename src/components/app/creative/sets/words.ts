/** The words a set says about itself, worked out from what the server answered. Pure, so they are tested without a screen. */
import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../../../convex/_generated/api";
import { FORMAT_WORDS } from "../../../../../convex/lib/creative/spec";

export type SetData = FunctionReturnType<typeof api.creativeSets.get>;
export type SetItem = SetData["items"][number];
export type Quote = NonNullable<SetData["quote"]>;

export const n = (value: number) => value.toLocaleString("en-US");
export const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`;

/** The price in four short lines, every number from the quote. */
export function quoteWords(quote: Quote): string[] {
  const lines = [`Create ${plural(quote.ads, "ad")} · ${quote.credits ? `Up to ${plural(quote.credits, "credit")}` : "No credits"}`];
  const parts = [quote.reused ? `${quote.reused === quote.ads ? "All" : n(quote.reused)} use pictures you already have.` : null, quote.newClips ? `${plural(quote.newClips, "new clip")} will be made.` : null, quote.newPictures ? `${plural(quote.newPictures, "new picture")} will be made.` : null].filter(Boolean);
  if (parts.length) lines.push(parts.join(" "));
  if (quote.balance.after !== null && !quote.short) lines.push(`You’ll have at least ${plural(quote.balance.after, "credit")} left. Nothing will be published.`);
  else lines.push("Nothing will be published.");
  return lines;
}

/** Why the set can't be approved as it stands, and what would change that. Null when it can. */
export function approvalProblem(quote: Quote): { words: string; fix: "buy" | "ask" | "smaller" | "wait" | "fix" | null } | null {
  if (quote.state === "checking") return { words: "Checking the price…", fix: null };
  if (quote.state === "expired") return { words: "This price has expired. Check it again.", fix: null };
  if (!quote.ads) return { words: "None of these can be made yet. Fix what each one needs, or take it out.", fix: "fix" };
  if (quote.allowance.capped) {
    const { needClips, clips, needPictures, pictures, resetsAt } = quote.allowance;
    const over = needClips > clips.left ? `${plural(needClips, "new clip")}, and ${clips.left ? `only ${n(clips.left)} of this month’s ${n(clips.limit)} are` : `none of this month’s ${n(clips.limit)} is`} left` : `${plural(needPictures, "new picture")}, and only ${n(pictures.left)} of this month’s ${n(pictures.limit)} are left`;
    return { words: `This set needs ${over}. More open up on ${new Date(resetsAt).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}. Buying credits doesn’t change this limit.`, fix: "smaller" };
  }
  if (quote.short) return { words: `You’re ${plural(quote.short, "credit")} short.`, fix: quote.canBuy ? "buy" : "ask" };
  return null;
}

export const STATE_WORDS: Record<SetItem["state"], string> = { planned: "Planned", authorizing: "Holding credits", making: "Being made", rendering: "Putting it together", delivered: "Ready", failed: "Didn’t finish", canceled: "Stopped" };

/** The set in a sentence, for its headline. */
export function headline(set: Pick<SetData, "items" | "state">): string {
  const items = set.items.filter((item) => !item.removed);
  const ready = items.filter((item) => item.version > 0).length;
  const making = items.filter((item) => item.state === "making" || item.state === "rendering" || item.state === "authorizing").length;
  if (set.state === "authorizing") return "Holding your credits.";
  if (making) return `${ready} of ${items.length} ready.`;
  if (ready && ready === items.length) return `${plural(ready, "ad")} ready.`;
  if (ready) return `${ready} of ${items.length} ready.`;
  return items.length ? `${plural(items.length, "ad")}, planned for you.` : "No ads in this set.";
}

/** What a set holds, by kind: "4 picture ads, 3 narrated reels". */
export function mixWords(items: readonly Pick<SetItem, "format" | "removed">[]): string {
  const counts = new Map<SetItem["format"], number>();
  for (const item of items) if (!item.removed) counts.set(item.format, (counts.get(item.format) ?? 0) + 1);
  return [...counts].map(([format, count]) => (count === 1 ? `1 ${FORMAT_WORDS[format].label.toLowerCase()}` : `${count} ${FORMAT_WORDS[format].plural}`)).join(", ");
}

/** A draft kept in this browser until it is saved, so leaving the page or losing the connection loses nothing. */
const KEY = (itemId: string) => `selestial:ad-draft:${itemId}`;
export function keepDraft(itemId: string, revision: number, content: unknown) {
  try {
    window.localStorage.setItem(KEY(itemId), JSON.stringify({ revision, content }));
  } catch {
    // A full or blocked store: the edit still lives on the page.
  }
}
export function readDraft<T>(itemId: string, revision: number): T | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEY(itemId)) ?? "null") as { revision: number; content: T } | null;
    return kept?.revision === revision ? kept.content : null;
  } catch {
    return null;
  }
}
export function dropDraft(itemId: string) {
  try {
    window.localStorage.removeItem(KEY(itemId));
  } catch {
    // Nothing was kept.
  }
}
