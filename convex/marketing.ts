/**
 * Marketing (docs/marketing/00-architecture.md): setup, the Overview, campaigns and their versions, approval,
 * launch records and handoffs. Marketing prepares the work; the Owner launches it.
 *
 * Nothing in this file calls an ad platform. "Launched" is what a person told Selestial after launching the
 * campaign themselves, with the ids they copied; what the platform reports is kept apart (`platform`) and is
 * only ever written by a read (convex/marketingResults.ts).
 */
import { v } from "convex/values";

import { endCampaignSpending, supersedeAuthorizations } from "./marketingSpend";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { activeConnection } from "./lib/google/connection";
import { agentState, requireWorkspace, switchedOn, workspaceState } from "./lib/marketing/access";
import { currentMeta } from "./lib/marketing/connections";
import { editableVersion, ownedCampaign, problemsFor, startVersion, versionOf, versionsOf } from "./lib/marketing/campaigns";
import { drafterConfigured, STARTING_PLAYBOOK } from "./lib/marketing/drafter";
import { adFace } from "./lib/marketing/face";
import { measure, readFunnel } from "./lib/marketing/funnel";
import { launchPackage, type LaunchPackage } from "./lib/marketing/launch";
import { capacityAhead, opportunities, ratingOf, recentJobs } from "./lib/marketing/opportunities";
import { bookingPageUrl, campaignsLaunchedAs, kindsFromServices, newTrackingCode, ruleContext, servicesOf, setupOf } from "./lib/marketing/records";
import { createCampaignFor, HANDOFF_NAMES, handoffView, handOffFor } from "./lib/marketing/workspace";
import { claimStageProblems, cleanStage, completeness, markAfterSave } from "./lib/marketing/stages";
import {
  audienceStageValidator,
  CAMPAIGN_STATE_WORDS,
  CHANNEL_WORDS,
  CHANNELS,
  channelStageValidator,
  CLAIM_KINDS,
  creativeStageValidator,
  defaultTracking,
  GOAL_WORDS,
  GOALS,
  goalStageValidator,
  HANDOFF_AGENTS,
  OFFER_WORDS,
  offerStageValidator,
  PLATFORM_STATUS_WORDS,
  reviewStageValidator,
  SERVICE_KINDS,
  STAGE_WORDS,
  trackingStageValidator,
  type Stage,
  type Stages,
} from "./lib/marketing/spec";
import { keepVersion } from "./lib/playbookHistory";
import { isManager } from "./lib/roles";
import { salesSettings } from "./lib/sales/settings";
import { businessSettingsOf } from "./lib/settings/business";
import { literals } from "./lib/statuses";
import { queueReads } from "./marketingResults";

const { companyQuery, managerMutation } = entitledBuilders({ agent: "marketing" });

const DAY = 24 * 60 * 60 * 1000;
type Ctx = QueryCtx | MutationCtx;

// ── Small helpers ──────────────────────────────────────────────────────────────────────────────────

const line = (value: string | undefined, max: number) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const uniq = <T>(values: readonly T[]) => [...new Set(values)];
const zipLike = (value: string) => value.replace(/[^0-9A-Za-z -]/g, "").trim().toUpperCase().slice(0, 10);
const httpsOrEmpty = (value: string | undefined, label: string) => {
  const url = line(value, 500);
  if (url && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(url)) throw userError(`${label} must be a full https:// address.`);
  return url;
};

async function nameOf(ctx: Ctx, companyId: Id<"companies">, memberId: Id<"members"> | undefined): Promise<string | null> {
  if (!memberId) return null;
  const row = await ctx.db.get(memberId);
  return row && row.companyId === companyId ? row.name : null;
}

function campaignRow(campaign: Doc<"marketingCampaigns">, version: Doc<"marketingCampaignVersions"> | null) {
  return {
    id: campaign._id,
    name: campaign.name,
    goal: campaign.goal ?? null,
    goalWords: campaign.goal ? GOAL_WORDS[campaign.goal] : null,
    channel: campaign.channel ?? null,
    channelWords: campaign.channel ? CHANNEL_WORDS[campaign.channel] : "No channel yet",
    state: campaign.state,
    stateWords: CAMPAIGN_STATE_WORDS[campaign.state],
    platform: { ...campaign.platform, words: PLATFORM_STATUS_WORDS[campaign.platform.status] },
    trackingCode: campaign.trackingCode,
    version: version ? { number: version.number, state: version.state, origin: version.origin } : null,
    approved: campaign.approvedVersionId !== undefined,
    launchedAt: campaign.launch?.at ?? null,
    updatedAt: campaign.updatedAt,
  };
}

// ── Setup ──────────────────────────────────────────────────────────────────────────────────────────

/** What a new setup starts with, from the company's own records. Nothing here is confirmed until a person saves it. */
async function suggestedSetup(ctx: Ctx, company: Doc<"companies">) {
  const [services, website, rating] = await Promise.all([servicesOf(ctx, company._id), bookingPageUrl(ctx, company._id), ratingOf(ctx, company)]);
  const areas = businessSettingsOf(company).serviceAreas;
  return {
    serviceKinds: kindsFromServices(services),
    focusServiceKeys: services.slice(0, 3).map((s) => s.key),
    postalCodes: areas.slice(0, 200),
    website: website ?? "",
    maxPercentOff: salesSettings(company).discounts.maxPercent,
    claimSuggestions: rating && rating.count >= 5 ? [{ kind: "rating" as const, text: `Rated ${rating.stars.toFixed(1)} stars from ${rating.count} Google reviews`, why: "From your Google reviews as last read. Confirm it only if it is still true." }] : [],
    from: { services: services.length, areas: areas.length, bookingPage: website !== null, reviews: rating?.count ?? 0 },
  };
}

