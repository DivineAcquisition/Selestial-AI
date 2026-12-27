/**
 * Meta for one company: what works, what doesn't and the one thing to do next, and the sign-in for the capabilities beyond
 * reading results (docs/marketing/04-meta-ads.md): receiving Instant Form leads, telling Meta what became of a lead, and
 * running paid campaigns. Reading results stays in convex/marketingMeta.ts and asks for `ads_read` alone; organic posts
 * stay in convex/marketingPublishing.ts. Connecting any one of them never grants another.
 *
 * The sign-in is the same careful one: a one-time value bound to the company, the Owner, the capability, the Meta app and
 * this deployment; the code exchanged on the server; the access sealed; nothing connected until the signed-in Owner who
 * started picks the asset. A failed try never touches the connection that works.
 *
 * NOT VERIFIED against a live Meta account in this build. Each permission needs Meta's App Review for other businesses.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { returnOrigin } from "./lib/invitations";
import { requireWorkspace, workspaceState } from "./lib/marketing/access";
import { currentMeta } from "./lib/marketing/connections";
import { adAccounts, dialogUrl, exchangeCode, META_SCOPES, metaApp, metaRedirectUri, whoAndScopes } from "./lib/marketing/meta";
import { capabilityState, CAPABILITY_STATE_WORDS, GRANT_ASSET, GRANT_LOGIN_CONFIG, GRANT_SCOPES, metaAddresses, partialId, REPORTING_LATE_MS, switchedOnHere, WEBHOOK_TOKEN, type CapabilityState, type GrantCapability } from "./lib/marketing/metaCapabilities";
import { datasetsFor } from "./lib/marketing/metaDataset";
import { grantBinding, lastGrant, liveGrant, type Grant } from "./lib/marketing/metaGrants";
import { canUseLeads, leadPages } from "./lib/marketing/metaLeads";
import { PUBLISH_SCOPES } from "./lib/marketing/metaPages";
import { SIMULATED_SITE } from "./lib/marketing/metaSimulator";
import { bookingPageUrl } from "./lib/marketing/records";
import { grantAssetValidator } from "./lib/marketing/schema";
import { hashToken, randomToken, seal, secretsConfigured } from "./lib/recruiter/secrets";
import { isManager, isOwner } from "./lib/roles";
import { afterMeta } from "./marketingMeta";
import { noticeInApp } from "./lib/activation/notices";
import { systemPause } from "./marketingExecution";

const { companyQuery, ownerMutation } = entitledBuilders({ agent: "marketing" });

const STATE_LIFE = 10 * 60 * 1000;
const PENDING_LIFE = 15 * 60 * 1000;
/** How long a Page's own access is kept after the Owner disconnects, to take Selestial's notices off the Page. */
const CLEANUP_LIFE = 10 * 60 * 1000;
const capabilityArg = v.union(v.literal("leads"), v.literal("conversions"), v.literal("ads"));
/** A sign-in that ends: its access thrown away. */
const ENDED = { status: "disconnected" as const, sealedToken: undefined, sealedPageToken: undefined, stateHash: undefined, confirmHash: undefined, pendingUntil: undefined, assets: [], sending: undefined };

const siteNow = () => process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "") ?? "";

/** Whether this deployment can offer a capability now, and what is missing when it can't. In words for the Owner; never a setting's value. */
export function offeredHere(capability: GrantCapability): { ok: true } | { ok: false; why: string } {
  if (!metaApp() || !metaRedirectUri()) return { ok: false, why: "Selestial's Meta app isn't set up on this deployment yet." };
  if (!switchedOnHere(capability)) return { ok: false, why: capability === "ads" ? "Selestial doesn't run Meta campaigns yet. Set them up yourself from the campaign's launch package." : capability === "leads" ? "Automatic lead delivery isn't switched on yet. Import the leads file from Meta until it is." : "Conversion feedback isn't switched on yet." };
  if (capability === "leads" && !process.env[WEBHOOK_TOKEN]?.trim()) return { ok: false, why: "Automatic lead delivery isn't finished on Selestial's side yet. Import the leads file from Meta until it is." };
  return { ok: true };
}

// ── Signing in ───────────────────────────────────────────────────────────────────────────────────

