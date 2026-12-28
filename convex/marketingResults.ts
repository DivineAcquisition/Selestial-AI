/**
 * Marketing › Results (docs/marketing/00-architecture.md): what each launched campaign led to, and where the
 * company's customers come from.
 *
 * Two kinds of figure are kept apart everywhere and never added together: what an ad platform (or a person, or a
 * file) reported about spend, clicks and the platform's own lead count, and what Selestial's records show for
 * booking pages, inquiries, bookings and revenue matched to a campaign's tracking code. Nothing here writes to an
 * ad platform.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { activeConnection } from "./lib/google/connection";
import { enqueue } from "./lib/google/jobs";
import { adsDeveloperToken } from "./lib/google/platform";
import { agentState, requireAgent, requireWorkspace, workspaceState } from "./lib/marketing/access";
import { currentMeta } from "./lib/marketing/connections";
import { CSV_LIMITS, parseResultsCsv } from "./lib/marketing/csv";
import { adFace } from "./lib/marketing/face";
import { versionOf } from "./lib/marketing/campaigns";
import { measure, readFunnel, type Measure } from "./lib/marketing/funnel";
import { metaApp } from "./lib/marketing/meta";
import { CHANNEL_WORDS, PLATFORM_STATUS_WORDS, PLATFORM_STATUSES, type Channel } from "./lib/marketing/spec";
import { setupOf } from "./lib/marketing/records";
import { isManager, isOwner } from "./lib/roles";
import { literals } from "./lib/statuses";

const { companyQuery, managerMutation } = entitledBuilders({ agent: "marketing" });

const DAY = 24 * 60 * 60 * 1000;

async function campaignResult(ctx: QueryCtx, campaign: Doc<"marketingCampaigns">, now: number) {
  const funnel: Measure | null = campaign.launch ? measure({ ...(await readFunnel(ctx, campaign.companyId, campaign._id)), launchedAt: campaign.launch.at, now }) : null;
  return {
    id: campaign._id,
    name: campaign.name,
    channel: campaign.channel ?? null,
    channelWords: campaign.channel ? CHANNEL_WORDS[campaign.channel] : "No channel",
    state: campaign.state,
    trackingCode: campaign.trackingCode,
    launchedAt: campaign.launch?.at ?? null,
    endedAt: campaign.endedAt ?? null,
    platform: { ...campaign.platform, words: PLATFORM_STATUS_WORDS[campaign.platform.status] },
    funnel,
    ad: await adFace(ctx, campaign.companyId, await versionOf(ctx, campaign, campaign.approvedVersionId ?? campaign.currentVersionId)),
  };
}

/**
 * What the ads a person launched led to so far, in one line for Marketing's home and Campaigns. Each booking is credited to one
 * campaign, so the counts can be added. Spend is what the platforms reported; the rest is matched in the company's own
 * records. They are returned apart and never netted against each other.
 */
export const totals = companyQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const launched = await ctx.db
      .query("marketingCampaigns")
      .withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "launched"))
      .order("desc")
      .take(20);
    const campaigns: { id: Id<"marketingCampaigns">; launchedAt: number | null; spendCents: number | null; inquiries: number; booked: number; completed: number; revenueCents: number; costPerBookedCents: number | null }[] = [];
    for (const row of launched) {
      const f = row.launch ? measure({ ...(await readFunnel(ctx, ctx.companyId, row._id)), launchedAt: row.launch.at, now }) : null;
      campaigns.push({ id: row._id, launchedAt: row.launch?.at ?? null, spendCents: f?.reported.days ? f.reported.spendCents : null, inquiries: f?.matched.inquiries ?? 0, booked: f?.matched.booked ?? 0, completed: f?.matched.completed ?? 0, revenueCents: f?.matched.revenueCents ?? 0, costPerBookedCents: f?.costPerBookedCents ?? null });
    }
    const reported = campaigns.filter((c) => c.spendCents !== null);
    const sum = (of: (c: (typeof campaigns)[number]) => number) => campaigns.reduce((total, c) => total + of(c), 0);
    return {
      campaigns,
      /** Null when no platform, file or person has reported spend: unknown, not zero. */
      spendCents: reported.length ? sum((c) => c.spendCents ?? 0) : null,
      booked: sum((c) => c.booked),
      completed: sum((c) => c.completed),
      revenueCents: sum((c) => c.revenueCents),
      since: campaigns.reduce<number | null>((first, c) => (c.launchedAt !== null && (first === null || c.launchedAt < first) ? c.launchedAt : first), null),
    };
  },
});

