/**
 * Settings › Developer access: the Owner's side of the Selestial API (docs/developer/00-architecture.md).
 *
 * Only the Owner reads or changes any of this, and never through a Selestial support session: an integration's
 * credentials are the Owner's to give, and staff have their own controls (convex/developerStaff.ts). Every
 * change is in the event log. A key's secret and a webhook signing secret are returned once, to the Owner who
 * made them, and kept only as a hash or sealed. Revoking anything works even while the account is locked.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { verifiedPlan } from "./lib/billing/access";
import { planIncludesAgent } from "./lib/billing/catalog";
import { ownerMutation, ownerQuery, type MemberAccess } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { connectionCovers, developerAccessOf, planCovers, within } from "./lib/developer/access";
import {
  DEFAULT_LIMITS,
  EVENT_INFO,
  EVENT_TYPES,
  isEventType,
  isScope,
  keyHint,
  OPERATION_WORDS,
  outcomeWords,
  SCOPE_INFO,
  SCOPES,
  TEST_EVENT_TYPE,
  type EventType,
  type Operation,
  type Scope,
} from "./lib/developer/contract";
import { newKey, newWebhookSecret, publicId } from "./lib/developer/keys";
import { DAY, limitsFor } from "./lib/developer/limits";
import { cancelWords, destinationProblem, normalDestination, payloadOf, queueDelivery, resultWords } from "./lib/developer/webhooks";
import { cancelWaiting, endConnection } from "./lib/developer/manage";
import { openAccessRequest } from "./lib/developer/support";
import { modeValidator } from "./lib/developer/schema";
import { publicApiOrigin } from "./lib/environment";
import { allow } from "./lib/rateLimit";
import { requireRecentSignIn } from "./lib/recentSignIn";
import { seal, secretsConfigured } from "./lib/recruiter/secrets";
import { optionalText, text } from "./lib/text";

const HOUR = 3_600_000;
const ROTATION_OVERLAP_HOURS = 24;

/** Developer access belongs to the Owner alone: a support session never opens it. */
function ownerOnly(ctx: MemberAccess) {
  if (ctx.support) throw userError("Developer access is the Owner's to manage. It can't be opened in a support session.", "not_allowed");
}

const scopeList = v.array(v.string());

function scopesOf(values: readonly string[], label = "Choose at least one permission."): Scope[] {
  const picked = SCOPES.filter((scope) => values.includes(scope));
  if (values.some((value) => !isScope(value))) throw userError("One of the permissions isn't one Selestial offers.");
  if (picked.length === 0) throw userError(label);
  return picked;
}

async function requireGranted(ctx: QueryCtx & MemberAccess): Promise<Doc<"developerAccess">> {
  const access = await developerAccessOf(ctx, ctx.companyId);
  if (!access || access.status !== "granted") throw userError("Developer access isn't active for this company. Request access first.", "not_allowed");
  if (!verifiedPlan(ctx.company)) throw userError("The API is included in paid plans. Choose a plan in Plan & Usage first.", "plan");
  return access;
}

async function ownConnection(ctx: QueryCtx & MemberAccess, id: Id<"integrationConnections">): Promise<Doc<"integrationConnections">> {
  const connection = await ctx.db.get(id);
  if (!connection || connection.companyId !== ctx.companyId) notFound();
  return connection;
}

async function ownKey(ctx: QueryCtx & MemberAccess, id: Id<"apiKeys">): Promise<Doc<"apiKeys">> {
  const key = await ctx.db.get(id);
  if (!key || key.companyId !== ctx.companyId) notFound();
  return key;
}

async function ownEndpoint(ctx: QueryCtx & MemberAccess, id: Id<"webhookEndpoints">): Promise<Doc<"webhookEndpoints">> {
  const endpoint = await ctx.db.get(id);
  if (!endpoint || endpoint.companyId !== ctx.companyId || endpoint.deletedAt !== undefined) notFound();
  return endpoint;
}

async function nameOf(ctx: QueryCtx, id: Id<"members"> | undefined): Promise<string | null> {
  if (!id) return null;
  return (await ctx.db.get(id))?.name ?? null;
}

function keyState(key: Doc<"apiKeys">, now: number): "active" | "expired" | "revoked" {
  if (key.revokedAt !== undefined) return "revoked";
  if (key.expiresAt !== undefined && key.expiresAt <= now) return "expired";
  return "active";
}