export const startConnect = ownerMutation({
  fullPlan: true,
  args: { capability: capabilityArg, returnTo: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    if (ctx.support) throw userError("Only the Owner can connect Meta.");
    const offered = offeredHere(args.capability);
    if (!offered.ok) throw userError(offered.why);
    const app = metaApp();
    const redirectUri = metaRedirectUri();
    if (!app || !redirectUri || !(await secretsConfigured())) throw userError("Connecting Meta isn't available on this deployment yet.");
    const state = await randomToken();
    const now = Date.now();
    const origin = returnOrigin(args.returnTo);
    const grantId = await ctx.db.insert("marketingMetaGrants", { companyId: ctx.companyId, capability: args.capability, status: "connecting", stateHash: await hashToken(state), stateExpiresAt: now + STATE_LIFE, ...(origin ? { returnOrigin: origin } : {}), appId: app.appId, site: siteNow(), scopes: [], assets: [], connectedBy: ctx.member._id, createdAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(STATE_LIFE, internal.marketingMetaAccess.expire, { grantId, pendingToo: false });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.meta_grant_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { capability: args.capability } });
    return { url: dialogUrl(app, { redirectUri, state, scopes: GRANT_SCOPES[args.capability], configId: process.env[GRANT_LOGIN_CONFIG[args.capability]], rerequest: true }) };
  },
});

/** Uses a state once. It must belong to a sign-in for this app on this deployment, started by someone who is still an Owner. */
export const takeState = internalMutation({
  args: { stateHash: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("marketingMetaGrants").withIndex("by_state", (q) => q.eq("stateHash", args.stateHash)).first();
    if (!row) return { kind: "unknown" as const };
    await ctx.db.patch(row._id, { stateHash: undefined, updatedAt: Date.now() });
    const back = { returnOrigin: row.returnOrigin ?? null, capability: row.capability };
    if (row.status !== "connecting" || (row.stateExpiresAt ?? 0) <= Date.now()) return { kind: "expired" as const, ...back };
    if (row.appId !== metaApp()?.appId || row.site !== siteNow()) return { kind: "expired" as const, ...back };
    const member = row.connectedBy ? await ctx.db.get(row.connectedBy) : null;
    if (!member || member.companyId !== row.companyId || member.status !== "active" || member.role !== "owner") return { kind: "expired" as const, ...back };
    return { kind: "ok" as const, grantId: row._id, ...back };
  },
});

export const holdPending = internalMutation({
  args: { grantId: v.id("marketingMetaGrants"), sealedToken: v.string(), expiresAt: v.union(v.number(), v.null()), scopes: v.array(v.string()), person: v.object({ id: v.string(), name: v.string() }), assets: v.array(grantAssetValidator), confirmHash: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.grantId);
    if (!row || row.status !== "connecting" || row.confirmHash) return false;
    await ctx.db.patch(row._id, { sealedToken: args.sealedToken, ...(args.expiresAt ? { tokenExpiresAt: args.expiresAt } : {}), scopes: args.scopes.slice(0, 20), metaUser: args.person, assets: args.assets.slice(0, 200), confirmHash: args.confirmHash, pendingUntil: Date.now() + PENDING_LIFE, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(PENDING_LIFE, internal.marketingMetaAccess.expire, { grantId: row._id, pendingToo: true });
    return true;
  },
});

/** A sign-in nobody finished ends. One Meta answered waits a little longer for the Owner. */
export const expire = internalMutation({
  args: { grantId: v.id("marketingMetaGrants"), pendingToo: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.grantId);
    if (row && row.status === "connecting" && (args.pendingToo || !row.confirmHash)) await ctx.db.patch(row._id, { ...ENDED, updatedAt: Date.now() });
    return null;
  },
});

