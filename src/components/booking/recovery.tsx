"use client";

/**
 * A booking page part of which never loaded, usually because the connection dropped. It is a cleaning company's page, so
 * nothing here is about Selestial. The booking itself is safe on the server: loading the page again shows it, so that is done
 * once by itself, and never again and again.
 */
import { useEffect, useState } from "react";

import { RELOAD_AFTER, RELOAD_KEY } from "./reload";

/** Whether this tab may load itself again now. It may not when it just did, or when the browser keeps nothing to tell by. */
function mayReload(): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < RELOAD_AFTER) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

export function BookingRecovery() {
  const [reloading, setReloading] = useState(false);
  useEffect(() => {
    // Without a connection a reload would show the browser's own error page: it waits for the connection instead.
    const reload = () => {
      if (!mayReload()) return;
      setReloading(true);
      window.location.reload();
    };
    if (navigator.onLine) {
      const timer = window.setTimeout(reload, 600);
      return () => window.clearTimeout(timer);
    }
    window.addEventListener("online", reload);
    return () => window.removeEventListener("online", reload);
  }, []);
  return (
    <main className="grid min-h-screen place-items-center bg-white px-4 text-center">
      <div className="max-w-md space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">This page didn&apos;t finish loading</h1>
        <p role="alert" className="text-sm leading-6 text-zinc-600">
          Check your connection, then reload. Your booking is saved. If you just paid, please don&apos;t pay again: the page shows your payment once it loads.
        </p>
        <button type="button" disabled={reloading} onClick={() => { setReloading(true); window.location.reload(); }} className="min-h-11 rounded-lg bg-zinc-900 px-5 py-3 text-sm font-medium text-white">
          {reloading ? "Loading…" : "Reload the page"}
        </button>
      </div>
    </main>
  );
}
