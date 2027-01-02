"use client";

import { useEffect, useRef } from "react";

/** A strip of tabs that slides sideways keeps the one in use in sight, moving the strip and never the page. */
export function useInSight<T extends HTMLElement>(at: unknown) {
  const strip = useRef<T>(null);
  useEffect(() => {
    const row = strip.current;
    const on = row?.querySelector<HTMLElement>('[aria-pressed="true"], [aria-selected="true"], [aria-current="page"]');
    if (!row || !on || row.scrollWidth <= row.clientWidth) return;
    const [box, its] = [row.getBoundingClientRect(), on.getBoundingClientRect()];
    if (its.left < box.left) row.scrollLeft -= box.left - its.left + 12;
    else if (its.right > box.right) row.scrollLeft += its.right - box.right + 12;
  }, [at]);
  return strip;
}
