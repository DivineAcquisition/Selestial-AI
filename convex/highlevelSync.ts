/**
 * Reading a company's HighLevel sub-account: webhooks as they arrive, a ten-minute sync that catches what a webhook
 * missed, re-checks for call transcriptions HighLevel writes late, and the one-time 30-day history import.
 *
 * Every path records through convex/lib/highlevel/ingest.ts, kept once per HighLevel message id, so a webhook, a
 * sync and the import can overlap without a message being counted twice. Nothing is read before the Owner activates.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type ActionCtx } from "./_generated/server";
import { endConnection, highLevelAccess, mirrorToQuality } from "./highlevel";
import { highLevelApp, highLevelClient, HighLevelError, parseHighLevelMessage, type HighLevelApi, type HighLevelMessage } from "./lib/highlevel/client";
import { applyTranscript, recordMessage } from "./lib/highlevel/ingest";
import { applyHighLevelTranscription, markUnavailable } from "./lib/quality/comms/ingest";

const MINUTE = 60_000;
const SYSTEM = { kind: "system" as const };
/** How long a sync may hold the connection before another may start. */
const LEASE = 5 * MINUTE;
/** Pages of 100 read per sync, per channel group. The rest is read on the next sync. */
const PAGES_PER_SYNC = 5;
/** Re-read this far behind the cursor: HighLevel can add a message with a slightly earlier time. Duplicates change nothing. */
const OVERLAP = 10 * MINUTE;
/** Transcriptions looked for per sync: a busy day's calls, well inside HighLevel's 100 requests per 10 seconds. */
const TRANSCRIPT_CHECKS_PER_SYNC = 50;

const messageValidator = v.object({
  id: v.string(),
  kind: v.union(v.literal("call"), v.literal("sms"), v.literal("email"), v.literal("voicemail"), v.literal("other")),
  direction: v.union(v.literal("incoming"), v.literal("outgoing")),
  body: v.string(),
  subject: v.optional(v.string()),
  contactId: v.optional(v.string()),
  conversationId: v.optional(v.string()),
  locationId: v.optional(v.string()),
  occurredAt: v.number(),
  callDuration: v.optional(v.number()),
  callStatus: v.optional(v.string()),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
  source: v.optional(v.string()),
  userId: v.optional(v.string()),
});
const sentenceValidator = v.object({ channel: v.union(v.number(), v.null()), start: v.number(), end: v.number(), text: v.string() });

// ── Webhooks ─────────────────────────────────────────────────────────────────────────────────────

/** One verified delivery (convex/http.ts POST /webhooks/highlevel). Kept by its webhook id, so a retry changes nothing twice. */
export const webhook = internalMutation({
  args: { body: v.string() },
  handler: async (ctx, args): Promise<string> => {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(args.body) as Record<string, unknown>;
    } catch {
      return "unreadable";
    }
    const locationId = typeof payload.locationId === "string" ? payload.locationId : null;
    if (!locationId) return "no location";
    const connection = (await ctx.db.query("highlevelConnections").withIndex("by_location", (q) => q.eq("locationId", locationId)).take(10)).find((c) => c.status !== "disconnected");
    if (!connection) return "not a connected location";
    const type = String(payload.type ?? "unknown").slice(0, 60);
    const deliveryId = typeof payload.webhookId === "string" ? payload.webhookId : typeof payload.messageId === "string" ? `${type}:${payload.messageId}` : null;
    if (deliveryId) {
      const seen = await ctx.db.query("highlevelDeliveries").withIndex("by_connection_delivery", (q) => q.eq("connectionId", connection._id).eq("deliveryId", deliveryId)).first();
      if (seen) return "duplicate";
      await ctx.db.insert("highlevelDeliveries", { connectionId: connection._id, deliveryId: deliveryId.slice(0, 200), type, receivedAt: Date.now() });
    }
    if (type === "UNINSTALL") {
      // The tokens no longer work; forget them now. The Owner sees why and can install again.
      await endConnection(ctx, connection, SYSTEM, "highlevel.uninstalled", "reconnect_required", "The Selestial app was removed in HighLevel. Install it again to keep agents informed.");
      return "uninstalled";
    }
    if (type === "LocationUpdate") {
      if (typeof payload.name === "string" && payload.name.trim()) await ctx.db.patch(connection._id, { locationName: payload.name.trim().slice(0, 120) });
      return "location updated";
    }
    if (type !== "InboundMessage" && type !== "OutboundMessage") return "ignored";
    if (connection.status === "reconnect_required") return "reconnect required";
    if (connection.capabilities.webhooks !== "available") await ctx.db.patch(connection._id, { capabilities: { ...connection.capabilities, webhooks: "available" } });
    const message = parseHighLevelMessage(payload);
    if (!message) return "unreadable";
    const recorded = await recordMessage(ctx, connection, message);
    return recorded ? (recorded.created ? message.kind : "duplicate message") : "not read";
  },
});

// ── Sync ─────────────────────────────────────────────────────────────────────────────────────────