/** What stops a connection working, in the Owner's words; null when nothing does. */
async function connectionWords(ctx: QueryCtx, connection: Doc<"integrationConnections">, access: Doc<"developerAccess"> | null, company: Doc<"companies">): Promise<string | null> {
  if (connection.status === "revoked") return "Access revoked.";
  if (!access || access.status !== "granted") return "Developer access isn't active, so this connection can't be used.";
  if (connection.kind === "partner") {
    const partner = connection.partnerId ? await ctx.db.get(connection.partnerId) : null;
    if (!partner || partner.status !== "active") return "Selestial has paused this partner's access. Nothing it sends is accepted.";
  }
  if (company.billingStoppedAt !== undefined) return "Paused while the Selestial plan is unpaid.";
  if (!verifiedPlan(company)) return "Paused: the company has no active Selestial plan.";
  return null;
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

export const overview = ownerQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    ownerOnly(ctx);
    const now = Date.now();
    const access = await developerAccessOf(ctx, ctx.companyId);
    const plan = verifiedPlan(ctx.company);
    const connections = await ctx.db
      .query("integrationConnections")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .take(100);
    const keys = await ctx.db
      .query("apiKeys")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .take(300);
    const endpoints = (
      await ctx.db
        .query("webhookEndpoints")
        .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
        .take(200)
    ).filter((row) => row.deletedAt === undefined);
    const recent = await ctx.db
      .query("apiRequests")
      .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId).gt("at", now - DAY))
      .take(2000);
    const failed = await ctx.db
      .query("webhookDeliveries")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gt("createdAt", now - 7 * DAY))
      .take(1000);
    const list = [];
    for (const connection of connections.sort((a, b) => (a.status === b.status ? b.authorizedAt - a.authorizedAt : a.status === "active" ? -1 : 1))) {
      const partner = connection.partnerId ? await ctx.db.get(connection.partnerId) : null;
      const own = keys.filter((key) => key.connectionId === connection._id && keyState(key, now) === "active");
      list.push({
        id: connection._id,
        name: connection.name,
        kind: connection.kind,
        partner: partner ? { name: partner.name, code: partner.code, website: partner.website ?? null } : null,
        status: connection.status,
        scopes: connection.scopes,
        scopeWords: connection.scopes.map((scope) => ({ scope, words: SCOPE_INFO[scope].owner, inPlan: planCovers(plan, scope) })),
        authorizedAt: connection.authorizedAt,
        authorizedBy: await nameOf(ctx, connection.authorizedBy),
        revokedAt: connection.revokedAt ?? null,
        lastUsedAt: connection.lastUsedAt ?? null,
        activeKeys: { live: own.filter((key) => key.mode === "live").length, test: own.filter((key) => key.mode === "test").length },
        endpoints: endpoints.filter((endpoint) => endpoint.connectionId === connection._id).length,
        problem: await connectionWords(ctx, connection, access, ctx.company),
      });
    }
    const origin = publicApiOrigin();
    return {
      access: access
        ? {
            status: access.status,
            requestedAt: access.request?.at ?? null,
            useCase: access.request?.useCase ?? null,
            decidedAt: access.decidedAt ?? null,
            reason: access.reason ?? null,
            supportRequestId: access.request?.supportRequestId ?? null,
            supportReference: access.request?.supportRequestId ? ((await ctx.db.get(access.request.supportRequestId))?.reference ?? null) : null,
          }
        : null,
      apiBase: origin ? `${origin}/v1` : null,
      plan,
      planCovers: { inquiries: planIncludesAgent(plan, "sales"), applications: planIncludesAgent(plan, "recruiter") },
      locked: ctx.company.billingLockedAt !== undefined,
      signingReady: await secretsConfigured(),
      limits: { ...limitsFor(access), connections: DEFAULT_LIMITS.connections, keysPerConnection: DEFAULT_LIMITS.keysPerConnection, endpointsPerConnection: DEFAULT_LIMITS.endpointsPerConnection },
      connections: list,
      today: {
        requests: recent.length,
        accepted: recent.filter((row) => row.status >= 200 && row.status < 300 && row.operation?.endsWith(".create")).length,
        refused: recent.filter((row) => row.status >= 400).length,
      },
      failedDeliveries: failed.filter((row) => row.status === "failed").length,
      scopes: SCOPES.map((scope) => ({ scope, words: SCOPE_INFO[scope].owner, inPlan: planCovers(plan, scope) })),
      events: EVENT_TYPES.map((type) => ({ type, words: EVENT_INFO[type].owner, scope: EVENT_INFO[type].scope })),
    };
  },
});

/** The partner a code names, so the Owner can check who they are about to connect. */
export const partnerByCode = ownerQuery({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    const code = args.code.trim().toUpperCase();
    if (!/^P-[A-Z0-9]{6}$/.test(code)) return null;
    const access = await developerAccessOf(ctx, ctx.companyId);
    if (!access || access.status !== "granted") return null;
    const partner = await ctx.db
      .query("integrationPartners")
      .withIndex("by_code", (q) => q.eq("code", code))
      .unique();
    if (!partner) return null;
    return { name: partner.name, website: partner.website ?? null, active: partner.status === "active" };
  },
});

