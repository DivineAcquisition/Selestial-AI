/**
 * Paid ads on Facebook and Instagram, carried out (docs/marketing/04-launch.md). The one file that uses the paid Meta
 * adapter (lib/marketing/metaAds.ts):
 *
 *  - Connecting: an Owner signs in with Meta's own screen naming the advertising permissions, then confirms the ad
 *    account and Page here. Kept apart from reading results and from publishing posts; none grants another. Having it
 *    makes and spends nothing.
 *  - Working: each step is claimed first (convex/marketingExecution.ts `claim`), and looked at once more right before
 *    every request that changes the ad account. Every object is made paused, and its id is written down as soon as Meta
 *    returns it. An answer that was lost is looked for by name before anything is made again.
 *  - Leads: a signed notice names a lead; its answers are fetched and given to Sales once, whatever arrives twice.
 *
 * NOT VERIFIED against a live Meta account in this build (see lib/marketing/metaAds.ts). Selestial's own switch,
 * META_PAID_ADS, is off until it is.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { noticeInApp } from "./lib/activation/notices";
import { entitledBuilders } from "./lib/builders";
import { AGENT_PROFILES } from "./lib/departments";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { readStoredFile } from "./lib/files/read";
import { appOrigin, returnOrigin } from "./lib/invitations";
import { requireWorkspace, workspaceState } from "./lib/marketing/access";
import { afterCreated, paidMetaConnection } from "./lib/marketing/execution";
import { maskedId, type Instructions, type MetaInstructions } from "./lib/marketing/instructions";
import { addDays } from "./lib/marketing/launchPlan";
import { leadFromFields, looksLikeTest } from "./lib/marketing/leads";
import { campaignInsights, exchangeCode, MetaError, metaApp, whoAndScopes, type MetaApp } from "./lib/marketing/meta";
import {
  adsAuthUrl,
  adSetParams,
  adsRedirectUri,
  campaignParams,
  cannotDeliver,
  creativeName,
  creativeParams,
  exactPlaces,
  findMade,
  LEAD_SCOPES,
  leadsOfAd,
  leadsSubscribed,
  makeAd,
  makeAdSet,
  makeCampaign,
  makeCreative,
  metaPaidRelease,
  objectName,
  paidAccount,
  paidAccounts,
  PAID_SCOPES,
  publishedForms,
  readLead,
  readMade,
  REQUIRED_PAID_SCOPES,
  sendTestLead,
  setDaily,
  setStatus,
  subscribeLeads,
  uploadImage,
  type MetaLead,
  type MetaLive,
} from "./lib/marketing/metaAds";
import { managedPages, pageToken } from "./lib/marketing/metaPages";
import { compareMeta, metaDelivery } from "./lib/marketing/readback";
import { hashToken, randomToken, seal, secretsConfigured, unseal } from "./lib/recruiter/secrets";
import { isOwner } from "./lib/roles";
import { fileInquiry } from "./lib/sales/intake";
import { enqueueRun } from "./lib/sales/runs";
import { startOfDate } from "./lib/time";
import type { Claim } from "./marketingExecution";

const { companyQuery, managerMutation, ownerMutation } = entitledBuilders({ agent: "marketing" });

const STATE_LIFE = 10 * 60 * 1000;
const PENDING_LIFE = 15 * 60 * 1000;
const LAUNCH_PATH = "/app/agents/marketing/launch";
const LEAD_ATTEMPTS = 8;
const binding = (id: Id<"marketingMetaAdsConnections">) => `marketing-meta-ads:${id}`;
const ENDED = { status: "disconnected" as const, sealedToken: undefined, stateHash: undefined, confirmHash: undefined, pendingUntil: undefined, accounts: [], accountId: undefined, pages: [], pageId: undefined, forms: [], leads: undefined };

// ── Connecting ───────────────────────────────────────────────────────────────────────────────────

type Outcome = "confirm" | "failed" | "declined" | "expired" | "no_permission";
/** Back to the same draft, with what happened. */
export function afterAds(outcome: Outcome, origin?: string | null, launchId?: string | null, confirm?: string): string {
  const pending = outcome === "confirm" && confirm ? `&pending=${encodeURIComponent(confirm)}` : "";
  return `${returnOrigin(origin) ?? appOrigin() ?? ""}${LAUNCH_PATH}${launchId ? `/${launchId}` : ""}?meta=${outcome}${pending}`;
}

async function live(ctx: MutationCtx | QueryCtx, companyId: Id<"companies">) {
  const out: Doc<"marketingMetaAdsConnections">[] = [];
  for (const status of ["connecting", "connected", "needs_attention"] as const) out.push(...(await ctx.db.query("marketingMetaAdsConnections").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status)).take(50)));
  return out;
}

