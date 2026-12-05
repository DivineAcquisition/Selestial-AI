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

import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { companyQuery } from "./lib/builders";
import { workspaceState } from "./lib/marketing/access";
import { measure, readFunnel, type Measure } from "./lib/marketing/funnel";
import { CHANNEL_WORDS, PLATFORM_STATUS_WORDS } from "./lib/marketing/spec";
import { setupOf } from "./lib/marketing/records";
import { isManager } from "./lib/roles";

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
  };
}

/** Where visitors and inquiries came from over the last 90 days, from the company's own booking pages and Sales. */
async function sources(ctx: QueryCtx, companyId: Doc<"companies">["_id"], now: number) {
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
