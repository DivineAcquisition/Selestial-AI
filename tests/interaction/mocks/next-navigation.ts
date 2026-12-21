/**
 * Stands in for "next/navigation" in the interaction harness: the address is the page's own, moved with the History API.
 * As in Next.js, a pushState or replaceState (and the browser's Back) re-renders whatever reads the address.
 */
import { useMemo, useSyncExternalStore } from "react";

const CHANGE = "harness:locationchange";
if (typeof window !== "undefined" && !(window as Window & { __historyPatched?: boolean }).__historyPatched) {
  (window as Window & { __historyPatched?: boolean }).__historyPatched = true;
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    window.history[method] = (...args: Parameters<History["pushState"]>) => {
      original(...args);
      window.dispatchEvent(new Event(CHANGE));
    };
  }
  window.addEventListener("popstate", () => window.dispatchEvent(new Event(CHANGE)));
}

const subscribe = (listener: () => void) => {
  window.addEventListener(CHANGE, listener);
  return () => window.removeEventListener(CHANGE, listener);
};
const searchNow = () => window.location.search;
const pathNow = () => window.location.pathname;

export function usePathname() {
  return useSyncExternalStore(subscribe, pathNow, pathNow);
}
export function useSearchParams() {
  const search = useSyncExternalStore(subscribe, searchNow, searchNow);
  return useMemo(() => new URLSearchParams(search), [search]);
}
export function useParams() {
  return {};
}
export function useRouter() {
  return {
    push: (href: string) => window.history.pushState(null, "", href),
    replace: (href: string) => window.history.replaceState(null, "", href),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
    refresh: () => undefined,
    prefetch: () => undefined,
  };
}
export function redirect(href: string): never {
  throw new Error(`redirect to ${href}`);
}
export function notFound(): never {
  throw new Error("not found");
}
