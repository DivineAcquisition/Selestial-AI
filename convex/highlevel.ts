/**
 * A cleaning company's own HighLevel sub-account, connected once and shared by its agents (docs/integrations/highlevel.md).
 *
 * The Owner installs Selestial's Marketplace app on one sub-account. The connection is only called connected once
 * Selestial has opened that location with the tokens and checked what it can read; OAuth returning is not enough.
 * Setup choices (records, history, agents) are saved as the Owner goes and nothing is read for agents until the
 * Owner activates it. Messages from before activation are history: context only, never work.
 *
 * Tokens are sealed and rotate on every refresh, so only one worker refreshes at a time (`claimToken`): the others
 * wait for its new tokens instead of spending a refresh token HighLevel has already replaced.
 *
 * NOT Selestial's own GoHighLevel account (convex/lib/prospects/ghl.ts): nothing here touches it.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { companyQuery, ownerMutation } from "./lib/builders";
import { normalAddress } from "./lib/compliance/recipients";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { exchangeCode, highLevelApp, highLevelClient, HighLevelError, highLevelRedirect, installedLocations, installUrlFor, locationTokenFrom, refreshTokens, type HighLevelApp, type HighLevelTokens } from "./lib/highlevel/client";
import { readinessOf } from "./lib/highlevel/readiness";
import { DEFAULT_SETUP, HIGHLEVEL_AGENTS, HISTORY_CHOICES, HISTORY_DAYS, UNKNOWN_CAPABILITIES, type HighLevelCapabilities } from "./lib/highlevel/schema";
import { appOrigin, returnOrigin } from "./lib/invitations";
import { highlevelNumber, newTextRoute, pinToOwnNumber, quoConnectionOf } from "./lib/quo/route";
import { hashToken, randomToken, seal, secretsConfigured, unseal } from "./lib/recruiter/secrets";
import { literals } from "./lib/statuses";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const STATE_LIFE = 15 * MINUTE;
/** How long one worker may hold the refresh before another may try. */
const REFRESH_LEASE = 30_000;
const SYSTEM = { kind: "system" as const };

/**
 * How many granted scopes are kept. An app can be granted many more than Selestial uses (one production install
 * had more than 60), and cutting the list short dropped scopes that capabilities depend on, such as opportunities.
 */
const MAX_SCOPES = 300;

type Connection = Doc<"highlevelConnections">;

/** Where the Owner lands after HighLevel's page, with what happened in words the page explains. */
export function afterInstall(outcome: string, origin?: string | null): string {
  return `${returnOrigin(origin) ?? appOrigin() ?? ""}/app/settings/connected-apps/highlevel?highlevel=${encodeURIComponent(outcome)}`;
}

export async function liveConnection(ctx: { db: QueryCtx["db"] }, companyId: Id<"companies">): Promise<Connection | null> {
  const rows = await ctx.db.query("highlevelConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(10);
  return rows.find((c) => c.status !== "disconnected") ?? null;
}

// ── Installing ───────────────────────────────────────────────────────────────────────────────────

/** A one-time state, then HighLevel's own page where the Owner picks the sub-account. */
export async function beginInstall(ctx: MutationCtx & { companyId: Id<"companies">; member: Doc<"members"> }, returnTo?: string): Promise<{ url: string }> {
  const app = highLevelApp();
  const redirect = highLevelRedirect();
  if (!app || !redirect || !(await secretsConfigured())) throw userError("Connecting HighLevel isn't available on Selestial yet. The Selestial app has to be registered in HighLevel's Marketplace first.");
  const state = await randomToken();
  await ctx.db.insert("connectorStates", { companyId: ctx.companyId, memberId: ctx.member._id, stateHash: await hashToken(state), returnOrigin: returnOrigin(returnTo) ?? undefined, expiresAt: Date.now() + STATE_LIFE });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "highlevel.install_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
  return { url: installUrlFor(app, redirect, state) };
}

export const start = ownerMutation({
  args: { returnTo: v.optional(v.string()) },
  handler: async (ctx, args) => beginInstall(ctx, args.returnTo),
});

/**
 * GET /oauth/highlevel/callback (convex/http.ts). The one-time state names the company and its Owner. An install
 * started from HighLevel's Marketplace carries no state: it is held for an Owner to confirm (`marketplaceInstall`).
 */
export async function highLevelCallback(ctx: ActionCtx, params: URLSearchParams): Promise<string> {
  const state = params.get("state");
  if (!state) return marketplaceInstall(ctx, params);
  if (state.length > 200) return afterInstall("failed");
  const taken = await ctx.runMutation(internal.connectors.takeState, { stateHash: await hashToken(state) });
  if (taken.kind === "unknown") return afterInstall("failed");
  if (taken.kind === "expired") return afterInstall("expired", taken.returnOrigin);
  const app = highLevelApp();
  const redirect = highLevelRedirect();
  const code = params.get("code");
  if (!code || params.get("error") || !app || !redirect) return afterInstall(params.get("error") === "access_denied" ? "declined" : "failed", taken.returnOrigin);
  let tokens: HighLevelTokens;
  try {
    tokens = await exchangeCode(app, code, redirect);
  } catch {
    return afterInstall("failed", taken.returnOrigin);
  }
  // One sub-account per company. An agency-level or several-sub-account install names no location: the Owner chooses.
  if (!tokens.locationId) return agencyInstall(ctx, app, tokens, { companyId: taken.companyId, memberId: taken.memberId }, taken.returnOrigin);
  const saved = await ctx.runMutation(internal.highlevel.installed, { companyId: taken.companyId, memberId: taken.memberId, locationId: tokens.locationId, scopes: tokens.scope, refreshToken: tokens.refreshToken, accessToken: tokens.accessToken, accessExpiresAt: tokens.expiresAt });
  return afterInstall(saved, taken.returnOrigin);
}

const installArgs = { companyId: v.id("companies"), memberId: v.id("members"), locationId: v.string(), scopes: v.array(v.string()), refreshToken: v.string(), accessToken: v.string(), accessExpiresAt: v.number() };
/** A sub-account's own tokens, or (agencyId) none: its token is made from the agency's when first needed. */
type InstallArgs = { companyId: Id<"companies">; memberId: Id<"members">; locationId: string; scopes: string[]; fromMarketplace?: boolean } & ({ refreshToken: string; accessToken: string; accessExpiresAt: number; agencyId?: undefined } | { agencyId: string });

export const installed = internalMutation({
  args: installArgs,
  handler: async (ctx, args): Promise<string> => saveInstall(ctx, args),
});

/** Connects (or reconnects) the company's one location with these tokens, sealed, then checks it. */
async function saveInstall(ctx: MutationCtx, args: InstallArgs): Promise<string> {
  // One location belongs to one company.
  const elsewhere = (await ctx.db.query("highlevelConnections").withIndex("by_location", (q) => q.eq("locationId", args.locationId)).take(10)).find((c) => c.status !== "disconnected" && c.companyId !== args.companyId);
  if (elsewhere) return "location_in_use";
  const mine = await liveConnection(ctx, args.companyId);
  // One sub-account per company: a different one needs the current one disconnected first.
  if (mine && mine.locationId !== args.locationId) return "different_location";
  const now = Date.now();
  const health = { status: "checking" as const, checkingAt: now, problem: undefined, failures: 0, capabilities: { ...UNKNOWN_CAPABILITIES, opportunities: mine?.capabilities.opportunities ?? "not_used", appointments: mine?.capabilities.appointments ?? "not_used" }, scopes: args.scopes.slice(0, MAX_SCOPES) };
  const connectionId = mine
    ? (await ctx.db.patch(mine._id, health), mine._id)
    : await ctx.db.insert("highlevelConnections", { companyId: args.companyId, locationId: args.locationId, ...health, setup: { ...DEFAULT_SETUP, agents: [...DEFAULT_SETUP.agents] }, connectedAt: now, connectedBy: args.memberId, readFrom: now });
  let tokens: { sealedRefresh: string; sealedAccess: string; accessExpiresAt: number; agencyId: string | undefined };
  if (args.agencyId !== undefined) {
    // Nothing of the sub-account's own to keep: its first use makes its token from the agency's.
    tokens = { sealedRefresh: "", sealedAccess: "", accessExpiresAt: 0, agencyId: args.agencyId };
  } else {
    const sealedRefresh = await seal(args.refreshToken, connectionId);
    const sealedAccess = await seal(args.accessToken, connectionId);
    if (!sealedRefresh || !sealedAccess) return "failed";
    tokens = { sealedRefresh, sealedAccess, accessExpiresAt: args.accessExpiresAt, agencyId: undefined };
  }
  const prior = await ctx.db.query("highlevelCredentials").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).first();
  if (prior) await ctx.db.patch(prior._id, { ...tokens, generation: prior.generation + 1, refreshingUntil: undefined, updatedAt: now });
  else await ctx.db.insert("highlevelCredentials", { companyId: args.companyId, connectionId, ...tokens, generation: 1, createdAt: now });
  await recordEvent(ctx, { companyId: args.companyId, type: mine ? "highlevel.reconnected" : "highlevel.installed", actor: args.fromMarketplace ? SYSTEM : { kind: "member", memberId: args.memberId }, subject: { table: "highlevelConnections", id: connectionId } });
  if (!mine) {
    // The same sub-account connected again after a disconnect: its conversations (tied to the old row) carry on here.
    const before = (await ctx.db.query("highlevelConnections").withIndex("by_location", (q) => q.eq("locationId", args.locationId)).take(10)).filter((c) => c._id !== connectionId && c.companyId === args.companyId && c.status === "disconnected");
    for (const old of before) await ctx.scheduler.runAfter(0, internal.highlevel.moveConversations, { from: old._id, to: connectionId });
  }
  await ctx.scheduler.runAfter(0, internal.highlevel.check, { connectionId });
  return mine ? "reconnected" : "installed";
}

