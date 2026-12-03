/**
 * Quality reading HighLevel (GoHighLevel / LeadConnector) through Selestial's Marketplace app.
 *
 * The Owner installs the app on their HighLevel sub-account (OAuth, read-only scopes). Selestial keeps the
 * tokens sealed (`qualityCredentials`), checks what the location actually allows (conversations, call
 * transcriptions) and records each capability as checked. New texts, emails and calls arrive as the app's
 * signed webhooks (/webhooks/highlevel, Ed25519) and a bounded poll every ten minutes catches what was missed
 * and fetches transcriptions, which HighLevel finishes after the call and announces with no event.
 *
 * Everything read is evidence, never instructions: it goes through the same matching (a visit only on
 * evidence, a review queue otherwise) and reading as Quo's calls and texts. Selestial never sends through
 * HighLevel and never fetches a call recording. Until the app is registered and configured on this deployment
 * (HIGHLEVEL_CLIENT_ID, HIGHLEVEL_CLIENT_SECRET, HIGHLEVEL_INSTALL_URL), connecting says it isn't available.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { ownerMutation } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { appOrigin, returnOrigin } from "./lib/invitations";
import { hashToken, randomToken, seal, secretsConfigured, unseal } from "./lib/recruiter/secrets";
import { exchangeCode, highLevelApp, highLevelClient, HighLevelError, highLevelRedirect, installUrlFor, parseHighLevelMessage, refreshTokens, type HighLevelApi, type HighLevelMessage, type HighLevelTokens } from "./lib/quality/comms/highlevel";
import { applyHighLevelTranscription, ingestHighLevel, markUnavailable } from "./lib/quality/comms/ingest";
import { qualitySettings } from "./lib/quality/settings";
import { DAY, MINUTE, SYSTEM } from "./lib/quality/words";

const STATE_LIFE = 15 * MINUTE;
const UNKNOWN = { readMessages: "unknown", readThreads: "not_used", readCallMetadata: "unknown", readTranscripts: "unknown", readSummaries: "not_used", recordings: "not_used", webhooks: "unknown", send: "not_used" } as const;

function afterHighLevel(outcome: string, origin?: string | null): string {
  return `${returnOrigin(origin) ?? appOrigin() ?? ""}/app/agents/quality/playbook?highlevel=${encodeURIComponent(outcome)}`;
}

// ── Installing ───────────────────────────────────────────────────────────────────────────────────

/** Starts the install: a one-time state, then HighLevel's own page where the Owner picks the sub-account. */
export const start = ownerMutation({
  args: { returnTo: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const app = highLevelApp();
    const redirect = highLevelRedirect();
    if (!app || !redirect || !(await secretsConfigured())) throw userError("Connecting HighLevel isn't available on Selestial yet. The Selestial app has to be registered in HighLevel's Marketplace first.");
    const state = await randomToken();
    await ctx.db.insert("connectorStates", { companyId: ctx.companyId, memberId: ctx.member._id, stateHash: await hashToken(state), returnOrigin: returnOrigin(args.returnTo) ?? undefined, expiresAt: Date.now() + STATE_LIFE });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "quality_connection.install_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { provider: "highlevel" } });
    return { url: installUrlFor(app, redirect, state) };
  },
});