export const keys = ownerQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    ownerOnly(ctx);
    const now = Date.now();
    const rows = await ctx.db
      .query("apiKeys")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(300);
    const out = [];
    for (const key of rows) {
      const connection = await ctx.db.get(key.connectionId);
      out.push({
        id: key._id,
        connectionId: key.connectionId,
        connectionName: connection?.name ?? "Removed connection",
        mode: key.mode,
        hint: keyHint(key.mode, key.keyId, key.last4),
        label: key.label,
        scopes: key.scopes,
        effectiveScopes: connection ? within(key.scopes, connection.scopes).filter((scope) => planCovers(verifiedPlan(ctx.company), scope)) : [],
        createdAt: key.createdAt,
        createdBy: await nameOf(ctx, key.createdBy),
        expiresAt: key.expiresAt ?? null,
        lastUsedAt: key.lastUsedAt ?? null,
        state: keyState(key, now),
        revokedAt: key.revokedAt ?? null,
        rotatedFrom: key.rotatedFrom ?? null,
        replacedBy: key.replacedBy ?? null,
      });
    }
    return out;
  },
});

export const webhooks = ownerQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    ownerOnly(ctx);
    const endpoints = (
      await ctx.db
        .query("webhookEndpoints")
        .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
        .take(200)
    ).filter((row) => row.deletedAt === undefined);
    const out = [];
    for (const endpoint of endpoints.sort((a, b) => b.createdAt - a.createdAt)) {
      const connection = await ctx.db.get(endpoint.connectionId);
      const deliveries = await ctx.db
        .query("webhookDeliveries")
        .withIndex("by_endpoint_created", (q) => q.eq("endpointId", endpoint._id))
        .order("desc")
        .take(25);
      const recent = [];
      for (const delivery of deliveries) {
        const event = await ctx.db.get(delivery.eventId);
        recent.push({
          id: delivery._id,
          eventId: event?.publicId ?? null,
          type: event?.type ?? "unknown",
          status: delivery.status,
          attempts: delivery.attempts,
          createdAt: delivery.createdAt,
          lastAttemptAt: delivery.lastAttemptAt ?? null,
          nextAttemptAt: delivery.nextAttemptAt ?? null,
          result: resultWords(delivery.lastResult),
          manual: delivery.manual ?? null,
          cancelledReason: delivery.cancelledReason ?? null,
          cancelled: cancelWords(delivery.cancelledReason),
          replay: delivery.manual === "replay",
          log: delivery.log.map((row) => ({ at: row.at, result: resultWords(row.result), ms: row.ms })),
        });
      }
      out.push({
        id: endpoint._id,
        connectionId: endpoint.connectionId,
        connectionName: connection?.name ?? "Removed connection",
        connectionActive: connection?.status === "active",
        url: endpoint.url,
        description: endpoint.description ?? null,
        events: endpoint.events,
        mode: endpoint.mode,
        status: endpoint.status,
        disabledReason: endpoint.disabledReason ?? null,
        secretHint: `whsec_…${endpoint.secretLast4}`,
        rotating: (endpoint.previousSecretUntil ?? 0) > Date.now() ? endpoint.previousSecretUntil! : null,
        createdAt: endpoint.createdAt,
        lastSuccessAt: endpoint.lastSuccessAt ?? null,
        lastFailureAt: endpoint.lastFailureAt ?? null,
        failedInRow: endpoint.failedInRow,
        deliveries: recent,
      });
    }
    return out;
  },
});