/** The browser back from Meta, sent here by marketingMeta.callback when the state isn't a reporting sign-in. Connects nothing. */
export const callback = internalAction({
  args: { stateHash: v.string(), code: v.union(v.string(), v.null()), error: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<string> => {
    const taken = await ctx.runMutation(internal.marketingMetaAccess.takeState, { stateHash: args.stateHash });
    if (taken.kind === "unknown") return afterMeta("expired");
    const back = (outcome: Parameters<typeof afterMeta>[0], confirm?: string) => `${afterMeta(outcome, taken.returnOrigin, confirm)}&capability=${taken.capability}`;
    if (taken.kind !== "ok") return back("expired");
    const app = metaApp();
    const redirectUri = metaRedirectUri();
    if (args.error || !args.code || !app || !redirectUri) return back(args.error === "access_denied" ? "declined" : "failed");
    try {
      const { token, expiresAt } = await exchangeCode(app, args.code, redirectUri);
      const who = await whoAndScopes(app, token);
      const wanted = GRANT_SCOPES[taken.capability];
      // All of it or nothing: with a permission missing, the feature would look connected and not work.
      if (!wanted.every((scope) => who.granted.includes(scope))) return back("no_permission");
      const assets =
        taken.capability === "leads"
          ? (await leadPages(app, token)).map((p) => ({ id: p.id, name: p.name, ...(p.instagram ? { detail: `Instagram @${p.instagram}` } : {}), usable: canUseLeads(p), ...(canUseLeads(p) ? {} : { why: "You need the Ads task on this Page. A Page admin can add it in Meta Business settings." }) }))
          : taken.capability === "conversions"
            ? await datasetsFor(app, token)
            : (await adAccounts(app, token)).map((a) => ({ id: a.id, name: a.name, detail: [a.business, a.currency, a.timezone].filter(Boolean).join(" · "), usable: a.status === undefined || a.status === "active", ...(a.status && a.status !== "active" ? { why: `Meta says this ad account is ${a.status}.` } : {}), ...(a.currency ? { currency: a.currency } : {}) }));
      const sealed = await seal(token, grantBinding(taken.grantId));
      if (!sealed) return back("failed");
      const confirm = await randomToken();
      const held = await ctx.runMutation(internal.marketingMetaAccess.holdPending, { grantId: taken.grantId, sealedToken: sealed, expiresAt, scopes: who.granted.filter((s) => wanted.includes(s)), person: { id: who.id, name: who.name }, assets, confirmHash: await hashToken(confirm) });
      return held ? back("confirm", confirm) : back("expired");
    } catch {
      return back("failed");
    }
  },
});

async function pendingFor(ctx: QueryCtx | MutationCtx, token: string): Promise<Grant | null> {
  if (!token || token.length > 200) return null;
  return ctx.db.query("marketingMetaGrants").withIndex("by_confirm", (q) => q.eq("confirmHash", token)).first();
}

export const pending = companyQuery({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const row = await pendingFor(ctx, await hashToken(args.token));
    if (!row || row.companyId !== ctx.companyId || row.connectedBy !== ctx.member._id || row.status !== "connecting" || (row.pendingUntil ?? 0) <= Date.now()) return null;
    return { capability: row.capability, asset: GRANT_ASSET[row.capability], person: row.metaUser?.name ?? "", assets: row.assets };
  },
});

/** The Owner who started picks the Page, dataset or ad account. The connection before it ends, with its history kept. */
export const confirmConnect = ownerMutation({
  fullPlan: true,
  args: { token: v.string(), assetId: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await pendingFor(ctx, await hashToken(args.token));
    if (!row || row.companyId !== ctx.companyId || row.status !== "connecting") throw userError("That Meta sign-in isn't waiting any more, so nothing was connected. Please start again.");
    if (ctx.support || row.connectedBy !== ctx.member._id) throw userError("Only the Owner who started connecting Meta can finish it. Nothing was connected.");
    if ((row.pendingUntil ?? 0) <= Date.now()) throw userError("That Meta sign-in waited too long, so nothing was connected. Please start again.");
    const asset = row.assets.find((a) => a.id === args.assetId);
    if (!asset) throw userError("Choose one that Meta listed.");
    if (!asset.usable) throw userError(asset.why ?? "Meta doesn't let you use that one.");
    // Ads Selestial runs belong to the ad account they were made in: that access isn't replaced while they can spend.
    if (row.capability === "ads") {
      const before = await liveGrant(ctx, ctx.companyId, "ads");
      if (before && before.assetId !== asset.id && (await runningManaged(ctx, ctx.companyId)).length) throw userError("Selestial still runs ads in the ad account you connected before. Pause them first, then change the account.");
    }
    const now = Date.now();
    await ctx.db.patch(row._id, { status: "connected", assetId: asset.id, assetName: asset.name || asset.id, confirmHash: undefined, pendingUntil: undefined, problem: undefined, assets: [asset], ...(row.capability === "leads" ? { subscription: { state: "pending" as const, kept: [] } } : {}), updatedAt: now });
    await endOthers(ctx, ctx.companyId, row.capability, row._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.meta_grant_connected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { capability: row.capability, scopes: row.scopes.join(",") } });
    if (row.capability === "leads") await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.setUpPage, { grantId: row._id });
    return { connected: true, asset: asset.name || asset.id, capability: row.capability };
  },
});

