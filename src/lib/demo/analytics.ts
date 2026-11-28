/**
 * Demo confirmation and Recruiter checkout events, sent only to analytics tools the visitor's consent already
 * loaded (src/components/consent/trackers.tsx; tracking runs only where src/lib/consent/pages.ts allows, and
 * tools are told the path only, never the fragment that holds the confirmation key). Events carry a name and
 * short fixed words: never a name, email, booking id, key, meeting link or applicant detail.
 */
export type DemoEvent =
  | "demo_confirmation_viewed"
  | "demo_video_started"
  | "demo_video_completed"
  | "recruiter_offer_selected"
  | "recruiter_checkout_started"
  | "recruiter_purchase_verified"
  | "recruiter_onboarding_started"
  | "recruiter_onboarding_completed"
  | "demo_prep_answer_saved";

type Win = Window & { va?: (...args: unknown[]) => void; gtag?: (...args: unknown[]) => void };

export function trackDemo(event: DemoEvent, detail?: Record<string, string>) {
  if (typeof window === "undefined") return;
  const win = window as Win;
  const data = detail ? Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, String(v).replace(/[^a-z0-9-]/gi, "").slice(0, 32)])) : undefined;
  try {
    win.va?.("event", { name: event, ...(data ? { data } : {}) });
    win.gtag?.("event", event, data ?? {});
  } catch {
    // Analytics never breaks the page.
  }
}

/** Sends an event once per browser for a given subject (a purchase), so a refresh never counts it twice. */
export function trackOnce(event: DemoEvent, subject: string, detail?: Record<string, string>) {
  if (typeof window === "undefined") return;
  const key = `selestial.tracked.${event}.${subject.replace(/[^a-z0-9-]/gi, "").slice(0, 40)}`;
  try {
    if (window.localStorage.getItem(key)) return;
    window.localStorage.setItem(key, "1");
  } catch {
    return;
  }
  trackDemo(event, detail);
}
