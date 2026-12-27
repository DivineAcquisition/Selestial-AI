/**
 * Meta campaigns Selestial makes and runs, behind their own switch (docs/marketing/04-meta-ads.md, "Paid campaigns"). Off by
 * default: without META_ADS_MANAGEMENT=on and an ad account the Owner connected for it, nothing here reaches Meta, and an
 * approved campaign keeps its launch package.
 *
 * It adds no second way to spend. Every step is a row in `marketingActions` prepared by lib/marketing/execution.ts, checked again by
 * `marketingExecution.claim` just before Meta is asked, and anything that spends needs the Owner's ad-spend
 * authorization. What this file adds is the asking:
 *
 *  - Making: campaign, creative, ad set, ad, each PAUSED, each written down before it is asked for and read back after.
 *  - Turning on: only when Meta still has exactly what was made, the ad set's own end date set first, the campaign last.
 *  - Pausing: done only when Meta says so. Until then it is pending, and after that "unable to confirm".
 *
 * NOT VERIFIED against a live ad account in this build.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { workspaceState } from "./lib/marketing/access";
import { checkStep, prepareStep, settle, stampOf } from "./lib/marketing/execution";
import { taggedUrl } from "./lib/marketing/launch";
import { MetaError } from "./lib/marketing/meta";
import { adsManagerUrl, BUILD_ORDER, canSpend, changedOutside, createObject, objectiveFor, planProblem, readLive, readStatus, setDailyBudget, setEnd, setStatus, type MadeIds, type MetaPlan, type ObjectKind } from "./lib/marketing/metaAds";
import { appFor, fetcherFor, grantBinding, liveGrant } from "./lib/marketing/metaGrants";
import { assetFacts } from "./lib/marketing/records";
import { unseal } from "./lib/recruiter/secrets";
import { isOwner } from "./lib/roles";
import type { Claim } from "./marketingExecution";
import { noteGrant, offeredHere } from "./marketingMetaAccess";

const { companyQuery, ownerMutation } = entitledBuilders({ agent: "marketing" });

/** Meta remembers a create's key for seven days. After six, a lost create isn't asked for again. */
const KEY_LIFE = 6 * 24 * 60 * 60 * 1000;
type Ctx = QueryCtx | MutationCtx;

// ── What would be made ───────────────────────────────────────────────────────────────────────────

type Prepared = { ok: true; plan: MetaPlan; key: string; view: PreviewView } | { ok: false; why: string };
type PreviewView = { account: string; accountId: string; currency: string; page: string; campaign: string; objective: string; audience: string; dailyCents: number; startsOn: string | null; endsOn: string | null; message: string; headline: string; description: string; button: string; destination: string; pictureUrl: string; limits: string[] };

/** A short fingerprint of everything on the preview: a different picture, form, page, budget or word gives a different one. */
export function planKey(versionId: string, plan: MetaPlan, pictureId: string): string {
  const text = JSON.stringify([versionId, plan.accountId, plan.pageId, plan.formId ?? "", plan.name, plan.objective, plan.dailyCents, plan.zips, plan.startsAt, plan.message, plan.headline, plan.description, plan.button, plan.link, pictureId]);
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ text.charCodeAt(text.length - 1 - i), 0x85ebca6b) >>> 0;
  }
  return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
}

async function picture(ctx: Ctx, companyId: Id<"companies">, ids: readonly string[]): Promise<{ id: string; url: string } | null> {
  const facts = await assetFacts(ctx, companyId, ids);
  for (const raw of ids) {
    const id = ctx.db.normalizeId("mediaAssets", raw);
    const asset = id ? await ctx.db.get(id) : null;
    const fact = facts.get(raw);
    if (!asset || !fact || asset.kind === "video") continue;
    // The first picture named has to be allowed: one that isn't stops the ad rather than being quietly passed over.
    if (fact.archived || asset.adApproval?.state !== "approved" || (fact.real && !fact.permission)) return null;
    const url = await ctx.storage.getUrl(asset.storageId);
    return url ? { id: raw, url } : null;
  }
  return null;
}

