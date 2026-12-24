"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * A still: a product screen drawn as a picture inside another page (the homepage's phones). The screen's own
 * landmarks and headings would join that page's outline, so the few shared frames that draw them (the link
 * pages' Page and Card, the applicant pages' frame, the booking surface) read this and draw plain elements
 * instead. Off by default: every real page renders exactly as it always has.
 */
const StillContext = createContext(false);

export function Still({ children }: { children: ReactNode }) {
  return <StillContext.Provider value>{children}</StillContext.Provider>;
}

/** True inside a still. */
export function useStill(): boolean {
  return useContext(StillContext);
}
