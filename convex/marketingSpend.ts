/**
 * The Owner's ad-spend authorization, and Stop Advertising (docs/marketing/02-execution.md).
 *
 * An Agent Controls level never says how much Marketing may spend. This does: for one campaign version, the Owner
 * writes a daily ceiling and the range a budget may move in, a monthly and a total limit, the dates, which steps
 * it covers and an optional emergency stop, reads them back as a sentence, and signs. Every spending step checks it
 * when it runs (lib/marketing/spend.ts spendVerdict). It ends when its date passes, when the Owner revokes it, when
 * a new version is approved, or when anyone who manages Marketing presses Stop Advertising. It is never revived:
 * spending again needs a new one.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent, type Actor } from "./lib/events";
import { authorizedResource } from "./lib/google/connection";
import { settle, SPENDS } from "./lib/marketing/execution";
import { spendTermsValidator } from "./lib/marketing/schema";
import { termsKey, termsProblem, termsSummary } from "./lib/marketing/spend";
import { systemPause } from "./marketingExecution";

const { companyQuery, managerMutation, ownerMutation } = entitledBuilders({ agent: "marketing" });

/** The sentence the Owner reads before signing: the screen shows it, and signing sends it back to prove it was read. */
export const preview = companyQuery({
  args: { terms: spendTermsValidator },
  handler: async (ctx, args) => {
    const problem = termsProblem(args.terms, Date.now());
    return { problem, summary: problem ? null : termsSummary(args.terms, ctx.company.timezone) };
  },
});

/** The Owner authorizes spending for the campaign's approved version. Any earlier authorization for it ends. */
export const authorize = ownerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), terms: spendTermsValidator, summary: v.string() },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the Owner authorizes ad spending.");
    const campaign = await ctx.db.get(args.campaignId);
    if (!campaign || campaign.companyId !== ctx.companyId) notFound();
    if (!campaign.approvedVersionId) throw userError("Approve the campaign before authorizing its spending.");
    if (campaign.state === "ended" || campaign.state === "archived") throw userError("The campaign has ended.");
    const version = await ctx.db.get(campaign.approvedVersionId);
    // A Meta campaign can be authorized only once Selestial made it there, paused: the Owner has seen exactly what would spend.
    const meta = campaign.execution?.platform === "meta" ? campaign.execution.meta : undefined;
    if (!meta && version?.stages.channel.channel !== "google_search") throw userError("Selestial runs Google Search campaigns only for now.");
    if (meta && campaign.execution!.versionId !== campaign.approvedVersionId) throw userError("The campaign in Meta was made from an earlier version. Duplicate this campaign and make the new version there.");
    const now = Date.now();
    const problem = termsProblem(args.terms, now);
    if (problem) throw userError(problem);
    const summary = termsSummary(args.terms, ctx.company.timezone);
    if (summary !== args.summary) throw userError("The terms changed since you read them. Read them again before authorizing.");
    const google = meta ? null : await authorizedResource(ctx, ctx.companyId, "ads_account");
    if (!meta && !google) throw userError("Connect Google Ads and choose its account first.");
    const accountId = meta ? meta.accountId : google!.externalId.replace(/-/g, "");
    await endAuthorizations(ctx, campaign._id, "superseded", byMember(ctx), "Replaced by a new authorization.");
    const id = await ctx.db.insert("marketingAdAuthorizations", {
      companyId: ctx.companyId,
      campaignId: campaign._id,
      versionId: campaign.approvedVersionId,
      platform: meta ? "meta" : "google",
      accountId,
      currency: "USD",
      terms: { ...args.terms, operations: [...new Set(args.terms.operations)] },
      summary,
      key: termsKey(campaign.approvedVersionId, args.terms),
      state: "active",
      authorizedBy: ctx.member._id,
      authorizedAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.spend_authorized", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: campaign._id }, data: { dailyCents: args.terms.dailyCents, totalCents: args.terms.totalCents } });
    return { authorizationId: id, summary };
  },
});

