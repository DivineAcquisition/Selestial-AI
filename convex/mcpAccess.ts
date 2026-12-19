/**
 * Selestial as an MCP server's backend (agent autonomy brief, workstream 8). The protocol itself is served by the
 * Next.js route (src/app/api/mcp/route.ts, src/lib/mcp/server.ts); every operation it offers lands here and is checked
 * here, on each call:
 *
 *  - the token: known (by its hash), not revoked, not expired, and issued for this server as its audience (RFC 8707);
 *    tokens issued for anything else are refused, never passed on;
 *  - the person it acts for: still an active Owner or Manager of the company, with their role applied (money is the
 *    Owner's, as everywhere: D18);
 *  - the scope the operation needs.
 *
 * Two reads (objective progress, service capacity) and one write that only creates a reviewable objective draft and
 * returns its review link: starting it still takes a person in Selestial. Nothing here proxies other commands or gives
 * general data access. Each call is logged with operation and status, never its body.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { forecastCapacity } from "./intelligence/capacity";
import { loadSupply } from "./lib/booking/capacity";
import { managerQuery, ownerMutation, serverMutation } from "./lib/builders";
import { userError, notFound } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { MCP_SCOPES, mcpScopeValidator } from "./lib/mcp/schema";
import { composeValidator } from "./lib/objectives/compose";
import { saveDraftObjective, objectiveHref } from "./lib/objectives/actions";
import { maskMoney, seesAmounts } from "./lib/objectives/visibility";
import { requestValidator } from "./lib/objectives/validators";
import { isManager, roleOf } from "./lib/roles";

const DAY = 24 * 60 * 60_000;
type Scope = (typeof MCP_SCOPES)[number];

/** The canonical URI tokens are issued for: this deployment's MCP endpoint. */
export function mcpAudience(env: Record<string, string | undefined> = process.env): string {
  const explicit = env.MCP_RESOURCE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "").toLowerCase();
  const origin = (env.APP_ORIGIN?.trim() || env.SITE_ORIGIN?.trim() || "https://app.selestial.io").replace(/\/+$/, "");
  return `${origin}/api/mcp`.toLowerCase();
}

async function sha256(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `smcp_${btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

export type Authorized = { token: Doc<"mcpTokens">; company: Doc<"companies">; member: Doc<"members">; role: ReturnType<typeof roleOf> };

/** Every check, on every call. Returns why it's refused, in words safe to show the caller. */
export async function authorize(ctx: MutationCtx, input: { token: string; audience: string; scope: Scope }): Promise<{ ok: true; who: Authorized } | { ok: false; status: 401 | 403; why: string }> {
  if (!input.token.startsWith("smcp_") || input.token.length > 200) return { ok: false, status: 401, why: "Invalid token." };
  const hash = await sha256(input.token);
  const token = await ctx.db
    .query("mcpTokens")
    .withIndex("by_hash", (q) => q.eq("tokenHash", hash))
    .unique();
  const now = Date.now();
  if (!token || token.revokedAt !== undefined || token.expiresAt <= now) return { ok: false, status: 401, why: "Invalid or expired token." };
  // Issued for this server only: a token for any other resource is refused, never forwarded.
  if (token.audience !== input.audience.replace(/\/+$/, "").toLowerCase() || token.audience !== mcpAudience()) return { ok: false, status: 401, why: "This token wasn't issued for this server." };
  const company = await ctx.db.get(token.companyId);
  const member = await ctx.db.get(token.memberId);
  if (!company || company.deletedAt !== undefined || company.closingAt !== undefined) return { ok: false, status: 401, why: "The company is no longer active." };
  if (!member || member.companyId !== company._id || member.status !== "active" || !isManager(roleOf(member.role))) return { ok: false, status: 401, why: "The person this token acts for no longer has access." };
  if (!token.scopes.includes(input.scope)) return { ok: false, status: 403, why: `This token doesn't allow ${input.scope}.` };
  return { ok: true, who: { token, company, member, role: roleOf(member.role) } };
}

async function log(ctx: MutationCtx, token: Doc<"mcpTokens"> | null, operation: string, status: Doc<"mcpCalls">["status"]) {
  if (!token) return;
  const now = Date.now();
  await ctx.db.insert("mcpCalls", { companyId: token.companyId, tokenId: token._id, operation, status, trace: `${operation}:${token.prefix}:${now}`, at: now });
  if (status === "ok") await ctx.db.patch(token._id, { lastUsedAt: now });
}


/**
 * Called only by the Selestial web server's MCP route (src/app/api/mcp/route.ts), which holds PUBLIC_FORM_SECRET
 * (serverMutation). The bearer token the assistant presented is then checked here on every call.
 */
const authArgs = { token: v.string(), audience: v.string() };

/** Whether a token may use the server at all (the route answers 401 before any protocol work when it can't). */
export const check = serverMutation({
  args: authArgs,
  handler: async (ctx, args) => {
    for (const scope of MCP_SCOPES) {
      const result = await authorize(ctx, { ...args, scope });
      if (result.ok) return { ok: true as const, scopes: result.who.token.scopes };
      if (result.status === 401) return { ok: false as const, status: 401 as const, why: result.why };
    }
    return { ok: false as const, status: 403 as const, why: "This token allows nothing on this server." };
  },
});