/** Where visitors and inquiries came from over the last 90 days, from the company's own booking pages and Sales. */
export async function sources(ctx: QueryCtx, companyId: Doc<"companies">["_id"], now: number) {
  const since = now - 90 * DAY;
  const sessions = await ctx.db
    .query("bookingSessions")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId).gte("createdAt", since))
    .take(3000);
  const pages = new Map<string, { source: string; medium: string; visits: number; requested: number; confirmed: number }>();
  for (const row of sessions) {
    const source = row.attribution.source || (row.attribution.referrer ? hostOf(row.attribution.referrer) : "") || "direct";
    const medium = row.attribution.medium || (row.attribution.source ? "" : row.attribution.referrer ? "referral" : "none");
    const key = `${source}|${medium}`;
    const held = pages.get(key) ?? { source, medium, visits: 0, requested: 0, confirmed: 0 };
    held.visits += 1;
    if (row.status === "requested" || row.status === "confirmed") held.requested += 1;
    if (row.status === "confirmed") held.confirmed += 1;
    pages.set(key, held);
  }
  const opportunities = await ctx.db
    .query("salesOpportunities")
    .withIndex("by_company_updated", (q) => q.eq("companyId", companyId).gte("updatedAt", since))
    .take(3000);
  const inquiries = new Map<string, { source: string; inquiries: number; won: number; lost: number; open: number }>();
  for (const row of opportunities) {
    if (row.createdAt < since) continue;
    const source = row.source || "Not recorded";
    const held = inquiries.get(source) ?? { source, inquiries: 0, won: 0, lost: 0, open: 0 };
    held.inquiries += 1;
    if (row.stage === "won") held.won += 1;
    else if (row.stage === "lost") held.lost += 1;
    else held.open += 1;
    inquiries.set(source, held);
  }
  return {
    since,
    capped: sessions.length >= 3000 || opportunities.length >= 3000,
    bookingPages: [...pages.values()].sort((a, b) => b.visits - a.visits).slice(0, 30),
    inquiries: [...inquiries.values()].sort((a, b) => b.inquiries - a.inquiries).slice(0, 30),
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export const results = companyQuery({
  args: { view: v.optional(v.union(v.literal("campaigns"), v.literal("sources"))) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const view = args.view ?? "campaigns";
    const setup = await setupOf(ctx, ctx.companyId);
    const targets = { costPerBookedCents: setup?.targetCostPerBookedCents ?? null, costPerQualifiedCents: setup?.targetCostPerQualifiedCents ?? null };
    if (view === "sources") return { view, targets, campaigns: [], sources: await sources(ctx, ctx.companyId, now), canEdit: isManager(ctx.role), access: workspaceState(ctx.company) };
    const [launched, ended] = await Promise.all(
      (["launched", "ended"] as const).map((state) =>
        ctx.db
          .query("marketingCampaigns")
          .withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", state))
          .order("desc")
          .take(30),
      ),
    );
    const rows = [];
    for (const campaign of [...launched, ...ended].slice(0, 40)) rows.push(await campaignResult(ctx, campaign, now));
    return { view, targets, campaigns: rows, sources: null, canEdit: isManager(ctx.role), access: workspaceState(ctx.company) };
  },
});

// ── What was reported: by hand, from a file, or read from Google or Meta ─────────────────────────────

/** Which platform reports a campaign's channel. Local Services Ads and organic posts are entered by hand. */
export function platformOf(channel: Channel | undefined): "google" | "meta" | null {
  if (channel === "google_search") return "google";
  if (channel === "meta_lead_form" || channel === "meta_to_booking") return "meta";
  return null;
}

const dayOf = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const count = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(Number.isFinite(n) ? n : 0)));

type ReportedRow = { day: string; spendCents: number; impressions: number; clicks: number; platformLeads: number };