const MOVE_PAGE = 200;

/**
 * Moves the conversations of a disconnected HighLevel connection to the company's new connection for the same
 * sub-account, a page at a time. The HighLevel contacts are the sub-account's, so they still name the same people.
 */
export const moveConversations = internalMutation({
  args: { from: v.id("highlevelConnections"), to: v.id("highlevelConnections") },
  handler: async (ctx, args) => {
    const [from, to] = [await ctx.db.get(args.from), await ctx.db.get(args.to)];
    if (!from || !to || from.status !== "disconnected" || to.status === "disconnected" || from.companyId !== to.companyId || from.locationId !== to.locationId) return { moved: 0 };
    const rows = await ctx.db
      .query("smsConversations")
      .withIndex("by_highlevel_connection", (q) => q.eq("highlevelConnectionId", from._id))
      .take(MOVE_PAGE);
    for (const row of rows) await ctx.db.patch(row._id, { highlevelConnectionId: to._id });
    // Moved rows leave the index range; a full page means there may be more.
    if (rows.length === MOVE_PAGE) await ctx.scheduler.runAfter(0, internal.highlevel.moveConversations, args);
    return { moved: rows.length };
  },
});

// ── Installs started from HighLevel's Marketplace ────────────────────────────────────────────────

/** How long a Marketplace install waits for an Owner to confirm it. */
const PENDING_LIFE = 60 * MINUTE;
const pendingBinding = (locationId: string) => `highlevel-pending:${locationId}`;

/**
 * An install that began on HighLevel's Marketplace page has no Selestial state, so nothing says which company it is
 * for. The code is exchanged and the tokens are held, sealed, for an hour; the installer lands in Selestial with a
 * one-time claim, and an Owner who is signed in confirms it for their company. A location that is already connected
 * only has its tokens renewed: it stays with the company it belongs to and its setup is unchanged.
 */
async function marketplaceInstall(ctx: ActionCtx, params: URLSearchParams): Promise<string> {
  const app = highLevelApp();
  const redirect = highLevelRedirect();
  const code = params.get("code");
  if (params.get("error") === "access_denied") return afterInstall("declined");
  if (!code || code.length > 2000 || params.get("error") || !app || !redirect || !(await secretsConfigured())) return afterInstall("failed");
  let tokens: HighLevelTokens;
  try {
    tokens = await exchangeCode(app, code, redirect);
  } catch {
    return afterInstall("failed");
  }
  // An agency-wide or several-sub-account install names no single location: an Owner chooses theirs in Selestial.
  if (!tokens.locationId) return agencyInstall(ctx, app, tokens, null);
  let locationName: string | undefined;
  try {
    locationName = (await highLevelClient(tokens.accessToken, app.version).location(tokens.locationId))?.name;
  } catch {
    // The name is only shown to the Owner; the check after confirming opens the location properly.
  }
  const claim = await randomToken();
  const held = await ctx.runMutation(internal.highlevel.holdInstall, { claimHash: await hashToken(claim), locationId: tokens.locationId, ...(locationName ? { locationName } : {}), scopes: tokens.scope, refreshToken: tokens.refreshToken, accessToken: tokens.accessToken, accessExpiresAt: tokens.expiresAt });
  if (held !== "held") return afterInstall(held);
  return `${afterInstall("confirm")}&claim=${encodeURIComponent(claim)}`;
}

export const holdInstall = internalMutation({
  args: { claimHash: v.string(), locationId: v.string(), locationName: v.optional(v.string()), scopes: v.array(v.string()), refreshToken: v.string(), accessToken: v.string(), accessExpiresAt: v.number() },
  handler: async (ctx, args): Promise<string> => {
    const now = Date.now();
    const live = (await ctx.db.query("highlevelConnections").withIndex("by_location", (q) => q.eq("locationId", args.locationId)).take(10)).find((c) => c.status !== "disconnected");
    if (live) {
      // Installed again from HighLevel: the same location, the same company. Only the tokens are renewed.
      return saveInstall(ctx, { companyId: live.companyId, memberId: live.connectedBy, locationId: args.locationId, scopes: args.scopes, refreshToken: args.refreshToken, accessToken: args.accessToken, accessExpiresAt: args.accessExpiresAt, fromMarketplace: true });
    }
    for (const old of await ctx.db.query("highlevelPendingInstalls").withIndex("by_expires", (q) => q.lt("expiresAt", now)).take(20)) await ctx.db.delete(old._id);
    // A newer install of the same location replaces one still waiting.
    for (const same of await ctx.db.query("highlevelPendingInstalls").withIndex("by_location", (q) => q.eq("locationId", args.locationId)).take(10)) await ctx.db.delete(same._id);
    const sealedRefresh = await seal(args.refreshToken, pendingBinding(args.locationId));
    const sealedAccess = await seal(args.accessToken, pendingBinding(args.locationId));
    if (!sealedRefresh || !sealedAccess) return "failed";
    await ctx.db.insert("highlevelPendingInstalls", { claimHash: args.claimHash, locationId: args.locationId, locationName: args.locationName, scopes: args.scopes.slice(0, MAX_SCOPES), sealedRefresh, sealedAccess, accessExpiresAt: args.accessExpiresAt, expiresAt: now + PENDING_LIFE, createdAt: now });
    return "held";
  },
});