export const startConnect = ownerMutation({
  fullPlan: true,
  args: { returnTo: v.optional(v.string()), launchId: v.optional(v.id("marketingLaunches")) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    if (ctx.support) throw userError("Only the Owner can connect an ad account.");
    const app = metaApp();
    const redirectUri = adsRedirectUri();
    if (metaPaidRelease() === "off" || !app || !redirectUri || !(await secretsConfigured())) throw userError("Running ads on Facebook and Instagram through Selestial isn't open yet. Your draft is saved. You can launch on Google, or use the launch package.");
    const launch = args.launchId ? await ctx.db.get(args.launchId) : null;
    if (args.launchId && launch?.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    const state = await randomToken();
    const now = Date.now();
    const origin = returnOrigin(args.returnTo);
    const connectionId = await ctx.db.insert("marketingMetaAdsConnections", { companyId: ctx.companyId, status: "connecting", stateHash: await hashToken(state), stateExpiresAt: now + STATE_LIFE, ...(origin ? { returnOrigin: origin } : {}), ...(launch ? { launchId: launch._id } : {}), scopes: [], accounts: [], pages: [], forms: [], connectedBy: ctx.member._id, createdAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(STATE_LIFE, internal.marketingMetaAds.expire, { connectionId, pendingOnly: false });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.meta_ads_connect_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return { url: adsAuthUrl(app, { redirectUri, state }), asks: [...PAID_SCOPES] };
  },
});

export const takeState = internalMutation({
  args: { stateHash: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("marketingMetaAdsConnections").withIndex("by_state", (q) => q.eq("stateHash", args.stateHash)).first();
    if (!row) return { kind: "unknown" as const };
    await ctx.db.patch(row._id, { stateHash: undefined, updatedAt: Date.now() });
    const back = { returnOrigin: row.returnOrigin ?? null, launchId: row.launchId ?? null };
    if (row.status !== "connecting" || (row.stateExpiresAt ?? 0) <= Date.now()) return { kind: "expired" as const, ...back };
    const member = row.connectedBy ? await ctx.db.get(row.connectedBy) : null;
    if (!member || member.companyId !== row.companyId || member.status !== "active" || member.role !== "owner") return { kind: "expired" as const, ...back };
    return { kind: "ok" as const, connectionId: row._id, ...back };
  },
});

export const holdPending = internalMutation({
  args: { connectionId: v.id("marketingMetaAdsConnections"), sealedToken: v.string(), expiresAt: v.union(v.number(), v.null()), scopes: v.array(v.string()), person: v.object({ id: v.string(), name: v.string() }), accounts: v.array(v.object({ id: v.string(), name: v.string() })), pages: v.array(v.object({ id: v.string(), name: v.string(), instagramId: v.optional(v.string()), instagramName: v.optional(v.string()) })), confirmHash: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    if (!row || row.status !== "connecting" || row.confirmHash) return false;
    await ctx.db.patch(row._id, { sealedToken: args.sealedToken, ...(args.expiresAt ? { tokenExpiresAt: args.expiresAt } : {}), scopes: args.scopes.slice(0, 20), metaUser: args.person, accounts: args.accounts.slice(0, 50), pages: args.pages.slice(0, 50), confirmHash: args.confirmHash, pendingUntil: Date.now() + PENDING_LIFE, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(PENDING_LIFE, internal.marketingMetaAds.expire, { connectionId: row._id, pendingOnly: true });
    return true;
  },
});

export const expire = internalMutation({
  args: { connectionId: v.id("marketingMetaAdsConnections"), pendingOnly: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    if (row && row.status === "connecting" && (args.pendingOnly || !row.confirmHash)) await ctx.db.patch(row._id, { ...ENDED, updatedAt: Date.now() });
    return null;
  },
});

/** The browser back from Meta. Nothing is connected here: the signed-in Owner who started confirms it in the app. */
export const callback = internalAction({
  args: { state: v.union(v.string(), v.null()), code: v.union(v.string(), v.null()), error: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<string> => {
    if (!args.state || args.state.length > 200) return afterAds("failed");
    const taken = await ctx.runMutation(internal.marketingMetaAds.takeState, { stateHash: await hashToken(args.state) });
    if (taken.kind === "unknown") return afterAds("expired");
    const back = (outcome: Outcome, confirm?: string) => afterAds(outcome, taken.returnOrigin, taken.launchId, confirm);
    if (taken.kind !== "ok") return back("expired");
    const app = metaApp();
    const redirectUri = adsRedirectUri();
    if (args.error || !args.code || !app || !redirectUri || metaPaidRelease() === "off") return back(args.error === "access_denied" ? "declined" : "failed");
    try {
      const { token, expiresAt } = await exchangeCode(app, args.code, redirectUri);
      const who = await whoAndScopes(app, token);
      if (!REQUIRED_PAID_SCOPES.every((scope) => who.granted.includes(scope))) return back("no_permission");
      const [accounts, pages] = [await paidAccounts(app, token), await managedPages(app, token)];
      const sealed = await seal(token, binding(taken.connectionId));
      if (!sealed) return back("failed");
      const confirm = await randomToken();
      const held = await ctx.runMutation(internal.marketingMetaAds.holdPending, { connectionId: taken.connectionId, sealedToken: sealed, expiresAt, scopes: who.granted.filter((s) => (PAID_SCOPES as readonly string[]).includes(s)), person: { id: who.id, name: who.name }, accounts, pages, confirmHash: await hashToken(confirm) });
      return held ? back("confirm", confirm) : back("expired");
    } catch {
      return back("failed");
    }
  },
});

async function pendingFor(ctx: QueryCtx | MutationCtx, token: string) {
  if (!token || token.length > 200) return null;
  const hash = await hashToken(token);
  return ctx.db.query("marketingMetaAdsConnections").withIndex("by_confirm", (q) => q.eq("confirmHash", hash)).first();
}

export const pending = companyQuery({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const row = await pendingFor(ctx, args.token);
    if (!row || row.companyId !== ctx.companyId || row.connectedBy !== ctx.member._id || row.status !== "connecting" || (row.pendingUntil ?? 0) <= Date.now()) return null;
    return { person: row.metaUser?.name ?? "", accounts: row.accounts.map((a) => ({ id: a.id, name: a.name, masked: maskedId(a.id) })), pages: row.pages.map((p) => ({ id: p.id, name: p.name, instagram: p.instagramName ?? null })), leadForms: LEAD_SCOPES.every((s) => row.scopes.includes(s)) };
  },
});

/** The Owner who started confirms the ad account and the Page. It authorizes no campaign and no spending. */
export const confirmConnect = ownerMutation({
  fullPlan: true,
  args: { token: v.string(), accountId: v.string(), pageId: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await pendingFor(ctx, args.token);
    if (!row || row.companyId !== ctx.companyId || row.status !== "connecting") throw userError("That Meta sign-in isn't waiting any more, so nothing was connected. Please start again.");
    if (ctx.support || row.connectedBy !== ctx.member._id) throw userError("Only the Owner who started can finish connecting. Nothing was connected.");
    if ((row.pendingUntil ?? 0) <= Date.now()) throw userError("That Meta sign-in waited too long, so nothing was connected. Please start again.");
    const account = row.accounts.find((a) => a.id === args.accountId);
    const page = row.pages.find((p) => p.id === args.pageId);
    if (!account || !page) throw userError("Choose the ad account and the Page from the ones Meta listed.");
    const now = Date.now();
    for (const old of await live(ctx, ctx.companyId)) if (old._id !== row._id) await ctx.db.patch(old._id, { ...ENDED, updatedAt: now });
    await ctx.db.patch(row._id, { status: "connected", accountId: account.id, pageId: page.id, confirmHash: undefined, pendingUntil: undefined, problem: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.meta_ads_connected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { scopes: row.scopes.join(",") } });
    await ctx.scheduler.runAfter(0, internal.marketingMetaAds.refresh, { companyId: ctx.companyId });
    return { connected: true, account: account.name || maskedId(account.id), page: page.name };
  },
});

/** Changes the usual Page or ad account, among the ones Meta listed. Campaigns already made stay where they are. */
export const choose = ownerMutation({
  args: { accountId: v.optional(v.string()), pageId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await paidMetaConnection(ctx, ctx.companyId);
    if (!row) throw userError("Meta isn't connected for running ads.");
    if (args.accountId && !row.accounts.some((a) => a.id === args.accountId)) throw userError("Choose one of the ad accounts Meta listed.");
    if (args.pageId && !row.pages.some((p) => p.id === args.pageId)) throw userError("Choose one of the Pages Meta listed.");
    await ctx.db.patch(row._id, { ...(args.accountId ? { accountId: args.accountId } : {}), ...(args.pageId ? { pageId: args.pageId, ...(args.pageId !== row.pageId ? { leads: undefined } : {}) } : {}), updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.marketingMetaAds.refresh, { companyId: ctx.companyId });
    return null;
  },
});

/**
 * Throws the access away. That stops nothing in Meta, so it is refused while an ad Selestial runs there is on or its
 * pause isn't confirmed: afterwards Selestial could neither see it nor pause it.
 */
export const disconnect = ownerMutation({
  windDown: true,
  args: { leaveRunning: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const launched = await ctx.db.query("marketingCampaigns").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "launched")).take(200);
    const on = launched.filter((c) => c.execution?.platform === "meta" && c.execution.state === "active");
    if (on.length && !args.leaveRunning) throw userError(`${on.length === 1 ? `"${on[0].name}" is` : `${on.length} ads are`} still on in Meta. Disconnecting doesn't stop ${on.length === 1 ? "it" : "them"}, and Selestial couldn't pause ${on.length === 1 ? "it" : "them"} afterwards. Stop advertising first.`);
    const now = Date.now();
    const rows = await live(ctx, ctx.companyId);
    for (const row of rows) await ctx.db.patch(row._id, { ...ENDED, updatedAt: now });
    if (rows.length) await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.meta_ads_disconnected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { leftRunning: on.length } });
    return { leftRunning: on.length };
  },
});

/** The connection, for the launch screens. Never the token; account ids only by their last digits. */
export const connection = companyQuery({
  args: {},
  handler: async (ctx) => {
    const row = (await live(ctx, ctx.companyId)).filter((r) => r.status !== "connecting").sort((a, b) => b._creationTime - a._creationTime)[0] ?? null;
    return {
      release: metaPaidRelease(),
      available: metaPaidRelease() !== "off" && Boolean(metaApp() && adsRedirectUri()),
      canConnect: isOwner(ctx.role) && !ctx.support && workspaceState(ctx.company).ok,
      status: row?.status ?? ("not_connected" as const),
      person: row?.metaUser?.name ?? null,
      accountId: row?.accountId ?? null,
      accounts: (row?.accounts ?? []).map((a) => ({ id: a.id, name: a.name, masked: maskedId(a.id) })),
      pageId: row?.pageId ?? null,
      pages: (row?.pages ?? []).map((p) => ({ id: p.id, name: p.name, instagramId: p.instagramId ?? null, instagram: p.instagramName ?? null })),
      forms: (row?.forms ?? []).filter((f) => f.pageId === row?.pageId).map((f) => ({ id: f.id, name: f.name })),
      leadForms: LEAD_SCOPES.every((s) => row?.scopes.includes(s)),
      leads: row?.leads ? { subscribed: row.leads.subscribed, testSentAt: row.leads.testSentAt ?? null, testArrivedAt: row.leads.testArrivedAt ?? null } : null,
      problem: row?.problem ?? null,
    };
  },
});

// ── The company's access, opened only in an action ───────────────────────────────────────────────

export const access = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const rows = (await live(ctx, args.companyId)).filter((r) => r.status !== "connecting" && r.sealedToken);
    const row = rows.sort((a, b) => b._creationTime - a._creationTime)[0];
    return row ? { connectionId: row._id, sealedToken: row.sealedToken!, accountId: row.accountId ?? null, pageId: row.pageId ?? null, scopes: row.scopes, status: row.status } : null;
  },
});

