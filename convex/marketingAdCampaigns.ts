/**
 * The connected Meta ad account as it already is (docs/marketing/04-meta-ads.md, "Campaigns"): which campaigns exist, what
 * they reported by day, and which of them the company follows here. Following one makes a record in Selestial that its leads,
 * bookings and payments are counted under. It changes nothing in Meta: every call is a read with `ads_read`, through the
 * same reader as Results (lib/marketing/meta.ts), and a followed campaign can't be edited, paused or budgeted from here.
 *
 * What Meta counted and what the company's records show stay in separate columns. Money is what was collected
 * (lib/marketing/outcomes.ts), and a figure that can't be worked out is missing, never zero.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { agentState, requireAgent, requireWorkspace, switchedOn, workspaceState } from "./lib/marketing/access";
import { currentMeta } from "./lib/marketing/connections";
import { SIMULATED_SITE } from "./lib/marketing/metaSimulator";
import { capacityFor } from "./lib/marketing/execution";
import { dailyRows } from "./lib/marketing/funnel";
import { taggedUrl } from "./lib/marketing/launch";
import { accountCampaigns, accountInsights, INSIGHT_LEVELS, MetaError } from "./lib/marketing/meta";
import { appFor, fetcherFor } from "./lib/marketing/metaGrants";
import { COMPANY_CURRENCY, DEFINITIONS, economics, outcomesOf, readPeople, signals, type Spend } from "./lib/marketing/outcomes";
import { bookingPageUrl, campaignsLaunchedAs, cleanAlias, newTrackingCode, setupOf } from "./lib/marketing/records";
import { CHANNEL_WORDS, PLATFORM_STATUS_WORDS, PLATFORM_STATUSES } from "./lib/marketing/spec";
import { unseal } from "./lib/recruiter/secrets";
import { isManager } from "./lib/roles";
import { literals } from "./lib/statuses";

const { companyQuery, managerMutation } = entitledBuilders({ agent: "marketing" });

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const READ_DAYS = 30;
const SYNC_WINDOW = 15 * MINUTE;
/** Ad-level days are read a week at a time: Meta refuses a request that asks for too much at once. */
const CHUNK_DAYS = 7;
const CHANNEL = v.union(v.literal("meta_lead_form"), v.literal("meta_to_booking"));

const dayIn = (at: number, timezone: string | undefined) => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
};
const shift = (day: string, by: number) => new Date(Date.parse(`${day}T12:00:00Z`) + by * DAY).toISOString().slice(0, 10);

// ── Reading the account ──────────────────────────────────────────────────────────────────────────

export const syncClaim = internalMutation({
  args: { connectionId: v.id("marketingConnections") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    const company = row ? await ctx.db.get(row.companyId) : null;
    if (!row || !company || row.status !== "connected" || !row.sealedToken || !row.accountId || !agentState(company).ok) return null;
    await ctx.db.patch(row._id, { syncQueuedAt: Date.now() });
    const account = row.adAccounts.find((a) => a.id === row.accountId);
    return { companyId: row.companyId, accountId: row.accountId, sealedToken: row.sealedToken, expiresAt: row.tokenExpiresAt ?? null, timezone: account?.timezone ?? company.timezone, currency: account?.currency ?? "", simulated: row.site === SIMULATED_SITE };
  },
});

