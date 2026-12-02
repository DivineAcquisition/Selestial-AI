"use client";

/**
 * The landing page's calendar (docs/sales/acquisition.md, "Calendar transition"). Stays on this page: no redirect.
 *
 *   Which calendar: the backend's decision (iClosed for seven days from the configured launch, then the existing
 *   GoHighLevel calendar, or a staff override), pinned in this tab's sessionStorage for two hours so a booking
 *   session never changes calendar halfway. If the backend can't be reached, the pin (or iClosed) is used.
 *   iClosed: its official inline widget (a div with class "iclosed-widget" and data-url, plus widget.js). The script
 *   is added once per page load; widget.js scans the page when it loads, so after a client-side navigation back to
 *   this page the single existing tag is replaced (never duplicated) to make it scan again.
 *   Loading and failure are said in words; a failed calendar offers a retry and, last, the booking link in a new tab.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { GhlEmbed } from "@/components/marketing/ghl-embed";
import { Button } from "@/components/ui/button";
import { calendarChoice } from "@/app/call/actions";
import { CALL_PAGE } from "@/lib/acquisition/content";
import { trackAcquisition } from "@/lib/acquisition/analytics";
import { cn } from "@/lib/utils";

import { ICLOSED_BOOKING_URL, ICLOSED_WIDGET_SCRIPT, sessionProvider, type CalendarProvider } from "../../../convex/lib/prospects/calendar";

const PIN_KEY = "selestial.calendar.session";

function readPin(): unknown {
  try {
    return JSON.parse(window.sessionStorage.getItem(PIN_KEY) ?? "null");
  } catch {
    return null;
  }
}

function writePin(value: { provider: CalendarProvider; at: number }) {
  try {
    window.sessionStorage.setItem(PIN_KEY, JSON.stringify(value));
  } catch {
    // Private mode: the session simply isn't pinned.
  }
}

/** Adds iClosed's script, keeping exactly one tag on the page. */
function loadIclosedScript(rescan: boolean): HTMLScriptElement {
  const existing = document.querySelector<HTMLScriptElement>(`script[src="${ICLOSED_WIDGET_SCRIPT}"]`);
  if (existing && !rescan) return existing;
  existing?.remove();
  const tag = document.createElement("script");
  tag.src = ICLOSED_WIDGET_SCRIPT;
  tag.async = true;
  document.body.appendChild(tag);
  return tag;
}

function IclosedWidget({ attempt, onState }: { attempt: number; onState: (state: "loading" | "ready" | "failed") => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    onState("loading");
    const isReady = () => node.querySelector("iframe") !== null;
    const observer = new MutationObserver(() => {
      if (isReady()) onState("ready");
    });
    observer.observe(node, { childList: true, subtree: true });
    const hadScript = document.querySelector(`script[src="${ICLOSED_WIDGET_SCRIPT}"]`) !== null;
    const tag = loadIclosedScript(attempt > 0);
    tag.addEventListener("error", () => onState("failed"));
    // The script was already here (client-side navigation): if it doesn't fill the box, swap it once to rescan.
    const rescan = hadScript && attempt === 0 ? window.setTimeout(() => !isReady() && loadIclosedScript(true), 1500) : undefined;
    const timeout = window.setTimeout(() => !isReady() && onState("failed"), 15000);
    return () => {
      observer.disconnect();
      window.clearTimeout(timeout);
      if (rescan) window.clearTimeout(rescan);
    };
  }, [attempt, onState]);
  return <div ref={box} className="iclosed-widget min-h-[620px] w-full" data-url={ICLOSED_BOOKING_URL} title="Book a call with Selestial" style={{ width: "100%", height: "620px" }} />;
}

export function BookingCalendar() {
  const [provider, setProvider] = useState<CalendarProvider | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void calendarChoice().then((choice) => {
      if (!live) return;
      const pin = sessionProvider(readPin(), choice?.provider ?? "iclosed", Date.now());
      writePin(pin);
      setProvider(pin.provider);
      trackAcquisition("acquisition_calendar_shown", { provider: pin.provider });
    });
    return () => {
      live = false;
    };
  }, []);

  const onState = useCallback((next: "loading" | "ready" | "failed") => setState(next), []);

  if (provider === null) {
    return (
      <div role="status" className="grid min-h-[620px] place-items-center px-4 text-sm text-muted-foreground">
        {CALL_PAGE.book.loading}
      </div>
    );
  }
  if (provider === "ghl") return <GhlEmbed />;
  return (
    <div className="relative">
      {state !== "ready" ? (
        <div role="status" aria-live="polite" className={cn("absolute inset-x-0 top-0 z-10 grid content-center justify-items-center gap-3 bg-white px-4 py-16 text-center text-sm text-muted-foreground", state === "failed" ? "min-h-[620px]" : "")}>
          {state === "failed" ? (
            <>
              <span>{CALL_PAGE.book.failed}</span>
              <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                {CALL_PAGE.book.retry}
              </Button>
              <a href={ICLOSED_BOOKING_URL} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-[#5126c7] underline-offset-4 hover:underline">
                {CALL_PAGE.book.openDirect}
              </a>
            </>
          ) : (
            CALL_PAGE.book.loading
          )}
        </div>
      ) : null}
      <IclosedWidget key={attempt} attempt={attempt} onState={onState} />
    </div>
  );
}
