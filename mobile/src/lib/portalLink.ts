/**
 * Reads the portal token out of whatever the cleaner has: the portal link from the office (https://…/c/portal/<token>),
 * the web's connect link (…/work/connect#t=<token>), an app link (selestial-dev://connect?t=<token>) or the bare token.
 * The token is kept in memory only: never stored, logged or put back into the navigation history.
 */
const TOKEN = /^[A-Za-z0-9_.-]{20,400}$/;

export function portalToken(input: string | null | undefined): string | null {
  const text = (input ?? "").trim();
  if (!text) return null;
  const fromPath = /\/c\/portal\/([A-Za-z0-9_.-]+)/.exec(text)?.[1];
  const fromParam = /[#?&]t=([A-Za-z0-9_.-]+)/.exec(text)?.[1];
  const candidate = fromPath ?? fromParam ?? (TOKEN.test(text) ? text : null);
  return candidate && TOKEN.test(candidate) ? candidate : null;
}
