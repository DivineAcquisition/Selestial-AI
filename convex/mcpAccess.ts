/**
 * Selestial as an MCP server's backend (docs/mcp/00-architecture.md). The protocol itself is served by the Next.js route
 * (src/app/api/mcp/route.ts, src/lib/mcp/server.ts); every operation it offers lands here and is checked here, on each
 * call, by lib/mcp/access.ts: the token, the company, the person and the scope.
 *
 * Two reads (objective progress, service capacity) and one write that only creates a reviewable objective draft and
 * returns its review link: starting it still takes a person in Selestial. Nothing here proxies other commands or gives
 * general data access. Each call is logged with operation, status and refusal reason, never its arguments, its answer or
 * the token.
 *
 * Settings › Assistants is the Owner's side: create access (shown once), see it, revoke it, or stop all of it. Selestial
 * staff's release switch per company is in convex/mcpStaff.ts.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { forecastCapacity } from "./intelligence/capacity";
import { loadSupply } from "./lib/booking/capacity";
import { ownerMutation, ownerQuery, serverMutation, type MemberAccess } from "./lib/builders";
import { nextUtcMidnight, take } from "./lib/developer/limits";
import { userError, notFound } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { authorize, companyRefusal, MCP_LIMITS, MCP_LOG_DAYS, MCP_MAX_TOKENS, mcpAudience, REFUSALS, refuse, SCOPE_WORDS, sha256, type CompanyRefusal, type McpScope, type Refused, type RefusalReason } from "./lib/mcp/access";
import { MCP_SCOPES, mcpScopeValidator } from "./lib/mcp/schema";
import { composeValidator } from "./lib/objectives/compose";
import { saveDraftObjective, objectiveHref } from "./lib/objectives/actions";
import { maskMoney, seesAmounts } from "./lib/objectives/visibility";
import { requestValidator } from "./lib/objectives/validators";
import { allow, allowShared } from "./lib/rateLimit";
import { requireRecentSignIn } from "./lib/recentSignIn";
import { text } from "./lib/text";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `smcp_${btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

async function log(ctx: MutationCtx, token: Doc<"mcpTokens">, operation: string, status: Doc<"mcpCalls">["status"], reason?: RefusalReason) {
  const now = Date.now();
  await ctx.db.insert("mcpCalls", { companyId: token.companyId, tokenId: token._id, operation, status, ...(reason ? { reason } : {}), trace: crypto.randomUUID(), at: now });
  if (status === "ok") await ctx.db.patch(token._id, { lastUsedAt: now });
}

/** The refusal as the web server sees it, logged first. A client that keeps retrying is logged a few times a minute, not each time. */
async function refused(ctx: MutationCtx, token: Doc<"mcpTokens"> | null, operation: string, why: Refused): Promise<Omit<Refused, "reason">> {
  // An unknown token is counted for staff and nothing about it is kept.
  if (!token) await allowShared(ctx, "mcp:unknown", Number.POSITIVE_INFINITY, DAY);
  else if (await allow(ctx, `mcp:refusal:${token._id}`, 5, MINUTE)) await log(ctx, token, operation, "refused", why.reason);
  return { ok: false, status: why.status, why: why.why, ...(why.retryAfterSeconds !== undefined ? { retryAfterSeconds: why.retryAfterSeconds } : {}) };
}

/**
 * Called only by the Selestial web server's MCP route (src/app/api/mcp/route.ts), which holds PUBLIC_FORM_SECRET
 * (serverMutation). The bearer token the assistant presented is then checked here on every call.
 */
const authArgs = { token: v.string(), audience: v.string() };

/**
 * The first step of every request, before any protocol work, including the tool list: whether this token may use the
 * server at all, and whether it is within its limits.
 */