export const cancelConnect = ownerMutation({
  windDown: true,
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const row = await pendingFor(ctx, await hashToken(args.token));
    if (row && row.companyId === ctx.companyId && row.status === "connecting" && row.connectedBy === ctx.member._id) await ctx.db.patch(row._id, { ...ENDED, updatedAt: Date.now() });
    return null;
  },
});

// ── Ending ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Ends one connection. A Page's own access is kept a few minutes more, only to take Selestial's lead notices off the Page
 * (convex/marketingLeadDelivery.ts leavePage), then thrown away whatever happened.
 */
export async function endGrant(ctx: MutationCtx, row: Grant): Promise<void> {
  const leave = row.capability === "leads" && row.sealedPageToken !== undefined && row.subscription?.state === "on";
  await ctx.db.patch(row._id, { ...ENDED, ...(leave ? { sealedPageToken: row.sealedPageToken } : {}), updatedAt: Date.now() });
  if (leave) {
    await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.leavePage, { grantId: row._id });
    await ctx.scheduler.runAfter(CLEANUP_LIFE, internal.marketingMetaAccess.forget, { grantId: row._id });
  }
}

/** The last of an ended connection's access goes, whether or not Meta answered. */
export const forget = internalMutation({
  args: { grantId: v.id("marketingMetaGrants") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.grantId);
    if (row && row.status === "disconnected") await ctx.db.patch(row._id, { sealedToken: undefined, sealedPageToken: undefined, updatedAt: Date.now() });
    return null;
  },
});

async function endOthers(ctx: MutationCtx, companyId: Id<"companies">, capability: GrantCapability, keep?: Id<"marketingMetaGrants">): Promise<number> {
  let ended = 0;
  for (const status of ["connecting", "connected", "needs_attention"] as const) {
    const rows = await ctx.db.query("marketingMetaGrants").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("capability", capability).eq("status", status)).take(50);
    for (const row of rows) {
      if (row._id === keep) continue;
      await endGrant(ctx, row);
      if (status !== "connecting") ended += 1;
    }
  }
  return ended;
}

/** Campaigns Selestial runs in Meta that are on, or that nobody could confirm are off. */
export async function runningManaged(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"marketingCampaigns">[]> {
  const launched = await ctx.db.query("marketingCampaigns").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", "launched")).take(200);
  return launched.filter((c) => c.execution?.platform === "meta" && c.execution.state === "active");
}

/**
 * Turns one capability off. Ads Selestial runs in Meta are paused first, while it still can: the connection stays until
 * Meta confirms, unless the Owner says they will stop them in Ads Manager themselves. Disconnecting is not a pause.
 */
export const disconnect = ownerMutation({
  windDown: true,
  args: { capability: capabilityArg, leaveRunning: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    if (args.capability === "ads") {
      const running = await runningManaged(ctx, ctx.companyId);
      if (running.length && !args.leaveRunning) {
        for (const campaign of running) await systemPause(ctx, campaign._id, "person", "Paused before Selestial's access to the ad account ends.", byMember(ctx));
        return { disconnected: false as const, pausing: running.map((c) => c.name) };
      }
    }
    const ended = await endOthers(ctx, ctx.companyId, args.capability);
    if (ended) await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.meta_grant_disconnected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { capability: args.capability } });
    return { disconnected: true as const, pausing: [] as string[] };
  },
});

// ── For the workers ──────────────────────────────────────────────────────────────────────────────

/** Meta stopped accepting a connection's access, or accepts it again. The words are for the Owner. */
export async function noteGrant(ctx: MutationCtx, grantId: Id<"marketingMetaGrants">, outcome: { ok: true } | { ok: false; lost: boolean; problem: string }): Promise<void> {
  const row = await ctx.db.get(grantId);
  if (!row || (row.status !== "connected" && row.status !== "needs_attention")) return;
  const now = Date.now();
  if (outcome.ok) await ctx.db.patch(row._id, { lastGoodAt: now, problem: undefined, updatedAt: now });
  else await ctx.db.patch(row._id, { problem: outcome.problem.slice(0, 300), ...(outcome.lost ? { status: "needs_attention" as const } : {}), updatedAt: now });
}

