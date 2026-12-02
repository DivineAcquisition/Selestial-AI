"use client";

/**
 * The booking section on /ai-team: the campaign video on the left, the calendar on the right (stacked, video first,
 * below the xl breakpoint so the calendar never gets cramped). Booking happens here; nothing navigates away until
 * the calendar itself finishes a booking.
 *
 * Which calendar: the server decides per page load (src/lib/campaign/calendar.ts) and this component keeps that
 * decision for the tab, so a booking in progress is never swapped. Only one provider is mounted, and only after
 * the decision is made in the browser.
 */
import { useEffect, useRef, useState } from "react";

import { AgentMark } from "@/components/marketing/agent-mark";
import { GhlEmbed } from "@/components/marketing/ghl-embed";
import { WelcomeVideo } from "@/components/media/welcome-video";
import { BOOKING, BOOKING_ANCHOR, BURDEN, ICLOSED } from "@/lib/campaign/ai-team";
import { trackCampaign } from "@/lib/campaign/analytics";
import { parseStoredChoice, stickyProvider, type CalendarDecision, type CalendarProvider } from "@/lib/campaign/calendar";
import { AI_TEAM_VSL } from "@/lib/demo/video";
import { cn } from "@/lib/utils";

import { IclosedWidget, type WidgetState } from "./iclosed-widget";

const STORE = "selestial.ai-team.calendar";

function useProvider(decision: CalendarDecision, serverNow: number): CalendarProvider | null {
  const [provider, setProvider] = useState<CalendarProvider | null>(null);
  useEffect(() => {
    let stored = null;
    try {
      stored = parseStoredChoice(window.sessionStorage.getItem(STORE));
    } catch {
      // Storage refused: the server's decision stands.
    }
    const chosen = stickyProvider(decision, stored, serverNow);
    try {
      if (!stored || stored.provider !== chosen) window.sessionStorage.setItem(STORE, JSON.stringify({ provider: chosen, at: serverNow }));
    } catch {
      // As above.
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the tab's memory is only readable after mount
    setProvider(chosen);
  }, [decision, serverNow]);
  return provider;
}

export function BookingSection({ decision, serverNow }: { decision: CalendarDecision; serverNow: number }) {
  return (
    <section id={BOOKING_ANCHOR} aria-label="Watch and book" className="scroll-mt-20 px-4 pb-16 sm:px-6 sm:pb-24 lg:px-8">
      <div className="mx-auto grid max-w-[1240px] gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] xl:gap-8">
        <VideoPanel />
        <CalendarPanel decision={decision} serverNow={serverNow} />
      </div>
    </section>
  );
}

const panel = "rounded-3xl border border-[#e7e1fb] bg-white/90 shadow-[0_30px_80px_-50px_rgba(81,38,199,0.45)] backdrop-blur";

function VideoPanel() {
  return (
    <div className={cn(panel, "flex flex-col p-4 sm:p-6 xl:self-start")}>
      <h2 className="font-heading text-[22px] leading-tight tracking-tight text-strong sm:text-[26px]">{BOOKING.video.heading}</h2>
      <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{BOOKING.video.copy}</p>
      <div className="mt-5">
        <WelcomeVideo source={AI_TEAM_VSL} onStart={() => trackCampaign("ai_team_video_started")} onComplete={() => trackCampaign("ai_team_video_completed")} fallback={<VideoPreview />} />
      </div>
    </div>
  );
}

/** The unpublished state while the campaign video isn't supplied: honest, no play button, no borrowed footage. */
function VideoPreview() {
  return (
    <div role="note" aria-label={BOOKING.preview.label} className="relative grid aspect-video w-full place-items-center overflow-hidden rounded-2xl border border-[#e7e1fb] bg-[radial-gradient(120%_90%_at_20%_0%,#eee8ff_0%,#f8f9fc_55%,#ffffff_100%)] p-5">
      <div aria-hidden className="pointer-events-none absolute -top-16 -right-10 size-56 rounded-full bg-[#6838ef]/10 blur-3xl" />
      <div className="relative grid max-w-md justify-items-center gap-4 text-center">
        <div className="flex -space-x-2">
          {BURDEN.cards.map((card) => (
            <span key={card.agent} className="rounded-full ring-4 ring-white">
              <AgentMark id={card.agent} size="lg" />
            </span>
          ))}
        </div>
        <span className="inline-flex items-center gap-2 rounded-full border border-[#e2d9ff] bg-white px-3 py-1 text-xs font-semibold text-[#5126c7]">
          <span aria-hidden className="size-1.5 rounded-full bg-[#6838ef]" />
          {BOOKING.preview.label}
        </span>
        <p className="text-sm leading-relaxed text-muted-foreground sm:text-[15px]">{BOOKING.preview.body}</p>
        <ul className="flex flex-wrap justify-center gap-1.5 text-xs font-medium text-strong">
          {BURDEN.cards.map((card) => (
            <li key={card.agent} className="rounded-full border border-border bg-white px-2.5 py-1">
              {card.name}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function CalendarPanel({ decision, serverNow }: { decision: CalendarDecision; serverNow: number }) {
  const provider = useProvider(decision, serverNow);
  const announced = useRef<string | null>(null);
  const onState = (state: WidgetState | "loading" | "ready" | "failed") => {
    if (!provider || (state !== "ready" && state !== "failed")) return;
    const key = `${provider}:${state}`;
    if (announced.current === key) return;
    announced.current = key;
    trackCampaign(state === "ready" ? "ai_team_calendar_shown" : "ai_team_calendar_failed", { provider });
  };
  return (
    <div className={cn(panel, "p-4 sm:p-6")} data-calendar-provider={provider ?? "pending"}>
      <h2 id={`${BOOKING_ANCHOR}-calendar-title`} tabIndex={-1} className="font-heading text-[22px] leading-tight tracking-tight text-strong outline-none sm:text-[26px]">
        {BOOKING.calendar.heading}
      </h2>
      <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{BOOKING.calendar.copy}</p>
      <ul className="mt-4 grid gap-2 sm:grid-cols-3 xl:grid-cols-1 2xl:grid-cols-3">
        {BOOKING.calendar.expectations.map((item) => (
          <li key={item} className="flex items-start gap-2 rounded-xl bg-[#f8f9fc] px-3 py-2.5 text-[13.5px] leading-snug text-strong">
            <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0 text-[#6838ef]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3.5 8.5l3 3 6-7" />
            </svg>
            {item}
          </li>
        ))}
      </ul>
      <div className="mt-5 overflow-hidden rounded-2xl border border-border">
        {provider === "iclosed" ? (
          <IclosedWidget
            kind="scheduler"
            dataUrl={ICLOSED.scheduler.dataUrl}
            title={ICLOSED.scheduler.title}
            height={ICLOSED.scheduler.height}
            onState={onState}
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
        ) : provider === "ghl" ? (
          <GhlEmbed onState={onState} />
        ) : (
          <div role="status" aria-label={BOOKING.calendar.loading} className="h-[620px] animate-pulse bg-[#f8f9fc] motion-reduce:animate-none" />
        )}
      </div>
      {provider === "ghl" ? <p className="mt-3 text-xs text-muted-foreground">{BOOKING.calendar.ghlAfter}</p> : null}
    </div>
  );
}