async function prepared(ctx: Ctx, company: Doc<"companies">, campaign: Doc<"marketingCampaigns">, choice: { formId?: Id<"marketingLeadForms">; notSpecial: boolean }): Promise<Prepared> {
  const no = (why: string): Prepared => ({ ok: false, why });
  const grant = await liveGrant(ctx, company._id, "ads");
  const offered = offeredHere("ads");
  if (!offered.ok && !grant?.simulated) return no(offered.why);
  if (!grant || grant.status !== "connected" || !grant.assetId) return no("Connect the Meta ad account for running campaigns first.");
  const version = campaign.approvedVersionId ? await ctx.db.get(campaign.approvedVersionId) : null;
  if (!version) return no("Approve the campaign first.");
  const leads = await liveGrant(ctx, company._id, "leads");
  const posts = await ctx.db.query("marketingPublishConnections").withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "connected")).order("desc").first();
  const lead = version.stages.channel.channel === "meta_lead_form";
  const page = leads?.status === "connected" && leads.assetId ? { id: leads.assetId, name: leads.assetName ?? "" } : !lead && posts?.pageId ? { id: posts.pageId, name: posts.pages.find((p) => p.id === posts.pageId)?.name ?? "" } : null;
  if (!page) return no("Connect the Facebook Page the ad comes from first.");
  const form = choice.formId ? await ctx.db.get(choice.formId) : null;
  const mine = form && form.companyId === company._id && form.pageId === page.id ? form : null;
  const { stages } = version;
  const shot = await picture(ctx, company._id, stages.creative.assetIds);
  const link = lead ? null : taggedUrl(stages.channel.destinationUrl, { source: stages.tracking.source || "facebook", medium: stages.tracking.medium || "paid_social", campaign: campaign.trackingCode, content: "ad1" });
  const today = new Date(Date.now()).toLocaleDateString("en-CA", { timeZone: company.timezone });
  const currency = grant.assets.find((a) => a.id === grant.assetId)?.currency ?? null;
  const problem = planProblem(stages, { formId: lead ? mine?.formId : undefined, formPublished: mine !== null && mine.metaStatus.toUpperCase() === "ACTIVE" && mine.state === "active", pictureReady: shot !== null, currency, link, notSpecial: choice.notSpecial, today });
  if (problem) return no(problem);
  const plan: MetaPlan = {
    accountId: grant.assetId,
    pageId: page.id,
    ...(lead ? { formId: mine!.formId } : {}),
    name: `${campaign.name} · ${campaign.trackingCode}`.slice(0, 200),
    objective: objectiveFor(lead),
    dailyCents: stages.channel.dailyBudgetCents!,
    zips: [...stages.audience.postalCodes].sort(),
    startsAt: stages.channel.startOn && stages.channel.startOn > today ? Date.parse(`${stages.channel.startOn}T12:00:00Z`) : null,
    message: stages.creative.primaryTexts[0],
    headline: stages.creative.headlines[0],
    description: stages.creative.descriptions[0] ?? "",
    button: stages.creative.cta!,
    link,
    pictureUrl: shot!.url,
  };
  return {
    ok: true,
    plan,
    key: planKey(version._id, plan, shot!.id),
    view: {
      account: grant.assetName ?? plan.accountId,
      accountId: plan.accountId,
      currency: "USD",
      page: page.name,
      campaign: plan.name,
      objective: lead ? "Leads, on an Instant Form" : "Visits to your page",
      audience: `${plan.zips.length} ZIP ${plan.zips.length === 1 ? "code" : "codes"}: ${plan.zips.slice(0, 12).join(", ")}${plan.zips.length > 12 ? "…" : ""}. Adults living or recently there. No other targeting.`,
      dailyCents: plan.dailyCents,
      startsOn: stages.channel.startOn ?? null,
      endsOn: stages.channel.endOn ?? null,
      message: plan.message,
      headline: plan.headline,
      description: plan.description,
      button: plan.button,
      destination: lead ? `Your form "${mine!.name}"` : link!,
      pictureUrl: plan.pictureUrl,
      limits: ["Made paused. Nothing runs or spends until you turn it on, which is a separate step.", "Turning it on needs your ad-spend authorization: a daily limit, a monthly limit, a total and an end date.", "Meta may spend more than the daily budget on one day and less on another. Selestial reads spend every few hours, so a limit can be passed before it is seen."],
    },
  };
}