async function open(ctx: ActionCtx, companyId: Id<"companies">) {
  const app = metaApp();
  const held = await ctx.runQuery(internal.marketingMetaAds.access, { companyId });
  const token = app && held ? await unseal(held.sealedToken, binding(held.connectionId)) : null;
  return app && held && token ? { app, token, ...held } : null;
}

/** Meta no longer accepts the access: said, kept (a pause may still be asked for with it), and the Owner told once. */
export const accessLost = internalMutation({
  args: { companyId: v.id("companies"), problem: v.string() },
  handler: async (ctx, args) => {
    const row = await paidMetaConnection(ctx, args.companyId);
    if (!row) return null;
    await ctx.db.patch(row._id, { status: "needs_attention", problem: args.problem.slice(0, 300), updatedAt: Date.now() });
    const on = (await ctx.db.query("marketingCampaigns").withIndex("by_company_state", (q) => q.eq("companyId", args.companyId).eq("state", "launched")).take(200)).filter((c) => c.execution?.platform === "meta" && c.execution.state === "active");
    await noticeInApp(ctx, { companyId: args.companyId, kind: "needs_connection", agent: "marketing", headline: "Connect Meta again", summary: on.length ? `Selestial lost access to your Meta ad account. ${on.length} ad${on.length === 1 ? "" : "s"} may still be showing and spending. Connect again, or pause ${on.length === 1 ? "it" : "them"} in Ads Manager.` : "Selestial lost access to your Meta ad account. No ad Selestial runs there is on.", target: { table: "companies", id: args.companyId, label: "Open Launch ads", href: LAUNCH_PATH }, key: `meta-ads-lost:${row._id}` });
    return null;
  },
});

export const refreshed = internalMutation({
  args: { companyId: v.id("companies"), pageId: v.optional(v.string()), forms: v.optional(v.array(v.object({ id: v.string(), name: v.string() }))), subscribed: v.optional(v.boolean()), test: v.optional(v.object({ leadId: v.string(), formId: v.string() })) },
  handler: async (ctx, args) => {
    const row = await paidMetaConnection(ctx, args.companyId);
    if (!row) return null;
    const now = Date.now();
    const same = row.leads?.pageId === args.pageId ? row.leads : undefined;
    await ctx.db.patch(row._id, {
      ...(args.forms && args.pageId ? { forms: [...row.forms.filter((f) => f.pageId !== args.pageId), ...args.forms.slice(0, 50).map((f) => ({ ...f, pageId: args.pageId! }))] } : {}),
      ...(args.pageId && args.subscribed !== undefined ? { leads: { ...(same ?? {}), pageId: args.pageId, subscribed: args.subscribed, checkedAt: now, ...(args.test ? { formId: args.test.formId, testLeadId: args.test.leadId, testSentAt: now, testArrivedAt: undefined } : {}) } } : {}),
      updatedAt: now,
    });
    // The test may have come back before this was written down.
    if (args.test) await noteTest(ctx, args.companyId, args.test.leadId);
    return null;
  },
});