/** One row per campaign, source and day: a newer read or entry replaces the same day from the same source. */
async function upsertRow(ctx: MutationCtx, input: { companyId: Id<"companies">; campaignId: Id<"marketingCampaigns">; source: Doc<"marketingResults">["source"]; row: ReportedRow; externalCampaignId?: string; importId?: Id<"marketingImports">; enteredBy?: Id<"members"> }) {
  const fields = {
    spendCents: count(input.row.spendCents, 100_000_000),
    impressions: count(input.row.impressions, 1_000_000_000),
    clicks: count(input.row.clicks, 100_000_000),
    platformLeads: count(input.row.platformLeads, 1_000_000),
    ...(input.externalCampaignId ? { externalCampaignId: input.externalCampaignId } : {}),
    ...(input.importId ? { importId: input.importId } : {}),
    ...(input.enteredBy ? { enteredBy: input.enteredBy } : {}),
    updatedAt: Date.now(),
  };
  const held = await ctx.db
    .query("marketingResults")
    .withIndex("by_campaign_source_day", (q) => q.eq("companyId", input.companyId).eq("campaignId", input.campaignId).eq("source", input.source).eq("day", input.row.day))
    .first();
  if (held) {
    await ctx.db.patch(held._id, fields);
    return { id: held._id, created: false };
  }
  return { id: await ctx.db.insert("marketingResults", { companyId: input.companyId, campaignId: input.campaignId, source: input.source, day: input.row.day, ...fields }), created: true };
}

async function launchedCampaign(ctx: MutationCtx & { companyId: Id<"companies"> }, campaignId: Id<"marketingCampaigns">) {
  const campaign = await owned(ctx, campaignId);
  if (!campaign.launch) throw userError("Record the launch first. Results belong to a campaign you launched.");
  return campaign;
}

/** A day's spend, clicks and leads, typed in by an Owner or Manager from what the ad platform showed them. */
export const enterResults = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), day: v.string(), spendCents: v.number(), impressions: v.number(), clicks: v.number(), platformLeads: v.number() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const campaign = await launchedCampaign(ctx, args.campaignId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.day)) throw userError("Choose a day.");
    const today = dayOf(Date.now(), ctx.company.timezone);
    if (args.day > today) throw userError("That day hasn't happened yet.");
    if (args.day < dayOf(campaign.launch!.at - 24 * 60 * 60 * 1000, ctx.company.timezone)) throw userError("That day is before you launched the campaign.");
    for (const [label, value] of [["Spend", args.spendCents], ["Impressions", args.impressions], ["Clicks", args.clicks], ["Leads", args.platformLeads]] as const) if (!Number.isFinite(value) || value < 0) throw userError(`${label} can't be negative.`);
    if (args.clicks > args.impressions && args.impressions > 0) throw userError("Clicks can't be more than impressions.");
    const out = await upsertRow(ctx, { companyId: ctx.companyId, campaignId: campaign._id, source: "manual", row: args, enteredBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.results_entered", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: campaign._id }, data: { day: args.day, replaced: !out.created } });
    return out;
  },
});

/** Removes a row that was typed in or imported. What Google or Meta reported is replaced at the next read instead. */
export const removeResult = managerMutation({
  windDown: true,
  fullPlan: true,
  args: { resultId: v.id("marketingResults") },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.resultId);
    if (row.source !== "manual" && row.source !== "import") throw userError("What Google or Meta reported can't be removed here; it is read again from the platform.");
    await ctx.db.delete(row._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.results_removed", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: row.campaignId }, data: { day: row.day, source: row.source } });
    return null;
  },
});

/**
 * A results file downloaded from Meta Ads Manager or Google Ads, for one campaign. The file is data: only dates and
 * numbers are kept, and every row that can't be read is listed rather than guessed.
 */