/** Campaigns first, then each level's days. What was read is kept even when a later step fails, and the failure is said. */
export const sync = internalAction({
  args: { connectionId: v.id("marketingConnections") },
  handler: async (ctx, args): Promise<{ campaigns: number; rows: number; problem: string | null }> => {
    const claim = await ctx.runMutation(internal.marketingAdCampaigns.syncClaim, { connectionId: args.connectionId });
    if (!claim) return { campaigns: 0, rows: 0, problem: null };
    const app = appFor(claim);
    const done = (problem: string | null, lost: boolean, proven: boolean) => ctx.runMutation(internal.marketingAdCampaigns.syncDone, { connectionId: args.connectionId, accountId: claim.accountId, problem, lost, proven });
    const token = app ? await unseal(claim.sealedToken, `marketing-meta:${args.connectionId}`) : null;
    if (!app || !token || (claim.expiresAt !== null && claim.expiresAt <= Date.now())) {
      const problem = !app ? "Meta reading isn't set up on this deployment." : token ? "Meta's access expired. The Owner reconnects Meta to keep reading results." : "The stored Meta access can't be opened on this deployment. Reconnect Meta.";
      await done(problem, Boolean(app), false);
      return { campaigns: 0, rows: 0, problem };
    }
    const fetcher = fetcherFor(claim);
    let campaigns = 0;
    let rows = 0;
    let proven = false;
    try {
      const found = await accountCampaigns(app, token, claim.accountId, fetcher);
      for (let i = 0; i < Math.max(1, found.campaigns.length); i += 100) await ctx.runMutation(internal.marketingAdCampaigns.storeCampaigns, { companyId: claim.companyId, accountId: claim.accountId, currency: claim.currency, campaigns: found.campaigns.slice(i, i + 100) });
      campaigns = found.campaigns.length;
      const today = dayIn(Date.now(), claim.timezone);
      const first = shift(today, -(READ_DAYS - 1));
      const startedAt = Date.now();
      for (const level of INSIGHT_LEVELS) {
        const step = level === "account" || level === "campaign" ? READ_DAYS : CHUNK_DAYS;
        for (let from = first; from <= today; from = shift(from, step)) {
          const to = shift(from, step - 1) < today ? shift(from, step - 1) : today;
          const read = await accountInsights(app, token, claim.accountId, level, from, to, fetcher);
          // An empty answer is an answer: the account works and nothing ran.
          proven = true;
          for (let i = 0; i < read.rows.length; i += 200) await ctx.runMutation(internal.marketingAdCampaigns.storeStats, { companyId: claim.companyId, accountId: claim.accountId, rows: read.rows.slice(i, i + 200), at: startedAt });
          rows += read.rows.length;
          // Meta revises its counts. A day it used to report and no longer does is gone, but only when the whole answer was read.
          if (read.complete) await ctx.runMutation(internal.marketingAdCampaigns.dropStale, { companyId: claim.companyId, accountId: claim.accountId, level, from, to, before: startedAt });
        }
      }
      await done(null, false, true);
      return { campaigns, rows, problem: null };
    } catch (error) {
      const lost = error instanceof MetaError && (error.kind === "auth" || error.kind === "forbidden");
      const problem = !(error instanceof MetaError) ? "Meta could not be read just now. It will be tried again at the next read." : error.kind === "auth" ? "Meta no longer accepts Selestial's access. The Owner reconnects Meta." : error.kind === "forbidden" ? "Meta refused to share this ad account. The person who connects needs access to it, and Meta must have approved Selestial for ads_read." : error.kind === "rate_limited" ? "Meta asked Selestial to slow down. What you see is the last good read." : "Meta had a problem. What you see is the last good read.";
      await done(problem, lost, proven);
      return { campaigns, rows, problem };
    }
  },
});

export const syncDone = internalMutation({
  args: { connectionId: v.id("marketingConnections"), accountId: v.string(), problem: v.union(v.string(), v.null()), lost: v.boolean(), proven: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.connectionId);
    // Disconnected, or moved to another account while Meta was being read: this read says nothing about it now.
    if (!row || row.status !== "connected" || row.accountId !== args.accountId) return null;
    const now = Date.now();
    await ctx.db.patch(row._id, { ...(args.problem ? { syncProblem: args.problem.slice(0, 300) } : { syncProblem: undefined, syncedAt: now, problem: undefined }), ...(args.proven && row.provenAt === undefined ? { provenAt: now } : {}), ...(args.lost ? { status: "needs_attention" as const, problem: args.problem?.slice(0, 300) } : {}), updatedAt: now });
    return null;
  },
});

const foundCampaign = v.object({ id: v.string(), name: v.string(), objective: v.string(), status: literals(PLATFORM_STATUSES), delivery: v.string(), startedAt: v.union(v.number(), v.null()), stopsAt: v.union(v.number(), v.null()) });

