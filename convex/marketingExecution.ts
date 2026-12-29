/**
 * Marketing's external steps, carried out (docs/marketing/02-execution.md). lib/marketing/execution.ts prepares and
 * decides them; this hands each to the platform and records what the platform confirmed.
 *
 *  - Posts: Facebook Page and Instagram through Meta publishing (lib/marketing/metaPages.ts), Google Business Profile
 *    through the Google job runner (googleExecutors.ts, marketing_post). A post is published on a target only once
 *    the platform returns its id; an answer that was lost is looked for before anything is posted again.
 *  - Ads on Facebook and Instagram: made PAUSED, turned on and paused by convex/marketingMetaAds.ts, the only other file
 *    that changes an ad account. It claims each step here first, like every worker.
 *  - Google Search campaigns: created PAUSED through the existing Google Ads draft path (googleAds.ts createDraft and
 *    the ads_campaign job), then turned on, paused, resumed or re-budgeted by the marketing_ads job.
 *
 * Every worker calls `claim` first, which checks the step again at that moment: the company, Agent Controls, the
 * approval, what the step was prepared against and, for anything that spends, the ad-spend authorization.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { authorityFor } from "./lib/authority";
import { rank, type Level } from "./lib/permissionCatalog";
import { authorizedResource } from "./lib/google/connection";
import { reviewParent } from "./lib/google/business";
import { enqueue } from "./lib/google/jobs";
import { isOwner } from "./lib/roles";
import { noticeInApp } from "./lib/activation/notices";
import {
  activeAuthorization,
  campaignFacts,
  checkStep,
  draftOf,
  emergencyFor,
  firstPhotoUrl,
  googleAccounts,
  instructionsOf,
  launchProblem,
  levelWords,
  numbersOf,
  capacityFor,
  platformReady,
  prepareStep,
  publishingConnection,
  publishTargets,
  recordTarget,
  settle,
  SPENDS,
  spendCheck,
  stampOf,
  stepUnder,
  start,
  type Step,
} from "./lib/marketing/execution";
import { fingerprintOf, PLATFORM_NAME, providerLink, type Instructions } from "./lib/marketing/instructions";
import { MetaError, metaApp } from "./lib/marketing/meta";
import { liveGrant } from "./lib/marketing/metaGrants";
import { instagramPostsSince, pagePostsSince, pageToken, publishToInstagram, publishToPage } from "./lib/marketing/metaPages";
import { diagnose } from "./lib/marketing/metrics";
import { AD_PLATFORMS, DELIVERY, PAUSED_BY, PUBLISH_TARGETS, type MetaMade, type PublishTarget } from "./lib/marketing/schema";
import { literals } from "./lib/statuses";
import type { SpendOperation } from "./lib/marketing/spend";
import { unseal } from "./lib/recruiter/secrets";
import { createDraft } from "./googleAds";

const { companyQuery, managerMutation, ownerMutation } = entitledBuilders({ agent: "marketing" });

const MAX_ATTEMPTS = 5;
const UNCERTAIN_RECHECK_MS = 10 * 60 * 1000;
/** How long a pause may go unconfirmed before it is asked for again, and the Owner is told. */
const PAUSE_AGAIN_MS = 4 * 60 * 1000;
/** How often a running campaign is looked at: often on its first day, then every two hours. */
const OBSERVE_FIRST_DAY_MS = 20 * 60 * 1000;
const OBSERVE_MS = 2 * 60 * 60 * 1000;
/** A paused campaign nobody could look at for this long has lost its connection or its dates: a person asks for it. */
const PAUSED_LOOKED_AT_MS = 14 * 24 * 60 * 60 * 1000;
/** A Meta change whose worker went quiet this long ago is looked up like any lost answer. */
const QUIET_MS = 10 * 60 * 1000;
export { MAX_ATTEMPTS };
export const publishBinding = (id: Id<"marketingPublishConnections">) => `marketing-meta-pages:${id}`;
const targetsValidator = v.array(v.union(...PUBLISH_TARGETS.map((t) => v.literal(t))));

// ── Asking ───────────────────────────────────────────────────────────────────────────────────────

/** A person publishes an approved post now or at a time. Their own decision, as an Owner or Manager. */
export const publishPost = managerMutation({
  fullPlan: true,
  args: { itemId: v.id("marketingContentItems"), targets: targetsValidator, scheduledFor: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const result = await prepareStep(ctx, {
      companyId: ctx.companyId,
      kind: "publish_post",
      contentItemId: args.itemId,
      targets: args.targets,
      scheduledFor: args.scheduledFor,
      reason: args.scheduledFor ? "Scheduled by someone on your team." : "Published by someone on your team.",
      by: byMember(ctx),
      person: { memberId: ctx.member._id, owner: isOwner(ctx.role) },
    });
    if (!result.ok) throw userError(result.why);
    return result;
  },
});

/** Takes a scheduled post off the schedule. Nothing was published; it stays approved. */
export const unschedule = managerMutation({
  args: { actionId: v.id("marketingActions") },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.actionId);
    if (!step || step.companyId !== ctx.companyId) notFound();
    if (step.state !== "scheduled" && step.state !== "awaiting_approval") throw userError("Only a post that hasn't gone out can be taken off the schedule.");
    await settle(ctx, step, "cancelled", "Taken off the schedule by someone on your team. Nothing was published.");
    const item = step.contentItemId ? await ctx.db.get(step.contentItemId) : null;
    if (item?.publishing) await ctx.db.patch(item._id, { publishing: { ...item.publishing, scheduledFor: undefined }, updatedAt: Date.now() });
    return null;
  },
});

/**
 * The Owner creates an approved campaign in its ad account (paused), turns it on, turns it back on, or changes its daily
 * budget. Turning on and budgets need the campaign's ad-spend authorization too, whoever asks.
 */
export const campaignStep = ownerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), kind: v.union(v.literal("create_paused"), v.literal("activate"), v.literal("resume"), v.literal("adjust_budget")), dailyCents: v.optional(v.number()) },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the Owner can do this.");
    const result = await prepareStep(ctx, { companyId: ctx.companyId, kind: args.kind, campaignId: args.campaignId, dailyCents: args.dailyCents, reason: "Done by the Owner from the campaign's Launch page.", by: byMember(ctx), person: { memberId: ctx.member._id, owner: true } });
    if (!result.ok) throw userError(result.why);
    return result;
  },
});

/** Anyone who manages Marketing can pause a campaign Selestial created. It stops spending; turning it back on is the Owner's. */
export const pauseCampaign = managerMutation({
  windDown: true,
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    // systemPause trusts the campaign's own company (Stop Advertising and the sweep pass their own), so a person's
    // pause checks here that the campaign is this company's.
    const campaign = await ctx.db.get(args.campaignId);
    if (!campaign || campaign.companyId !== ctx.companyId) notFound();
    const result = await systemPause(ctx, args.campaignId, "person", "Paused by someone on your team.", byMember(ctx));
    if (!result.ok) throw userError(result.why);
    return result;
  },
});