export const importResults = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), fileName: v.string(), text: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const campaign = await launchedCampaign(ctx, args.campaignId);
    if (args.text.length > CSV_LIMITS.bytes) throw userError(`The file is larger than ${CSV_LIMITS.bytes / 1024} KB. Export fewer days or columns.`);
    const parsed = parseResultsCsv(args.text);
    const today = dayOf(Date.now(), ctx.company.timezone);
    const rows = parsed.rows.filter((row) => row.day <= today);
    const problems = [...parsed.problems];
    if (rows.length < parsed.rows.length) problems.push(`${parsed.rows.length - rows.length} row(s) dated in the future were skipped.`);
    const fileName = args.fileName.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 120) || "results.csv";
    const importId = await ctx.db.insert("marketingImports", { companyId: ctx.companyId, kind: "results", fileName, campaignId: campaign._id, rows: parsed.read, accepted: 0, duplicates: 0, rejected: 0, problems: problems.slice(0, 20), createdBy: ctx.member._id, createdAt: Date.now() });
    let accepted = 0;
    let replaced = 0;
    for (const row of rows.slice(0, 400)) {
      const out = await upsertRow(ctx, { companyId: ctx.companyId, campaignId: campaign._id, source: "import", row, importId, enteredBy: ctx.member._id });
      if (out.created) accepted += 1;
      else replaced += 1;
    }
    const rejected = Math.max(0, parsed.read - rows.length) + problems.filter((p) => p.startsWith("Row ")).length;
    await ctx.db.patch(importId, { accepted, duplicates: replaced, rejected });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.results_imported", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: campaign._id }, data: { days: accepted + replaced, replaced } });
    return { days: accepted + replaced, added: accepted, replaced, problems: problems.slice(0, 20), campaignsInFile: parsed.campaigns };
  },
});

/** Every reported row for one campaign, newest first, with where it came from, and the files imported for it. */
export const reported = companyQuery({
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    const campaign = await owned(ctx, args.campaignId);
    const rows = await ctx.db
      .query("marketingResults")
      .withIndex("by_campaign_day", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", campaign._id))
      .order("desc")
      .take(200);
    const imports = (await ctx.db
      .query("marketingImports")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(50)).filter((row) => row.campaignId === campaign._id && row.kind === "results");
    return {
      platform: platformOf(campaign.channel),
      channel: campaign.channel ?? null,
      rows: rows.map((r) => ({ id: r._id, day: r.day, source: r.source, spendCents: r.spendCents, impressions: r.impressions, clicks: r.clicks, platformLeads: r.platformLeads, updatedAt: r.updatedAt })),
      imports: imports.slice(0, 10).map((r) => ({ id: r._id, fileName: r.fileName, rows: r.rows, accepted: r.accepted, replaced: r.duplicates, rejected: r.rejected, problems: r.problems, createdAt: r.createdAt })),
      canEdit: isManager(ctx.role) && workspaceState(ctx.company).ok,
    };
  },
});

// ── Connections: read-only, and what each can do ─────────────────────────────────────────────────────