export const storeCampaigns = internalMutation({
  args: { companyId: v.id("companies"), accountId: v.string(), currency: v.string(), campaigns: v.array(foundCampaign) },
  handler: async (ctx, args) => {
    const now = Date.now();
    for (const c of args.campaigns) {
      const held = await ctx.db.query("marketingExternalCampaigns").withIndex("by_company_external", (q) => q.eq("companyId", args.companyId).eq("externalId", c.id)).first();
      const fields = { accountId: args.accountId, name: c.name, objective: c.objective, status: c.status, delivery: c.delivery, startedAt: c.startedAt ?? undefined, stopsAt: c.stopsAt ?? undefined, ...(args.currency ? { currency: args.currency } : {}), seenAt: now };
      if (held) await ctx.db.patch(held._id, fields);
      else await ctx.db.insert("marketingExternalCampaigns", { companyId: args.companyId, platform: "meta", externalId: c.id, ...fields });
      // A followed campaign shows Meta's own status, and Meta's current name beside the one it was followed under.
      const [followed] = await campaignsLaunchedAs(ctx, args.companyId, c.id);
      if (followed && followed.execution === undefined) await ctx.db.patch(followed._id, { platform: { status: c.status, source: "meta", checkedAt: now, detail: `${c.name}${c.delivery ? ` · delivery ${c.delivery}` : ""}`.slice(0, 200) }, ...(followed.external ? { external: { ...followed.external, name: c.name } } : {}) });
    }
    return null;
  },
});

const statRow = v.object({ level: literals(INSIGHT_LEVELS), externalId: v.string(), campaignId: v.optional(v.string()), adSetId: v.optional(v.string()), name: v.string(), day: v.string(), currency: v.string(), attribution: v.string(), spendCents: v.number(), impressions: v.number(), linkClicks: v.number(), clicks: v.number(), platformLeads: v.number() });

/** One row per thing per day: reading the same days again replaces them. A followed campaign's days are also its Results rows. */
export const storeStats = internalMutation({
  args: { companyId: v.id("companies"), accountId: v.string(), rows: v.array(statRow), at: v.number() },
  handler: async (ctx, args) => {
    const followed = new Map<string, Doc<"marketingCampaigns"> | null>();
    for (const row of args.rows) {
      const held = await ctx.db.query("marketingAdStats").withIndex("by_entity_day", (q) => q.eq("companyId", args.companyId).eq("level", row.level).eq("externalId", row.externalId).eq("day", row.day)).first();
      const fields = { ...row, campaignId: row.level === "campaign" ? row.externalId : row.campaignId, accountId: args.accountId, syncedAt: args.at };
      if (held) await ctx.db.patch(held._id, fields);
      else await ctx.db.insert("marketingAdStats", { companyId: args.companyId, ...fields });
      if (row.level !== "campaign") continue;
      if (!followed.has(row.externalId)) followed.set(row.externalId, (await campaignsLaunchedAs(ctx, args.companyId, row.externalId))[0] ?? null);
      const campaign = followed.get(row.externalId);
      if (campaign) await resultRow(ctx, campaign, row);
    }
    return null;
  },
});

type StatLike = { day: string; spendCents: number; impressions: number; linkClicks: number; platformLeads: number; currency: string; externalId: string };
async function resultRow(ctx: { db: import("./_generated/server").MutationCtx["db"] }, campaign: Doc<"marketingCampaigns">, row: StatLike) {
  const fields = { spendCents: row.spendCents, impressions: row.impressions, clicks: row.linkClicks, platformLeads: row.platformLeads, externalCampaignId: row.externalId, ...(row.currency ? { currency: row.currency } : {}), updatedAt: Date.now() };
  const held = await ctx.db.query("marketingResults").withIndex("by_campaign_source_day", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaign._id).eq("source", "meta").eq("day", row.day)).first();
  if (held) await ctx.db.patch(held._id, fields);
  else await ctx.db.insert("marketingResults", { companyId: campaign.companyId, campaignId: campaign._id, source: "meta", day: row.day, ...fields });
}

export const dropStale = internalMutation({
  args: { companyId: v.id("companies"), accountId: v.string(), level: literals(INSIGHT_LEVELS), from: v.string(), to: v.string(), before: v.number() },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("marketingAdStats").withIndex("by_account_level_day", (q) => q.eq("companyId", args.companyId).eq("accountId", args.accountId).eq("level", args.level).gte("day", args.from).lte("day", args.to)).take(4000);
    for (const row of rows) {
      if (row.syncedAt >= args.before) continue;
      await ctx.db.delete(row._id);
      if (args.level !== "campaign") continue;
      const [campaign] = await campaignsLaunchedAs(ctx, args.companyId, row.externalId);
      const held = campaign ? await ctx.db.query("marketingResults").withIndex("by_campaign_source_day", (q) => q.eq("companyId", args.companyId).eq("campaignId", campaign._id).eq("source", "meta").eq("day", row.day)).first() : null;
      if (held) await ctx.db.delete(held._id);
    }
    return null;
  },
});

