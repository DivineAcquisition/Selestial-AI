"use client";

import { useEffect, useRef } from "react";
import { useCalm } from "./preferences";

// Compare stable IDs. New records, disappearing records and unchanged stages are not transitions.
export function destinations(
  previous: Map<string, string>,
  current: Map<string, string>,
) {
  const changed = new Set<string>();
  for (const [id, value] of current) {
    if (previous.has(id) && previous.get(id) !== value) changed.add(value);
  }
  return changed;
}

export function newActivity(
  previous: Map<string, string>,
  current: Map<string, string>,
) {
  const latest = Math.max(0, ...Array.from(previous.values(), Number));
  return new Set(
    [...current]
      .filter(([id, at]) => !previous.has(id) && Number(at) > latest)
      .slice(0, 3)
      .map(([id]) => id),
  );
}

// Only decorate existing elements. No business state or focus changes on animation completion.
export function useHighlights(
  current: Map<string, string>,
  compare = destinations,
) {
  const list = useRef<HTMLOListElement>(null);
  const last = useRef<Map<string, string> | null>(null);
  const calm = useCalm();
  useEffect(() => {
    const previous = last.current;
    last.current = current;
    if (!previous || calm || document.hidden || !list.current) return;
    const keys = compare(previous, current);
    if (!keys.size) return;
    for (const item of list.current.querySelectorAll<HTMLElement>(
      "[data-highlight]",
    )) {
      if (!keys.has(item.dataset.highlight!)) continue;
      item.animate?.(
        [
          { backgroundColor: "rgba(104,56,239,.16)" },
          { backgroundColor: getComputedStyle(item).backgroundColor },
        ],
        {
          duration: 700,
          easing: "ease-out",
        },
      );
    }
  }, [current, calm, compare]);
  return list;
}