export const check = serverMutation({
  args: authArgs,
  handler: async (ctx, args) => {
    const auth = await authorize(ctx, { ...args, scope: null });
    if (!auth.ok) return refused(ctx, auth.token, "connect", auth);
    const { token, company } = auth.who;
    const now = Date.now();
    for (const [key, limit] of [[`mcp:token:${token._id}`, MCP_LIMITS.perTokenMinute], [`mcp:company:${company._id}`, MCP_LIMITS.perCompanyMinute]] as const) {
      const window = await take(ctx, key, limit, MINUTE, now);
      if (!window.ok) return refused(ctx, token, "connect", refuse("limit", Math.max(1, Math.ceil((window.resetAt - now) / 1000))));
    }
    return { ok: true as const, scopes: token.scopes };
  },
});

/** Read: where each objective stands. Amounts only for the Owner; everyone else sees a share. */
export const objectiveProgress = serverMutation({
  args: authArgs,
  handler: async (ctx, args) => {
    const auth = await authorize(ctx, { ...args, scope: "objectives:read" });
    if (!auth.ok) return refused(ctx, auth.token, "objective_progress", auth);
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
    if (!auth.ok) return refused(ctx, auth.token, "service_capacity", auth);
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
    if (!auth.ok) return refused(ctx, auth.token, "draft_objective", auth);
    const { company, member, role, token } = auth.who;
    const now = Date.now();
    if (!(await take(ctx, `mcp:drafts:${company._id}:${new Date(now).toISOString().slice(0, 10)}`, MCP_LIMITS.draftsPerCompanyDay, DAY, now)).ok) return refused(ctx, token, "draft_objective", refuse("limit", Math.ceil((nextUtcMidnight(now) - now) / 1000)));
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

// ── The Owner's screen: Settings › Assistants ─────────────────────────────────────────────────────

/** Assistant access is the Owner's to give: a support session never opens it, as for developer access. */
function ownerOnly(ctx: MemberAccess) {
  if (ctx.support) throw userError("Assistant access is the Owner's to manage. It can't be opened in a support session.", "not_allowed");
}

const switchedOn = () => process.env.MCP_SERVER?.trim().toLowerCase() === "on";

/** Everything the screen shows. Never a token or any part of its secret: only its name, scopes, dates and use. */
export const overview = ownerQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    ownerOnly(ctx);
    const now = Date.now();
    const rows = await ctx.db
      .query("mcpTokens")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(100);
    const names = new Map<string, string>();
    const access = [];
    for (const row of rows) {
      const member = await ctx.db.get(row.memberId);
      names.set(row._id, row.name);
      access.push({
        id: row._id,
        name: row.name,
        person: member?.name ?? "Someone no longer on the team",
        scopes: row.scopes.map((scope) => ({ scope, words: SCOPE_WORDS[scope] })),
        state: row.revokedAt !== undefined ? ("revoked" as const) : row.expiresAt <= now ? ("expired" as const) : ("active" as const),
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        revokedAt: row.revokedAt ?? null,
        // Set only by a call that was allowed, so "not used yet" is said until an assistant really got an answer.
        lastUsedAt: row.lastUsedAt ?? null,
      });
    }
    const calls = await ctx.db
      .query("mcpCalls")
      .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(25);
    const blocked: CompanyRefusal | "off" | null = switchedOn() ? companyRefusal(ctx.company) : "off";
    return {
      address: mcpAudience(),
      /** What stops every assistant now, or null: off (for everyone), not_open, stopped, plan or company_unavailable. */
      blocked,
      stoppedAt: ctx.company.assistants?.stoppedAt ?? null,
      choices: MCP_SCOPES.map((scope) => ({ scope, words: SCOPE_WORDS[scope], writes: scope === "objectives:draft" })),
      access,
      activity: calls.map((call) => ({ id: call._id, at: call.at, name: names.get(call.tokenId) ?? "Older access", operation: call.operation, allowed: call.status === "ok", why: call.reason && call.reason in REFUSALS ? REFUSALS[call.reason as RefusalReason].owner : null })),
      logDays: MCP_LOG_DAYS,
    };
  },
});