export const syncBegin = internalMutation({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.setup.activatedAt === undefined) return null;
    if (connection.status === "disconnected" || connection.status === "reconnect_required" || connection.status === "checking") return null;
    const now = Date.now();
    if (connection.leaseUntil !== undefined && connection.leaseUntil > now) return null;
    await ctx.db.patch(connection._id, { leaseUntil: now + LEASE, lastSyncAt: now });
    const due = await ctx.db.query("highlevelMessages").withIndex("by_connection_transcript_check", (q) => q.eq("connectionId", connection._id).gt("transcriptCheckAt", 0).lte("transcriptCheckAt", now)).take(TRANSCRIPT_CHECKS_PER_SYNC);
    return { since: Math.max(connection.readFrom, connection.setup.activatedAt, (connection.syncCursor ?? connection.setup.activatedAt) - OVERLAP), recheck: due.map((m) => m.messageId) };
  },
});

export const syncApply = internalMutation({
  args: { connectionId: v.id("highlevelConnections"), messages: v.array(messageValidator), transcripts: v.array(v.object({ messageId: v.string(), sentences: v.array(sentenceValidator) })) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    // A sync already reading when the Owner disconnected, or the app was removed in HighLevel, keeps nothing it read
    // after that (platform review P3-064).
    if (!connection || connection.status === "disconnected" || connection.status === "reconnect_required") return 0;
    let created = 0;
    for (const m of args.messages) if ((await recordMessage(ctx, connection, m))?.created) created += 1;
    for (const t of args.transcripts) {
      const row = await ctx.db.query("highlevelMessages").withIndex("by_connection_message", (q) => q.eq("connectionId", connection._id).eq("messageId", t.messageId)).first();
      if (!row || row.transcript !== "waiting") continue;
      const outcome = await applyTranscript(ctx, row, t.sentences);
      // Quality's copy follows the same answer, so it is never fetched twice.
      const comm = row.qualityCommId ? await ctx.db.get(row.qualityCommId) : null;
      const reader = comm ? await ctx.db.get(comm.connectionId) : null;
      if (comm && reader) {
        if (outcome === "unavailable") await markUnavailable(ctx, comm);
        else if (outcome === "stored") await applyHighLevelTranscription(ctx, reader, comm, t.sentences);
      }
    }
    return created;
  },
});

export const syncFinish = internalMutation({
  args: { connectionId: v.id("highlevelConnections"), ok: v.boolean(), cursor: v.optional(v.number()), problem: v.optional(v.string()), refused: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status === "disconnected") return null;
    const now = Date.now();
    if (args.ok) {
      await ctx.db.patch(connection._id, { leaseUntil: undefined, lastSuccessAt: now, failures: 0, ...(connection.status === "needs_attention" ? { status: "connected" as const, problem: undefined } : {}), ...(args.cursor !== undefined ? { syncCursor: Math.max(connection.syncCursor ?? 0, args.cursor) } : {}) });
    } else if (args.refused) {
      await endConnection(ctx, connection, SYSTEM, "highlevel.reconnect_required", "reconnect_required", "HighLevel ended Selestial's access. Reconnect HighLevel to keep agents informed.");
    } else {
      // A passing outage is not a broken connection: it says so only after several syncs in a row fail.
      const failures = connection.failures + 1;
      await ctx.db.patch(connection._id, { leaseUntil: undefined, failures, ...(failures >= 3 ? { status: "needs_attention" as const, problem: args.problem ?? "HighLevel could not be reached. Selestial keeps trying." } : {}) });
    }
    await mirrorToQuality(ctx, connection._id);
    return null;
  },
});

type Window = { from: number; to: number; historical?: boolean };

/**
 * Reads the location's messages in [from, to), oldest first, both channel groups (HighLevel exports email apart from
 * everything else). Returns the time read up to: `to` when the window is finished, otherwise the last message read.
 */
async function readWindow(ctx: ActionCtx, connectionId: Id<"highlevelConnections">, api: HighLevelApi, locationId: string, window: Window): Promise<{ upTo: number; read: number }> {
  let upTo = window.to;
  let read = 0;
  for (const channel of [undefined, "email" as const]) {
    let cursor: string | undefined;
    let last = window.from;
    let pages = 0;
    do {
      const page = await api.exportMessages(locationId, { channel, from: window.from, to: window.to, cursor });
      const usable: HighLevelMessage[] = page.messages.filter((m) => m.kind !== "other" && m.occurredAt >= window.from && m.occurredAt < window.to);
      if (usable.length) await ctx.runMutation(internal.highlevelSync.syncApply, { connectionId, messages: usable, transcripts: [] });
      read += usable.length;
      for (const m of page.messages) last = Math.max(last, m.occurredAt);
      cursor = page.next ?? undefined;
      pages += 1;
    } while (cursor && pages < PAGES_PER_SYNC);
    // Unfinished: the next run starts from the last message read in this group.
    if (cursor) upTo = Math.min(upTo, last);
  }
  return { upTo, read };
}

