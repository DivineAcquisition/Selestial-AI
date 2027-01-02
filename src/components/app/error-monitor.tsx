"use client";

import { useEffect } from "react";

import { startMonitor } from "@/lib/monitor";
import { linkArea } from "@/lib/monitor/links";

/** Starts error tracking in the workspace (/app). Public, booking, applicant, sign-in and staff pages never start it. */
export function ErrorMonitor() {
  useEffect(() => startMonitor(), []);
  return null;
}

/** The same for a page opened by a private link, on the four kinds that report (lib/monitor/links.ts) and no other. */
export function LinkMonitor() {
  useEffect(() => {
    const area = linkArea(window.location.pathname);
    if (area) startMonitor(area);
  }, []);
  return null;
}