export const preview = companyQuery({
  args: { campaignId: v.id("marketingCampaigns"), formId: v.optional(v.id("marketingLeadForms")), notSpecial: v.boolean() },
  handler: async (ctx, args) => {
    const campaign = await ctx.db.get(args.campaignId);
    if (!campaign || campaign.companyId !== ctx.companyId) notFound();
    const leads = await liveGrant(ctx, ctx.companyId, "leads");
    const forms = leads?.assetId ? (await ctx.db.query("marketingLeadForms").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId).eq("pageId", leads.assetId!)).take(100)).filter((f) => f.state === "active" && f.metaStatus.toUpperCase() === "ACTIVE") : [];
    const out = await prepared(ctx, ctx.company, campaign, args);
    const offered = offeredHere("ads");
    const grant = await liveGrant(ctx, ctx.companyId, "ads");
    return { offered: offered.ok || grant?.simulated === true, simulated: grant?.simulated ?? false, isOwner: isOwner(ctx.role) && !ctx.support, forms: forms.map((f) => ({ id: f._id, name: f.name })), problem: out.ok ? null : out.why, view: out.ok ? out.view : null, key: out.ok ? out.key : null };
  },
});

/** The Owner makes the approved campaign in Meta, paused, exactly as the preview they just read. */
export const createPaused = ownerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), formId: v.optional(v.id("marketingLeadForms")), notSpecial: v.boolean(), key: v.string() },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the Owner can do this.");
    const campaign = await ctx.db.get(args.campaignId);
    if (!campaign || campaign.companyId !== ctx.companyId) notFound();
    const out = await prepared(ctx, ctx.company, campaign, args);
    if (!out.ok) throw userError(out.why);
    if (out.key !== args.key) throw userError("Something changed since you read the preview. Read it again before making the campaign.");
    const result = await prepareStep(ctx, { companyId: ctx.companyId, kind: "create_paused", campaignId: campaign._id, metaPlan: { accountId: out.plan.accountId, pageId: out.plan.pageId, ...(out.plan.formId ? { formId: out.plan.formId } : {}), key: out.key }, reason: "Done by the Owner from the campaign's Launch page.", by: byMember(ctx), person: { memberId: ctx.member._id, owner: true } });
    if (!result.ok) throw userError(result.why);
    return result;
  },
});

// ── Making it, step by step ──────────────────────────────────────────────────────────────────────

/** Checked again, then marked as being made. Asked twice, it carries on where it stopped. */
export const begin = internalMutation({
  args: { actionId: v.id("marketingActions") },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.actionId);
    if (!step || step.state !== "queued" || step.kind !== "create_paused" || !step.metaPlan) return null;
    const campaign = step.campaignId ? await ctx.db.get(step.campaignId) : null;
    const company = await ctx.db.get(step.companyId);
    const now = Date.now();
    const resuming = campaign?.execution?.platform === "meta" && campaign.execution.state === "creating" && campaign.execution.versionId === campaign.approvedVersionId;
    if (!campaign || !company) return null;
    if (!resuming) {
      const checked = await checkStep(ctx, { companyId: step.companyId, kind: "create_paused", campaignId: step.campaignId, metaPlan: step.metaPlan, byPerson: true }, now);
      if (!checked.ok || stampOf("create_paused", checked) !== step.stamp) {
        await settle(ctx, step, "cancelled", checked.ok ? "The campaign changed after this was prepared." : checked.why);
        return null;
      }
      await ctx.db.patch(campaign._id, { execution: { platform: "meta", meta: { accountId: step.metaPlan.accountId, pageId: step.metaPlan.pageId, ...(step.metaPlan.formId ? { formId: step.metaPlan.formId } : {}) }, versionId: campaign.approvedVersionId!, state: "creating", dailyCents: checked.dailyCents!, everRan: false, updatedAt: now }, updatedAt: now });
    }
    await ctx.db.patch(step._id, { state: "running", attempts: step.attempts + 1, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.marketingMetaAds.build, { actionId: step._id });
    return null;
  },
});

