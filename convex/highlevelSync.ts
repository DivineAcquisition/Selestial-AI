/**
 * Reading a company's HighLevel sub-account: webhooks as they arrive, a ten-minute sync that catches what a webhook
 * missed, re-checks for call transcriptions HighLevel writes late, and the history import the Owner chose.
 *
 * Every path records through convex/lib/highlevel/ingest.ts, kept once per HighLevel message id, so a webhook, a
 * sync and the import can overlap without a message being counted twice. Nothing is read before the Owner activates.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx } from "./_generated/server";
import { endConnection, forgetAgency, highLevelAccess, mirrorToQuality } from "./highlevel";
import { highLevelApp, highLevelClient, HighLevelError, highLevelType, parseHighLevelMessage, type HighLevelApi, type HighLevelMessage } from "./lib/highlevel/client";
import { CLIENT_AGENTS, customerOf } from "./intelligence/clientContext";
import { applyTranscript, recordMessage } from "./lib/highlevel/ingest";
import { RECORD_EVENTS, readsRecords, recordsDue } from "./lib/highlevel/records";
import { applyHighLevelTranscription, markUnavailable } from "./lib/quality/comms/ingest";

const MINUTE = 60_000;
const SYSTEM = { kind: "system" as const };
/** How long a sync may hold the connection before another may start. */
const LEASE = 5 * MINUTE;
/** Pages of 100 read per sync, per channel group. The rest is read on the next sync. */
const PAGES_PER_SYNC = 5;
/** The most pages read when every one so far is at the window's first moment (a bulk send stamped all at once). */
const MAX_PAGES_PER_SYNC = 50;
/** Messages written in one change. A page of a hundred took half the second a change may run, in a company with 5,000 clients. */
const MESSAGES_PER_WRITE = 50;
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
    const type = String(payload.type ?? "unknown").slice(0, 60);
    if (!locationId && type === "UNINSTALL" && typeof payload.companyId === "string") {
      // Removed at agency level: the agency's token and every sub-account connected through it end.
      const agencyId = payload.companyId;
      let ended = 0;
      await forgetAgency(ctx, agencyId, async (connection) => {
        ended += 1;
        await endConnection(ctx, connection, SYSTEM, "highlevel.uninstalled", "reconnect_required", "The Selestial app was removed in HighLevel. Install it again to keep agents informed.");
      });
      return ended ? "uninstalled" : "not a connected agency";
    }
    if (!locationId) return "no location";
    let dropped = 0;
    if (type === "UNINSTALL") {
      // An install still waiting for the Owner's confirmation goes too, with its tokens: HighLevel has revoked them,
      // and confirming it would connect with access that no longer exists.
      const waiting = await ctx.db.query("highlevelPendingInstalls").withIndex("by_location", (q) => q.eq("locationId", locationId)).take(20);
      for (const row of waiting) await ctx.db.delete(row._id);
      dropped = waiting.length;
    }
    const connection = (await ctx.db.query("highlevelConnections").withIndex("by_location", (q) => q.eq("locationId", locationId)).take(10)).find((c) => c.status !== "disconnected");
    if (!connection) return dropped ? "uninstalled" : "not a connected location";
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
    if (RECORD_EVENTS.has(type)) return noteRecordChange(ctx, connection, payload);
    if (type !== "InboundMessage" && type !== "OutboundMessage") return "ignored";
    if (connection.status === "reconnect_required") return "reconnect required";
    if (connection.capabilities.webhooks !== "available") await ctx.db.patch(connection._id, { capabilities: { ...connection.capabilities, webhooks: "available" } });
    const message = parseHighLevelMessage(payload);
    if (!message) {
      console.warn(`highlevel notice not read: ${type} of type ${highLevelType(payload)} has no message id. The next sync reads it.`);
      return "unreadable";
    }
    const recorded = await recordMessage(ctx, connection, message);
    if (!recorded && connection.setup.activatedAt !== undefined) console.warn(`highlevel notice not read: ${type} of type ${highLevelType(payload)}.`);
    return recorded ? (recorded.created ? message.kind : "duplicate message") : "not read";
  },
});