/** Every six hours: every connected ad account whose company still has Marketing and reading switched on. */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<number> => {
    const page = await ctx.db.query("marketingConnections").withIndex("by_status", (q) => q.eq("status", "connected")).paginate({ cursor: args.cursor ?? null, numItems: 100 });
    let queued = 0;
    for (const row of page.page) {
      const company = await ctx.db.get(row.companyId);
      if (!company || !row.accountId || !agentState(company).ok || !(await switchedOn(ctx, company._id, "marketing.read_results"))) continue;
      // Spread over the hour, so a hundred companies don't ask Meta in the same second.
      await ctx.scheduler.runAfter(queued * 2000, internal.marketingAdCampaigns.sync, { connectionId: row._id });
      queued += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(queued * 2000, internal.marketingAdCampaigns.sweep, { cursor: page.continueCursor });
    return queued;
  },
});

export const readNow = managerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    requireAgent(ctx.company);
    const row = await currentMeta(ctx, ctx.companyId);
    if (!row || row.status !== "connected") throw userError("Meta isn't connected for reading.");
    if (row.syncQueuedAt && Date.now() - row.syncQueuedAt < SYNC_WINDOW && !row.syncProblem) return { queued: false };
    await ctx.db.patch(row._id, { syncQueuedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.marketingAdCampaigns.sync, { connectionId: row._id });
    return { queued: true };
  },
});

// ── Following a campaign ─────────────────────────────────────────────────────────────────────────

/**
 * Follows campaigns that already run in Meta. Each gets a record its leads and bookings are counted under, launched when Meta
 * says it started. Nothing is made or changed in Meta, and the record has nothing to edit, approve or run.
 */
export const follow = managerMutation({
  fullPlan: true,
  args: { campaigns: v.array(v.object({ externalId: v.string(), channel: CHANNEL, alias: v.optional(v.string()) })) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    if (!args.campaigns.length || args.campaigns.length > 50) throw userError("Choose between 1 and 50 campaigns.");
    const made: Id<"marketingCampaigns">[] = [];
    for (const wanted of args.campaigns) {
      const found = await ctx.db.query("marketingExternalCampaigns").withIndex("by_company_external", (q) => q.eq("companyId", ctx.companyId).eq("externalId", wanted.externalId)).first();
      if (!found) throw userError("That campaign isn't in the connected ad account. Read the account again and look.");
      const [held] = await campaignsLaunchedAs(ctx, ctx.companyId, wanted.externalId);
      if (held) {
        made.push(held._id);
        continue;
      }
      const alias = await freeAlias(ctx, ctx.companyId, wanted.alias);
      const now = Date.now();
      const id = await ctx.db.insert("marketingCampaigns", {
        companyId: ctx.companyId,
        name: found.name || `Meta campaign ${found.externalId}`,
        channel: wanted.channel,
        trackingCode: await newTrackingCode(ctx, ctx.companyId),
        state: "launched",
        launch: { at: found.startedAt ?? now, by: ctx.member._id, version: 0, externalCampaignId: found.externalId, externalAdSetIds: [], externalAdIds: [], accountId: found.accountId, note: "Already running in Meta. Followed here, not made here." },
        platform: { status: found.status, source: "meta", checkedAt: found.seenAt, detail: found.delivery ? `delivery ${found.delivery}` : "" },
        external: { accountId: found.accountId, name: found.name, objective: found.objective, ...(found.currency ? { currency: found.currency } : {}), linkedAt: now, linkedBy: ctx.member._id },
        ...(alias ? { alias } : {}),
        createdBy: ctx.member._id,
        createdAt: now,
        updatedAt: now,
      });
      if (found.ignored) await ctx.db.patch(found._id, { ignored: undefined });
      // Days already read become its results at once, without asking Meta again.
      const campaign = (await ctx.db.get(id))!;
      const days = await ctx.db.query("marketingAdStats").withIndex("by_entity_day", (q) => q.eq("companyId", ctx.companyId).eq("level", "campaign").eq("externalId", found.externalId)).take(400);
      for (const day of days) await resultRow(ctx, campaign, day);
      await creditEarlier(ctx, campaign);
      await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.campaign_followed", actor: byMember(ctx), subject: { table: "marketingCampaigns", id }, data: { externalId: found.externalId } });
      made.push(id);
    }
    return made;
  },
});