/** A pause that doesn't wait for anyone: a person's, Stop Advertising's, or an emergency stop's. Pausing never spends. */
export async function systemPause(ctx: MutationCtx, campaignId: Id<"marketingCampaigns">, cause: (typeof PAUSED_BY)[number], reason: string, by: Doc<"marketingActions">["requestedBy"]) {
  const campaign = await ctx.db.get(campaignId);
  if (!campaign) return { ok: false as const, why: "That campaign no longer exists." };
  const checked = await checkStep(ctx, { companyId: campaign.companyId, kind: "pause", campaignId, byPerson: true }, Date.now());
  if (!checked.ok) return checked;
  // Written down first: until the platform confirms it, the campaign may still be spending, and the sweep keeps asking.
  const ex = checked.campaign!.execution!;
  await ctx.db.patch(campaignId, { execution: { ...ex, pauseWantedAt: Date.now(), pauseCause: ex.pauseWantedAt === undefined ? cause : ex.pauseCause, pauseWhy: ex.pauseWantedAt === undefined ? reason.slice(0, 300) : ex.pauseWhy } });
  const stamp = stampOf("pause", checked);
  const key = `pause:${stamp}:${cause}`;
  const { taken, existing } = await stepUnder(ctx, campaign.companyId, "pause", key);
  if (existing) return { ok: true as const, actionId: existing._id };
  const now = Date.now();
  const actionId = await ctx.db.insert("marketingActions", {
    companyId: campaign.companyId,
    kind: "pause",
    permission: "marketing.pause_paid_campaign",
    key: taken ? `${key}:${now}` : key,
    campaignId,
    stamp,
    dailyCents: checked.dailyCents,
    previous: checked.previous,
    next: "Paused",
    reason: reason.slice(0, 2000),
    authority: { level: cause === "person" ? "person" : cause },
    requestedBy: by,
    cause,
    state: "queued",
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  });
  await start(ctx, (await ctx.db.get(actionId))!);
  return { ok: true as const, actionId };
}

// ── Starting ─────────────────────────────────────────────────────────────────────────────────────

async function adsConnection(ctx: MutationCtx, companyId: Id<"companies">) {
  const rows = await ctx.db.query("googleConnections").withIndex("by_company_feature", (q) => q.eq("companyId", companyId).eq("feature", "ads")).take(5);
  return rows.find((row) => row.status === "connected") ?? null;
}

/** Hands a started step to whoever carries it out. */
export const dispatch = internalMutation({
  args: { actionId: v.id("marketingActions") },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.actionId);
    if (!step || step.state !== "queued") return null;
    const now = Date.now();
    if (step.kind === "publish_post") {
      const item = step.contentItemId ? await ctx.db.get(step.contentItemId) : null;
      const done = new Set((item?.publishing?.results ?? []).filter((r) => r.state === "published" && r.at >= step.createdAt).map((r) => r.target));
      const left = (step.targets ?? []).filter((t) => !done.has(t));
      await ctx.db.patch(step._id, { state: "running", updatedAt: now });
      if (left.some((t) => t !== "google_business")) await ctx.scheduler.runAfter(0, internal.marketingExecution.publishMeta, { actionId: step._id });
      if (left.includes("google_business")) {
        const rows = await ctx.db.query("googleConnections").withIndex("by_company_feature", (q) => q.eq("companyId", step.companyId).eq("feature", "business_profile")).take(5);
        const connection = rows.find((row) => row.status === "connected");
        if (!connection) await recordTarget(ctx, step, "google_business", { state: "failed", problem: "Google Business Profile isn't connected." });
        else await enqueue(ctx, { companyId: step.companyId, connectionId: connection._id, kind: "marketing_post", key: `marketing_post:${step._id}`, payload: { actionId: step._id }, again: true });
      }
      return null;
    }
    // A Meta campaign goes to its own gated worker (convex/marketingMetaAds.ts), which claims the step like every other.
    const target = step.campaignId ? await ctx.db.get(step.campaignId) : null;
    if (step.metaPlan || target?.execution?.platform === "meta") {
      if (step.kind === "create_paused") await ctx.scheduler.runAfter(0, internal.marketingMetaAds.begin, { actionId: step._id });
      else await ctx.scheduler.runAfter(0, internal.marketingMetaAds.change, { actionId: step._id });
      return null;
    }
    const connection = await adsConnection(ctx, step.companyId);
    if (!connection) {
      await settle(ctx, step, "failed", "Google Ads isn't connected.");
      return null;
    }
    if (step.kind === "create_paused") {
      await createPaused(ctx, step, connection._id);
      return null;
    }
    await enqueue(ctx, { companyId: step.companyId, connectionId: connection._id, kind: "marketing_ads", key: `marketing_ads:${step._id}`, payload: { actionId: step._id }, again: true });
    return null;
  },
});

/** The approved version as its platform will be told it, checked again now, or null once the step says why not. */
async function approvedInstructions(ctx: MutationCtx, step: Step) {
  const checked = await checkStep(ctx, { companyId: step.companyId, kind: "create_paused", campaignId: step.campaignId, byPerson: step.authority.level === "person" }, Date.now());
  if (!checked.ok || stampOf("create_paused", checked) !== step.stamp) {
    await settle(ctx, step, "cancelled", checked.ok ? "The campaign changed after this was prepared." : checked.why);
    return null;
  }
  const campaign = checked.campaign!;
  const version = (await ctx.db.get(campaign.approvedVersionId!))!;
  const out = await instructionsOf(ctx, campaign, version);
  if (out.ok) return { campaign, version, instructions: out.instructions, dailyCents: checked.dailyCents! };
  const accounts = version.stages.channel.channel === "google_search" ? await googleAccounts(ctx, step.companyId) : null;
  await settle(ctx, step, "failed", accounts && accounts.length > 1 && !campaign.target?.accountId ? "More than one Google Ads account is connected. Choose which one this campaign runs in, so it's clear where this goes." : accounts && !accounts.length ? "No Google Ads account is chosen in Settings › Integrations." : `Not created: ${out.problems.join(" ")}`);
  return null;
}