const opKey = (campaignId: string, versionId: string, planKeyText: string, kind: ObjectKind) => `sel-${campaignId}-${versionId.slice(-8)}-${planKeyText}-${kind}`;

/** Everything the next request rests on, read again before each one. Null stops the work where it is, with everything paused. */
export const nextObject = internalMutation({
  args: { actionId: v.id("marketingActions") },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.actionId);
    const campaign = step?.campaignId ? await ctx.db.get(step.campaignId) : null;
    const company = step ? await ctx.db.get(step.companyId) : null;
    if (!step || step.state !== "running" || !step.metaPlan || !campaign || !company || campaign.execution?.platform !== "meta" || campaign.execution.state !== "creating") return { kind: "stop" as const, why: null };
    const stop = (why: string) => ({ kind: "stop" as const, why });
    if (!workspaceState(company).ok || company.suspendedAt) return stop("The plan or the account changed while it was being made.");
    if (campaign.execution.versionId !== campaign.approvedVersionId) return stop("A new version was approved while it was being made.");
    const form = step.metaPlan.formId ? await ctx.db.query("marketingLeadForms").withIndex("by_form", (q) => q.eq("pageId", step.metaPlan!.pageId).eq("formId", step.metaPlan!.formId!)).take(20) : [];
    const mine = form.find((f) => f.companyId === step.companyId);
    const out = await prepared(ctx, company, campaign, { ...(mine ? { formId: mine._id } : {}), notSpecial: true });
    if (!out.ok) return stop(out.why);
    if (out.key !== step.metaPlan.key) return stop("What you approved changed while it was being made.");
    const grant = (await liveGrant(ctx, step.companyId, "ads"))!;
    const made: MadeIds = {};
    const now = Date.now();
    for (const kind of BUILD_ORDER) {
      const key = opKey(campaign._id, campaign.approvedVersionId!, step.metaPlan.key, kind);
      const op = await ctx.db.query("marketingMetaOperations").withIndex("by_company_key", (q) => q.eq("companyId", step.companyId).eq("key", key)).first();
      if (op?.state === "confirmed" && op.externalId) {
        made[kind] = op.externalId;
        continue;
      }
      if (op && op.state !== "failed" && now - op.createdAt > KEY_LIFE) return stop("Meta's answer to an earlier request was lost too long ago to ask again safely. Look in Ads Manager for an unfinished, paused campaign.");
      const opId = op ? op._id : await ctx.db.insert("marketingMetaOperations", { companyId: step.companyId, campaignId: campaign._id, actionId: step._id, kind, key, detail: `Make the ${kind === "adset" ? "ad set" : kind}, paused`, state: "asked", createdAt: now, updatedAt: now });
      if (op) await ctx.db.patch(op._id, { state: "asked", problem: undefined, updatedAt: now });
      return { kind: "make" as const, object: kind, opId, key, plan: out.plan, made, grantId: grant._id, sealedToken: grant.sealedToken ?? "", simulated: grant.simulated ?? false };
    }
    // Parts kept from an earlier try are the campaign's now too.
    await ctx.db.patch(campaign._id, { execution: { ...campaign.execution, meta: { ...campaign.execution.meta!, campaignId: made.campaign, creativeId: made.creative, adSetId: made.adset, adId: made.ad }, updatedAt: now } });
    return { kind: "whole" as const, made: made as Required<MadeIds>, grantId: grant._id, sealedToken: grant.sealedToken ?? "", simulated: grant.simulated ?? false };
  },
});

