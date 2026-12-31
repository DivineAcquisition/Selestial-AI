/**
 * When a sign-in last confirmed each factor: the evidence behind two-step checks for staff, support
 * sessions and the Owner's team rule.
 *
 * The sign-in service puts it in the session token's `fva` claim: [minutes since the first factor,
 * minutes since the second factor], -1 for never. The record's runtime does not pass that claim on: on a
 * real backend (December 6, 2026) the identity carried the token's text and number claims (`sid`, `sts`,
 * `v`) but no `fva`, which is a list. Checks that read only the identity therefore never saw a second
 * factor, and refused (they failed closed, but nobody could pass them).
 *
 * So a sign-in confirms its factors once per change through `signInFactors.confirm`: an action that is
 * handed the same session token, verifies its signature against the issuer's published keys, checks it
 * belongs to the caller's own sign-in and session, and records the absolute times in `signInFactors`.
 * `withFactorEvidence` adds those times back to the identity as `fva`, so every check keeps reading one
 * claim. A token whose identity already carries `fva` (the test harness; a future runtime) is used as is.
 * Nothing here can raise what a token says: a missing or unverifiable confirmation leaves `fva` absent,
 * and every check refuses an identity without it.
 */
import type { UserIdentity } from "convex/server";

import type { MutationCtx, QueryCtx } from "../_generated/server";

const MINUTE = 60_000;

/** The `fva` claim as two numbers, or null when the identity does not carry it in a readable form. */
export function fvaOf(identity: UserIdentity): [number, number] | null {
  let fva: unknown = (identity as unknown as Record<string, unknown>).fva;
  if (typeof fva === "string") {
    try {
      fva = JSON.parse(fva);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(fva) || fva.length < 2) return null;
  const first = Number(fva[0]);
  const second = Number(fva[1]);
  return Number.isFinite(first) && Number.isFinite(second) ? [first, second] : null;
}

/** The session id the sign-in service put in the token (`sid`), or null. */
export function sessionIdOf(identity: UserIdentity): string | null {
  const sid = (identity as unknown as Record<string, unknown>).sid;
  return typeof sid === "string" && sid.length > 0 ? sid : null;
}

function ageFrom(at: number | null, now: number): number {
  return at === null ? -1 : Math.max(0, Math.floor((now - at) / MINUTE));
}

/**
 * The identity with `fva` filled in from this session's verified confirmation, when the token itself didn't
 * carry it. Unchanged when there is no confirmation for this session and sign-in.
 */
export async function withFactorEvidence(ctx: QueryCtx | MutationCtx, identity: UserIdentity): Promise<UserIdentity> {
  const carried = fvaOf(identity);
  // A runtime that forwards `fva` as [-1, -1] is saying nothing useful. The recorded confirmation still counts.
  if (carried && carried.some((age) => age >= 0)) return identity;
  const sessionId = sessionIdOf(identity);
  // Some runtimes pass the session id on actions and drop it on queries and mutations. The confirmation
  // is still this person's, keyed by the token identifier the verified sign-in carries.
  const rows = sessionId
    ? await ctx.db
        .query("signInFactors")
        .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
        .take(5)
    : await ctx.db
        .query("signInFactors")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
        .take(5);
  const row = rows.find((candidate) => candidate.tokenIdentifier === identity.tokenIdentifier);
  if (!row) return identity;
  const now = Date.now();
  return { ...identity, fva: [ageFrom(row.firstFactorAt, now), ageFrom(row.secondFactorAt, now)] } as UserIdentity;
}

// ── Verifying the session token handed to signInFactors.confirm ───────────────────────────────────

export type VerifiedFactors = { sessionId: string; firstFactorAt: number | null; secondFactorAt: number | null; issuedAt: number };

type Jwk = JsonWebKey & { kid?: string };

function base64UrlBytes(part: string): Uint8Array<ArrayBuffer> {
  const base64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function jsonPart(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlBytes(part)));
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Allowed clock difference between the sign-in service and the record, in seconds. */
const SKEW_SECONDS = 30;

/**
 * Checks a session token's RS256 signature with the issuer's keys and that it is the caller's own: same
 * issuer, same person, same session, not expired. Returns the factor times it states, or a reason.
 */
export async function verifySessionToken(
  token: string,
  expect: { issuer: string; subject: string; sessionId: string },
  keys: Jwk[],
  now: number,
): Promise<VerifiedFactors | { refused: string }> {
  const parts = token.split(".");
  if (parts.length !== 3) return { refused: "not a signed token" };
  const header = jsonPart(parts[0]);
  const claims = jsonPart(parts[1]);
  if (!header || !claims) return { refused: "unreadable token" };
  if (header.alg !== "RS256") return { refused: "unexpected signing method" };
  const jwk = keys.find((key) => key.kid === header.kid && key.kty === "RSA");
  if (!jwk) return { refused: "unknown signing key" };
  let valid = false;
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64UrlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch {
    valid = false;
  }
  if (!valid) return { refused: "signature does not verify" };
  const seconds = Math.floor(now / 1000);
  if (String(claims.iss ?? "").replace(/\/$/, "") !== expect.issuer.replace(/\/$/, "")) return { refused: "another issuer" };
  if (claims.sub !== expect.subject) return { refused: "another person" };
  if (claims.sid !== expect.sessionId) return { refused: "another session" };
  if (typeof claims.exp !== "number" || claims.exp + SKEW_SECONDS < seconds) return { refused: "expired" };
  if (typeof claims.nbf === "number" && claims.nbf - SKEW_SECONDS > seconds) return { refused: "not valid yet" };
  if (typeof claims.iat !== "number" || claims.iat - SKEW_SECONDS > seconds) return { refused: "no issue time" };
  const fva = Array.isArray(claims.fva) && claims.fva.length >= 2 ? claims.fva.map(Number) : null;
  if (!fva || !fva.slice(0, 2).every(Number.isFinite)) return { refused: "the token does not say when factors were confirmed" };
  // The claim counts whole minutes, so each time is placed at the earliest it could have been.
  const issuedAt = Math.min(claims.iat, seconds) * 1000;
  const at = (age: number) => (age < 0 ? null : issuedAt - (age + 1) * MINUTE);
  return { sessionId: expect.sessionId, firstFactorAt: at(fva[0]), secondFactorAt: at(fva[1]), issuedAt };
}