/** Leads that arrived before the campaign was followed name it by Meta's own id: they are counted under it now. */
async function creditEarlier(ctx: { db: import("./_generated/server").MutationCtx["db"] }, campaign: Doc<"marketingCampaigns">) {
  const id = campaign.launch!.externalCampaignId!;
  const rows = await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_state", (q) => q.eq("companyId", campaign.companyId).eq("state", "done")).order("desc").take(1000);
  for (const row of rows) {
    if (row.externalCampaignId !== id || row.campaignId || row.origin !== "ad" || !row.opportunityId) continue;
    const touched = await ctx.db.query("marketingTouches").withIndex("by_record", (q) => q.eq("companyId", campaign.companyId).eq("recordId", row.opportunityId as string)).first();
    if (!touched) await ctx.db.insert("marketingTouches", { companyId: campaign.companyId, campaignId: campaign._id, kind: "inquiry", recordId: row.opportunityId, at: row.submittedAt ?? row.receivedAt });
    await ctx.db.patch(row._id, { campaignId: campaign._id, updatedAt: Date.now() });
  }
}

async function freeAlias(ctx: QueryCtx, companyId: Id<"companies">, word: string | undefined, except?: Id<"marketingCampaigns">): Promise<string | null> {
  if (!word?.trim()) return null;
  const alias = cleanAlias(word);
  if (!alias) throw userError("Give the utm_campaign word exactly as it is in your link, without the rest of the address.");
  const taken = (await ctx.db.query("marketingCampaigns").withIndex("by_company_alias", (q) => q.eq("companyId", companyId).eq("alias", alias)).take(2)).find((c) => c._id !== except);
  if (taken) throw userError(`"${alias}" already names "${taken.name}". Each link word can mean one campaign.`);
  return alias;
}

export const setAlias = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), alias: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const campaign = await owned(ctx, args.campaignId);
    await ctx.db.patch(campaign._id, { alias: (await freeAlias(ctx, ctx.companyId, args.alias, campaign._id)) ?? undefined, updatedAt: Date.now() });
    return null;
  },
});

export const ignore = managerMutation({
  fullPlan: true,
  args: { externalId: v.string(), ignored: v.boolean() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const found = await ctx.db.query("marketingExternalCampaigns").withIndex("by_company_external", (q) => q.eq("companyId", ctx.companyId).eq("externalId", args.externalId)).first();
    if (!found) throw userError("That campaign isn't in the connected ad account.");
    await ctx.db.patch(found._id, { ignored: args.ignored || undefined });
    return null;
  },
});