async function pendingFor(ctx: { db: QueryCtx["db"] }, claim: string): Promise<Doc<"highlevelPendingInstalls"> | null> {
  if (!claim || claim.length > 200) return null;
  const claimHash = await hashToken(claim);
  const row = await ctx.db.query("highlevelPendingInstalls").withIndex("by_claim", (q) => q.eq("claimHash", claimHash)).unique();
  return row && row.expiresAt > Date.now() ? row : null;
}

/** What the Owner is asked to confirm: the sub-account's name, never its tokens. */
export const pendingInstall = companyQuery({
  args: { claim: v.string() },
  handler: async (ctx, args) => {
    const row = await pendingFor(ctx, args.claim);
    if (!row) return null;
    return { locationName: row.locationName ?? null, canConfirm: ctx.role === "owner", alreadyConnected: (await liveConnection(ctx, ctx.companyId)) !== null };
  },
});

/** The Owner confirms a Marketplace install for their company. One use; it connects exactly as an install from here does. */
export const claimInstall = ownerMutation({
  args: { claim: v.string() },
  handler: async (ctx, args): Promise<string> => {
    const row = await pendingFor(ctx, args.claim);
    if (!row) return "expired";
    const refreshToken = await unseal(row.sealedRefresh, pendingBinding(row.locationId));
    const accessToken = await unseal(row.sealedAccess, pendingBinding(row.locationId));
    if (!refreshToken || !accessToken) return "failed";
    const outcome = await saveInstall(ctx, { companyId: ctx.companyId, memberId: ctx.member._id, locationId: row.locationId, scopes: row.scopes, refreshToken, accessToken, accessExpiresAt: row.accessExpiresAt });
    // Kept when it couldn't be used here, so the Owner of the right company can still confirm it within the hour.
    if (outcome === "installed" || outcome === "reconnected") await ctx.db.delete(row._id);
    return outcome;
  },
});

// ── Installs made by an agency ───────────────────────────────────────────────────────────────────

/** How long an agency install waits for Owners to choose their sub-accounts. */
const CHOICE_LIFE = 60 * MINUTE;
const agencyBinding = (agencyId: string) => `highlevel-agency:${agencyId}`;

/**
 * An install made at agency level, or on several sub-accounts at once, gives an agency (Company) token and the
 * sub-accounts it covers, not one sub-account. The agency's token is kept, sealed; each company is connected to the
 * one sub-account its Owner chooses, with a token for that sub-account only, made from the agency's when needed.
 * Started from a company with exactly one sub-account free, that one is connected at once.
 */
async function agencyInstall(ctx: ActionCtx, app: HighLevelApp, tokens: HighLevelTokens, target: { companyId: Id<"companies">; memberId: Id<"members"> } | null, origin?: string | null): Promise<string> {
  const agencyId = tokens.companyId;
  if (!agencyId || agencyId.length > 100) return afterInstall("choose_location", origin);
  const named = await installedLocations(app, tokens.accessToken, agencyId);
  const names = new Map(named.map((location) => [location.id, location.name]));
  const ids = [...new Set(tokens.approvedLocations?.length ? tokens.approvedLocations : named.map((location) => location.id))].slice(0, 500);
  if (ids.length === 0) return afterInstall("choose_location", origin);
  const locations = ids.map((id) => {
    const name = names.get(id);
    return name ? { id, name } : { id };
  });
  const claim = await randomToken();
  const outcome = await ctx.runMutation(internal.highlevel.agencyInstalled, { agencyId, scopes: tokens.scope, refreshToken: tokens.refreshToken, accessToken: tokens.accessToken, accessExpiresAt: tokens.expiresAt, locations, claimHash: await hashToken(claim), ...(target ?? {}) });
  if (outcome !== "choose") return afterInstall(outcome, origin);
  return `${afterInstall("choose", origin)}&claim=${encodeURIComponent(claim)}`;
}

async function liveAt(ctx: { db: QueryCtx["db"] }, locationId: string): Promise<Connection | null> {
  return (await ctx.db.query("highlevelConnections").withIndex("by_location", (q) => q.eq("locationId", locationId)).take(10)).find((c) => c.status !== "disconnected") ?? null;
}

export const agencyInstalled = internalMutation({
  args: {
    agencyId: v.string(),
    scopes: v.array(v.string()),
    refreshToken: v.string(),
    accessToken: v.string(),
    accessExpiresAt: v.number(),
    locations: v.array(v.object({ id: v.string(), name: v.optional(v.string()) })),
    claimHash: v.string(),
    companyId: v.optional(v.id("companies")),
    memberId: v.optional(v.id("members")),
  },
  handler: async (ctx, args): Promise<string> => {
    const now = Date.now();
    const sealedRefresh = await seal(args.refreshToken, agencyBinding(args.agencyId));
    const sealedAccess = await seal(args.accessToken, agencyBinding(args.agencyId));
    if (!sealedRefresh || !sealedAccess) return "failed";
    // The newest install's token replaces the agency's earlier one; sub-accounts already connected through it carry on.
    const tokens = { scopes: args.scopes.slice(0, MAX_SCOPES), sealedRefresh, sealedAccess, accessExpiresAt: args.accessExpiresAt, refreshingUntil: undefined };
    const prior = await ctx.db.query("highlevelAgencies").withIndex("by_agency", (q) => q.eq("agencyId", args.agencyId)).first();
    if (prior) await ctx.db.patch(prior._id, { ...tokens, generation: prior.generation + 1, updatedAt: now });
    else await ctx.db.insert("highlevelAgencies", { agencyId: args.agencyId, ...tokens, generation: 1, createdAt: now });
    for (const old of await ctx.db.query("highlevelLocationChoices").withIndex("by_expires", (q) => q.lt("expiresAt", now)).take(20)) await ctx.db.delete(old._id);

    const free: typeof args.locations = [];
    for (const location of args.locations) if (!(await liveAt(ctx, location.id))) free.push(location);
    if (args.companyId && args.memberId) {
      const mine = await liveConnection(ctx, args.companyId);
      // Reconnecting: the company's sub-account is among those installed.
      if (mine && args.locations.some((l) => l.id === mine.locationId)) return saveInstall(ctx, { companyId: args.companyId, memberId: args.memberId, locationId: mine.locationId, scopes: args.scopes, agencyId: args.agencyId });
      if (mine) return "different_location";
      if (free.length === 1) return saveInstall(ctx, { companyId: args.companyId, memberId: args.memberId, locationId: free[0].id, scopes: args.scopes, agencyId: args.agencyId });
      if (free.length === 0) return "location_in_use";
    }
    if (free.length === 0) return "agency_renewed";
    await ctx.db.insert("highlevelLocationChoices", { claimHash: args.claimHash, agencyId: args.agencyId, ...(args.companyId ? { companyId: args.companyId } : {}), locations: free, expiresAt: now + CHOICE_LIFE, createdAt: now });
    return "choose";
  },
});

async function choiceFor(ctx: { db: QueryCtx["db"] }, claim: string): Promise<Doc<"highlevelLocationChoices"> | null> {
  if (!claim || claim.length > 200) return null;
  const claimHash = await hashToken(claim);
  const row = await ctx.db.query("highlevelLocationChoices").withIndex("by_claim", (q) => q.eq("claimHash", claimHash)).unique();
  return row && row.expiresAt > Date.now() ? row : null;
}