/** Reads what the launch checks need: the ad account's standing, the Page's forms and whether its leads arrive here. */
export const refresh = internalAction({
  args: { companyId: v.id("companies"), accountId: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const a = await open(ctx, args.companyId);
    if (!a) return null;
    const accountId = args.accountId ?? a.accountId;
    try {
      if (accountId) await noteAccount(ctx, args.companyId, accountId, await paidAccount(a.app, a.token, accountId));
      if (a.pageId && LEAD_SCOPES.every((s) => a.scopes.includes(s))) {
        const page = await pageToken(a.app, a.token, a.pageId);
        const [forms, subscribed] = await Promise.all([publishedForms(a.app, page, a.pageId), leadsSubscribed(a.app, page, a.pageId)]);
        await ctx.runMutation(internal.marketingMetaAds.refreshed, { companyId: args.companyId, pageId: a.pageId, forms, subscribed });
      }
    } catch (error) {
      if (error instanceof MetaError && error.kind === "auth") await ctx.runMutation(internal.marketingMetaAds.accessLost, { companyId: args.companyId, problem: error.message });
      else if (accountId) await ctx.runMutation(internal.marketingExecution.accountChecked, { companyId: args.companyId, platform: "meta", accountId, standing: "unknown", billing: "unknown", problem: error instanceof MetaError ? error.message : "Meta couldn't be read." });
    }
    return null;
  },
});
const noteAccount = (ctx: ActionCtx, companyId: Id<"companies">, accountId: string, facts: Awaited<ReturnType<typeof paidAccount>>) =>
  ctx.runMutation(internal.marketingExecution.accountChecked, { companyId, platform: "meta", accountId, name: facts.name, ...(facts.currency ? { currency: facts.currency } : {}), ...(facts.timezone ? { timezone: facts.timezone } : {}), standing: facts.standing, billing: facts.billing, ...(facts.detail ? { detail: facts.detail } : {}) });

/**
 * Checks that leads from one instant form really arrive: Meta is asked to send them here, and to send its own test
 * lead. Only that lead coming back proves it. It never reaches Sales, and nobody is contacted.
 */
export const testLeadPath = managerMutation({
  fullPlan: true,
  args: { formId: v.string() },
  handler: async (ctx, args) => {
    const row = await paidMetaConnection(ctx, ctx.companyId);
    if (!row || !row.forms.some((f) => f.id === args.formId)) throw userError("Choose one of your published instant forms first.");
    if (!LEAD_SCOPES.every((s) => row.scopes.includes(s))) throw userError("Meta didn't grant access to leads. Connect Meta again and leave every permission on.");
    await ctx.scheduler.runAfter(0, internal.marketingMetaAds.sendTest, { companyId: ctx.companyId, formId: args.formId });
    return null;
  },
});
export const sendTest = internalAction({
  args: { companyId: v.id("companies"), formId: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const a = await open(ctx, args.companyId);
    if (!a?.pageId) return null;
    try {
      const page = await pageToken(a.app, a.token, a.pageId);
      if (!(await leadsSubscribed(a.app, page, a.pageId))) await subscribeLeads(a.app, page, a.pageId);
      const subscribed = await leadsSubscribed(a.app, page, a.pageId);
      const leadId = subscribed ? await sendTestLead(a.app, page, args.formId) : null;
      await ctx.runMutation(internal.marketingMetaAds.refreshed, { companyId: args.companyId, pageId: a.pageId, subscribed, ...(leadId ? { test: { leadId, formId: args.formId } } : {}) });
    } catch (error) {
      if (error instanceof MetaError && error.kind === "auth") await ctx.runMutation(internal.marketingMetaAds.accessLost, { companyId: args.companyId, problem: error.message });
      else await ctx.runMutation(internal.marketingMetaAds.refreshed, { companyId: args.companyId, pageId: a.pageId, subscribed: false });
    }
    return null;
  },
});

// ── Working: made paused, turned on, paused, re-budgeted ─────────────────────────────────────────

/** Everything one operation needs, as written down so far. */
export const material = internalQuery({
  args: { draftId: v.id("marketingMetaDrafts") },
  handler: async (ctx, args) => {
    const draft = await ctx.db.get(args.draftId);
    if (!draft) return null;
    const plan = JSON.parse(draft.instructions) as MetaInstructions;
    const assetId = ctx.db.normalizeId("mediaAssets", plan.assetId);
    const asset = assetId ? await ctx.db.get(assetId) : null;
    const account = await ctx.db.query("marketingAdAccounts").withIndex("by_company_account", (q) => q.eq("companyId", draft.companyId).eq("platform", "meta").eq("accountId", draft.accountId)).first();
    const company = await ctx.db.get(draft.companyId);
    const replaced = draft.replaces ? await ctx.db.get(draft.replaces) : null;
    const own = asset && asset.companyId === draft.companyId && asset.archivedAt === undefined ? asset : null;
    return { draft, asset: own ? { storageId: own.storageId, kind: own.kind } : null, timezone: account?.timezone ?? company?.timezone ?? "UTC", replaced };
  },
});

/** Writes down one object as soon as Meta returned it, before anything else is asked. */
export const made = internalMutation({
  args: { draftId: v.id("marketingMetaDrafts"), image: v.optional(v.object({ assetId: v.string(), hash: v.string() })), metaCampaignId: v.optional(v.string()), metaAdSetId: v.optional(v.string()), metaCreativeId: v.optional(v.string()), metaAdId: v.optional(v.string()), places: v.optional(v.object({ zips: v.array(v.string()), cities: v.array(v.object({ key: v.string(), name: v.string() })) })), startAt: v.optional(v.number()), endAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const draft = await ctx.db.get(args.draftId);
    if (!draft) return null;
    const { draftId, image, ...ids } = args;
    await ctx.db.patch(draftId, { ...ids, ...(image ? { images: [image] } : {}), updatedAt: Date.now() });
    return null;
  },
});

