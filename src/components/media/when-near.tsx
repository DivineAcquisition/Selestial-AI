"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/** Mounts its children (a player and its scripts) once the box is within a screen of the viewport. Holds the video's shape until then. */
export function WhenNear({ children, portrait = false }: { children: React.ReactNode; portrait?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true);
    }, { rootMargin: "100% 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);
  return (
    <div ref={box}>
      {near ? children : <div aria-hidden className={cn(portrait ? "aspect-[9/16]" : "aspect-video", "w-full rounded-2xl border border-border bg-[radial-gradient(120%_80%_at_30%_0%,#eee8ff_0%,#f8f9fc_70%)]")} />}
    </div>
  );
}