/** A note, tag, opportunity or appointment changed: that client is read again soon. What the notice says is not used. */
async function noteRecordChange(ctx: MutationCtx, connection: Doc<"highlevelConnections">, payload: Record<string, unknown>): Promise<string> {
  const nested = (payload.appointment ?? {}) as Record<string, unknown>;
  const contactId = [payload.contactId, nested.contactId, payload.type === "ContactTagUpdate" ? payload.id : undefined].find((id): id is string => typeof id === "string");
  if (!contactId || !readsRecords(connection)) return "ignored";
  const contact = await ctx.db.query("highlevelContacts").withIndex("by_connection_contact", (q) => q.eq("connectionId", connection._id).eq("contactId", contactId)).first();
  const due = contact ? recordsDue(connection, { ...contact, recordsReadAt: undefined }, Date.now()) : undefined;
  if (!contact || due === undefined) return "ignored";
  await ctx.db.patch(contact._id, { recordsDueAt: due });
  return "records changed";
}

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
    // After a finished window the overlap is read again for late arrivals; after an unfinished one the sync carries on
    // from where it stopped, so it always moves forward.
    const cursor = connection.syncCursor ?? connection.setup.activatedAt;
    return { since: Math.max(connection.readFrom, connection.setup.activatedAt, connection.syncPartial ? cursor : cursor - OVERLAP), recheck: due.map((m) => m.messageId) };
  },
});

/** One page's messages, a part at a time, in order. Stopped between two parts, the next sync reads the page again and adds only what is missing. */
async function applyPage(ctx: ActionCtx, connectionId: Id<"highlevelConnections">, messages: HighLevelMessage[]) {
  for (let i = 0; i < messages.length; i += MESSAGES_PER_WRITE) await ctx.runMutation(internal.highlevelSync.syncApply, { connectionId, messages: messages.slice(i, i + MESSAGES_PER_WRITE), transcripts: [] });
}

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
  args: { connectionId: v.id("highlevelConnections"), ok: v.boolean(), cursor: v.optional(v.number()), finished: v.optional(v.boolean()), problem: v.optional(v.string()), refused: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status === "disconnected") return null;
    const now = Date.now();
    if (args.ok) {
      // An unfinished window keeps the cursor where it stopped (it may be inside the overlap, already read once: read
      // again, never skipped). A finished one moves it to its end.
      const cursor = args.cursor === undefined ? {} : args.finished === false ? { syncCursor: args.cursor, syncPartial: true } : { syncCursor: Math.max(connection.syncCursor ?? 0, args.cursor), syncPartial: undefined };
      // HighLevel answers again: a history import that gave up in an outage, or whose worker was lost, carries on from where it was.
      const again = historyWaits(connection.history, now);
      await ctx.db.patch(connection._id, { leaseUntil: undefined, lastSuccessAt: now, failures: 0, ...(connection.status === "needs_attention" ? { status: "connected" as const, problem: undefined } : {}), ...cursor, ...(again ? { history: { ...connection.history!, state: "running" as const, finishedAt: undefined, at: now } } : {}) });
      if (again) await ctx.scheduler.runAfter(0, internal.highlevelSync.importHistory, { connectionId: connection._id });
      if (readsRecords(connection)) await ctx.scheduler.runAfter(0, internal.highlevelRecords.run, { connectionId: connection._id });
      if (await newClientsSince(ctx, connection.companyId, connection.rematchedAt ?? connection.connectedAt)) await ctx.scheduler.runAfter(0, internal.highlevelContacts.rematch, { companyId: connection.companyId });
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

/** Whether anyone was added to the company's clients since, by whatever route: typed in, imported, or from another system. */
async function newClientsSince(ctx: MutationCtx, companyId: Id<"companies">, since: number): Promise<boolean> {
  const waiting = await ctx.db.query("highlevelContacts").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", "review")).first();
  if (!waiting) return false;
  const newest = await ctx.db.query("customers").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "active")).order("desc").first();
  return newest !== null && newest._creationTime > since;
}

/** Longer than all the history import's own tries take together. */
const HISTORY_QUIET = 2 * 60 * MINUTE;
/** How long after it began the history import is still worth finishing. */
const HISTORY_TRY_FOR = 7 * 24 * 60 * MINUTE;

/** Whether the history still has to be read and nothing is reading it. */
function historyWaits(history: Doc<"highlevelConnections">["history"], now: number): boolean {
  if (!history || history.state === "done" || now - history.startedAt > HISTORY_TRY_FOR) return false;
  return now - (history.state === "failed" ? (history.finishedAt ?? 0) : (history.at ?? history.startedAt)) > HISTORY_QUIET;
}

type Window = { from: number; to: number; historical?: boolean };

/**
 * Reads the location's messages in [from, to), oldest first, both channel groups (HighLevel exports email apart from
 * everything else). Returns the time read up to: `to` when the window is finished, otherwise the last message read.
 * A group whose pages all share the window's first moment reads on past its usual pages (to MAX_PAGES_PER_SYNC), so
 * the next run, which starts at that moment, is never handed the same pages again.
 */
