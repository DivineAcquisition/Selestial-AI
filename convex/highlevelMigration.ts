/**
 * Moves HighLevel installs that Quality made on its own (`qualityConnections` + `qualityCredentials`, provider
 * "highlevel") onto the company's shared connection (`highlevelConnections` + `highlevelCredentials`). No reinstall.
 *
 * - Only Quality was ever allowed to read these, so the moved connection lets Quality alone read; the Owner can let
 *   other agents in from Settings › Connected apps › HighLevel. Nothing is newly read and no history is imported.
 * - The tokens are re-sealed under the new connection's id (sealing binds a secret to the row that owns it), then
 *   Quality's copy is deleted. A row whose tokens can't be read is moved as "reconnect required", never guessed at.
 * - Safe to run again: a row already linked is skipped.
 *
 * Run once after deploy:  npx convex run highlevelMigration:run
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { recordEvent } from "./lib/events";
import { DEFAULT_SETUP, type HighLevelCapabilities } from "./lib/highlevel/schema";
import { seal, unseal } from "./lib/recruiter/secrets";

const SYSTEM = { kind: "system" as const };
const STATUS = { checking: "checking", connected: "connected", error: "needs_attention", expired: "reconnect_required" } as const;

async function moveOne(ctx: MutationCtx, row: Doc<"qualityConnections">): Promise<"moved" | "moved_reconnect" | "skipped"> {
  if (row.provider !== "highlevel" || row.highlevelConnectionId || row.status === "disconnected" || !row.externalId) return "skipped";
  const locationId = row.externalId;
  const taken = (await ctx.db.query("highlevelConnections").withIndex("by_location", (q) => q.eq("locationId", locationId)).take(10)).find((c) => c.status !== "disconnected");
  if (taken && taken.companyId !== row.companyId) return "skipped";
  const credential = await ctx.db.query("qualityCredentials").withIndex("by_connection", (q) => q.eq("connectionId", row._id)).first();
  const refresh = credential ? await unseal(credential.sealedKey, row._id) : null;
  const access = credential?.sealedAccess ? await unseal(credential.sealedAccess, row._id) : null;
  const c = row.capabilities;
  const capabilities: HighLevelCapabilities = { messages: c.readMessages, calls: c.readCallMetadata, transcripts: c.readTranscripts, contacts: "unknown", opportunities: "not_used", appointments: "not_used", webhooks: c.webhooks, send: "not_used" };
  const status = refresh ? STATUS[row.status as keyof typeof STATUS] ?? "needs_attention" : "reconnect_required";
  const connectionId =
    taken?._id ??
    (await ctx.db.insert("highlevelConnections", {
      companyId: row.companyId,
      locationId,
      status,
      ...(status === "reconnect_required" ? { problem: "Reconnect HighLevel so Selestial can keep reading it." } : row.problem ? { problem: row.problem } : {}),
      capabilities,
      // The scopes of the old read-only install weren't kept. Writing needs the app installed again with its new scopes.
      scopes: [],
      setup: { ...DEFAULT_SETUP, history: "none", records: undefined, agents: ["quality"], activatedAt: row.connectedAt },
      connectedAt: row.connectedAt,
      connectedBy: row.connectedBy,
      readFrom: row.readFrom,
      ...(row.syncCursor !== undefined ? { syncCursor: row.syncCursor } : {}),
      failures: row.failures,
      ...(row.lastSyncAt !== undefined ? { lastSyncAt: row.lastSyncAt } : {}),
      ...(row.lastSuccessAt !== undefined ? { lastSuccessAt: row.lastSuccessAt } : {}),
      migratedFrom: row._id,
    }));
  if (refresh && access && credential) {
    const sealedRefresh = await seal(refresh, connectionId);
    const sealedAccess = await seal(access, connectionId);
    if (sealedRefresh && sealedAccess) {
      const prior = await ctx.db.query("highlevelCredentials").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).first();
      if (!prior) await ctx.db.insert("highlevelCredentials", { companyId: row.companyId, connectionId, sealedRefresh, sealedAccess, accessExpiresAt: credential.accessExpiresAt ?? 0, generation: 1, createdAt: Date.now() });
    }
  } else if (refresh && credential) {
    // No access token kept: an expired one makes the first use refresh.
    const sealedRefresh = await seal(refresh, connectionId);
    if (sealedRefresh) await ctx.db.insert("highlevelCredentials", { companyId: row.companyId, connectionId, sealedRefresh, sealedAccess: sealedRefresh, accessExpiresAt: 0, generation: 1, createdAt: Date.now() });
  }
  if (credential) await ctx.db.delete(credential._id);
  await ctx.db.patch(row._id, { highlevelConnectionId: connectionId, leaseUntil: undefined });
  await recordEvent(ctx, { companyId: row.companyId, type: "highlevel.migrated", actor: SYSTEM, subject: { table: "highlevelConnections", id: connectionId } });
  return refresh ? "moved" : "moved_reconnect";
}

export const run = internalMutation({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("qualityConnections").withIndex("by_provider_external", (q) => q.eq("provider", "highlevel")).take(Math.min(200, args.limit ?? 200));
    const counts = { moved: 0, moved_reconnect: 0, skipped: 0 };
    for (const row of rows) counts[await moveOne(ctx, row)] += 1;
    return counts;
  },
});
