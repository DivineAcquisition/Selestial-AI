/**
 * A working Jobber access token for a connection, shared by every Jobber call (the one-time read, the sync,
 * webhooks, the schema check).
 *
 * Jobber rotates refresh tokens: every refresh returns a new one and the old one stops working at once. Two
 * refreshes at the same time would spend the same token twice, and Jobber would end the connection. So the
 * access token (60 minutes) is reused until five minutes before it expires, and only the worker holding the
 * connection's refresh lease may refresh; the others wait for its result. The new refresh token is stored
 * before the access token is used for anything.
 */
// The presenter demo's network firewall, installed for this function file too (convex/presenterFirewall.test.ts).
import "./lib/presenter/identity";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, type ActionCtx } from "./_generated/server";
import { ConnectorError, type Fetcher } from "./lib/connectors/common";
import { ACCESS_MARGIN, jobberApp, refreshTokens } from "./lib/connectors/jobber";
import { randomToken, seal, unseal } from "./lib/recruiter/secrets";

/** Long enough for one refresh call (it times out sooner), short enough that a crashed worker doesn't block for long. */
const LEASE = 60 * 1000;
const accessBinding = (connectionId: Id<"connectorConnections">) => `${connectionId}:access`;

export const claim = internalMutation({
  args: { connectionId: v.id("connectorConnections"), holder: v.string() },
  handler: async (ctx, args): Promise<{ kind: "token"; sealedAccess: string } | { kind: "refresh"; sealed: string } | { kind: "wait" } | { kind: "gone" }> => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.system !== "jobber" || connection.status !== "connected") return { kind: "gone" };
    const credential = await ctx.db
      .query("connectorCredentials")
      .withIndex("by_connection", (q) => q.eq("connectionId", args.connectionId))
      .first();
    if (!credential) return { kind: "gone" };
    const now = Date.now();
    if (credential.sealedAccess && (credential.accessExpiresAt ?? 0) > now + ACCESS_MARGIN) return { kind: "token", sealedAccess: credential.sealedAccess };
    const lease = connection.refreshLease;
    if (lease && lease.until > now && lease.holder !== args.holder) return { kind: "wait" };
    await ctx.db.patch(connection._id, { refreshLease: { holder: args.holder, until: now + LEASE } });
    return { kind: "refresh", sealed: credential.sealed };
  },
});

/**
 * Keeps the tokens a refresh returned. Refused only if another worker has since taken the lease: then the
 * refresh token this worker spent is already superseded and must not overwrite the newer one.
 */
export const store = internalMutation({
  args: { connectionId: v.id("connectorConnections"), holder: v.string(), refreshToken: v.string(), accessToken: v.string(), accessExpiresAt: v.number() },
  handler: async (ctx, args): Promise<boolean> => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status !== "connected") return false;
    const lease = connection.refreshLease;
    if (lease && lease.holder !== args.holder && lease.until > Date.now()) return false;
    const sealed = await seal(args.refreshToken, args.connectionId);
    const sealedAccess = await seal(args.accessToken, accessBinding(args.connectionId));
    if (!sealed || !sealedAccess) return false;
    const credential = await ctx.db
      .query("connectorCredentials")
      .withIndex("by_connection", (q) => q.eq("connectionId", args.connectionId))
      .first();
    const fields = { sealed, sealedAccess, accessExpiresAt: args.accessExpiresAt, createdAt: Date.now() };
    if (credential) await ctx.db.patch(credential._id, fields);
    else await ctx.db.insert("connectorCredentials", { companyId: connection.companyId, connectionId: args.connectionId, ...fields });
    await ctx.db.patch(connection._id, { refreshLease: undefined });
    return true;
  },
});

/** Lets go of the lease after a refresh failed. If Jobber ended the authorization, the Owner must reconnect. */
export const release = internalMutation({
  args: { connectionId: v.id("connectorConnections"), holder: v.string(), ended: v.boolean() },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return null;
    if (connection.refreshLease?.holder === args.holder) await ctx.db.patch(connection._id, { refreshLease: undefined });
    if (args.ended && connection.status === "connected") {
      // A refresh token Jobber refused is worth nothing: it is deleted, and the Owner connects again.
      for (const credential of await ctx.db
        .query("connectorCredentials")
        .withIndex("by_connection", (q) => q.eq("connectionId", connection._id))
        .take(10))
        await ctx.db.delete(credential._id);
      await ctx.db.patch(connection._id, {
        status: "expired",
        problem: "Jobber ended this connection. Connect Jobber again to keep it in sync.",
        ...(connection.sync ? { sync: { ...connection.sync, state: "attention" as const, problem: "Reconnect required." } } : {}),
      });
      // Nothing can be read until the Owner reconnects: stop the sync's queued work.
      await ctx.scheduler.runAfter(0, internal.jobberSync.stopWork, { connectionId: connection._id, reason: "Jobber ended the connection." });
    }
    return null;
  },
});

/** Stores the tokens from a fresh sign-in (convex/connectors.ts jobberCallback). */
export async function sealAccess(connectionId: Id<"connectorConnections">, accessToken: string): Promise<string | null> {
  return seal(accessToken, accessBinding(connectionId));
}

const realWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A working access token, or a ConnectorError saying why there is none ("auth": the Owner must reconnect). */
export async function jobberAccess(ctx: ActionCtx, connectionId: Id<"connectorConnections">, fetcher: Fetcher, wait: (ms: number) => Promise<void> = realWait): Promise<string> {
  const holder = await randomToken();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const claimed = await ctx.runMutation(internal.jobberAccess.claim, { connectionId, holder });
    if (claimed.kind === "gone") throw new ConnectorError("auth", "Jobber isn't connected.");
    if (claimed.kind === "wait") {
      await wait(1000);
      continue;
    }
    if (claimed.kind === "token") {
      const token = await unseal(claimed.sealedAccess, accessBinding(connectionId));
      if (token) return token;
      throw new ConnectorError("failed", "The Jobber sign-in couldn't be read back.");
    }
    const app = jobberApp();
    const secret = await unseal(claimed.sealed, connectionId);
    if (!app || !secret) {
      await ctx.runMutation(internal.jobberAccess.release, { connectionId, holder, ended: false });
      throw new ConnectorError("failed", app ? "The Jobber sign-in couldn't be read back. Connect Jobber again." : "Connecting Jobber isn't available right now.");
    }
    let tokens;
    try {
      tokens = await refreshTokens(app, secret, fetcher);
    } catch (error) {
      const ended = error instanceof ConnectorError && error.kind === "auth";
      await ctx.runMutation(internal.jobberAccess.release, { connectionId, holder, ended });
      throw error;
    }
    // Jobber has already retired the old refresh token: keep the new one before anything else.
    const stored = await ctx.runMutation(internal.jobberAccess.store, { connectionId, holder, ...tokens });
    if (!stored) throw new ConnectorError("failed", "Jobber's new sign-in couldn't be stored safely.");
    return tokens.accessToken;
  }
  throw new ConnectorError("limit", "Jobber's sign-in is being renewed. Try again in a moment.");
}