export const usage = ownerQuery({
  args: { connectionId: v.optional(v.id("integrationConnections")) },
  whileLocked: true,
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    const now = Date.now();
    if (args.connectionId) await ownConnection(ctx, args.connectionId);
    const requests = args.connectionId
      ? await ctx.db
          .query("apiRequests")
          .withIndex("by_connection_at", (q) => q.eq("connectionId", args.connectionId!).gt("at", now - 7 * DAY))
          .order("desc")
          .take(200)
      : await ctx.db
          .query("apiRequests")
          .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId).gt("at", now - 7 * DAY))
          .order("desc")
          .take(200);
    const names = new Map<string, string>();
    const keyHints = new Map<string, string>();
    for (const row of requests) {
      if (!names.has(row.connectionId)) names.set(row.connectionId, (await ctx.db.get(row.connectionId))?.name ?? "Removed connection");
      if (!keyHints.has(row.apiKeyId)) {
        const key = await ctx.db.get(row.apiKeyId);
        keyHints.set(row.apiKeyId, key ? keyHint(key.mode, key.keyId, key.last4) : "Removed key");
      }
    }
    const access = await developerAccessOf(ctx, ctx.companyId);
    const limits = limitsFor(access);
    const days: { day: string; requests: number; accepted: number; refused: number }[] = [];
    for (let back = 6; back >= 0; back -= 1) {
      const start = Math.floor(now / DAY) * DAY - back * DAY;
      const inDay = requests.filter((row) => row.at >= start && row.at < start + DAY);
      days.push({ day: new Date(start).toISOString().slice(0, 10), requests: inDay.length, accepted: inDay.filter((row) => row.status >= 200 && row.status < 300).length, refused: inDay.filter((row) => row.status >= 400).length });
    }
    const records = await ctx.db
      .query("apiRecords")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(50);
    return {
      limits,
      days,
      requests: requests.map((row) => ({
        id: row._id,
        requestId: row.requestId,
        at: row.at,
        connection: names.get(row.connectionId)!,
        key: keyHints.get(row.apiKeyId)!,
        mode: row.mode,
        what: OPERATION_WORDS[row.operation as Operation] ?? `${row.method} ${row.route}`,
        route: `${row.method} ${row.route}`,
        status: row.status,
        outcome: outcomeWords(row.status, row.code),
        code: row.code ?? null,
        recordId: row.recordId ?? null,
      })),
      records: await Promise.all(
        records.map(async (record) => ({
          id: record.publicId,
          type: record.type,
          mode: record.mode,
          status: record.status,
          connection: names.get(record.connectionId) ?? (await ctx.db.get(record.connectionId))?.name ?? "Removed connection",
          externalId: record.externalId ?? null,
          createdAt: record.createdAt,
          opportunityId: record.opportunityId ?? null,
          applicationId: record.applicationId ?? null,
        })),
      ),
    };
  },
});

// ── Asking for access ────────────────────────────────────────────────────────────────────────────

export const requestAccess = ownerMutation({
  args: { useCase: v.string(), kind: v.union(v.literal("own"), v.literal("partner"), v.literal("both")), partnerName: v.optional(v.string()) },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    const useCase = text(args.useCase, "What you'd like to connect", 1000);
    if (useCase.length < 10) throw userError("Say in a sentence or two what you'd like to connect.");
    const partnerName = optionalText(args.partnerName, "The partner's name", 120);
    const existing = await developerAccessOf(ctx, ctx.companyId);
    if (existing && (existing.status === "granted" || existing.status === "requested")) throw userError(existing.status === "granted" ? "Developer access is already active." : "Your request is with Selestial. We'll reply in Settings › Developer access.");
    if (existing?.status === "suspended") throw userError("Developer access is paused by Selestial. Contact Selestial through Help & Support.", "not_allowed");
    if (!(await allow(ctx, `developer-access-request:${ctx.companyId}`, 3, DAY))) throw userError("You've asked several times today. Selestial will reply to your request.", "limit");
    const now = Date.now();
    const opened = await openAccessRequest(ctx, ctx.company, ctx.member, { useCase, kind: args.kind, ...(partnerName ? { partnerName } : {}) });
    const request = { by: ctx.member._id, at: now, useCase, kind: args.kind, ...(partnerName ? { partnerName } : {}), ...(opened ? { supportRequestId: opened.requestId } : {}) };
    const entry = { status: "requested" as const, at: now, by: { kind: "member" as const, memberId: ctx.member._id } };
    let id: Id<"developerAccess">;
    if (existing) {
      await ctx.db.patch(existing._id, { status: "requested", request, history: [...existing.history, entry].slice(-50), updatedAt: now, reason: undefined, decidedAt: undefined });
      id = existing._id;
    } else {
      id = await ctx.db.insert("developerAccess", { companyId: ctx.companyId, status: "requested", request, history: [entry], updatedAt: now });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "developer_access.requested", actor: byMember(ctx), subject: { table: "developerAccess", id }, data: { kind: args.kind } });
    return { reference: opened?.reference ?? null };
  },
});

// ── Connections ──────────────────────────────────────────────────────────────────────────────────

async function activeConnections(ctx: QueryCtx, companyId: Id<"companies">) {
  return (
    await ctx.db
      .query("integrationConnections")
      .withIndex("by_company", (q) => q.eq("companyId", companyId))
      .take(200)
  ).filter((row) => row.status === "active");
}