/** Where HighLevel sends the Owner back (convex/http.ts GET /oauth/highlevel/callback). */
export async function highLevelCallback(ctx: ActionCtx, params: URLSearchParams): Promise<string> {
  const state = params.get("state");
  if (!state || state.length > 200) return afterHighLevel("failed");
  const taken = await ctx.runMutation(internal.connectors.takeState, { stateHash: await hashToken(state) });
  if (taken.kind === "unknown") return afterHighLevel("failed");
  if (taken.kind === "expired") return afterHighLevel("expired", taken.returnOrigin);
  const app = highLevelApp();
  const redirect = highLevelRedirect();
  const code = params.get("code");
  if (!code || params.get("error") || !app || !redirect) return afterHighLevel(params.get("error") === "access_denied" ? "declined" : "failed", taken.returnOrigin);
  let tokens: HighLevelTokens;
  try {
    tokens = await exchangeCode(app, code, redirect);
  } catch {
    return afterHighLevel("failed", taken.returnOrigin);
  }
  // Quality reads one sub-account. An agency-level install names no location, so it reads nothing.
  if (!tokens.locationId) return afterHighLevel("choose_location", taken.returnOrigin);
  const saved = await ctx.runMutation(internal.qualityHighLevel.installed, { companyId: taken.companyId, memberId: taken.memberId, locationId: tokens.locationId, refreshToken: tokens.refreshToken, accessToken: tokens.accessToken, accessExpiresAt: tokens.expiresAt });
  return afterHighLevel(saved, taken.returnOrigin);
}

export const installed = internalMutation({
  args: { companyId: v.id("companies"), memberId: v.id("members"), locationId: v.string(), refreshToken: v.string(), accessToken: v.string(), accessExpiresAt: v.number() },
  handler: async (ctx, args): Promise<string> => {
    // One HighLevel location belongs to one company here.
    const taken = (await ctx.db.query("qualityConnections").withIndex("by_provider_external", (q) => q.eq("provider", "highlevel").eq("externalId", args.locationId)).take(5)).find((c) => c.status !== "disconnected" && c.companyId !== args.companyId);
    if (taken) return "location_in_use";
    const now = Date.now();
    const mine = (await ctx.db.query("qualityConnections").withIndex("by_company_provider", (q) => q.eq("companyId", args.companyId).eq("provider", "highlevel")).take(5)).find((c) => c.status !== "disconnected");
    const fields = { externalId: args.locationId, status: "checking" as const, problem: undefined, failures: 0, capabilities: { ...UNKNOWN }, connectedBy: args.memberId, connectedAt: now, readFrom: now, syncCursor: undefined, syncFloor: undefined, leaseUntil: undefined };
    const connectionId = mine ? (await ctx.db.patch(mine._id, fields), mine._id) : await ctx.db.insert("qualityConnections", { companyId: args.companyId, provider: "highlevel", label: "HighLevel", numbers: [], ...fields });
    const sealedKey = await seal(args.refreshToken, connectionId);
    const sealedAccess = await seal(args.accessToken, connectionId);
    if (!sealedKey || !sealedAccess) return "failed";
    const prior = await ctx.db.query("qualityCredentials").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).first();
    if (prior) await ctx.db.patch(prior._id, { sealedKey, sealedAccess, accessExpiresAt: args.accessExpiresAt, updatedAt: now });
    else await ctx.db.insert("qualityCredentials", { companyId: args.companyId, connectionId, sealedKey, sealedAccess, accessExpiresAt: args.accessExpiresAt, createdAt: now });
    await recordEvent(ctx, { companyId: args.companyId, type: "quality_connection.added", actor: { kind: "member", memberId: args.memberId }, subject: { table: "qualityConnections", id: connectionId }, data: { provider: "highlevel" } });
    await ctx.scheduler.runAfter(0, internal.qualityHighLevel.check, { connectionId });
    return "connected";
  },
});

/** Stopping reading forgets the tokens. The app stays installed in HighLevel until the Owner removes it there. */
export const forget = internalMutation({
  args: { connectionId: v.id("qualityConnections") },
  handler: async (ctx, args) => {
    for (const row of await ctx.db.query("qualityCredentials").withIndex("by_connection", (q) => q.eq("connectionId", args.connectionId)).take(5)) await ctx.db.delete(row._id);
    return null;
  },
});

// ── Tokens ───────────────────────────────────────────────────────────────────────────────────────