/** The approved version, as a Google Ads draft for the existing creation path, created paused by its job. */
async function createPaused(ctx: MutationCtx, step: Step, connectionId: Id<"googleConnections">) {
  const approved = await approvedInstructions(ctx, step);
  if (!approved || approved.instructions.platform !== "google") return;
  const { campaign, instructions: plan } = approved;
  const by = step.authority.decidedBy;
  const earlier = campaign.execution?.googleDraftId ? await ctx.db.get(campaign.execution.googleDraftId) : null;
  // The same plan tried before and not finished: the same draft and name again, so a campaign Google already made is found.
  if (campaign.execution?.state === "failed" && earlier?.exactAreas && earlier.state === "failed" && campaign.execution.versionId === campaign.approvedVersionId && earlier.accountId === plan.accountId && earlier.finalUrl === plan.finalUrl && earlier.totalBudgetCents === (plan.budget.kind === "total" ? plan.budget.totalCents : undefined)) {
    const at = Date.now();
    await ctx.db.patch(earlier._id, { state: "approved", problem: undefined, marketing: { campaignId: campaign._id, actionId: step._id }, updatedAt: at });
    await ctx.db.patch(campaign._id, { execution: { ...campaign.execution, state: "creating", updatedAt: at }, updatedAt: at });
    await ctx.db.patch(step._id, { state: "running", attempts: step.attempts + 1, updatedAt: at });
    await enqueue(ctx, { companyId: step.companyId, connectionId, kind: "ads_campaign", key: `ads_campaign:${earlier._id}`, payload: { draftId: earlier._id }, again: true, ...(by ? { requestedBy: by } : {}) });
    return;
  }
  let draftId: Id<"googleAdDrafts">;
  try {
    draftId = await createDraft(ctx, step.companyId, by, {
      accountId: plan.accountId,
      name: plan.name,
      dailyBudgetCents: approved.dailyCents,
      keywords: plan.keywords,
      keywordMatch: plan.keywordMatch,
      postalCodes: plan.postalCodes,
      cities: plan.cities,
      headline: plan.headlines[0] ?? approved.version.stages.offer.headline,
      description: plan.descriptions[0] ?? approved.version.stages.offer.promise,
      headlines: plan.headlines,
      descriptions: plan.descriptions,
      finalUrl: plan.finalUrl,
    });
  } catch (error) {
    const message = error instanceof Error && "data" in error ? String((error as { data?: { message?: string } }).data?.message ?? "") : "";
    await settle(ctx, step, "failed", `Not created: ${message || "the approved version can't be made into a Google Search campaign."}`);
    return;
  }
  const now = Date.now();
  const before = campaign.execution?.state === "paused" ? campaign.execution.googleDraftId : undefined;
  await ctx.db.patch(draftId, {
    state: "approved",
    ...(by ? { approvedBy: by } : {}),
    approvedBudgetCents: approved.dailyCents,
    marketing: { campaignId: campaign._id, actionId: step._id },
    // What the launch package always showed and the paused campaign used to leave out: exclusions, dates and a limit.
    negativeKeywords: plan.negativeKeywords,
    ...(plan.startOn ? { startOn: plan.startOn } : {}),
    ...(plan.endOn ? { endOn: plan.endOn } : {}),
    ...(plan.budget.kind === "total" ? { totalBudgetCents: plan.budget.totalCents } : {}),
    exactAreas: true,
    ...(before ? { replaces: before } : {}),
    updatedAt: now,
  });
  await ctx.db.patch(campaign._id, { execution: { platform: "google", googleDraftId: draftId, versionId: campaign.approvedVersionId!, state: "creating", dailyCents: approved.dailyCents, everRan: false, updatedAt: now }, updatedAt: now });
  await ctx.db.patch(step._id, { state: "running", attempts: step.attempts + 1, updatedAt: now });
  await enqueue(ctx, { companyId: step.companyId, connectionId, kind: "ads_campaign", key: `ads_campaign:${draftId}`, payload: { draftId }, ...(by ? { requestedBy: by } : {}) });
}

// ── Checked again, immediately before the platform ───────────────────────────────────────────────

export type Claim =
  | { ok: false; why: string }
  | { ok: true; kind: "meta"; targets: PublishTarget[]; caption: string; photoUrl: string | null; sealedToken: string; connectionId: Id<"marketingPublishConnections">; pageId: string; instagramId: string | null; since: number; reconcile: boolean }
  | { ok: true; kind: "business"; parent: string; caption: string; photoUrl: string | null; since: number }
  | { ok: true; kind: "meta_ads"; step: Step["kind"]; grantId: Id<"marketingMetaGrants">; sealedToken: string; simulated: boolean; accountId: string; campaignId: string; adSetId: string; adId: string; dailyCents: number; currentDailyCents: number; endsAt: number | null; managed: { creativeId: string; made: MetaMade } | null }
  | { ok: true; kind: "ads"; step: Step["kind"]; accountId: string; resourceName: string; loginCustomerId: string | null; dailyCents: number; draftId: Id<"googleAdDrafts">; managed: boolean };

/** Why a step can't go ahead now that Agent Controls changed, or null. A person's or an approved step stands. */
async function controlsChanged(ctx: MutationCtx, step: Step): Promise<string | null> {
  const level = step.authority.level;
  if (!level || step.authority.approvalId || step.authority.decidedBy || level === "person" || (PAUSED_BY as readonly string[]).includes(level)) return null;
  const now = await authorityFor(ctx, step.companyId, step.permission);
  if (now.kind !== "level") return now.kind === "unavailable" ? now.why : "Marketing can't do this now.";
  if (now.level === "off") return "It was turned Off in Agent Controls after this was prepared.";
  if (rank(now.level) < rank(level as Level)) return `Agent Controls changed to ${levelWords(now.level)} after this was prepared, so it waits to be asked again.`;
  return null;
}

