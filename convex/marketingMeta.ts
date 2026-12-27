/**
 * Meta, read only, for Marketing's Results (docs/marketing/00-architecture.md). An Owner signs in with Meta asking
 * for `ads_read` and nothing else; the browser comes back with a one-time value, and only the signed-in Owner who
 * started confirms the Meta person and picks the ad account. Selestial then reads daily Insights and delivery
 * status for the campaigns the Owner said they launched. It never creates, edits, pauses, starts or budgets anything.
 *
 * NOT VERIFIED against a live Meta account in this build. Reading other businesses' ad accounts needs Meta App
 * Review (Advanced Access for ads_read) and Business Verification. Until then, connecting fails at Meta and the
 * manual entry and CSV import in Results are the way in.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { appOrigin, returnOrigin } from "./lib/invitations";
import { agentState, requireWorkspace, switchedOn } from "./lib/marketing/access";
import { currentMeta, liveMeta } from "./lib/marketing/connections";
import { adAccounts, campaignInsights, campaignStatuses, exchangeCode, META_SCOPES, metaApp, metaAuthUrl, MetaError, metaRedirectUri, whoAndScopes } from "./lib/marketing/meta";
import { hashToken, randomToken, seal, secretsConfigured, unseal } from "./lib/recruiter/secrets";
import { queueReads } from "./marketingResults";

const { companyQuery, ownerMutation } = entitledBuilders({ agent: "marketing" });

const STATE_LIFE = 10 * 60 * 1000;
export const PENDING_LIFE = 15 * 60 * 1000;
const binding = (id: Id<"marketingConnections">) => `marketing-meta:${id}`;
const siteNow = () => process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "") ?? "";
const RESULTS_PATH = "/app/agents/marketing/results";
/** A connection that ends: no longer read, its access thrown away. */
const ENDED = { status: "disconnected" as const, sealedToken: undefined, confirmHash: undefined, pendingUntil: undefined, adAccounts: [] };

export function afterMeta(outcome: "confirm" | "failed" | "declined" | "expired" | "no_permission", origin?: string | null, confirm?: string): string {
  const pending = outcome === "confirm" && confirm ? `&pending=${encodeURIComponent(confirm)}` : "";
  return `${returnOrigin(origin) ?? appOrigin() ?? ""}${RESULTS_PATH}?view=connections&meta=${outcome}${pending}`;
}

export const startConnect = ownerMutation({
  fullPlan: true,
  args: { returnTo: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    if (ctx.support) throw userError("Only the Owner can connect Meta.");
    const app = metaApp();
    const redirectUri = metaRedirectUri();
    if (!app || !redirectUri || !(await secretsConfigured())) throw userError("Connecting Meta isn't available on this deployment yet. Enter results by hand or import a CSV from Ads Manager.");
    const state = await randomToken();
    const now = Date.now();
    const connectionId = await ctx.db.insert("marketingConnections", { companyId: ctx.companyId, provider: "meta", status: "connecting", stateHash: await hashToken(state), stateExpiresAt: now + STATE_LIFE, ...(returnOrigin(args.returnTo) ? { returnOrigin: returnOrigin(args.returnTo)! } : {}), appId: app.appId, site: siteNow(), scopes: [], adAccounts: [], connectedBy: ctx.member._id, createdAt: now, updatedAt: now });
    // A sign-in that never comes back (a closed tab, a second Connect click) stops waiting with its state.
    await ctx.scheduler.runAfter(STATE_LIFE, internal.marketingMeta.expireStart, { connectionId });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.meta_connect_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return { url: metaAuthUrl(app, { redirectUri, state }) };
  },
});

/** Uses a state once, for the browser coming back from Meta. */
export const takeState = internalMutation({
  args: { stateHash: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("marketingConnections").withIndex("by_state", (q) => q.eq("stateHash", args.stateHash)).first();
    if (!row) return { kind: "unknown" as const };
    await ctx.db.patch(row._id, { stateHash: undefined, updatedAt: Date.now() });
    if (row.status !== "connecting" || (row.stateExpiresAt ?? 0) <= Date.now()) return { kind: "expired" as const, returnOrigin: row.returnOrigin ?? null };
    // Started for another Meta app or another deployment: the code would be exchanged in the wrong place.
    if ((row.appId !== undefined && row.appId !== metaApp()?.appId) || (row.site !== undefined && row.site !== siteNow())) return { kind: "expired" as const, returnOrigin: row.returnOrigin ?? null };
    const member = row.connectedBy ? await ctx.db.get(row.connectedBy) : null;
    if (!member || member.companyId !== row.companyId || member.status !== "active" || member.role !== "owner") return { kind: "expired" as const, returnOrigin: row.returnOrigin ?? null };
    return { kind: "ok" as const, connectionId: row._id, returnOrigin: row.returnOrigin ?? null };
  },
});