export const note = internalMutation({
  args: { grantId: v.id("marketingMetaGrants"), problem: v.union(v.string(), v.null()), lost: v.boolean() },
  handler: async (ctx, args) => {
    const before = await ctx.db.get(args.grantId);
    await noteGrant(ctx, args.grantId, args.problem === null ? { ok: true } : { ok: false, lost: args.lost, problem: args.problem });
    // Ads that are on can't be seen or paused from here any more: the Owner hears it once, with the way in.
    const on = args.lost && args.problem !== null && before?.capability === "ads" && before.status === "connected" ? await runningManaged(ctx, before.companyId) : [];
    if (on.length) await noticeInApp(ctx, { companyId: before!.companyId, kind: "needs_connection", agent: "marketing", headline: "Connect Meta again", summary: `Selestial lost access to your Meta ad account. ${on.length} ad${on.length === 1 ? "" : "s"} may still be showing and spending. Connect again, or pause ${on.length === 1 ? "it" : "them"} in Ads Manager.`, target: { table: "companies", id: before!.companyId, label: "Open Ad accounts", href: "/app/agents/marketing/results?view=connections" }, key: `meta-ads-lost:${args.grantId}:${before!.updatedAt}` });
    return null;
  },
});

/** One connection's sealed access, for the worker that uses it now. */
export const access = internalQuery({
  args: { grantId: v.id("marketingMetaGrants") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.grantId);
    if (!row || row.status !== "connected") return null;
    return { companyId: row.companyId, capability: row.capability, assetId: row.assetId ?? null, sealedToken: row.sealedToken ?? null, sealedPageToken: row.sealedPageToken ?? null, expiresAt: row.tokenExpiresAt ?? null, simulated: row.simulated ?? false, kept: row.subscription?.kept ?? [] };
  },
});

/**
 * Meta says a person removed Selestial, or asked for their data to be deleted: every Meta connection they signed in for
 * ends, in every company, with its access and their name. Leads and results already in a company's records are the
 * company's own, and are removed with the client or the company there.
 */
export const personLeft = internalMutation({
  args: { metaUserId: v.string(), erase: v.boolean() },
  handler: async (ctx, args) => {
    if (!/^\d{3,25}$/.test(args.metaUserId)) return { ended: 0 };
    const now = Date.now();
    let ended = 0;
    const gone = "The person who connected Meta removed Selestial there. The Owner connects it again to carry on.";
    const erased = args.erase ? { metaUser: undefined } : {};
    for (const row of await ctx.db.query("marketingMetaGrants").withIndex("by_meta_user", (q) => q.eq("metaUser.id", args.metaUserId)).take(500)) {
      // The token no longer works, so there is nothing left to tidy at Meta with it.
      await ctx.db.patch(row._id, { ...ENDED, ...erased, ...(row.status === "disconnected" ? {} : { problem: gone }), updatedAt: now });
      if (row.status !== "disconnected") ended += 1;
    }
    for (const row of await ctx.db.query("marketingConnections").withIndex("by_meta_user", (q) => q.eq("metaUser.id", args.metaUserId)).take(500)) {
      await ctx.db.patch(row._id, { status: "disconnected", sealedToken: undefined, confirmHash: undefined, pendingUntil: undefined, adAccounts: [], ...erased, ...(row.status === "disconnected" ? {} : { problem: gone }), updatedAt: now });
      if (row.status !== "disconnected") ended += 1;
    }
    for (const row of await ctx.db.query("marketingPublishConnections").withIndex("by_meta_user", (q) => q.eq("metaUser.id", args.metaUserId)).take(500)) {
      await ctx.db.patch(row._id, { status: "disconnected", sealedToken: undefined, confirmHash: undefined, pendingUntil: undefined, pages: [], pageId: undefined, ...erased, ...(row.status === "disconnected" ? {} : { problem: gone }), updatedAt: now });
      if (row.status !== "disconnected") ended += 1;
    }
    return { ended };
  },
});

// ── What the screens show ────────────────────────────────────────────────────────────────────────

export type NextStep = { label: string; action: "connect" | "reconnect" | "choose_forms" | "test_lead" | "open" | "none"; href?: string };
export type CapabilityView = { key: "reporting" | "leads" | "attribution" | "conversions" | "ads" | "organic"; title: string; purpose: string; state: CapabilityState; words: string; asset: { name: string; id: string | null } | null; checkedAt: number | null; dataAt: number | null; blocker: string | null; next: NextStep; person: string | null; simulated: boolean; /** The permissions Meta is asked for, by Meta's own names. */ scopes: readonly string[] };