/** Read: where each objective stands. Amounts only for the Owner; everyone else sees a share. */
export const objectiveProgress = serverMutation({
  args: authArgs,
  handler: async (ctx, args) => {
    const auth = await authorize(ctx, { ...args, scope: "objectives:read" });
    if (!auth.ok) return { ok: false as const, status: auth.status, why: auth.why };
    const { company, role, token } = auth.who;
    const rows = await ctx.db
      .query("objectives")
      .withIndex("by_company_updated", (q) => q.eq("companyId", company._id))
      .order("desc")
      .take(25);
    const objectives = rows
      .filter((o) => o.state !== "closed" || (o.closedAt ?? 0) > Date.now() - 30 * DAY)
      .map((o) => {
        const sees = seesAmounts(o, role);
        return {
          id: o._id,
          title: sees ? o.title : maskMoney(o.title),
          state: o.state,
          health: o.health,
          progressShare: Math.max(0, Math.min(1, o.actual / Math.max(1, o.target))),
          ...(sees ? { actual: o.actual, target: o.target, unit: o.metric.unit } : {}),
          blocker: o.blocker ? (sees ? o.blocker.words : maskMoney(o.blocker.words)) : null,
          deadlineAt: o.deadlineAt ?? null,
          reviewPath: objectiveHref(o._id),
        };
      });
    await log(ctx, token, "objective_progress", "ok");
    return { ok: true as const, objectives, asOf: Date.now() };
  },
});

/** Read: open cleaner time ahead, from the schedule. */
export const serviceCapacity = serverMutation({
  args: { ...authArgs, days: v.number() },
  handler: async (ctx, args) => {
    const auth = await authorize(ctx, { token: args.token, audience: args.audience, scope: "capacity:read" });
    if (!auth.ok) return { ok: false as const, status: auth.status, why: auth.why };
    const days = Math.min(14, Math.max(1, Math.floor(args.days)));
    const now = Date.now();
    const supply = await loadSupply(ctx, auth.who.company, now, now + days * DAY);
    const forecast = forecastCapacity(supply, now, days);
    await log(ctx, auth.who.token, "service_capacity", "ok");
    return {
      ok: true as const,
      days: forecast.days.map((d) => ({ day: d.day, openMinutes: d.openMinutes, committedMinutes: d.committedMinutes, utilization: d.utilization })),
      cleaners: forecast.cleaners,
      complete: supply.through === undefined,
      asOf: now,
    };
  },
});

/** Write: a reviewable objective draft, as the token's person. It runs nothing; a person starts it in Selestial. */
export const draftObjective = serverMutation({
  args: { ...authArgs, request: requestValidator, compose: v.optional(composeValidator), requestKey: v.string() },
  handler: async (ctx, args) => {
    const auth = await authorize(ctx, { token: args.token, audience: args.audience, scope: "objectives:draft" });
    if (!auth.ok) return { ok: false as const, status: auth.status, why: auth.why };
    const { company, member, role, token } = auth.who;
    try {
      const saved = await saveDraftObjective(ctx, { company, companyId: company._id, member, role }, { request: args.request, compose: args.compose, requestKey: `mcp:${token._id}:${args.requestKey.slice(0, 60)}` });
      await log(ctx, token, "draft_objective", "ok");
      return { ok: true as const, objectiveId: saved.objectiveId, reviewPath: saved.href, started: false, duplicate: saved.duplicate };
    } catch (error) {
      await log(ctx, token, "draft_objective", "refused");
      const message = (error as { data?: { message?: unknown } }).data?.message;
      return { ok: false as const, status: 403 as const, why: typeof message === "string" ? message : "The draft couldn't be saved." };
    }
  },
});

// ── The Owner's screen ──────────────────────────────────────────────────────────────────────────

/** Creates a token for an outside assistant. The token is returned once; only its hash is kept. */
export const createToken = ownerMutation({
  args: { name: v.string(), scopes: v.array(mcpScopeValidator), days: v.number(), memberId: v.optional(v.id("members")) },
  handler: async (ctx, args) => {
    const name = args.name.trim().slice(0, 80);
    if (!name) throw userError("Name the assistant this is for.");
    const scopes = [...new Set(args.scopes)];
    if (!scopes.length) throw userError("Choose at least one thing it may do.");
    if (!(args.days >= 1 && args.days <= 90)) throw userError("A token lasts 1 to 90 days.");
    const memberId: Id<"members"> = args.memberId ?? ctx.member._id;
    const member = await ctx.db.get(memberId);
    if (!member || member.companyId !== ctx.companyId || member.status !== "active" || !isManager(roleOf(member.role))) throw userError("A token acts for an active Owner or Manager.");
    const token = newToken();
    const now = Date.now();
    const id = await ctx.db.insert("mcpTokens", { companyId: ctx.companyId, memberId, name, tokenHash: await sha256(token), prefix: token.slice(0, 10), scopes, audience: mcpAudience(), expiresAt: now + args.days * DAY, createdBy: ctx.member._id, createdAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "mcp.token_created", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "companies", id: ctx.companyId }, data: { tokenId: id, scopes: scopes.join(",") } });
    return { tokenId: id, token, audience: mcpAudience(), expiresAt: now + args.days * DAY };
  },
});

export const revokeToken = ownerMutation({
  windDown: true,
  args: { tokenId: v.id("mcpTokens") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.tokenId);
    if (!row || row.companyId !== ctx.companyId) notFound();
    if (row.revokedAt === undefined) await ctx.db.patch(row._id, { revokedAt: Date.now(), revokedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "mcp.token_revoked", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "companies", id: ctx.companyId }, data: { tokenId: row._id } });
    return null;
  },
});

export const tokens = managerQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("mcpTokens")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(50);
    const now = Date.now();
    return rows.map((row) => ({ id: row._id, name: row.name, prefix: row.prefix, scopes: row.scopes, state: row.revokedAt !== undefined ? "revoked" : row.expiresAt <= now ? "expired" : "active", expiresAt: row.expiresAt, lastUsedAt: row.lastUsedAt ?? null }));
  },
});