export const setup = companyQuery({
  args: {},
  handler: async (ctx) => {
    const [row, services, suggested] = await Promise.all([setupOf(ctx, ctx.companyId), servicesOf(ctx, ctx.companyId), suggestedSetup(ctx, ctx.company)]);
    return {
      setup: row
        ? {
            goals: row.goals,
            serviceKinds: row.serviceKinds,
            focusServiceKeys: row.focusServiceKeys,
            postalCodes: row.postalCodes,
            cities: row.cities,
            channels: row.channels,
            monthlyBudgetCents: row.monthlyBudgetCents ?? null,
            voice: row.voice,
            avoid: row.avoid,
            claims: await Promise.all(row.claims.map(async (c) => ({ id: c.id, kind: c.kind, text: c.text, confirmedAt: c.confirmedAt, confirmedBy: await nameOf(ctx, ctx.companyId, c.confirmedBy) }))),
            maxDollarOffCents: row.maxDollarOffCents ?? null,
            maxPercentOff: row.maxPercentOff ?? null,
            speedToLeadMinutes: row.speedToLeadMinutes ?? null,
            targetCostPerBookedCents: row.targetCostPerBookedCents ?? null,
            targetCostPerQualifiedCents: row.targetCostPerQualifiedCents ?? null,
            website: row.website ?? "",
            prefilled: row.prefilled,
            confirmedAt: row.confirmedAt ?? null,
            confirmedBy: await nameOf(ctx, ctx.companyId, row.confirmedBy),
            revision: row.revision,
          }
        : null,
      suggested,
      services: services.map((s) => ({ key: s.key, name: s.name, category: s.category, fromCents: s.fromCents })),
      serviceAreas: businessSettingsOf(ctx.company).serviceAreas,
      playbook: [...STARTING_PLAYBOOK],
      canEdit: isManager(ctx.role),
      access: workspaceState(ctx.company),
    };
  },
});

export const saveSetup = managerMutation({
  fullPlan: true,
  args: {
    revision: v.optional(v.number()),
    goals: v.array(literals(GOALS)),
    serviceKinds: v.array(literals(SERVICE_KINDS)),
    focusServiceKeys: v.array(v.string()),
    postalCodes: v.array(v.string()),
    cities: v.array(v.string()),
    channels: v.array(literals(CHANNELS)),
    monthlyBudgetCents: v.optional(v.number()),
    voice: v.string(),
    avoid: v.array(v.string()),
    maxDollarOffCents: v.optional(v.number()),
    maxPercentOff: v.optional(v.number()),
    speedToLeadMinutes: v.optional(v.number()),
    targetCostPerBookedCents: v.optional(v.number()),
    targetCostPerQualifiedCents: v.optional(v.number()),
    website: v.optional(v.string()),
    /** Fields the person accepted from the records without changing them. */
    prefilled: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const existing = await setupOf(ctx, ctx.companyId);
    if (existing && args.revision !== undefined && args.revision !== existing.revision) throw userError("Marketing's Playbook changed since you opened it. Reload to see the latest, then save again.");
    const published = new Set((await servicesOf(ctx, ctx.companyId)).map((s) => s.key));
    const bounded = (value: number | undefined, min: number, max: number, label: string) => {
      if (value === undefined) return undefined;
      if (!Number.isFinite(value) || value < min || value > max) throw userError(`${label} is out of range.`);
      return Math.round(value);
    };
    const now = Date.now();
    const fields = {
      goals: uniq(args.goals),
      serviceKinds: uniq(args.serviceKinds),
      focusServiceKeys: uniq(args.focusServiceKeys).filter((key) => published.has(key)).slice(0, 10),
      postalCodes: uniq(args.postalCodes.map(zipLike).filter(Boolean)).slice(0, 200),
      cities: uniq(args.cities.map((c) => line(c, 80)).filter(Boolean)).slice(0, 50),
      channels: uniq(args.channels),
      monthlyBudgetCents: bounded(args.monthlyBudgetCents, 0, 100_000_00, "The monthly budget"),
      voice: line(args.voice, 600),
      avoid: uniq(args.avoid.map((a) => line(a, 120)).filter(Boolean)).slice(0, 20),
      maxDollarOffCents: bounded(args.maxDollarOffCents, 0, 500_00, "The largest dollar discount"),
      maxPercentOff: bounded(args.maxPercentOff, 0, 90, "The largest percent discount"),
      speedToLeadMinutes: bounded(args.speedToLeadMinutes, 1, 1440, "The first-reply time"),
      targetCostPerBookedCents: bounded(args.targetCostPerBookedCents, 0, 5_000_00, "The target cost per booked job"),
      targetCostPerQualifiedCents: bounded(args.targetCostPerQualifiedCents, 0, 5_000_00, "The target cost per qualified lead"),
      website: httpsOrEmpty(args.website, "The website") || undefined,
      prefilled: uniq(args.prefilled.map((p) => line(p, 40))).slice(0, 20),
    };
    if (!fields.goals.length) throw userError("Choose at least one goal.");
    let id: Id<"marketingSetups">;
    if (existing) {
      id = existing._id;
      await ctx.db.replace(existing._id, { companyId: ctx.companyId, ...stripUndefined(fields), claims: existing.claims, confirmedBy: existing.confirmedBy ?? ctx.member._id, confirmedAt: existing.confirmedAt ?? now, revision: existing.revision + 1, createdAt: existing.createdAt, updatedAt: now });
    } else {
      id = await ctx.db.insert("marketingSetups", { companyId: ctx.companyId, ...stripUndefined(fields), claims: [], confirmedBy: ctx.member._id, confirmedAt: now, revision: 1, createdAt: now, updatedAt: now });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: existing ? "marketing.setup_changed" : "marketing.setup_confirmed", actor: byMember(ctx), subject: { table: "marketingSetups", id } });
    const keys = Object.keys(fields) as (keyof typeof fields)[];
    const before = existing ? Object.fromEntries(keys.map((key) => [key, existing[key]])) : {};
    await keepVersion(ctx, { companyId: ctx.companyId, agent: "marketing", memberId: ctx.member._id, before, after: { ...stripUndefined(fields), revision: (existing?.revision ?? 0) + 1 } });
    return { revision: (existing?.revision ?? 0) + 1 };
  },
});

function stripUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

async function setupForClaims(ctx: MutationCtx & { companyId: Id<"companies">; member: Doc<"members"> }): Promise<Doc<"marketingSetups">> {
  const row = await setupOf(ctx, ctx.companyId);
  if (row) return row;
  const now = Date.now();
  const id = await ctx.db.insert("marketingSetups", { companyId: ctx.companyId, goals: [], serviceKinds: [], focusServiceKeys: [], postalCodes: [], cities: [], channels: [], voice: "", avoid: [], claims: [], prefilled: [], revision: 0, createdAt: now, updatedAt: now });
  return (await ctx.db.get(id))!;
}

/**
 * A claim the company confirms it can make: insured, bonded, a guarantee in its own words. Ads may say only these.
 * The person confirming is recorded with it.
 */
export const confirmClaim = managerMutation({
  fullPlan: true,
  args: { kind: literals(CLAIM_KINDS), text: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const text = line(args.text, 200);
    if (text.length < 3) throw userError("Write the claim as the ads may say it.");
    const row = await setupForClaims(ctx);
    if (row.claims.length >= 30) throw userError("Up to 30 claims. Remove one you no longer use first.", "limit");
    if (row.claims.some((c) => c.text.toLowerCase() === text.toLowerCase())) throw userError("That claim is already confirmed.");
    const id = `c${Math.random().toString(36).slice(2, 10)}`;
    await ctx.db.patch(row._id, { claims: [...row.claims, { id, kind: args.kind, text, confirmedBy: ctx.member._id, confirmedAt: Date.now() }], revision: row.revision + 1, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.claim_confirmed", actor: byMember(ctx), subject: { table: "marketingSetups", id: row._id }, data: { kind: args.kind } });
    return id;
  },
});

export const removeClaim = managerMutation({
  fullPlan: true,
  args: { claimId: v.string() },
  handler: async (ctx, args) => {
    const row = await setupOf(ctx, ctx.companyId);
    if (!row || !row.claims.some((c) => c.id === args.claimId)) throw userError("Not found.", "not_found");
    await ctx.db.patch(row._id, { claims: row.claims.filter((c) => c.id !== args.claimId), revision: row.revision + 1, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.claim_removed", actor: byMember(ctx), subject: { table: "marketingSetups", id: row._id } });
    return null;
  },
});

// ── Overview ───────────────────────────────────────────────────────────────────────────────────────

export const overview = companyQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const [setupRow, services, recent, capacity, jobs, rating, ready] = await Promise.all([
      setupOf(ctx, ctx.companyId),
      servicesOf(ctx, ctx.companyId),
      ctx.db
        .query("marketingCampaigns")
        .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
        .order("desc")
        .take(200),
      capacityAhead(ctx, ctx.company, now).catch(() => null),
      recentJobs(ctx, ctx.company, now),
      ratingOf(ctx, ctx.company),
      ctx.db
        .query("cleaners")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "ready"))
        .take(500),
    ]);
    const counts = { draft: 0, in_review: 0, approved: 0, launched: 0, ended: 0, archived: 0 };
    for (const c of recent) counts[c.state] += 1;
    const live = recent.filter((c) => c.state !== "archived").slice(0, 6);
    const rows = await Promise.all(
      live.map(async (c) => {
        const version = await versionOf(ctx, c, c.currentVersionId);
        return { ...campaignRow(c, version), ad: await adFace(ctx, ctx.companyId, version) };
      }),
    );
    const cards = opportunities({ capacity, jobs, services, rating, readyCleaners: ready.length });
    const missing: string[] = [];
    if (!services.length) missing.push("No published services yet. Publish your services so campaigns can name real prices.");
    if (!businessSettingsOf(ctx.company).serviceAreas.length && !setupRow?.postalCodes.length) missing.push("No service area yet. Add the ZIP codes you serve so ads reach only people you can clean for.");
    if (jobs.completed < 10) missing.push(`${jobs.completed} completed visit${jobs.completed === 1 ? "" : "s"} in the last 90 days. With 10 or more, Marketing can say which services and areas earn most.`);
    if (!capacity) missing.push("Capacity could not be read, so no card says whether the schedule has room.");
    const reviews = await ctx.db
      .query("marketingReviews")
      .withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "open"))
      .order("desc")
      .take(5);
    const runs = await ctx.db
      .query("marketingRuns")
      .withIndex("by_company_queued", (q) => q.eq("companyId", ctx.companyId).gte("queuedAt", now - 7 * DAY))
      .order("desc")
      .take(8);
    const month = new Date(now).toISOString().slice(0, 7);
    const content = await ctx.db
      .query("marketingContentItems")
      .withIndex("by_company_month", (q) => q.eq("companyId", ctx.companyId).eq("month", month))
      .take(200);
    return {
      access: { workspace: workspaceState(ctx.company), agent: agentState(ctx.company) },
      drafterReady: drafterConfigured(),
      setup: { done: Boolean(setupRow?.confirmedAt && setupRow.goals.length), claims: setupRow?.claims.length ?? 0 },
      counts,
      campaigns: rows,
      opportunities: cards,
      /** The next ten days and whether a crew is free, from the same capacity check; null when it could not be read. */
      ahead: capacity?.ahead ?? null,
      missing,
      reviews: await Promise.all(reviews.map(async (r) => ({ id: r._id, campaignId: r.campaignId, campaign: (await ctx.db.get(r.campaignId))?.name ?? "Campaign", week: r.week, verdict: r.verdict, recommendation: r.recommendation }))),
      runs: runs.map((r) => ({ id: r._id, kind: r.kind, state: r.state, campaignId: r.campaignId ?? null, steps: r.steps, error: r.error ?? null, queuedAt: r.queuedAt, finishedAt: r.finishedAt ?? null })),
      content: { month, planned: content.filter((c) => c.state === "draft").length, approved: content.filter((c) => c.state === "approved").length, posted: content.filter((c) => c.state === "posted").length },
      playbook: [...STARTING_PLAYBOOK],
      canEdit: isManager(ctx.role),
    };
  },
});