export const objectAnswered = internalMutation({
  args: { opId: v.id("marketingMetaOperations"), state: v.union(v.literal("confirmed"), v.literal("uncertain"), v.literal("failed")), externalId: v.optional(v.string()), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const op = await ctx.db.get(args.opId);
    if (!op) return null;
    const now = Date.now();
    await ctx.db.patch(op._id, { state: args.state, ...(args.externalId ? { externalId: args.externalId } : {}), problem: args.problem?.slice(0, 300), updatedAt: now });
    const campaign = await ctx.db.get(op.campaignId);
    if (args.state === "confirmed" && args.externalId && campaign?.execution?.meta) {
      const slot = op.kind === "campaign" ? "campaignId" : op.kind === "creative" ? "creativeId" : op.kind === "adset" ? "adSetId" : "adId";
      await ctx.db.patch(campaign._id, { execution: { ...campaign.execution, meta: { ...campaign.execution.meta, [slot]: args.externalId }, updatedAt: now }, updatedAt: now });
    }
    return null;
  },
});

export const buildEnded = internalMutation({
  args: { actionId: v.id("marketingActions"), outcome: v.union(v.literal("whole"), v.literal("uncertain"), v.literal("failed")), why: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.actionId);
    const campaign = step?.campaignId ? await ctx.db.get(step.campaignId) : null;
    if (!step || step.state !== "running" || !campaign?.execution?.meta) return null;
    const now = Date.now();
    const ex = campaign.execution;
    if (args.outcome === "uncertain") {
      await settle(ctx, step, "uncertain", "Meta's answer was lost. Selestial looks again in a few minutes. Nothing is on.");
      return null;
    }
    if (args.outcome === "failed") {
      await ctx.db.patch(campaign._id, { execution: { ...ex, state: "failed", updatedAt: now }, updatedAt: now });
      await settle(ctx, step, "failed", `${args.why ?? "Meta didn't make it."} Nothing is on.${ex.meta?.campaignId ? " An unfinished campaign is paused in Ads Manager; trying again carries on from it." : ""}`);
      return null;
    }
    const version = await ctx.db.get(ex.versionId);
    const by = step.authority.decidedBy ?? campaign.approvedBy;
    await ctx.db.patch(campaign._id, {
      execution: { ...ex, state: "paused", pausedBy: "marketing", updatedAt: now },
      platform: { status: "paused", source: "meta", checkedAt: now, detail: "Made paused by Selestial." },
      ...(by ? { state: "launched" as const, launch: { at: now, by, version: version?.number ?? 0, externalCampaignId: ex.meta!.campaignId!, externalAdSetIds: [ex.meta!.adSetId!], externalAdIds: [ex.meta!.adId!], accountId: ex.meta!.accountId, note: "Created paused by Selestial in Meta." } } : {}),
      updatedAt: now,
    });
    const grant = await liveGrant(ctx, step.companyId, "ads");
    if (grant) {
      await noteGrant(ctx, grant._id, { ok: true });
      if (grant.provenAt === undefined) await ctx.db.patch(grant._id, { provenAt: now });
    }
    await settle(ctx, step, "done", "Meta confirmed the campaign, its ad set and its ad, all paused.", ex.meta!.campaignId);
    return null;
  },
});

const wordsOf = (error: unknown) => (!(error instanceof MetaError) ? "Meta couldn't be reached." : error.kind === "auth" ? "Meta no longer accepts Selestial's access to this ad account. The Owner reconnects it." : error.kind === "forbidden" ? "Meta refused. The person who connected needs to be able to manage ads on this account and Page." : error.kind === "rate_limited" ? "Meta asked Selestial to slow down." : error.kind === "server" ? "Meta had a problem." : `Meta didn't accept it: ${error.message}`);

