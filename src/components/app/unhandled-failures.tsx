"use client";

/**
 * Failures nothing on the screen caught: an exception thrown outside rendering, or a promise nobody awaited
 * (section 32). Reported through the same path as a screen's quiet failures (src/lib/app/report-failure.ts): kind,
 * area and route only, never the error's words; once per failure per five minutes per tab, and 20 reports per
 * person per ten minutes on the server. Harmless browser noise is never sent: scripts from another origin
 * (extensions, embeds), the browser's own ResizeObserver notices, and anything that isn't an Error.
 */
import { useEffect } from "react";

import { useReportFailure } from "@/lib/app/report-failure";

export const NOISE = /ResizeObserver loop|Script error\.?$|^cancel(l)?ed$|AbortError/i;

/** Whether a window "error" event is worth reporting. Pure, for tests. */
export function worthReporting(event: { error?: unknown; message?: string; filename?: string }, origin: string): boolean {
  if (!(event.error instanceof Error)) return false;
  if (event.filename && !event.filename.startsWith(origin)) return false;
  return !NOISE.test(event.message ?? event.error.message);
}

export function UnhandledFailures() {
  const report = useReportFailure();
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      if (worthReporting(event, window.location.origin)) report(event.error, "app.unhandled");
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason: unknown = event.reason;
      if (reason instanceof Error && !NOISE.test(reason.name) && !NOISE.test(reason.message)) report(reason, "app.unhandled");
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [report]);
  return null;
}
