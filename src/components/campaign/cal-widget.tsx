"use client";

/**
 * Cal.com inline embed for booking calls (replaced iClosed December 9, 2026).
 *
 * Cal.com's embed.js only starts when `window.Cal` already exists as its queueing stub: it reads the calls
 * queued on `Cal.q` and throws "Cal is not defined" otherwise. So the stub is installed first (the same shape as
 * Cal.com's own snippet, installCalStub below), the calls for this calendar are queued on their own namespace,
 * and only then is the script added. Calls made after the script has loaded go through the same stub, which
 * Cal.com then answers at once.
 *
 * After a booking, the page itself takes the visitor to /demo/confirmed with the booking's uid (afterBooking below), so
 * it doesn't depend on a redirect being set in Cal.com; the webhook at /webhooks/cal verifies and records the booking. UTM parameters from the page's query string are passed to
 * the embed, so attribution reaches the booking.
 */
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";

import { CAL_COM } from "@/lib/campaign/ai-team";
import { cn } from "@/lib/utils";

import { ATTRIBUTION_PARAMS } from "../../../convex/lib/attribution/model";

export const CAL_EMBED_SRC = "https://app.cal.com/embed/embed.js";
export const CAL_ORIGIN = "https://app.cal.com";

type Queue = { q: unknown[][] };
export type CalApi = ((...args: unknown[]) => void) & Queue;
export type CalStub = CalApi & { ns: Record<string, CalApi>; loaded: boolean };

declare global {
  interface Window {
    Cal?: CalStub;
  }
}

/**
 * Installs Cal.com's queueing stub on `win` (once) and returns it. `Cal("init", "<namespace>", options)` makes
 * that namespace's own queue, as Cal.com's snippet does; every other call is queued on the stub. Adding the
 * script is left to the caller, so a failed load can be noticed.
 */
export function installCalStub(win: { Cal?: CalStub }): CalStub {
  if (win.Cal) return win.Cal;
  const push = (api: Queue, args: unknown[]) => void api.q.push(args);
  const cal = function (...args: unknown[]) {
    if (args[0] === "init" && typeof args[1] === "string") {
      const namespace = args[1];
      if (!cal.ns[namespace]) {
        const api = function (...inner: unknown[]) {
          push(api, inner);
        } as CalApi;
        api.q = [];
        cal.ns[namespace] = api;
      }
      push(cal.ns[namespace], args);
      push(cal, ["initNamespace", namespace]);
      return;
    }
    push(cal, args);
  } as CalStub;
  cal.q = [];
  cal.ns = {};
  // The script is added by loadCalScript, not by the stub.
  cal.loaded = true;
  win.Cal = cal;
  return cal;
}

let scriptLoading: Promise<void> | null = null;

/** Adds Cal.com's embed script once per document, after the stub. Rejects when it cannot be loaded. */
function loadCalScript(): Promise<void> {
  if (scriptLoading) return scriptLoading;
  scriptLoading = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${CAL_EMBED_SRC}"]`);
    if (existing?.dataset.state === "loaded") return resolve();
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
      tag.src = CAL_EMBED_SRC;
      tag.async = true;
      document.head.appendChild(tag);
    }
  });
  scriptLoading.catch(() => {
    scriptLoading = null;
  });
  return scriptLoading;
}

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
  /**
   * Called once, when Cal.com says the booking was made, in place of going on to the pre-call page (afterBooking), which
   * every calendar does by itself. The webhook, not this, is what confirms a booking.
   */
  onBookingSuccess?: (data: { uid?: string }) => void;
  /**
   * Called once, the first time the visitor moves into the calendar (focus enters Cal.com's frame). Nothing inside
   * the frame is read. Engagement only: a booking is confirmed by the webhook, never by this.
   */
  onEngaged?: () => void;
  /** Shown over the reserved space while loading, and instead of it on failure. */
  renderStatus: (state: CalWidgetState, retry: () => void) => React.ReactNode;
  timeoutMs?: number;
  /** Tracking parameters to pass to the embed (read from the address when not provided). */
  trackingParams?: Record<string, string>;
};

/** Passed to the booking as metadata, Meta's dynamic parameters included (utm_id, placement). */
const TRACKED = ["utm_source", "utm_medium", "utm_campaign", "utm_id", "utm_content", "utm_term", "placement", "ref", "source"] as const;

/**
 * What the embed is given for the page's tracking parameters. Cal.com keeps a bare utm_* for the host's own screen; only
 * `metadata[key]` comes back in the signed webhook (payload.metadata), which is where Selestial reads the campaign when a
 * visitor closes the tab before the confirmation page (cal.com/help/embedding/prefill-booking-form-embed).
 */
export function embedTracking(params: Record<string, string>): Record<string, string> {
  return { ...params, ...Object.fromEntries(Object.entries(params).map(([key, value]) => [`metadata[${key}]`, value])) };
}

/** The booking's id in what the embed says after a booking: `uid` (V2), or `booking.uid` in the older event. */
export function bookedUid(data: unknown): string | undefined {
  const given = data as { uid?: unknown; booking?: { uid?: unknown } } | null | undefined;
  const uid = given?.uid ?? given?.booking?.uid;
  return typeof uid === "string" && /^[A-Za-z0-9_-]{6,120}$/.test(uid) ? uid : undefined;
}

/**
 * Where a visitor goes once they have booked: the pre-call page, which knows the booking by its uid
 * (src/app/demo/confirmed/page.tsx) and is the one place they can agree to texts about the call. The campaign goes
 * along; nothing they typed does. Without a uid the page says the booking was made and shows no details.
 */