/** The sub-accounts an agency install covers that no company uses yet, by name where HighLevel gave one. Never tokens. */
export const locationChoices = companyQuery({
  args: { claim: v.string() },
  handler: async (ctx, args) => {
    const row = await choiceFor(ctx, args.claim);
    if (!row) return null;
    const locations: { id: string; name: string | null }[] = [];
    for (const location of row.locations) if (!(await liveAt(ctx, location.id))) locations.push({ id: location.id, name: location.name ?? null });
    return { locations, forThisCompany: row.companyId === undefined || row.companyId === ctx.companyId, canChoose: ctx.role === "owner", alreadyConnected: (await liveConnection(ctx, ctx.companyId)) !== null };
  },
});

/** The Owner chooses their company's sub-account from an agency install. The others stay for their own companies. */
export const chooseLocation = ownerMutation({
  args: { claim: v.string(), locationId: v.string() },
  handler: async (ctx, args): Promise<string> => {
    const row = await choiceFor(ctx, args.claim);
    if (!row) return "expired";
    if (row.companyId !== undefined && row.companyId !== ctx.companyId) return "other_company";
    if (!row.locations.some((l) => l.id === args.locationId)) return "failed";
    const agency = await ctx.db.query("highlevelAgencies").withIndex("by_agency", (q) => q.eq("agencyId", row.agencyId)).first();
    if (!agency) return "expired";
    const outcome = await saveInstall(ctx, { companyId: ctx.companyId, memberId: ctx.member._id, locationId: args.locationId, scopes: agency.scopes, agencyId: row.agencyId });
    if (outcome === "installed" || outcome === "reconnected") {
      const rest = row.locations.filter((l) => l.id !== args.locationId);
      if (rest.length === 0 || row.companyId !== undefined) await ctx.db.delete(row._id);
      else await ctx.db.patch(row._id, { locations: rest });
    }
    return outcome;
  },
});

// ── Tokens: one refresh at a time ────────────────────────────────────────────────────────────────

/**
 * What a worker may do for a usable token: use the current access token, refresh (it now holds the refresh for
 * REFRESH_LEASE), or wait for the worker that holds it. A refresh token HighLevel has replaced is never spent.
 */
export const claimToken = internalMutation({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status === "disconnected" || connection.status === "reconnect_required") return { kind: "gone" as const };
    const credential = await ctx.db.query("highlevelCredentials").withIndex("by_connection", (q) => q.eq("connectionId", args.connectionId)).first();
    if (!credential) return { kind: "gone" as const };
    const now = Date.now();
    if (credential.accessExpiresAt > now + MINUTE && credential.sealedAccess) return { kind: "access" as const, sealed: credential.sealedAccess, locationId: connection.locationId };
    if (credential.refreshingUntil !== undefined && credential.refreshingUntil > now) return { kind: "wait" as const };
    await ctx.db.patch(credential._id, { refreshingUntil: now + REFRESH_LEASE });
    if (credential.agencyId !== undefined) return { kind: "mint" as const, agencyId: credential.agencyId, generation: credential.generation, locationId: connection.locationId };
    return { kind: "refresh" as const, sealed: credential.sealedRefresh, generation: credential.generation, locationId: connection.locationId };
  },
});

/**
 * Stores rotated tokens over the generation the refresh started from; a stale refresh changes nothing. A token made
 * from the agency's has no refresh token: the empty one stays.
 */
export const storeRotated = internalMutation({
  args: { connectionId: v.id("highlevelConnections"), generation: v.number(), refreshToken: v.optional(v.string()), accessToken: v.string(), accessExpiresAt: v.number() },
  handler: async (ctx, args) => {
    const credential = await ctx.db.query("highlevelCredentials").withIndex("by_connection", (q) => q.eq("connectionId", args.connectionId)).first();
    if (!credential || credential.generation !== args.generation) return false;
    const sealedRefresh = args.refreshToken === undefined ? credential.sealedRefresh : await seal(args.refreshToken, args.connectionId);
    const sealedAccess = await seal(args.accessToken, args.connectionId);
    if (sealedRefresh === null || !sealedAccess) return false;
    await ctx.db.patch(credential._id, { sealedRefresh, sealedAccess, accessExpiresAt: args.accessExpiresAt, generation: credential.generation + 1, refreshingUntil: undefined, updatedAt: Date.now() });
    return true;
  },
});