/** Access for one assistant, acting as the Owner who makes it. The token is in this answer and nowhere else: only its hash is kept. */
export const createToken = ownerMutation({
  args: { name: v.string(), scopes: v.array(mcpScopeValidator), days: v.number() },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    if (!switchedOn()) throw userError("Assistants aren't available in Selestial yet.", "not_allowed");
    const blocked = companyRefusal(ctx.company);
    if (blocked === "stopped") throw userError("Assistant access is stopped for your company. Turn it back on first.");
    if (blocked === "plan") throw userError("Assistants need an active Selestial plan. Choose one in Plan & usage first.", "plan");
    if (blocked) throw userError("Selestial hasn't opened assistants to your company yet.", "not_allowed");
    await requireRecentSignIn(ctx, "give an assistant access");
    const name = text(args.name, "The assistant's name", 60);
    const scopes: McpScope[] = MCP_SCOPES.filter((scope) => args.scopes.includes(scope));
    if (!scopes.length) throw userError("Choose at least one thing it may see.");
    if (![7, 30, 90].includes(args.days)) throw userError("Choose 7, 30 or 90 days.");
    const now = Date.now();
    const existing = await ctx.db
      .query("mcpTokens")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(200);
    if (existing.filter((row) => row.revokedAt === undefined && row.expiresAt > now).length >= MCP_MAX_TOKENS) throw userError(`You can have ${MCP_MAX_TOKENS} at a time. Revoke one you don't use first.`);
    const token = newToken();
    const expiresAt = now + args.days * DAY;
    const id = await ctx.db.insert("mcpTokens", { companyId: ctx.companyId, memberId: ctx.member._id, name, tokenHash: await sha256(token), prefix: token.slice(0, 10), scopes, audience: mcpAudience(), expiresAt, createdBy: ctx.member._id, createdAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "mcp.token_created", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { tokenId: id, scopes: scopes.join(",") } });
    return { tokenId: id, token, audience: mcpAudience(), expiresAt };
  },
});

/** Stops one assistant at its next call, for good. Works while the account is locked. */
export const revokeToken = ownerMutation({
  whileLocked: true,
  args: { tokenId: v.id("mcpTokens") },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    const row = await ctx.db.get(args.tokenId);
    if (!row || row.companyId !== ctx.companyId) notFound();
    if (row.revokedAt !== undefined) return null;
    await ctx.db.patch(row._id, { revokedAt: Date.now(), revokedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "mcp.token_revoked", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { tokenId: row._id } });
    return null;
  },
});

/** The Owner's stop for every assistant at once, and turning it back on. Nothing is revoked: access still in date works again. */
export const setStopped = ownerMutation({
  whileLocked: true,
  args: { stopped: v.boolean() },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    const now = ctx.company.assistants;
    if ((now?.stoppedAt !== undefined) === args.stopped) return null;
    if (!args.stopped) await requireRecentSignIn(ctx, "let assistants back in");
    const kept = { open: now?.open ?? false, ...(now?.changedAt !== undefined ? { changedAt: now.changedAt } : {}), ...(now?.changedBy ? { changedBy: now.changedBy } : {}), ...(now?.note ? { note: now.note } : {}) };
    await ctx.db.patch(ctx.companyId, { assistants: { ...kept, ...(args.stopped ? { stoppedAt: Date.now(), stoppedBy: ctx.member._id } : {}) } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.stopped ? "mcp.stopped" : "mcp.resumed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

const PURGE_BATCH = 500;

/** Daily: call records past their keeping time are deleted, a batch at a time until none are left. */
export const purge = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ removed: number }> => {
    const rows = await ctx.db
      .query("mcpCalls")
      .withIndex("by_at", (q) => q.lt("at", Date.now() - MCP_LOG_DAYS * DAY))
      .take(PURGE_BATCH);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === PURGE_BATCH) await ctx.scheduler.runAfter(0, internal.mcpAccess.purge, {});
    return { removed: rows.length };
  },
});