const linkOf = (row: { status: string } | null): "none" | "connected" | "needs_attention" | "disconnected" => (!row || row.status === "connecting" ? "none" : (row.status as "connected" | "needs_attention" | "disconnected"));
const RESULTS = "/app/agents/marketing/results?view=connections";
const max = (...at: (number | null | undefined)[]) => at.reduce<number | null>((most, x) => (typeof x === "number" && (most === null || x > most) ? x : most), null);

/** Every Meta capability on its own: what it is, what proves it, what stands in the way and one next step. */
export async function capabilityViews(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, now: number): Promise<CapabilityView[]> {
  const asked: Record<CapabilityView["key"], readonly string[]> = { reporting: META_SCOPES, ...GRANT_SCOPES, attribution: [], organic: PUBLISH_SCOPES };
  const companyId = company._id;
  const app = metaApp() !== null && metaRedirectUri() !== null;
  const newest = await currentMeta(ctx, companyId);
  // A sign-in that ended before an account was chosen was never a connection.
  const reporting = newest?.status === "disconnected" && !newest.accountId ? null : newest;
  const account = reporting?.adAccounts.find((a) => a.id === reporting.accountId) ?? null;
  const pretend = reporting?.site === SIMULATED_SITE;
  const reportingState = capabilityState({ offered: app || pretend, link: linkOf(reporting), chosen: Boolean(reporting?.accountId), provenAt: reporting?.provenAt ?? reporting?.lastReadAt ?? null, lastGoodAt: max(reporting?.syncedAt, reporting?.lastReadAt), lateAfterMs: REPORTING_LATE_MS, failing: Boolean(reporting?.syncProblem || reporting?.problem) }, now);
  const out: Omit<CapabilityView, "scopes">[] = [
    {
      key: "reporting",
      title: "Ad results",
      purpose: "Spend, clicks and status from your ad account. Selestial only reads.",
      state: reportingState,
      words: CAPABILITY_STATE_WORDS[reportingState],
      asset: reporting?.accountId ? { name: account?.name || "Ad account", id: partialId(reporting.accountId) } : null,
      checkedAt: max(reporting?.syncedAt, reporting?.lastReadAt),
      dataAt: max(reporting?.syncedAt, reporting?.lastReadAt),
      blocker: reportingState === "unavailable" ? "Selestial's Meta app isn't set up on this deployment. Enter results by hand or import a file." : reportingState === "active" || reportingState === "configured" ? null : (reporting?.problem ?? reporting?.syncProblem ?? (reportingState === "awaiting_test" ? "The first read is still running." : reportingState === "delayed" ? "The last two reads didn't finish. What you see is the last good one." : null)),
      next: reportingState === "configured" || reportingState === "disconnected" ? { label: "Connect an ad account", action: "connect" } : reportingState === "revoked" ? { label: "Reconnect", action: "reconnect" } : reportingState === "active" ? { label: "Open campaigns", action: "open", href: "/app/agents/marketing/results?view=campaigns-meta" } : { label: "Read now", action: "open", href: RESULTS },
      person: reporting?.metaUser?.name ?? null,
      simulated: pretend,
    },
  ];

  const leads = await lastGrant(ctx, companyId, "leads");
  const offeredLeads = offeredHere("leads");
  const forms = leads?.assetId ? await ctx.db.query("marketingLeadForms").withIndex("by_company", (q) => q.eq("companyId", companyId).eq("pageId", leads.assetId!)).take(100) : [];
  const used = forms.filter((f) => f.state === "active" || f.state === "needs_review");
  const failed = leads ? await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", "failed")).take(50) : [];
  const lastDelivery = leads ? await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_received", (q) => q.eq("companyId", companyId)).order("desc").first() : null;
  const noticesOff = leads?.subscription?.state === "failed" || leads?.subscription?.state === "off";
  const leadsState = capabilityState({ offered: offeredLeads.ok || leads?.simulated === true, link: linkOf(leads), chosen: used.length > 0, provenAt: leads?.provenAt ?? null, lastGoodAt: leads?.lastGoodAt ?? null, lateAfterMs: null, failing: noticesOff || failed.length > 0 || Boolean(leads?.problem) }, now);
  const live = leads?.status === "connected" || leads?.status === "needs_attention";
  out.push({
    key: "leads",
    title: "Instant Form leads",
    purpose: "People who fill in your form on Facebook or Instagram, straight into Sales.",
    state: leadsState,
    words: CAPABILITY_STATE_WORDS[leadsState],
    asset: live && leads?.assetId ? { name: leads.assetName ?? "Facebook Page", id: partialId(leads.assetId) } : null,
    checkedAt: max(leads?.subscription?.checkedAt, leads?.lastGoodAt),
    dataAt: lastDelivery?.receivedAt ?? null,
    blocker: !live ? (offeredLeads.ok ? null : offeredLeads.why) : (leads?.problem ?? (noticesOff ? (leads?.subscription?.problem ?? "Meta isn't sending this Page's leads to Selestial.") : failed.length ? `${failed.length} ${failed.length === 1 ? "lead needs" : "leads need"} you.` : (leads?.formsProblem ?? (!forms.length ? "Meta listed no Instant Forms on this Page." : !used.length ? "No form is chosen yet, so leads wait." : leads?.provenAt ? null : "No lead has arrived yet. Send a test from Meta's testing tool.")))),
    next: !offeredLeads.ok && !live ? { label: "Import a leads file", action: "open", href: `${RESULTS}#import` } : leadsState === "configured" || leadsState === "disconnected" ? { label: "Connect a Page", action: "connect" } : leadsState === "revoked" ? { label: "Reconnect", action: "reconnect" } : !used.length ? { label: "Choose forms", action: "choose_forms" } : leads?.provenAt ? { label: failed.length ? "See what's stuck" : "Manage forms", action: "choose_forms" } : { label: "Send a test lead", action: "test_lead" },
    person: live ? (leads?.metaUser?.name ?? null) : null,
    simulated: leads?.simulated ?? false,
  });

  const page = await bookingPageUrl(ctx, companyId);
  const followed = (await ctx.db.query("marketingCampaigns").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", "launched")).take(60)).filter((c) => c.channel === "meta_to_booking");
  let lastVisit: number | null = null;
  for (const campaign of followed.slice(0, 20)) {
    const touch = await ctx.db.query("marketingTouches").withIndex("by_campaign", (q) => q.eq("companyId", companyId).eq("campaignId", campaign._id)).order("desc").first();
    lastVisit = max(lastVisit, touch?.at);
  }
  const attributionState: CapabilityState = !page ? "configured" : !followed.length ? "connected" : lastVisit === null ? "awaiting_test" : "active";
  out.push({
    key: "attribution",
    title: "Website bookings",
    purpose: "Bookings and walkthrough requests from an ad that goes to your Selestial page.",
    state: attributionState,
    words: CAPABILITY_STATE_WORDS[attributionState],
    asset: page ? { name: new URL(page).pathname, id: null } : null,
    checkedAt: null,
    dataAt: lastVisit,
    blocker: !page ? "You have no published booking page yet." : !followed.length ? "No campaign that goes to your booking page is followed yet." : lastVisit === null ? "Nobody has arrived through a tracked link yet. Open the link once yourself to check it." : null,
    next: !page ? { label: "Publish a booking page", action: "open", href: "/app/agents/sales/booking-forms" } : { label: followed.length ? "Get the tracked link" : "Choose a campaign", action: "open", href: "/app/agents/marketing/results?view=campaigns-meta" },
    person: null,
    simulated: false,
  });

  const conversions = await lastGrant(ctx, companyId, "conversions");
  const offeredConversions = offeredHere("conversions");
  const conversionsLive = conversions?.status === "connected" || conversions?.status === "needs_attention";
  const conversionsState = capabilityState({ offered: offeredConversions.ok || conversions?.simulated === true, link: linkOf(conversions), chosen: Boolean(conversions?.assetId) && (conversions?.provenAt === undefined || conversions.sending?.on === true), provenAt: conversions?.provenAt ?? null, lastGoodAt: conversions?.lastGoodAt ?? null, lateAfterMs: null, failing: Boolean(conversions?.problem) }, now);
  out.push({
    key: "conversions",
    title: "Tell Meta what worked",
    purpose: "Optional. Sends which leads qualified, booked and paid to your own Meta dataset, so your ads can learn.",
    state: conversionsState,
    words: CAPABILITY_STATE_WORDS[conversionsState],
    asset: conversionsLive && conversions?.assetId ? { name: conversions.assetName ?? "Dataset", id: partialId(conversions.assetId) } : null,
    checkedAt: conversions?.lastGoodAt ?? null,
    dataAt: conversions?.lastGoodAt ?? null,
    blocker: !conversionsLive ? (offeredConversions.ok ? null : offeredConversions.why) : (conversions?.problem ?? (conversionsState === "awaiting_test" ? "Send a test event before anything real goes." : conversionsState === "connected" ? "Tested. Nothing is sent until you turn it on." : null)),
    next: !offeredConversions.ok && !conversionsLive ? { label: "", action: "none" } : !conversionsLive ? { label: "Choose a dataset", action: "connect" } : conversionsState === "revoked" ? { label: "Reconnect", action: "reconnect" } : { label: conversionsState === "awaiting_test" ? "Send a test event" : "Manage", action: "open", href: "/app/agents/marketing/results?view=feedback" },
    person: conversionsLive ? (conversions?.metaUser?.name ?? null) : null,
    simulated: conversions?.simulated ?? false,
  });

  const ads = await lastGrant(ctx, companyId, "ads");
  const offeredAds = offeredHere("ads");
  const adsLive = ads?.status === "connected" || ads?.status === "needs_attention";
  const adsState = capabilityState({ offered: offeredAds.ok || ads?.simulated === true, link: linkOf(ads), chosen: Boolean(ads?.assetId), provenAt: ads?.provenAt ?? null, lastGoodAt: ads?.lastGoodAt ?? null, lateAfterMs: null, failing: Boolean(ads?.problem) }, now);
  out.push({
    key: "ads",
    title: "Run campaigns for you",
    purpose: "Optional. Creates a campaign you approved, paused. Spending needs a separate yes from the Owner.",
    state: adsState,
    words: CAPABILITY_STATE_WORDS[adsState],
    asset: adsLive && ads?.assetId ? { name: ads.assetName ?? "Ad account", id: partialId(ads.assetId) } : null,
    checkedAt: ads?.lastGoodAt ?? null,
    dataAt: null,
    blocker: !adsLive ? (offeredAds.ok ? null : offeredAds.why) : (ads?.problem ?? (ads?.provenAt ? null : "Create one approved campaign, paused, to prove it.")),
    next: !offeredAds.ok && !adsLive ? { label: "Open launch packages", action: "open", href: "/app/agents/marketing/campaigns" } : !adsLive ? { label: "Connect an ad account", action: "connect" } : adsState === "revoked" ? { label: "Reconnect", action: "reconnect" } : { label: "Open campaigns", action: "open", href: "/app/agents/marketing/campaigns" },
    person: adsLive ? (ads?.metaUser?.name ?? null) : null,
    simulated: ads?.simulated ?? false,
  });

  const organic = (await ctx.db.query("marketingPublishConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).order("desc").take(20)).find((r) => r.status !== "connecting" && r.pageId) ?? null;
  const organicPage = organic?.pages.find((p) => p.id === organic.pageId) ?? null;
  const posted = organic ? ((await ctx.db.query("marketingActions").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", "done")).order("desc").take(50)).find((a) => a.kind === "publish_post" && a.targets?.some((t) => t !== "google_business"))?.doneAt ?? null) : null;
  const organicState = capabilityState({ offered: app, link: linkOf(organic), chosen: Boolean(organicPage) || linkOf(organic) !== "connected", provenAt: posted, lastGoodAt: posted, lateAfterMs: null, failing: Boolean(organic?.problem) }, now);
  out.push({
    key: "organic",
    title: "Posts on your Page",
    purpose: "Posts you approved, on your Facebook Page and Instagram. No ads, no spending.",
    state: organicState,
    words: CAPABILITY_STATE_WORDS[organicState],
    asset: organicPage ? { name: organicPage.name, id: partialId(organicPage.id) } : null,
    checkedAt: posted,
    dataAt: posted,
    blocker: organicState === "unavailable" ? "Selestial's Meta app isn't set up on this deployment." : (organic?.status === "connected" || organic?.status === "needs_attention" ? (organic.problem ?? null) : null),
    next: { label: organicPage ? "Open posts" : "Connect in Creative Studio", action: "open", href: "/app/agents/marketing/content-creative?view=publishing" },
    person: organicPage ? (organic?.metaUser?.name ?? null) : null,
    simulated: false,
  });
  return out.map((view) => ({ ...view, scopes: asked[view.key] }));
}

export const overview = companyQuery({
  args: {},
  handler: async (ctx) => ({
    capabilities: await capabilityViews(ctx, ctx.company, Date.now()),
    canConnect: isOwner(ctx.role) && !ctx.support && workspaceState(ctx.company).ok,
    canManage: isManager(ctx.role) && workspaceState(ctx.company).ok,
    addressesReady: metaAddresses() !== null,
  }),
});