export const connections = companyQuery({
  args: {},
  handler: async (ctx) => {
    const google = await activeConnection(ctx, ctx.companyId, "ads");
    const accounts = google ? (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", ctx.companyId).eq("kind", "ads_account")).take(20)).filter((r) => r.access !== "lost") : [];
    const meta = await currentMeta(ctx, ctx.companyId);
    return {
      google: {
        available: adsDeveloperToken(ctx.companyId) !== null,
        connected: Boolean(google && google.status === "connected" && google.grantedScopes.includes("https://www.googleapis.com/auth/adwords")),
        accounts: accounts.map((r) => ({ id: r.externalId, label: r.label, verified: r.access === "verified" })),
      },
      meta: {
        available: metaApp() !== null,
        status: meta?.status ?? null,
        person: meta?.metaUser?.name ?? null,
        accounts: meta?.status === "connected" || meta?.status === "needs_attention" ? meta.adAccounts : [],
        accountId: meta?.accountId ?? null,
        problem: meta?.problem ?? null,
        lastReadAt: meta?.lastReadAt ?? null,
        expiresAt: meta?.tokenExpiresAt ?? null,
      },
      canConnect: isOwner(ctx.role) && !ctx.support && workspaceState(ctx.company).ok,
      canRead: isManager(ctx.role) && agentState(ctx.company).ok,
      canImport: isManager(ctx.role) && workspaceState(ctx.company).ok,
    };
  },
});

const READ_BUCKET_MS = 15 * 60 * 1000;
const READ_DAYS = 30;

/** The launched campaigns a read covers, by platform, with the ids the Owner recorded. At most 50 per company. */
async function readable(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, only?: Id<"marketingCampaigns">) {
  const rows = only
    ? [await ctx.db.get(only)].filter((c): c is Doc<"marketingCampaigns"> => c !== null && c.companyId === companyId)
    : await ctx.db
        .query("marketingCampaigns")
        .withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", "launched"))
        .take(50);
  return rows.filter((c) => (c.state === "launched" || c.state === "ended") && c.launch?.externalCampaignId && platformOf(c.channel));
}

/**
 * Queues a read of what Google and Meta report for launched campaigns: daily spend, impressions, clicks and the
 * platform's lead count for the last 30 days, and each campaign's status. Read-only calls only. Asking twice in 15
 * minutes reads once. Returns what was queued, and why anything wasn't.
 */
export async function queueReads(ctx: MutationCtx, company: Doc<"companies">, input: { campaignId?: Id<"marketingCampaigns">; requestedBy?: Id<"members">; bucketMs?: number }) {
  const campaigns = await readable(ctx, company._id, input.campaignId);
  const skipped: string[] = [];
  let google = 0;
  let meta = 0;
  const bucket = Math.floor(Date.now() / (input.bucketMs ?? READ_BUCKET_MS));
  const to = dayOf(Date.now(), company.timezone);
  const from = dayOf(Date.now() - READ_DAYS * 24 * 60 * 60 * 1000, company.timezone);
  const googleCampaigns = campaigns.filter((c) => platformOf(c.channel) === "google");
  if (googleCampaigns.length) {
    const connection = await activeConnection(ctx, company._id, "ads");
    const accounts = connection ? (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", company._id).eq("kind", "ads_account")).take(20)).filter((r) => r.access === "verified") : [];
    if (!connection || connection.status !== "connected" || !accounts.length) skipped.push("Google Ads isn't connected with a confirmed ad account, so Google campaigns are entered by hand or imported.");
    else {
      const byAccount = new Map<string, { account: Doc<"googleResources">; campaigns: { campaignId: Id<"marketingCampaigns">; externalId: string }[] }>();
      for (const c of googleCampaigns) {
        const wanted = c.launch!.accountId?.replace(/-/g, "");
        const account = wanted ? accounts.find((a) => a.externalId.replace(/-/g, "") === wanted) : accounts.length === 1 ? accounts[0] : null;
        if (!account) {
          skipped.push(`"${c.name}": ${wanted ? "its ad account isn't one Google Ads is connected to." : "record the ad account id with the launch, since more than one is connected."}`);
          continue;
        }
        const held = byAccount.get(account._id) ?? { account, campaigns: [] };
        held.campaigns.push({ campaignId: c._id, externalId: c.launch!.externalCampaignId! });
        byAccount.set(account._id, held);
      }
      for (const { account, campaigns: list } of byAccount.values()) {
        const out = await enqueue(ctx, { companyId: company._id, connectionId: connection._id, kind: "marketing_results", key: `marketing_results:${account.externalId}:${input.campaignId ?? "all"}:${bucket}`, payload: { accountId: account.externalId, loginCustomerId: account.detail, campaigns: list, from, to }, requestedBy: input.requestedBy });
        if (!out.repeated) google += list.length;
      }
    }
  }
  // A campaign followed from the ad account is read with the whole account (convex/marketingAdCampaigns.ts), not one by one.
  const followed = campaigns.filter((c) => c.external !== undefined);
  if (followed.length) {
    const connection = await currentMeta(ctx, company._id);
    if (connection?.status !== "connected") skipped.push("Meta isn't connected for reading, so the campaigns you follow show their last results.");
    else if (!connection.syncQueuedAt || Date.now() - connection.syncQueuedAt >= (input.bucketMs ?? READ_BUCKET_MS)) {
      await ctx.db.patch(connection._id, { syncQueuedAt: Date.now() });
      await ctx.scheduler.runAfter(0, internal.marketingAdCampaigns.sync, { connectionId: connection._id });
      meta += followed.length;
    }
  }
  const metaCampaigns = campaigns.filter((c) => platformOf(c.channel) === "meta" && c.external === undefined);
  if (metaCampaigns.length) {
    const connection = await currentMeta(ctx, company._id);
    if (!connection || connection.status !== "connected") skipped.push("Meta isn't connected for reading, so Meta campaigns are entered by hand or imported.");
    else {
      // Asking again within the window reads once: the connection remembers when a read was last queued.
      const window = input.bucketMs ?? READ_BUCKET_MS;
      if (!connection.readQueuedAt || Date.now() - connection.readQueuedAt >= window) {
        await ctx.db.patch(connection._id, { readQueuedAt: Date.now() });
        await ctx.scheduler.runAfter(0, internal.marketingMeta.read, { companyId: company._id, connectionId: connection._id, campaigns: metaCampaigns.map((c) => ({ campaignId: c._id, externalId: c.launch!.externalCampaignId! })), from, to });
        meta += metaCampaigns.length;
      } else skipped.push("Meta was asked a few minutes ago; that read covers it.");
    }
  }
  return { google, meta, skipped };
}

export const readNow = managerMutation({
  fullPlan: true,
  args: { campaignId: v.optional(v.id("marketingCampaigns")) },
  handler: async (ctx, args) => {
    requireAgent(ctx.company);
    if (args.campaignId) await owned(ctx, args.campaignId);
    const out = await queueReads(ctx, ctx.company, { campaignId: args.campaignId, requestedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.results_read_requested", actor: byMember(ctx), subject: args.campaignId ? { table: "marketingCampaigns", id: args.campaignId } : { table: "companies", id: ctx.companyId }, data: { google: out.google, meta: out.meta } });
    return out;
  },
});

const reportedRow = v.object({ campaignId: v.id("marketingCampaigns"), externalCampaignId: v.string(), day: v.string(), spendCents: v.number(), impressions: v.number(), clicks: v.number(), platformLeads: v.number() });
const platformStatus = v.object({ campaignId: v.id("marketingCampaigns"), status: literals(PLATFORM_STATUSES), detail: v.string() });

/** What Google or Meta reported, stored as that platform's rows, and each campaign's status as the platform says it. */
export const storeReported = internalMutation({
  args: { companyId: v.id("companies"), source: literals(["google", "meta"] as const), rows: v.array(reportedRow), statuses: v.array(platformStatus) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const campaigns = new Map<string, Doc<"marketingCampaigns">>();
    const campaignOf = async (id: Id<"marketingCampaigns">) => {
      if (!campaigns.has(id)) {
        const row = await ctx.db.get(id);
        if (row && row.companyId === args.companyId) campaigns.set(id, row);
      }
      return campaigns.get(id) ?? null;
    };
    let stored = 0;
    for (const row of args.rows.slice(0, 2000)) {
      const campaign = await campaignOf(row.campaignId);
      // Only the campaign the Owner named: a row for another platform id is never credited to it.
      if (!campaign || campaign.launch?.externalCampaignId?.replace(/\D/g, "") !== row.externalCampaignId.replace(/\D/g, "")) continue;
      await upsertRow(ctx, { companyId: args.companyId, campaignId: campaign._id, source: args.source, row, externalCampaignId: row.externalCampaignId });
      stored += 1;
    }
    for (const s of args.statuses) {
      const campaign = await campaignOf(s.campaignId);
      if (!campaign) continue;
      await ctx.db.patch(campaign._id, { platform: { status: s.status, source: args.source, checkedAt: now, detail: s.detail.slice(0, 200) } });
    }
    return { stored };
  },
});

/** A read that couldn't happen: the campaigns' platform status says so, with why, and nothing else changes. */
export const readFailed = internalMutation({
  args: { companyId: v.id("companies"), source: literals(["google", "meta"] as const), campaignIds: v.array(v.id("marketingCampaigns")), why: v.string(), lost: v.boolean() },
  handler: async (ctx, args) => {
    for (const id of args.campaignIds.slice(0, 50)) {
      const campaign = await ctx.db.get(id);
      if (!campaign || campaign.companyId !== args.companyId) continue;
      await ctx.db.patch(campaign._id, { platform: { status: args.lost ? "not_connected" : campaign.platform.status, source: args.source, checkedAt: Date.now(), detail: args.why.slice(0, 200) } });
    }
    return null;
  },
});

/** For the readers: what a payload's campaigns still are, so a campaign changed since queuing isn't read wrongly. */
export const stillReadable = internalQuery({
  args: { companyId: v.id("companies"), campaignIds: v.array(v.id("marketingCampaigns")) },
  handler: async (ctx, args) => {
    const out: { campaignId: Id<"marketingCampaigns">; externalId: string }[] = [];
    for (const id of args.campaignIds.slice(0, 50)) {
      const c = await ctx.db.get(id);
      if (c && c.companyId === args.companyId && (c.state === "launched" || c.state === "ended") && c.launch?.externalCampaignId) out.push({ campaignId: c._id, externalId: c.launch.externalCampaignId });
    }
    return out;
  },
});