/** A refresh that failed. HighLevel refusing it ends the connection until the Owner reconnects. */
export const refreshFailed = internalMutation({
  args: { connectionId: v.id("highlevelConnections"), generation: v.number(), refused: v.boolean() },
  handler: async (ctx, args) => {
    const credential = await ctx.db.query("highlevelCredentials").withIndex("by_connection", (q) => q.eq("connectionId", args.connectionId)).first();
    if (!credential || credential.generation !== args.generation) return null;
    await ctx.db.patch(credential._id, { refreshingUntil: undefined });
    if (args.refused) await markReconnect(ctx, args.connectionId, "HighLevel ended Selestial's access. Reconnect HighLevel to keep agents informed.");
    return null;
  },
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A usable access token for the connection's location, or null when it is gone. Throws HighLevelError on refusal. */
export async function highLevelAccess(ctx: ActionCtx, connectionId: Id<"highlevelConnections">): Promise<{ token: string; locationId: string } | null> {
  const app = highLevelApp();
  const redirect = highLevelRedirect();
  if (!app || !redirect) return null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const claim = await ctx.runMutation(internal.highlevel.claimToken, { connectionId });
    if (claim.kind === "gone") return null;
    if (claim.kind === "wait") {
      await pause(750);
      continue;
    }
    if (claim.kind === "access") {
      const token = await unseal(claim.sealed, connectionId);
      if (!token) throw new HighLevelError("unauthorized", "The stored HighLevel authorization could not be read. Reconnect HighLevel.");
      return { token, locationId: claim.locationId };
    }
    if (claim.kind === "mint") {
      // Installed by an agency: a token for this sub-account only, made from the agency's.
      let minted: { accessToken: string; expiresAt: number };
      try {
        const agency = await agencyAccess(ctx, app, redirect, claim.agencyId);
        if (agency === null) throw new HighLevelError("unauthorized", "HighLevel ended the agency's access. Install Selestial's app again.");
        minted = await locationTokenFrom(agency, claim.agencyId, claim.locationId);
      } catch (error) {
        const refused = error instanceof HighLevelError && error.kind === "unauthorized";
        await ctx.runMutation(internal.highlevel.refreshFailed, { connectionId, generation: claim.generation, refused });
        throw error;
      }
      const stored = await ctx.runMutation(internal.highlevel.storeRotated, { connectionId, generation: claim.generation, accessToken: minted.accessToken, accessExpiresAt: minted.expiresAt });
      if (stored) return { token: minted.accessToken, locationId: claim.locationId };
      continue;
    }
    const refresh = await unseal(claim.sealed, connectionId);
    if (!refresh) {
      await ctx.runMutation(internal.highlevel.refreshFailed, { connectionId, generation: claim.generation, refused: true });
      throw new HighLevelError("unauthorized", "The stored HighLevel authorization could not be read. Reconnect HighLevel.");
    }
    let tokens: HighLevelTokens;
    try {
      tokens = await refreshTokens(app, refresh, redirect, "Location");
    } catch (error) {
      const refused = error instanceof HighLevelError && error.kind === "unauthorized";
      await ctx.runMutation(internal.highlevel.refreshFailed, { connectionId, generation: claim.generation, refused });
      throw error;
    }
    // The new refresh token is stored before the access token is used: the old one no longer works.
    const stored = await ctx.runMutation(internal.highlevel.storeRotated, { connectionId, generation: claim.generation, refreshToken: tokens.refreshToken, accessToken: tokens.accessToken, accessExpiresAt: tokens.expiresAt });
    if (stored) return { token: tokens.accessToken, locationId: claim.locationId };
  }
  throw new HighLevelError("unavailable", "HighLevel's authorization is being renewed. Reading resumes on the next sync.");
}

// ── An agency's token: one refresh at a time, shared by its sub-accounts' connections ───────────

export const claimAgencyToken = internalMutation({
  args: { agencyId: v.string() },
  handler: async (ctx, args) => {
    const agency = await ctx.db.query("highlevelAgencies").withIndex("by_agency", (q) => q.eq("agencyId", args.agencyId)).first();
    if (!agency) return { kind: "gone" as const };
    const now = Date.now();
    if (agency.accessExpiresAt > now + MINUTE) return { kind: "access" as const, sealed: agency.sealedAccess };
    if (agency.refreshingUntil !== undefined && agency.refreshingUntil > now) return { kind: "wait" as const };
    await ctx.db.patch(agency._id, { refreshingUntil: now + REFRESH_LEASE });
    return { kind: "refresh" as const, sealed: agency.sealedRefresh, generation: agency.generation };
  },
});

export const storeAgencyRotated = internalMutation({
  args: { agencyId: v.string(), generation: v.number(), refreshToken: v.string(), accessToken: v.string(), accessExpiresAt: v.number() },
  handler: async (ctx, args) => {
    const agency = await ctx.db.query("highlevelAgencies").withIndex("by_agency", (q) => q.eq("agencyId", args.agencyId)).first();
    if (!agency || agency.generation !== args.generation) return false;
    const sealedRefresh = await seal(args.refreshToken, agencyBinding(args.agencyId));
    const sealedAccess = await seal(args.accessToken, agencyBinding(args.agencyId));
    if (!sealedRefresh || !sealedAccess) return false;
    await ctx.db.patch(agency._id, { sealedRefresh, sealedAccess, accessExpiresAt: args.accessExpiresAt, generation: agency.generation + 1, refreshingUntil: undefined, updatedAt: Date.now() });
    return true;
  },
});

/** HighLevel refusing the agency's token ends every connection made through it until the app is installed again. */
export const agencyRefreshFailed = internalMutation({
  args: { agencyId: v.string(), generation: v.number(), refused: v.boolean() },
  handler: async (ctx, args) => {
    const agency = await ctx.db.query("highlevelAgencies").withIndex("by_agency", (q) => q.eq("agencyId", args.agencyId)).first();
    if (!agency || agency.generation !== args.generation) return null;
    if (!args.refused) {
      await ctx.db.patch(agency._id, { refreshingUntil: undefined });
      return null;
    }
    await forgetAgency(ctx, args.agencyId, async (connection) => markReconnect(ctx, connection._id, "HighLevel ended Selestial's access. Install Selestial's app again to keep agents informed."));
    return null;
  },
});

/** Forgets an agency's token and its waiting choices; each connection made through it is handed to `end`. */
export async function forgetAgency(ctx: MutationCtx, agencyId: string, end: (connection: Connection) => Promise<void>) {
  for (const credential of await ctx.db.query("highlevelCredentials").withIndex("by_agency", (q) => q.eq("agencyId", agencyId)).take(200)) {
    const connection = await ctx.db.get(credential.connectionId);
    if (connection && connection.status !== "disconnected") await end(connection);
  }
  for (const row of await ctx.db.query("highlevelAgencies").withIndex("by_agency", (q) => q.eq("agencyId", agencyId)).take(5)) await ctx.db.delete(row._id);
  for (const row of await ctx.db.query("highlevelLocationChoices").withIndex("by_agency", (q) => q.eq("agencyId", agencyId)).take(50)) await ctx.db.delete(row._id);
}

/** A usable access token for the agency, or null when it is gone. Throws HighLevelError on refusal. */
async function agencyAccess(ctx: ActionCtx, app: HighLevelApp, redirect: string, agencyId: string): Promise<string | null> {
  const binding = agencyBinding(agencyId);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const claim = await ctx.runMutation(internal.highlevel.claimAgencyToken, { agencyId });
    if (claim.kind === "gone") return null;
    if (claim.kind === "wait") {
      await pause(750);
      continue;
    }
    if (claim.kind === "access") {
      const token = await unseal(claim.sealed, binding);
      if (!token) throw new HighLevelError("unauthorized", "The stored HighLevel authorization could not be read. Install Selestial's app again.");
      return token;
    }
    const refresh = await unseal(claim.sealed, binding);
    if (!refresh) {
      await ctx.runMutation(internal.highlevel.agencyRefreshFailed, { agencyId, generation: claim.generation, refused: true });
      throw new HighLevelError("unauthorized", "The stored HighLevel authorization could not be read. Install Selestial's app again.");
    }
    let tokens: HighLevelTokens;
    try {
      tokens = await refreshTokens(app, refresh, redirect, "Company");
    } catch (error) {
      const refused = error instanceof HighLevelError && error.kind === "unauthorized";
      await ctx.runMutation(internal.highlevel.agencyRefreshFailed, { agencyId, generation: claim.generation, refused });
      throw error;
    }
    const stored = await ctx.runMutation(internal.highlevel.storeAgencyRotated, { agencyId, generation: claim.generation, refreshToken: tokens.refreshToken, accessToken: tokens.accessToken, accessExpiresAt: tokens.expiresAt });
    if (stored) return tokens.accessToken;
  }
  throw new HighLevelError("unavailable", "HighLevel's authorization is being renewed. Reading resumes on the next sync.");
}

// ── Checking what the location allows ────────────────────────────────────────────────────────────

export async function markReconnect(ctx: MutationCtx, connectionId: Id<"highlevelConnections">, problem: string) {
  const connection = await ctx.db.get(connectionId);
  if (!connection || connection.status === "disconnected" || connection.status === "reconnect_required") return;
  await ctx.db.patch(connectionId, { status: "reconnect_required", problem });
  await recordEvent(ctx, { companyId: connection.companyId, type: "highlevel.reconnect_required", actor: SYSTEM, subject: { table: "highlevelConnections", id: connectionId } });
  await mirrorToQuality(ctx, connectionId);
}

const capabilityArg = literals(["available", "unavailable", "unknown", "not_used"] as const);

export const checked = internalMutation({
  args: {
    connectionId: v.id("highlevelConnections"),
    outcome: v.union(v.literal("ok"), v.literal("refused"), v.literal("wrong_location"), v.literal("unreachable")),
    problem: v.optional(v.string()),
    locationName: v.optional(v.string()),
    locationPhone: v.optional(v.string()),
    capabilities: v.optional(v.object({ messages: capabilityArg, calls: capabilityArg, transcripts: capabilityArg, contacts: capabilityArg })),
  },
  handler: async (ctx, args): Promise<null> => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status === "disconnected") return null;
    const now = Date.now();
    if (args.outcome === "refused") {
      await markReconnect(ctx, connection._id, args.problem ?? "HighLevel ended Selestial's access. Reconnect HighLevel.");
      return null;
    }
    if (args.outcome !== "ok" || !args.capabilities) {
      await ctx.db.patch(connection._id, { status: "needs_attention", problem: args.problem ?? "HighLevel could not be reached. Selestial tries again shortly.", failures: connection.failures + 1, lastSyncAt: now });
      await mirrorToQuality(ctx, connection._id);
      return null;
    }
    const caps: HighLevelCapabilities = { ...connection.capabilities, ...args.capabilities, opportunities: optional(connection.setup.opportunities, connection.scopes, "opportunities"), appointments: optional(connection.setup.appointments, connection.scopes, "calendars"), send: sendCapability(connection.scopes) };
    const phone = args.locationPhone ? normalAddress("sms", args.locationPhone) : null;
    await ctx.db.patch(connection._id, { status: "connected", problem: undefined, failures: 0, lastSyncAt: now, lastSuccessAt: now, capabilities: caps, ...(args.locationName ? { locationName: args.locationName } : {}), ...(phone ? { locationPhone: phone } : {}) });
    if (connection.status !== "connected") await recordEvent(ctx, { companyId: connection.companyId, type: "highlevel.connected", actor: SYSTEM, subject: { table: "highlevelConnections", id: connection._id }, data: { locationName: args.locationName ?? connection.locationName ?? "" } });
    await mirrorToQuality(ctx, connection._id);
    // The pipelines and calendars the Owner can choose from, when the install allows reading them. Reads only.
    if (connection.scopes.includes("opportunities.readonly") || connection.scopes.includes("calendars.readonly") || connection.scopes.includes("phonenumbers.read")) await ctx.scheduler.runAfter(0, internal.highlevelMirror.loadChoices, { connectionId: connection._id });
    return null;
  },
});

