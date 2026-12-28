/**
 * The organic content plan and the ad-use decisions on Creative Studio's assets. Selestial never posts: a person
 * approves a post, posts it themselves, and marks it posted with the link if they like.
 *
 * The rules for a post are the ads' rules: claims only from the company's confirmed list, no testimonial or
 * before-and-after made up in words, generated media labelled generated and never shown as real work, and a
 * real photo of a customer's home only with the permission Creative Studio already records.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { permitted, rightsOf } from "./lib/creative/rights";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { agentState, requireWorkspace, workspaceState } from "./lib/marketing/access";
import { claimProblems, type ClaimProblem } from "./lib/marketing/claims";
import { drafterConfigured } from "./lib/marketing/drafter";
import { firstPicture } from "./lib/marketing/face";
import { setupOf } from "./lib/marketing/records";
import { plannableMonths } from "./lib/marketing/runs";
import { CONTENT_CHANNEL_WORDS, CONTENT_CHANNELS, CONTENT_FORMATS, CONTENT_PILLAR_WORDS, CONTENT_PILLARS } from "./lib/marketing/spec";
import { isManager } from "./lib/roles";
import { literals } from "./lib/statuses";

const { companyQuery, managerMutation } = entitledBuilders({ agent: "marketing" });

type Ctx = QueryCtx | MutationCtx;
const line = (value: string | undefined, max: number) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const para = (value: string | undefined, max: number) => (value ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, max);

type AssetFact = { id: string; label: string; kind: string; generated: boolean; real: boolean; archived: boolean; notForAds: boolean; approved: boolean; permission: boolean };

async function assetsOf(ctx: Ctx, companyId: Id<"companies">, ids: readonly string[]): Promise<AssetFact[]> {
  const out: AssetFact[] = [];
  for (const raw of ids) {
    const id = ctx.db.normalizeId("mediaAssets", raw);
    const asset = id ? await ctx.db.get(id) : null;
    if (!asset || asset.companyId !== companyId) continue;
    const rights = await rightsOf(ctx, asset);
    out.push({ id: raw, label: asset.label, kind: asset.kind, generated: rights.generated || asset.generation !== undefined, real: rights.real, archived: asset.archivedAt !== undefined, notForAds: asset.adApproval?.state === "not_for_ads", approved: asset.adApproval?.state === "approved", permission: permitted(rights) });
  }
  return out;
}

/** The claims check on a post's words, against the company's confirmed claims. Approval and marking it posted run it. */
function postClaimProblems(item: Pick<Doc<"marketingContentItems">, "title" | "caption">, claims: Doc<"marketingSetups">["claims"], assets: AssetFact[]): string[] {
  const generated = assets.some((a) => a.generated);
  const realPhotos = assets.some((a) => a.real);
  return (claimProblems(`${item.title}\n${item.caption}`, claims, { generatedMedia: generated, realPhotos }) as ClaimProblem[]).map((problem) => problem.words);
}

/** What blocks a post's approval, in words. */
function postProblems(item: Pick<Doc<"marketingContentItems">, "title" | "caption" | "pillar" | "format" | "assetIds">, claims: Doc<"marketingSetups">["claims"], assets: AssetFact[]): string[] {
  const out: string[] = [];
  const realPhotos = assets.some((a) => a.real);
  out.push(...postClaimProblems(item, claims, assets));
  if (item.assetIds.length !== assets.length) out.push("An image or video it names is no longer in Creative Studio.");
  for (const asset of assets) {
    if (asset.archived) out.push(`"${asset.label}" is archived. Choose another, or restore it in Creative Studio.`);
    if (asset.notForAds) out.push(`"${asset.label}" is marked not for ads or posts.`);
    if (asset.real && !asset.permission) out.push(`"${asset.label}" is a real job photo without marketing permission. Record permission in Creative Studio first.`);
  }
  if (item.pillar === "proof" && !realPhotos) out.push("A real-results post needs a real photo or video from your own work. Generated images can't show results.");
  if ((item.format === "photo" || item.format === "carousel" || item.format === "video") && !assets.length) out.push(`A ${item.format} post needs an image or video from Creative Studio.`);
  return [...new Set(out)];
}