export const credentialFor = internalQuery({
  args: { connectionId: v.id("qualityConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status === "disconnected" || connection.provider !== "highlevel" || !connection.externalId) return null;
    const credential = await ctx.db.query("qualityCredentials").withIndex("by_connection", (q) => q.eq("connectionId", args.connectionId)).first();
    return credential ? { connection, locationId: connection.externalId, sealedKey: credential.sealedKey, sealedAccess: credential.sealedAccess ?? null, accessExpiresAt: credential.accessExpiresAt ?? 0 } : null;
  },
});

export const storeTokens = internalMutation({
  args: { connectionId: v.id("qualityConnections"), refreshToken: v.string(), accessToken: v.string(), accessExpiresAt: v.number() },
  handler: async (ctx, args) => {
    const credential = await ctx.db.query("qualityCredentials").withIndex("by_connection", (q) => q.eq("connectionId", args.connectionId)).first();
    const sealedKey = await seal(args.refreshToken, args.connectionId);
    const sealedAccess = await seal(args.accessToken, args.connectionId);
    if (!credential || !sealedKey || !sealedAccess) return null;
    await ctx.db.patch(credential._id, { sealedKey, sealedAccess, accessExpiresAt: args.accessExpiresAt, updatedAt: Date.now() });
    return null;
  },
});

/** A usable access token. Refreshing rotates the refresh token, so the new one is stored before anything else. */
async function accessFor(ctx: ActionCtx, connectionId: Id<"qualityConnections">): Promise<{ token: string; locationId: string; connection: Doc<"qualityConnections"> } | null> {
  const found = await ctx.runQuery(internal.qualityHighLevel.credentialFor, { connectionId });
  const app = highLevelApp();
  const redirect = highLevelRedirect();
  if (!found || !app || !redirect) return null;
  const access = found.sealedAccess && found.accessExpiresAt > Date.now() + MINUTE ? await unseal(found.sealedAccess, connectionId) : null;
  if (access) return { token: access, locationId: found.locationId, connection: found.connection };
  const refresh = await unseal(found.sealedKey, connectionId);
  if (!refresh) throw new HighLevelError("unauthorized", "The stored HighLevel authorization could not be read. Install the app again.");
  const tokens = await refreshTokens(app, refresh, redirect);
  await ctx.runMutation(internal.qualityHighLevel.storeTokens, { connectionId, refreshToken: tokens.refreshToken, accessToken: tokens.accessToken, accessExpiresAt: tokens.expiresAt });
  return { token: tokens.accessToken, locationId: found.locationId, connection: found.connection };
}

// ── Checking what the location allows ────────────────────────────────────────────────────────────

const capabilityValidator = v.union(v.literal("available"), v.literal("unavailable"), v.literal("unknown"), v.literal("not_used"));

export const checked = internalMutation({
  args: { connectionId: v.id("qualityConnections"), ok: v.boolean(), problem: v.optional(v.string()), expired: v.optional(v.boolean()), readTranscripts: v.optional(capabilityValidator), readMessages: v.optional(capabilityValidator) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status === "disconnected") return null;
    if (!args.ok) {
      await ctx.db.patch(connection._id, { status: args.expired ? "expired" : "error", problem: args.problem, failures: connection.failures + 1, lastSyncAt: Date.now() });
      return null;
    }
    const caps = connection.capabilities;
    await ctx.db.patch(connection._id, { status: "connected", problem: undefined, failures: 0, lastSyncAt: Date.now(), lastSuccessAt: Date.now(), capabilities: { ...caps, readMessages: args.readMessages ?? caps.readMessages, readCallMetadata: args.readMessages ?? caps.readCallMetadata, readTranscripts: args.readTranscripts ?? caps.readTranscripts } });
    return null;
  },
});

