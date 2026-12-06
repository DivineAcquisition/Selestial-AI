/**
 * Staff › Developers: Selestial's controls over the invite-only API (docs/developer/00-architecture.md).
 *
 * Staff decide which companies may use the API at all, approve integration partners, set a company's request
 * limits, and can suspend or revoke access or a single key when something is wrong. Every decision is recorded
 * with the staff member, the time and the reason. Staff never see a key's secret or a webhook secret (nobody can:
 * only hashes and sealed values are kept), and nothing here opens a company's workspace: that is still a support
 * session, which cannot open developer access.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { staffMutation, staffQuery } from "./lib/builders";
import { notAllowed, notFound, userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { developerAccessOf } from "./lib/developer/access";
import { DEFAULT_LIMITS, keyHint } from "./lib/developer/contract";
import { partnerCode } from "./lib/developer/keys";
import { DAY, limitsFor } from "./lib/developer/limits";
import { endConnection } from "./lib/developer/manage";
import { ACCESS_STATUSES, type AccessStatus } from "./lib/developer/schema";
import { capabilitiesOf } from "./lib/support/catalog";
import { literals } from "./lib/statuses";
import { text } from "./lib/text";

function requireView(staff: Doc<"staff">) {
  if (!capabilitiesOf(staff).has("workspace.view")) notAllowed();
}

async function staffName(ctx: QueryCtx, id: Id<"staff">): Promise<string> {
  const row = await ctx.db.get(id);
  return row?.name || row?.email || "Selestial staff";
}

async function byWho(ctx: QueryCtx, by: Doc<"developerAccess">["history"][number]["by"]): Promise<string> {
  if (by.kind === "staff") return staffName(ctx, by.staffId);
  if (by.kind === "member") return `${(await ctx.db.get(by.memberId))?.name ?? "A member"} (Owner)`;
  return "Selestial";
}

/** Requests waiting, companies with access, and partners. */
export const overview = staffQuery({
  args: {},
  handler: async (ctx) => {
    requireView(ctx.staff);
    const rows: Doc<"developerAccess">[] = [];
    for (const status of ACCESS_STATUSES) {
      rows.push(
        ...(await ctx.db
          .query("developerAccess")
          .withIndex("by_status_updated", (q) => q.eq("status", status))
          .order("desc")
          .take(200)),
      );
    }
    const companies = [];
    for (const row of rows) {
      const company = await ctx.db.get(row.companyId);
      const connections = await ctx.db
        .query("integrationConnections")
        .withIndex("by_company", (q) => q.eq("companyId", row.companyId))
        .take(50);
      const requests = await ctx.db
        .query("apiRequests")
        .withIndex("by_company_at", (q) => q.eq("companyId", row.companyId).gt("at", Date.now() - 7 * DAY))
        .take(5000);
      companies.push({
        companyId: row.companyId,
        companyName: company?.name ?? "Deleted company",
        plan: company?.plan ?? null,
        status: row.status,
        request: row.request
          ? {
              at: row.request.at,
              useCase: row.request.useCase,
              kind: row.request.kind,
              partnerName: row.request.partnerName ?? null,
              by: (await ctx.db.get(row.request.by))?.name ?? "A member",
              supportRequestId: row.request.supportRequestId ?? null,
              supportReference: row.request.supportRequestId ? ((await ctx.db.get(row.request.supportRequestId))?.reference ?? null) : null,
            }
          : null,
        reason: row.reason ?? null,
        updatedAt: row.updatedAt,
        activeConnections: connections.filter((connection) => connection.status === "active").length,
        requests7d: requests.length,
        refused7d: requests.filter((request) => request.status >= 400).length,
      });
    }
    const partners = [];
    for (const status of ["active", "suspended"] as const) {
      for (const partner of await ctx.db
        .query("integrationPartners")
        .withIndex("by_status", (q) => q.eq("status", status))
        .take(200)) {
        const connections = await ctx.db
          .query("integrationConnections")
          .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
          .take(500);
        partners.push({ id: partner._id, name: partner.name, code: partner.code, website: partner.website ?? null, status: partner.status, statusReason: partner.statusReason ?? null, createdAt: partner.createdAt, companies: new Set(connections.filter((row) => row.status === "active").map((row) => row.companyId)).size });
      }
    }
    return { companies, partners, defaults: DEFAULT_LIMITS };
  },
});