/** The Owner ends an authorization. A running campaign it covered is paused; nothing spends on it again without a new one. */
export const revoke = ownerMutation({
  windDown: true,
  args: { authorizationId: v.id("marketingAdAuthorizations") },
  handler: async (ctx, args) => {
    const auth = await ctx.db.get(args.authorizationId);
    if (!auth || auth.companyId !== ctx.companyId) notFound();
    if (auth.state !== "active") return null;
    await endAuthorizations(ctx, auth.campaignId, "revoked", byMember(ctx), "Revoked by the Owner.");
    const campaign = await ctx.db.get(auth.campaignId);
    if (campaign?.execution?.state === "active") await systemPause(ctx, campaign._id, "person", "Its ad-spend authorization was revoked.", byMember(ctx));
    return null;
  },
});

/**
 * Stop Advertising: every campaign Selestial runs for the company is paused at once, every ad-spend authorization
 * ends, and every spending step waiting or queued is cancelled. Anyone who manages Marketing can press it; turning
 * anything back on is the Owner's, with a new authorization. Campaigns a person launched in their own ad account
 * aren't Selestial's to touch, and the screen says so.
 */
export const stopAdvertising = managerMutation({
  windDown: true,
  args: {},
  handler: async (ctx) => {
    const by = byMember(ctx);
    const auths = await ctx.db.query("marketingAdAuthorizations").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "active")).take(200);
    const now = Date.now();
    for (const auth of auths) await ctx.db.patch(auth._id, { state: "stopped", endedAt: now, endedBy: by, endedWhy: "Stop Advertising." });
    let paused = 0;
    const launched = await ctx.db.query("marketingCampaigns").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "launched")).take(200);
    for (const campaign of launched) {
      if (campaign.execution?.state !== "active") continue;
      const result = await systemPause(ctx, campaign._id, "stop_advertising", "Stop Advertising.", by);
      if (result.ok) paused += 1;
    }
    let cancelled = 0;
    for (const state of ["awaiting_approval", "queued", "scheduled"] as const) {
      const waiting = await ctx.db.query("marketingActions").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", state)).take(200);
      for (const step of waiting) {
        if (!SPENDS.includes(step.kind)) continue;
        await settle(ctx, step, "cancelled", "Cancelled by Stop Advertising.");
        cancelled += 1;
      }
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.stop_advertising", actor: by, subject: { table: "companies", id: ctx.companyId }, data: { paused, authorizations: auths.length, cancelled } });
    return { paused, authorizations: auths.length, cancelled };
  },
});

async function endAuthorizations(ctx: MutationCtx, campaignId: Id<"marketingCampaigns">, state: "revoked" | "superseded", by: Actor, why: string) {
  const campaign = await ctx.db.get(campaignId);
  if (!campaign) return;
  const active = await ctx.db.query("marketingAdAuthorizations").withIndex("by_campaign_state", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaignId).eq("state", "active")).take(10);
  const now = Date.now();
  for (const auth of active) await ctx.db.patch(auth._id, { state, endedAt: now, endedBy: by, endedWhy: why });
}

/**
 * A campaign Selestial ran is ended: its authorization ends and every step still waiting or queued for it is cancelled,
 * so nothing can turn it on again. The caller has already made sure it isn't running.
 */
export async function endCampaignSpending(ctx: MutationCtx, campaignId: Id<"marketingCampaigns">, by: Actor) {
  const campaign = await ctx.db.get(campaignId);
  if (!campaign) return;
  await endAuthorizations(ctx, campaignId, "revoked", by, "The campaign was ended.");
  const steps = await ctx.db.query("marketingActions").withIndex("by_campaign", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaignId)).order("desc").take(100);
  for (const step of steps) if (step.state === "awaiting_approval" || step.state === "queued" || step.state === "scheduled") await settle(ctx, step, "cancelled", "Cancelled: the campaign was ended.");
}

/** A new version was approved: spending authorized for the earlier one covers nothing now. */
export async function supersedeAuthorizations(ctx: MutationCtx, campaignId: Id<"marketingCampaigns">, versionId: Id<"marketingCampaignVersions">, by: Actor) {
  const campaign = await ctx.db.get(campaignId);
  if (!campaign) return;
  const active = await ctx.db.query("marketingAdAuthorizations").withIndex("by_campaign_state", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaignId).eq("state", "active")).take(10);
  const now = Date.now();
  for (const auth of active) if (auth.versionId !== versionId) await ctx.db.patch(auth._id, { state: "superseded", endedAt: now, endedBy: by, endedWhy: "A new version of the campaign was approved." });
}