export const created = internalMutation({
  args: { draftId: v.id("marketingMetaDrafts"), ok: v.boolean(), problem: v.optional(v.string()), readback: v.optional(v.object({ matches: v.boolean(), differences: v.array(v.string()), applied: v.array(v.string()) })) },
  handler: async (ctx, args) => {
    const draft = await ctx.db.get(args.draftId);
    if (!draft || draft.state !== "creating") return null;
    const now = Date.now();
    await ctx.db.patch(draft._id, { state: args.ok ? "created_paused" : "failed", ...(args.problem ? { problem: args.problem.slice(0, 500) } : {}), ...(args.readback ? { readback: { at: now, ...args.readback } } : {}), updatedAt: now });
    if (args.ok && draft.replaces) await ctx.db.patch(draft.replaces, { state: "replaced", updatedAt: now });
    await afterCreated(ctx, { campaignId: draft.campaignId, actionId: draft.actionId, draftId: draft._id, accountId: draft.accountId, platform: "meta" }, args.ok ? { created: true, externalId: draft.metaCampaignId!, adSetIds: [draft.metaAdSetId!], adIds: [draft.metaAdId!], actual: `campaign ${draft.metaCampaignId}` } : { created: false, problem: args.problem ?? "Meta didn't make it." });
    return null;
  },
});

/** An answer was lost: the step isn't done and hasn't failed. The sweep looks in the ad account before asking again. */
export const unsure = internalMutation({
  args: { actionId: v.id("marketingActions"), why: v.string() },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.actionId);
    if (step?.state === "running") await ctx.db.patch(step._id, { state: "uncertain", result: args.why.slice(0, 500), updatedAt: Date.now() });
    return null;
  },
});

class Stopped extends Error {}
type Material = NonNullable<Awaited<ReturnType<typeof materialOf>>>;
const materialOf = (ctx: ActionCtx, draftId: Id<"marketingMetaDrafts">) => ctx.runQuery(internal.marketingMetaAds.material, { draftId });

function idsOf(draft: Doc<"marketingMetaDrafts">) {
  if (!draft.metaCampaignId || !draft.metaAdSetId || !draft.metaCreativeId || !draft.metaAdId) throw new MetaError("not_found", "Part of the campaign isn't in Meta.");
  return { campaignId: draft.metaCampaignId, adSetId: draft.metaAdSetId, creativeId: draft.metaCreativeId, adId: draft.metaAdId };
}
const compare = (draft: Doc<"marketingMetaDrafts">, now: MetaLive) => compareMeta(JSON.parse(draft.instructions) as MetaInstructions, now, { startAt: draft.startAt ?? null, endAt: draft.endAt ?? null, imageHash: draft.images[0]?.hash ?? "", places: draft.places ?? { zips: [], cities: [] }, now: now.at });