/** Texting through HighLevel needs the install to have granted it; an install moved from Quality's read-only one did not. */
export function sendCapability(scopes: string[]): HighLevelCapabilities["send"] {
  return scopes.includes("conversations/message.write") ? "available" : "unavailable";
}

/** An optional record type: not used until chosen; once chosen, available only when HighLevel granted its scope. */
function optional(chosen: boolean, scopes: string[], prefix: string): HighLevelCapabilities["opportunities"] {
  if (!chosen) return "not_used";
  return scopes.some((s) => s.startsWith(`${prefix}.`) || s.startsWith(`${prefix}/`)) ? "available" : "unavailable";
}

/**
 * Opens the location with the tokens and checks what it can read. Run after install, on "Check again", and daily
 * (`checkSweep`). The daily run only learns: HighLevel not answering it changes nothing, since the ten-minute sync
 * already says when HighLevel can't be reached (after three failed syncs in a row, not one).
 */
export const check = internalAction({
  args: { connectionId: v.id("highlevelConnections"), daily: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<null> => {
    const app = highLevelApp();
    try {
      const found = await highLevelAccess(ctx, args.connectionId);
      if ((!found || !app) && args.daily) return null;
      if (!found || !app) {
        await ctx.runMutation(internal.highlevel.checked, { connectionId: args.connectionId, outcome: "refused", problem: "HighLevel isn't available on Selestial right now. Reconnect once it is." });
        return null;
      }
      const api = highLevelClient(found.token, app.version);
      // The sub-account's name and number need a permission of their own, and agents work without them. An install that
      // wasn't granted it isn't asked and is still a good one: reading the messages below shows the access works.
      const granted = (await ctx.runQuery(internal.highlevel.connectionFor, { connectionId: args.connectionId }))?.scopes ?? [];
      const location =
        granted.length > 0 && !granted.includes("locations.readonly")
          ? ("not_permitted" as const)
          : await api.location(found.locationId).catch((error: unknown) => {
              if (error instanceof HighLevelError && error.kind === "not_permitted") return "not_permitted" as const;
              throw error;
            });
      if (!location) {
        await ctx.runMutation(internal.highlevel.checked, { connectionId: args.connectionId, outcome: "wrong_location", problem: "HighLevel didn't let Selestial open this sub-account. Reconnect and choose the sub-account again." });
        return null;
      }
      // Messages are readable if the export answers. Transcripts are known only from a real answered call: with none
      // in the last two weeks they stay "unknown", never assumed either way.
      const now = Date.now();
      const recent = await api.exportMessages(found.locationId, { from: now - 14 * DAY, to: now });
      const answered = recent.messages.filter((m) => m.kind === "call" && (m.callDuration ?? 0) > 0).slice(-5);
      const calls: "available" | "unknown" = recent.messages.some((m) => m.kind === "call") ? "available" : "unknown";
      // A call without a transcription may only be waiting for it, so "none found" stays unknown rather than unavailable.
      let transcripts: "available" | "unknown" = "unknown";
      for (const call of answered) {
        // One call's transcription answering with an error says nothing about the account: the messages were read just above.
        if ((await api.transcription(found.locationId, call.id).catch(() => [])).length) {
          transcripts = "available";
          break;
        }
      }
      await ctx.runMutation(internal.highlevel.checked, { connectionId: args.connectionId, outcome: "ok", ...(location === "not_permitted" ? {} : { locationName: location.name, ...(location.phone ? { locationPhone: location.phone } : {}) }), capabilities: { messages: "available", calls, transcripts, contacts: "available" } });
    } catch (error) {
      const refused = error instanceof HighLevelError && error.kind === "unauthorized";
      // What HighLevel said, never a token or message content: the reason is shown to the Owner and kept in the logs.
      const said = error instanceof HighLevelError ? error.message : "Selestial couldn't read HighLevel's answer.";
      console.warn(`highlevel check ${args.connectionId}: ${error instanceof HighLevelError ? error.kind : "error"}: ${said}`);
      if (!refused && args.daily) return null;
      if (error instanceof HighLevelError && error.kind === "not_permitted") {
        await ctx.runMutation(internal.highlevel.checked, { connectionId: args.connectionId, outcome: "unreachable", problem: `HighLevel didn't allow Selestial to read this sub-account's messages. Reconnect HighLevel and allow everything it asks for. (${said})`.slice(0, 300) });
        return null;
      }
      await ctx.runMutation(internal.highlevel.checked, { connectionId: args.connectionId, outcome: refused ? "refused" : "unreachable", problem: refused ? `HighLevel ended Selestial's access. Reconnect HighLevel. (${said})`.slice(0, 300) : `HighLevel could not be reached. Selestial tries again shortly. (${said})`.slice(0, 300) });
    }
    return null;
  },
});

const CHECK_PAGE = 200;

/**
 * Daily (convex/crons.ts): every live connection is checked again, so a location's new name or number, and calls and
 * transcriptions becoming readable, are learned without the Owner pressing "Check again". A page at a time, spread
 * over the hour; connected first, then those needing attention.
 */
export const checkSweep = internalMutation({
  args: { status: v.optional(v.union(v.literal("connected"), v.literal("needs_attention"))), cursor: v.optional(v.union(v.string(), v.null())), n: v.optional(v.number()) },
  handler: async (ctx, args): Promise<number> => {
    const status = args.status ?? "connected";
    const page = await ctx.db.query("highlevelConnections").withIndex("by_status", (q) => q.eq("status", status)).paginate({ numItems: CHECK_PAGE, cursor: args.cursor ?? null });
    let n = args.n ?? 0;
    for (const row of page.page) {
      const company = await ctx.db.get(row.companyId);
      if (!company || company.suspendedAt) continue;
      await ctx.scheduler.runAfter((n % 3600) * 1_000, internal.highlevel.check, { connectionId: row._id, daily: true });
      n += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.highlevel.checkSweep, { status, cursor: page.continueCursor, n });
    else if (status === "connected") await ctx.scheduler.runAfter(0, internal.highlevel.checkSweep, { status: "needs_attention", cursor: null, n });
    return n;
  },
});

async function holdsAccess(ctx: { db: QueryCtx["db"] }, connection: Connection): Promise<boolean> {
  return (await ctx.db.query("highlevelCredentials").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).first()) !== null;
}

export const recheck = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await liveConnection(ctx, ctx.companyId);
    if (!connection) throw userError("HighLevel isn't connected.");
    // A connection that still holds its authorization may be tried again: HighLevel's answer decides, and a refusal
    // asks for the reconnect once more. One whose tokens are gone (the app was removed) has nothing to try.
    if (connection.status === "reconnect_required" && !(await holdsAccess(ctx, connection))) throw userError("Reconnect HighLevel first.");
    await ctx.db.patch(connection._id, { status: "checking", checkingAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.highlevel.check, { connectionId: connection._id });
    return null;
  },
});