export const sync = internalAction({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args): Promise<null> => {
    const begun = await ctx.runMutation(internal.highlevelSync.syncBegin, args);
    if (!begun) return null;
    const app = highLevelApp();
    try {
      const found = await highLevelAccess(ctx, args.connectionId);
      if (!found || !app) throw new HighLevelError("unauthorized", "HighLevel isn't available on Selestial right now.");
      const api = highLevelClient(found.token, app.version);
      const { upTo } = await readWindow(ctx, args.connectionId, api, found.locationId, { from: begun.since, to: Date.now() });
      const transcripts = [];
      for (const messageId of begun.recheck) transcripts.push({ messageId, sentences: await api.transcription(found.locationId, messageId) });
      if (transcripts.length) await ctx.runMutation(internal.highlevelSync.syncApply, { connectionId: args.connectionId, messages: [], transcripts });
      await ctx.runMutation(internal.highlevelSync.syncFinish, { connectionId: args.connectionId, ok: true, cursor: upTo });
      // Then what the Owner chose to have written into HighLevel, if anything (convex/highlevelMirror.ts).
      await ctx.scheduler.runAfter(0, internal.highlevelMirror.run, { connectionId: args.connectionId });
    } catch (error) {
      const refused = error instanceof HighLevelError && error.kind === "unauthorized";
      await ctx.runMutation(internal.highlevelSync.syncFinish, { connectionId: args.connectionId, ok: false, refused, problem: refused ? undefined : "HighLevel could not be reached. Selestial keeps trying." });
    }
    return null;
  },
});

// ── The 30-day history, once ─────────────────────────────────────────────────────────────────────

export const historyProgress = internalMutation({
  args: { connectionId: v.id("highlevelConnections"), cursor: v.number(), read: v.number(), done: v.boolean(), failed: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection?.history || connection.history.state !== "running") return null;
    const history = { ...connection.history, cursor: args.cursor, read: connection.history.read + args.read, ...(args.done || args.failed ? { state: args.failed ? ("failed" as const) : ("done" as const), finishedAt: Date.now() } : {}) };
    await ctx.db.patch(connection._id, { history });
    return null;
  },
});

/** Reads the 30 days before activation, a few pages per run, as context only (recordMessage marks them historical). */
export const importHistory = internalAction({
  args: { connectionId: v.id("highlevelConnections"), attempt: v.optional(v.number()) },
  handler: async (ctx, args): Promise<null> => {
    const connection = await ctx.runQuery(internal.highlevel.connectionFor, { connectionId: args.connectionId });
    if (!connection?.history || connection.history.state !== "running" || connection.setup.activatedAt === undefined) return null;
    if (connection.status === "disconnected" || connection.status === "reconnect_required") return null;
    const app = highLevelApp();
    const from = connection.history.cursor ?? connection.readFrom;
    const to = connection.setup.activatedAt;
    try {
      const found = await highLevelAccess(ctx, args.connectionId);
      if (!found || !app) throw new HighLevelError("unauthorized", "HighLevel isn't available on Selestial right now.");
      const api = highLevelClient(found.token, app.version);
      const { upTo, read } = await readWindow(ctx, args.connectionId, api, found.locationId, { from, to });
      const done = upTo >= to;
      await ctx.runMutation(internal.highlevelSync.historyProgress, { connectionId: args.connectionId, cursor: upTo, read, done });
      if (!done) await ctx.scheduler.runAfter(30_000, internal.highlevelSync.importHistory, { connectionId: args.connectionId });
    } catch (error) {
      const attempt = (args.attempt ?? 0) + 1;
      const refused = error instanceof HighLevelError && error.kind === "unauthorized";
      if (refused || attempt >= 5) await ctx.runMutation(internal.highlevelSync.historyProgress, { connectionId: args.connectionId, cursor: from, read: 0, done: false, failed: true });
      else await ctx.scheduler.runAfter(attempt * 5 * MINUTE, internal.highlevelSync.importHistory, { connectionId: args.connectionId, attempt });
    }
    return null;
  },
});

// ── Every ten minutes ────────────────────────────────────────────────────────────────────────────

const SWEEP_PAGE = 500;

/**
 * Each activated connection is synced once. Every one is reached however many there are: connections not activated
 * yet are read past, and the rest of a status carries on from Convex's own page cursor in a step of its own (the
 * lesson of platform review P2-075, where 200 idle connections stopped every later company's sync).
 */
export const sweep = internalMutation({
  args: { status: v.optional(v.union(v.literal("connected"), v.literal("needs_attention"))), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<number> => {
    const status = args.status ?? "connected";
    const page = await ctx.db.query("highlevelConnections").withIndex("by_status", (q) => q.eq("status", status)).paginate({ numItems: SWEEP_PAGE, cursor: args.cursor ?? null });
    let n = 0;
    for (const row of page.page) {
      if (row.setup.activatedAt === undefined) continue;
      const company = await ctx.db.get(row.companyId);
      if (!company || company.suspendedAt) continue;
      await ctx.scheduler.runAfter((n % 60) * 1_000, internal.highlevelSync.sync, { connectionId: row._id });
      n += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.highlevelSync.sweep, { status, cursor: page.continueCursor });
    else if (status === "connected") await ctx.scheduler.runAfter(0, internal.highlevelSync.sweep, { status: "needs_attention", cursor: null });
    return n;
  },
});
