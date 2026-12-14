"use client";

/**
 * Whether the browser says it is online (section 26). Read from the browser's own online and offline events, so it
 * needs no provider and is safe on any screen. Rendered on the server it is "online": nothing is ever shown as
 * waiting until the browser itself says the connection is gone.
 */
import { useSyncExternalStore } from "react";

function subscribe(changed: () => void) {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}