export const build = internalAction({
  args: { actionId: v.id("marketingActions") },
  handler: async (ctx, args): Promise<null> => {
    const end = (outcome: "whole" | "uncertain" | "failed", why?: string) => ctx.runMutation(internal.marketingMetaAds.buildEnded, { actionId: args.actionId, outcome, ...(why ? { why } : {}) });
    for (let turn = 0; turn <= BUILD_ORDER.length; turn += 1) {
      const next = await ctx.runMutation(internal.marketingMetaAds.nextObject, { actionId: args.actionId });
      if (next.kind === "stop") {
        if (next.why) await end("failed", next.why);
        return null;
      }
      const app = appFor(next);
      const token = app ? await unseal(next.sealedToken, grantBinding(next.grantId)) : null;
      if (!app || !token) {
        await end("failed", "The stored access to this ad account can't be opened. The Owner reconnects it.");
        return null;
      }
      const fetcher = fetcherFor(next);
      if (next.kind === "whole") {
        try {
          // Complete, and nothing on: read from Meta, not taken from what it answered on the way.
          const live = await readLive(app, token, next.made.campaign, fetcher);
          const wrong = canSpend(live) || live.campaign.status !== "PAUSED" || live.adSets.some((s) => s.status !== "PAUSED") || live.ads.some((a) => a.status !== "PAUSED");
          if (wrong) {
            await setStatus(app, token, next.made.campaign, "PAUSED", fetcher);
            await end("failed", "Meta didn't keep every part paused, so Selestial paused the campaign and stopped.");
          } else if (live.adSets.length !== 1 || live.ads.length !== 1) await end("uncertain");
          else await end("whole");
        } catch {
          await end("uncertain");
        }
        return null;
      }
      try {
        const id = await createObject(app, token, next.object, next.plan, next.made, next.key, fetcher);
        // A creative has no on or off. Everything else has to say it is paused.
        const state = next.object === "creative" ? { status: "PAUSED" } : await readStatus(app, token, id, fetcher);
        if (state.status !== "PAUSED") {
          await setStatus(app, token, id, "PAUSED", fetcher).catch(() => undefined);
          await ctx.runMutation(internal.marketingMetaAds.objectAnswered, { opId: next.opId, state: "failed", externalId: id, problem: "Meta didn't keep it paused." });
          await end("failed", "Meta didn't keep a part of it paused, so Selestial paused it and stopped.");
          return null;
        }
        await ctx.runMutation(internal.marketingMetaAds.objectAnswered, { opId: next.opId, state: "confirmed", externalId: id });
      } catch (error) {
        const lost = !(error instanceof MetaError) || error.retryable;
        const words = wordsOf(error);
        await ctx.runMutation(internal.marketingMetaAds.objectAnswered, { opId: next.opId, state: lost ? "uncertain" : "failed", problem: words });
        if (error instanceof MetaError && error.kind === "auth") await ctx.runMutation(internal.marketingMetaAccess.note, { grantId: next.grantId, problem: words, lost: true });
        await end(lost ? "uncertain" : "failed", words);
        return null;
      }
    }
    await end("uncertain");
    return null;
  },
});

// ── Turning on, pausing, and budgets ─────────────────────────────────────────────────────────────