export const createConnection = ownerMutation({
  args: { name: v.string(), scopes: scopeList },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    await requireGranted(ctx);
    const name = text(args.name, "The connection's name", 80);
    const scopes = scopesOf(args.scopes);
    if ((await activeConnections(ctx, ctx.companyId)).length >= DEFAULT_LIMITS.connections) throw userError(`A company can have ${DEFAULT_LIMITS.connections} active connections. Revoke one you no longer use first.`, "limit");
    const id = await ctx.db.insert("integrationConnections", { companyId: ctx.companyId, kind: "direct", name, scopes, status: "active", authorizedBy: ctx.member._id, authorizedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "integration.authorized", actor: byMember(ctx), subject: { table: "integrationConnections", id }, data: { kind: "direct", scopes: scopes.join(" ") } });
    return id;
  },
});

/** The Owner authorizes an approved partner for this company alone, with the permissions they choose. */
export const connectPartner = ownerMutation({
  args: { code: v.string(), scopes: scopeList },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    await requireGranted(ctx);
    await requireRecentSignIn(ctx, "connect a partner");
    const code = args.code.trim().toUpperCase();
    const partner = /^P-[A-Z0-9]{6}$/.test(code)
      ? await ctx.db
          .query("integrationPartners")
          .withIndex("by_code", (q) => q.eq("code", code))
          .unique()
      : null;
    if (!partner) throw userError("No Selestial partner has that code. Check it with the partner.");
    if (partner.status !== "active") throw userError("Selestial has paused this partner's access, so it can't be connected now.", "not_allowed");
    const scopes = scopesOf(args.scopes);
    const active = await activeConnections(ctx, ctx.companyId);
    if (active.some((row) => row.partnerId === partner._id)) throw userError(`${partner.name} is already connected. Change its permissions there, or revoke it first.`);
    if (active.length >= DEFAULT_LIMITS.connections) throw userError(`A company can have ${DEFAULT_LIMITS.connections} active connections. Revoke one you no longer use first.`, "limit");
    const id = await ctx.db.insert("integrationConnections", { companyId: ctx.companyId, kind: "partner", partnerId: partner._id, name: partner.name, scopes, status: "active", authorizedBy: ctx.member._id, authorizedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "integration.authorized", actor: byMember(ctx), subject: { table: "integrationConnections", id }, data: { kind: "partner", partner: partner.code, scopes: scopes.join(" ") } });
    return id;
  },
});

export const updateConnection = ownerMutation({
  args: { connectionId: v.id("integrationConnections"), name: v.optional(v.string()), scopes: v.optional(scopeList) },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    const connection = await ownConnection(ctx, args.connectionId);
    if (connection.status !== "active") throw userError("This connection was revoked. Make a new one instead.");
    const patch: Partial<Doc<"integrationConnections">> = {};
    if (args.name !== undefined && connection.kind === "direct") patch.name = text(args.name, "The connection's name", 80);
    if (args.scopes !== undefined) {
      const scopes = scopesOf(args.scopes);
      // Adding a permission is a new authorization: only while access is active.
      if (scopes.some((scope) => !connection.scopes.includes(scope))) {
        await requireGranted(ctx);
        await requireRecentSignIn(ctx, "give a connection more permissions");
      }
      patch.scopes = scopes;
    }
    await ctx.db.patch(connection._id, patch);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "integration.updated", actor: byMember(ctx), subject: { table: "integrationConnections", id: connection._id }, data: { scopes: (patch.scopes ?? connection.scopes).join(" ") } });
    return null;
  },
});

export const revokeConnection = ownerMutation({
  args: { connectionId: v.id("integrationConnections"), reason: v.optional(v.string()) },
  whileLocked: true,
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    const connection = await ownConnection(ctx, args.connectionId);
    if (connection.status === "revoked") return null;
    await endConnection(ctx, connection, { kind: "member", memberId: ctx.member._id }, optionalText(args.reason, "The reason", 300));
    await recordEvent(ctx, { companyId: ctx.companyId, type: "integration.revoked", actor: byMember(ctx), subject: { table: "integrationConnections", id: connection._id }, data: { kind: connection.kind } });
    return null;
  },
});

// ── Keys ─────────────────────────────────────────────────────────────────────────────────────────

const EXPIRY_DAYS = [30, 90, 180, 365] as const;

