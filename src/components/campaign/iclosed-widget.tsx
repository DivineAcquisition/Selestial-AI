"use client";

/**
 * iClosed's embeds, mounted the way iClosed's own widget.js expects (read December 2, 2026, from
 * https://app.iclosed.io/assets/widget.js):
 *
 *   - The script is added ONCE per document. On load it turns every `.iclosed-widget` (scheduler) and
 *     `.call-details-widget` (booking details) without `data-processed` into an iframe, and then watches the page
 *     with a MutationObserver and its own history hooks, so a container React adds later (a client-side
 *     navigation, a remount, a retry) is picked up by itself. `data-processed` stops a container being filled twice.
 *   - The iframe's address is the container's `data-url` plus THIS page's query string and full address
 *     (`referrerUrl`). So the page must not carry anything private in its address while a widget is created:
 *     /ai-team carries only campaign parameters, and the pre-call page removes its confirmation key first.
 *   - Height: the scheduler posts `iclosed.widget_height` (origin-checked by widget.js against app.iclosed.io) and
 *     widget.js sets the container's height. We only reserve the initial height. We never read the iframe.
 *   - Consent: widget.js reads `window.t` ({ i: analytics, o: marketing }) and exposes `window.iClosedSetConsent`.
 *     It forwards Meta's _fbp/_fbc cookies to iClosed only when marketing is allowed, once a consent state exists.
 *     We always set one (pending until the visitor chooses) before the script runs.
 *
 * React renders the container with no children, so it never removes the iframe widget.js puts in it.
 */
import { useEffect, useRef, useState } from "react";

import { useConsent } from "@/components/consent/store";
import { ICLOSED } from "@/lib/campaign/ai-team";
import { allowed } from "@/lib/consent/model";
import { cn } from "@/lib/utils";

type Win = Window & { t?: { i: boolean; o: boolean } | null; iClosedSetConsent?: (value: { i: boolean; o: boolean }) => void };

let loading: Promise<void> | null = null;

/** Adds widget.js once per document. A failed load is forgotten, so "Try again" adds it again. */
function loadScript(): Promise<void> {
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${ICLOSED.script}"]`);
    if (existing && existing.dataset.state === "loaded") return resolve();
    const tag = existing ?? document.createElement("script");
    tag.addEventListener("load", () => {
      tag.dataset.state = "loaded";
      resolve();
    });
    tag.addEventListener("error", () => {
      tag.remove();
      reject(new Error("iClosed widget script failed to load"));
    });
    if (!existing) {
      tag.src = ICLOSED.script;
      tag.async = true;
      document.body.appendChild(tag);
    }
  });
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

/** Tells iClosed the visitor's current choice. Before any choice: a pending state, so nothing is forwarded. */
function useIclosedConsent() {
  const snap = useConsent();
  useEffect(() => {
    const win = window as Win;
    if (!snap.ready) {
      if (!("t" in win)) win.t = null;
      return;
    }
    const now = Date.now();
    const value = { i: allowed("analytics", snap.choice, snap.gpc, now), o: allowed("advertising", snap.choice, snap.gpc, now) };
    if (typeof win.iClosedSetConsent === "function") win.iClosedSetConsent(value);
    else win.t = snap.choice ? value : null;
  }, [snap]);
}

export type WidgetState = "loading" | "ready" | "failed" | "hidden";

type Props = {
  kind: "scheduler" | "details";
  dataUrl: string;
  title: string;
  /** The space reserved before iClosed sizes the frame. */
  height: number;
  className?: string;
  onState?: (state: WidgetState) => void;
  /** Called once iClosed has created the iframe (its address is fixed from then on). */
  onFrame?: () => void;
  /** Shown over the reserved space while loading, and instead of it on failure. */
  renderStatus: (state: WidgetState, retry: () => void) => React.ReactNode;
  timeoutMs?: number;
};

export function IclosedWidget({ kind, dataUrl, title, height, className, onState, onFrame, renderStatus, timeoutMs = 20_000 }: Props) {
  useIclosedConsent();
  const box = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<WidgetState>("loading");
  const report = useRef({ onState, onFrame });
  useEffect(() => {
    report.current = { onState, onFrame };
  });
  useEffect(() => report.current.onState?.(state), [state]);

  useEffect(() => {
    const node = box.current;
    if (!node) return;
    let alive = true;
    let framed = false;
    const settle = (next: WidgetState) => alive && setState((now) => (now === "loading" || next === "hidden" ? next : now));
    const watchFrame = () => {
      const frame = node.querySelector("iframe");
      if (!frame || framed) return;
      framed = true;
      report.current.onFrame?.();
      frame.addEventListener("load", () => settle("ready"), { once: true });
    };
    // widget.js fills the container, and the details widget hides it ("widget:hide") when iClosed has no booking to show.
    const observer = new MutationObserver(() => {
      watchFrame();
      if (kind === "details" && node.style.display === "none") settle("hidden");
    });
    observer.observe(node, { childList: true, attributes: true, attributeFilter: ["style"] });
    loadScript().catch(() => settle("failed"));
    watchFrame();
    const timer = window.setTimeout(() => settle("failed"), timeoutMs);
    return () => {
      alive = false;
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [attempt, kind, timeoutMs]);

  const retry = () => {
    setState("loading");
    setAttempt((n) => n + 1);
  };

  return (
    <div className={cn("relative w-full", className)} style={{ minHeight: state === "hidden" || state === "failed" ? undefined : height }}>
      {state !== "failed" && state !== "hidden" ? (
        // A fresh container per attempt: widget.js's observer fills it; data-processed keeps it from being filled twice.
        <div key={attempt} ref={box} className={kind === "scheduler" ? "iclosed-widget" : "call-details-widget"} data-url={dataUrl} title={title} style={{ width: "100%", height: `${height}px` }} />
      ) : null}
      {state === "loading" ? <div className="pointer-events-none absolute inset-0">{renderStatus(state, retry)}</div> : null}
      {state === "failed" || state === "hidden" ? renderStatus(state, retry) : null}
    </div>
  );
}
