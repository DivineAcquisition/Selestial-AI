/**
 * Landing-page interactions, sent only to analytics tools the visitor's consent already loaded (the same path as
 * src/lib/demo/analytics.ts). These are interactions, never conversions: a CTA click, the video playing or the
 * calendar appearing is not a booking. A confirmed booking is decided on the server from the calendar provider's
 * own record (Meta "Schedule"), and a purchase only from billing ("Purchase"). No names, emails or ids.
 */
export type AcquisitionEvent = "acquisition_cta_clicked" | "acquisition_vsl_started" | "acquisition_vsl_completed" | "acquisition_calendar_shown" | "acquisition_precall_viewed";

type Win = Window & { va?: (...args: unknown[]) => void; gtag?: (...args: unknown[]) => void };

const sent = new Set<string>();

export function trackAcquisition(event: AcquisitionEvent, detail?: Record<string, string>, once = true) {
  if (typeof window === "undefined") return;
  const data = detail ? Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, String(v).replace(/[^a-z0-9_-]/gi, "").slice(0, 32)])) : undefined;
  const key = `${event}:${JSON.stringify(data ?? {})}`;
  if (once && sent.has(key)) return;
  sent.add(key);
  const win = window as Win;
  try {
    win.va?.("event", { name: event, ...(data ? { data } : {}) });
    win.gtag?.("event", event, data ?? {});
  } catch {
    // Analytics never breaks the page.
  }
}