export const claim = internalMutation({
  args: { actionId: v.id("marketingActions"), part: v.union(v.literal("meta"), v.literal("business"), v.literal("ads"), v.literal("meta_ads")) },
  handler: async (ctx, args): Promise<Claim> => {
    const step = await ctx.db.get(args.actionId);
    if (!step || (step.state !== "running" && step.state !== "queued")) return { ok: false, why: "It isn't waiting to run any more." };
    const now = Date.now();
    const stop = async (why: string): Promise<Claim> => {
      if (step.kind === "publish_post") {
        for (const target of partTargets(step, args.part)) await recordTarget(ctx, step, target, { state: "failed", problem: why });
      } else await settle(ctx, step, "cancelled", why);
      return { ok: false, why };
    };
    if (step.attempts >= MAX_ATTEMPTS) return stop(`Gave up after ${step.attempts} attempts.`);
    const changed = await controlsChanged(ctx, step);
    if (changed) return stop(changed);
    const item = step.contentItemId ? await ctx.db.get(step.contentItemId) : null;
    // A target already confirmed for this step isn't posted again.
    const confirmed = new Set((item?.publishing?.results ?? []).filter((r) => r.state === "published" && r.at >= step.createdAt).map((r) => r.target));
    const targets = partTargets(step, args.part).filter((t) => !confirmed.has(t));
    if (step.kind === "publish_post" && !targets.length) return { ok: false, why: "Already published." };
    const checked = await checkStep(ctx, { companyId: step.companyId, kind: step.kind, campaignId: step.campaignId, contentItemId: step.contentItemId, targets: step.kind === "publish_post" ? targets : undefined, dailyCents: step.dailyCents, byPerson: step.authority.level === "person" || step.cause !== undefined, ownSince: step.createdAt, again: step.attempts > 0 }, now);
    if (!checked.ok) return stop(checked.why);
    // Looking up its own lost answer: the campaign was marked as on meanwhile, so its stamp is a different one.
    const lookingUp = checked.campaign?.execution?.startUnsure === true && step.attempts > 0;
    if (!lookingUp && stampOf(step.kind, checked) !== step.stamp) return stop(step.kind === "publish_post" ? "The post was edited after it was approved for publishing." : "The campaign changed after this was prepared.");
    if (SPENDS.includes(step.kind)) {
      const { verdict, auth } = await spendCheck(ctx, checked.campaign!, { operation: step.kind as SpendOperation, dailyCents: checked.dailyCents!, currentDailyCents: checked.campaign!.execution?.dailyCents }, now);
      if (!verdict.ok) return stop(verdict.why);
      await ctx.db.patch(step._id, { authority: { ...step.authority, authorizationId: auth!._id } });
    }
    const wasUncertain = item?.publishing?.results.some((r) => targets.includes(r.target) && r.state === "uncertain" && r.at >= step.createdAt) ?? false;
    await ctx.db.patch(step._id, { state: "running", attempts: step.attempts + 1, updatedAt: now });
    if (args.part === "meta") {
      const connection = await publishingConnection(ctx, step.companyId);
      const page = connection?.pages.find((p) => p.id === connection.pageId);
      if (!connection?.sealedToken || !page) return stop("Meta publishing isn't connected.");
      return { ok: true, kind: "meta", targets, caption: item!.caption, photoUrl: await firstPhotoUrl(ctx, item!), sealedToken: connection.sealedToken, connectionId: connection._id, pageId: page.id, instagramId: page.instagramId ?? null, since: step.createdAt, reconcile: wasUncertain };
    }
    if (args.part === "business") {
      const location = await authorizedResource(ctx, step.companyId, "business_location");
      if (!location?.detail) return stop("Google Business Profile has no location connected.");
      return { ok: true, kind: "business", parent: reviewParent(location.detail, location.externalId), caption: item!.caption, photoUrl: await firstPhotoUrl(ctx, item!), since: step.createdAt };
    }
    const campaign = checked.campaign!;
    if (args.part === "meta_ads") {
      const made = campaign.execution?.meta;
      if (!made?.campaignId || !made.adSetId || !made.adId) return stop("The campaign isn't complete in Meta.");
      const grant = await liveGrant(ctx, step.companyId, "ads");
      if (!grant?.sealedToken || grant.assetId !== made.accountId) {
        // Nothing can be asked of Meta: a pause isn't done, and saying it was would be the dangerous answer.
        await settle(ctx, step, "failed", step.kind === "pause" ? "Not confirmed: Selestial no longer has access to this ad account. Pause it yourself in Ads Manager." : "The Meta ad account isn't connected any more.");
        return { ok: false, why: "No access to the ad account." };
      }
      const auth = SPENDS.includes(step.kind) ? await activeAuthorization(ctx, campaign) : null;
      return { ok: true, kind: "meta_ads", step: step.kind, grantId: grant._id, sealedToken: grant.sealedToken, simulated: grant.simulated ?? false, accountId: made.accountId, campaignId: made.campaignId, adSetId: made.adSetId, adId: made.adId, dailyCents: checked.dailyCents!, currentDailyCents: campaign.execution!.dailyCents, endsAt: auth?.terms.endsAt ?? null, managed: made.instructions && made.creativeId ? { creativeId: made.creativeId, made } : null };
    }
    const draft = campaign.execution?.googleDraftId ? await ctx.db.get(campaign.execution.googleDraftId) : null;
    if (!draft?.googleCampaign) return stop("The campaign isn't in Google Ads.");
    const account = (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", step.companyId).eq("kind", "ads_account")).take(20)).find((r) => r.externalId.replace(/-/g, "") === draft.accountId && r.access !== "lost");
    if (!account) return stop("The Google Ads account isn't connected any more.");
    return { ok: true, kind: "ads", step: step.kind, accountId: draft.accountId, resourceName: draft.googleCampaign, loginCustomerId: account.detail ?? null, dailyCents: checked.dailyCents!, draftId: draft._id, managed: draft.exactAreas === true };
  },
});

/**
 * The last look before one request that changes an ad account, for a step already claimed. Between the claim and the
 * request someone may have pressed Stop, revoked the authorization, approved another version or suspended the company.
 */
export const stillAllowed = internalMutation({
  args: { actionId: v.id("marketingActions") },
  handler: async (ctx, args): Promise<{ ok: true } | { ok: false; why: string }> => {
    const step = await ctx.db.get(args.actionId);
    if (!step || step.state !== "running" || !step.campaignId) return { ok: false, why: "It was stopped before it ran." };
    const campaign = await ctx.db.get(step.campaignId);
    const company = await ctx.db.get(step.companyId);
    if (!campaign?.execution || !company) return { ok: false, why: "That campaign no longer exists." };
    if (step.kind === "pause") return { ok: true };
    if (company.suspendedAt || company.closingAt) return { ok: false, why: "The company's account is suspended." };
    if (campaign.approvedVersionId !== campaign.execution.versionId) return { ok: false, why: "Another version was approved meanwhile." };
    const blocked = await platformReady(ctx, step.companyId, campaign.execution.platform);
    if (blocked) return { ok: false, why: blocked };
    const closed = await launchProblem(ctx, campaign, campaign.execution.platform);
    if (closed) return { ok: false, why: closed };
    if (SPENDS.includes(step.kind)) {
      const { verdict } = await spendCheck(ctx, campaign, { operation: step.kind as SpendOperation, dailyCents: step.dailyCents!, currentDailyCents: campaign.execution.dailyCents }, Date.now());
      if (!verdict.ok) return { ok: false, why: verdict.why };
    }
    return { ok: true };
  },
});

function partTargets(step: Step, part: "meta" | "business" | "ads" | "meta_ads"): PublishTarget[] {
  const targets = step.targets ?? [];
  return part === "meta" ? targets.filter((t) => t !== "google_business") : part === "business" ? targets.filter((t) => t === "google_business") : [];
}

// ── Recording what the platform said ────────────────────────────────────────────────────────────

export const targetResult = internalMutation({
  args: { actionId: v.id("marketingActions"), target: v.union(...PUBLISH_TARGETS.map((t) => v.literal(t))), state: v.union(v.literal("published"), v.literal("failed"), v.literal("uncertain")), externalId: v.optional(v.string()), url: v.optional(v.string()), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.actionId);
    if (!step || step.kind !== "publish_post") return null;
    if (args.state === "published" && !args.externalId) throw new Error("A post is published only with the platform's id for it.");
    await recordTarget(ctx, step, args.target, { state: args.state, externalId: args.externalId, url: args.url?.slice(0, 500), problem: args.problem });
    if (args.state === "published") await recordEvent(ctx, { companyId: step.companyId, type: "marketing.post_published", actor: { kind: "system" }, subject: { table: "companies", id: step.companyId }, data: { target: args.target, actionId: step._id } });
    return null;
  },
});

type AdChange = { outcome: "done" | "refused" | "uncertain"; /** On now, off now, or nobody can tell. */ on: boolean | null; dailyCents?: number; detail: string; actual?: string; differences?: string[] };
/**
 * What an ad platform said about one change, for Google and Meta alike: the step, the campaign and its record follow. A
 * start whose answer was lost counts as on, so a stop reaches it, and a pause is done only when the platform says so.
 * `differences`: what was found in the account that isn't what was approved, which stops it being turned on.
 */
