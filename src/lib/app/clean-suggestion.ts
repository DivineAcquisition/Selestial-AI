/**
 * The kind of cleaning a public page was about, kept on this device from sign-up to setup, where it is offered as an
 * answer. It is a suggestion only: nothing is chosen, bought or changed by it, and any other answer clears it.
 */
export const CLEAN_KINDS = ["residential", "commercial", "short_term_rental"] as const;
export type CleanKind = (typeof CLEAN_KINDS)[number];
const KEY = "selestial.clean-suggestion";
const isKind = (value: string | null): value is CleanKind => (CLEAN_KINDS as readonly string[]).includes(value ?? "");

export function rememberCleanKind(search: string): void {
  const kind = new URLSearchParams(search).get("clean");
  if (!isKind(kind)) return;
  try {
    window.localStorage.setItem(KEY, kind);
  } catch {
    // Storage is off: setup asks the question without a suggestion.
  }
}

export function suggestedCleanKind(): CleanKind | null {
  try {
    const value = window.localStorage.getItem(KEY);
    return isKind(value) ? value : null;
  } catch {
    return null;
  }
}

export function forgetCleanKind(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // As above.
  }
}
