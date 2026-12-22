/**
 * Measurement for /ai-team and for confirmed bookings (docs/marketing/ai-team-campaign.md). Everything goes only
 * to tools the visitor's consent already loaded (src/components/consent/trackers.tsx): calling these with no tool
 * loaded does nothing. Events carry fixed words only, never a name, email, phone, answer or booking id.
 *
 *   landing view          PageView + ViewContent(platform), sent by Trackers on /ai-team
 *   CTA click             ai_team_cta_clicked { position, watched }   analytics only, never a conversion
 *   holiday trial click   ai_team_trial_clicked { position }          analytics only; the trial itself is counted
 *                         on the server (StartTrial, convex/acquisition.ts) once Autumn shows it running
 *   calendar shown        ai_team_calendar_shown { provider }          analytics only
 *   calendar failed       ai_team_calendar_failed { provider }         analytics only
 *   calendar engaged      calendar_engaged { provider, watched } + Meta custom "CalendarEngaged", once per page view, when
 *                         the visitor first moves into the calendar (focus enters its frame; nothing in the frame is
 *                         read). Engagement only: never Schedule, never a conversion.
 *   video                 ai_team_video_started / _completed { video }  from the page's two players: "film" under the
 *                         headline, "walkthrough" further down
 *   watch time            ai_team_video_progress { video, percent }    at 25, 50, 75 and 90% watched, once each
 *   `watched` is how much of the film this page load had played by then: none, started, 25, 50, 75 or 90.
 *   confirmed booking     Meta Pixel "Schedule" + booking_confirmed     ONLY from the pre-call page, once the
 *                         calendar's own webhook has confirmed the booking (api.demoBookings.view). A click, a
 *                         calendar load or answered questions never count. eventID = schedule_<opaque ref>, the
 *                         same for every visit, so a refresh, another tab or a later server copy is counted once.
 *
 * "Booking started" is not measured: neither iClosed's widget.js nor GoHighLevel's embed tells the page when a
 * visitor begins (we never read their frames), so no reliable signal exists.
 */
import type { WatchMark } from "@/lib/media/watch";
import { trackPixel, trackPixelCustom } from "@/lib/meta/pixel";

export type CampaignEvent = "ai_team_cta_clicked" | "ai_team_trial_clicked" | "ai_team_calendar_shown" | "ai_team_calendar_failed" | "calendar_engaged" | "ai_team_video_started" | "ai_team_video_progress" | "ai_team_video_completed" | "booking_confirmed";

type Win = Window & { va?: (...args: unknown[]) => void; gtag?: (...args: unknown[]) => void };

const clean = (detail?: Record<string, string>) => (detail ? Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, String(v).replace(/[^a-z0-9_-]/gi, "").slice(0, 32)])) : undefined);

export function trackCampaign(event: CampaignEvent, detail?: Record<string, string>) {
  if (typeof window === "undefined") return;
  const win = window as Win;
  const data = clean(detail);
  try {
    win.va?.("event", { name: event, ...(data ? { data } : {}) });
    win.gtag?.("event", event, data ?? {});
  } catch {
    // Measurement never breaks the page.
  }
}

let watched: "none" | "started" | `${WatchMark}` = "none";

/** The film was started, or passed a watch mark. Kept for this page load only, for the two events below. */
export function trackVideoWatched(step: "started" | WatchMark) {
  if (step === "started") {
    if (watched === "none") watched = "started";
    trackCampaign("ai_team_video_started", { video: "film" });
    return;
  }
  watched = `${step}`;
  trackCampaign("ai_team_video_progress", { video: "film", percent: watched });
}

/** A click on a booking button. */
export function trackBookingClick(position: string) {
  trackCampaign("ai_team_cta_clicked", { position, watched });
}

const COUNTED = "selestial.booking.counted.";

/** The same custom_data the server copy of Schedule carries (convex/metaConversions.ts customData). */
function scheduleData(provider: string) {
  return { content_name: "selestial_call", content_category: "sales_call", content_type: "product", content_ids: ["platform"], booking_provider: provider };
}

/**
 * A provider-confirmed booking, counted once per booking in this browser. Returns whether it was sent now.
 * Not marked as counted when the Pixel isn't loaded (no consent yet), so it can still count if the visitor
 * allows advertising on this page within the window.
 */
export function trackConfirmedBooking(input: { ref: string; provider: string }): boolean {
  if (typeof window === "undefined" || !/^[0-9a-f]{12,64}$/.test(input.ref)) return false;
  const key = `${COUNTED}${input.ref}`;
  try {
    if (window.localStorage.getItem(key)) return false;
  } catch {
    // Without storage the per-page-load guard in trackPixel still holds, and Meta deduplicates by event id.
  }
  const sent = trackPixel("Schedule", { once: input.ref, eventId: `schedule_${input.ref}`, data: scheduleData(input.provider) });
  if (!sent) return false;
  trackCampaign("booking_confirmed", { provider: input.provider });
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    // See above.
  }
  return true;
}

/** The visitor started using the booking calendar (CalWidget onEngaged). Once per page view; engagement, not a booking. */
export function trackCalendarEngaged(provider: string) {
  if (typeof window === "undefined") return;
  const page = window.location.pathname.replace(/[^A-Za-z0-9/_-]/g, "").slice(0, 60) || "/";
  trackCampaign("calendar_engaged", { provider, watched });
  trackPixelCustom("CalendarEngaged", { once: page, data: { content_name: "selestial_call", content_category: "sales_call", booking_provider: provider } });
}