export async function applyAdChange(ctx: MutationCtx, step: Step, said: AdChange) {
  const campaign = step.campaignId ? await ctx.db.get(step.campaignId) : null;
  if (step.state !== "running") {
    // Stopped while the request was on its way, and the platform turned it on anyway: it is paused again at once.
    if (campaign && said.on && step.kind !== "pause") await startedAnyway(ctx, campaign._id, said.dailyCents);
    return;
  }
  const now = Date.now();
  const ex = campaign?.execution;
  const starting = step.kind === "activate" || step.kind === "resume";
  const unsure = said.outcome === "uncertain" && starting && said.on === null;
  if (campaign && ex && (said.outcome === "done" || said.on !== null || unsure)) {
    const on = unsure || (said.on ?? ex.state === "active");
    const where = PLATFORM_NAME[ex.platform];
    const settled = { pauseWantedAt: undefined, pauseCause: undefined, pauseWhy: undefined, pauseToldAt: undefined };
    const began = on && !unsure;
    const daily = said.outcome === "done" ? said.dailyCents : undefined;
    const plan = daily && ex.meta?.instructions ? (JSON.parse(ex.meta.instructions) as Instructions) : null;
    await ctx.db.patch(campaign._id, {
      execution: {
        ...ex,
        state: on ? "active" : "paused",
        startUnsure: unsure || undefined,
        pausedBy: on ? undefined : step.kind === "pause" ? (step.cause ?? "marketing") : ex.pausedBy,
        everRan: ex.everRan || began,
        dailyCents: daily ?? ex.dailyCents,
        ...(plan?.budget.kind === "daily" ? { meta: { ...ex.meta!, instructions: fingerprintOf({ ...plan, budget: { ...plan.budget, dailyCents: daily } }) } } : {}),
        ...(on ? {} : settled),
        ...(starting && on ? { observed: { delivery: "unknown" as const, words: unsure ? `Asked to turn on. ${where} hasn't confirmed it yet, so it may be on.` : `Turned on. ${where} hasn't said yet whether it can show.`, at: now - OBSERVE_MS } } : step.kind === "pause" && !on ? { observed: { delivery: "paused" as const, words: `${where} confirmed it is paused.`, at: now } } : {}),
        updatedAt: now,
      },
      ...(ex.platform === "meta" ? { platform: { status: said.on === null ? ("unknown" as const) : on ? ("active" as const) : ("paused" as const), source: "meta" as const, checkedAt: now, detail: said.detail.slice(0, 200) } } : {}),
      // It has run from now, not from when it was made paused.
      ...(began && !ex.everRan && campaign.launch ? { launch: { ...campaign.launch, at: now } } : {}),
      updatedAt: now,
    });
    if (ex.googleDraftId) await ctx.db.patch(ex.googleDraftId, { state: on ? "active" : "created_paused", ...(daily ? { dailyBudgetCents: daily, approvedBudgetCents: daily } : {}), updatedAt: now });
  }
  // Just paused: what it spent is read once more, so the Owner sees it and a restart isn't judged on an old figure.
  if (said.outcome === "done" && step.kind === "pause" && campaign) await observeCampaign(ctx, (await ctx.db.get(campaign._id))!);
  if (said.differences?.length && campaign) await noteReadback(ctx, campaign._id, { matches: false, differences: said.differences, applied: [] });
  await settle(ctx, step, said.outcome === "done" ? "done" : said.outcome === "uncertain" ? "uncertain" : "failed", said.detail, said.actual);
  if (said.on && campaign && !(await activeAuthorization(ctx, campaign))) await systemPause(ctx, campaign._id, "emergency", "Its authorization ended while it was being turned on.", { kind: "system" });
}

/** Google Ads confirmed a change to a campaign, or refused it. */
export const adsResult = internalMutation({
  args: { actionId: v.id("marketingActions"), ok: v.boolean(), detail: v.string(), status: v.optional(v.union(v.literal("ENABLED"), v.literal("PAUSED"))), dailyCents: v.optional(v.number()), differences: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.actionId);
    if (step) await applyAdChange(ctx, step, { outcome: args.ok ? "done" : "refused", on: args.ok && args.status ? args.status === "ENABLED" : null, detail: args.detail, ...(args.dailyCents ? { dailyCents: args.dailyCents } : {}), ...(args.ok ? { actual: `${args.status ?? ""}${args.dailyCents ? ` at $${(args.dailyCents / 100).toFixed(2)} a day` : ""}`.trim() } : {}), ...(args.differences ? { differences: args.differences } : {}) });
    return null;
  },
});

async function startedAnyway(ctx: MutationCtx, campaignId: Id<"marketingCampaigns">, dailyCents?: number) {
  const campaign = await ctx.db.get(campaignId);
  if (!campaign?.execution || campaign.execution.state === "active") return;
  await ctx.db.patch(campaignId, { execution: { ...campaign.execution, state: "active", everRan: true, pausedBy: undefined, dailyCents: dailyCents ?? campaign.execution.dailyCents, updatedAt: Date.now() } });
  await systemPause(ctx, campaignId, "stop_advertising", "It was stopped while it was being turned on.", { kind: "system" });
}

export async function noteReadback(ctx: MutationCtx, campaignId: Id<"marketingCampaigns">, readback: { matches: boolean; differences: string[]; applied: string[] }) {
  const campaign = await ctx.db.get(campaignId);
  const ex = campaign?.execution;
  const kept = { at: Date.now(), matches: readback.matches, differences: readback.differences.slice(0, 12).map((d) => d.slice(0, 300)), applied: readback.applied.slice(0, 20).map((d) => d.slice(0, 120)) };
  if (ex?.googleDraftId) await ctx.db.patch(ex.googleDraftId, { readback: kept });
  else if (ex?.meta) await ctx.db.patch(campaignId, { execution: { ...ex, meta: { ...ex.meta, readback: kept } } });
}

/**
 * What a platform was seen doing with a campaign Selestial runs. The campaign's state follows what was seen, never a
 * request that was accepted: one someone turned off in the ad account shows as paused, and one turned on there without
 * an authorization here is paused again.
 */
export const observed = internalMutation({
  args: { campaignId: v.id("marketingCampaigns"), /** The Google Ads draft, or Meta's campaign id: a look at an earlier one is dropped. */ draftId: v.string(), delivery: literals(DELIVERY), words: v.string(), running: v.boolean(), /** Whether it was on or paused here when the look began. */ stateThen: v.optional(v.string()), resultsRead: v.optional(v.boolean()), readback: v.optional(v.object({ matches: v.boolean(), differences: v.array(v.string()), applied: v.array(v.string()) })), liveDailyCents: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const campaign = await ctx.db.get(args.campaignId);
    const ex = campaign?.execution;
    if (!campaign || !ex || (ex.googleDraftId ?? ex.meta?.campaignId) !== args.draftId || (ex.state !== "active" && ex.state !== "paused")) return null;
    // Turned on or paused here while the platform was being read: what was read is from before. Kept, a look from before an
    // emergency pause showed the campaign as on again, and the next one as paused by a person. The next look says how it is.
    if (args.stateThen !== undefined && args.stateThen !== ex.state) return null;
    const now = Date.now();
    const where = PLATFORM_NAME[ex.platform];
    // Eligible isn't delivering until someone was reported to have seen it. The reported rows say so.
    const seen = args.delivery === "eligible" && (await campaignFacts(ctx, campaign, (await ctx.db.get(campaign.companyId))!, now)).impressions > 0;
    const delivery = seen ? "delivering" : args.delivery;
    const busy = (await ctx.db.query("marketingActions").withIndex("by_campaign", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaign._id)).order("desc").take(20)).some((step) => step.state === "running" || step.state === "queued");
    const next = { ...ex, observed: { delivery, words: seen ? `${PLATFORM_NAME[ex.platform]} reported that people saw it.` : args.words, at: now }, ...(args.resultsRead ? { resultsReadAt: now } : {}), updatedAt: now };
    if (!busy && ex.startUnsure && args.running) Object.assign(next, { startUnsure: undefined, everRan: true });
    if (!busy && ex.state === "active" && !args.running) Object.assign(next, { state: "paused", startUnsure: undefined, pausedBy: ex.pauseCause ?? "person", pauseWantedAt: undefined, pauseCause: undefined, pauseWhy: undefined, pauseToldAt: undefined });
    if (!busy && ex.state === "paused" && args.running) Object.assign(next, { state: "active", everRan: true, pausedBy: undefined });
    await ctx.db.patch(campaign._id, { execution: next });
    if (args.readback) await noteReadback(ctx, campaign._id, args.readback);
    const link = { table: "marketingCampaigns", id: campaign._id, label: "Open the campaign", href: `/app/agents/marketing/${campaign.launchId ? `launch/${campaign.launchId}` : `campaigns/${campaign._id}`}` };
    const before = ex.observed?.delivery;
    if ((delivery === "rejected" || delivery === "blocked") && before !== delivery) await noticeInApp(ctx, { companyId: campaign.companyId, kind: "needs_information", agent: "marketing", headline: `${campaign.name} isn't showing`, summary: args.words, target: link, key: `ad-${delivery}:${args.draftId}` });
    if (next.state === "active") {
      const auth = await activeAuthorization(ctx, campaign);
      if (!auth && ex.state === "paused") await noticeInApp(ctx, { companyId: campaign.companyId, kind: "needs_information", agent: "marketing", headline: `${campaign.name} was turned on in ${where}`, summary: `Nobody allowed it to spend here, so Selestial is pausing it again. It may have spent since it was turned on: check ${where}, and who can change that account.`, target: link, key: `ad-on-outside:${args.draftId}:${Math.floor(now / (24 * 60 * 60 * 1000))}` });
      if (!auth) await systemPause(ctx, campaign._id, "emergency", ex.state === "paused" ? `It was turned on in ${where} without an ad-spend authorization here.` : "It has no ad-spend authorization.", { kind: "system" });
      else if (args.liveDailyCents !== undefined && args.liveDailyCents > auth.terms.dailyCents) await systemPause(ctx, campaign._id, "emergency", `Its budget in ${where} was raised above what you authorized.`, { kind: "system" });
      else if (args.readback && !args.readback.matches) await noticeInApp(ctx, { companyId: campaign.companyId, kind: "needs_information", agent: "marketing", headline: `${campaign.name} was changed in ${where}`, summary: args.readback.differences.slice(0, 2).join(" "), target: link, key: `ad-changed:${args.draftId}:${args.readback.differences.join("|").slice(0, 80)}` });
    }
    return null;
  },
});