// ── Setup: saved as the Owner goes ───────────────────────────────────────────────────────────────

export const saveSetup = ownerMutation({
  args: { opportunities: v.boolean(), appointments: v.boolean(), history: literals(HISTORY_CHOICES), agents: v.array(literals(HIGHLEVEL_AGENTS)), /** Read clients' HighLevel notes, tags and the rest. Left as it is when not given. */ records: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const connection = await liveConnection(ctx, ctx.companyId);
    if (!connection) throw userError("Connect HighLevel first.");
    const agents = HIGHLEVEL_AGENTS.filter((a) => args.agents.includes(a));
    // History can only be chosen before activation: once reading has begun, the window is what it was.
    const history = connection.setup.activatedAt ? connection.setup.history : args.history;
    const setup = { ...connection.setup, opportunities: args.opportunities, appointments: args.appointments, history, agents, records: args.records ?? connection.setup.records };
    const capabilities = { ...connection.capabilities, opportunities: optional(args.opportunities, connection.scopes, "opportunities"), appointments: optional(args.appointments, connection.scopes, "calendars") };
    await ctx.db.patch(connection._id, { setup, capabilities });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "highlevel.setup_saved", actor: byMember(ctx), subject: { table: "highlevelConnections", id: connection._id }, data: { agents: agents.join(","), history, opportunities: args.opportunities, appointments: args.appointments } });
    if (connection.setup.activatedAt) {
      await mirrorToQuality(ctx, connection._id);
      const wider = setup.records && (!connection.setup.records || (setup.opportunities && !connection.setup.opportunities) || (setup.appointments && !connection.setup.appointments));
      if (wider) await ctx.scheduler.runAfter(0, internal.highlevelRecords.readAll, { connectionId: connection._id });
    }
    if (!setup.records && connection.setup.records) await ctx.scheduler.runAfter(0, internal.highlevelRecords.forgetAll, { connectionId: connection._id });
    return null;
  },
});

/** The Owner reviewed and turned it on. New messages are read from now; the history window is read as context only. */
export const activate = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await liveConnection(ctx, ctx.companyId);
    if (!connection) throw userError("Connect HighLevel first.");
    if (connection.status !== "connected") throw userError("HighLevel has to finish connecting before it can be turned on.");
    if (!connection.setup.agents.length) throw userError("Choose at least one agent to use HighLevel.");
    if (connection.setup.activatedAt) return null;
    const now = Date.now();
    const reads = connection.setup.history !== "none";
    const readFrom = now - HISTORY_DAYS[connection.setup.history] * DAY;
    await ctx.db.patch(connection._id, { setup: { ...connection.setup, activatedAt: now }, readFrom, syncCursor: now, ...(reads ? { history: { state: "running" as const, read: 0, startedAt: now } } : {}) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "highlevel.activated", actor: byMember(ctx), subject: { table: "highlevelConnections", id: connection._id }, data: { agents: connection.setup.agents.join(","), history: connection.setup.history } });
    await mirrorToQuality(ctx, connection._id);
    if (reads) await ctx.scheduler.runAfter(0, internal.highlevelSync.importHistory, { connectionId: connection._id });
    return null;
  },
});

/**
 * Reads further back than before, after HighLevel is already on. Only the days not read yet are asked for, and like all
 * history it is context: no agent answers, books or charges anything because of it.
 */
export const readFurther = ownerMutation({
  args: { history: literals(HISTORY_CHOICES) },
  handler: async (ctx, args) => {
    const connection = await liveConnection(ctx, ctx.companyId);
    if (!connection || connection.setup.activatedAt === undefined) throw userError("Turn HighLevel on first.");
    if (connection.status === "reconnect_required") throw userError("Reconnect HighLevel first.");
    if (connection.history && connection.history.state !== "done") throw userError("Selestial is still reading the history you chose. Ask for more once that is done.");
    const from = connection.setup.activatedAt - HISTORY_DAYS[args.history] * DAY;
    if (from >= connection.readFrom) throw userError("Selestial has already read that far back.");
    const now = Date.now();
    await ctx.db.patch(connection._id, {
      setup: { ...connection.setup, history: args.history },
      readFrom: from,
      history: { state: "running", read: connection.history?.read ?? 0, startedAt: now, cursor: from, until: connection.readFrom },
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "highlevel.history_extended", actor: byMember(ctx), subject: { table: "highlevelConnections", id: connection._id }, data: { history: args.history } });
    await ctx.scheduler.runAfter(0, internal.highlevelSync.importHistory, { connectionId: connection._id });
    return null;
  },
});

/**
 * How Selestial texts people it has no conversation with through HighLevel: which of the sub-account's numbers, and
 * whether HighLevel comes before the company's own Selestial number. Conversations that exist keep their number.
 */
export const setTexting = ownerMutation({
  args: { newTexts: v.boolean(), textFrom: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const connection = await liveConnection(ctx, ctx.companyId);
    if (!connection) throw userError("Connect HighLevel first.");
    if (args.textFrom !== undefined && !connection.numbers?.some((n) => n.number === args.textFrom)) throw userError("Choose a number HighLevel listed. Check again if it's new.");
    await ctx.db.patch(connection._id, { setup: { ...connection.setup, newTexts: args.newTexts || undefined, textFrom: args.textFrom } });
    if (args.newTexts && !connection.setup.newTexts) {
      await pinToOwnNumber(ctx, ctx.companyId);
      // One connection carries new conversations at a time.
      const quo = await quoConnectionOf(ctx, ctx.companyId);
      if (quo?.useForNew) await ctx.db.patch(quo._id, { useForNew: false, updatedAt: Date.now() });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "highlevel.texting_changed", actor: byMember(ctx), subject: { table: "highlevelConnections", id: connection._id }, data: { newTexts: args.newTexts } });
    return null;
  },
});

// ── Disconnecting ────────────────────────────────────────────────────────────────────────────────

/** Ends the connection: the tokens are forgotten at once, so no background work can use them afterwards. */
export async function endConnection(ctx: MutationCtx, connection: Connection, actor: Parameters<typeof recordEvent>[1]["actor"], type: string, status: "disconnected" | "reconnect_required", problem?: string) {
  await ctx.db.patch(connection._id, { status, problem, leaseUntil: undefined, ...(status === "disconnected" ? { disconnectedAt: Date.now() } : {}) });
  const agencies = new Set<string>();
  for (const row of await ctx.db.query("highlevelCredentials").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(5)) {
    if (row.agencyId !== undefined) agencies.add(row.agencyId);
    await ctx.db.delete(row._id);
  }
  // An agency's token goes too once no sub-account uses it and no Owner is still choosing one.
  for (const agencyId of agencies) {
    const used = await ctx.db.query("highlevelCredentials").withIndex("by_agency", (q) => q.eq("agencyId", agencyId)).first();
    const waiting = (await ctx.db.query("highlevelLocationChoices").withIndex("by_agency", (q) => q.eq("agencyId", agencyId)).take(20)).some((c) => c.expiresAt > Date.now());
    if (!used && !waiting) for (const row of await ctx.db.query("highlevelAgencies").withIndex("by_agency", (q) => q.eq("agencyId", agencyId)).take(5)) await ctx.db.delete(row._id);
  }
  await recordEvent(ctx, { companyId: connection.companyId, type, actor, subject: { table: "highlevelConnections", id: connection._id } });
  await mirrorToQuality(ctx, connection._id);
}