/** Meta answered: the access waits, sealed to this connection, until the Owner who started confirms it in the app. */
export const holdPending = internalMutation({
  args: { connectionId: v.id("marketingConnections"), sealedToken: v.string(), expiresAt: v.union(v.number(), v.null()), scopes: v.array(v.string()), person: v.object({ id: v.string(), name: v.string() }), accounts: v.array(v.object({ id: v.string(), name: v.string(), currency: v.optional(v.string()), timezone: v.optional(v.string()), business: v.optional(v.string()), status: v.optional(v.string()) })), confirmHash: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    if (!row || row.status !== "connecting" || row.confirmHash) return false;
    await ctx.db.patch(row._id, { sealedToken: args.sealedToken, ...(args.expiresAt ? { tokenExpiresAt: args.expiresAt } : {}), scopes: args.scopes.slice(0, 20), metaUser: args.person, adAccounts: args.accounts, confirmHash: args.confirmHash, pendingUntil: Date.now() + PENDING_LIFE, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(PENDING_LIFE, internal.marketingMeta.expirePending, { connectionId: row._id });
    return true;
  },
});

export const expirePending = internalMutation({
  args: { connectionId: v.id("marketingConnections") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    if (row && row.status === "connecting") await ctx.db.patch(row._id, { status: "disconnected", sealedToken: undefined, confirmHash: undefined, pendingUntil: undefined, adAccounts: [], updatedAt: Date.now() });
    return null;
  },
});

/** A sign-in Meta never answered for the Owner to confirm ends when its state does. One Meta answered waits for expirePending. */
export const expireStart = internalMutation({
  args: { connectionId: v.id("marketingConnections") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    if (row && row.status === "connecting" && !row.confirmHash) await ctx.db.patch(row._id, { ...ENDED, updatedAt: Date.now() });
    return null;
  },
});

/** The browser back from Meta. No session here: nothing is connected, the access only waits to be confirmed. */
export const callback = internalAction({
  args: { state: v.union(v.string(), v.null()), code: v.union(v.string(), v.null()), error: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<string> => {
    if (!args.state || args.state.length > 200) return afterMeta("failed");
    const stateHash = await hashToken(args.state);
    const taken = await ctx.runMutation(internal.marketingMeta.takeState, { stateHash });
    // Not a sign-in for reading results: one for leads, conversions or campaigns comes back to the same address, told apart by its state.
    if (taken.kind === "unknown") return ctx.runAction(internal.marketingMetaAccess.callback, { stateHash, code: args.code, error: args.error });
    if (taken.kind !== "ok") return afterMeta("expired", taken.kind === "expired" ? taken.returnOrigin : null);
    const app = metaApp();
    const redirectUri = metaRedirectUri();
    if (args.error || !args.code || !app || !redirectUri) return afterMeta(args.error === "access_denied" ? "declined" : "failed", taken.returnOrigin);
    try {
      const { token, expiresAt } = await exchangeCode(app, args.code, redirectUri);
      const who = await whoAndScopes(app, token);
      // Only what reading needs: without ads_read granted, nothing is kept.
      if (!META_SCOPES.every((scope) => who.granted.includes(scope))) return afterMeta("no_permission", taken.returnOrigin);
      const accounts = await adAccounts(app, token);
      const sealed = await seal(token, binding(taken.connectionId));
      if (!sealed) return afterMeta("failed", taken.returnOrigin);
      const confirm = await randomToken();
      const held = await ctx.runMutation(internal.marketingMeta.holdPending, { connectionId: taken.connectionId, sealedToken: sealed, expiresAt, scopes: who.granted.filter((s) => s === "ads_read"), person: { id: who.id, name: who.name }, accounts, confirmHash: await hashToken(confirm) });
      return held ? afterMeta("confirm", taken.returnOrigin, confirm) : afterMeta("expired", taken.returnOrigin);
    } catch {
      return afterMeta("failed", taken.returnOrigin);
    }
  },
});

async function pendingFor(ctx: QueryCtx | MutationCtx, token: string) {
  if (!token || token.length > 200) return null;
  return ctx.db.query("marketingConnections").withIndex("by_confirm", (q) => q.eq("confirmHash", token)).first();
}

/** The Meta person and ad accounts waiting to be confirmed, for the Owner who started. To anyone else, nothing. */
export const pending = companyQuery({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const row = await pendingFor(ctx, await hashToken(args.token));
    if (!row || row.companyId !== ctx.companyId || row.connectedBy !== ctx.member._id || row.status !== "connecting" || (row.pendingUntil ?? 0) <= Date.now()) return null;
    return { person: row.metaUser?.name ?? "", accounts: row.adAccounts, scopes: row.scopes };
  },
});

export const confirmConnect = ownerMutation({
  fullPlan: true,
  args: { token: v.string(), accountId: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await pendingFor(ctx, await hashToken(args.token));
    if (!row || row.companyId !== ctx.companyId || row.status !== "connecting") throw userError("That Meta sign-in isn't waiting any more, so nothing was connected. Please start again.");
    if (ctx.support || row.connectedBy !== ctx.member._id) throw userError("Only the Owner who started connecting Meta can finish it. Nothing was connected.");
    if ((row.pendingUntil ?? 0) <= Date.now()) throw userError("That Meta sign-in waited too long, so nothing was connected. Please start again.");
    const account = row.adAccounts.find((a) => a.id === args.accountId);
    if (!account) throw userError("Choose one of the ad accounts Meta listed.");
    const now = Date.now();
    // Every earlier connection, and any other sign-in still waiting, stops being used: its access is thrown away.
    for (const old of await liveMeta(ctx, ctx.companyId)) if (old._id !== row._id) await ctx.db.patch(old._id, { ...ENDED, updatedAt: now });
    await ctx.db.patch(row._id, { status: "connected", accountId: account.id, confirmHash: undefined, pendingUntil: undefined, problem: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.meta_connected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { scopes: row.scopes.join(",") } });
    // Which campaigns exist and what they reported: this is also what proves the connection works, an empty account included.
    if (agentState(ctx.company).ok && (await switchedOn(ctx, ctx.companyId, "marketing.read_results"))) await ctx.scheduler.runAfter(0, internal.marketingAdCampaigns.sync, { connectionId: row._id });
    // Its first read, as after a launch is recorded (marketing.markLaunched): only while Marketing may work and reading results is on.
    const reads = agentState(ctx.company).ok && (await switchedOn(ctx, ctx.companyId, "marketing.read_results")) ? await queueReads(ctx, ctx.company, { requestedBy: ctx.member._id }) : null;
    return { connected: true, account: account.name || account.id, reading: reads?.meta ?? 0 };
  },
});

export const cancelConnect = ownerMutation({
  windDown: true,
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const row = await pendingFor(ctx, await hashToken(args.token));
    if (row && row.companyId === ctx.companyId && row.status === "connecting" && row.connectedBy === ctx.member._id) await ctx.db.patch(row._id, { status: "disconnected", sealedToken: undefined, confirmHash: undefined, pendingUntil: undefined, adAccounts: [], updatedAt: Date.now() });
    return null;
  },
});

export const chooseAccount = ownerMutation({
  args: { accountId: v.string() },
  handler: async (ctx, args) => {
    const row = await currentMeta(ctx, ctx.companyId);
    if (!row || (row.status !== "connected" && row.status !== "needs_attention")) throw userError("Meta isn't connected.");
    if (!row.adAccounts.some((a) => a.id === args.accountId)) throw userError("Choose one of the ad accounts Meta listed.");
    // Another account has to prove itself. What was read from the one before stays, under its own account.
    if (row.accountId !== args.accountId) {
      await ctx.db.patch(row._id, { accountId: args.accountId, provenAt: undefined, syncedAt: undefined, syncProblem: undefined, updatedAt: Date.now() });
      if (row.status === "connected" && agentState(ctx.company).ok && (await switchedOn(ctx, ctx.companyId, "marketing.read_results"))) await ctx.scheduler.runAfter(0, internal.marketingAdCampaigns.sync, { connectionId: row._id });
    }
    return null;
  },
});

/** Stops reading from Meta and throws the access away. Results already read stay, labelled as Meta's. */
export const disconnect = ownerMutation({
  windDown: true,
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    // Every live row, however many earlier sign-ins the company has: connected, needing attention, or still signing in.
    const live = await liveMeta(ctx, ctx.companyId);
    for (const row of live) await ctx.db.patch(row._id, { ...ENDED, updatedAt: now });
    if (live.length) await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.meta_disconnected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────────

export const accessFor = internalQuery({
  args: { connectionId: v.id("marketingConnections") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    if (!row || row.status !== "connected" || !row.sealedToken) return null;
    return { companyId: row.companyId, sealedToken: row.sealedToken, expiresAt: row.tokenExpiresAt ?? null };
  },
});

export const readDone = internalMutation({
  args: { connectionId: v.id("marketingConnections"), problem: v.union(v.string(), v.null()), lost: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    if (!row || row.status === "disconnected" || row.status === "connecting") return null;
    const now = Date.now();
    await ctx.db.patch(row._id, { ...(args.problem ? { problem: args.problem.slice(0, 300) } : { problem: undefined, lastReadAt: now }), ...(args.lost ? { status: "needs_attention" as const } : {}), updatedAt: now });
    return null;
  },
});

/** Reads daily Insights and delivery status for the campaigns given, the last 30 days. GET requests only. */
export const read = internalAction({
  args: { companyId: v.id("companies"), connectionId: v.id("marketingConnections"), campaigns: v.array(v.object({ campaignId: v.id("marketingCampaigns"), externalId: v.string() })), from: v.string(), to: v.string() },
  handler: async (ctx, args): Promise<{ stored: number } | { problem: string }> => {
    const app = metaApp();
    const access = await ctx.runQuery(internal.marketingMeta.accessFor, { connectionId: args.connectionId });
    const ids = args.campaigns.map((c) => c.campaignId);
    const fail = async (problem: string, lost: boolean) => {
      await ctx.runMutation(internal.marketingMeta.readDone, { connectionId: args.connectionId, problem, lost });
      await ctx.runMutation(internal.marketingResults.readFailed, { companyId: args.companyId, source: "meta", campaignIds: ids, why: problem, lost });
      return { problem };
    };
    if (!app) return fail("Meta reading isn't set up on this deployment.", false);
    if (!access || access.companyId !== args.companyId) return { problem: "Meta isn't connected." };
    if (access.expiresAt !== null && access.expiresAt <= Date.now()) return fail("Meta's access expired. The Owner reconnects Meta to keep reading results.", true);
    const token = await unseal(access.sealedToken, binding(args.connectionId));
    if (!token) return fail("The stored Meta access can't be opened on this deployment. Reconnect Meta.", true);
    const campaigns = await ctx.runQuery(internal.marketingResults.stillReadable, { companyId: args.companyId, campaignIds: ids });
    if (!campaigns.length) return { stored: 0 };
    try {
      const externals = campaigns.map((c) => c.externalId);
      const [daily, statuses] = await Promise.all([campaignInsights(app, token, externals, args.from, args.to), campaignStatuses(app, token, externals)]);
      const byExternal = new Map(campaigns.map((c) => [c.externalId.replace(/\D/g, ""), c.campaignId]));
      const rows = daily.flatMap((row) => {
        const campaignId = byExternal.get(row.externalCampaignId);
        return campaignId ? [{ campaignId, ...row }] : [];
      });
      const shaped = [...statuses.entries()].flatMap(([external, s]) => {
        const campaignId = byExternal.get(external);
        return campaignId ? [{ campaignId, status: s.status, detail: s.detail }] : [];
      });
      const out = await ctx.runMutation(internal.marketingResults.storeReported, { companyId: args.companyId, source: "meta", rows, statuses: shaped });
      await ctx.runMutation(internal.marketingMeta.readDone, { connectionId: args.connectionId, problem: null, lost: false });
      return out;
    } catch (error) {
      if (error instanceof MetaError) {
        if (error.kind === "auth") return fail("Meta no longer accepts Selestial's access. The Owner reconnects Meta.", true);
        if (error.kind === "forbidden") return fail("Meta refused to share these results. Reading another business's ads needs Meta's App Review for ads_read; until then, enter results by hand or import a CSV.", true);
        return fail(error.message, false);
      }
      return fail("Meta could not be read just now. It will be tried again at the next read.", false);
    }
  },
});