// ── Campaigns ──────────────────────────────────────────────────────────────────────────────────────

export const campaigns = companyQuery({
  args: { view: v.optional(v.union(v.literal("active"), v.literal("archived"), v.literal("all"))) },
  handler: async (ctx, args) => {
    const view = args.view ?? "active";
    const rows = await ctx.db
      .query("marketingCampaigns")
      .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(300);
    const chosen = rows.filter((c) => (view === "all" ? true : view === "archived" ? c.state === "archived" : c.state !== "archived"));
    return {
      campaigns: await Promise.all(
        chosen.map(async (c) => {
          const version = await versionOf(ctx, c, c.currentVersionId);
          const o = version?.stages.offer;
          // The offer is what Promotions used to be: what the campaign promises, and until when.
          const offer = o && (o.kind || o.headline) ? { kind: o.kind ?? null, kindWords: o.kind ? OFFER_WORDS[o.kind] : null, headline: o.headline, terms: o.terms, expiresOn: o.expiresOn ?? null, amountCents: o.amountCents ?? null, percent: o.percent ?? null, addOn: o.addOn ?? null } : null;
          return { ...campaignRow(c, version), offer, ad: await adFace(ctx, ctx.companyId, version) };
        }),
      ),
      canEdit: isManager(ctx.role),
      access: workspaceState(ctx.company),
    };
  },
});

async function packageFor(ctx: Ctx, company: Doc<"companies">, campaign: Doc<"marketingCampaigns">, version: Doc<"marketingCampaignVersions">): Promise<LaunchPackage | null> {
  const channel = version.stages.channel.channel;
  if (!channel) return null;
  const services = await servicesOf(ctx, company._id);
  const assets: { id: string; label: string; kind: string; generated: boolean }[] = [];
  for (const raw of version.stages.creative.assetIds) {
    const id = ctx.db.normalizeId("mediaAssets", raw);
    const asset = id ? await ctx.db.get(id) : null;
    if (asset && asset.companyId === company._id) assets.push({ id: raw, label: asset.label, kind: asset.kind, generated: asset.origin === "generated" || asset.generation !== undefined });
  }
  return launchPackage({
    campaign: { name: campaign.name, trackingCode: campaign.trackingCode, channel },
    version: { number: version.number, stages: version.stages, approvedAt: version.approvedAt ?? null, approvedBy: await nameOf(ctx, company._id, version.approvedBy) },
    company: { name: company.name, timezone: company.timezone },
    services: services.map((s) => ({ key: s.key, name: s.name })),
    assets,
  });
}