export const plan = companyQuery({
  args: { month: v.string() },
  handler: async (ctx, args) => {
    if (!/^\d{4}-\d{2}$/.test(args.month)) throw userError("Choose a month.");
    const rows = await ctx.db
      .query("marketingContentItems")
      .withIndex("by_company_month", (q) => q.eq("companyId", ctx.companyId).eq("month", args.month))
      .take(300);
    const claims = (await setupOf(ctx, ctx.companyId))?.claims ?? [];
    const items = [];
    for (const row of rows) {
      const assets = await assetsOf(ctx, ctx.companyId, row.assetIds);
      items.push({
        id: row._id,
        day: row.day,
        channel: row.channel,
        channelWords: CONTENT_CHANNEL_WORDS[row.channel],
        format: row.format,
        pillar: row.pillar,
        pillarWords: CONTENT_PILLAR_WORDS[row.pillar],
        title: row.title,
        caption: row.caption,
        assets,
        /** What the post would show: its first picture, when it has one that can be shown now. */
        picture: await firstPicture(ctx, ctx.companyId, row.assetIds),
        needs: row.needs,
        state: row.state,
        origin: row.origin,
        campaignId: row.campaignId ?? null,
        revision: row.revision,
        approvedAt: row.approvedAt ?? null,
        postedAt: row.postedAt ?? null,
        postedUrl: row.postedUrl ?? null,
        published: (row.publishing?.results ?? []).map((r) => ({ target: r.target, state: r.state, externalId: r.externalId ?? null, url: r.url ?? null, at: r.at, problem: r.problem ?? null })),
        scheduledFor: row.publishing?.scheduledFor ?? null,
        problems: row.state === "draft" || row.state === "approved" ? postProblems(row, claims, assets) : [],
      });
    }
    const runs = await ctx.db
      .query("marketingRuns")
      .withIndex("by_company_queued", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(20);
    const latest = runs.find((r) => r.kind === "content_plan" && r.month === args.month);
    return {
      month: args.month,
      items: items.sort((a, b) => a.day.localeCompare(b.day)),
      run: latest ? { id: latest._id, state: latest.state, steps: latest.steps, error: latest.error ?? null, result: latest.result ?? null } : null,
      /** The months a plan can be drafted for: this one and the next two, in the company's time zone. */
      months: plannableMonths(Date.now(), ctx.company.timezone),
      drafterReady: drafterConfigured(),
      canEdit: isManager(ctx.role),
      access: workspaceState(ctx.company),
      agent: agentState(ctx.company),
    };
  },
});

async function ownedItem(ctx: Ctx & { companyId: Id<"companies"> }, itemId: Id<"marketingContentItems">) {
  const row = await ctx.db.get(itemId);
  if (!row || row.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
  return row;
}

export const saveItem = managerMutation({
  fullPlan: true,
  args: {
    itemId: v.optional(v.id("marketingContentItems")),
    revision: v.optional(v.number()),
    day: v.string(),
    channel: literals(CONTENT_CHANNELS),
    format: literals(CONTENT_FORMATS),
    pillar: literals(CONTENT_PILLARS),
    title: v.string(),
    caption: v.string(),
    assetIds: v.array(v.string()),
    needs: v.array(v.string()),
    campaignId: v.optional(v.id("marketingCampaigns")),
  },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.day)) throw userError("Choose a day.");
    const title = line(args.title, 120);
    const caption = para(args.caption, 2200);
    if (!title) throw userError("Give the post a title.");
    const assets = await assetsOf(ctx, ctx.companyId, [...new Set(args.assetIds)].slice(0, 10));
    if (args.campaignId) {
      const campaign = await ctx.db.get(args.campaignId);
      if (!campaign || campaign.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    }
    const fields = { month: args.day.slice(0, 7), day: args.day, channel: args.channel, format: args.format, pillar: args.pillar, title, caption, assetIds: assets.map((a) => a.id), needs: [...new Set(args.needs.map((n) => line(n, 160)).filter(Boolean))].slice(0, 5), ...(args.campaignId ? { campaignId: args.campaignId } : {}) };
    const now = Date.now();
    if (!args.itemId) {
      const id = await ctx.db.insert("marketingContentItems", { companyId: ctx.companyId, ...fields, state: "draft", origin: "person", revision: 0, createdAt: now, updatedAt: now });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.post_added", actor: byMember(ctx), subject: { table: "marketingContentItems", id } });
      return id;
    }
    const row = await ownedItem(ctx, args.itemId);
    if (row.state === "posted" || row.state === "archived") throw userError(row.state === "posted" ? "It was posted. Duplicate it to make a new post." : "Restore it before changing it.");
    if (args.revision !== undefined && args.revision !== row.revision) throw userError("This post changed since you opened it. Reload to see the latest.");
    // A change to an approved post takes its approval away: what was approved is what gets posted.
    await ctx.db.patch(row._id, { ...fields, campaignId: args.campaignId, state: "draft", approvedBy: undefined, approvedAt: undefined, revision: row.revision + 1, updatedAt: now });
    return row._id;
  },
});

