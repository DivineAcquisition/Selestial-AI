"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 39.99rem)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** Below Tailwind's `sm`: what floats beside the work on a desk is a sheet here. False on the server. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