/** What Meta confirmed, or that nobody could tell. `on` is what the campaign is now as far as anyone knows. */
export const changed = internalMutation({
  args: { actionId: v.id("marketingActions"), outcome: v.union(v.literal("done"), v.literal("refused"), v.literal("uncertain")), on: v.union(v.boolean(), v.null()), dailyCents: v.optional(v.number()), words: v.string() },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.actionId);
    if (!step || step.state !== "running") return null;
    const campaign = step.campaignId ? await ctx.db.get(step.campaignId) : null;
    const now = Date.now();
    const ex = campaign?.execution;
    if (campaign && ex?.platform === "meta") {
      // When nobody can tell whether it was turned on, it is treated as on: that is what the stops and the pause look for.
      const on = args.on ?? (step.kind === "activate" || step.kind === "resume" ? true : ex.state === "active");
      const pausedBy = !on ? (step.kind === "pause" ? (step.cause ?? "marketing") : ex.pausedBy) : undefined;
      await ctx.db.patch(campaign._id, { execution: { ...ex, state: on ? "active" : "paused", pausedBy, everRan: ex.everRan || on, dailyCents: args.dailyCents ?? ex.dailyCents, updatedAt: now }, platform: { status: args.on === null ? "unknown" : on ? "active" : "paused", source: "meta", checkedAt: now, detail: args.words.slice(0, 200) }, updatedAt: now });
      await ctx.db.insert("marketingMetaOperations", { companyId: step.companyId, campaignId: campaign._id, actionId: step._id, kind: step.kind === "adjust_budget" ? "budget" : "status", key: `${step._id}:${step.attempts}`, detail: step.next ?? step.kind, state: args.outcome === "done" ? "confirmed" : args.outcome === "uncertain" ? "uncertain" : "failed", ...(args.outcome === "done" ? {} : { problem: args.words.slice(0, 300) }), createdAt: now, updatedAt: now });
    }
    await settle(ctx, step, args.outcome === "done" ? "done" : args.outcome === "uncertain" ? "uncertain" : "failed", args.words);
    if (args.outcome === "done") await recordEvent(ctx, { companyId: step.companyId, type: "marketing.meta_campaign_changed", actor: { kind: "system" }, subject: { table: "companies", id: step.companyId }, data: { kind: step.kind, actionId: step._id } });
    return null;
  },
});

export const change = internalAction({
  args: { actionId: v.id("marketingActions") },
  handler: async (ctx, args): Promise<null> => {
    const claimed: Claim = await ctx.runMutation(internal.marketingExecution.claim, { actionId: args.actionId, part: "meta_ads" });
    if (!claimed.ok || claimed.kind !== "meta_ads") return null;
    const say = (outcome: "done" | "refused" | "uncertain", on: boolean | null, words: string, dailyCents?: number) => ctx.runMutation(internal.marketingMetaAds.changed, { actionId: args.actionId, outcome, on, words, ...(dailyCents !== undefined ? { dailyCents } : {}) });
    const app = appFor(claimed);
    const token = app ? await unseal(claimed.sealedToken, grantBinding(claimed.grantId)) : null;
    if (!app || !token) {
      await say(claimed.step === "pause" ? "uncertain" : "refused", claimed.step === "pause" ? null : false, "The stored access to this ad account can't be opened. Use Ads Manager.");
      return null;
    }
    const fetcher = fetcherFor(claimed);
    const live = () => readLive(app, token, claimed.campaignId, fetcher);
    try {
      if (claimed.step === "pause") {
        await setStatus(app, token, claimed.campaignId, "PAUSED", fetcher);
        // Meta said yes; it is off only once reading it back says so.
        const now = await live();
        if (now.campaign.status === "PAUSED") await say("done", false, "Meta confirmed the campaign is paused.");
        else await say("uncertain", null, "Pause asked for. Meta hasn't shown it as paused yet.");
        return null;
      }
      const before = await live();
      const outside = changedOutside(before, { adSetId: claimed.adSetId, adId: claimed.adId, dailyCents: claimed.currentDailyCents });
      if (claimed.step === "adjust_budget") {
        // A budget this step already changed (its answer was lost) is found here, not changed twice.
        if (before.adSets.length === 1 && before.adSets[0].id === claimed.adSetId && before.adSets[0].dailyCents === claimed.dailyCents) {
          await say("done", canSpend(before), "Meta shows the new daily budget.", claimed.dailyCents);
          return null;
        }
        if (outside) {
          await say("refused", canSpend(before), `${outside} Nothing was changed.`);
          return null;
        }
        await setDailyBudget(app, token, claimed.adSetId, claimed.dailyCents, fetcher);
        const after = await live();
        if (after.adSets[0]?.dailyCents === claimed.dailyCents) await say("done", canSpend(after), "Meta confirmed the new daily budget.", claimed.dailyCents);
        else await say("uncertain", canSpend(after), "Meta hasn't shown the new daily budget yet.");
        return null;
      }
      if (canSpend(before)) {
        await say("done", true, "Meta shows the campaign is on.");
        return null;
      }
      if (outside || claimed.endsAt === null) {
        await say("refused", false, `${outside ?? "There is no authorization in force."} It wasn't turned on.`);
        return null;
      }
      await setEnd(app, token, claimed.adSetId, claimed.endsAt, fetcher);
      const guarded = await live();
      if (!guarded.adSets[0]?.endsAt || guarded.adSets[0].endsAt > claimed.endsAt + 60_000) {
        await say("refused", false, "Meta didn't take the end date of your authorization, so it wasn't turned on.");
        return null;
      }
      // The campaign is the switch, and it goes last.
      await setStatus(app, token, claimed.adId, "ACTIVE", fetcher);
      await setStatus(app, token, claimed.adSetId, "ACTIVE", fetcher);
      await setStatus(app, token, claimed.campaignId, "ACTIVE", fetcher);
      const after = await live();
      if (canSpend(after)) await say("done", true, /REVIEW|PROCESS/.test(after.ads[0]?.delivery ?? "") ? "Meta confirmed it is on. Meta is still reviewing the ad." : "Meta confirmed the campaign is on.");
      else await say("uncertain", null, "Turned on. Meta hasn't shown it as on yet.");
    } catch (error) {
      const lost = !(error instanceof MetaError) || error.retryable;
      const words = wordsOf(error);
      if (error instanceof MetaError && error.kind === "auth") await ctx.runMutation(internal.marketingMetaAccess.note, { grantId: claimed.grantId, problem: words, lost: true });
      // A pause that Meta refused didn't happen. The campaign stays marked as on, and the sweep asks again.
      if (claimed.step === "pause") await say("uncertain", null, `Unable to confirm the pause. ${words}`);
      else if (lost) await say("uncertain", null, `Meta's answer was lost. ${words}`);
      else await undone(ctx, () => live(), words, say);
    }
    return null;
  },
});