async function issueKey(ctx: MutationCtx & MemberAccess, connection: Doc<"integrationConnections">, input: { mode: "live" | "test"; label: string; scopes: Scope[]; expiresAt?: number; rotatedFrom?: Id<"apiKeys"> }) {
  const active = (
    await ctx.db
      .query("apiKeys")
      .withIndex("by_connection", (q) => q.eq("connectionId", connection._id))
      .filter((q) => q.eq(q.field("revokedAt"), undefined))
      .take(200)
  ).filter((key) => keyState(key, Date.now()) === "active");
  if (active.length >= DEFAULT_LIMITS.keysPerConnection) throw userError(`A connection can have ${DEFAULT_LIMITS.keysPerConnection} active keys. Revoke one first.`, "limit");
  const made = newKey(input.mode);
  const id = await ctx.db.insert("apiKeys", {
    companyId: ctx.companyId,
    connectionId: connection._id,
    mode: input.mode,
    keyId: made.keyId,
    secretHash: made.secretHash,
    last4: made.last4,
    label: input.label,
    scopes: input.scopes,
    createdBy: ctx.member._id,
    createdAt: Date.now(),
    ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
    ...(input.rotatedFrom ? { rotatedFrom: input.rotatedFrom } : {}),
  });
  return { id, key: made.key, hint: keyHint(input.mode, made.keyId, made.last4), keyId: made.keyId };
}

/** A new key. Its whole value is in this answer and nowhere else: Selestial keeps only a hash of it. */
export const createKey = ownerMutation({
  args: { connectionId: v.id("integrationConnections"), mode: modeValidator, label: v.string(), scopes: scopeList, expiresInDays: v.optional(v.number()) },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    await requireGranted(ctx);
    await requireRecentSignIn(ctx, "make an API key");
    const connection = await ownConnection(ctx, args.connectionId);
    if (connection.status !== "active") throw userError("This connection was revoked.");
    const label = text(args.label, "The key's label", 60);
    const scopes = scopesOf(args.scopes);
    if (scopes.some((scope) => !connection.scopes.includes(scope))) throw userError("A key can only have permissions its connection has.");
    if (args.expiresInDays !== undefined && !(EXPIRY_DAYS as readonly number[]).includes(args.expiresInDays)) throw userError("Choose an expiry of 30, 90, 180 or 365 days, or none.");
    const issued = await issueKey(ctx, connection, { mode: args.mode, label, scopes, ...(args.expiresInDays ? { expiresAt: Date.now() + args.expiresInDays * DAY } : {}) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "api_key.created", actor: byMember(ctx), subject: { table: "apiKeys", id: issued.id }, data: { mode: args.mode, key: issued.keyId, connection: connection._id } });
    return { id: issued.id, key: issued.key, hint: issued.hint };
  },
});

/** A replacement key with the same settings. The old key keeps working for 24 hours (or until it expired anyway), then stops. */
export const rotateKey = ownerMutation({
  args: { apiKeyId: v.id("apiKeys") },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    await requireGranted(ctx);
    await requireRecentSignIn(ctx, "rotate an API key");
    const old = await ownKey(ctx, args.apiKeyId);
    const now = Date.now();
    if (keyState(old, now) !== "active") throw userError("Only an active key can be rotated. Make a new key instead.");
    if (old.replacedBy) throw userError("This key was already rotated.");
    const connection = await ownConnection(ctx, old.connectionId);
    if (connection.status !== "active") throw userError("This connection was revoked.");
    const lifetime = old.expiresAt !== undefined ? old.expiresAt - old.createdAt : undefined;
    const issued = await issueKey(ctx, connection, { mode: old.mode, label: old.label, scopes: old.scopes, rotatedFrom: old._id, ...(lifetime ? { expiresAt: now + lifetime } : {}) });
    const overlapEnds = Math.min(old.expiresAt ?? Infinity, now + ROTATION_OVERLAP_HOURS * HOUR);
    await ctx.db.patch(old._id, { replacedBy: issued.id, expiresAt: overlapEnds });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "api_key.rotated", actor: byMember(ctx), subject: { table: "apiKeys", id: issued.id }, data: { mode: old.mode, key: issued.keyId, replaced: old.keyId } });
    return { id: issued.id, key: issued.key, hint: issued.hint, oldKeyStopsAt: overlapEnds };
  },
});

export const revokeKey = ownerMutation({
  args: { apiKeyId: v.id("apiKeys"), reason: v.optional(v.string()) },
  whileLocked: true,
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    const key = await ownKey(ctx, args.apiKeyId);
    if (key.revokedAt !== undefined) return null;
    const reason = optionalText(args.reason, "The reason", 300);
    await ctx.db.patch(key._id, { revokedAt: Date.now(), revokedBy: { kind: "member", memberId: ctx.member._id }, ...(reason ? { revokeReason: reason } : {}) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "api_key.revoked", actor: byMember(ctx), subject: { table: "apiKeys", id: key._id }, data: { mode: key.mode, key: key.keyId } });
    return null;
  },
});

// ── Webhook endpoints ────────────────────────────────────────────────────────────────────────────