/** What an ad account said about itself: read before a campaign is made in it, and whenever a launch asks. */
export const accountChecked = internalMutation({
  args: { companyId: v.id("companies"), platform: literals(AD_PLATFORMS), accountId: v.string(), name: v.optional(v.string()), currency: v.optional(v.string()), timezone: v.optional(v.string()), standing: v.union(v.literal("active"), v.literal("blocked"), v.literal("unknown")), billing: v.union(v.literal("ready"), v.literal("missing"), v.literal("unknown")), test: v.optional(v.boolean()), detail: v.optional(v.string()), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const held = await ctx.db.query("marketingAdAccounts").withIndex("by_company_account", (q) => q.eq("companyId", args.companyId).eq("platform", args.platform).eq("accountId", args.accountId)).first();
    const row = { ...args, name: args.name || held?.name || "", queuedAt: undefined, checkedAt: Date.now() };
    if (held) await ctx.db.replace(held._id, row);
    else await ctx.db.insert("marketingAdAccounts", row);
    return null;
  },
});

// ── Meta: Facebook Page and Instagram ────────────────────────────────────────────────────────────

const same = (a: string, b: string) => a.trim().replace(/\s+/g, " ") === b.trim().replace(/\s+/g, " ");

export const publishMeta = internalAction({
  args: { actionId: v.id("marketingActions") },
  handler: async (ctx, args): Promise<null> => {
    const claimed: Claim = await ctx.runMutation(internal.marketingExecution.claim, { actionId: args.actionId, part: "meta" });
    if (!claimed.ok || claimed.kind !== "meta") return null;
    const record = (target: PublishTarget, state: "published" | "failed" | "uncertain", extra: { externalId?: string; url?: string | null; problem?: string } = {}) =>
      ctx.runMutation(internal.marketingExecution.targetResult, { actionId: args.actionId, target, state, ...(extra.externalId ? { externalId: extra.externalId } : {}), ...(extra.url ? { url: extra.url } : {}), ...(extra.problem ? { problem: extra.problem } : {}) });
    const app = metaApp();
    const token = app ? await unseal(claimed.sealedToken, publishBinding(claimed.connectionId)) : null;
    if (!app || !token) {
      for (const target of claimed.targets) await record(target, "failed", { problem: app ? "The stored Meta access can't be opened. Reconnect Meta publishing." : "Meta isn't set up on this deployment." });
      return null;
    }
    let page: string;
    try {
      page = await pageToken(app, token, claimed.pageId);
    } catch (error) {
      for (const target of claimed.targets) await record(target, error instanceof MetaError && error.retryable ? "uncertain" : "failed", { problem: error instanceof MetaError ? error.message : "Meta couldn't be reached." });
      return null;
    }
    for (const target of claimed.targets) {
      try {
        // An earlier attempt whose answer was lost: find the post before posting again.
        if (claimed.reconcile) {
          if (target === "facebook") {
            const found = (await pagePostsSince(app, page, claimed.pageId, claimed.since)).find((p) => same(p.message, claimed.caption));
            if (found) {
              await record(target, "published", { externalId: found.id, url: found.url });
              continue;
            }
          } else if (claimed.instagramId) {
            const found = (await instagramPostsSince(app, page, claimed.instagramId, claimed.since)).find((p) => same(p.caption, claimed.caption));
            if (found) {
              await record(target, "published", { externalId: found.id, url: found.url });
              continue;
            }
          }
        }
        const made =
          target === "facebook"
            ? await publishToPage(app, page, claimed.pageId, { message: claimed.caption, ...(claimed.photoUrl ? { photoUrl: claimed.photoUrl } : {}) })
            : claimed.instagramId && claimed.photoUrl
              ? await publishToInstagram(app, page, claimed.instagramId, { caption: claimed.caption, photoUrl: claimed.photoUrl })
              : null;
        if (!made) await record(target, "failed", { problem: "Instagram needs a photo and a connected account." });
        else await record(target, "published", { externalId: made.id, url: made.url });
      } catch (error) {
        // "server": the request may have reached Meta. It is looked for before anything is posted again.
        const uncertain = error instanceof MetaError ? error.kind === "server" : true;
        await record(target, uncertain ? "uncertain" : "failed", { problem: error instanceof MetaError ? error.message : "Meta couldn't be reached." });
      }
    }
    return null;
  },
});

// ── The sweep: scheduled posts, uncertain answers, ended authorizations, emergency stops ─────────

/** How soon a Meta campaign step nobody could confirm is looked at again. A pause is looked at on every sweep. */
const META_RECHECK_MS = 4 * 60 * 1000;

/**
 * A Meta campaign step whose answer was lost: it is read back, and asked for again only if it didn't happen. A pause that
 * still can't be confirmed is said to be exactly that, with the way to do it by hand, and the campaign stays marked as on
 * so the next sweep asks again.
 */
