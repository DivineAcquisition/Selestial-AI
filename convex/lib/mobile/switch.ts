/**
 * The switch for everything the mobile app added to the backend (docs/mobile/00-architecture.md). Off unless this deployment
 * sets MOBILE_APP=on. Off, its functions refuse, no phone can register, and no notice is written or pushed: a release that
 * carries this code changes nothing until somebody turns it on. Push needs MOBILE_PUSH=on as well (./push.ts).
 */
import { userError } from "../errors";

export function mobileAppOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env.MOBILE_APP ?? "").trim() === "on";
}

export const MOBILE_OFF_WORDS = "The Selestial mobile app isn't turned on here yet. Use Selestial in the browser.";

/** First line of every function only the app calls. */
export function requireMobileApp(): void {
  if (!mobileAppOn()) throw userError(MOBILE_OFF_WORDS, "not_allowed");
}
