"use client";

import { useEffect, useRef, useState } from "react";

import { BOOK_CALL_GHL, BOOK_CALL_PAGE } from "@/lib/marketing/content";
import { CAMPAIGN_PARAMS } from "@/lib/recruiter-offer/content";

/**
 * The booking calendar, inline: Selestial's GoHighLevel calendar as its embed code writes it (an iframe plus
 * GHL's form_embed.js, which sizes the frame to its content). Campaign parameters on this page (utm_*) are
 * passed on to the calendar. After a booking, the calendar's own redirect opens /demo/confirmed. If the
 * calendar can't load (an ad blocker, no network), it says so with "Try again" and a plain link to the booking page.
 * Used by /book-a-call and, after the calendar cutover, by /ai-team.
 */
export function GhlEmbed({ onState }: { onState?: (state: "loading" | "ready" | "failed") => void } = {}) {
  const [src, setSrc] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const report = useRef(onState);
  useEffect(() => {
    report.current = onState;
  });
  useEffect(() => report.current?.(ready ? "ready" : failed ? "failed" : "loading"), [ready, failed]);

  useEffect(() => {
    const url = new URL(BOOK_CALL_GHL.widgetUrl);
    const here = new URLSearchParams(window.location.search);
    for (const name of CAMPAIGN_PARAMS) {
      const value = here.get(name);
      if (value && /^[\w.-]{1,80}$/.test(value)) url.searchParams.set(name, value);
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the page's own address is only known after mount
    setSrc(url.toString());
    if (!document.querySelector(`script[src="${BOOK_CALL_GHL.script}"]`)) {
      const script = document.createElement("script");
      script.src = BOOK_CALL_GHL.script;
      script.async = true;
      // A failed script is removed, so "Try again" can add it again.
      script.addEventListener("error", () => script.remove());
      document.body.appendChild(script);
    }
    const timer = window.setTimeout(() => setFailed(true), 15000);
    return () => window.clearTimeout(timer);
  }, [attempt]);

  return (
    <div className="relative">
      {!ready ? (
        <div role="status" className="absolute inset-x-0 top-0 grid place-items-center gap-2 px-4 py-16 text-center text-sm text-muted-foreground">
          {failed ? (
            <>
              <span>{BOOK_CALL_PAGE.fallback}</span>
              <span className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setFailed(false);
                    setReady(false);
                    setAttempt((n) => n + 1);
                  }}
                  className="inline-flex h-9 items-center rounded-lg border border-border bg-white px-3 font-medium text-strong hover:bg-[#f8f9fc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]"
                >
                  Try again
                </button>
                <a href={BOOK_CALL_GHL.widgetUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-[#5126c7] underline-offset-4 hover:underline">
                  {BOOK_CALL_PAGE.fallbackLink}
                </a>
              </span>
            </>
          ) : (
            BOOK_CALL_PAGE.loading
          )}
        </div>
      ) : null}
      {src ? (
        <iframe
          key={attempt}
          id={BOOK_CALL_GHL.frameId}
          src={src}
          title="Book a call with Selestial"
          allow="payment"
          scrolling="no"
          onLoad={() => setReady(true)}
          className="block min-h-[44rem] w-full overflow-hidden border-0"
        />
      ) : (
        <div className="min-h-[44rem]" />
      )}
    </div>
  );
}