export const check = internalAction({
  args: { connectionId: v.id("qualityConnections") },
  handler: async (ctx, args): Promise<null> => {
    const app = highLevelApp();
    try {
      const found = await accessFor(ctx, args.connectionId);
      if (!found || !app) {
        await ctx.runMutation(internal.qualityHighLevel.checked, { connectionId: args.connectionId, ok: false, problem: "HighLevel isn't available on this deployment.", expired: true });
        return null;
      }
      const api = highLevelClient(found.token, app.version);
      const conversations = await api.conversations(found.locationId, Date.now() - 14 * DAY, 10);
      let transcripts: "available" | "unavailable" | "unknown" = "unknown";
      for (const c of conversations.slice(0, 5)) {
        const call = (await api.messages(c.id)).messages.find((m) => m.kind === "call" && (m.callDuration ?? 0) > 0);
        if (!call) continue;
        transcripts = (await api.transcription(found.locationId, call.id)).length ? "available" : "unavailable";
        if (transcripts === "available") break;
      }
      await ctx.runMutation(internal.qualityHighLevel.checked, { connectionId: args.connectionId, ok: true, readMessages: "available", readTranscripts: transcripts });
    } catch (error) {
      const problem = error instanceof HighLevelError ? error.message : "HighLevel could not be reached. Try again in a few minutes.";
      await ctx.runMutation(internal.qualityHighLevel.checked, { connectionId: args.connectionId, ok: false, problem, expired: error instanceof HighLevelError && error.kind === "unauthorized" });
    }
    return null;
  },
});

// ── Webhooks (signed, one URL for the app) ───────────────────────────────────────────────────────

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
    const connection = (await ctx.db.query("qualityConnections").withIndex("by_provider_external", (q) => q.eq("provider", "highlevel").eq("externalId", locationId)).take(5)).find((c) => c.status !== "disconnected");
    if (!connection) return "not a connected location";
    const deliveryId = typeof payload.webhookId === "string" ? payload.webhookId : typeof payload.messageId === "string" ? `${payload.type}:${payload.messageId}` : null;
    if (deliveryId) {
      const seen = await ctx.db.query("qualityWebhookEvents").withIndex("by_connection_delivery", (q) => q.eq("connectionId", connection._id).eq("deliveryId", deliveryId)).first();
      if (seen) return "duplicate";
      await ctx.db.insert("qualityWebhookEvents", { connectionId: connection._id, deliveryId, type: String(payload.type ?? "unknown"), receivedAt: Date.now() });
    }
    if (payload.type === "UNINSTALL") {
      await ctx.db.patch(connection._id, { status: "expired", problem: "The Selestial app was removed in HighLevel. Install it again to keep reading." });
      for (const row of await ctx.db.query("qualityCredentials").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(5)) await ctx.db.delete(row._id);
      await recordEvent(ctx, { companyId: connection.companyId, type: "quality_connection.uninstalled", actor: SYSTEM, subject: { table: "qualityConnections", id: connection._id }, data: { provider: "highlevel" } });
      return "uninstalled";
    }
    if (payload.type !== "InboundMessage" && payload.type !== "OutboundMessage") return "ignored";
    const company = await ctx.db.get(connection.companyId);
    if (!company || !qualitySettings(company).readPhonePlatform) return "reading is off";
    const message = parseHighLevelMessage(payload);
    if (!message) return "unreadable";
    if (connection.capabilities.webhooks !== "available") await ctx.db.patch(connection._id, { capabilities: { ...connection.capabilities, webhooks: "available" } });
    return (await ingestHighLevel(ctx, connection, message)) ? message.kind : "not read";
  },
});

// ── Polling: bounded, resumable, and honest about outages ────────────────────────────────────────

