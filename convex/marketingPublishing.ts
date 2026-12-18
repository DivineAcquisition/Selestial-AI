/**
 * Connecting a Facebook Page (and its Instagram professional account) for Marketing to publish to
 * (docs/marketing/02-execution.md). The same shape as the read-only ad account connection (convex/marketingMeta.ts),
 * kept apart from it: its own Meta consent screen naming the publishing permissions, its own callback path, its own
 * table. Connecting it authorizes nothing by itself: each post is still approved, and published only as Agent
 * Controls allow. It reaches no ad account and can't spend.
 *
 * NOT VERIFIED against a live Meta account in this build. Publishing to other businesses' Pages needs Meta App Review
 * (pages_manage_posts, and instagram_content_publish for Instagram) and Business Verification.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { appOrigin, returnOrigin } from "./lib/invitations";
import { requireWorkspace, workspaceState } from "./lib/marketing/access";
import { isOwner } from "./lib/roles";
import { exchangeCode, metaApp, whoAndScopes } from "./lib/marketing/meta";
import { managedPages, pagesAuthUrl, pagesRedirectUri, PUBLISH_SCOPES, REQUIRED_PUBLISH_SCOPES } from "./lib/marketing/metaPages";
import { hashToken, randomToken, seal, secretsConfigured } from "./lib/recruiter/secrets";
import { publishBinding } from "./marketingExecution";

const { companyQuery, ownerMutation } = entitledBuilders({ agent: "marketing" });

const STATE_LIFE = 10 * 60 * 1000;
const PENDING_LIFE = 15 * 60 * 1000;
const CONTENT_PATH = "/app/agents/marketing/content-creative";
const ENDED = { status: "disconnected" as const, sealedToken: undefined, confirmHash: undefined, pendingUntil: undefined, pages: [], pageId: undefined };

export function afterPages(outcome: "confirm" | "failed" | "declined" | "expired" | "no_permission", origin?: string | null, confirm?: string): string {
  const pending = outcome === "confirm" && confirm ? `&pending=${encodeURIComponent(confirm)}` : "";
  return `${returnOrigin(origin) ?? appOrigin() ?? ""}${CONTENT_PATH}?view=publishing&meta=${outcome}${pending}`;
}

async function live(ctx: MutationCtx, companyId: Id<"companies">) {
  const out = [];
  for (const status of ["connecting", "connected", "needs_attention"] as const) out.push(...(await ctx.db.query("marketingPublishConnections").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status)).take(50)));
  return out;
}

export const startConnect = ownerMutation({
  fullPlan: true,
  args: { returnTo: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    if (ctx.support) throw userError("Only the Owner can connect where Marketing publishes.");
    const app = metaApp();
    const redirectUri = pagesRedirectUri();
    if (!app || !redirectUri || !(await secretsConfigured())) throw userError("Publishing to Facebook and Instagram isn't available on this deployment yet. Copy approved posts out and post them yourself.");
    const state = await randomToken();
    const now = Date.now();
    const origin = returnOrigin(args.returnTo);
    const connectionId = await ctx.db.insert("marketingPublishConnections", { companyId: ctx.companyId, provider: "meta_pages", status: "connecting", stateHash: await hashToken(state), stateExpiresAt: now + STATE_LIFE, ...(origin ? { returnOrigin: origin } : {}), scopes: [], pages: [], connectedBy: ctx.member._id, createdAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(STATE_LIFE, internal.marketingPublishing.expire, { connectionId, pendingOnly: false });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.publishing_connect_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return { url: pagesAuthUrl(app, { redirectUri, state }), asks: [...PUBLISH_SCOPES] };
  },
});

export const takeState = internalMutation({
  args: { stateHash: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("marketingPublishConnections").withIndex("by_state", (q) => q.eq("stateHash", args.stateHash)).first();
    if (!row) return { kind: "unknown" as const };
    await ctx.db.patch(row._id, { stateHash: undefined, updatedAt: Date.now() });
    if (row.status !== "connecting" || (row.stateExpiresAt ?? 0) <= Date.now()) return { kind: "expired" as const, returnOrigin: row.returnOrigin ?? null };
    const member = row.connectedBy ? await ctx.db.get(row.connectedBy) : null;
    if (!member || member.companyId !== row.companyId || member.status !== "active" || member.role !== "owner") return { kind: "expired" as const, returnOrigin: row.returnOrigin ?? null };
    return { kind: "ok" as const, connectionId: row._id, returnOrigin: row.returnOrigin ?? null };
  },
});

export const holdPending = internalMutation({
  args: { connectionId: v.id("marketingPublishConnections"), sealedToken: v.string(), expiresAt: v.union(v.number(), v.null()), scopes: v.array(v.string()), person: v.object({ id: v.string(), name: v.string() }), pages: v.array(v.object({ id: v.string(), name: v.string(), instagramId: v.optional(v.string()), instagramName: v.optional(v.string()) })), confirmHash: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    if (!row || row.status !== "connecting" || row.confirmHash) return false;
    await ctx.db.patch(row._id, { sealedToken: args.sealedToken, ...(args.expiresAt ? { tokenExpiresAt: args.expiresAt } : {}), scopes: args.scopes.slice(0, 20), metaUser: args.person, pages: args.pages.slice(0, 50), confirmHash: args.confirmHash, pendingUntil: Date.now() + PENDING_LIFE, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(PENDING_LIFE, internal.marketingPublishing.expire, { connectionId: row._id, pendingOnly: true });
    return true;
  },
});

export const expire = internalMutation({
  args: { connectionId: v.id("marketingPublishConnections"), pendingOnly: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    if (row && row.status === "connecting" && (args.pendingOnly || !row.confirmHash)) await ctx.db.patch(row._id, { ...ENDED, updatedAt: Date.now() });
    return null;
  },
});

/** The browser back from Meta. Nothing is connected here: the signed-in Owner who started confirms the Page in the app. */
export const callback = internalAction({
  args: { state: v.union(v.string(), v.null()), code: v.union(v.string(), v.null()), error: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<string> => {
    if (!args.state || args.state.length > 200) return afterPages("failed");
    const taken = await ctx.runMutation(internal.marketingPublishing.takeState, { stateHash: await hashToken(args.state) });
    if (taken.kind !== "ok") return afterPages("expired", taken.kind === "expired" ? taken.returnOrigin : null);
    const app = metaApp();
    const redirectUri = pagesRedirectUri();
    if (args.error || !args.code || !app || !redirectUri) return afterPages(args.error === "access_denied" ? "declined" : "failed", taken.returnOrigin);
    try {
      const { token, expiresAt } = await exchangeCode(app, args.code, redirectUri);
      const who = await whoAndScopes(app, token);
      // Only what publishing to a Page needs; without it nothing is kept. Instagram's two are optional.
      if (!REQUIRED_PUBLISH_SCOPES.every((scope) => who.granted.includes(scope))) return afterPages("no_permission", taken.returnOrigin);
      const pages = await managedPages(app, token);
      const sealed = await seal(token, publishBinding(taken.connectionId));
      if (!sealed) return afterPages("failed", taken.returnOrigin);
      const confirm = await randomToken();
      const held = await ctx.runMutation(internal.marketingPublishing.holdPending, { connectionId: taken.connectionId, sealedToken: sealed, expiresAt, scopes: who.granted.filter((s) => (PUBLISH_SCOPES as readonly string[]).includes(s)), person: { id: who.id, name: who.name }, pages, confirmHash: await hashToken(confirm) });
      return held ? afterPages("confirm", taken.returnOrigin, confirm) : afterPages("expired", taken.returnOrigin);
    } catch {
      return afterPages("failed", taken.returnOrigin);
    }
  },
});

async function pendingFor(ctx: QueryCtx | MutationCtx, token: string) {
  if (!token || token.length > 200) return null;
  return ctx.db.query("marketingPublishConnections").withIndex("by_confirm", (q) => q.eq("confirmHash", token)).first();
}

export const pending = companyQuery({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const row = await pendingFor(ctx, await hashToken(args.token));
    if (!row || row.companyId !== ctx.companyId || row.connectedBy !== ctx.member._id || row.status !== "connecting" || (row.pendingUntil ?? 0) <= Date.now()) return null;
    return { person: row.metaUser?.name ?? "", pages: row.pages, scopes: row.scopes };
  },
});