export const disconnect = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await liveConnection(ctx, ctx.companyId);
    if (!connection) return null;
    await endConnection(ctx, connection, byMember(ctx), "highlevel.disconnected", "disconnected");
    return null;
  },
});

// ── Quality reads through the shared connection, as it reads through Quo ─────────────────────────

const QUALITY_STATUS = { checking: "checking", connected: "connected", needs_attention: "error", reconnect_required: "expired", disconnected: "disconnected" } as const;

/**
 * Keeps Quality's row for this connection in step: created when Quality is one of the agents and the connection is
 * active, its health mirrored, and ended when Quality is no longer allowed or the connection ends.
 */
/**
 * Company deletion's first step: each live connection ends as a disconnect does, so its tokens go at once and an
 * agency's token that no other company uses goes with them (a credential never outlives the companies it serves).
 */
export async function disconnectHighLevelForDeletion(ctx: MutationCtx, companyId: Id<"companies">): Promise<number> {
  let ended = 0;
  for (const connection of await ctx.db.query("highlevelConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(10)) {
    if (connection.status === "disconnected") continue;
    await endConnection(ctx, connection, SYSTEM, "highlevel.disconnected", "disconnected");
    ended += 1;
  }
  return ended;
}

export async function mirrorToQuality(ctx: MutationCtx, connectionId: Id<"highlevelConnections">): Promise<null> {
    const connection = await ctx.db.get(connectionId);
    if (!connection) return null;
    const row = (await ctx.db.query("qualityConnections").withIndex("by_highlevel_connection", (q) => q.eq("highlevelConnectionId", connection._id)).take(5)).find((c) => c.status !== "disconnected");
    const wanted = connection.status !== "disconnected" && connection.setup.activatedAt !== undefined && connection.setup.agents.includes("quality");
    if (!wanted) {
      if (row) await ctx.db.patch(row._id, { status: "disconnected", disconnectedAt: Date.now(), leaseUntil: undefined });
      return null;
    }
    const c = connection.capabilities;
    const fields = {
      status: QUALITY_STATUS[connection.status],
      problem: connection.problem,
      lastSyncAt: connection.lastSyncAt,
      lastSuccessAt: connection.lastSuccessAt,
      failures: connection.failures,
      capabilities: { readMessages: c.messages, readThreads: "not_used" as const, readCallMetadata: c.calls, readTranscripts: c.transcripts, readSummaries: "not_used" as const, recordings: "not_used" as const, webhooks: c.webhooks, send: "not_used" as const },
    };
    if (row) await ctx.db.patch(row._id, fields);
    else {
      const activatedAt = connection.setup.activatedAt!;
      await ctx.db.insert("qualityConnections", { companyId: connection.companyId, provider: "highlevel", highlevelConnectionId: connection._id, externalId: connection.locationId, label: "HighLevel", numbers: [], readFrom: connection.readFrom, connectedBy: connection.connectedBy, connectedAt: activatedAt, ...fields });
    }
    return null;
}

export const mirror = internalMutation({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args): Promise<null> => mirrorToQuality(ctx, args.connectionId),
});

// ── What the Owner sees ──────────────────────────────────────────────────────────────────────────

/**
 * What each agent does with HighLevel today, in words. Honest about what is built: only Quality acts on HighLevel
 * messages yet; the others' messages are kept, matched and waiting for their routing (docs/integrations/highlevel.md).
 */
/**
 * What each agent does with HighLevel today, said honestly: "acts" on everything it gets, "messages" answers texts and
 * emails, "texts" answers texts (an email to it becomes a person's task), "recorded" only keeps what it gets (a person
 * answers). No agent answers a call: a missed call or a voicemail becomes a callback task for a person.
 */
export const AGENT_TODAY: Record<(typeof HIGHLEVEL_AGENTS)[number], { name: string; gets: string; today: "acts" | "messages" | "texts" | "recorded" }> = {
  sales: { name: "Sales", gets: "New inquiries and leads' replies.", today: "messages" },
  dispatch: { name: "Dispatch", gets: "Schedule requests, running-late and access notes about visits.", today: "texts" },
  "customer-care": { name: "Care", gets: "Questions and requests from existing clients.", today: "messages" },
  quality: { name: "Quality", gets: "Complaints and evidence about visits, including call transcriptions.", today: "acts" },
  retention: { name: "Retention", gets: "Cancellation risk, pauses and praise from existing clients.", today: "messages" },
  recruiter: { name: "Recruiter", gets: "Applicants' and candidates' messages only, never clients'.", today: "recorded" },
};

/** The most matched clients counted as still to be read. Past it, the number only says "at least". */
const WAITING = 500;

/** How ready this connection really is, counted from what has been read. Also shown on Integrations. */
export async function readinessFor(ctx: QueryCtx | MutationCtx, connection: Connection, review?: number) {
  const now = Date.now();
  const inReview = review ?? (await ctx.db.query("highlevelContacts").withIndex("by_company_state", (q) => q.eq("companyId", connection.companyId).eq("state", "review")).take(100)).length;
  const due = connection.setup.records && connection.setup.activatedAt !== undefined ? await ctx.db.query("highlevelContacts").withIndex("by_connection_records_due", (q) => q.eq("connectionId", connection._id).gt("recordsDueAt", 0).lte("recordsDueAt", now)).take(WAITING) : [];
  return readinessOf(connection, { review: inReview, waiting: due.filter((row) => row.recordsReadAt === undefined).length }, now);
}

export const overview = companyQuery({
  args: {},
  handler: async (ctx) => {
    const connection = await liveConnection(ctx, ctx.companyId);
    const available = highLevelApp() !== null && highLevelRedirect() !== null;
    const canManage = ctx.role === "owner";
    const agents = HIGHLEVEL_AGENTS.map((agent) => ({ agent, ...AGENT_TODAY[agent] }));
    if (!connection) return { available, canManage, agents, connection: null };
    const review = await ctx.db.query("highlevelContacts").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "review")).take(100);
    const readiness = await readinessFor(ctx, connection, review.length);
    return {
      available,
      canManage,
      agents,
      connection: {
        status: connection.status,
        /** Access, reading and agents, told apart (lib/highlevel/readiness.ts). */
        readiness,
        recordsProblem: connection.setup.records ? (connection.recordsRun?.problem ?? null) : null,
        problem: connection.problem ?? null,
        /** "Check again" can work: Selestial still holds an authorization to try. */
        canRecheck: await holdsAccess(ctx, connection),
        locationName: connection.locationName ?? null,
        capabilities: connection.capabilities,
        setup: connection.setup,
        connectedAt: connection.connectedAt,
        lastSuccessAt: connection.lastSuccessAt ?? null,
        history: connection.history ? { state: connection.history.state, read: connection.history.read } : null,
        contactsToReview: review.length,
        /** The sub-account's numbers that can text, the one new conversations use, and what carries them now. */
        texting: { numbers: connection.numbers ?? null, from: highlevelNumber(connection).replace(/^highlevel:.*$/, "") || null, textFrom: connection.setup.textFrom ?? null, always: connection.setup.newTexts === true, carries: (await newTextRoute(ctx, ctx.companyId)).kind },
        /** An install moved from Quality's own read-only one: writing needs the app installed again. */
        readOnlyGrant: !connection.scopes.some((scope) => scope.endsWith(".write") && !scope.startsWith("oauth.")),
      },
    };
  },
});

export const connectionFor = internalQuery({
  args: { connectionId: v.id("highlevelConnections") },
  handler: async (ctx, args) => ctx.db.get(args.connectionId),
});