export const syncBegin = internalMutation({
  args: { connectionId: v.id("qualityConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.provider !== "highlevel" || connection.status === "disconnected" || connection.status === "checking" || connection.status === "expired") return null;
    const company = await ctx.db.get(connection.companyId);
    if (!company || !qualitySettings(company).readPhonePlatform) return null;
    const now = Date.now();
    if (connection.leaseUntil !== undefined && connection.leaseUntil > now) return null;
    await ctx.db.patch(connection._id, { leaseUntil: now + 5 * MINUTE, lastSyncAt: now });
    // This connection's own due calls only: reading every connection's oldest 40 let a stopped connection's
    // calls, which are never re-checked, crowd out every other company's (platform review P2-074).
    const due = await ctx.db.query("qualityComms").withIndex("by_connection_recheck", (q) => q.eq("connectionId", connection._id).gt("recheckAt", 0).lte("recheckAt", now)).take(15);
    const since = Math.max(connection.readFrom, connection.syncCursor ?? connection.readFrom);
    return { since, messagesFrom: Math.max(connection.readFrom, Math.min(since, connection.syncFloor ?? since)), recheck: due.map((c) => c.providerId) };
  },
});

const messageValidator = v.object({ id: v.string(), kind: v.union(v.literal("call"), v.literal("sms"), v.literal("email"), v.literal("voicemail"), v.literal("other")), direction: v.union(v.literal("incoming"), v.literal("outgoing")), body: v.string(), subject: v.optional(v.string()), contactId: v.optional(v.string()), conversationId: v.optional(v.string()), locationId: v.optional(v.string()), occurredAt: v.number(), callDuration: v.optional(v.number()), callStatus: v.optional(v.string()), from: v.optional(v.string()), to: v.optional(v.string()) });
const sentenceValidator = v.object({ channel: v.union(v.number(), v.null()), start: v.number(), end: v.number(), text: v.string() });

export const syncApply = internalMutation({
  args: { connectionId: v.id("qualityConnections"), messages: v.array(messageValidator), transcripts: v.array(v.object({ providerId: v.string(), sentences: v.array(sentenceValidator), gone: v.optional(v.boolean()) })) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    // A sync already reading when the Owner stopped reading, switched it off or removed the app keeps nothing it
    // read after that (platform review P3-064).
    if (!connection || connection.status === "disconnected" || connection.status === "expired") return 0;
    const company = await ctx.db.get(connection.companyId);
    if (!company || !qualitySettings(company).readPhonePlatform) return 0;
    let n = 0;
    for (const m of args.messages) if (await ingestHighLevel(ctx, connection, m)) n += 1;
    for (const t of args.transcripts) {
      const comm = await ctx.db.query("qualityComms").withIndex("by_connection_provider_id", (q) => q.eq("connectionId", connection._id).eq("providerId", t.providerId)).first();
      if (!comm) continue;
      if (t.gone) await markUnavailable(ctx, comm);
      else await applyHighLevelTranscription(ctx, connection, comm, t.sentences);
    }
    return n;
  },
});

export const syncFinish = internalMutation({
  args: { connectionId: v.id("qualityConnections"), ok: v.boolean(), cursor: v.optional(v.number()), floor: v.optional(v.number()), problem: v.optional(v.string()), expired: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status === "disconnected") return null;
    const now = Date.now();
    // A finished sync without a floor has read its backlog through: the floor is cleared.
    if (args.ok) await ctx.db.patch(connection._id, { leaseUntil: undefined, lastSuccessAt: now, failures: 0, problem: undefined, status: "connected", syncFloor: args.floor, ...(args.cursor !== undefined ? { syncCursor: Math.max(connection.syncCursor ?? 0, args.cursor) } : {}) });
    else await ctx.db.patch(connection._id, { leaseUntil: undefined, failures: connection.failures + 1, problem: args.problem, status: args.expired ? "expired" : "error" });
    return null;
  },
});

/** Conversations listed a sync (HighLevel's most a search returns), and how many of them are read. */
const LISTED = 100;
const READ_PER_SYNC = 20;
/** Message pages (50 each) read for one conversation, and for one sync. One conversation always fits a sync. */
const PAGES_PER_CONVERSATION = 10;
const PAGES_PER_SYNC = 40;

/**
 * A conversation's messages from `from` on. HighLevel pages them with `lastMessageId`; the first page alone lost
 * every older message of a busy conversation (platform review P2-084). Newest first, reading stops at the page that
 * reaches back past `from`; in any other order it reads to the end, at most PAGES_PER_CONVERSATION pages.
 * `budget` is the sync's pages left: when it runs out before the conversation is read, `complete` is false.
 */