export const approveItem = managerMutation({
  fullPlan: true,
  args: { itemId: v.id("marketingContentItems"), revision: v.number() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedItem(ctx, args.itemId);
    if (row.state !== "draft") throw userError(row.state === "approved" ? "It is already approved." : "Only a draft post can be approved.");
    if (row.revision !== args.revision) throw userError("This post changed since you opened it. Review the latest before approving.");
    const claims = (await setupOf(ctx, ctx.companyId))?.claims ?? [];
    const problems = postProblems(row, claims, await assetsOf(ctx, ctx.companyId, row.assetIds));
    if (problems.length) throw userError(`Fix this before approving: ${problems.slice(0, 2).join(" ")}`);
    const now = Date.now();
    await ctx.db.patch(row._id, { state: "approved", approvedBy: ctx.member._id, approvedAt: now, needs: row.needs.filter((n) => !n.startsWith("Fix before approving:")), updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.post_approved", actor: byMember(ctx), subject: { table: "marketingContentItems", id: row._id } });
    return null;
  },
});

/**
 * A person posted it themselves and says so. Selestial checks nothing on the platform. The post's claims are checked
 * again against the claims confirmed now: one removed since approval stops it from being recorded as posted.
 */
export const markPosted = managerMutation({
  fullPlan: true,
  args: { itemId: v.id("marketingContentItems"), url: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const row = await ownedItem(ctx, args.itemId);
    if (row.state !== "approved") throw userError("Approve the post before marking it posted.");
    const claims = postClaimProblems(row, (await setupOf(ctx, ctx.companyId))?.claims ?? [], await assetsOf(ctx, ctx.companyId, row.assetIds));
    if (claims.length) throw userError(`A claim in this post no longer holds. ${claims.slice(0, 2).join(" ")} Edit the post and approve it again, then mark it posted.`);
    const url = line(args.url, 500);
    if (url && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(url)) throw userError("The link must be a full https:// address.");
    const now = Date.now();
    await ctx.db.patch(row._id, { state: "posted", postedAt: now, postedBy: ctx.member._id, ...(url ? { postedUrl: url } : {}), updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.post_recorded", actor: byMember(ctx), subject: { table: "marketingContentItems", id: row._id } });
    return null;
  },
});

export const setItemState = managerMutation({
  fullPlan: true,
  args: { itemId: v.id("marketingContentItems"), state: v.union(v.literal("skipped"), v.literal("archived"), v.literal("draft")) },
  handler: async (ctx, args) => {
    const row = await ownedItem(ctx, args.itemId);
    if (row.state === "posted" && args.state !== "archived") throw userError("A post that went out can only be archived.");
    await ctx.db.patch(row._id, { state: args.state, ...(args.state === "draft" ? { approvedBy: undefined, approvedAt: undefined } : {}), revision: row.revision + 1, updatedAt: Date.now() });
    return null;
  },
});

// ── Ad use of Creative Studio assets ───────────────────────────────────────────────────────────────

/**
 * An Owner or Manager decides whether an asset may be used in ads and posts. A real job photo needs the marketing
 * permission Creative Studio records first; a generated image can be approved but stays labelled generated.
 */
export const setAssetAdUse = managerMutation({
  fullPlan: true,
  args: { assetId: v.id("mediaAssets"), state: v.union(v.literal("approved"), v.literal("not_for_ads"), v.literal("undecided")), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const asset = await ctx.db.get(args.assetId);
    if (!asset || asset.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    if (args.state === "approved") {
      if (asset.archivedAt !== undefined) throw userError("Restore it before approving it for ads.");
      const rights = await rightsOf(ctx, asset);
      if (rights.broken) throw userError(`Something "${asset.label}" was made from is gone, so it can't be approved. Make it again from another photo.`);
      if (rights.real && !permitted(rights)) throw userError(asset.origin === "original" ? "This is a real job photo. Record the customer's permission to use it in marketing first." : "A real job photo in this has no permission to be used in marketing. Record it on the original photo first.");
    }
    const note = line(args.note, 200);
    await ctx.db.patch(asset._id, { adApproval: args.state === "undecided" ? undefined : { state: args.state, by: ctx.member._id, at: Date.now(), ...(note ? { note } : {}) } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.asset_ad_use", actor: byMember(ctx), subject: { table: "mediaAssets", id: asset._id }, data: { state: args.state } });
    return null;
  },
});
