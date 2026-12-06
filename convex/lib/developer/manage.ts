/**
 * Ending what a connection or endpoint holds. Shared by the Owner's screens (convex/developer.ts) and Selestial
 * staff's controls (convex/developerStaff.ts).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { ChangedBy } from "./schema";

/** Everything a connection holds stops: its keys are revoked, its endpoints turned off, waiting deliveries cancelled. */
export async function endConnection(ctx: MutationCtx, connection: Doc<"integrationConnections">, by: ChangedBy, reason: string | undefined) {
  const now = Date.now();
  await ctx.db.patch(connection._id, { status: "revoked", revokedAt: now, revokedBy: by, ...(reason ? { revokeReason: reason } : {}) });
  for (const key of await ctx.db
    .query("apiKeys")
    .withIndex("by_connection", (q) => q.eq("connectionId", connection._id))
    .take(200)) {
    if (key.revokedAt === undefined) await ctx.db.patch(key._id, { revokedAt: now, revokedBy: by, revokeReason: "Connection revoked." });
  }
  for (const endpoint of await ctx.db
    .query("webhookEndpoints")
    .withIndex("by_connection", (q) => q.eq("connectionId", connection._id))
    .take(50)) {
    if (endpoint.status === "enabled") await ctx.db.patch(endpoint._id, { status: "disabled", disabledReason: by.kind === "staff" ? "staff" : "owner", disabledAt: now });
    await cancelWaiting(ctx, endpoint._id, "connection_revoked");
  }
}

export async function cancelWaiting(ctx: MutationCtx, endpointId: Id<"webhookEndpoints">, reason: string) {
  const waiting = await ctx.db
    .query("webhookDeliveries")
    .withIndex("by_endpoint_created", (q) => q.eq("endpointId", endpointId))
    .order("desc")
    .take(500);
  for (const row of waiting) if (row.status === "pending") await ctx.db.patch(row._id, { status: "cancelled", cancelledReason: reason, nextAttemptAt: undefined });
}