/** Stops following a campaign. Its record, and everyone counted under it, stays. Meta isn't touched and keeps running it. */
export const unfollow = managerMutation({
  windDown: true,
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    const campaign = await owned(ctx, args.campaignId);
    if (!campaign.external) throw userError("Selestial's own campaigns are ended from their page.");
    const now = Date.now();
    await ctx.db.patch(campaign._id, { state: "ended", endedAt: now, endedBy: ctx.member._id, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.campaign_unfollowed", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: campaign._id } });
    return null;
  },
});

// ── What the screens show ────────────────────────────────────────────────────────────────────────

type Sum = { spendCents: number; impressions: number; linkClicks: number; platformLeads: number; days: number };
const add = (sum: Sum, row: { spendCents: number; impressions: number; linkClicks: number; platformLeads: number }): Sum => ({ spendCents: sum.spendCents + row.spendCents, impressions: sum.impressions + row.impressions, linkClicks: sum.linkClicks + row.linkClicks, platformLeads: sum.platformLeads + row.platformLeads, days: sum.days + 1 });
const ZERO: Sum = { spendCents: 0, impressions: 0, linkClicks: 0, platformLeads: 0, days: 0 };

/** Every campaign in the connected account, the last 30 days of each, and which are followed. Those not followed are apart. */
export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const connection = await currentMeta(ctx, ctx.companyId);
    const live = connection?.status === "connected" || connection?.status === "needs_attention";
    const accountId = live ? (connection?.accountId ?? null) : null;
    const account = connection?.adAccounts.find((a) => a.id === accountId) ?? null;
    const found = accountId ? await ctx.db.query("marketingExternalCampaigns").withIndex("by_company_account", (q) => q.eq("companyId", ctx.companyId).eq("accountId", accountId)).order("desc").take(300) : [];
    const since = shift(dayIn(Date.now(), account?.timezone ?? ctx.company.timezone), -(READ_DAYS - 1));
    const stats = accountId ? await ctx.db.query("marketingAdStats").withIndex("by_account_level_day", (q) => q.eq("companyId", ctx.companyId).eq("accountId", accountId).eq("level", "campaign").gte("day", since)).take(4000) : [];
    const sums = new Map<string, Sum>();
    for (const row of stats) sums.set(row.externalId, add(sums.get(row.externalId) ?? ZERO, row));
    const whole = accountId ? (await ctx.db.query("marketingAdStats").withIndex("by_account_level_day", (q) => q.eq("companyId", ctx.companyId).eq("accountId", accountId).eq("level", "account").gte("day", since)).take(60)).reduce(add, ZERO) : ZERO;
    const rows = [];
    for (const c of found) {
      const [followed] = await campaignsLaunchedAs(ctx, ctx.companyId, c.externalId);
      rows.push({ externalId: c.externalId, name: c.name, objective: c.objective, status: c.status, statusWords: PLATFORM_STATUS_WORDS[c.status], startedAt: c.startedAt ?? null, ignored: c.ignored ?? false, reported: sums.get(c.externalId) ?? null, campaignId: followed && followed.state !== "archived" ? followed._id : null, followed: followed ? followed.state === "launched" : false, managed: followed?.execution !== undefined, suggested: /LEAD/i.test(c.objective) ? ("meta_lead_form" as const) : ("meta_to_booking" as const) });
    }
    return {
      connected: live,
      status: connection?.status ?? null,
      account: account ? { id: account.id, name: account.name, currency: account.currency ?? null, timezone: account.timezone ?? null } : null,
      since,
      readAt: connection?.syncedAt ?? null,
      reading: Boolean(connection?.syncQueuedAt && (!connection.syncedAt || connection.syncedAt < connection.syncQueuedAt) && !connection.syncProblem && Date.now() - connection.syncQueuedAt < SYNC_WINDOW),
      problem: connection?.syncProblem ?? null,
      reported: whole.days ? whole : null,
      campaigns: rows.sort((a, b) => Number(b.followed) - Number(a.followed) || (b.reported?.spendCents ?? 0) - (a.reported?.spendCents ?? 0)),
      canEdit: isManager(ctx.role) && workspaceState(ctx.company).ok,
    };
  },
});

const METRICS = ["cplCents", "bookingRate", "costPerBookingCents", "cacCents", "roas", "ctr", "cpcCents", "qualifiedRate"] as const;

