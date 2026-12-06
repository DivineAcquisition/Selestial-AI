/**
 * Which sign-in token the record (Convex) is sent.
 *
 * The record needs the person's email and whether it is confirmed (invitations, company setup) and, for the
 * staff console, support access and the team two-step rule, the session id (`sid`) that the session's
 * verified factor times are recorded against (convex/lib/signInFactors.ts). The session token carries
 * `sid` and `fva`; the "convex" template does not carry `fva` (checked on the development instance on
 * December 6, 2026). So the session token is used once the sign-in instance adds the record's claims to it
 * (`aud: "convex"`, `email`, `email_verified`, `name`: docs/foundation/03-authentication.md, "Session token
 * claims"). Until it does, the template is used as before, and the server refuses anything that needs
 * factor evidence (fail closed).
 *
 * The server verifies whichever token arrives; nothing decided here is trusted.
 */
export const RECORD_TEMPLATE = "convex";

/** The claims of a JWT, unverified. Null when it is not a JWT. Used only to choose a token, never to trust one. */
export function unverifiedClaims(token: string | null | undefined): Record<string, unknown> | null {
  const part = token?.split(".")[1];
  if (!part) return null;
  try {
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const json = typeof atob === "function" ? atob(base64) : Buffer.from(base64, "base64").toString("binary");
    const parsed: unknown = JSON.parse(decodeURIComponent(Array.from(json, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`).join("")));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Whether a session token already carries everything the record reads from the template. */
export function sessionTokenServesRecord(token: string | null | undefined): boolean {
  const claims = unverifiedClaims(token);
  if (!claims) return false;
  const aud = claims.aud;
  const audienceOk = aud === RECORD_TEMPLATE || (Array.isArray(aud) && aud.includes(RECORD_TEMPLATE));
  return audienceOk && typeof claims.email === "string" && claims.email.length > 0 && "email_verified" in claims && "fva" in claims && typeof claims.sid === "string";
}

type GetToken = (options?: { template?: string; skipCache?: boolean }) => Promise<string | null>;

/** The token to send to the record: the session token when it serves, otherwise the template. */
export async function recordToken(getToken: GetToken, skipCache: boolean): Promise<string | null> {
  const session = await getToken({ skipCache }).catch(() => null);
  if (sessionTokenServesRecord(session)) return session;
  return getToken({ template: RECORD_TEMPLATE, skipCache });
}
