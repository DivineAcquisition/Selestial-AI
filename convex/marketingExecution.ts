/**
 * Marketing's external steps, carried out (docs/marketing/02-execution.md). lib/marketing/execution.ts prepares and
 * decides them; this hands each to the platform and records what the platform confirmed.
 *
 *  - Posts: Facebook Page and Instagram through Meta publishing (lib/marketing/metaPages.ts), Google Business Profile
 *    through the Google job runner (googleExecutors.ts, marketing_post). A post is published on a target only once
 *    the platform returns its id; an answer that was lost is looked for before anything is posted again.
 *  - Google Search campaigns: created PAUSED through the existing Google Ads draft path (googleAds.ts createDraft and
 *    the ads_campaign job), then turned on, paused, resumed or re-budgeted by the marketing_ads job.
 *
 * Every worker calls `claim` first, which checks the step again at that moment: the company, Agent Controls, the
 * approval, what the step was prepared against and, for anything that spends, the ad-spend authorization.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { noticeInApp } from "./lib/activation/notices";
import { byMember, recordEvent } from "./lib/events";
import { authorityFor } from "./lib/authority";
import { rank, type Level } from "./lib/permissionCatalog";
import { authorizedResource } from "./lib/google/connection";
import { reviewParent } from "./lib/google/business";
import { enqueue } from "./lib/google/jobs";
import { isOwner } from "./lib/roles";
import {
  activeAuthorization,
  campaignFacts,
  checkStep,
  emergencyFor,
  firstPhotoUrl,
  levelWords,
  numbersOf,
  capacityFor,
  prepareStep,
  publishingConnection,
  publishTargets,
  recordTarget,
  settle,
  SPENDS,
  spendCheck,
  stampOf,
  start,
  type Step,
} from "./lib/marketing/execution";
import { MetaError, metaApp } from "./lib/marketing/meta";
import { liveGrant } from "./lib/marketing/metaGrants";
import { instagramPostsSince, pagePostsSince, pageToken, publishToInstagram, publishToPage } from "./lib/marketing/metaPages";
import { diagnose } from "./lib/marketing/metrics";
import { PAUSED_BY, PUBLISH_TARGETS, type PublishTarget } from "./lib/marketing/schema";
import type { SpendOperation } from "./lib/marketing/spend";
import { unseal } from "./lib/recruiter/secrets";
import { createDraft } from "./googleAds";

const { companyQuery, managerMutation, ownerMutation } = entitledBuilders({ agent: "marketing" });

const MAX_ATTEMPTS = 5;
const UNCERTAIN_RECHECK_MS = 10 * 60 * 1000;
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
 * The Owner creates an approved campaign in Google Ads (paused), turns it on, turns it back on, or changes its daily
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
  const stamp = stampOf("pause", checked);
  const key = `pause:${stamp}:${cause}`;
  const existing = await ctx.db.query("marketingActions").withIndex("by_company_key", (q) => q.eq("companyId", campaign.companyId).eq("key", key)).first();
  if (existing && existing.state !== "failed" && existing.state !== "cancelled") return { ok: true as const, actionId: existing._id };
  const now = Date.now();
  const actionId = await ctx.db.insert("marketingActions", {
    companyId: campaign.companyId,
    kind: "pause",
    permission: "marketing.pause_paid_campaign",
    key: existing ? `${key}:${now}` : key,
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

/** The approved version, as a Google Ads draft for the existing creation path, created paused by its job. */
async function createPaused(ctx: MutationCtx, step: Step, connectionId: Id<"googleConnections">) {
  const checked = await checkStep(ctx, { companyId: step.companyId, kind: "create_paused", campaignId: step.campaignId, byPerson: step.authority.level === "person" }, Date.now());
  if (!checked.ok || stampOf("create_paused", checked) !== step.stamp) {
    await settle(ctx, step, "cancelled", checked.ok ? "The campaign changed after this was prepared." : checked.why);
    return;
  }
  const campaign = checked.campaign!;
  const version = (await ctx.db.get(campaign.approvedVersionId!))!;
  const accounts = (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", step.companyId).eq("kind", "ads_account")).take(20)).filter((r) => r.access !== "lost");
  if (accounts.length !== 1) {
    await settle(ctx, step, "failed", accounts.length ? "More than one Google Ads account is connected. Choose one in Settings › Integrations, so it's clear where this goes." : "No Google Ads account is chosen in Settings › Integrations.");
    return;
  }
  const s = version.stages;
  const by = step.authority.decidedBy;
  let draftId: Id<"googleAdDrafts">;
  try {
    draftId = await createDraft(ctx, step.companyId, by, {
      accountId: accounts[0].externalId,
      name: campaign.name,
      dailyBudgetCents: checked.dailyCents!,
      keywords: s.creative.keywords,
      keywordMatch: s.creative.keywordMatch,
      postalCodes: s.audience.postalCodes,
      cities: s.audience.cities,
      headline: s.creative.headlines[0] ?? s.offer.headline,
      description: s.creative.descriptions[0] ?? s.offer.promise,
      headlines: s.creative.headlines,
      descriptions: s.creative.descriptions,
      finalUrl: s.channel.destinationUrl || undefined,
    });
  } catch (error) {
    const message = error instanceof Error && "data" in error ? String((error as { data?: { message?: string } }).data?.message ?? "") : "";
    await settle(ctx, step, "failed", `Not created: ${message || "the approved version can't be made into a Google Search campaign."}`);
    return;
  }
  const now = Date.now();
  await ctx.db.patch(draftId, { state: "approved", ...(by ? { approvedBy: by } : {}), approvedBudgetCents: checked.dailyCents!, marketing: { campaignId: campaign._id, actionId: step._id }, updatedAt: now });
  await ctx.db.patch(campaign._id, { execution: { platform: "google", googleDraftId: draftId, versionId: campaign.approvedVersionId!, state: "creating", dailyCents: checked.dailyCents!, everRan: false, updatedAt: now }, updatedAt: now });
  await ctx.db.patch(step._id, { state: "running", attempts: step.attempts + 1, updatedAt: now });
  await enqueue(ctx, { companyId: step.companyId, connectionId, kind: "ads_campaign", key: `ads_campaign:${draftId}`, payload: { draftId }, ...(by ? { requestedBy: by } : {}) });
}

// ── Checked again, immediately before the platform ───────────────────────────────────────────────

export type Claim =
  | { ok: false; why: string }
  | { ok: true; kind: "meta"; targets: PublishTarget[]; caption: string; photoUrl: string | null; sealedToken: string; connectionId: Id<"marketingPublishConnections">; pageId: string; instagramId: string | null; since: number; reconcile: boolean }
  | { ok: true; kind: "business"; parent: string; caption: string; photoUrl: string | null; since: number }
  | { ok: true; kind: "meta_ads"; step: Step["kind"]; grantId: Id<"marketingMetaGrants">; sealedToken: string; simulated: boolean; accountId: string; campaignId: string; adSetId: string; adId: string; dailyCents: number; currentDailyCents: number; endsAt: number | null }
  | { ok: true; kind: "ads"; step: Step["kind"]; accountId: string; resourceName: string; loginCustomerId: string | null; dailyCents: number };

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
    const checked = await checkStep(ctx, { companyId: step.companyId, kind: step.kind, campaignId: step.campaignId, contentItemId: step.contentItemId, targets: step.kind === "publish_post" ? targets : undefined, dailyCents: step.dailyCents, byPerson: step.authority.level === "person" || step.cause !== undefined, ownSince: step.createdAt }, now);
    if (!checked.ok) return stop(checked.why);
    if (stampOf(step.kind, checked) !== step.stamp) return stop(step.kind === "publish_post" ? "The post was edited after it was approved for publishing." : "The campaign changed after this was prepared.");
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
      return { ok: true, kind: "meta_ads", step: step.kind, grantId: grant._id, sealedToken: grant.sealedToken, simulated: grant.simulated ?? false, accountId: made.accountId, campaignId: made.campaignId, adSetId: made.adSetId, adId: made.adId, dailyCents: checked.dailyCents!, currentDailyCents: campaign.execution!.dailyCents, endsAt: auth?.terms.endsAt ?? null };
    }
    const draft = campaign.execution?.googleDraftId ? await ctx.db.get(campaign.execution.googleDraftId) : null;
    if (!draft?.googleCampaign) return stop("The campaign isn't in Google Ads.");
    const account = (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", step.companyId).eq("kind", "ads_account")).take(20)).find((r) => r.externalId.replace(/-/g, "") === draft.accountId && r.access !== "lost");
    if (!account) return stop("The Google Ads account isn't connected any more.");
    return { ok: true, kind: "ads", step: step.kind, accountId: draft.accountId, resourceName: draft.googleCampaign, loginCustomerId: account.detail ?? null, dailyCents: checked.dailyCents! };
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

/** Google Ads confirmed a change to a campaign (or refused it): the step, the campaign and its draft follow. */
export const adsResult = internalMutation({
  args: { actionId: v.id("marketingActions"), ok: v.boolean(), detail: v.string(), status: v.optional(v.union(v.literal("ENABLED"), v.literal("PAUSED"))), dailyCents: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.actionId);
    if (!step || step.state !== "running") return null;
    const campaign = step.campaignId ? await ctx.db.get(step.campaignId) : null;
    const now = Date.now();
    if (args.ok && campaign?.execution?.platform === "google") {
      const ex = campaign.execution;
      const running = args.status === "ENABLED";
      const pausedBy = step.kind === "pause" ? (step.cause ?? "marketing") : running ? undefined : ex.pausedBy;
      await ctx.db.patch(campaign._id, { execution: { ...ex, state: running ? "active" : "paused", pausedBy, everRan: ex.everRan || running, dailyCents: args.dailyCents ?? ex.dailyCents, updatedAt: now }, updatedAt: now });
      const draft = ex.googleDraftId ? await ctx.db.get(ex.googleDraftId) : null;
      if (draft) await ctx.db.patch(draft._id, { state: running ? "active" : "created_paused", ...(args.dailyCents ? { dailyBudgetCents: args.dailyCents, approvedBudgetCents: args.dailyCents } : {}), updatedAt: now });
    }
    await settle(ctx, step, args.ok ? "done" : "failed", args.detail, args.ok ? `${args.status ?? ""}${args.dailyCents ? ` at $${(args.dailyCents / 100).toFixed(2)} a day` : ""}`.trim() : undefined);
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
    await settle(ctx, step, "failed", step.kind === "pause" ? "Unable to confirm the pause with Meta. Open Ads Manager and check that the campaign is off." : step.kind === "create_paused" ? "Couldn't confirm with Meta what was made. Nothing is on. Check Ads Manager for an unfinished, paused campaign." : "Couldn't confirm with Meta whether this happened. Check Ads Manager.");
    if (step.kind === "pause" && campaign) await noticeInApp(ctx, { companyId: step.companyId, kind: "needs_information", agent: "marketing", headline: `Check that "${campaign.name}" is off`, summary: "Selestial asked Meta to pause it and couldn't confirm it. Look in Ads Manager: it may still be spending.", target: { table: "marketingCampaigns", id: campaign._id, label: campaign.name, href: `/app/agents/marketing/campaigns/${campaign._id}?stage=launch` }, key: `meta-pause-unconfirmed:${step._id}` });
    return;
  }
  await ctx.db.patch(step._id, { state: "queued", updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.marketingExecution.dispatch, { actionId: step._id });
}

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
      if ( now - step.updatedAt < UNCERTAIN_RECHECK_MS) continue;
      if (step.attempts >= MAX_ATTEMPTS) {
        await settle(ctx, step, "failed", "Couldn't confirm with the platform whether it was published. Check the account before posting it again.");
        continue;
      }
      await ctx.db.patch(step._id, { state: "queued", updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.marketingExecution.dispatch, { actionId: step._id });
    }
    // An authorization that ended stops its campaign. Nothing spends past the end date the Owner set.
    const ended = await ctx.db.query("marketingAdAuthorizations").withIndex("by_state_end", (q) => q.eq("state", "active").lte("terms.endsAt", now)).take(50);
    for (const auth of ended) {
      await ctx.db.patch(auth._id, { state: "expired", endedAt: now, endedBy: { kind: "system" }, endedWhy: "Its end date passed." });
      const campaign = await ctx.db.get(auth.campaignId);
      if (campaign?.execution?.state === "active") await systemPause(ctx, campaign._id, "emergency", "Its ad-spend authorization ended, so it was paused.", { kind: "system" });
    }
    // The Owner's emergency stop, and the monthly and total limits, against what Google last reported.
    const live = await ctx.db.query("marketingAdAuthorizations").withIndex("by_state_end", (q) => q.eq("state", "active")).take(200);
    for (const auth of live) {
      const campaign = await ctx.db.get(auth.campaignId);
      if (!campaign) continue;
      const why = await emergencyFor(ctx, campaign, now);
      if (why) {
        const paused = await systemPause(ctx, campaign._id, "emergency", `Paused at once: ${why}`, { kind: "system" });
        if (paused.ok) await recordEvent(ctx, { companyId: campaign.companyId, type: "marketing.emergency_pause", actor: { kind: "system" }, subject: { table: "marketingCampaigns", id: campaign._id }, data: { why: why.slice(0, 200) } });
      }
    }
    return null;
  },
});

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
      execution: row.execution ?? null,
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
