/**
 * A signed-in person confirms when their session last used each factor (convex/lib/signInFactors.ts).
 *
 * The app calls `confirm` with its current session token when the person signs in and whenever their
 * factor times change (after a two-step code, a re-confirmation, or turning two-step on). The token's
 * signature is checked against the issuer's published keys, and it must be the caller's own sign-in and
 * session, so nobody can record times for someone else, or better times than the sign-in service issued.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { signedInAction } from "./lib/builders";
import { userError } from "./lib/errors";
import { allow } from "./lib/rateLimit";
import { sessionIdOf, verifySessionToken } from "./lib/signInFactors";

type Jwk = JsonWebKey & { kid?: string };

const KEY_CACHE_MS = 10 * 60_000;
const keyCache = new Map<string, { at: number; keys: Jwk[] }>();

async function issuerKeys(issuer: string, refresh: boolean): Promise<Jwk[]> {
  const cached = keyCache.get(issuer);
  if (!refresh && cached && Date.now() - cached.at < KEY_CACHE_MS) return cached.keys;
  const response = await fetch(`${issuer.replace(/\/$/, "")}/.well-known/jwks.json`);
  if (!response.ok) throw userError("The sign-in service's keys couldn't be read. Try again in a minute.", "limit");
  const body = (await response.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  keyCache.set(issuer, { at: Date.now(), keys });
  return keys;
}

export const confirm = signedInAction({
  args: { token: v.string() },
  handler: async (ctx, args): Promise<{ recorded: boolean; reason?: string }> => {
    const sessionId = sessionIdOf(ctx.identity);
    if (!sessionId) return { recorded: false, reason: "This sign-in has no session id." };
    if (args.token.length > 8192) return { recorded: false, reason: "That isn't a session token." };
    const expect = { issuer: ctx.identity.issuer, subject: ctx.identity.subject, sessionId };
    let verified = await verifySessionToken(args.token, expect, await issuerKeys(ctx.identity.issuer, false), Date.now());
    // A key the cache hasn't seen yet: the sign-in service may have rotated its keys.
    if ("refused" in verified && verified.refused === "unknown signing key") verified = await verifySessionToken(args.token, expect, await issuerKeys(ctx.identity.issuer, true), Date.now());
    if ("refused" in verified) {
      // A token that is old or early is ordinary. One that is not genuine, or is someone else's, is a security event:
      // counted per account and hour, with the fixed reason only, never the token.
      if (verified.refused !== "expired" && verified.refused !== "not valid yet") {
        await ctx.runMutation(internal.securityEvents.note, { signal: "sign_in.confirmation_refused", account: ctx.identity.subject, detail: verified.refused, countBy: `${ctx.identity.subject}:${verified.refused}` }).catch(() => undefined);
      }
      return { recorded: false, reason: `The session token was refused: ${verified.refused}.` };
    }
    await ctx.runMutation(internal.signInFactors.record, { tokenIdentifier: ctx.identity.tokenIdentifier, ...verified });
    return { recorded: true };
  },
});

/** Only `confirm` calls this, after verifying the token. Keeps the latest times for the session. */
export const record = internalMutation({
  args: { tokenIdentifier: v.string(), sessionId: v.string(), firstFactorAt: v.union(v.number(), v.null()), secondFactorAt: v.union(v.number(), v.null()), issuedAt: v.number() },
  handler: async (ctx, args) => {
    if (!(await allow(ctx, `signInFactors:${args.sessionId}`, 30, 60 * 60_000))) throw userError("Too many sign-in confirmations. Try again later.", "limit");
    const rows = await ctx.db
      .query("signInFactors")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .take(5);
    const existing = rows.find((row) => row.tokenIdentifier === args.tokenIdentifier);
    const now = Date.now();
    const fields = { firstFactorAt: args.firstFactorAt, secondFactorAt: args.secondFactorAt, tokenIssuedAt: args.issuedAt, recordedAt: now };
    if (!existing) {
      await ctx.db.insert("signInFactors", { tokenIdentifier: args.tokenIdentifier, sessionId: args.sessionId, ...fields });
      return null;
    }
    // An older token never replaces a newer one.
    if (existing.tokenIssuedAt > args.issuedAt) return null;
    await ctx.db.patch(existing._id, fields);
    return null;
  },
});
