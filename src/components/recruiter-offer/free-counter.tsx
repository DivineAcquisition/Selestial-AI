"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import type { PublicFreePlaces } from "../../../convex/recruiterOffer";

const REFRESH_MS = 30_000;

const Places = createContext<PublicFreePlaces | null>(null);

/** One live count for the whole page: the server's number first, then re-read every 30 seconds while the page is visible. */
export function FreePlacesProvider({ initial, children }: { initial: PublicFreePlaces | null; children: ReactNode }) {
  const [places, setPlaces] = useState(initial);
  const shown = initial !== null;
  useEffect(() => {
    if (!shown) return;
    let stopped = false;
    async function refresh() {
      if (document.visibilityState === "hidden") return;
      try {
        const response = await fetch("/api/recruiter/status", { cache: "no-store" });
        const next = response.ok ? ((await response.json()) as PublicFreePlaces | null) : null;
        if (next && !stopped) setPlaces(next);
      } catch {
        // Keep the last real count.
      }
    }
    void refresh();
    const poll = setInterval(() => void refresh(), REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      clearInterval(poll);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [shown]);
  return <Places.Provider value={places}>{children}</Places.Provider>;
}

function wordsFor({ places, used }: PublicFreePlaces): string {
  const left = Math.max(0, places - used);
  return left === 0 ? `All ${places} free spots are taken` : `${left} of ${places} free spots left`;
}

/** "9 of 15 free spots left", or null when the count isn't known. */
export function useFreeWords(): string | null {
  const places = useContext(Places);
  return places ? wordsFor(places) : null;
}

/** The live free access counter: the words, and one mark per place, filled once taken. */
export function FreeCounter({ className }: { className?: string }) {
  const places = useContext(Places);
  if (!places) return null;
  const full = places.used >= places.places;
  return (
    <div data-free-counter className={cn("rounded-2xl border border-[#e2d9ff] bg-white px-4 py-3 text-left", className)}>
      <div className="flex items-center justify-between gap-3">
        <p role="status" className="text-sm font-semibold text-strong tabular-nums">
          {wordsFor(places)}
        </p>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold tracking-[0.1em] text-[#5126c7] uppercase">
          <span aria-hidden className={cn("size-1.5 rounded-full bg-[#6838ef]", !full && "animate-pulse motion-reduce:animate-none")} />
          Live
        </span>
      </div>
      <div aria-hidden className="mt-2.5 flex gap-1">
        {Array.from({ length: places.places }, (_, i) => (
          <span key={i} className={cn("h-1.5 flex-1 rounded-full", i < places.used ? "bg-[#6838ef]" : "bg-[#e2d9ff]")} />
        ))}
      </div>
      {full ? <p className="mt-2 text-xs text-muted-foreground">You can still start Recruiter on a paid plan.</p> : null}
    </div>
  );
}
