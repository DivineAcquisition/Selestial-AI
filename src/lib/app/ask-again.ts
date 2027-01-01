import { useEffect, useState } from "react";

/** How long to wait before each new try, and how long until a page that kept failing may be tried for the person again. */
export const WAITS_MS = [600, 2_000] as const;
const FORGET_MS = 60_000;

/** When pages were last loaded again without being asked to. For the whole tab: a page that keeps failing isn't asked forever. */
let tries: number[] = [];

/**
 * A read the backend couldn't answer just now: it took too long, or it was busy. Nothing was written, so asking again is
 * safe, and usually works. Refusals meant for a person carry data, and asking again wouldn't change them.
 */
export function mayPass(error: unknown): boolean {
  return error instanceof Error && !("data" in error && error.data !== undefined) && /^\[CONVEX Q\(/.test(error.message) && !/ArgumentValidationError|does not match validator|Could not find public function/.test(error.message);
}

/** Loads the page again by itself, twice at most, and says whether it is about to: until then there is nothing for the person to do. */
export function useAskAgain(error: unknown, retry: () => void): boolean {
  const [wait] = useState(() => {
    if (!mayPass(error)) return null;
    tries = tries.filter((at) => at > Date.now() - FORGET_MS);
    return WAITS_MS[tries.length] ?? null;
  });
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (wait === null || asked) return;
    const timer = window.setTimeout(() => {
      tries.push(Date.now());
      setAsked(true);
      retry();
    }, wait);
    return () => window.clearTimeout(timer);
  }, [wait, asked, retry]);
  return wait !== null;
}