/** One company's developer access in detail: history, connections, keys (never secrets), endpoints and recent outcomes. */
export const company = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    requireView(ctx.staff);
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const access = await developerAccessOf(ctx, company._id);
    const now = Date.now();
    const connections = await ctx.db
      .query("integrationConnections")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .take(100);
    const keys = await ctx.db
      .query("apiKeys")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .take(300);
    const endpoints = await ctx.db
      .query("webhookEndpoints")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .take(100);
    const requests = await ctx.db
      .query("apiRequests")
      .withIndex("by_company_at", (q) => q.eq("companyId", company._id))
      .order("desc")
      .take(50);
    const history = [];
    for (const entry of access?.history ?? []) history.push({ status: entry.status, at: entry.at, by: await byWho(ctx, entry.by), reason: entry.reason ?? null });
    return {
      companyName: company.name,
      plan: company.plan ?? null,
      access: access ? { status: access.status, reason: access.reason ?? null, request: access.request ? { useCase: access.request.useCase, kind: access.request.kind, partnerName: access.request.partnerName ?? null, at: access.request.at, supportRequestId: access.request.supportRequestId ?? null } : null, limits: access.limits ?? null, effectiveLimits: limitsFor(access) } : null,
      history: history.reverse(),
      connections: await Promise.all(
        connections.map(async (connection) => ({
          id: connection._id,
          name: connection.name,
          kind: connection.kind,
          partner: connection.partnerId ? ((await ctx.db.get(connection.partnerId))?.name ?? null) : null,
          status: connection.status,
          scopes: connection.scopes,
          authorizedAt: connection.authorizedAt,
          lastUsedAt: connection.lastUsedAt ?? null,
        })),
      ),
      keys: keys.map((key) => ({
        id: key._id,
        connectionId: key.connectionId,
        hint: keyHint(key.mode, key.keyId, key.last4),
        label: key.label,
        mode: key.mode,
        scopes: key.scopes,
        state: key.revokedAt !== undefined ? "revoked" : key.expiresAt !== undefined && key.expiresAt <= now ? "expired" : "active",
        createdAt: key.createdAt,
        lastUsedAt: key.lastUsedAt ?? null,
      })),
      endpoints: endpoints
        .filter((row) => row.deletedAt === undefined)
        .map((row) => ({ id: row._id, connectionId: row.connectionId, host: new URL(row.url).hostname, mode: row.mode, status: row.status, disabledReason: row.disabledReason ?? null, failedInRow: row.failedInRow, events: row.events })),
      requests: requests.map((row) => ({ at: row.at, requestId: row.requestId, route: `${row.method} ${row.route}`, status: row.status, code: row.code ?? null, mode: row.mode })),
    };
  },
});

const decisionValidator = v.union(v.literal("granted"), v.literal("declined"), v.literal("suspended"), v.literal("revoked"));

/**
 * Grants, declines, suspends or revokes a company's developer access, with the reason the Owner is shown.
 * Suspending stops every request and delivery until it is granted again; revoking also revokes every connection
 * and key for good.
 */
export const decide = staffMutation({
  args: { companyId: v.id("companies"), status: decisionValidator, reason: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const reason = text(args.reason, "The reason", 500);
    const access = await developerAccessOf(ctx, company._id);
    const now = Date.now();
    const from: AccessStatus | null = access?.status ?? null;
    const allowed: Record<typeof args.status, readonly (AccessStatus | null)[]> = {
      granted: [null, "requested", "declined", "suspended", "revoked"],
      declined: ["requested"],
      suspended: ["granted"],
      revoked: ["granted", "suspended"],
    };
    if (!allowed[args.status].includes(from)) throw userError(`Access that is ${from ?? "not requested"} can't be ${args.status}.`);
    if (args.status === "granted" && (company.closingAt !== undefined || company.deletedAt !== undefined)) throw userError("This company is being deleted.");
    const entry = { status: args.status, at: now, by: { kind: "staff" as const, staffId: ctx.staff._id }, reason };
    let id: Id<"developerAccess">;
    if (access) {
      await ctx.db.patch(access._id, { status: args.status, reason, decidedAt: now, history: [...access.history, entry].slice(-50), updatedAt: now });
      id = access._id;
    } else {
      id = await ctx.db.insert("developerAccess", { companyId: company._id, status: args.status, reason, decidedAt: now, history: [entry], updatedAt: now });
    }
    if (args.status === "revoked") {
      for (const connection of await ctx.db
        .query("integrationConnections")
        .withIndex("by_company", (q) => q.eq("companyId", company._id))
        .take(200)) {
        if (connection.status === "active") await endConnection(ctx, connection, { kind: "staff", staffId: ctx.staff._id }, "Developer access was revoked by Selestial.");
      }
    }
    await recordEvent(ctx, { companyId: company._id, type: `developer_access.${args.status}`, actor: { kind: "system" }, subject: { table: "developerAccess", id }, data: { staff: ctx.staff._id, from } });
    return null;
  },
});

const limitValue = v.optional(v.number());

