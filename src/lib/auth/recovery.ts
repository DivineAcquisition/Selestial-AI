/**
 * Sign-in recovery in the browser (docs/reliability/00-tracker.md, Batch 06). Pure, so it is tested without a
 * browser.
 *
 * - The page a person was on, query included, is where they return after signing in: a checkout or onboarding
 *   return (`?billing=returned&purchase=…`, `?company=…`) must survive the trip. Only a destination `safeNext`
 *   accepts is kept.
 * - When the sign-in service knows the person but the record did not accept their session, the page tries once
 *   by itself, then a person decides. The attempt is remembered for this tab, so recovery can never loop.
 */
import { safeNext } from "./routes";

/** Where to come back to after signing in: the current page with its query, when it is a destination we allow. */
export function returnTo(pathname: string, search: string): string | null {
  return safeNext(`${pathname}${search}`) ?? safeNext(pathname);
}

export const AUTO_RECOVERY_KEY = "selestial.auth.recovery";
/** One automatic attempt per this window. */
export const AUTO_RECOVERY_WINDOW_MS = 2 * 60_000;

type SessionStore = Pick<Storage, "getItem" | "setItem">;

/**
 * Whether this tab may try once more by itself to have its session accepted. Records the attempt when it says yes.
 * Storage that can't be read or written means no automatic attempt: never a loop.
 */
export function mayRecoverAutomatically(store: SessionStore | null, now: number): boolean {
  if (!store) return false;
  try {
    const last = Number(store.getItem(AUTO_RECOVERY_KEY));
    if (Number.isFinite(last) && last > 0 && now - last < AUTO_RECOVERY_WINDOW_MS) return false;
    store.setItem(AUTO_RECOVERY_KEY, String(now));
    return store.getItem(AUTO_RECOVERY_KEY) === String(now);
  } catch {
    return false;
  }
}