/** One campaign: the version being worked on, what blocks approval, the launch package and the results. */
export const campaign = companyQuery({
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    const row = await ownedCampaign(ctx, args.campaignId);
    const [current, approved, versions] = await Promise.all([versionOf(ctx, row, row.currentVersionId), versionOf(ctx, row, row.approvedVersionId), versionsOf(ctx, row)]);
    const problems = current ? await problemsFor(ctx, ctx.company, current.stages) : [];
    const pkg = approved ? await packageFor(ctx, ctx.company, row, approved) : null;
    const funnel = row.launch ? measure({ ...(await readFunnel(ctx, ctx.companyId, row._id)), launchedAt: row.launch.at, now: Date.now() }) : null;
    const runs = await ctx.db
      .query("marketingRuns")
      .withIndex("by_company_campaign", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", row._id))
      .order("desc")
      .take(5);
    const reviews = await ctx.db
      .query("marketingReviews")
      .withIndex("by_campaign_week", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", row._id))
      .order("desc")
      .take(8);
    const handoffs = (
      await ctx.db
        .query("marketingHandoffs")
        .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
        .order("desc")
        .take(100)
    ).filter((h) => h.campaignId === row._id);
    const services = await servicesOf(ctx, ctx.companyId);
    const assetRows: { id: string; label: string; kind: string; origin: string; archived: boolean; adApproval: string | null; permission: boolean }[] = [];
    for (const raw of current?.stages.creative.assetIds ?? []) {
      const id = ctx.db.normalizeId("mediaAssets", raw);
      const asset = id ? await ctx.db.get(id) : null;
      if (asset && asset.companyId === ctx.companyId) assetRows.push({ id: raw, label: asset.label, kind: asset.kind, origin: asset.origin, archived: asset.archivedAt !== undefined, adApproval: asset.adApproval?.state ?? null, permission: asset.marketingPermission !== undefined });
    }
    return {
      campaign: {
        ...campaignRow(row, current),
        launch: row.launch ? { ...row.launch, by: await nameOf(ctx, ctx.companyId, row.launch.by) } : null,
        approvedAt: row.approvedAt ?? null,
        approvedBy: await nameOf(ctx, ctx.companyId, row.approvedBy),
        endedAt: row.endedAt ?? null,
        copiedFrom: row.copiedFrom ?? null,
        createdAt: row.createdAt,
      },
      current: current
        ? {
            id: current._id,
            number: current.number,
            state: current.state,
            origin: current.origin,
            stages: current.stages,
            marks: current.marks,
            revision: current.revision,
            note: current.note ?? null,
            submittedAt: current.submittedAt ?? null,
          }
        : null,
      approved: approved ? { id: approved._id, number: approved.number, approvedAt: approved.approvedAt ?? null, approvedBy: await nameOf(ctx, ctx.companyId, approved.approvedBy), same: approved._id === current?._id } : null,
      versions: await Promise.all(versions.map(async (ver) => ({ id: ver._id, number: ver.number, state: ver.state, origin: ver.origin, note: ver.note ?? null, createdAt: ver.createdAt, createdBy: await nameOf(ctx, ctx.companyId, ver.createdBy), approvedAt: ver.approvedAt ?? null }))),
      problems,
      complete: completeness(problems),
      stageWords: STAGE_WORDS,
      package: pkg,
      funnel,
      runs: runs.map((r) => ({ id: r._id, kind: r.kind, state: r.state, steps: r.steps, error: r.error ?? null, result: r.result ?? null, queuedAt: r.queuedAt, finishedAt: r.finishedAt ?? null })),
      reviews: reviews.map((r) => ({ id: r._id, week: r.week, verdict: r.verdict, findings: r.findings, recommendation: r.recommendation, metrics: r.metrics, state: r.state, suggestedHandoff: r.suggestedHandoff ? { ...r.suggestedHandoff, toName: HANDOFF_NAMES[r.suggestedHandoff.to] } : null, handoffSent: r.handoffId !== undefined, createdAt: r.createdAt })),
      handoffs: await Promise.all(handoffs.map((h) => handoffView(ctx, h))),
      services: services.map((s) => ({ key: s.key, name: s.name, category: s.category, fromCents: s.fromCents })),
      assets: assetRows,
      ad: await adFace(ctx, ctx.companyId, current),
      /** The approved version's ad: what the launch package is for, when a newer draft is open. */
      approvedAd: approved && approved._id !== current?._id ? await adFace(ctx, ctx.companyId, approved) : null,
      serviceAreas: businessSettingsOf(ctx.company).serviceAreas,
      drafterReady: drafterConfigured(),
      canEdit: isManager(ctx.role),
      access: { workspace: workspaceState(ctx.company), agent: agentState(ctx.company) },
    };
  },
});

export const createCampaign = managerMutation({
  fullPlan: true,
  args: {
    name: v.optional(v.string()),
    goal: v.optional(literals(GOALS)),
    serviceKind: v.optional(literals(SERVICE_KINDS)),
    channel: v.optional(literals(CHANNELS)),
    /** From an opportunity card: the ZIPs it found the work in. */
    postalCodes: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    return createCampaignFor(ctx, args);
  },
});

export const rename = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), name: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedCampaign(ctx, args.campaignId);
    const name = line(args.name, 120);
    if (!name) throw userError("Give the campaign a name.");
    await ctx.db.patch(row._id, { name, updatedAt: Date.now() });
    return null;
  },
});

const stageEdit = v.union(
  v.object({ stage: v.literal("goal"), value: goalStageValidator }),
  v.object({ stage: v.literal("audience"), value: audienceStageValidator }),
  v.object({ stage: v.literal("offer"), value: offerStageValidator }),
  v.object({ stage: v.literal("channel"), value: channelStageValidator }),
  v.object({ stage: v.literal("creative"), value: creativeStageValidator }),
  v.object({ stage: v.literal("tracking"), value: trackingStageValidator }),
  v.object({ stage: v.literal("review"), value: reviewStageValidator }),
);

/**
 * Saves one stage as a person wrote it. A version waiting for approval or approved is never changed: the save
 * starts a new draft from it. A save made from an older screen is refused instead of overwriting.
 */