async function recheckMeta(ctx: MutationCtx, step: Step, now: number) {
  if (now - step.updatedAt < META_RECHECK_MS) return;
  if (step.attempts >= MAX_ATTEMPTS) {
    const campaign = step.campaignId ? await ctx.db.get(step.campaignId) : null;
    // Trying again picks up what this try already made.
    if (step.kind === "create_paused" && campaign?.execution?.state === "creating") await ctx.db.patch(campaign._id, { execution: { ...campaign.execution, state: "failed", updatedAt: now }, updatedAt: now });
    await settle(ctx, step, "failed", step.kind === "pause" ? "Unable to confirm the pause with Meta. Open Ads Manager and check that the campaign is off." : step.kind === "create_paused" ? "Couldn't confirm with Meta what was made. Nothing is on. Check Ads Manager for an unfinished, paused campaign." : "Couldn't confirm with Meta whether this happened. Check Ads Manager.");
    if (step.kind === "pause" && campaign && campaign.execution?.pauseToldAt === undefined) await noticeInApp(ctx, { companyId: step.companyId, kind: "needs_information", agent: "marketing", headline: `Check that "${campaign.name}" is off`, summary: "Selestial asked Meta to pause it and couldn't confirm it. Look in Ads Manager: it may still be spending.", target: { table: "marketingCampaigns", id: campaign._id, label: campaign.name, href: `/app/agents/marketing/campaigns/${campaign._id}?stage=launch` }, key: `meta-pause-unconfirmed:${step._id}` });
    return;
  }
  await ctx.db.patch(step._id, { state: "queued", updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.marketingExecution.dispatch, { actionId: step._id });
}

/** How many running campaigns the sweep checks against their limits itself. The rest are each checked in a step of their own. */
const WATCH_HERE = 3;

/**
 * Every active ad-spend authorization, a page at a time, however many companies advertise. What a campaign spent is added up
 * from its whole record, so a step that did it for many of them could ask for more than one step may read, and then
 * nobody's limits were kept.
 */
async function watchSpending(ctx: MutationCtx, cursor: string | null, here: number): Promise<void> {
  const live = await ctx.db.query("marketingAdAuthorizations").withIndex("by_state_end", (q) => q.eq("state", "active")).paginate({ cursor, numItems: 100 });
  if (!live.isDone) await ctx.scheduler.runAfter(0, internal.marketingExecution.watchMore, { cursor: live.continueCursor });
  for (const [i, { campaignId }] of live.page.entries()) {
    if (i >= here) {
      await ctx.scheduler.runAfter(0, internal.marketingExecution.keepLimits, { campaignId });
      continue;
    }
    try {
      await ctx.runMutation(internal.marketingExecution.keepLimits, { campaignId });
    } catch {
      // Tried again in a step of its own, where its error is seen and stops nobody else's.
      await ctx.scheduler.runAfter(0, internal.marketingExecution.keepLimits, { campaignId });
    }
  }
}

export const watchMore = internalMutation({
  args: { cursor: v.string() },
  handler: async (ctx, args): Promise<void> => watchSpending(ctx, args.cursor, 0),
});

/** One running campaign against its Owner's emergency stop and limits: past one, it is paused at once. */
export const keepLimits = internalMutation({
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args): Promise<void> => {
    const campaign = await ctx.db.get(args.campaignId);
    const why = campaign ? await emergencyFor(ctx, campaign, Date.now()) : null;
    if (!campaign || !why) return;
    const paused = await systemPause(ctx, campaign._id, "emergency", `Paused at once: ${why}`, { kind: "system" });
    if (paused.ok) await recordEvent(ctx, { companyId: campaign.companyId, type: "marketing.emergency_pause", actor: { kind: "system" }, subject: { table: "marketingCampaigns", id: campaign._id }, data: { why: why.slice(0, 200) } });
  },
});

export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db.query("marketingActions").withIndex("by_state_run", (q) => q.eq("state", "scheduled").lte("runAt", now)).take(50);
    for (const step of due) await start(ctx, { ...step, runAt: now });
    // A post whose answer was lost is looked for, then posted only if it isn't there.
    const uncertain = await ctx.db.query("marketingActions").withIndex("by_state_run", (q) => q.eq("state", "uncertain")).take(50);
    for (const step of uncertain) {
      if (step.kind !== "publish_post") {
        await recheckMeta(ctx, step, now);
        continue;
      }
      if (now - step.updatedAt < UNCERTAIN_RECHECK_MS) continue;
      if (step.attempts >= MAX_ATTEMPTS) {
        await settle(ctx, step, "failed", "Couldn't confirm with the platform whether it was published. Check the account before posting it again.");
        continue;
      }
      await ctx.db.patch(step._id, { state: "queued", updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.marketingExecution.dispatch, { actionId: step._id });
    }
    // A Meta change whose worker stopped reporting isn't known to have happened, or not to have.
    const quiet = await ctx.db.query("marketingActions").withIndex("by_state_run", (q) => q.eq("state", "running")).take(200);
    for (const step of quiet) if (step.campaignId && now - step.updatedAt >= QUIET_MS && (await ctx.db.get(step.campaignId))?.execution?.platform === "meta") await ctx.db.patch(step._id, { state: "uncertain", result: "The worker stopped reporting, so it isn't known yet whether this happened.", updatedAt: now });
    // An authorization that ended stops its campaign. Nothing spends past the end date the Owner set.
    const ended = await ctx.db.query("marketingAdAuthorizations").withIndex("by_state_end", (q) => q.eq("state", "active").lte("terms.endsAt", now)).take(50);
    for (const auth of ended) {
      await ctx.db.patch(auth._id, { state: "expired", endedAt: now, endedBy: { kind: "system" }, endedWhy: "Its end date passed." });
      const campaign = await ctx.db.get(auth.campaignId);
      if (campaign?.execution?.state === "active") await systemPause(ctx, campaign._id, "emergency", "Its ad-spend authorization ended, so it was paused.", { kind: "system" });
    }
    // The Owner's emergency stop, and the monthly and total limits, against what Google last reported.
    await watchSpending(ctx, null, WATCH_HERE);
    // A pause nobody confirmed: asked for again until the platform says it is paused. The Owner is told, with the way in.
    const unconfirmed = await ctx.db.query("marketingCampaigns").withIndex("by_pause_wanted", (q) => q.gt("execution.pauseWantedAt", 0).lte("execution.pauseWantedAt", now - PAUSE_AGAIN_MS)).take(50);
    for (const campaign of unconfirmed) {
      const ex = campaign.execution!;
      if (ex.state !== "active") continue;
      const waiting = (await ctx.db.query("marketingActions").withIndex("by_campaign", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaign._id)).order("desc").take(20)).some((step) => step.kind === "pause" && (step.state === "queued" || step.state === "running" || step.state === "uncertain"));
      if (ex.pauseToldAt === undefined) {
        await noticeInApp(ctx, { companyId: campaign.companyId, kind: "needs_information", agent: "marketing", headline: `${campaign.name} may still be spending`, summary: `Selestial asked ${PLATFORM_NAME[ex.platform]} to pause it and couldn't confirm that. It keeps trying. To be sure now, pause it yourself in ${PLATFORM_NAME[ex.platform]}.`, target: { table: "marketingCampaigns", id: campaign._id, label: "Open the campaign", href: `/app/agents/marketing/${campaign.launchId ? `launch/${campaign.launchId}` : `campaigns/${campaign._id}`}` }, key: `pause-unconfirmed:${campaign._id}:${ex.pauseWantedAt}` });
        await ctx.db.patch(campaign._id, { execution: { ...ex, pauseToldAt: now } });
      }
      if (!waiting) await systemPause(ctx, campaign._id, ex.pauseCause ?? "emergency", ex.pauseWhy ?? "Asked for again.", { kind: "system" });
    }
    // Every running campaign is looked at, so what the screens say is what the platform was seen doing.
    const running = await ctx.db.query("marketingCampaigns").withIndex("by_execution", (q) => q.eq("execution.state", "active")).take(100);
    for (const campaign of running) {
      const ex = campaign.execution!;
      const every = now - (campaign.launch?.at ?? 0) < 24 * 60 * 60 * 1000 ? OBSERVE_FIRST_DAY_MS : OBSERVE_MS;
      if (ex.observed && now - ex.observed.at < every) continue;
      await observeCampaign(ctx, campaign);
    }
    // And every paused one until its last day, as often: someone can turn it on in the ad account itself. Nobody looked, so
    // after Stop it could spend for days while the screen said it was paused. The ones not looked at for longest come first.
    const paused = (seen: "never" | "before") => ctx.db.query("marketingCampaigns").withIndex("by_execution", (q) => (seen === "never" ? q.eq("execution.state", "paused").eq("execution.observed.at", undefined) : q.eq("execution.state", "paused").gt("execution.observed.at", now - PAUSED_LOOKED_AT_MS).lte("execution.observed.at", now - OBSERVE_MS)));
    for (const campaign of [...(await paused("before").take(100)), ...(await paused("never").order("desc").take(50))]) if (await beforeLastDay(ctx, campaign, now)) await observeCampaign(ctx, campaign);
    return null;
  },
});

