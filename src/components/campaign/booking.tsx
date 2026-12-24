"use client";

/**
 * The booking section straight after the hero (and its VSL) on the access host's root: what the working session covers and what to think about
 * beforehand on the left, the Cal.com calendar on the right (stacked below the xl breakpoint so the calendar never
 * gets cramped). Booking happens here; after a booking the page goes on to the pre-call page (cal-widget.tsx, afterBooking).
 * The campaign video now sits in the hero (src/components/campaign/vsl.tsx).
 *
 * Replaced iClosed with Cal.com December 9, 2026.
 */
import { useRef } from "react";

import { BOOKING, BOOKING_ANCHOR, CAL_COM, CALENDAR_ANCHOR } from "@/lib/campaign/ai-team";
import { trackCampaign, trackCalendarEngaged } from "@/lib/campaign/analytics";
import { cn } from "@/lib/utils";

import { afterBooking, CalWidget, type CalWidgetState } from "./cal-widget";

const tick = (
  <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0 text-[#6838ef]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
);

export function BookingSection() {
  const session = BOOKING.session;
  return (
    <section id={BOOKING_ANCHOR} aria-labelledby={`${BOOKING_ANCHOR}-title`} className="scroll-mt-20 px-4 py-16 sm:px-6 sm:py-24 lg:px-8">
      <div className="mx-auto grid max-w-[1240px] gap-6 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] xl:gap-10">
        <div className="xl:pt-4">
          <p className="text-xs font-semibold tracking-[0.16em] text-[#5126c7] uppercase">{session.eyebrow}</p>
          <h2 id={`${BOOKING_ANCHOR}-title`} className="mt-3 font-heading text-[28px] leading-[1.12] tracking-[-0.02em] text-strong text-balance sm:text-[36px]">
            {session.heading}
          </h2>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground sm:text-base">{session.copy}</p>
          <ul className="mt-6 grid max-w-xl gap-2.5">
            {session.covers.map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-[14.5px] leading-snug text-strong">
                {tick}
                {item}
              </li>
            ))}
          </ul>
          <div className="mt-6 max-w-xl rounded-2xl border border-[#e7e1fb] bg-white p-4 sm:p-5">
            <p className="font-heading text-[15px] tracking-tight text-strong">{session.questionsTitle}</p>
            <ol className="mt-3 grid gap-2.5">
              {session.questions.map((question, index) => (
                <li key={question} className="flex gap-3 text-[14px] leading-snug text-muted-foreground">
                  <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-[#eee8ff] text-[12px] font-semibold text-[#5126c7] tabular-nums">
                    {index + 1}
                  </span>
                  {question}
                </li>
              ))}
            </ol>
          </div>
        </div>
        <CalendarPanel heading={session.calendarHeading} copy={session.calendarCopy} expectations={[]} />
      </div>
    </section>
  );
}

const panel = "rounded-3xl border border-[#e7e1fb] bg-white/90 shadow-[0_30px_80px_-50px_rgba(81,38,199,0.45)] backdrop-blur";

/** The Cal.com calendar: the access host's booking calendar (replaced iClosed December 9, 2026). */
export function CalendarPanel({ heading = BOOKING.calendar.heading, copy = BOOKING.calendar.copy, expectations = BOOKING.calendar.expectations }: { heading?: string; copy?: string; expectations?: readonly string[] } = {}) {
  const provider = "cal";
  const announced = useRef<string | null>(null);
  const onState = (state: CalWidgetState) => {
    if (state !== "ready" && state !== "failed") return;
    if (announced.current === state) return;
    announced.current = state;
    trackCampaign(state === "ready" ? "ai_team_calendar_shown" : "ai_team_calendar_failed", { provider });
  };
  return (
    <div id={CALENDAR_ANCHOR} className={cn(panel, "p-4 sm:p-6")} data-calendar-provider={provider}>
      <h2 id={`${CALENDAR_ANCHOR}-title`} tabIndex={-1} className="font-heading text-[22px] leading-tight tracking-tight text-strong outline-none sm:text-[26px]">
        {heading}
      </h2>
      <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{copy}</p>
      {expectations.length ? (
      <ul className="mt-4 grid gap-2 sm:grid-cols-3 xl:grid-cols-1 2xl:grid-cols-3">
        {expectations.map((item) => (
          <li key={item} className="flex items-start gap-2 rounded-xl bg-[#f8f9fc] px-3 py-2.5 text-[13.5px] leading-snug text-strong">
            <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0 text-[#6838ef]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3.5 8.5l3 3 6-7" />
            </svg>
            {item}
          </li>
        ))}
      </ul>
      ) : null}
      <div className="mt-5 overflow-hidden rounded-2xl border border-border">
          <CalWidget
            username={CAL_COM.username}
            eventSlug={CAL_COM.eventSlug}
            height={CAL_COM.height}
            onState={onState}
            onEngaged={() => trackCalendarEngaged("cal")}
            onBookingSuccess={({ uid }) => window.location.assign(afterBooking(uid, window.location.search))}
            renderStatus={(state, retry) =>
              state === "failed" ? (
                <div role="alert" className="grid place-items-center gap-3 px-4 py-16 text-center text-sm text-muted-foreground">
                  <p>{BOOKING.calendar.failed}</p>
                  <button type="button" onClick={retry} className="inline-flex h-10 items-center rounded-xl border border-border bg-white px-4 font-medium text-strong hover:bg-[#f8f9fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
                    {BOOKING.calendar.retry}
                  </button>
                </div>
              ) : (
                <p role="status" className="sr-only">
                  {BOOKING.calendar.loading}
                </p>
              )
            }
          />
      </div>
    </div>
  );
}
