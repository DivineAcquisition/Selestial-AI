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
 * Settings › Assistants is the people's side: connect an assistant by signing in or make an access token (shown once), see
 * what has access, revoke it. The Owner also decides whether Managers may, sees and revokes everyone's, and can stop all of
 * it. Selestial staff's release switch per company is in convex/mcpStaff.ts.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { forecastCapacity } from "./intelligence/capacity";
import { loadSupply } from "./lib/booking/capacity";
import { managerMutation, managerQuery, ownerMutation, serverMutation, signedInQuery, type MemberAccess } from "./lib/builders";
import { nextUtcMidnight, take } from "./lib/developer/limits";
import { userError, notFound } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { authorize, companyRefusal, connectionState, IDLE_DAYS, MCP_LIMITS, MCP_LOG_DAYS, MCP_MAX_TOKENS, mcpAudience, memberRefusal, REFUSALS, refuse, SCOPE_WORDS, sha256, type Caller, type CompanyRefusal, type Grant, type McpScope, type Refused, type RefusalReason } from "./lib/mcp/access";
import { assistantOf } from "./lib/mcp/clients";
import { MCP_SCOPES, mcpScopeValidator } from "./lib/mcp/schema";
import { composeValidator } from "./lib/objectives/compose";
import { saveDraftObjective, objectiveHref } from "./lib/objectives/actions";
import { maskMoney, seesAmounts } from "./lib/objectives/visibility";
import { requestValidator } from "./lib/objectives/validators";
import { allow, allowShared } from "./lib/rateLimit";
import { requireRecentSignIn } from "./lib/recentSignIn";
import { roleOf } from "./lib/roles";
import { text } from "./lib/text";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `smcp_${btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

/** How this access is named in the counters and the log: its row, never the credential. */
const companyIdOf = (grant: Grant) => grant.row.companyId;

async function log(ctx: MutationCtx, grant: Grant, operation: string, status: Doc<"mcpCalls">["status"], reason?: RefusalReason) {
  const now = Date.now();
  await ctx.db.insert("mcpCalls", { companyId: companyIdOf(grant), ...(grant.kind === "token" ? { tokenId: grant.row._id } : { connectionId: grant.row._id }), operation, status, ...(reason ? { reason } : {}), trace: crypto.randomUUID(), at: now });
  if (status === "ok") await ctx.db.patch(grant.row._id, { lastUsedAt: now });
}

/** The refusal as the web server sees it, logged first. A client that keeps retrying is logged a few times a minute, not each time. */
async function refused(ctx: MutationCtx, grant: Grant | null, operation: string, why: Refused): Promise<Omit<Refused, "reason">> {
  // An unknown caller is counted for staff and nothing about it is kept.
  if (!grant) await allowShared(ctx, "mcp:unknown", Number.POSITIVE_INFINITY, DAY);
  else if (await allow(ctx, `mcp:refusal:${grant.row._id}`, 5, MINUTE)) await log(ctx, grant, operation, "refused", why.reason);
  return { ok: false, status: why.status, why: why.why, ...(why.retryAfterSeconds !== undefined ? { retryAfterSeconds: why.retryAfterSeconds } : {}) };
}

/**
 * Called only by the Selestial web server's MCP route (src/app/api/mcp/route.ts), which holds PUBLIC_FORM_SECRET
 * (serverMutation). It passes on either the access token as the assistant sent it, or the person and assistant named by a
 * sign-in it has verified with Clerk for this address. Both are then checked here on every call.
 */
const authArgs = { token: v.optional(v.string()), person: v.optional(v.object({ userId: v.string(), clientId: v.string() })), audience: v.string() };

/** Exactly one of the two. Anything else is an unknown token. */
function callerOf(args: { token?: string; person?: { userId: string; clientId: string } }): Caller {
  if (args.person && args.token === undefined) return args.person;
  return { token: args.person ? "" : (args.token ?? "") };
}

/**
 * The first step of every request, before any protocol work, including the tool list: whether this caller may use the
 * server at all, and whether it is within its limits.
 */
export const check = serverMutation({
  args: authArgs,
  handler: async (ctx, args) => {
    const auth = await authorize(ctx, { caller: callerOf(args), audience: args.audience, scope: null });
    if (!auth.ok) return refused(ctx, auth.grant, "connect", auth);
    const { grant, company } = auth.who;
    const now = Date.now();
    for (const [key, limit] of [[`mcp:token:${grant.row._id}`, MCP_LIMITS.perTokenMinute], [`mcp:company:${company._id}`, MCP_LIMITS.perCompanyMinute]] as const) {
      const window = await take(ctx, key, limit, MINUTE, now);
      if (!window.ok) return refused(ctx, grant, "connect", refuse("limit", Math.max(1, Math.ceil((window.resetAt - now) / 1000))));
    }
    // The first call means the person finished approving the sign-in: from now on only not using it ends it.
    if (grant.kind === "connection" && grant.row.firstUsedAt === undefined) await ctx.db.patch(grant.row._id, { firstUsedAt: now });
    return { ok: true as const, scopes: grant.row.scopes };
  },
});

/** Read: where each objective stands. Amounts only for the Owner; everyone else sees a share. */
export const objectiveProgress = serverMutation({
  args: authArgs,
  handler: async (ctx, args) => {
    const auth = await authorize(ctx, { caller: callerOf(args), audience: args.audience, scope: "objectives:read" });
    if (!auth.ok) return refused(ctx, auth.grant, "objective_progress", auth);
    const { company, role, grant } = auth.who;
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
    await log(ctx, grant, "objective_progress", "ok");
    return { ok: true as const, objectives, asOf: Date.now() };
  },
});

/** Read: open cleaner time ahead, from the schedule. */
export const serviceCapacity = serverMutation({
  args: { ...authArgs, days: v.number() },
  handler: async (ctx, args) => {
    const auth = await authorize(ctx, { caller: callerOf(args), audience: args.audience, scope: "capacity:read" });
    if (!auth.ok) return refused(ctx, auth.grant, "service_capacity", auth);
    const days = Math.min(14, Math.max(1, Math.floor(args.days)));
    const now = Date.now();
    const supply = await loadSupply(ctx, auth.who.company, now, now + days * DAY);
    const forecast = forecastCapacity(supply, now, days);
    await log(ctx, auth.who.grant, "service_capacity", "ok");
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
    const auth = await authorize(ctx, { caller: callerOf(args), audience: args.audience, scope: "objectives:draft" });
    if (!auth.ok) return refused(ctx, auth.grant, "draft_objective", auth);
    const { company, member, role, grant } = auth.who;
    const now = Date.now();
    if (!(await take(ctx, `mcp:drafts:${company._id}:${new Date(now).toISOString().slice(0, 10)}`, MCP_LIMITS.draftsPerCompanyDay, DAY, now)).ok) return refused(ctx, grant, "draft_objective", refuse("limit", Math.ceil((nextUtcMidnight(now) - now) / 1000)));
    try {
      const saved = await saveDraftObjective(ctx, { company, companyId: company._id, member, role }, { request: args.request, compose: args.compose, requestKey: `mcp:${grant.row._id}:${args.requestKey.slice(0, 60)}` });
      await log(ctx, grant, "draft_objective", "ok");
      return { ok: true as const, objectiveId: saved.objectiveId, reviewPath: saved.href, started: false, duplicate: saved.duplicate };
    } catch (error) {
      await log(ctx, grant, "draft_objective", "refused");
      const message = (error as { data?: { message?: unknown } }).data?.message;
      return { ok: false as const, status: 403 as const, why: typeof message === "string" ? message : "The draft couldn't be saved." };
    }
  },
});

// ── Settings › Assistants ─────────────────────────────────────────────────────────────────────────

/** Assistant access is a member's own to give: a support session never opens it, as for developer access. */
function inPerson(ctx: MemberAccess) {
  if (ctx.support) throw userError("Assistant access is managed by the company itself. It can't be opened in a support session.", "not_allowed");
}

const isOn = (name: "MCP_SERVER" | "MCP_SIGN_IN") => process.env[name]?.trim().toLowerCase() === "on";
/** Connecting by signing in, its own switch: it needs the sign-in service set up for assistants first (docs/mcp/00-architecture.md). */
const signInOn = () => isOn("MCP_SERVER") && isOn("MCP_SIGN_IN");

/** Why this member can't give an assistant access now, in words, or null. */
function blockedWords(company: Doc<"companies">, member: Doc<"members">): string | null {
  if (!isOn("MCP_SERVER")) return "Assistants aren't available in Selestial yet.";
  const blocked = companyRefusal(company);
  if (blocked === "stopped") return "The Owner has stopped assistant access for this company.";
  if (blocked === "plan") return "Assistants need an active Selestial plan. The Owner can choose one in Plan & usage.";
  if (blocked === "plan_not_included") return "Assistants are part of the Operate plan. The Owner can change plan in Plan & usage.";
  if (blocked === "not_open") return "Selestial has closed assistants for this company. Contact support.";
  if (blocked) return "This company's account isn't available right now.";
  const person = memberRefusal(company, member);
  if (person === "managers") return "Only the Owner can connect an assistant here. They can let Managers in Settings › Assistants.";
  return person ? "Only Owners and Managers can connect an assistant." : null;
}

function requireMay(ctx: MemberAccess) {
  const why = blockedWords(ctx.company, ctx.member);
  if (why) throw userError(why, "not_allowed");
}

const described = (scopes: readonly McpScope[]) => scopes.map((scope) => ({ scope, words: SCOPE_WORDS[scope] }));

/**
 * Everything the screen shows. The Owner sees everyone's access and activity; a Manager sees their own. Never a token or
 * any part of its secret, only names, scopes, dates and use.
 */
export const overview = managerQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    inPerson(ctx);
    const now = Date.now();
    const owner = roleOf(ctx.member.role) === "owner";
    const mine = (row: { memberId: Id<"members"> }) => owner || row.memberId === ctx.member._id;
    const tokens = await ctx.db
      .query("mcpTokens")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(100);
    const connections = await ctx.db
      .query("mcpConnections")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(100);
    const people = new Map<string, string>();
    const personOf = async (id: Id<"members">) => {
      if (!people.has(id)) people.set(id, (await ctx.db.get(id))?.name ?? "Someone no longer on the team");
      return people.get(id)!;
    };
    const names = new Map<string, string>();
    const access = [];
    for (const row of tokens.filter(mine)) {
      names.set(row._id, row.name);
      access.push({
        id: row._id as string,
        kind: "token" as const,
        name: row.name,
        person: await personOf(row.memberId),
        yours: row.memberId === ctx.member._id,
        scopes: described(row.scopes),
        state: row.revokedAt !== undefined ? ("revoked" as const) : row.expiresAt <= now ? ("expired" as const) : ("active" as const),
        createdAt: row.createdAt,
        expiresAt: row.expiresAt as number | null,
        revokedAt: row.revokedAt ?? null,
        // Set only by a call that was allowed, so "not used yet" is said until an assistant really got an answer.
        lastUsedAt: row.lastUsedAt ?? null,
      });
    }
    for (const row of connections.filter(mine)) {
      const name = assistantOf(row.clientId)?.name ?? "An assistant";
      names.set(row._id, name);
      access.push({ id: row._id as string, kind: "connection" as const, name, person: await personOf(row.memberId), yours: row.memberId === ctx.member._id, scopes: described(row.scopes), state: connectionState(row, now), createdAt: row.createdAt, expiresAt: null, revokedAt: row.revokedAt ?? null, lastUsedAt: row.lastUsedAt ?? null });
    }
    access.sort((a, b) => b.createdAt - a.createdAt);
    const calls = await ctx.db
      .query("mcpCalls")
      .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(owner ? 25 : 200);
    const seen = calls.filter((call) => owner || names.has(call.connectionId ?? call.tokenId ?? "")).slice(0, 25);
    const person = memberRefusal(ctx.company, ctx.member);
    const blocked: CompanyRefusal | "off" | "managers" | null = !isOn("MCP_SERVER") ? "off" : (companyRefusal(ctx.company) ?? (person === "managers" ? "managers" : null));
    return {
      address: mcpAudience(),
      /** What stops an assistant now, or null. "managers": the Owner hasn't let Managers connect theirs. */
      blocked,
      /** Whether assistants can be connected by signing in, besides an access token. */
      signIn: signInOn(),
      stoppedAt: ctx.company.assistants?.stoppedAt ?? null,
      managersAllowed: ctx.company.assistants?.managers === true,
      choices: MCP_SCOPES.map((scope) => ({ scope, words: SCOPE_WORDS[scope], writes: scope === "objectives:draft" })),
      access,
      activity: seen.map((call) => ({ id: call._id, at: call.at, name: names.get(call.connectionId ?? call.tokenId ?? "") ?? "Older access", operation: call.operation, allowed: call.status === "ok", why: call.reason && call.reason in REFUSALS ? REFUSALS[call.reason as RefusalReason].owner : null })),
      logDays: MCP_LOG_DAYS,
      idleDays: IDLE_DAYS,
    };
  },
});

function scopesOf(wanted: readonly McpScope[]): McpScope[] {
  const scopes = MCP_SCOPES.filter((scope) => wanted.includes(scope));
  if (!scopes.length) throw userError("Choose at least one thing it may see.");
  return scopes;
}

/** Access for one assistant, acting as the person who makes it. The token is in this answer and nowhere else: only its hash is kept. */
export const createToken = managerMutation({
  anyArea: true,
  args: { name: v.string(), scopes: v.array(mcpScopeValidator), days: v.number() },
  handler: async (ctx, args) => {
    inPerson(ctx);
    requireMay(ctx);
    await requireRecentSignIn(ctx, "give an assistant access");
    const name = text(args.name, "The assistant's name", 60);
    const scopes = scopesOf(args.scopes);
    if (![7, 30, 90].includes(args.days)) throw userError("Choose 7, 30 or 90 days.");
    const now = Date.now();
    const existing = await ctx.db
      .query("mcpTokens")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(200);
    if (existing.filter((row) => row.revokedAt === undefined && row.expiresAt > now).length >= MCP_MAX_TOKENS) throw userError(`A company can have ${MCP_MAX_TOKENS} at a time. Revoke one you don't use first.`);
    const token = newToken();
    const expiresAt = now + args.days * DAY;
    const id = await ctx.db.insert("mcpTokens", { companyId: ctx.companyId, memberId: ctx.member._id, name, tokenHash: await sha256(token), prefix: token.slice(0, 10), scopes, audience: mcpAudience(), expiresAt, createdBy: ctx.member._id, createdAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "mcp.token_created", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { tokenId: id, scopes: scopes.join(",") } });
    return { tokenId: id, token, audience: mcpAudience(), expiresAt };
  },
});