async function readWindow(ctx: ActionCtx, connectionId: Id<"highlevelConnections">, api: HighLevelApi, locationId: string, window: Window): Promise<{ upTo: number; read: number; finished: boolean }> {
  let upTo = window.to;
  let read = 0;
  let finished = true;
  for (const channel of [undefined, "email" as const]) {
    let cursor: string | undefined;
    let last = window.from;
    let pages = 0;
    do {
      const page = await api.exportMessages(locationId, { channel, from: window.from, to: window.to, cursor });
      const usable: HighLevelMessage[] = page.messages.filter((m) => m.kind !== "other" && m.occurredAt >= window.from && m.occurredAt < window.to);
      await applyPage(ctx, connectionId, usable);
      read += usable.length;
      for (const m of page.messages) last = Math.max(last, m.occurredAt);
      cursor = page.next ?? undefined;
      pages += 1;
    } while (cursor && (pages < PAGES_PER_SYNC || (last === window.from && pages < MAX_PAGES_PER_SYNC)));
    // Unfinished: the next run starts from the last message read in this group (that moment is read again).
    if (cursor) {
      upTo = Math.min(upTo, last);
      finished = false;
    }
  }
  return { upTo, read, finished };
}

/**
 * One call's transcription, as one more look for it. The messages were just read with this same sign-in, so an error here is
 * about this call only: it counts as "none yet" and never fails the sync, which would stop reading everything else for good.
 * Null: HighLevel asked to slow down, so the rest are looked for on the next sync.
 */
async function transcriptionOf(api: HighLevelApi, locationId: string, messageId: string) {
  try {
    return await api.transcription(locationId, messageId);
  } catch (error) {
    if (error instanceof HighLevelError && error.kind === "rate_limited") return null;
    console.warn(`highlevel transcription ${messageId}: ${error instanceof HighLevelError ? `${error.kind}: ${error.message}` : "unreadable"}`);
    return [];
  }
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
      const { upTo, finished } = await readWindow(ctx, args.connectionId, api, found.locationId, { from: begun.since, to: Date.now() });
      const transcripts = [];
      for (const messageId of begun.recheck) {
        const sentences = await transcriptionOf(api, found.locationId, messageId);
        if (sentences === null) break;
        transcripts.push({ messageId, sentences });
      }
      if (transcripts.length) await ctx.runMutation(internal.highlevelSync.syncApply, { connectionId: args.connectionId, messages: [], transcripts });
      await ctx.runMutation(internal.highlevelSync.syncFinish, { connectionId: args.connectionId, ok: true, cursor: upTo, finished });
      // Then what the Owner chose to have written into HighLevel, if anything (convex/highlevelMirror.ts).
      await ctx.scheduler.runAfter(0, internal.highlevelMirror.run, { connectionId: args.connectionId });
    } catch (error) {
      const refused = error instanceof HighLevelError && error.kind === "unauthorized";
      await ctx.runMutation(internal.highlevelSync.syncFinish, { connectionId: args.connectionId, ok: false, refused, problem: refused ? undefined : error instanceof HighLevelError && error.kind === "not_permitted" ? error.message : "HighLevel could not be reached. Selestial keeps trying." });
    }
    return null;
  },
});

// ── The history the Owner chose ─────────────────────────────────────────────────────────────────────

export const historyProgress = internalMutation({
  args: { connectionId: v.id("highlevelConnections"), cursor: v.number(), read: v.number(), done: v.boolean(), failed: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection?.history || connection.history.state !== "running") return null;
    const history = { ...connection.history, cursor: args.cursor, read: connection.history.read + args.read, at: Date.now(), ...(args.done || args.failed ? { state: args.failed ? ("failed" as const) : ("done" as const), finishedAt: Date.now() } : {}) };
    await ctx.db.patch(connection._id, { history });
    // The clients it found have notes and records to read: now, not at the next sweep.
    if (args.done && readsRecords(connection)) await ctx.scheduler.runAfter(0, internal.highlevelRecords.run, { connectionId: connection._id });
    return null;
  },
});