function eventsOf(company: Doc<"companies">, connection: Doc<"integrationConnections">, values: readonly string[]): EventType[] {
  if (values.some((value) => !isEventType(value))) throw userError("One of the events isn't one Selestial sends.");
  const picked = EVENT_TYPES.filter((type) => values.includes(type));
  if (picked.length === 0) throw userError("Choose at least one event to send.");
  for (const type of picked) {
    if (!connectionCovers(company, connection, EVENT_INFO[type].scope)) throw userError(`"${EVENT_INFO[type].owner}" needs the connection to have permission to ${SCOPE_INFO[EVENT_INFO[type].scope].owner.toLowerCase()}, in a plan that includes it.`);
  }
  return picked;
}

async function sealedPair(endpointId: Id<"webhookEndpoints">): Promise<{ secret: string; sealed: string }> {
  const secret = newWebhookSecret();
  const sealed = await seal(secret, endpointId);
  if (!sealed) throw userError("Webhook signing isn't set up on Selestial's side yet, so endpoints can't be added. Selestial has been told.");
  return { secret, sealed };
}

/** A new endpoint. Its signing secret is in this answer and nowhere else in the clear: Selestial keeps it sealed. */
export const createEndpoint = ownerMutation({
  args: { connectionId: v.id("integrationConnections"), url: v.string(), events: v.array(v.string()), mode: modeValidator, description: v.optional(v.string()) },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    await requireGranted(ctx);
    await requireRecentSignIn(ctx, "send events to a new webhook address");
    const connection = await ownConnection(ctx, args.connectionId);
    if (connection.status !== "active") throw userError("This connection was revoked.");
    const problem = destinationProblem(args.url);
    if (problem) throw userError(problem);
    const events = eventsOf(ctx.company, connection, args.events);
    const description = optionalText(args.description, "The description", 120);
    const existing = (
      await ctx.db
        .query("webhookEndpoints")
        .withIndex("by_connection", (q) => q.eq("connectionId", connection._id))
        .filter((q) => q.eq(q.field("deletedAt"), undefined))
        .take(50)
    ).filter((row) => row.deletedAt === undefined);
    if (existing.length >= DEFAULT_LIMITS.endpointsPerConnection) throw userError(`A connection can have ${DEFAULT_LIMITS.endpointsPerConnection} webhook endpoints. Remove one first.`, "limit");
    if (!(await secretsConfigured())) throw userError("Webhook signing isn't set up on Selestial's side yet, so endpoints can't be added. Selestial has been told.");
    const id = await ctx.db.insert("webhookEndpoints", {
      companyId: ctx.companyId,
      connectionId: connection._id,
      url: normalDestination(args.url),
      ...(description ? { description } : {}),
      events,
      mode: args.mode,
      status: "enabled",
      sealedSecret: "",
      secretLast4: "",
      createdBy: ctx.member._id,
      createdAt: Date.now(),
      failedInRow: 0,
    });
    const pair = await sealedPair(id);
    await ctx.db.patch(id, { sealedSecret: pair.sealed, secretLast4: pair.secret.slice(-4) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "webhook_endpoint.created", actor: byMember(ctx), subject: { table: "webhookEndpoints", id }, data: { mode: args.mode, events: events.join(" "), host: new URL(args.url).hostname } });
    return { id, secret: pair.secret };
  },
});

export const updateEndpoint = ownerMutation({
  args: { endpointId: v.id("webhookEndpoints"), events: v.optional(v.array(v.string())), description: v.optional(v.string()) },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    const endpoint = await ownEndpoint(ctx, args.endpointId);
    const connection = await ownConnection(ctx, endpoint.connectionId);
    const patch: Partial<Doc<"webhookEndpoints">> = {};
    if (args.events !== undefined) patch.events = eventsOf(ctx.company, connection, args.events);
    if (args.description !== undefined) patch.description = optionalText(args.description, "The description", 120);
    await ctx.db.patch(endpoint._id, patch);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "webhook_endpoint.updated", actor: byMember(ctx), subject: { table: "webhookEndpoints", id: endpoint._id }, data: { events: (patch.events ?? endpoint.events).join(" ") } });
    return null;
  },
});

export const setEndpointEnabled = ownerMutation({
  args: { endpointId: v.id("webhookEndpoints"), enabled: v.boolean() },
  whileLocked: true,
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    const endpoint = await ownEndpoint(ctx, args.endpointId);
    if (args.enabled) {
      await requireGranted(ctx);
      const connection = await ownConnection(ctx, endpoint.connectionId);
      if (connection.status !== "active") throw userError("This endpoint's connection was revoked.");
      await ctx.db.patch(endpoint._id, { status: "enabled", disabledReason: undefined, disabledAt: undefined, failedInRow: 0 });
    } else {
      await ctx.db.patch(endpoint._id, { status: "disabled", disabledReason: "owner", disabledAt: Date.now() });
      await cancelWaiting(ctx, endpoint._id, "endpoint_disabled");
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.enabled ? "webhook_endpoint.enabled" : "webhook_endpoint.disabled", actor: byMember(ctx), subject: { table: "webhookEndpoints", id: endpoint._id }, data: { reason: "owner" } });
    return null;
  },
});