/** A company's own request limits. Anything left out uses the default. */
export const setLimits = staffMutation({
  args: { companyId: v.id("companies"), requestsPerMinute: limitValue, writesPerMinute: limitValue, liveWritesPerDay: limitValue, testWritesPerDay: limitValue, reason: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const access = await developerAccessOf(ctx, args.companyId);
    if (!access) throw userError("This company has no developer access to set limits for.");
    const reason = text(args.reason, "The reason", 300);
    const limits: NonNullable<Doc<"developerAccess">["limits"]> = {};
    const bounds = { requestsPerMinute: 1200, writesPerMinute: 600, liveWritesPerDay: 50_000, testWritesPerDay: 10_000 } as const;
    for (const name of Object.keys(bounds) as (keyof typeof bounds)[]) {
      const value = args[name];
      if (value === undefined) continue;
      if (!Number.isSafeInteger(value) || value < 1 || value > bounds[name]) throw userError(`${name} must be a whole number from 1 to ${bounds[name]}.`);
      limits[name] = value;
    }
    await ctx.db.patch(access._id, { limits, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: args.companyId, type: "developer_access.limits_set", actor: { kind: "system" }, subject: { table: "developerAccess", id: access._id }, data: { staff: ctx.staff._id, reason: reason.slice(0, 60), ...limits } });
    return null;
  },
});

/** Revokes one key at once, for example when it was exposed. The Owner sees that Selestial revoked it. */
export const revokeKey = staffMutation({
  args: { apiKeyId: v.id("apiKeys"), reason: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const key = await ctx.db.get(args.apiKeyId);
    if (!key) notFound();
    if (key.revokedAt !== undefined) return null;
    const reason = text(args.reason, "The reason", 300);
    await ctx.db.patch(key._id, { revokedAt: Date.now(), revokedBy: { kind: "staff", staffId: ctx.staff._id }, revokeReason: reason });
    await recordEvent(ctx, { companyId: key.companyId, type: "api_key.revoked", actor: { kind: "system" }, subject: { table: "apiKeys", id: key._id }, data: { staff: ctx.staff._id, mode: key.mode, key: key.keyId } });
    return null;
  },
});

export const revokeConnection = staffMutation({
  args: { connectionId: v.id("integrationConnections"), reason: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) notFound();
    if (connection.status === "revoked") return null;
    const reason = text(args.reason, "The reason", 300);
    await endConnection(ctx, connection, { kind: "staff", staffId: ctx.staff._id }, reason);
    await recordEvent(ctx, { companyId: connection.companyId, type: "integration.revoked", actor: { kind: "system" }, subject: { table: "integrationConnections", id: connection._id }, data: { staff: ctx.staff._id, kind: connection.kind } });
    return null;
  },
});

// ── Partners ─────────────────────────────────────────────────────────────────────────────────────

export const createPartner = staffMutation({
  args: { name: v.string(), website: v.optional(v.string()) },
  adminOnly: true,
  handler: async (ctx, args) => {
    const name = text(args.name, "The partner's name", 80);
    let website: string | undefined;
    if (args.website?.trim()) {
      try {
        const url = new URL(args.website.trim());
        if (url.protocol !== "https:") throw new Error("not https");
        website = url.toString();
      } catch {
        throw userError("The partner's website must be an https:// address.");
      }
    }
    let code = partnerCode();
    for (let tries = 0; tries < 5; tries += 1) {
      const taken = await ctx.db
        .query("integrationPartners")
        .withIndex("by_code", (q) => q.eq("code", code))
        .unique();
      if (!taken) break;
      code = partnerCode();
    }
    const now = Date.now();
    const id = await ctx.db.insert("integrationPartners", { name, code, ...(website ? { website } : {}), status: "active", createdAt: now, createdBy: ctx.staff._id, history: [{ status: "active", at: now, by: ctx.staff._id }] });
    return { id, code };
  },
});

/** Suspending a partner stops every company's connection to it at once, until it is made active again. */
export const setPartnerStatus = staffMutation({
  args: { partnerId: v.id("integrationPartners"), status: literals(["active", "suspended"] as const), reason: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const partner = await ctx.db.get(args.partnerId);
    if (!partner) notFound();
    const reason = text(args.reason, "The reason", 300);
    if (partner.status === args.status) return null;
    await ctx.db.patch(partner._id, { status: args.status, statusReason: reason, history: [...partner.history, { status: args.status, at: Date.now(), by: ctx.staff._id, reason }].slice(-50) });
    // Each company it is connected to has the change in its own log.
    for (const connection of await ctx.db
      .query("integrationConnections")
      .withIndex("by_partner", (q) => q.eq("partnerId", partner._id))
      .take(500)) {
      if (connection.status !== "active") continue;
      await recordEvent(ctx, { companyId: connection.companyId, type: args.status === "suspended" ? "integration.partner_suspended" : "integration.partner_reinstated", actor: { kind: "system" }, subject: { table: "integrationConnections", id: connection._id }, data: { staff: ctx.staff._id, partner: partner.code } });
    }
    return null;
  },
});