export const saveStage = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), versionId: v.id("marketingCampaignVersions"), revision: v.number(), edit: stageEdit },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedCampaign(ctx, args.campaignId);
    if (row.state === "archived") throw userError("Restore the campaign before changing it.");
    if (row.currentVersionId !== args.versionId) throw userError("A newer version of this campaign was saved since you opened it. Reload to see it.");
    const opened = await versionOf(ctx, row, args.versionId);
    if (!opened) throw userError("Not found.", "not_found");
    if (opened.revision !== args.revision) throw userError("This campaign changed since you opened it. Reload to see the latest, then save again.");
    const version = await editableVersion(ctx, row, ctx.member._id, "copy");
    const stage = args.edit.stage as Stage;
    const now = Date.now();
    const stages: Stages = { ...version.stages, [stage]: cleanStage(stage, args.edit.value as never) };
    let marks = markAfterSave(version.marks, stage, "person", now);
    const patch: Partial<Doc<"marketingCampaigns">> = { updatedAt: now };
    if (stage === "goal") {
      patch.goal = stages.goal.goal;
      patch.serviceKind = stages.goal.serviceKind;
    }
    if (stage === "channel" && stages.channel.channel !== version.stages.channel.channel) {
      patch.channel = stages.channel.channel;
      // The tracking source and medium follow the channel until a person sets them.
      if (version.marks.tracking.state !== "edited") {
        stages.tracking = { ...stages.tracking, ...defaultTracking(stages.channel.channel) };
        marks = { ...marks, tracking: { state: "drafted", by: "agent", at: now } };
      }
    }
    await ctx.db.patch(version._id, { stages, marks, revision: version.revision + 1, updatedAt: now });
    await ctx.db.patch(row._id, patch);
    return { versionId: version._id, number: version.number, revision: version.revision + 1, newVersion: version._id !== opened._id };
  },
});

async function blockingFor(ctx: Ctx, company: Doc<"companies">, version: Doc<"marketingCampaignVersions">) {
  const problems = await problemsFor(ctx, company, version.stages);
  return problems.filter((p) => p.level === "block");
}

function refuseBlocked(blocks: { stage: Stage; words: string }[], verb: string) {
  if (!blocks.length) return;
  const first = blocks
    .slice(0, 3)
    .map((p) => `${STAGE_WORDS[p.stage].label}: ${p.words}`)
    .join(" ");
  throw userError(`Fix ${blocks.length === 1 ? "this" : `these ${blocks.length} things`} before you ${verb}. ${first}${blocks.length > 3 ? " …" : ""}`);
}

export const submitForReview = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), versionId: v.id("marketingCampaignVersions") },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedCampaign(ctx, args.campaignId);
    const version = await versionOf(ctx, row, args.versionId);
    if (!version || row.currentVersionId !== version._id) throw userError("Only the version being worked on can be sent for approval.");
    if (version.state !== "draft") throw userError("This version is already waiting for approval or approved.");
    refuseBlocked(await blockingFor(ctx, ctx.company, version), "send it for approval");
    const now = Date.now();
    await ctx.db.patch(version._id, { state: "in_review", submittedBy: ctx.member._id, submittedAt: now, updatedAt: now });
    const live = row.state === "launched" || row.state === "ended";
    await ctx.db.patch(row._id, { ...(live ? {} : { state: "in_review" as const }), updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.campaign_submitted", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: row._id }, data: { version: version.number } });
    return null;
  },
});

/**
 * An Owner or Manager approves a version. Approval makes the launch package; it launches nothing. A blocking
 * problem (an unconfirmed claim, a missing destination, an ad over the platform's limits) refuses it.
 */
export const approve = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), versionId: v.id("marketingCampaignVersions"), revision: v.number() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedCampaign(ctx, args.campaignId);
    if (row.state === "archived") throw userError("Restore the campaign before approving it.");
    const version = await versionOf(ctx, row, args.versionId);
    if (!version || row.currentVersionId !== version._id) throw userError("Only the version being worked on can be approved. Reload to see it.");
    if (version.revision !== args.revision) throw userError("This version changed since you opened it. Review the latest before approving.");
    if (version.state === "approved") return null;
    if (version.state === "superseded") throw userError("This version was replaced. Approve the current one.");
    refuseBlocked(await blockingFor(ctx, ctx.company, version), "approve it");
    const now = Date.now();
    const previous = await versionOf(ctx, row, row.approvedVersionId);
    if (previous && previous._id !== version._id) await ctx.db.patch(previous._id, { state: "superseded", updatedAt: now });
    await ctx.db.patch(version._id, { state: "approved", approvedBy: ctx.member._id, approvedAt: now, updatedAt: now });
    const live = row.state === "launched" || row.state === "ended";
    await ctx.db.patch(row._id, { approvedVersionId: version._id, approvedBy: ctx.member._id, approvedAt: now, ...(live ? {} : { state: "approved" as const }), updatedAt: now });
    // A new version is a material change: spending authorized for the old one covers nothing now.
    await supersedeAuthorizations(ctx, row._id, version._id, byMember(ctx));
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.campaign_approved", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: row._id }, data: { version: version.number, channel: version.stages.channel.channel ?? null } });
    return null;
  },
});

export const requestChanges = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), versionId: v.id("marketingCampaignVersions"), note: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedCampaign(ctx, args.campaignId);
    const version = await versionOf(ctx, row, args.versionId);
    if (!version || version.state !== "in_review") throw userError("Only a version waiting for approval can be sent back.");
    const note = line(args.note, 300);
    if (!note) throw userError("Say what should change.");
    const now = Date.now();
    await ctx.db.patch(version._id, { state: "draft", note, revision: version.revision + 1, updatedAt: now });
    const live = row.state === "launched" || row.state === "ended";
    await ctx.db.patch(row._id, { ...(live ? {} : { state: row.approvedVersionId ? ("approved" as const) : ("draft" as const) }), updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.changes_requested", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: row._id }, data: { version: version.number } });
    return null;
  },
});

