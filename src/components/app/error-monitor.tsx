"use client";

import { useEffect } from "react";

import { startMonitor } from "@/lib/monitor";

/** Starts error tracking in the workspace (/app). Public, booking, applicant, sign-in, staff and cleaners' own pages never start it. */
export function ErrorMonitor() {
  useEffect(() => startMonitor(), []);
  return null;
}
