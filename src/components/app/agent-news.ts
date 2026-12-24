"use client";

/**
 * What the team dock may say out loud: something an agent did while this person was here, that has words and a record
 * to open. It is read from the company's own activity (convex/details.ts), never made up, and it is said once.
 *
 * What it stays quiet about, on purpose: whatever was already there when the page opened, whatever happened while the
 * connection was down or the tab was hidden (it is in the activity list when they return), older lines that appear
 * because a longer list was asked for, and agents outside this company's plan. Switching company starts over, because
 * the workspace remounts (gate.tsx keys it by company).
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type { Described, EventRef } from "../../../convex/lib/eventWords";

export type NewsItem = Described & { ref: EventRef };
export type Seen = { ids: ReadonlySet<string>; latest: number };

/** Everything in `events` counts as seen from now on. */
export function seenAfter(seen: Seen | null, events: readonly Described[]): Seen {
  const ids = new Set(seen?.ids ?? []);
  for (const event of events) ids.add(event.id);
  return { ids, latest: Math.max(seen?.latest ?? 0, 0, ...events.map((event) => event.at)) };
}

/** The events worth saying, newest first. The first look at a list (`seen` null) has none. */
export function freshNews(seen: Seen | null, events: readonly Described[], includes: (agent: string) => boolean): NewsItem[] {
  if (!seen) return [];
  return events.filter((event): event is NewsItem => !seen.ids.has(event.id) && event.at >= seen.latest && event.described && event.ref !== null && event.actor.agent !== null && includes(event.actor.agent)).sort((a, b) => b.at - a.at);
}

/** How long a line stays up on its own. It waits while a pointer or the keyboard is on it, and stays in the list after. */
export const NEWS_MS = 12_000;

/**
 * The news to show now: the newest line, and how many more came with it. Several at once are one notice, not a stack.
 * `quiet` says there is a reason not to show any (the console or a chat is open, the screen is being recorded): what
 * arrives meanwhile is seen, not saved up.
 */
export function useAgentNews({ events, live, quiet, includes }: { events: Described[] | undefined; live: boolean; quiet: boolean; includes: (agent: string) => boolean }) {
  const seen = useRef<Seen | null>(null);
  const [items, setItems] = useState<NewsItem[]>([]);
  const [held, setHeld] = useState(false);
  const latest = useRef(includes);
  useEffect(() => {
    latest.current = includes;
  });

  const dropped = useRef(false);
  useEffect(() => {
    if (!live) dropped.current = true;
    else if (dropped.current) {
      // Back from a dropped connection: what happened meanwhile is a backlog, not news. Only what comes after counts.
      dropped.current = false;
      seen.current = { ids: seen.current?.ids ?? new Set(), latest: Date.now() };
    }
  }, [live]);

  useEffect(() => {
    if (!events || !live) return;
    const fresh = document.hidden || quiet ? [] : freshNews(seen.current, events, latest.current);
    seen.current = seenAfter(seen.current, events);
    if (fresh.length) setItems((shown) => [...fresh, ...shown]);
  }, [events, live, quiet]);

  const clear = useCallback(() => {
    setItems([]);
    setHeld(false);
  }, []);
  // Opening the console or a chat puts the line away; it is the first row of the list by then.
  if (quiet && items.length) setItems([]);

  useEffect(() => {
    if (!items.length || held) return;
    const timer = window.setTimeout(() => setItems([]), NEWS_MS);
    return () => window.clearTimeout(timer);
  }, [items, held]);

  return { lead: items[0] ?? null, more: Math.max(0, items.length - 1), clear, hold: setHeld };
}