/** A new signing secret. Deliveries are signed with both secrets for 24 hours, so the receiver can switch without a gap. */
export const rotateEndpointSecret = ownerMutation({
  args: { endpointId: v.id("webhookEndpoints") },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    await requireRecentSignIn(ctx, "make a new signing secret");
    const endpoint = await ownEndpoint(ctx, args.endpointId);
    const pair = await sealedPair(endpoint._id);
    const until = Date.now() + ROTATION_OVERLAP_HOURS * HOUR;
    await ctx.db.patch(endpoint._id, { sealedSecret: pair.sealed, secretLast4: pair.secret.slice(-4), previousSealedSecret: endpoint.sealedSecret, previousSecretUntil: until });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "webhook_endpoint.secret_rotated", actor: byMember(ctx), subject: { table: "webhookEndpoints", id: endpoint._id } });
    return { secret: pair.secret, previousWorksUntil: until };
  },
});

export const deleteEndpoint = ownerMutation({
  args: { endpointId: v.id("webhookEndpoints") },
  whileLocked: true,
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    const endpoint = await ownEndpoint(ctx, args.endpointId);
    await ctx.db.patch(endpoint._id, { deletedAt: Date.now(), status: "disabled", disabledReason: "owner", sealedSecret: "", previousSealedSecret: undefined, previousSecretUntil: undefined });
    await cancelWaiting(ctx, endpoint._id, "endpoint_deleted");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "webhook_endpoint.deleted", actor: byMember(ctx), subject: { table: "webhookEndpoints", id: endpoint._id } });
    return null;
  },
});

/** A labelled test event to one endpoint, tried once. It names no real record. */
export const sendTestEvent = ownerMutation({
  args: { endpointId: v.id("webhookEndpoints") },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    await requireGranted(ctx);
    const endpoint = await ownEndpoint(ctx, args.endpointId);
    const connection = await ownConnection(ctx, endpoint.connectionId);
    if (connection.status !== "active") throw userError("This endpoint's connection was revoked.");
    if (!(await allow(ctx, `api:test-events:${ctx.companyId}`, DEFAULT_LIMITS.testEventsPerHour, HOUR))) throw userError(`You can send ${DEFAULT_LIMITS.testEventsPerHour} test events an hour. Try again later.`, "limit");
    const id = publicId("evt");
    const occurredAt = Date.now();
    const eventId = await ctx.db.insert("webhookEvents", {
      companyId: ctx.companyId,
      connectionId: connection._id,
      mode: endpoint.mode,
      publicId: id,
      type: TEST_EVENT_TYPE,
      payload: payloadOf({ id, type: TEST_EVENT_TYPE, occurredAt, mode: endpoint.mode, data: { object: "test", message: "A test event from Selestial. It names no real record.", test: true } }),
      occurredAt,
    });
    const deliveryId = await queueDelivery(ctx, { event: (await ctx.db.get(eventId))!, endpoint, manual: "test" });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "webhook_endpoint.test_sent", actor: byMember(ctx), subject: { table: "webhookDeliveries", id: deliveryId } });
    return deliveryId;
  },
});

/** Sends an event to its endpoint again, as the same event (same id and payload), whatever happened before. */
export const redeliver = ownerMutation({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    await requireGranted(ctx);
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery || delivery.companyId !== ctx.companyId) notFound();
    if (delivery.status === "pending") throw userError("This delivery is still being tried.");
    const endpoint = await ownEndpoint(ctx, delivery.endpointId);
    if (endpoint.status !== "enabled") throw userError("Turn the endpoint back on first.");
    const event = await ctx.db.get(delivery.eventId);
    if (!event) throw userError("This event is older than 30 days and can't be sent again.");
    if (!(await allow(ctx, `api:replays:${ctx.companyId}`, DEFAULT_LIMITS.replaysPerHour, HOUR))) throw userError(`You can try ${DEFAULT_LIMITS.replaysPerHour} deliveries again an hour. Try again later.`, "limit");
    const id = await queueDelivery(ctx, { event, endpoint, manual: "replay", replayOf: delivery._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "webhook.redelivered", actor: byMember(ctx), subject: { table: "webhookDeliveries", id }, data: { event: event.publicId } });
    return id;
  },
});