/** Whether a paused campaign's dates still let it run, so it could spend if someone turned it on. */
async function beforeLastDay(ctx: MutationCtx, campaign: Doc<"marketingCampaigns">, now: number): Promise<boolean> {
  const company = await ctx.db.get(campaign.companyId);
  if (!company || company.deletedAt !== undefined) return false;
  const launch = campaign.launchId ? await ctx.db.get(campaign.launchId) : null;
  if (launch) return launch.brief.endOn >= dayIn(now, company.timezone);
  const last = await ctx.db.query("marketingAdAuthorizations").withIndex("by_campaign_state", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaign._id)).order("desc").take(20);
  return last.some((auth) => auth.terms.endsAt > now);
}

/**
 * Asks the platform how one campaign is doing: a read. Asked again within the same few minutes, it is asked once, unless
 * a person asks (`byPerson`): they may have just put something back in the ad account, and are waiting for the answer.
 */
export async function observeCampaign(ctx: MutationCtx, campaign: Doc<"marketingCampaigns">, byPerson = false) {
  const ex = campaign.execution;
  if (!ex || (ex.state !== "active" && ex.state !== "paused")) return;
  if (ex.platform === "meta") {
    await ctx.scheduler.runAfter(0, internal.marketingMetaAds.observe, { campaignId: campaign._id });
    return;
  }
  const connection = await adsConnection(ctx, campaign.companyId);
  if (connection) await enqueue(ctx, { companyId: campaign.companyId, connectionId: connection._id, kind: "marketing_observe", key: `marketing_observe:${ex.googleDraftId}:${byPerson ? `asked:${Math.floor(Date.now() / 5_000)}` : Math.floor(Date.now() / 120_000)}`, payload: { campaignId: campaign._id } });
}

/** For the reader: a campaign, its draft and what it was approved as. Null once it isn't one Selestial runs. */
export const observing = internalQuery({
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    const campaign = await ctx.db.get(args.campaignId);
    const draft = campaign?.execution ? await draftOf(ctx, campaign.execution) : null;
    const company = campaign ? await ctx.db.get(campaign.companyId) : null;
    if (!campaign || !draft || draft.platform !== "google" || !draft.row.googleCampaign || !company) return null;
    const account = (await googleAccounts(ctx, campaign.companyId)).find((r) => r.externalId.replace(/-/g, "") === draft.row.accountId);
    return account ? { draft: draft.row, stateThen: campaign.execution!.state, loginCustomerId: account.detail ?? null, externalId: campaign.launch?.externalCampaignId ?? null, today: dayIn(Date.now(), company.timezone), from: dayIn(Date.now() - 30 * 86_400_000, company.timezone) } : null;
  },
});
const dayIn = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));

// ── What the screens show ────────────────────────────────────────────────────────────────────────

function stepRow(step: Step) {
  return {
    _id: step._id,
    kind: step.kind,
    state: step.state,
    campaignId: step.campaignId ?? null,
    contentItemId: step.contentItemId ?? null,
    targets: step.targets ?? [],
    previous: step.previous ?? null,
    next: step.next ?? null,
    reason: step.reason,
    metrics: step.metrics ?? null,
    expected: step.expected ?? null,
    authority: { level: step.authority.level ?? null, approved: step.authority.approvalId !== undefined, authorization: step.authority.authorizationId !== undefined },
    requestedBy: step.requestedBy.kind,
    cause: step.cause ?? null,
    runAt: step.runAt ?? null,
    result: step.result ?? null,
    actual: step.actual ?? null,
    createdAt: step.createdAt,
    doneAt: step.doneAt ?? null,
  };
}

/** Where Marketing can publish, its change log, and every campaign it runs: the Overview and Content pages read this. */
export const overview = companyQuery({
  args: {},
  handler: async (ctx) => {
    const targets = await publishTargets(ctx, ctx.companyId);
    const steps = await ctx.db.query("marketingActions").withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(40);
    const auths = await ctx.db.query("marketingAdAuthorizations").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "active")).take(50);
    const launched = await ctx.db.query("marketingCampaigns").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "launched")).take(100);
    const running = launched.filter((c) => c.execution).map((c) => ({ _id: c._id, name: c.name, state: c.execution!.state, dailyCents: c.execution!.dailyCents, pausedBy: c.execution!.pausedBy ?? null, authorized: auths.some((a) => a.campaignId === c._id) }));
    return { targets, steps: steps.map(stepRow), running, spending: running.some((c) => c.state === "active"), authorizations: auths.length };
  },
});

/** One campaign's execution: what runs, its authorization, its change log, its numbers and what they say. */
export const campaign = companyQuery({
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.campaignId);
    if (!row || row.companyId !== ctx.companyId) return null;
    const now = Date.now();
    const auth = await activeAuthorization(ctx, row);
    const history = await ctx.db.query("marketingAdAuthorizations").withIndex("by_campaign_state", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", row._id)).order("desc").take(10);
    const steps = await ctx.db.query("marketingActions").withIndex("by_campaign", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", row._id)).order("desc").take(30);
    const facts = await campaignFacts(ctx, row, ctx.company, now);
    const capacity = await capacityFor(ctx, ctx.company, now, facts);
    return {
      execution: row.execution ? { ...row.execution, link: providerLink(row.execution.platform, row.launch?.accountId, row.launch?.externalCampaignId) } : null,
      authorization: auth ? { _id: auth._id, summary: auth.summary, terms: auth.terms, authorizedAt: auth.authorizedAt } : null,
      history: history.map((a) => ({ _id: a._id, state: a.state, summary: a.summary, authorizedAt: a.authorizedAt, endedAt: a.endedAt ?? null, endedWhy: a.endedWhy ?? null })),
      steps: steps.map(stepRow),
      numbers: numbersOf(facts),
      findings: diagnose({ funnel: facts.funnel, capacityServices: capacity?.services ?? null }),
      capacity,
    };
  },
});

/** The next two weeks in cleaner-hours, for the Overview's capacity card and for Chat. */
export const capacity = companyQuery({
  args: {},
  handler: async (ctx) => capacityFor(ctx, ctx.company, Date.now(), null),
});