/** Stops one assistant at its next call, for good. A person's own, or anyone's for the Owner. Works while the account is locked. */
export const revokeToken = managerMutation({
  anyArea: true,
  whileLocked: true,
  args: { tokenId: v.id("mcpTokens") },
  handler: async (ctx, args) => {
    inPerson(ctx);
    const row = await ctx.db.get(args.tokenId);
    if (!row || row.companyId !== ctx.companyId || (roleOf(ctx.member.role) !== "owner" && row.memberId !== ctx.member._id)) notFound();
    if (row.revokedAt !== undefined) return null;
    await ctx.db.patch(row._id, { revokedAt: Date.now(), revokedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "mcp.token_revoked", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { tokenId: row._id } });
    return null;
  },
});

/** The same for an assistant connected by signing in. */
export const disconnect = managerMutation({
  anyArea: true,
  whileLocked: true,
  args: { connectionId: v.id("mcpConnections") },
  handler: async (ctx, args) => {
    inPerson(ctx);
    const row = await ctx.db.get(args.connectionId);
    if (!row || row.companyId !== ctx.companyId || (roleOf(ctx.member.role) !== "owner" && row.memberId !== ctx.member._id)) notFound();
    if (row.revokedAt !== undefined) return null;
    await ctx.db.patch(row._id, { revokedAt: Date.now(), revokedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "mcp.disconnected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { connectionId: row._id } });
    return null;
  },
});

/** The Owner's stop for every assistant at once, and turning it back on. Nothing is revoked: access still in date works again. */
export const setStopped = ownerMutation({
  whileLocked: true,
  args: { stopped: v.boolean() },
  handler: async (ctx, args) => {
    inPerson(ctx);
    const { stoppedAt, stoppedBy, ...kept } = ctx.company.assistants ?? { stoppedAt: undefined, stoppedBy: undefined };
    if ((stoppedAt !== undefined) === args.stopped) return null;
    void stoppedBy;
    if (!args.stopped) await requireRecentSignIn(ctx, "let assistants back in");
    await ctx.db.patch(ctx.companyId, { assistants: { ...kept, ...(args.stopped ? { stoppedAt: Date.now(), stoppedBy: ctx.member._id } : {}) } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.stopped ? "mcp.stopped" : "mcp.resumed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

/** Whether Managers may connect their own assistants. Off, a Manager's assistant is refused at its next call. */
export const setManagers = ownerMutation({
  whileLocked: true,
  args: { allowed: v.boolean() },
  handler: async (ctx, args) => {
    inPerson(ctx);
    if ((ctx.company.assistants?.managers === true) === args.allowed) return null;
    if (args.allowed) await requireRecentSignIn(ctx, "let Managers connect assistants");
    await ctx.db.patch(ctx.companyId, { assistants: { ...ctx.company.assistants, managers: args.allowed } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.allowed ? "mcp.managers_allowed" : "mcp.managers_stopped", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

// ── Connecting by signing in: the approval page (/connect-assistant) ──────────────────────────────

/**
 * What the approval page needs: whether this assistant may connect at all, and the person's companies, each with why it
 * can't be chosen when it can't. Companies the person only works the office for are left out.
 */
export const connectChoices = signedInQuery({
  args: { clientId: v.string() },
  handler: async (ctx, args) => {
    const assistant = assistantOf(args.clientId);
    if (!signInOn() || !assistant) return { assistant: null, companies: [], choices: [] };
    const rows = await ctx.db
      .query("members")
      .withIndex("by_user", (q) => q.eq("userId", ctx.userId))
      .take(50);
    const companies = [];
    for (const row of rows) {
      const company = await ctx.db.get(row.companyId);
      if (!company || memberRefusal(company, row) === "member") continue;
      companies.push({ companyId: company._id, name: company.name, why: blockedWords(company, row) });
    }
    return { assistant: { name: assistant.name, where: assistant.where }, companies, choices: MCP_SCOPES.map((scope) => ({ scope, words: SCOPE_WORDS[scope], writes: scope === "objectives:draft" })) };
  },
});

/**
 * The person's choice of company and access for this assistant, saved before they approve the sign-in itself. It opens
 * nothing alone: without the approval there is no sign-in token, and unfinished it lapses within the hour. It ends the
 * person's earlier connection of the same assistant, at whichever company.
 */
export const connect = managerMutation({
  anyArea: true,
  args: { clientId: v.string(), scopes: v.array(mcpScopeValidator) },
  handler: async (ctx, args) => {
    inPerson(ctx);
    if (!signInOn() || !assistantOf(args.clientId)) throw userError("This assistant can't be connected to Selestial.", "not_allowed");
    requireMay(ctx);
    await requireRecentSignIn(ctx, "connect an assistant");
    const scopes = scopesOf(args.scopes);
    const userId = ctx.member.userId;
    if (!userId) notFound();
    const now = Date.now();
    const earlier = await ctx.db
      .query("mcpConnections")
      .withIndex("by_user_client", (q) => q.eq("userId", userId).eq("clientId", args.clientId))
      .order("desc")
      .take(20);
    for (const row of earlier) if (row.revokedAt === undefined) await ctx.db.patch(row._id, { revokedAt: now });
    const id = await ctx.db.insert("mcpConnections", { companyId: ctx.companyId, memberId: ctx.member._id, userId, clientId: args.clientId, scopes, createdAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "mcp.connected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { connectionId: id, scopes: scopes.join(",") } });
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
