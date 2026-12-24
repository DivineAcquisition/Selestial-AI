"use client";

/**
 * The booking calendar on the main site's /book-a-call: Selestial's Cal.com scheduler (replaced iClosed December 9, 2026).
 * Cal.com's embed carries this page's utm_* parameters into the booking as metadata, sends the confirmation and reminders,
 * and after a booking the widget goes on to the pre-call page. Replaced the GoHighLevel calendar embed (docs/growth/02-ghl-cutover.md),
 * then iClosed.
 * If the calendar can't load (an ad blocker, no network), it says so with "Try again" and a plain link.
 */
import { CalWidget } from "@/components/campaign/cal-widget";
import { CAL_COM } from "@/lib/campaign/ai-team";
import { trackCalendarEngaged } from "@/lib/campaign/analytics";
import { BOOK_CALL_PAGE } from "@/lib/marketing/content";

export function BookCallCalendar() {
  return (
    <CalWidget
      username={CAL_COM.username}
      eventSlug={CAL_COM.eventSlug}
      height={CAL_COM.height}
      onEngaged={() => trackCalendarEngaged("cal")}
      renderStatus={(state, retry) =>
        state === "failed" ? (
          <div role="alert" className="grid place-items-center gap-2 px-4 py-16 text-center text-sm text-muted-foreground">
            <span>{BOOK_CALL_PAGE.fallback}</span>
            <span className="flex flex-wrap items-center justify-center gap-3">
              <button type="button" onClick={retry} className="inline-flex h-9 items-center rounded-lg border border-border bg-white px-3 font-medium text-strong hover:bg-[#f8f9fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
                Try again
              </button>
              <a href={CAL_COM.url} target="_blank" rel="noopener noreferrer" className="font-medium text-[#5126c7] underline-offset-4 hover:underline">
                {BOOK_CALL_PAGE.fallbackLink}
              </a>
            </span>
          </div>
        ) : (
          <p role="status" className="grid place-items-center px-4 py-16 text-center text-sm text-muted-foreground">
            {BOOK_CALL_PAGE.loading}
          </p>
        )
      }
    />
  );
}