async function makePaused(ctx: ActionCtx, app: MetaApp, token: string, m: Material, actionId: Id<"marketingActions">, retry: boolean) {
  const { draft } = m;
  const plan = JSON.parse(draft.instructions) as MetaInstructions;
  const key = draft.operationKey;
  const name = objectName(plan, key);
  const note = (fields: Omit<typeof internal.marketingMetaAds.made._args, "draftId">) => ctx.runMutation(internal.marketingMetaAds.made, { draftId: draft._id, ...fields });
  /** The last look before each request that adds something to the ad account. */
  const check = async () => {
    const allowed = await ctx.runMutation(internal.marketingExecution.stillAllowed, { actionId });
    if (!allowed.ok) throw new Stopped(allowed.why);
  };
  /** One object, once: the id written down, else (after a lost answer) the one with this exact name, else a new one. */
  const once = async (held: string | undefined, edge: "campaigns" | "adsets" | "adcreatives" | "ads", called: string, make: () => Promise<string>) => {
    if (held) return held;
    const found = retry ? await findMade(app, token, draft.accountId, edge, called) : null;
    if (found) return found;
    await check();
    return make();
  };
  const account = await paidAccount(app, token, draft.accountId);
  await noteAccount(ctx, draft.companyId, draft.accountId, account);
  if (account.standing === "blocked") throw new MetaError("invalid", account.detail ?? "This ad account can't run ads.");
  if (account.currency && account.currency !== "USD") throw new MetaError("invalid", `This account uses ${account.currency}. Selestial plans budgets in US dollars for now.`);
  if (plan.budget.kind === "daily" && account.minDailyCents !== null && plan.budget.dailyCents < account.minDailyCents) throw new MetaError("invalid", `This ad account needs at least $${(account.minDailyCents / 100).toFixed(2)} a day.`);
  const looked = draft.places ? { places: draft.places, missing: [] } : await exactPlaces(app, token, plan);
  // Never made with fewer or wider places than were approved.
  if (looked.missing.length) throw new MetaError("invalid", looked.missing.slice(0, 5).map((p) => p.why).join(" "));
  const timezone = account.timezone ?? m.timezone;
  const first = plan.startOn ? startOfDate(plan.startOn, timezone) : null;
  const startAt = first !== null && first > Date.now() ? first : null;
  const endAt = plan.endOn ? startOfDate(addDays(plan.endOn, 1), timezone) - 1000 : null;
  await note({ places: looked.places, ...(startAt !== null ? { startAt } : {}), ...(endAt !== null ? { endAt } : {}) });
  let hash = draft.images.find((i) => i.assetId === plan.assetId)?.hash;
  if (!hash) {
    if (!m.asset) throw new MetaError("invalid", "The photo is no longer in Creative Studio.");
    if (m.asset.kind === "video") throw new MetaError("invalid", "Selestial makes Meta ads from photos for now. Choose a photo.");
    const file = await readStoredFile(ctx, m.asset.storageId);
    if (!file.ok) throw new MetaError("invalid", file.gate === "missing" ? "The photo is no longer stored." : file.words);
    const bytes = new Uint8Array(await file.blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    await check();
    // The same picture twice is one picture to Meta: it is known by its contents.
    hash = await uploadImage(app, token, draft.accountId, btoa(binary));
    await note({ image: { assetId: plan.assetId, hash } });
  }
  const campaignId = await once(draft.metaCampaignId, "campaigns", name, () => makeCampaign(app, token, draft.accountId, campaignParams(plan, key)));
  await note({ metaCampaignId: campaignId });
  const adSetId = await once(draft.metaAdSetId, "adsets", name, () => makeAdSet(app, token, draft.accountId, adSetParams(plan, key, { campaignId, places: looked.places, startAt, endAt })));
  await note({ metaAdSetId: adSetId });
  const creativeId = await once(draft.metaCreativeId, "adcreatives", creativeName(plan, key), () => makeCreative(app, token, draft.accountId, creativeParams(plan, key, hash)));
  await note({ metaCreativeId: creativeId });
  const adId = await once(draft.metaAdId, "ads", name, () => makeAd(app, token, draft.accountId, { name, adSetId, creativeId }));
  await note({ metaAdId: adId });
  const seen = await readMade(app, token, { campaignId, adSetId, adId, creativeId }, Date.now());
  const readback = compare((await materialOf(ctx, draft._id))!.draft, seen);
  if (!cannotDeliver(seen)) {
    readback.matches = false;
    readback.differences.unshift("It isn't paused in Meta.");
  }
  // The one it takes the place of never ran and is paused: put away only once this one exists.
  const old = m.replaced;
  if (old?.metaCampaignId && old.metaCampaignId !== campaignId) {
    const whole = Boolean(old.metaAdSetId && old.metaAdId && old.metaCreativeId);
    const was = whole ? await readMade(app, token, idsOf(old), Date.now()).catch(() => null) : null;
    if (!whole || (was && cannotDeliver(was))) await setStatus(app, token, old.metaCampaignId, "ARCHIVED");
  }
  await ctx.runMutation(internal.marketingMetaAds.created, { draftId: draft._id, ok: true, readback });
}

/** One step on a Meta campaign. Claimed first; asked again only after looking at what the last try left. */
export const run = internalAction({
  args: { actionId: v.id("marketingActions") },
  handler: async (ctx, args): Promise<null> => {
    const claimed: Claim = await ctx.runMutation(internal.marketingExecution.claim, { actionId: args.actionId, part: "meta_ads" });
    if (!claimed.ok || claimed.kind !== "meta_ads") return null;
    const { actionId } = args;
    const creating = claimed.step === "create_paused";
    const m = await materialOf(ctx, claimed.draftId);
    const result = (fields: Omit<typeof internal.marketingExecution.adsResult._args, "actionId">) => ctx.runMutation(internal.marketingExecution.adsResult, { actionId, ...fields });
    const fail = async (why: string) => {
      if (creating) await ctx.runMutation(internal.marketingMetaAds.created, { draftId: claimed.draftId, ok: false, problem: `Not created: ${why}` });
      else await result({ ok: false, detail: why });
      return null;
    };
    const app = metaApp();
    const token = app ? await unseal(claimed.sealedToken, binding(claimed.connectionId)) : null;
    if (!app || !token || !m) return fail(app ? "The stored Meta access can't be opened. Connect Meta again." : "Meta isn't set up on this deployment.");
    try {
      if (creating) {
        await makePaused(ctx, app, token, m, actionId, claimed.retry);
        return null;
      }
      const ids = idsOf(m.draft);
      const now = await readMade(app, token, ids, Date.now());
      const check = async () => {
        const allowed = await ctx.runMutation(internal.marketingExecution.stillAllowed, { actionId });
        if (!allowed.ok) throw new Stopped(allowed.why);
      };
      if (claimed.step === "pause") {
        if (now.campaign.status !== "PAUSED") await setStatus(app, token, ids.campaignId, "PAUSED");
        const after = now.campaign.status === "PAUSED" ? now : await readMade(app, token, ids, Date.now());
        // Accepted isn't done: only Meta saying it is paused counts.
        if (after.campaign.status !== "PAUSED") throw new MetaError("server", "Meta hasn't confirmed the campaign is paused.");
        await result({ ok: true, detail: "Meta confirmed the campaign is paused.", status: "PAUSED" });
        return null;
      }
      const status = now.campaign.status === "ACTIVE" ? "ENABLED" : "PAUSED";
      if (claimed.step === "adjust_budget") {
        if (now.adSet.dailyCents !== claimed.dailyCents) {
          await check();
          await setDaily(app, token, ids.adSetId, claimed.dailyCents);
          if ((await readMade(app, token, ids, Date.now())).adSet.dailyCents !== claimed.dailyCents) throw new MetaError("server", "Meta hasn't confirmed the new budget.");
        }
        await result({ ok: true, detail: `Meta confirmed the daily budget is $${(claimed.dailyCents / 100).toFixed(2)}.`, status, dailyCents: claimed.dailyCents });
        return null;
      }
      if (now.campaign.status !== "ACTIVE" || now.adSet.status !== "ACTIVE" || now.ad.status !== "ACTIVE") {
        const readback = compare(m.draft, now);
        if (!readback.matches) {
          await result({ ok: false, detail: `Not turned on: what is in Meta isn't what was approved. ${readback.differences.slice(0, 3).join(" ")} It stays paused.`, differences: readback.differences });
          return null;
        }
        if (now.ad.effective === "DISAPPROVED") return await fail("Not turned on: Meta didn't approve the ad. It stays paused.");
        // The campaign is the last switch: until it is on, nothing inside it can show.
        for (const [id, state] of [[ids.adId, now.ad.status], [ids.adSetId, now.adSet.status], [ids.campaignId, now.campaign.status]] as const) {
          if (state === "ACTIVE") continue;
          await check();
          await setStatus(app, token, id, "ACTIVE");
        }
        const after = await readMade(app, token, ids, Date.now());
        if (after.campaign.status !== "ACTIVE") throw new MetaError("server", "Meta hasn't confirmed the campaign is on.");
      }
      await result({ ok: true, detail: `Meta confirmed the campaign is on${(JSON.parse(m.draft.instructions) as Instructions).budget.kind === "daily" ? ` at $${(claimed.dailyCents / 100).toFixed(2)} a day` : ""}. Meta reviews the ad before it shows.`, status: "ENABLED", dailyCents: claimed.dailyCents });
    } catch (error) {
      if (error instanceof Stopped) return fail(error.message);
      const known = error instanceof MetaError ? error : null;
      if (!known || known.retryable) {
        await ctx.runMutation(internal.marketingMetaAds.unsure, { actionId, why: known?.message ?? "Meta's answer was lost, so it isn't known yet whether this happened." });
        return null;
      }
      if (known.kind === "auth") await ctx.runMutation(internal.marketingMetaAds.accessLost, { companyId: m.draft.companyId, problem: known.message });
      return fail(known.message);
    }
    return null;
  },
});

/** How a campaign Selestial runs in Meta is doing: read back in full, its results by day, and its form's leads. Reads only. */
export const observe = internalAction({
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args): Promise<null> => {
    const seen = await ctx.runQuery(internal.marketingMetaAds.watching, args);
    const a = seen ? await open(ctx, seen.draft.companyId) : null;
    if (!seen || !a) return null;
    const { draft } = seen;
    try {
      const ids = idsOf(draft);
      const now = await readMade(a.app, a.token, ids, Date.now());
      const daily = await campaignInsights(a.app, a.token, [ids.campaignId], seen.from, seen.today);
      if (daily.length) await ctx.runMutation(internal.marketingResults.storeReported, { companyId: draft.companyId, source: "meta", rows: daily.map((row) => ({ campaignId: args.campaignId, ...row })), statuses: [] });
      const what = metaDelivery(now, 0);
      await ctx.runMutation(internal.marketingExecution.observed, { campaignId: args.campaignId, draftId: draft._id, ...what, running: now.campaign.status === "ACTIVE" && what.delivery !== "ended", resultsRead: true, readback: compare(draft, now), ...(now.adSet.dailyCents !== null ? { liveDailyCents: now.adSet.dailyCents } : {}) });
      const plan = JSON.parse(draft.instructions) as MetaInstructions;
      if (plan.destination.kind === "instant_form") {
        // A notice that never came: the lead is read from the ad itself, and filed once like any other.
        const page = await pageToken(a.app, a.token, plan.pageId);
        const leads = await leadsOfAd(a.app, page, ids.adId, Date.now() - 48 * 60 * 60 * 1000);
        for (const lead of leads.slice(0, 50)) await ctx.runMutation(internal.marketingMetaAds.fileLead, { companyId: draft.companyId, pageId: plan.pageId, lead, via: "read" });
      }
    } catch (error) {
      if (error instanceof MetaError && error.kind === "auth") await ctx.runMutation(internal.marketingMetaAds.accessLost, { companyId: draft.companyId, problem: error.message });
      // Anything else is tried again at the next look. What was last seen keeps the time it was seen.
    }
    return null;
  },
});

