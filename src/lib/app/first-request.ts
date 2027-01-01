/**
 * A request typed on the public site before signing up ("What would you like your team to accomplish?"), carried
 * through sign-up in this browser only. Setup saves it with the company's setup once (convex/setup.ts `firstRequest`)
 * and then drops this copy. It is the owner's own words, shown back to them; nothing starts from it.
 */
export const FIRST_REQUEST_KEY = "selestial.firstRequest";
const MAX = 500;

export function keepFirstRequest(words: string | null | undefined): void {
  const value = (words ?? "").trim().slice(0, MAX);
  if (!value) return;
  try {
    window.localStorage.setItem(FIRST_REQUEST_KEY, value);
  } catch {
    // A browser that keeps nothing: setup asks them again.
  }
}

export function readFirstRequest(): string {
  try {
    return typeof window === "undefined" ? "" : (window.localStorage.getItem(FIRST_REQUEST_KEY) ?? "").slice(0, MAX);
  } catch {
    return "";
  }
}

export function dropFirstRequest(): void {
  try {
    window.localStorage.removeItem(FIRST_REQUEST_KEY);
  } catch {
    // Nothing could have been kept either.
  }
}