export function afterBooking(uid: string | undefined, search: string): string {
  if (!uid) return "/demo/confirmed#booked";
  const from = new URLSearchParams(search);
  const to = new URLSearchParams({ uid });
  for (const name of ATTRIBUTION_PARAMS) {
    const value = from.get(name);
    if (value) to.set(name, value.slice(0, 200));
  }
  return `/demo/confirmed?${to.toString()}`;
}

/** The page's tracking parameters, as a stable string so the embed is not rebuilt on every render. */
function useTrackingKey(extra?: Record<string, string>): string {
  const searchParams = useSearchParams();
  const params: Record<string, string> = {};
  for (const key of TRACKED) {
    const value = searchParams.get(key);
    if (value) params[key] = value.slice(0, 200);
  }
  return JSON.stringify({ ...params, ...extra });
}

function CalWidgetWithParams(props: Props) {
  const trackingKey = useTrackingKey(props.trackingParams);
  return <CalWidgetInner {...props} trackingKey={trackingKey} />;
}

/** The calendar. useSearchParams needs a Suspense boundary for pages that are prerendered. */
export function CalWidget(props: Props) {
  return (
    <Suspense fallback={<Reserved height={props.height ?? CAL_COM.height} className={props.className} status={props.renderStatus("loading", () => undefined)} />}>
      <CalWidgetWithParams {...props} />
    </Suspense>
  );
}

function Reserved({ height, className, status }: { height: number; className?: string; status: React.ReactNode }) {
  return (
    <div className={cn("relative w-full", className)} style={{ minHeight: height }}>
      <div className="pointer-events-none absolute inset-0">{status}</div>
    </div>
  );
}

let embeds = 0;

function CalWidgetInner({
  username = CAL_COM.username,
  eventSlug = CAL_COM.eventSlug,
  height = CAL_COM.height,
  className,
  onState,
  onBookingSuccess,
  onEngaged,
  renderStatus,
  timeoutMs = 25_000,
  trackingKey,
}: Props & { trackingKey: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<CalWidgetState>("loading");
  const report = useRef({ onState, onBookingSuccess, onEngaged });
  useEffect(() => {
    report.current = { onState, onBookingSuccess, onEngaged };
  });
  // The first move into the calendar: the page loses focus to Cal.com's frame inside this container.
  useEffect(() => {
    let engaged = false;
    const onBlur = () => {
      window.setTimeout(() => {
        const active = document.activeElement;
        if (engaged || !active || active.tagName !== "IFRAME" || !container.current?.contains(active)) return;
        engaged = true;
        report.current.onEngaged?.();
      }, 0);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);
  useEffect(() => report.current.onState?.(state), [state]);

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    let alive = true;
    let poll: number | undefined;
    const settle = (next: CalWidgetState) => {
      if (!alive) return;
      window.clearTimeout(poll);
      setState((now) => (now === "loading" ? next : now));
    };

    // Its own namespace for each embed, so a retry or a second calendar on the page never reuses another's.
    const namespace = `selestial-${++embeds}`;
    const cal = installCalStub(window);
    cal("init", namespace, { origin: CAL_ORIGIN });
    const api = cal.ns[namespace];
    api("inline", {
      elementOrSelector: node,
      calLink: `${username}/${eventSlug}`,
      config: { layout: "month_view", theme: "light", ...embedTracking(JSON.parse(trackingKey) as Record<string, string>) },
    });
    api("ui", {
      theme: "light",
      hideEventTypeDetails: false,
      layout: "month_view",
      cssVarsPerTheme: { light: { "cal-brand": "#6838ef", "cal-brand-emphasis": "#5126c7", "cal-brand-text": "#FFFFFF" } },
    });
    // Both names of the same moment: "V2" is the current one and carries the uid; the older one is deprecated.
    let booked = false;
    for (const action of ["bookingSuccessfulV2", "bookingSuccessful"]) {
      api("on", {
        action,
        callback: (event: { detail?: { data?: unknown } }) => {
          const uid = bookedUid(event.detail?.data);
          if (booked || !alive || (!uid && action === "bookingSuccessful")) return;
          booked = true;
          if (report.current.onBookingSuccess) report.current.onBookingSuccess(uid ? { uid } : {});
          else window.location.assign(afterBooking(uid, window.location.search));
        },
      });
    }

    // Ready once Cal.com has put its frame in the container.
    const checkReady = () => {
      if (!alive) return;
      if (node.querySelector("iframe")) settle("ready");
      else poll = window.setTimeout(checkReady, 200);
    };
    loadCalScript().then(checkReady, () => settle("failed"));
    const timer = window.setTimeout(() => settle("failed"), timeoutMs);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.clearTimeout(poll);
    };
  }, [attempt, username, eventSlug, trackingKey, timeoutMs]);

  const retry = () => {
    setState("loading");
    setAttempt((n) => n + 1);
  };

  return (
    <div className={cn("relative w-full", className)} style={{ minHeight: state === "failed" ? undefined : height }}>
      {state !== "failed" ? <div key={attempt} ref={container} style={{ width: "100%", height: "100%", minHeight: height, overflow: "auto" }} /> : null}
      {state === "loading" ? <div className="pointer-events-none absolute inset-0">{renderStatus(state, retry)}</div> : null}
      {state === "failed" ? renderStatus(state, retry) : null}
    </div>
  );
}