const ID = /^[0-9]{1,25}$/;
const cleanIds = (values: readonly string[] | undefined, label: string) => {
  const out = uniq((values ?? []).map((value) => value.replace(/[\s-]/g, "")).filter(Boolean));
  if (out.length > 50) throw userError(`Up to 50 ${label}.`);
  for (const id of out) if (!ID.test(id)) throw userError(`${label[0].toUpperCase()}${label.slice(1)} are numbers, as the ad platform shows them. "${id.slice(0, 30)}" isn't one.`);
  return out;
};

/**
 * A person says they launched the approved version themselves, and gives the ids they copied from the platform so
 * results can be read and matched. Selestial checks nothing on the platform here and never changes the campaign.
 * The approved version's claims are checked again against the claims confirmed now, and a campaign id another
 * campaign of the company already has is refused.
 */
export const markLaunched = managerMutation({
  fullPlan: true,
  args: {
    campaignId: v.id("marketingCampaigns"),
    externalCampaignId: v.optional(v.string()),
    externalAdSetIds: v.optional(v.array(v.string())),
    externalAdIds: v.optional(v.array(v.string())),
    accountId: v.optional(v.string()),
    note: v.optional(v.string()),
    /** The day they launched it, YYYY-MM-DD, when it wasn't today. */
    launchedOn: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedCampaign(ctx, args.campaignId);
    if (row.state === "archived" || row.state === "ended") throw userError("This campaign has ended. Duplicate it to launch it again.");
    // The approved version is what was launched, even while a newer draft is being worked on.
    const approved = await versionOf(ctx, row, row.approvedVersionId);
    if (!approved) throw userError("Approve the campaign before recording its launch.");
    const channel = approved.stages.channel.channel;
    if (!channel) throw userError("The approved version has no channel.");
    // The claims check approval ran, again, against the claims confirmed now: a claim removed since approval stops
    // the launch from being recorded. Correcting the ids of the version already recorded as launched is not a launch.
    if (row.launch?.version !== approved.number) {
      const claims = claimStageProblems(approved.stages, await ruleContext(ctx, ctx.company, approved.stages.creative.assetIds));
      if (claims.length) {
        const named = claims
          .slice(0, 2)
          .map((p) => `${STAGE_WORDS[p.stage].label}: ${p.words}`)
          .join(" ");
        throw userError(`A claim in the approved version no longer holds. ${named} Edit the campaign and approve it again, then record its launch.`);
      }
    }
    const platform = channel.startsWith("meta") ? "meta" : channel.startsWith("google") ? "google" : "none";
    const [campaignId] = cleanIds(args.externalCampaignId ? [args.externalCampaignId] : [], "campaign ids");
    // One campaign per ad platform campaign id in a company, so results and leads for it are matched to one campaign.
    if (campaignId) {
      const taken = (await campaignsLaunchedAs(ctx, ctx.companyId, campaignId)).find((c) => c._id !== row._id);
      if (taken) throw userError(`Campaign id ${campaignId} is already recorded for another campaign, "${taken.name}". Each campaign in the ad platform has its own id: check the one you copied.`);
    }
    const adSets = cleanIds(args.externalAdSetIds, "ad set or ad group ids");
    const ads = cleanIds(args.externalAdIds, "ad ids");
    const accountRaw = (args.accountId ?? "").replace(/^act_/, "");
    const [accountId] = cleanIds(accountRaw ? [accountRaw] : [], "account ids");
    if (platform !== "none" && channel !== "google_lsa" && !campaignId) throw userError("Paste the campaign id from the ad platform, so Selestial can read its results. It's in the campaign's settings or the address bar.");
    let at = Date.now();
    if (args.launchedOn) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(args.launchedOn)) throw userError("Give the launch day as a date.");
      const day = Date.parse(`${args.launchedOn}T12:00:00Z`);
      if (!Number.isFinite(day) || day > at + DAY || day < at - 90 * DAY) throw userError("The launch day must be within the last 90 days.");
      at = day;
    }
    let connected = false;
    if (platform === "google") connected = (await activeConnection(ctx, ctx.companyId, "ads")) !== null;
    if (platform === "meta") connected = (await currentMeta(ctx, ctx.companyId))?.status === "connected";
    const now = Date.now();
    await ctx.db.patch(row._id, {
      state: "launched",
      launch: {
        at: row.launch?.at ?? at,
        by: ctx.member._id,
        version: approved.number,
        ...(campaignId ? { externalCampaignId: campaignId } : {}),
        externalAdSetIds: adSets,
        externalAdIds: ads,
        ...(accountId ? { accountId } : {}),
        ...(line(args.note, 300) ? { note: line(args.note, 300) } : {}),
      },
      platform: platform === "none" ? { status: "unknown", source: "none", detail: "Organic posts have no platform status." } : connected && campaignId ? { status: "unknown", source: platform, detail: "Not read yet." } : { status: "not_connected", source: platform, detail: channel === "google_lsa" ? "Local Services Ads results are entered by hand." : "Connect the ad account to read its status, or enter results by hand." },
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: row.launch ? "marketing.launch_updated" : "marketing.launch_recorded", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: row._id }, data: { version: approved.number, channel, externalCampaignId: campaignId ?? null } });
    // With the ad account connected, its first read is queued now: read-only, and only for this campaign's id.
    if (connected && campaignId && agentState(ctx.company).ok && (await switchedOn(ctx, ctx.companyId, "marketing.read_results"))) await queueReads(ctx, ctx.company, { campaignId: row._id, requestedBy: ctx.member._id });
    return null;
  },
});

