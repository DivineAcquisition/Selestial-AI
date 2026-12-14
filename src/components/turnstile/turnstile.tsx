"use client";

/**
 * Cloudflare Turnstile in a Selestial form (docs/website/03-cloudflare-rollout.md). The page decides on the server
 * whether the form takes part and passes `widget` (src/lib/turnstile/server.ts turnstileWidget); null means no widget,
 * no script and no change to the form at all.
 *
 * How it behaves:
 *  - The script is loaded only on a page whose form takes part, once per page however many forms use it, and each
 *    widget is removed when its form unmounts (a route change), so nothing is left behind or rendered twice.
 *  - The check runs when the visitor submits (`execution: "execute"`), so the token is fresh: it is never minutes old
 *    by the time it is sent. Most visitors see nothing; Cloudflare shows the widget only when it needs an interaction.
 *  - A challenge that expires or times out is refreshed once on its own. After that the visitor sees why and a
 *    "Try again" button. Their answers stay in the form throughout.
 *  - observe: if the check can't finish (blocked script, no answer in 10 seconds), the form is sent without a token.
 *    enforce: it isn't sent, and the visitor is told so.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type { TurnstileWidget } from "@/lib/turnstile/config";

export const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type RenderOptions = {
  sitekey: string;
  action: string;
  execution: "render" | "execute";
  appearance: "always" | "execute" | "interaction-only";
  size: "normal" | "flexible" | "compact";
  theme: "auto" | "light" | "dark";
  retry: "auto" | "never";
  "refresh-expired": "auto" | "manual" | "never";
  "refresh-timeout": "auto" | "manual" | "never";
  "response-field": boolean;
  callback: (token: string) => void;
  "error-callback": (code?: string) => boolean | void;
  "expired-callback": () => void;
  "timeout-callback": () => void;
};

type TurnstileApi = {
  render: (container: HTMLElement, options: RenderOptions) => string | undefined;
  execute: (widget: string) => void;
  reset: (widget: string) => void;
  remove: (widget: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

/** Loads Cloudflare's script once per page. A failed load is forgotten, so "Try again" loads it afresh. */
export function loadTurnstile(): Promise<TurnstileApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT;
    script.async = true;
    script.dataset.turnstile = "selestial";
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("no api")));
    script.onerror = () => reject(new Error("load failed"));
    document.head.appendChild(script);
  }).catch((error) => {
    loading = null;
    document.querySelector('script[data-turnstile="selestial"]')?.remove();
    throw error;
  });
  return loading;
}

/** How long a submission waits for the check before giving up: briefly when observing, long enough for a person when enforcing. */
const WAIT_MS = { observe: 10_000, enforce: 120_000 } as const;

export type TurnstileStatus = "idle" | "checking" | "failed";

export type TurnstileControl = {
  /** A fresh token for this submission, or null when there is none (observe: send anyway; enforce: don't send). */
  token: () => Promise<string | null>;
  /** Forget the last token (the server used it or refused it): the next submission is checked afresh. */
  reset: () => void;
  status: TurnstileStatus;
  /** The element the widget lives in. Render it inside the form. */
  slot: React.ReactNode;
};

export function useTurnstile(widget: TurnstileWidget | null): TurnstileControl {
  const container = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);
  const api = useRef<TurnstileApi | null>(null);
  const waiting = useRef<{ resolve: (token: string | null) => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  const used = useRef(false);
  const refreshed = useRef(false);
  const [status, setStatus] = useState<TurnstileStatus>("idle");

  const settle = useCallback((token: string | null) => {
    const pending = waiting.current;
    if (!pending) return;
    waiting.current = null;
    clearTimeout(pending.timer);
    pending.resolve(token);
  }, []);

  const fail = useCallback(() => {
    setStatus("failed");
    settle(null);
  }, [settle]);

  /** An expired or timed-out challenge is refreshed once without asking; a second time, the visitor decides. */
  const refreshOnce = useCallback(() => {
    if (!refreshed.current && api.current && id.current && waiting.current) {
      refreshed.current = true;
      api.current.reset(id.current);
      api.current.execute(id.current);
      return;
    }
    fail();
  }, [fail]);

  /** Loads the script (once per page) and renders this form's widget, if it isn't rendered yet. */
  const mount = useCallback(async (): Promise<boolean> => {
    if (!widget) return false;
    if (api.current && id.current) return true;
    let turnstile: TurnstileApi;
    try {
      turnstile = await loadTurnstile();
    } catch {
      return false;
    }
    if (!container.current) return false;
    api.current = turnstile;
    id.current ??=
      turnstile.render(container.current, {
        sitekey: widget.siteKey,
        action: widget.action,
        execution: "execute",
        appearance: "interaction-only",
        size: "flexible",
        theme: "light",
        retry: "never",
        "refresh-expired": "never",
        "refresh-timeout": "never",
        "response-field": false,
        callback: (token) => settle(token),
        "error-callback": () => {
          fail();
          return true;
        },
        "expired-callback": refreshOnce,
        "timeout-callback": refreshOnce,
      }) ?? null;
    return id.current !== null;
  }, [widget, settle, fail, refreshOnce]);

  useEffect(() => {
    if (!widget) return;
    void mount();
    return () => {
      settle(null);
      if (api.current && id.current) api.current.remove(id.current);
      id.current = null;
    };
  }, [widget, mount, settle]);

  const reset = useCallback(() => {
    used.current = false;
    refreshed.current = false;
    if (api.current && id.current) api.current.reset(id.current);
  }, []);

  const token = useCallback(async (): Promise<string | null> => {
    if (!widget) return null;
    setStatus("checking");
    // A script that failed to load (a content blocker, a dropped connection) is asked for again on each submission.
    if (!(await mount()) || !api.current || !id.current) {
      setStatus("failed");
      return null;
    }
    const turnstile = api.current;
    const widgetId = id.current;
    if (used.current) turnstile.reset(widgetId);
    used.current = true;
    refreshed.current = false;
    const result = await new Promise<string | null>((resolve) => {
      settle(null);
      waiting.current = { resolve, timer: setTimeout(() => fail(), WAIT_MS[widget.mode]) };
      turnstile.execute(widgetId);
    });
    setStatus(result ? "idle" : "failed");
    return result;
  }, [widget, mount, settle, fail]);

  const slot = widget ? <div ref={container} data-turnstile-slot={widget.action} className="empty:hidden" /> : null;
  return { token, reset, status, slot };
}

/** What the visitor sees while the check runs and when it failed. Announced to assistive technology. */
export function TurnstileNotice({ status, enforce, onRetry }: { status: TurnstileStatus; enforce: boolean; onRetry: () => void }) {
  return (
    <div aria-live="polite" className="empty:hidden">
      {status === "checking" ? <p className="mt-3 text-sm text-muted-foreground">Checking your request…</p> : null}
      {status === "failed" && enforce ? (
        <div role="alert" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-strong">
          <span>We couldn’t verify your request. Your answers are still here. Please try again.</span>
          <button type="button" onClick={onRetry} className="font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            Try again
          </button>
        </div>
      ) : null}
    </div>
  );
}
