"use client";

/**
 * Cal.com inline embed for booking calls (replaced iClosed December 9, 2026).
 *
 * Loads Cal.com's embed script and creates an inline calendar. After a booking, Cal.com redirects the visitor to
 * /demo/confirmed with the booking's uid; the existing webhook at /webhooks/cal verifies and records the booking.
 *
 * UTM parameters from the page's query string are passed to the embed as metadata, so attribution reaches the
 * booking the same way iClosed did it.
 */
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";

import { CAL_COM } from "@/lib/campaign/ai-team";
import { cn } from "@/lib/utils";

declare global {
  interface Window {
    Cal?: Cal;
  }
}

type Cal = {
  (action: "init", options?: { origin?: string }): void;
  (action: "inline", options: { elementOrSelector: string | HTMLElement; calLink: string; config?: Record<string, unknown> }): void;
  (action: "ui", options: Record<string, unknown>): void;
  (action: "on", options: { action: string; callback: (event: { detail: { data: unknown } }) => void }): void;
  ns?: Record<string, Cal>;
  loaded?: boolean;
};

export type CalWidgetState = "loading" | "ready" | "failed";

type Props = {
  /** Cal.com username. Defaults to CAL_COM.username. */
  username?: string;
  /** Event type slug. Defaults to CAL_COM.eventSlug. */
  eventSlug?: string;
  /** Minimum height for the embed container. Defaults to CAL_COM.height. */
  height?: number;
  className?: string;
  onState?: (state: CalWidgetState) => void;
  /** Called once the booking form is successfully submitted. */
  onBookingSuccess?: (data: { uid?: string }) => void;
  /** Shown over the reserved space while loading, and instead of it on failure. */
  renderStatus: (state: CalWidgetState, retry: () => void) => React.ReactNode;
  timeoutMs?: number;
  /** Tracking parameters to pass to the embed (extracted internally when not provided). */
  trackingParams?: Record<string, string>;
};

let scriptLoading: Promise<void> | null = null;

/** Adds the Cal.com embed script once per document. */
function loadCalScript(): Promise<void> {
  if (scriptLoading) return scriptLoading;
  if (typeof window !== "undefined" && window.Cal?.loaded) {
    return Promise.resolve();
  }
  scriptLoading = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src*="cal.com/embed"]');
    if (existing && existing.dataset.state === "loaded") return resolve();

    const tag = existing ?? document.createElement("script");
    tag.addEventListener("load", () => {
      tag.dataset.state = "loaded";
      resolve();
    });
    tag.addEventListener("error", () => {
      tag.remove();
      reject(new Error("Cal.com embed script failed to load"));
    });
    if (!existing) {
      tag.src = "https://app.cal.com/embed/embed.js";
      tag.async = true;
      document.head.appendChild(tag);
    }
  });
  scriptLoading.catch(() => {
    scriptLoading = null;
  });
  return scriptLoading;
}

/** Extracts UTM and other tracking parameters from the current URL. */
function useTrackingParams(): Record<string, string> {
  const searchParams = useSearchParams();
  const params: Record<string, string> = {};
  const tracked = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "ref", "source"];
  for (const key of tracked) {
    const value = searchParams.get(key);
    if (value) params[key] = value;
  }
  return params;
}

/** Wrapper that extracts tracking params and passes them to CalWidgetInner. */
function CalWidgetWithParams(props: Props) {
  const tracking = useTrackingParams();
  return <CalWidgetInner {...props} trackingParams={{ ...tracking, ...props.trackingParams }} />;
}

/** The main CalWidget component, exported with Suspense boundary for useSearchParams. */
export function CalWidget(props: Props) {
  return (
    <Suspense fallback={<CalWidgetInner {...props} trackingParams={props.trackingParams ?? {}} />}>
      <CalWidgetWithParams {...props} />
    </Suspense>
  );
}

type InnerProps = Props & { trackingParams: Record<string, string> };

function CalWidgetInner({
  username = CAL_COM.username,
  eventSlug = CAL_COM.eventSlug,
  height = CAL_COM.height,
  className,
  onState,
  onBookingSuccess,
  renderStatus,
  timeoutMs = 25_000,
  trackingParams,
}: InnerProps) {
  const container = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<CalWidgetState>("loading");
  const tracking = trackingParams;
  const report = useRef({ onState, onBookingSuccess });
  useEffect(() => {
    report.current = { onState, onBookingSuccess };
  });
  useEffect(() => report.current.onState?.(state), [state]);

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    let alive = true;
    const settle = (next: CalWidgetState) => alive && setState((now) => (now === "loading" ? next : now));

    const init = async () => {
      try {
        await loadCalScript();
        if (!alive || !window.Cal) {
          settle("failed");
          return;
        }
        const Cal = window.Cal;
        const ns = `cal-${attempt}`;

        // Initialize a namespaced instance for this embed
        (function (C: Cal, d: Document, e?: string) {
          if (!C.ns) C.ns = {};
          if (e && C.ns[e]) return;
          if (e) {
            C.ns[e] = function (...args: Parameters<Cal>) {
              (C.ns![e] as unknown as { q?: unknown[] }).q = (C.ns![e] as unknown as { q?: unknown[] }).q || [];
              (C.ns![e] as unknown as { q: unknown[] }).q.push(args);
            } as Cal;
            (C.ns[e] as Cal).loaded = false;
          }
          const script = d.createElement("script");
          script.src = "https://app.cal.com/embed/embed.js";
          script.async = true;
          d.head.appendChild(script);
        })(Cal, document, ns);

        Cal("init", { origin: "https://cal.com" });

        // Build the calLink: username/eventSlug
        const calLink = `${username}/${eventSlug}`;

        Cal("inline", {
          elementOrSelector: node,
          calLink,
          config: {
            layout: "month_view",
            theme: "light",
            // Pass UTM parameters as metadata so they reach the booking
            ...tracking,
          },
        });

        Cal("ui", {
          theme: "light",
          hideEventTypeDetails: false,
          cssVarsPerTheme: {
            light: {
              "cal-brand": "#6838ef",
              "cal-brand-emphasis": "#5126c7",
              "cal-brand-text": "#FFFFFF",
            },
          },
        });

        // Listen for booking success
        Cal("on", {
          action: "bookingSuccessful",
          callback: (event) => {
            const data = event.detail?.data as { uid?: string } | undefined;
            report.current.onBookingSuccess?.(data ?? {});
          },
        });

        // Give the embed a moment to render, then mark ready
        const checkReady = () => {
          if (!alive) return;
          const iframe = node.querySelector("iframe");
          if (iframe) {
            settle("ready");
          } else {
            setTimeout(checkReady, 200);
          }
        };
        setTimeout(checkReady, 500);
      } catch {
        settle("failed");
      }
    };

    init();
    const timer = window.setTimeout(() => settle("failed"), timeoutMs);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [attempt, username, eventSlug, tracking, timeoutMs]);

  const retry = () => {
    setState("loading");
    setAttempt((n) => n + 1);
  };

  return (
    <div className={cn("relative w-full", className)} style={{ minHeight: state === "failed" ? undefined : height }}>
      {state !== "failed" ? (
        <div
          key={attempt}
          ref={container}
          data-cal-namespace={`cal-${attempt}`}
          style={{ width: "100%", height: "100%", minHeight: height, overflow: "auto" }}
        />
      ) : null}
      {state === "loading" ? <div className="pointer-events-none absolute inset-0">{renderStatus(state, retry)}</div> : null}
      {state === "failed" ? renderStatus(state, retry) : null}
    </div>
  );
}