/** A person stopped the campaign in the ad platform and says so here. Selestial stops reading its results daily. */
export const markEnded = managerMutation({
  windDown: true,
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedCampaign(ctx, args.campaignId);
    if (row.state !== "launched") throw userError("Only a launched campaign can be ended here.");
    // One Selestial runs in Google Ads is paused first, and ends once Google confirmed the pause: never with it running.
    if (row.execution && row.execution.state !== "paused" && row.execution.state !== "failed") throw userError("Selestial runs this campaign in Google Ads. Pause it on its Launch page first; once Google confirms the pause, you can end it.");
    if (row.execution) await endCampaignSpending(ctx, row._id, byMember(ctx));
    const now = Date.now();
    await ctx.db.patch(row._id, { state: "ended", endedAt: now, endedBy: ctx.member._id, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.campaign_ended", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: row._id } });
    return null;
  },
});

export const archive = managerMutation({
  windDown: true,
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    const row = await ownedCampaign(ctx, args.campaignId);
    if (row.state === "launched") throw userError("Stop it in the ad platform and mark it ended here before archiving it.");
    if (row.state === "archived") return null;
    const now = Date.now();
    await ctx.db.patch(row._id, { state: "archived", archivedAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.campaign_archived", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: row._id } });
    return null;
  },
});

export const restore = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedCampaign(ctx, args.campaignId);
    if (row.state !== "archived") return null;
    const state = row.launch ? ("ended" as const) : row.approvedVersionId && row.approvedVersionId === row.currentVersionId ? ("approved" as const) : ("draft" as const);
    await ctx.db.patch(row._id, { state, archivedAt: undefined, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.campaign_restored", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: row._id } });
    return null;
  },
});

/** A new campaign for another channel, from this one's current version. It gets its own tracking code. */
export const duplicate = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), channel: literals(CHANNELS) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedCampaign(ctx, args.campaignId);
    const source = await versionOf(ctx, row, row.currentVersionId);
    if (!source) throw userError("This campaign has nothing to copy.");
    const now = Date.now();
    const booking = await bookingPageUrl(ctx, ctx.companyId);
    const stages: Stages = JSON.parse(JSON.stringify(source.stages)) as Stages;
    const same = source.stages.channel.channel === args.channel;
    stages.channel = { ...stages.channel, channel: args.channel, destinationUrl: args.channel === "meta_lead_form" || args.channel === "google_lsa" ? "" : stages.channel.destinationUrl || booking || "" };
    if (!same) stages.creative = { primaryTexts: [], headlines: [], descriptions: [], assetIds: args.channel.startsWith("meta") || args.channel === "organic" ? stages.creative.assetIds : [], keywords: [], negativeKeywords: [], callouts: [] };
    stages.tracking = { ...stages.tracking, ...defaultTracking(args.channel), autoTagging: false, pixel: false };
    stages.review = { notes: "", checked: [] };
    const marks = { ...source.marks, channel: { state: "drafted" as const, by: "agent" as const, at: now }, tracking: { state: "drafted" as const, by: "agent" as const, at: now }, review: { state: "empty" as const, by: "person" as const, at: now }, ...(same ? {} : { creative: { state: "empty" as const, by: "person" as const, at: now } }) };
    const id = await ctx.db.insert("marketingCampaigns", {
      companyId: ctx.companyId,
      name: line(`${row.name} (${CHANNEL_WORDS[args.channel].split(" (")[0]})`, 120),
      ...(row.goal ? { goal: row.goal } : {}),
      ...(row.serviceKind ? { serviceKind: row.serviceKind } : {}),
      channel: args.channel,
      trackingCode: await newTrackingCode(ctx, ctx.companyId),
      state: "draft",
      platform: { status: "not_launched", source: "none" },
      copiedFrom: row._id,
      createdBy: ctx.member._id,
      createdAt: now,
      updatedAt: now,
    });
    await startVersion(ctx, (await ctx.db.get(id))!, stages, marks, { origin: "copy", by: ctx.member._id, note: `Copied from "${row.name}" version ${source.number}.` });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.campaign_duplicated", actor: byMember(ctx), subject: { table: "marketingCampaigns", id }, data: { from: row._id, channel: args.channel } });
    return id;
  },
});

/** Starts a new draft from an earlier version. The versions in between are kept. */
export const restoreVersion = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), versionId: v.id("marketingCampaignVersions") },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedCampaign(ctx, args.campaignId);
    if (row.state === "archived") throw userError("Restore the campaign before changing it.");
    const version = await versionOf(ctx, row, args.versionId);
    if (!version) throw userError("Not found.", "not_found");
    if (version._id === row.currentVersionId) return version._id;
    const made = await startVersion(ctx, row, version.stages, version.marks, { origin: "copy", by: ctx.member._id, note: `Restored from version ${version.number}.` });
    return made._id;
  },
});

// ── Handoffs ───────────────────────────────────────────────────────────────────────────────────────

export const handOff = managerMutation({
  fullPlan: true,
  args: { campaignId: v.optional(v.id("marketingCampaigns")), to: literals(HANDOFF_AGENTS), request: v.string(), evidence: v.array(v.string()) },
  handler: async (ctx, args) => handOffFor(ctx, { ...args, actor: byMember(ctx) }),
});

export const handoffs = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("marketingHandoffs")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(50);
    return Promise.all(rows.map((h) => handoffView(ctx, h)));
  },
});
