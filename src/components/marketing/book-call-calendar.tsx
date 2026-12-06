"use client";

/**
 * The booking calendar on the main site's /book-a-call: Selestial's iClosed scheduler, the same one the access
 * host's /ai-team uses (ICLOSED in src/lib/campaign/ai-team.ts), mounted through IclosedWidget. iClosed's widget.js
 * carries this page's utm_* parameters and address into the booking, sends the confirmation and reminders, and
 * after a booking opens the one pre-call page. Replaced the GoHighLevel calendar embed (docs/growth/02-ghl-cutover.md).
 * If the calendar can't load (an ad blocker, no network), it says so with "Try again" and a plain link.
 */
import { IclosedWidget } from "@/components/campaign/iclosed-widget";
import { ICLOSED } from "@/lib/campaign/ai-team";
import { BOOK_CALL_PAGE } from "@/lib/marketing/content";

export function BookCallCalendar() {
  return (
    <IclosedWidget
      kind="scheduler"
      dataUrl={ICLOSED.scheduler.dataUrl}
      title="Book a call with Selestial"
      height={ICLOSED.scheduler.height}
      renderStatus={(state, retry) =>
        state === "failed" ? (
          <div role="alert" className="grid place-items-center gap-2 px-4 py-16 text-center text-sm text-muted-foreground">
            <span>{BOOK_CALL_PAGE.fallback}</span>
            <span className="flex flex-wrap items-center justify-center gap-3">
              <button type="button" onClick={retry} className="inline-flex h-9 items-center rounded-lg border border-border bg-white px-3 font-medium text-strong hover:bg-[#f8f9fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
                Try again
              </button>
              <a href={ICLOSED.scheduler.dataUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-[#5126c7] underline-offset-4 hover:underline">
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