export const watching = internalQuery({
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    const campaign = await ctx.db.get(args.campaignId);
    const draft = campaign?.execution?.metaDraftId ? await ctx.db.get(campaign.execution.metaDraftId) : null;
    const company = draft ? await ctx.db.get(draft.companyId) : null;
    if (!draft || !company) return null;
    const account = await ctx.db.query("marketingAdAccounts").withIndex("by_company_account", (q) => q.eq("companyId", draft.companyId).eq("platform", "meta").eq("accountId", draft.accountId)).first();
    const day = (at: number) => new Intl.DateTimeFormat("en-CA", { timeZone: account?.timezone ?? company.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
    return { draft, today: day(Date.now()), from: day(Date.now() - 30 * 86_400_000) };
  },
});

// ── Leads ────────────────────────────────────────────────────────────────────────────────────────

/** Selestial's own test lead came back: the path from this form works. */
async function noteTest(ctx: MutationCtx, companyId: Id<"companies">, leadId: string) {
  const delivery = await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_lead", (q) => q.eq("companyId", companyId).eq("leadId", leadId)).first();
  const row = await paidMetaConnection(ctx, companyId);
  if (!delivery || row?.leads?.testLeadId !== leadId || row.leads.testArrivedAt) return;
  await ctx.db.patch(row._id, { leads: { ...row.leads, testArrivedAt: Date.now() }, updatedAt: Date.now() });
  await ctx.db.patch(delivery._id, { state: "test", updatedAt: Date.now() });
}

/**
 * Signed notices from Meta. Each is written down once per company that connected the Page; the answers are fetched
 * after. One ad belongs to one company, so when two share a Page the ad decides whose lead it is.
 */
export const leadsArrived = internalMutation({
  args: { notices: v.array(v.object({ leadId: v.string(), pageId: v.string(), formId: v.optional(v.string()), adId: v.optional(v.string()) })) },
  handler: async (ctx, args) => {
    const now = Date.now();
    for (const notice of args.notices) {
      const connected = await ctx.db.query("marketingMetaAdsConnections").withIndex("by_page", (q) => q.eq("pageId", notice.pageId).eq("status", "connected")).take(10);
      for (const row of connected) {
        const seen = await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_lead", (q) => q.eq("companyId", row.companyId).eq("leadId", notice.leadId)).first();
        if (seen) continue;
        const deliveryId = await ctx.db.insert("marketingLeadDeliveries", { companyId: row.companyId, ...notice, via: "webhook", state: "received", attempts: 0, receivedAt: now, updatedAt: now });
        await noteTest(ctx, row.companyId, notice.leadId);
        if ((await ctx.db.get(deliveryId))!.state === "received") await ctx.scheduler.runAfter(0, internal.marketingMetaAds.fetchLead, { deliveryId });
      }
    }
    return null;
  },
});

export const delivery = internalQuery({ args: { deliveryId: v.id("marketingLeadDeliveries") }, handler: async (ctx, args) => ctx.db.get(args.deliveryId) });

export const fetchLead = internalAction({
  args: { deliveryId: v.id("marketingLeadDeliveries") },
  handler: async (ctx, args): Promise<null> => {
    const row = await ctx.runQuery(internal.marketingMetaAds.delivery, args);
    if (!row || (row.state !== "received" && row.state !== "failed")) return null;
    const failed = (problem: string) => ctx.runMutation(internal.marketingMetaAds.leadFailed, { deliveryId: args.deliveryId, problem });
    const a = await open(ctx, row.companyId);
    if (!a) {
      await failed("Meta isn't connected.");
      return null;
    }
    try {
      const lead = await readLead(a.app, await pageToken(a.app, a.token, row.pageId), row.leadId);
      await ctx.runMutation(internal.marketingMetaAds.fileLead, { companyId: row.companyId, pageId: row.pageId, lead: { ...lead, adId: lead.adId ?? row.adId ?? null, formId: lead.formId ?? row.formId ?? null }, via: "webhook" });
    } catch (error) {
      if (error instanceof MetaError && error.kind === "auth") await ctx.runMutation(internal.marketingMetaAds.accessLost, { companyId: row.companyId, problem: error.message });
      await failed(error instanceof MetaError ? error.message : "Meta couldn't be reached.");
    }
    return null;
  },
});

export const leadFailed = internalMutation({
  args: { deliveryId: v.id("marketingLeadDeliveries"), problem: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.deliveryId);
    if (!row || (row.state !== "received" && row.state !== "failed")) return null;
    await ctx.db.patch(row._id, { state: "failed", attempts: row.attempts + 1, problem: args.problem.slice(0, 300), updatedAt: Date.now() });
    if (row.attempts + 1 === 3) await noticeInApp(ctx, { companyId: row.companyId, kind: "needs_information", agent: "marketing", headline: "A lead from Facebook hasn't reached Sales", summary: `Meta told Selestial about a lead, but its answers couldn't be read: ${args.problem.slice(0, 160)} It's in Meta's Leads Center.`, target: { table: "companies", id: row.companyId, label: "Open Launch ads", href: LAUNCH_PATH }, key: `meta-lead-stuck:${row.companyId}:${new Date().toISOString().slice(0, 10)}` });
    return null;
  },
});