/** The Owner who started picks the Page. Every earlier publishing connection ends. */
export const confirmConnect = ownerMutation({
  fullPlan: true,
  args: { token: v.string(), pageId: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await pendingFor(ctx, await hashToken(args.token));
    if (!row || row.companyId !== ctx.companyId || row.status !== "connecting") throw userError("That Meta sign-in isn't waiting any more, so nothing was connected. Please start again.");
    if (ctx.support || row.connectedBy !== ctx.member._id) throw userError("Only the Owner who started can finish connecting. Nothing was connected.");
    if ((row.pendingUntil ?? 0) <= Date.now()) throw userError("That Meta sign-in waited too long, so nothing was connected. Please start again.");
    const page = row.pages.find((p) => p.id === args.pageId);
    if (!page) throw userError("Choose one of the Pages Meta listed.");
    const now = Date.now();
    for (const old of await live(ctx, ctx.companyId)) if (old._id !== row._id) await ctx.db.patch(old._id, { ...ENDED, updatedAt: now });
    await ctx.db.patch(row._id, { status: "connected", pageId: page.id, confirmHash: undefined, pendingUntil: undefined, problem: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.publishing_connected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { scopes: row.scopes.join(","), instagram: Boolean(page.instagramId) } });
    return { connected: true, page: page.name, instagram: page.instagramName ?? null };
  },
});

/** Stops publishing through Meta and throws the access away. Scheduled Facebook and Instagram posts then don't go out. */
export const disconnect = ownerMutation({
  windDown: true,
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await live(ctx, ctx.companyId);
    for (const row of rows) await ctx.db.patch(row._id, { ...ENDED, updatedAt: now });
    if (rows.length) await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.publishing_disconnected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

/** Where Marketing can publish, for the Publishing view. Never the token. */
export const connection = companyQuery({
  args: {},
  handler: async (ctx) => {
    const row = (await ctx.db.query("marketingPublishConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(10)).find((r) => r.status === "connected" || r.status === "needs_attention") ?? null;
    const page = row?.pages.find((p) => p.id === row.pageId) ?? null;
    return {
      available: Boolean(metaApp() && pagesRedirectUri()),
      canConnect: isOwner(ctx.role) && !ctx.support && workspaceState(ctx.company).ok,
      status: row?.status ?? "not_connected",
      person: row?.metaUser?.name ?? null,
      page: page ? { name: page.name, instagram: page.instagramName ?? null } : null,
      instagramAllowed: row ? row.scopes.includes("instagram_content_publish") : false,
      problem: row?.problem ?? null,
    };
  },
});