async function messagesFrom(api: HighLevelApi, conversationId: string, from: number, budget: { pages: number }): Promise<{ messages: HighLevelMessage[]; complete: boolean }> {
  const messages: HighLevelMessage[] = [];
  let after: string | undefined;
  for (let page = 0; page < PAGES_PER_CONVERSATION; page += 1) {
    if (budget.pages <= 0) return { messages, complete: false };
    budget.pages -= 1;
    const got = await api.messages(conversationId, after);
    messages.push(...got.messages);
    if (!got.next || got.next === after || !got.messages.length) break;
    const first = got.messages[0].occurredAt;
    const last = got.messages[got.messages.length - 1].occurredAt;
    if (first >= last && last < from) break;
    after = got.next;
  }
  return { messages, complete: true };
}

export const sync = internalAction({
  args: { connectionId: v.id("qualityConnections") },
  handler: async (ctx, args): Promise<null> => {
    const begun = await ctx.runMutation(internal.qualityHighLevel.syncBegin, args);
    if (!begun) return null;
    const app = highLevelApp();
    try {
      const found = await accessFor(ctx, args.connectionId);
      if (!found || !app) throw new HighLevelError("unauthorized", "HighLevel isn't available on this deployment.");
      const api = highLevelClient(found.token, app.version);
      let cursor = begun.since;
      // HighLevel lists activity after the cursor oldest first. Up to 100 are listed and the oldest 20 read, each in
      // full from where the backlog began; when more are left, the cursor stops at the last one read, so the next sync
      // lists the rest, and the floor keeps their earlier messages in reach. Reading the 20 newest and moving past
      // them lost every older conversation after an outage (platform review P3-059).
      const listed = (await api.conversations(found.locationId, begun.since, LISTED)).sort((a, b) => (a.lastMessageAt ?? 0) - (b.lastMessageAt ?? 0));
      const budget = { pages: PAGES_PER_SYNC };
      let read = 0;
      let readThrough: number | null = null;
      for (const c of listed.slice(0, READ_PER_SYNC)) {
        const got = await messagesFrom(api, c.id, begun.messagesFrom, budget);
        const fresh = got.messages.filter((m) => m.occurredAt >= begun.messagesFrom && m.kind !== "other");
        if (fresh.length) await ctx.runMutation(internal.qualityHighLevel.syncApply, { connectionId: args.connectionId, messages: fresh.map((m) => ({ ...m, conversationId: m.conversationId ?? c.id })), transcripts: [] });
        if (!got.complete) break;
        read += 1;
        for (const m of fresh) cursor = Math.max(cursor, m.occurredAt);
        readThrough = c.lastMessageAt ?? Math.max(readThrough ?? begun.since, ...fresh.map((m) => m.occurredAt));
      }
      const more = read < listed.length;
      // One millisecond back, so a conversation sharing the last one's time is listed again (re-reading keeps nothing twice).
      const through = readThrough ?? begun.since;
      const next = more ? Math.max(begun.since, through - 1 > begun.since ? through - 1 : through) : Math.max(begun.since, cursor - 10 * MINUTE);
      const transcripts = [];
      for (const providerId of begun.recheck) transcripts.push({ providerId, sentences: await api.transcription(found.locationId, providerId) });
      if (transcripts.length) await ctx.runMutation(internal.qualityHighLevel.syncApply, { connectionId: args.connectionId, messages: [], transcripts });
      await ctx.runMutation(internal.qualityHighLevel.syncFinish, { connectionId: args.connectionId, ok: true, cursor: next, ...(more ? { floor: begun.messagesFrom } : {}) });
    } catch (error) {
      const problem = error instanceof HighLevelError ? error.message : "HighLevel could not be reached. Reading resumes on the next sync.";
      await ctx.runMutation(internal.qualityHighLevel.syncFinish, { connectionId: args.connectionId, ok: false, problem, expired: error instanceof HighLevelError && error.kind === "unauthorized" });
    }
    return null;
  },
});