const leadValidator = v.object({ id: v.string(), createdAt: v.union(v.number(), v.null()), adId: v.union(v.string(), v.null()), formId: v.union(v.string(), v.null()), fields: v.array(v.object({ name: v.string(), values: v.array(v.string()) })) });
const SALES_KIND = { commercial: "commercial", office: "commercial", short_term_rental: "short_term_rental" } as const;

/**
 * Gives one lead to Sales, once by Meta's own id: a repeated notice, the later read and the same lead in a file someone
 * imports all find the one inquiry. Only a lead from an ad Selestial made here is taken. Its answers are data. No
 * permission to text or email is assumed, so Sales' usual contact rules decide what may be sent.
 */
export const fileLead = internalMutation({
  args: { companyId: v.id("companies"), pageId: v.string(), lead: leadValidator, via: v.union(v.literal("webhook"), v.literal("read")) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const lead: MetaLead = args.lead;
    if (!lead.id) return null;
    let row = await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_lead", (q) => q.eq("companyId", args.companyId).eq("leadId", lead.id)).first();
    if (row && (row.state === "filed" || row.state === "test" || row.state === "unmatched")) return null;
    if (!row) row = (await ctx.db.get(await ctx.db.insert("marketingLeadDeliveries", { companyId: args.companyId, leadId: lead.id, pageId: args.pageId, ...(lead.formId ? { formId: lead.formId } : {}), ...(lead.adId ? { adId: lead.adId } : {}), via: args.via, state: "received", attempts: 0, receivedAt: now, updatedAt: now })))!;
    if (looksLikeTest(lead)) {
      await ctx.db.patch(row._id, { state: "test", updatedAt: now });
      await noteTest(ctx, args.companyId, lead.id);
      return null;
    }
    const draft = lead.adId ? await ctx.db.query("marketingMetaDrafts").withIndex("by_company_ad", (q) => q.eq("companyId", args.companyId).eq("metaAdId", lead.adId!)).first() : null;
    const campaign = draft ? await ctx.db.get(draft.campaignId) : null;
    if (!campaign) {
      await ctx.db.patch(row._id, { state: "unmatched", problem: "From an ad or form Selestial didn't make.", updatedAt: now });
      return null;
    }
    const read = leadFromFields(lead);
    if (!read.email && !read.phone) {
      await ctx.db.patch(row._id, { state: "failed", attempts: LEAD_ATTEMPTS, problem: "It has no email or phone number.", updatedAt: now });
      return null;
    }
    const company = (await ctx.db.get(args.companyId))!;
    const kind = SALES_KIND[campaign.serviceKind as keyof typeof SALES_KIND] ?? "residential";
    const inquiry = [`Asked through your Facebook or Instagram ad "${campaign.name}". No permission to text or email came with it.`, ...read.answers.map((x) => `${x.question}: ${x.answer}`), read.postalCode ? `ZIP: ${read.postalCode}` : "", read.city ? `City: ${read.city}` : ""].filter(Boolean).join("\n");
    const { opportunity, created: isNew } = await fileInquiry(ctx, company, {
      contact: { name: read.name, ...(read.email ? { email: read.email } : {}), ...(read.phone ? { phone: read.phone } : {}) },
      kind,
      source: { kind: "form", externalId: lead.id, medium: "meta_lead_form", campaign: campaign.trackingCode },
      inquiry,
      receivedAt: lead.createdAt !== null && lead.createdAt <= now ? lead.createdAt : now,
      channel: read.email ? "email" : "sms",
      facts: read.postalCode ? [{ key: "postalCode", value: read.postalCode.toUpperCase(), source: { kind: "record", ref: "meta_lead" }, status: "stated", at: now }] : [],
      // The same key a downloaded leads file uses (convex/marketingLeads.ts): the file and the notice are one inquiry.
      dedupeKey: `meta-lead:${lead.id}`,
      actor: { kind: "system" },
    });
    await ctx.db.patch(row._id, { state: "filed", campaignId: campaign._id, opportunityId: opportunity._id, problem: undefined, updatedAt: now });
    if (isNew) {
      if (AGENT_PROFILES.sales.built) await enqueueRun(ctx, opportunity, { trigger: "inquiry", key: `inquiry:${opportunity._id}` });
      await recordEvent(ctx, { companyId: args.companyId, type: "marketing.lead_received", actor: { kind: "system" }, subject: { table: "marketingCampaigns", id: campaign._id }, data: { via: args.via } });
    }
    return opportunity._id;
  },
});

/** Leads not fetched yet are tried again, further apart each time. A Meta step whose worker stopped is looked up. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const state of ["received", "failed"] as const) {
      const rows = await ctx.db.query("marketingLeadDeliveries").withIndex("by_state", (q) => q.eq("state", state).lte("updatedAt", now - 5 * 60_000)).take(100);
      for (const row of rows) if (row.attempts < LEAD_ATTEMPTS && now - row.updatedAt >= Math.min(6 * 60, 5 * 2 ** row.attempts) * 60_000) await ctx.scheduler.runAfter(0, internal.marketingMetaAds.fetchLead, { deliveryId: row._id });
    }
    const running = await ctx.db.query("marketingActions").withIndex("by_state_run", (q) => q.eq("state", "running")).take(200);
    for (const step of running) {
      if (!step.campaignId || now - step.updatedAt < 10 * 60_000) continue;
      const campaign = await ctx.db.get(step.campaignId);
      if (campaign?.execution?.platform === "meta") await ctx.db.patch(step._id, { state: "uncertain", result: "The worker stopped reporting, so it isn't known yet whether this happened.", updatedAt: now });
    }
    return null;
  },
});