/** Refused part of the way through: what it is now is read, never assumed. */
async function undone(_ctx: ActionCtx, live: () => ReturnType<typeof readLive>, words: string, say: (outcome: "refused" | "uncertain", on: boolean | null, words: string) => Promise<unknown>) {
  const now = await live().catch(() => null);
  await say(now ? "refused" : "uncertain", now ? canSpend(now) : null, words);
}

// ── What the screens show ────────────────────────────────────────────────────────────────────────

/** One Meta campaign Selestial made: its parts, its log, and whether a pause is really confirmed. */
export const operations = companyQuery({
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    const campaign = await ctx.db.get(args.campaignId);
    if (!campaign || campaign.companyId !== ctx.companyId) return null;
    const ex = campaign.execution;
    if (ex?.platform !== "meta") return null;
    const rows = await ctx.db.query("marketingMetaOperations").withIndex("by_campaign", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", campaign._id)).order("desc").take(30);
    const last = (await ctx.db.query("marketingActions").withIndex("by_campaign", (q) => q.eq("companyId", ctx.companyId).eq("campaignId", campaign._id)).order("desc").take(20)).find((a) => a.kind === "pause") ?? null;
    const pausing = ex.state === "active" && last !== null && last.createdAt >= ex.updatedAt - 1000 * 60 * 60 * 24;
    return {
      state: ex.state,
      pause: !pausing ? null : last!.state === "queued" || last!.state === "running" ? ("pending" as const) : last!.state === "uncertain" || last!.state === "failed" ? ("unconfirmed" as const) : null,
      adsManager: adsManagerUrl(ex.meta?.accountId ?? "", ex.meta?.campaignId),
      ids: ex.meta ?? null,
      log: rows.map((r) => ({ id: r._id, kind: r.kind, detail: r.detail, state: r.state, externalId: r.externalId ?? null, problem: r.problem ?? null, at: r.updatedAt })),
    };
  },
});
