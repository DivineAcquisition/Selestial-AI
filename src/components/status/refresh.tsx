"use client";

import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

const nothing = () => () => undefined;

/** A time in the reader's own zone. The server doesn't know it, so it is filled in once the page is theirs. */
export function LocalTime({ at, day = false }: { at: number; day?: boolean }) {
  const words = useSyncExternalStore(nothing, () => new Date(at).toLocaleString([], { ...(day ? { month: "short", day: "numeric" } : {}), hour: "numeric", minute: "2-digit" }), () => "");
  return <time dateTime={new Date(at).toISOString()}>{words}</time>;
}

/** Asks for the page again every minute while someone is looking at it. */
export function KeepFresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && router.refresh(), 60_000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