/** One campaign from spend to money, with the people behind every number. */
export const detail = companyQuery({
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    const campaign = await owned(ctx, args.campaignId);
    const externalId = campaign.launch?.externalCampaignId ?? null;
    const rows = await ctx.db.query("marketingResults").withIndex("by_campaign_day", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", campaign._id)).take(1000);
    const spend = spendOf(rows, campaign.external?.currency ?? null);
    const { people, capped } = await readPeople(ctx, ctx.companyId, campaign._id);
    const outcomes = outcomesOf(people);
    const figures = economics(spend.spend, outcomes);
    const stuck = externalId || campaign.channel === "meta_lead_form" ? (await Promise.all((["failed", "unassigned", "held"] as const).map((state) => ctx.db.query("marketingLeadDeliveries").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", state)).take(50)))).flat().filter((d) => !d.externalCampaignId || d.externalCampaignId === externalId).length : 0;
    const setup = await setupOf(ctx, ctx.companyId);
    const room = campaign.state === "launched" ? await capacityFor(ctx, ctx.company, Date.now(), null).catch(() => null) : null;
    const page = await bookingPageUrl(ctx, ctx.companyId);
    const parts = [];
    for (const level of ["adset", "ad"] as const) {
      const days = externalId ? await ctx.db.query("marketingAdStats").withIndex("by_campaign_level_day", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", externalId).eq("level", level)).order("desc").take(3000) : [];
      const by = new Map<string, Sum & { id: string; name: string; adSetId: string | null }>();
      for (const row of days) by.set(row.externalId, { ...add(by.get(row.externalId) ?? ZERO, row), id: row.externalId, name: by.get(row.externalId)?.name ?? row.name, adSetId: row.adSetId ?? null });
      parts.push([...by.values()].sort((a, b) => b.spendCents - a.spendCents).slice(0, 40));
    }
    const settings = externalId ? [...new Set((await ctx.db.query("marketingAdStats").withIndex("by_entity_day", (q) => q.eq("companyId", ctx.companyId).eq("level", "campaign").eq("externalId", externalId)).order("desc").take(30)).map((r) => r.attribution).filter(Boolean))] : [];
    const returned = (await ctx.db.query("marketingTouches").withIndex("by_campaign", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", campaign._id)).order("desc").take(300)).filter((t) => t.last).length;
    return {
      campaign: { id: campaign._id, name: campaign.name, metaName: campaign.external?.name ?? null, channel: campaign.channel ?? null, channelWords: campaign.channel ? CHANNEL_WORDS[campaign.channel] : "", state: campaign.state, external: campaign.external !== undefined, managed: campaign.execution !== undefined, externalId, platform: { ...campaign.platform, words: PLATFORM_STATUS_WORDS[campaign.platform.status] }, launchedAt: campaign.launch?.at ?? null, alias: campaign.alias ?? null },
      link: page ? { url: taggedUrl(page, { source: "facebook", medium: "paid_social", campaign: campaign.trackingCode }), parameters: `utm_source=facebook&utm_medium=paid_social&utm_campaign=${campaign.trackingCode}&utm_id={{campaign.id}}` } : null,
      reported: { ...spend.spend, days: spend.days, firstDay: spend.first, lastDay: spend.last, sources: spend.sources, readAt: spend.readAt, mixed: spend.mixed, attribution: settings },
      outcomes,
      figures: METRICS.map((name) => ({ name, value: figures[name], why: figures.why[name] ?? null, means: DEFINITIONS[name] })),
      signals: signals({ campaignId: campaign._id, spend: spend.spend, outcomes, targetMinutes: setup?.speedToLeadMinutes ?? null, stuckLeads: stuck, servicesAhead: room?.services ?? null }),
      people: people.slice(0, 100).map((p) => ({ id: p.recordId, kind: p.kind, name: p.name, at: p.at, qualified: p.qualified, requested: p.requested, walkthrough: p.walkthrough, bookings: p.bookings, responseMinutes: p.responseMinutes, collectedCents: p.collectedCents, refundedCents: p.refundedCents, payments: p.payments.length, firstTime: p.firstTime, opportunityId: p.opportunityId })),
      capped,
      adSets: parts[0],
      ads: parts[1],
      returned,
      canEdit: isManager(ctx.role) && workspaceState(ctx.company).ok,
    };
  },
});

/** One day from one source, as Results counts it. Rows in more than one currency are not added together. */
export function spendOf(rows: readonly Doc<"marketingResults">[], accountCurrency: string | null): { spend: Spend; days: number; first: string | null; last: string | null; sources: string[]; readAt: number | null; mixed: boolean } {
  const days = dailyRows(rows) as Doc<"marketingResults">[];
  // A row typed in or read before the account's currency was known is taken to be in the one that is known.
  const currencies = new Set(days.flatMap((d) => (d.currency ? [d.currency] : [])));
  if (!currencies.size) currencies.add(accountCurrency ?? COMPANY_CURRENCY);
  const mixed = currencies.size > 1;
  const none = !days.length || mixed;
  const sum = (of: (d: Doc<"marketingResults">) => number) => (none ? null : days.reduce((total, d) => total + of(d), 0));
  return {
    spend: { spendCents: sum((d) => d.spendCents), impressions: sum((d) => d.impressions), linkClicks: sum((d) => d.clicks), platformLeads: sum((d) => d.platformLeads), currency: mixed ? null : [...currencies][0] },
    days: days.length,
    first: days[0]?.day ?? null,
    last: days.at(-1)?.day ?? null,
    sources: [...new Set(days.map((d) => d.source))],
    readAt: days.length ? Math.max(...days.map((d) => d.updatedAt)) : null,
    mixed,
  };
}