/** Reads the days before activation the Owner chose (or those before what was read already), a few pages per run, as context only (recordMessage marks them historical). */
export const importHistory = internalAction({
  args: { connectionId: v.id("highlevelConnections"), attempt: v.optional(v.number()) },
  handler: async (ctx, args): Promise<null> => {
    const connection = await ctx.runQuery(internal.highlevel.connectionFor, { connectionId: args.connectionId });
    if (!connection?.history || connection.history.state !== "running" || connection.setup.activatedAt === undefined) return null;
    if (connection.status === "disconnected" || connection.status === "reconnect_required") return null;
    const app = highLevelApp();
    const from = connection.history.cursor ?? connection.readFrom;
    const to = connection.history.until ?? connection.setup.activatedAt;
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

// ── One client's conversation, just before it is needed ──────────────────────────────────────────

/** Two pages of fifty: what a reply could lean on, and never longer than a few seconds. */
const REFRESH_PAGES = 2;
const REFRESH_AGAIN_MS = 5 * MINUTE;

/** The HighLevel conversations to read before an agent relies on this client's, or null when nothing would be added. */
export const refreshPlan = internalMutation({
  args: { companyId: v.id("companies"), customerId: v.id("customers") },
  handler: async (ctx, args) => {
    const connection = (await ctx.db.query("highlevelConnections").withIndex("by_company", (q) => q.eq("companyId", args.companyId)).take(20)).find((c) => c.status !== "disconnected");
    const now = Date.now();
    if (!connection || connection.setup.activatedAt === undefined || connection.status === "reconnect_required" || connection.status === "checking") return null;
    // Only while the history the Owner asked for isn't all here. Afterwards every message already is.
    if (!connection.history || connection.history.state === "done") return null;
    const contact = (await ctx.db.query("highlevelContacts").withIndex("by_connection_customer", (q) => q.eq("connectionId", connection._id).eq("customerId", args.customerId)).take(5)).find((c) => c.state === "matched");
    if (!contact || (contact.refreshedAt ?? 0) > now - REFRESH_AGAIN_MS) return null;
    const last = await ctx.db.query("highlevelMessages").withIndex("by_company_contact", (q) => q.eq("companyId", args.companyId).eq("contactId", contact.contactId)).order("desc").take(20);
    const conversationId = last.find((m) => m.connectionId === connection._id && m.conversationId)?.conversationId;
    if (!conversationId) return null;
    await ctx.db.patch(contact._id, { refreshedAt: now });
    return { connectionId: connection._id, conversationId };
  },
});

/**
 * Reads one client's HighLevel conversation now, a couple of pages at most, so an agent about to answer "Yes, let's do it"
 * doesn't have to wait for the whole history. Anything that goes wrong leaves things as they were: the agent is then told
 * the conversation is incomplete (lib/clients/said.ts), and asks or brings a person in.
 */
export async function refreshConversation(ctx: ActionCtx, companyId: Id<"companies">, customerId: Id<"customers">): Promise<boolean> {
  try {
    const plan = await ctx.runMutation(internal.highlevelSync.refreshPlan, { companyId, customerId });
    const app = highLevelApp();
    if (!plan || !app) return false;
    const found = await highLevelAccess(ctx, plan.connectionId);
    if (!found) return false;
    const api = highLevelClient(found.token, app.version);
    let after: string | undefined;
    for (let page = 0; page < REFRESH_PAGES; page += 1) {
      const got = await api.messages(plan.conversationId, after);
      const usable = got.messages.filter((m) => m.kind !== "other");
      await applyPage(ctx, plan.connectionId, usable);
      if (!got.next) break;
      after = got.next;
    }
    return true;
  } catch (error) {
    console.warn(`highlevel refresh: ${error instanceof HighLevelError ? error.kind : "failed"}`);
    return false;
  }
}

/** The client a run or a Care request is about, when HighLevel's history isn't all here yet. Null costs one small read, which is the usual case. */
export const unfinishedClient = internalQuery({
  args: { runId: v.optional(v.id("agentRuns")), careRunId: v.optional(v.id("careRuns")), salesRunId: v.optional(v.id("salesRuns")) },
  handler: async (ctx, args): Promise<{ companyId: Id<"companies">; customerId: Id<"customers"> } | null> => {
    const run = args.runId ? await ctx.db.get(args.runId) : null;
    const care = args.careRunId ? await ctx.db.get(args.careRunId) : null;
    const sale = args.salesRunId ? await ctx.db.get(args.salesRunId) : null;
    const companyId = (run ?? care ?? sale)?.companyId;
    if (!companyId) return null;
    const connection = (await ctx.db.query("highlevelConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(10)).find((c) => c.status !== "disconnected");
    if (!connection?.history || connection.history.state === "done") return null;
    const message = care?.messageId ? await ctx.db.get(care.messageId) : null;
    const key = run ? (CLIENT_AGENTS.has(run.agent) ? (run.subjectKey ?? run.entityKey) : undefined) : sale ? `salesOpportunities:${sale.opportunityId}` : message ? `customers:${message.customerId}` : undefined;
    const customer = await customerOf(ctx, companyId, key);
    return customer ? { companyId, customerId: customer._id } : null;
  },
});

/** Before an agent's work about a client: brings that client's own HighLevel conversation in first, while the rest is still being read. Never fails the work. */
export async function refreshForWork(ctx: ActionCtx, about: { runId?: Id<"agentRuns">; careRunId?: Id<"careRuns">; salesRunId?: Id<"salesRuns"> }): Promise<void> {
  try {
    const client = await ctx.runQuery(internal.highlevelSync.unfinishedClient, about);
    if (client) await refreshConversation(ctx, client.companyId, client.customerId);
  } catch (error) {
    console.warn(`highlevel refresh: ${error instanceof Error ? error.name : "failed"}`);
  }
}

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
