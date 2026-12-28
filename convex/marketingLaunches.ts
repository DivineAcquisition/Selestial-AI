/**
 * Marketing › Launch ads (docs/marketing/07-launch.md): the functions behind the three screens, the live view and
 * Chat. What a launch is and how it changes lives in lib/marketing/launches.ts; what reaches an ad platform goes
 * through Marketing's one step queue (lib/marketing/execution.ts prepareStep), like every other step.
 *
 * Two decisions, both the Owner's and never one press:
 *   `approve`    freezes the plan as shown and asks for it to be made, paused. It cannot spend.
 *   `authorize`  allows spending on exactly what was made, for these days and amounts, in every channel or in none.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { noticeInApp } from "./lib/activation/notices";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent, type Actor } from "./lib/events";
import { enqueue } from "./lib/google/jobs";
import { launchState, requireLaunches } from "./lib/marketing/access";
import { approveVersion } from "./lib/marketing/approve";
import { EDIT_EXAMPLES, readEdit } from "./lib/marketing/brief";
import { freeCleanerHours, servicesThatFit } from "./lib/marketing/capacity";
import { workWords } from "./lib/marketing/compose";
import { activeAuthorization, campaignFacts, draftOf, googleAccounts, leadFormsOf, metaPageOf, platformReady, prepareStep, settle, SPENDS, targetOf } from "./lib/marketing/execution";
import { adFace } from "./lib/marketing/face";
import { matchedFrom, readFunnel, reportedFrom, type MatchedRecords } from "./lib/marketing/funnel";
import { adPlatformOf, channelName, fingerprintOf, maskedId, notSent, PLATFORM_NAME, providerLink } from "./lib/marketing/instructions";
import { adPhotos, APPROVAL_LIFE_MS, channelsOf, dayIn, editLaunch, hasRun, ownedLaunch, pageFor, plannedInstructions, readinessOf, restoreLaunch, saveVersion, startLaunch, wholeProblems, type Launch, type Readiness, type Told } from "./lib/marketing/launches";
import { addDays, budgetMeaning, dayCount, dayWords, planned, usd, WATCHING } from "./lib/marketing/launchPlan";
import { switchedOnHere } from "./lib/marketing/metaCapabilities";
import { liveGrant } from "./lib/marketing/metaGrants";
import { launchMode } from "./lib/marketing/release";
import { SIZES } from "./lib/marketing/creative/catalog";
import { adTargetValidator, type AdPlatform } from "./lib/marketing/schema";
import { CHANNELS, SERVICE_KIND_WORDS, SERVICE_KINDS } from "./lib/marketing/spec";
import { termsProblem, termsSummary, type SpendTerms } from "./lib/marketing/spend";
import { hashToken } from "./lib/recruiter/secrets";
import { isManager, isOwner } from "./lib/roles";
import { literals } from "./lib/statuses";
import { startOfDate } from "./lib/time";
import { observeCampaign, systemPause } from "./marketingExecution";
import { launchMetaPlan } from "./marketingMetaAds";
import { endAuthorizations, insertAuthorization } from "./marketingSpend";
import { internal } from "./_generated/api";

const { companyQuery, managerMutation, ownerMutation } = entitledBuilders({ agent: "marketing" });
const PATH = "/app/agents/marketing/launch";
const HOUR = 60 * 60 * 1000;

// ── Drafting ─────────────────────────────────────────────────────────────────────────────────────

export const start = managerMutation({
  fullPlan: true,
  args: { request: v.string(), kind: v.optional(literals(SERVICE_KINDS)) },
  handler: async (ctx, args) => {
    if (args.request.trim().length < 3 && !args.kind) throw userError("Say what work you want more of.");
    const id = await startLaunch(ctx, { request: args.request, kind: args.kind, origin: "screen" });
    await checkAccounts(ctx, (await ctx.db.get(id))!);
    return id;
  },
});

const channelWord = v.union(v.literal("google"), v.literal("meta"), v.literal("meta_form"));
const editValidator = v.union(
  v.object({ op: v.literal("channels"), channels: v.array(channelWord) }),
  v.object({ op: v.literal("area"), cities: v.array(v.string()), postalCodes: v.array(v.string()) }),
  v.object({ op: v.literal("total"), cents: v.number() }),
  v.object({ op: v.literal("daily"), cents: v.number(), channel: v.optional(literals(CHANNELS)) }),
  v.object({ op: v.literal("dates"), startOn: v.optional(v.string()), endOn: v.optional(v.string()), days: v.optional(v.number()) }),
  v.object({ op: v.literal("hard_limit"), on: v.boolean() }),
  v.object({ op: v.literal("no_offer") }),
  v.object({ op: v.literal("photo"), assetId: v.string() }),
  v.object({ op: v.literal("creative_set"), setId: v.union(v.id("marketingCreativeSets"), v.null()) }),
  v.object({ op: v.literal("creative"), itemId: v.id("marketingCreativeItems"), revisionId: v.id("marketingCreativeRevisions"), size: literals(SIZES) }),
  v.object({ op: v.literal("words"), channel: v.optional(literals(CHANNELS)), field: v.union(v.literal("headline"), v.literal("description"), v.literal("text")), index: v.number(), value: v.string() }),
  v.object({ op: v.literal("keywords"), keywords: v.optional(v.array(v.string())), negatives: v.optional(v.array(v.string())) }),
  v.object({ op: v.literal("capacity"), count: v.number() }),
  v.object({ op: v.literal("kind"), kind: literals(SERVICE_KINDS) }),
  v.object({ op: v.literal("destination"), kind: v.union(v.literal("booking_page"), v.literal("website")), url: v.optional(v.string()) }),
  v.object({ op: v.literal("answer"), id: v.string(), option: v.string() }),
  v.object({ op: v.literal("target"), channel: literals(CHANNELS), target: adTargetValidator }),
);

/** One or more changes from the screen's own controls. */
export const edit = managerMutation({
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches"), version: v.number(), edits: v.array(editValidator) },
  handler: async (ctx, args) => {
    const launch = await ownedLaunch(ctx, args.launchId);
    if (launch.version !== args.version) throw userError("This plan changed since you opened it. Look at it again, then make your change.");
    const out = await editLaunch(ctx, launch, args.edits, "Changed on the page.");
    if (args.edits.some((e) => e.op === "target" || e.op === "channels")) await checkAccounts(ctx, (await ctx.db.get(launch._id))!);
    return out;
  },
});

/** The same changes, typed: "only target Towson". What can't be told is said, never guessed. */
export const revise = managerMutation({
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches"), version: v.number(), words: v.string() },
  handler: async (ctx, args) => {
    const launch = await ownedLaunch(ctx, args.launchId);
    if (launch.version !== args.version) throw userError("This plan changed since you opened it. Look at it again, then make your change.");
    return reviseLaunch(ctx, launch, args.words);
  },
});
/** Shared with Chat (lib/chat/marketingTools.ts). */
export async function reviseLaunch(ctx: Parameters<typeof editLaunch>[0], launch: Launch, words: string) {
  const edits = readEdit(words, dayIn(Date.now(), ctx.company.timezone));
  if (!edits) throw userError(/\$/.test(words) ? "Say whether that amount is a day or in total." : `Selestial couldn't tell what to change. Try "${EDIT_EXAMPLES[0]}" or "${EDIT_EXAMPLES[1]}", or change it on the page.`);
  return editLaunch(ctx, launch, edits, words);
}

export const restore = managerMutation({
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches"), number: v.number() },
  handler: async (ctx, args) => {
    requireLaunches(ctx.company);
    await restoreLaunch(ctx, await ownedLaunch(ctx, args.launchId), args.number);
    return null;
  },
});

/** Plans an earlier launch again: new dates, the same length, a new draft. It needs its own approval. */
export const reuse = managerMutation({
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches") },
  handler: async (ctx, args) => {
    requireLaunches(ctx.company);
    const old = await ownedLaunch(ctx, args.launchId);
    const id = await startLaunch(ctx, { request: old.request || workWords(old.brief.serviceKind), kind: old.brief.serviceKind, origin: "reuse" });
    const channels = await channelsOf(ctx, old);
    const today = dayIn(Date.now(), ctx.company.timezone);
    const days = dayCount(old.brief.startOn, old.brief.endOn);
    const startOn = addDays(today, 1);
    const first = channels[0]?.version.stages;
    let launch = (await ctx.db.get(id))!;
    await editLaunch(ctx, launch, [
      { op: "channels", channels: channels.map((c) => (c.channel === "google_search" ? "google" : c.channel === "meta_lead_form" ? "meta_form" : "meta")) },
      { op: "dates", startOn, days },
      ...(first ? [{ op: "area" as const, cities: first.audience.cities, postalCodes: first.audience.postalCodes }] : []),
      ...channels.map((c) => ({ op: "daily" as const, cents: c.version.stages.channel.dailyBudgetCents ?? 100, channel: c.channel })),
      { op: "hard_limit", on: old.brief.hardLimit },
    ], "Planned again from an earlier launch.");
    // The words, photo and searches that ran, exactly, and where they ran. The dates and the approval are new.
    launch = (await ctx.db.get(id))!;
    for (const c of await channelsOf(ctx, launch)) {
      const was = channels.find((o) => o.channel === c.channel);
      if (!was) continue;
      const s = was.version.stages;
      await ctx.db.patch(c.version._id, { stages: { ...c.version.stages, audience: s.audience, offer: s.offer, creative: s.creative }, revision: c.version.revision + 1 });
      if (was.campaign.target) await ctx.db.patch(c.campaign._id, { target: was.campaign.target });
    }
    // Every question the earlier one settled is settled here too.
    await ctx.db.patch(id, { locks: old.locks, copiedFrom: old._id, brief: { ...launch.brief, ...(old.brief.creative ? { creative: old.brief.creative } : {}), serviceKeys: old.brief.serviceKeys, capacityGoal: old.brief.capacityGoal, questions: launch.brief.questions.filter((q) => q.id === "capacity") } });
    await saveVersion(ctx, (await ctx.db.get(id))!, `The same ads as "${old.name}", with new dates.`, []);
    await checkAccounts(ctx, (await ctx.db.get(id))!);
    return id;
  },
});

export const archive = managerMutation({
  windDown: true,
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches") },
  handler: async (ctx, args) => {
    const launch = await ownedLaunch(ctx, args.launchId);
    const channels = await channelsOf(ctx, launch);
    if (channels.some((c) => c.campaign.execution?.state === "active" || c.campaign.execution?.state === "creating")) throw userError("Stop advertising first. It can be put away once every ad is confirmed paused.");
    await stopLaunch(ctx, launch, byMember(ctx), "Put away.");
    await ctx.db.patch(launch._id, { state: "archived", updatedAt: Date.now() });
    return null;
  },
});

/** Reads what the ad accounts say about themselves: standing, currency, clock and billing. Reads only. */
async function checkAccounts(ctx: MutationCtx, launch: Launch) {
  for (const { channel, campaign } of await channelsOf(ctx, launch)) {
    const platform = adPlatformOf(channel)!;
    if (await platformReady(ctx, launch.companyId, platform)) continue;
    const { accountId } = await targetOf(ctx, campaign, platform);
    if (!accountId) continue;
    if (platform === "meta") {
      await ctx.scheduler.runAfter(0, internal.marketingMetaAds.checkAccount, { companyId: launch.companyId });
      continue;
    }
    const account = (await googleAccounts(ctx, launch.companyId)).find((r) => r.externalId.replace(/-/g, "") === accountId);
    if (account) await enqueue(ctx, { companyId: launch.companyId, connectionId: account.connectionId, kind: "marketing_account", key: `marketing_account:${accountId}:${Math.floor(Date.now() / 60_000)}`, payload: { accountId, ...(account.detail ? { loginCustomerId: account.detail } : {}) } });
  }
}
export const checkAgain = managerMutation({
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches") },
  handler: async (ctx, args) => {
    const launch = await ownedLaunch(ctx, args.launchId);
    await checkAccounts(ctx, launch);
    for (const { campaign } of await channelsOf(ctx, launch)) await observeCampaign(ctx, campaign, true);
    return null;
  },
});

// ── The Owner's two decisions ────────────────────────────────────────────────────────────────────

/** A Manager's plan, put in front of the Owner with the way straight to it. It approves nothing. */
export const sendToOwner = managerMutation({
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches") },
  handler: async (ctx, args) => sendLaunch(ctx, await ownedLaunch(ctx, args.launchId)),
});
/** Shared with Chat. */
export async function sendLaunch(ctx: Parameters<typeof editLaunch>[0], launch: Launch) {
  if (launch.state !== "open") throw userError("This launch has ended.");
  if (launch.brief.questions.length) throw userError(`One thing first: ${launch.brief.questions[0].words}`);
  const total = planned((await channelsOf(ctx, launch)).map((c) => ({ channel: c.channel, dailyCents: c.version.stages.channel.dailyBudgetCents ?? 0 })), dayCount(launch.brief.startOn, launch.brief.endOn));
  await ctx.db.patch(launch._id, { sentToOwner: { at: Date.now(), by: ctx.member._id, version: launch.version }, updatedAt: Date.now() });
  await noticeInApp(ctx, { companyId: launch.companyId, kind: "approval_required", agent: "marketing", headline: `${ctx.member.name} has ads ready for you to review`, summary: `${launch.name}. ${usd(total.totalCents)} planned over ${total.days} days. Nothing is made or spent until the Owner says so.`, target: { table: "marketingLaunches", id: launch._id, label: "Review the ads", href: `${PATH}/${launch._id}?step=review` }, key: `launch-review:${launch._id}:${launch.version}` });
  await recordEvent(ctx, { companyId: launch.companyId, type: "marketing.launch_sent", actor: byMember(ctx), subject: { table: "marketingLaunches", id: launch._id }, data: { version: launch.version } });
  return null;
}

/** Hands one approved channel to its worker, to be made paused. Meta's takes exactly what was approved with it. */
async function createChannel(ctx: Parameters<typeof editLaunch>[0] & { member: Doc<"members"> }, campaignId: Id<"marketingCampaigns">, reason: string) {
  const campaign = (await ctx.db.get(campaignId))!;
  const meta = campaign.channel && adPlatformOf(campaign.channel) === "meta" ? await launchMetaPlan(ctx, ctx.company, campaign) : null;
  if (meta && !meta.ok) return meta;
  return prepareStep(ctx, { companyId: ctx.companyId, kind: "create_paused", campaignId, ...(meta?.ok ? { metaPlan: meta.metaPlan } : {}), reason, by: byMember(ctx), person: { memberId: ctx.member._id, owner: true } });
}

type PrepareRow = { campaignId: Id<"marketingCampaigns">; ok: boolean; why: string | null };
/**
 * Approve ads and prepare. The Owner approves exactly what they read (`key`), it is frozen, and each channel is made
 * paused in its ad account. A channel that can't be made doesn't hold the other: it says why and can be fixed. This
 * never allows spending, and an earlier permission to spend ends.
 */
export const approve = ownerMutation({
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches"), key: v.string() },
  handler: async (ctx, args) => {
    requireLaunches(ctx.company);
    if (ctx.support) throw userError("Only the Owner approves ads.");
    const launch = await ownedLaunch(ctx, args.launchId);
    if (launch.state !== "open") throw userError("This launch has ended. Reuse it to plan it again.");
    const { channels, key } = await plannedInstructions(ctx, launch);
    if (key !== args.key) throw userError("The plan changed since you read it. Read it again before approving.");
    // Approving ends the spending permission the last approval had. On ads that are on, that took the permission away from
    // under them: from an older page, they ran on without it and were paused later without a reason anyone could see.
    const on = channels.filter((told) => told.campaign.execution?.state === "active").map((told) => channelName(told.channel));
    if (on.length) throw userError(`${on.join(" and ")} ${on.length > 1 ? "are" : "is"} on under the last approval. Pause the ads first, then approve the plan again.`);
    const whole = await wholeProblems(ctx, ctx.company, launch, channels);
    if (whole.length) throw userError(whole[0]);
    const now = Date.now();
    const results: PrepareRow[] = [];
    const approved: NonNullable<Launch["approval"]>["channels"] = [];
    for (const told of channels) {
      const ready = await readinessOf(ctx, ctx.company, launch, told);
      const content = ready.checks.find((c) => c.state === "blocked" && (c.id === "content" || c.id === "photo" || c.id === "creative" || c.id === "plan"));
      if (content) throw userError(`${channelName(told.channel)}: ${content.words}`);
      const { campaign, version } = told;
      const frozen = await targetOf(ctx, campaign, adPlatformOf(told.channel)!);
      await ctx.db.patch(campaign._id, { target: { ...frozen } });
      if (version.state !== "approved" || campaign.approvedVersionId !== version._id) await approveVersion(ctx, (await ctx.db.get(campaign._id))!, version, ctx.member._id);
      await endAuthorizations(ctx, campaign._id, "superseded", byMember(ctx), "The plan was approved again.");
      await noteCreativeUse(ctx, launch, campaign._id, version._id, told.channel);
      approved.push({ campaignId: campaign._id, versionId: version._id, key: told.result.ok ? await hashToken(fingerprintOf(told.result.instructions)) : "not ready" });
      const ex = campaign.execution;
      if (ex && ex.versionId === version._id && (ex.state === "paused" || ex.state === "creating")) {
        // Already made, exactly this: looked at again instead of made again.
        if (ex.state === "paused") await observeCampaign(ctx, campaign);
        results.push({ campaignId: campaign._id, ok: true, why: null });
        continue;
      }
      const blocked = ready.checks.find((c) => c.state === "blocked" && c.stops === "prepare");
      const out = blocked ? { ok: false as const, why: blocked.words } : await createChannel(ctx, campaign._id, `Approved by the Owner in the launch "${launch.name}".`);
      results.push({ campaignId: campaign._id, ok: out.ok, why: out.ok ? null : out.why });
    }
    // Bound to what was frozen: the accounts resolved above are part of it.
    const after = await plannedInstructions(ctx, (await ctx.db.get(launch._id))!);
    await ctx.db.patch(launch._id, { approval: { at: now, by: ctx.member._id, key: after.key, version: launch.version, channels: approved }, authorization: undefined, attention: undefined, stoppedAt: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.launch_approved", actor: byMember(ctx), subject: { table: "marketingLaunches", id: launch._id }, data: { version: launch.version, channels: channels.length } });
    return results;
  },
});

/**
 * Writes down which exact ad of which set this campaign version runs, so its results are credited to that ad alone. One
 * approved in its place before it ever ran takes the credit over; one that ran keeps its own.
 */
async function noteCreativeUse(ctx: MutationCtx, launch: Launch, campaignId: Id<"marketingCampaigns">, versionId: Id<"marketingCampaignVersions">, channel: string) {
  if (!channel.startsWith("meta")) return;
  const pick = launch.brief.creative?.pick;
  const now = Date.now();
  let held = false;
  for (const use of await ctx.db.query("marketingCreativeUses").withIndex("by_campaign", (q) => q.eq("companyId", launch.companyId).eq("campaignId", campaignId)).order("desc").take(50)) {
    if (use.replacedAt !== undefined) continue;
    if (pick && use.revisionId === pick.revisionId && use.assetId === pick.assetId && use.versionId === versionId) held = true;
    else await ctx.db.patch(use._id, { replacedAt: now });
  }
  if (pick && !held) await ctx.db.insert("marketingCreativeUses", { companyId: launch.companyId, setId: launch.brief.creative!.setId, itemId: pick.itemId, revisionId: pick.revisionId, assetId: pick.assetId, launchId: launch._id, campaignId, versionId, at: now });
}

/** Tries one channel again after its problem was fixed. The same approved plan; what was already made is found, not repeated. */
export const prepareAgain = ownerMutation({
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches"), campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    requireLaunches(ctx.company);
    const launch = await ownedLaunch(ctx, args.launchId);
    await requireApproved(ctx, launch);
    if (!launch.channels.some((c) => c.campaignId === args.campaignId)) throw userError("Not found.", "not_found");
    const out = await createChannel(ctx, args.campaignId, "Tried again by the Owner.");
    if (!out.ok) throw userError(out.why);
    return null;
  },
});

/** Why the approval on file doesn't cover the plan as it is now, or null. */
async function approvalProblem(ctx: QueryCtx | MutationCtx, launch: Launch, key?: string): Promise<string | null> {
  if (!launch.approval) return "Approve the ads first.";
  if (launch.approval.version !== launch.version) return "The plan changed since it was approved. Approve it again.";
  if (Date.now() - launch.approval.at > APPROVAL_LIFE_MS) return "The approval is more than two weeks old. Read the plan and approve it again.";
  if ((key ?? (await plannedInstructions(ctx, launch)).key) !== launch.approval.key) return "Something this plan rests on changed since it was approved: its words, account, page or budget. Approve it again.";
  return null;
}
async function requireApproved(ctx: MutationCtx, launch: Launch) {
  const problem = await approvalProblem(ctx, launch);
  if (problem) throw userError(problem);
}

type Terms = { campaign: Doc<"marketingCampaigns">; channel: Told["channel"]; platform: AdPlatform; terms: SpendTerms; dailyCents: number; totalCents: number };
/** What the Owner allows, per channel, and the one text they read. The same terms every worker checks. */
async function launchTerms(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, launch: Launch, channels: readonly Told[], now: number): Promise<{ rows: Terms[]; startsAt: number; scheduled: boolean; summary: string; days: number; totalCents: number }> {
  const today = dayIn(now, company.timezone);
  const startOn = launch.brief.startOn > today ? launch.brief.startOn : today;
  const days = Math.max(1, dayCount(startOn, launch.brief.endOn));
  const scheduled = launch.brief.startOn > today;
  const rows: Terms[] = [];
  let startsAt = 0;
  for (const { channel, campaign, version } of channels) {
    const platform = adPlatformOf(channel)!;
    const { accountId } = await targetOf(ctx, campaign, platform);
    const account = accountId ? await ctx.db.query("marketingAdAccounts").withIndex("by_company_account", (q) => q.eq("companyId", launch.companyId).eq("platform", platform).eq("accountId", accountId)).first() : null;
    const zone = account?.timezone ?? company.timezone;
    const dailyCents = campaign.execution?.dailyCents ?? version.stages.channel.dailyBudgetCents ?? 0;
    const facts = await campaignFacts(ctx, campaign, company, now);
    // One turned on again keeps its original total: what it already spent counts toward it.
    const planTotal = dailyCents * (launch.brief.hardLimit || campaign.execution?.everRan ? dayCount(launch.brief.startOn, launch.brief.endOn) : days);
    const totalCents = Math.max(dailyCents, planTotal, 0);
    const from = scheduled ? startOfDate(startOn, zone) : Math.floor(now / HOUR) * HOUR;
    startsAt = Math.max(startsAt, from);
    rows.push({ campaign, channel, platform, dailyCents, totalCents, terms: { dailyCents, minDailyCents: dailyCents, monthlyCents: totalCents + (facts.spentMonthCents ?? 0), totalCents, startsAt: from, endsAt: startOfDate(addDays(launch.brief.endOn, 1), zone), operations: [campaign.execution?.everRan ? "resume" : "activate"] } });
  }
  const totalCents = rows.reduce((sum, r) => sum + r.totalCents, 0);
  const lines = rows.map((r) => `${channelName(r.channel)}: ${usd(r.dailyCents)} a day, ${usd(r.totalCents)} planned in all.`);
  const summary = [
    `${scheduled ? `Start ${dayWords(startOn)}` : "Start now"} and stop after ${dayWords(launch.brief.endOn)}.`,
    ...lines,
    ...(rows.length > 1 ? [`Together: ${usd(rows.reduce((sum, r) => sum + r.dailyCents, 0))} a day, ${usd(totalCents)} planned.`] : []),
    launch.brief.hardLimit ? "Each ad platform holds its total and doesn't charge past it." : "These are daily averages. One day can cost more.",
    ...(rows.length > 1 ? ["If one can't start, the other is paused until you decide."] : []),
  ].join("\n");
  return { rows, startsAt, scheduled, summary, days, totalCents };
}

/**
 * Authorize spend and launch, or schedule it. One confirmation, itemized by channel: every channel's account, version,
 * amounts, dates and checks must hold now, or nothing is authorized anywhere (one transaction). Each worker checks its
 * own part again when it starts and right before the ad platform is asked.
 */
export const authorize = ownerMutation({
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches"), key: v.string(), summary: v.string() },
  handler: async (ctx, args) => {
    requireLaunches(ctx.company);
    if (ctx.support) throw userError("Only the Owner authorizes ad spending.");
    const launch = await ownedLaunch(ctx, args.launchId);
    if (launch.state !== "open") throw userError("This launch has ended.");
    const now = Date.now();
    const { channels, key } = await plannedInstructions(ctx, launch);
    if (key !== args.key) throw userError("The plan changed since you read it. Read it again before authorizing.");
    const problem = await approvalProblem(ctx, launch, key);
    if (problem) throw userError(problem);
    if (launch.brief.endOn < dayIn(now, ctx.company.timezone)) throw userError("The last day has passed. Choose new dates and approve the plan again.");
    const whole = await wholeProblems(ctx, ctx.company, launch, channels);
    if (whole.length) throw userError(whole[0]);
    for (const told of channels) {
      const name = channelName(told.channel);
      const ex = told.campaign.execution;
      if (!ex || ex.state !== "paused" || ex.versionId !== told.campaign.approvedVersionId) throw userError(ex?.state === "active" ? `${name} is already on.` : `${name} isn't ready yet: it has to exist, paused, first.`);
      const readback = (await draftOf(ctx, ex))?.row.readback;
      if (!readback?.matches) throw userError(`${name}: ${readback ? `what is in ${PLATFORM_NAME[ex.platform]} isn't what you approved. ${readback.differences[0] ?? ""}` : "it hasn't been checked in the ad account yet."}`);
      const ready = await readinessOf(ctx, ctx.company, launch, told);
      const blocked = ready.checks.find((c) => c.state === "blocked");
      if (blocked) throw userError(`${name}: ${blocked.words}`);
      if (ex.observed?.delivery === "rejected") throw userError(`${name}: ${ex.observed.words} Change the ad and approve it again.`);
    }
    const terms = await launchTerms(ctx, ctx.company, launch, channels, now);
    if (terms.summary !== args.summary) throw userError("The amounts or dates changed since you read them. Read them again before authorizing.");
    const ids: Id<"marketingAdAuthorizations">[] = [];
    for (const row of terms.rows) {
      const wrong = termsProblem(row.terms, now);
      if (wrong) throw userError(`${channelName(row.channel)}: ${wrong}`);
      ids.push(await insertAuthorization(ctx, { campaign: row.campaign, memberId: ctx.member._id, terms: row.terms, summary: termsSummary(row.terms, ctx.company.timezone), launchId: launch._id }));
    }
    await ctx.db.patch(launch._id, { authorization: { at: now, by: ctx.member._id, key, startsAt: terms.startsAt, scheduled: terms.scheduled, summary: terms.summary, ids }, attention: undefined, stoppedAt: undefined, updatedAt: now });
    for (const row of terms.rows) {
      const step = await prepareStep(ctx, { companyId: ctx.companyId, kind: row.campaign.execution!.everRan ? "resume" : "activate", campaignId: row.campaign._id, ...(terms.scheduled ? { scheduledFor: row.terms.startsAt } : {}), reason: `Authorized by the Owner in the launch "${launch.name}".`, by: byMember(ctx), person: { memberId: ctx.member._id, owner: true } });
      // Thrown, so nothing above is kept: every channel is authorized or none is.
      if (!step.ok) throw userError(`${channelName(row.channel)}: ${step.why}`);
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.launch_authorized", actor: byMember(ctx), subject: { table: "marketingLaunches", id: launch._id }, data: { channels: channels.length, totalCents: terms.totalCents, scheduled: terms.scheduled } });
    return { scheduled: terms.scheduled, startsAt: terms.startsAt };
  },
});

/** Pauses every ad of a launch, and takes a scheduled start off. The Owner turns it on again with a new authorization. */
export const pause = managerMutation({
  windDown: true,
  args: { launchId: v.id("marketingLaunches") },
  handler: async (ctx, args) => stopLaunch(ctx, await ownedLaunch(ctx, args.launchId), byMember(ctx), "Paused by someone on your team.", "person"),
});
/** Stop advertising, for one launch: every waiting step that spends ends now, its authorizations end, and its ads are paused. */
export const stop = managerMutation({
  windDown: true,
  args: { launchId: v.id("marketingLaunches") },
  handler: async (ctx, args) => {
    const launch = await ownedLaunch(ctx, args.launchId);
    const out = await stopLaunch(ctx, launch, byMember(ctx), "Stop advertising.");
    await ctx.db.patch(launch._id, { stoppedAt: Date.now(), updatedAt: Date.now() });
    return out;
  },
});

export async function stopLaunch(ctx: MutationCtx, launch: Launch, by: Actor, why: string, cause: "person" | "stop_advertising" | "protective" = "stop_advertising") {
  let paused = 0;
  let cancelled = 0;
  // Nothing can spend from here on: first the permission, then whatever was waiting to use it, then the ads.
  for (const { campaignId } of [...launch.channels, ...launch.setAside]) {
    const campaign = await ctx.db.get(campaignId);
    if (!campaign || campaign.companyId !== launch.companyId) continue;
    await endAuthorizations(ctx, campaignId, "stopped", by, why);
    const steps = await ctx.db.query("marketingActions").withIndex("by_campaign", (q) => q.eq("companyId", launch.companyId).eq("campaignId", campaignId)).order("desc").take(50);
    for (const step of steps) {
      if (!SPENDS.includes(step.kind) || !["awaiting_approval", "queued", "scheduled"].includes(step.state)) continue;
      await settle(ctx, step, "cancelled", why);
      cancelled += 1;
    }
    if (campaign.execution?.state === "active" && (await systemPause(ctx, campaignId, cause, why, by)).ok) paused += 1;
  }
  await recordEvent(ctx, { companyId: launch.companyId, type: "marketing.launch_stopped", actor: by, subject: { table: "marketingLaunches", id: launch._id }, data: { paused, cancelled, cause } });
  return { paused, cancelled };
}

/**
 * One channel's step ended. In a launch of two that were to start together, one that can't start stops the other: it is
 * paused, everything waiting ends, and the Owner decides. A step someone stopped on purpose isn't a failure.
 */
export const stepSettled = internalMutation({
  args: { actionId: v.id("marketingActions") },
  handler: async (ctx, args) => {
    const step = await ctx.db.get(args.actionId);
    const campaign = step?.campaignId ? await ctx.db.get(step.campaignId) : null;
    const launch = campaign?.launchId ? await ctx.db.get(campaign.launchId) : null;
    if (!step || !campaign || !launch || launch.state !== "open") return null;
    if (step.kind !== "activate" && step.kind !== "resume") return null;
    if ((step.state !== "failed" && step.state !== "cancelled") || !launch.authorization || launch.stoppedAt || step.createdAt < launch.authorization.at) return null;
    if (launch.attention?.kind === "partial" || !(await activeOrWaiting(ctx, launch, campaign._id))) {
      if (!launch.attention && launch.channels.length > 0) await ctx.db.patch(launch._id, { attention: { kind: "partial", words: `${channelName(campaign.channel!)} couldn't start. ${step.result ?? ""}`.slice(0, 500), at: Date.now() } });
      return null;
    }
    const others = launch.channels.filter((c) => c.campaignId !== campaign._id).map((c) => channelName(c.channel)).join(" and ");
    await ctx.db.patch(launch._id, { attention: { kind: "partial", words: `${channelName(campaign.channel!)} couldn't start, so ${others} won't run alone until you decide. ${step.result ? `${step.result.replace(/[.\s]+$/, "")}. ` : ""}If ${others} was on for a few minutes, it may have spent a little.`.slice(0, 600), at: Date.now() } });
    await stopLaunch(ctx, launch, { kind: "system" }, `${channelName(campaign.channel!)} couldn't start.`, "protective");
    await noticeInApp(ctx, { companyId: launch.companyId, kind: "needs_information", agent: "marketing", headline: `${launch.name}: only one place could start`, summary: `${channelName(campaign.channel!)} couldn't start. ${others} is paused until you decide.`, target: { table: "marketingLaunches", id: launch._id, label: "Decide", href: `${PATH}/${launch._id}` }, key: `launch-partial:${step._id}` });
    return null;
  },
});
async function activeOrWaiting(ctx: MutationCtx, launch: Launch, except: Id<"marketingCampaigns">) {
  for (const { campaignId } of launch.channels) {
    if (campaignId === except) continue;
    const campaign = await ctx.db.get(campaignId);
    if (campaign?.execution?.state === "active") return true;
    const steps = await ctx.db.query("marketingActions").withIndex("by_campaign", (q) => q.eq("companyId", launch.companyId).eq("campaignId", campaignId)).order("desc").take(10);
    if (steps.some((s) => SPENDS.includes(s.kind) && ["queued", "scheduled", "running", "uncertain"].includes(s.state))) return true;
  }
  return false;
}

/**
 * Goes on with one channel at its own amount, as a new plan. The Owner still approves it and authorizes its spending:
 * the money meant for the other channel is not moved to it.
 */
export const continueWith = ownerMutation({
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches"), campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    requireLaunches(ctx.company);
    const launch = await ownedLaunch(ctx, args.launchId);
    const channels = await channelsOf(ctx, launch);
    const kept = channels.find((c) => c.campaign._id === args.campaignId);
    if (!kept || launch.state !== "open") throw userError("Not found.", "not_found");
    if (channels.some((c) => c.campaign.execution?.state === "active")) throw userError("Wait until every ad is confirmed paused, then decide.");
    const gone = channels.filter((c) => c !== kept);
    const dailyCents = kept.version.stages.channel.dailyBudgetCents ?? 0;
    const brief = { ...launch.brief, dailyCents };
    delete brief.askedTotalCents;
    await ctx.db.patch(launch._id, { channels: [{ channel: kept.channel, campaignId: kept.campaign._id }], setAside: [...launch.setAside, ...gone.map((c) => ({ channel: c.channel, campaignId: c.campaign._id }))], brief, attention: undefined, approval: undefined, authorization: undefined, updatedAt: Date.now() });
    await saveVersion(ctx, (await ctx.db.get(launch._id))!, `${channelName(kept.channel)} only.`, [{ field: "channels", label: "Where it runs", before: channels.map((c) => channelName(c.channel)).join(" and "), after: channelName(kept.channel) }]);
    return null;
  },
});

/**
 * New daily amounts for ads that are already on. Old and new are shown, the Owner signs them, and each platform is asked.
 * Nothing moves between channels unless both rows say so.
 */
export const changeBudget = ownerMutation({
  fullPlan: true,
  args: { launchId: v.id("marketingLaunches"), rows: v.array(v.object({ campaignId: v.id("marketingCampaigns"), fromCents: v.number(), toCents: v.number() })) },
  handler: async (ctx, args) => {
    requireLaunches(ctx.company);
    if (ctx.support) throw userError("Only the Owner authorizes ad spending.");
    const launch = await ownedLaunch(ctx, args.launchId);
    if (launch.brief.hardLimit) throw userError("These ads run on a total each platform enforces, so there is no daily amount to change. Reuse the launch with a new total.");
    const now = Date.now();
    const days = Math.max(1, dayCount(dayIn(now, ctx.company.timezone), launch.brief.endOn));
    for (const row of args.rows) {
      const campaign = launch.channels.some((c) => c.campaignId === row.campaignId) ? await ctx.db.get(row.campaignId) : null;
      const auth = campaign ? await activeAuthorization(ctx, campaign) : null;
      if (!campaign?.execution || campaign.execution.state !== "active" || !auth) throw userError("Only ads that are on can have their budget changed here.");
      if (campaign.execution.dailyCents !== row.fromCents) throw userError("The budget changed since you opened this. Look again.");
      const facts = await campaignFacts(ctx, campaign, ctx.company, now);
      if (facts.spentTotalCents === null) throw userError(`${channelName(campaign.channel!)} hasn't reported what it spent yet, so its budget can't be changed.`);
      const totalCents = facts.spentTotalCents + row.toCents * days;
      const terms: SpendTerms = { ...auth.terms, dailyCents: row.toCents, minDailyCents: Math.min(row.toCents, row.fromCents), totalCents, monthlyCents: Math.max(totalCents, row.toCents), startsAt: Math.min(auth.terms.startsAt, now), operations: ["adjust_budget"] };
      const wrong = termsProblem(terms, now);
      if (wrong) throw userError(wrong);
      await insertAuthorization(ctx, { campaign, memberId: ctx.member._id, terms, summary: termsSummary(terms, ctx.company.timezone), launchId: launch._id });
      const step = await prepareStep(ctx, { companyId: ctx.companyId, kind: "adjust_budget", campaignId: campaign._id, dailyCents: row.toCents, reason: `Changed by the Owner from ${usd(row.fromCents)} to ${usd(row.toCents)} a day.`, by: byMember(ctx), person: { memberId: ctx.member._id, owner: true } });
      if (!step.ok) throw userError(step.why);
    }
    return null;
  },
});

// ── What the screens read ────────────────────────────────────────────────────────────────────────

/** Where one channel stands, from what was seen, in the order it is said. */
type ChannelState = "draft" | "blocked" | "preparing" | "failed" | "paused_ready" | "changed" | "scheduled" | "starting" | "checking" | "in_review" | "eligible" | "delivering" | "rejected" | "pause_pending" | "paused" | "ended" | "unknown";
const STATE_WORDS: Record<ChannelState, string> = { draft: "Draft", blocked: "Needs something first", preparing: "Being prepared, paused", failed: "Couldn't be prepared", paused_ready: "Prepared and paused", changed: "Not what you approved", scheduled: "Scheduled", starting: "Turning on", checking: "Checking with the platform", in_review: "In review", eligible: "On, not seen yet", delivering: "Showing", rejected: "Not approved by the platform", pause_pending: "Pausing, not confirmed", paused: "Paused", ended: "Ended", unknown: "Not known" };

async function channelView(ctx: QueryCtx, launch: Launch, told: Told, ready: Readiness, now: number) {
  const { channel, campaign, version, result } = told;
  const platform = adPlatformOf(channel)!;
  const ex = campaign.execution ?? null;
  const draft = ex ? await draftOf(ctx, ex) : null;
  const steps = await ctx.db.query("marketingActions").withIndex("by_campaign", (q) => q.eq("companyId", launch.companyId).eq("campaignId", campaign._id)).order("desc").take(12);
  const last = steps.find((s) => s.state !== "cancelled" || s.kind !== "activate") ?? null;
  const target = await targetOf(ctx, campaign, platform);
  const meta = platform === "meta" ? await liveGrant(ctx, launch.companyId, "ads") : null;
  const google = platform === "google" ? (await googleAccounts(ctx, launch.companyId)).find((r) => r.externalId.replace(/-/g, "") === target.accountId) : null;
  const page = platform === "meta" ? await metaPageOf(ctx, launch.companyId, channel === "meta_lead_form") : null;
  const current = ex !== null && ex.versionId === campaign.approvedVersionId && campaign.approvedVersionId === version._id;
  let state: ChannelState = ready.prepare ? "draft" : "blocked";
  let words = ready.prepare ? "Nothing has been made yet." : (ready.checks.find((c) => c.state === "blocked")?.words ?? "");
  const where = PLATFORM_NAME[platform];
  if (ex && (current || ex.everRan)) {
    const activating = steps.find((s) => (s.kind === "activate" || s.kind === "resume") && ["scheduled", "queued", "running", "uncertain", "awaiting_approval"].includes(s.state));
    const seen = ex.observed;
    if (ex.state === "creating") [state, words] = last?.state === "uncertain" ? ["checking", `${where}'s answer was lost. Selestial is looking for what was made before trying again.`] : ["preparing", `Being made in ${where}, paused. It can't spend.`];
    else if (ex.state === "failed") [state, words] = ["failed", (draft?.platform === "google" ? draft.row.problem : undefined) ?? last?.result ?? "It couldn't be made. Nothing can spend."];
    else if (ex.state === "active" && ex.pauseWantedAt !== undefined) [state, words] = ["pause_pending", `Selestial asked ${where} to pause it and hasn't had that confirmed. It may still be spending.`];
    else if (ex.state === "active") [state, words] = seen && seen.delivery !== "unknown" ? [seen.delivery === "blocked" ? "unknown" : (seen.delivery as ChannelState), seen.words] : ["checking", `Turned on. Waiting for ${where} to say whether it can show.`];
    else if (activating) [state, words] = activating.state === "scheduled" ? ["scheduled", `Starts ${new Date(activating.runAt!).toLocaleString("en-US", { timeZone: (await ctx.db.get(launch.companyId))!.timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. Everything is checked again then.`] : activating.state === "uncertain" ? ["checking", `${where}'s answer was lost. Selestial is checking before it asks again.`] : ["starting", `Asking ${where} to turn it on.`];
    else if (seen?.delivery === "ended") [state, words] = ["ended", seen.words];
    else if (seen?.delivery === "rejected") [state, words] = ["rejected", seen.words];
    else if (ex.everRan) [state, words] = ["paused", { marketing: "Marketing paused it.", person: "Someone paused it.", stop_advertising: "Stop advertising paused it.", emergency: "Paused automatically: a limit, its last day, or its authorization ended.", protective: "Paused because the other place couldn't start." }[ex.pausedBy ?? "marketing"]];
    else if (draft?.row.readback && !draft.row.readback.matches) [state, words] = ["changed", draft.row.readback.differences.slice(0, 2).join(" ")];
    else [state, words] = ["paused_ready", `In ${where}, paused and checked against what you approved. It can't spend.`];
  }
  const s = version.stages;
  return {
    campaignId: campaign._id,
    channel,
    platform,
    name: channelName(channel),
    state,
    stateWords: STATE_WORDS[state],
    words,
    // Just turned on, its time is set back so the next look comes at once (marketingExecution.ts): nobody has seen it yet.
    seenAt: ex?.observed && !(ex.state === "active" && ex.observed.delivery === "unknown") ? ex.observed.at : null,
    everRan: ex?.everRan ?? false,
    running: ex?.state === "active",
    dailyCents: s.channel.dailyBudgetCents ?? 0,
    runningDailyCents: ex?.dailyCents ?? null,
    account: target.accountId ? { id: target.accountId, name: (platform === "google" ? google?.label : meta?.assetName) || PLATFORM_NAME[platform], masked: maskedId(target.accountId) } : null,
    page: page ? { id: page.id, name: page.name, instagramId: page.instagramId ?? null, instagram: page.instagramName ?? null, instagramUsed: target.instagramId !== undefined } : null,
    form: target.formId ? { id: target.formId, name: target.formName ?? "Instant form" } : null,
    ad: await adFace(ctx, launch.companyId, version),
    words_: { headlines: s.creative.headlines, descriptions: s.creative.descriptions, text: s.creative.primaryTexts[0] ?? "", keywords: s.creative.keywords, negatives: s.creative.negativeKeywords, match: s.creative.keywordMatch ?? "phrase", photo: s.creative.assetIds[0] ?? null },
    area: { postalCodes: s.audience.postalCodes, cities: s.audience.cities },
    link: result.ok ? (result.instructions.platform === "google" ? result.instructions.finalUrl : result.instructions.destination.kind === "website" ? result.instructions.destination.url : null) : null,
    problems: result.ok ? [] : result.problems,
    notSent: notSent(s),
    applied: current ? (draft?.row.readback?.applied ?? []) : [],
    differences: current ? (draft?.row.readback?.differences ?? []) : [],
    checks: ready.checks,
    ready: { prepare: ready.prepare, spend: ready.spend },
    providerLink: providerLink(platform, campaign.launch?.accountId, campaign.launch?.externalCampaignId),
    budgetMeaning: budgetMeaning(platform, launch.brief.hardLimit),
    nextLookAt: ex?.state === "active" && ex.observed ? ex.observed.at + (now - (campaign.launch?.at ?? 0) < 24 * HOUR ? 20 * 60_000 : 2 * HOUR) : null,
  };
}

/** Money customers really paid for the jobs these ads brought, less refunds. */
async function collectedFor(ctx: QueryCtx, companyId: Id<"companies">, jobIds: Iterable<string>) {
  let cents = 0;
  const payers = new Set<string>();
  const seen = new Set<string>();
  for (const raw of jobIds) {
    const jobId = ctx.db.normalizeId("jobs", raw);
    if (!jobId) continue;
    for (const invoice of await ctx.db.query("invoices").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).take(5)) {
      if (seen.has(invoice._id)) continue;
      seen.add(invoice._id);
      for (const p of await ctx.db.query("payments").withIndex("by_company_invoice", (q) => q.eq("companyId", companyId).eq("invoiceId", invoice._id)).take(20)) {
        if (p.status !== "succeeded") continue;
        const net = p.amountCents - p.refundedCents;
        cents += net;
        if (net > 0) payers.add(p.customerId);
      }
    }
  }
  return { cents, payers: payers.size };
}

/** What each channel and the launch led to. Platform counts and Selestial's own records stay apart, and a customer or job is counted once. */
export async function resultsOf(ctx: QueryCtx, launch: Launch, channels: readonly { channel: Told["channel"]; campaign: Doc<"marketingCampaigns"> }[], money: boolean) {
  const merged: MatchedRecords = { touches: [], sessions: new Map(), opportunities: new Map(), bookings: new Map(), jobs: new Map() };
  const all: Awaited<ReturnType<typeof readFunnel>>["rows"][number][][] = [];
  const outcomes = async (records: MatchedRecords, since: number) => {
    const m = matchedFrom(records);
    const jobs = [...records.jobs].filter(([, j]) => j.status !== "cancelled").map(([id]) => id);
    const paid = await collectedFor(ctx, launch.companyId, jobs);
    const customers = new Set<string>();
    for (const id of records.opportunities.keys()) {
      const opportunity = await ctx.db.get(id as Id<"salesOpportunities">);
      if (opportunity?.customerId) customers.add(opportunity.customerId);
    }
    // A walkthrough is an appointment, never a cleaning: counted from its own record.
    const visits = customers.size ? await ctx.db.query("assessments").withIndex("by_company_scheduled", (q) => q.eq("companyId", launch.companyId).gte("scheduledAt", since)).take(500) : [];
    const walkthroughs = new Set(visits.filter((a) => customers.has(a.customerId) && !/cancel/i.test(a.status)).map((a) => a.customerId)).size;
    return { inquiries: m.inquiries, visits: m.visits, qualified: m.qualified, walkthroughs, booked: m.booked, paidCustomers: paid.payers, collectedCents: money ? paid.cents : null };
  };
  const rows = [];
  let since = Date.now();
  for (const { channel, campaign } of channels) {
    const { rows: reportedRows, records } = await readFunnel(ctx, launch.companyId, campaign._id);
    const platform = adPlatformOf(channel)!;
    const own = reportedRows.filter((r) => r.source === platform);
    all.push(own);
    merged.touches.push(...records.touches);
    for (const kind of ["sessions", "opportunities", "bookings", "jobs"] as const) for (const [id, row] of records[kind]) (merged[kind] as Map<string, unknown>).set(id, row);
    const at = campaign.launch?.at ?? campaign.createdAt;
    since = Math.min(since, at);
    const reported = reportedFrom(own);
    const out = await outcomes(records, at);
    rows.push({ campaignId: campaign._id, channel, name: channelName(channel), reported: { spendCents: reported.days ? reported.spendCents : null, impressions: reported.impressions, clicks: reported.clicks, leads: reported.days ? reported.platformLeads : null, lastDay: reported.lastDay }, ...out, costPerBookedCents: reported.spendCents && out.booked ? Math.round(reported.spendCents / out.booked) : null });
  }
  const spend = rows.some((r) => r.reported.spendCents !== null) ? rows.reduce((sum, r) => sum + (r.reported.spendCents ?? 0), 0) : null;
  const together = await outcomes(merged, since);
  // Requests from ads that arrived without a campaign's code, or for no campaign here: kept, and said, never spread around.
  const unmatched = (await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_received", (q) => q.eq("companyId", launch.companyId).gte("receivedAt", since)).take(300)).filter((d) => d.state === "done" && d.origin !== "organic" && !d.campaignId).length;
  return { channels: rows, together: { spendCents: spend, partial: rows.some((r) => r.reported.spendCents === null), ...together, costPerBookedCents: spend && together.booked ? Math.round(spend / together.booked) : null }, unmatched };
}

type Alert = { id: string; tone: "stop" | "warn"; title: string; detail: string; action?: { label: string; href?: string; do?: "stop" | "pause" | "change_budget" | "continue" | "reuse"; campaignId?: Id<"marketingCampaigns">; rows?: { campaignId: Id<"marketingCampaigns">; name: string; fromCents: number; toCents: number }[] } };

async function alertsFor(ctx: QueryCtx, company: Doc<"companies">, launch: Launch, views: Awaited<ReturnType<typeof channelView>>[], results: Awaited<ReturnType<typeof resultsOf>> | null, now: number): Promise<Alert[]> {
  const out: Alert[] = [];
  if (launch.attention) out.push({ id: launch.attention.kind, tone: "stop", title: views.length > 1 ? "One of the two couldn't start" : "It couldn't start", detail: launch.attention.words, action: { label: "Decide what to do", do: "continue" } });
  for (const view of views) {
    if (view.state === "pause_pending") out.push({ id: `pause:${view.campaignId}`, tone: "stop", title: `${view.name} may still be spending`, detail: `${view.words} Selestial keeps trying. To be sure now, pause it there yourself.`, action: { label: `Open ${PLATFORM_NAME[view.platform]}`, href: view.providerLink } });
    if (view.state === "rejected") out.push({ id: `rejected:${view.campaignId}`, tone: "warn", title: `${view.name} wasn't approved`, detail: `${view.words} It isn't showing. Reuse the launch to change the ad.`, action: { label: "Change the ad", do: "reuse" } });
    if (view.running && view.checks.some((c) => c.id === "access" && c.state === "blocked")) out.push({ id: `access:${view.campaignId}`, tone: "stop", title: `Selestial lost access to ${PLATFORM_NAME[view.platform]}`, detail: "The ad may still be showing and spending. Selestial can't see it or pause it until you connect again.", action: { label: `Open ${PLATFORM_NAME[view.platform]}`, href: view.providerLink } });
    if (view.running && view.differences.length) out.push({ id: `changed:${view.campaignId}`, tone: "warn", title: `${view.name} was changed outside Selestial`, detail: view.differences.slice(0, 2).join(" ") });
    const leads = view.checks.find((c) => c.id === "leads");
    if (view.running && leads?.state === "blocked") out.push({ id: `leads:${view.campaignId}`, tone: "stop", title: "New requests may not reach Sales", detail: leads.words, action: { label: "Pause the ads", do: "pause" } });
  }
  const stuck = (await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_received", (q) => q.eq("companyId", company._id).gte("receivedAt", now - 7 * 24 * HOUR)).take(200)).filter((d) => d.state === "failed").length;
  if (stuck && views.some((v) => v.channel === "meta_lead_form")) out.push({ id: "stuck", tone: "warn", title: `${stuck} lead${stuck === 1 ? "" : "s"} couldn't be read from Meta`, detail: "Selestial keeps trying. Look in Meta's Leads Center so nobody waits." });
  if (!results || !views.some((v) => v.running)) return out;
  for (const row of results.channels) if (row.reported.clicks >= 30 && row.visits === 0 && row.inquiries === 0) out.push({ id: `tracking:${row.campaignId}`, tone: "warn", title: `${row.name}: clicks, but no visits here`, detail: `${row.reported.clicks} clicks were reported and none reached your page with this ad's link. Check that the page opens.` });
  // The day before today is the last whole day reported.
  for (const { campaignId, dailyCents, name, running } of views) {
    if (!running) continue;
    const day = await ctx.db.query("marketingResults").withIndex("by_campaign_day", (q) => q.eq("companyId", company._id).eq("campaignId", campaignId)).order("desc").first();
    if (day && day.spendCents > dailyCents * 2) out.push({ id: `spend:${campaignId}`, tone: "warn", title: `${name} spent more than usual`, detail: `${usd(day.spendCents)} reported for ${dayWords(day.day)}, against a ${usd(dailyCents)} daily average.`, action: { label: "Pause the ads", do: "pause" } });
  }
  const minutes = (await ctx.db.query("marketingSetups").withIndex("by_company", (q) => q.eq("companyId", company._id)).first())?.speedToLeadMinutes;
  const limit = (minutes ?? 60) * 60_000;
  let waiting = 0;
  for (const { campaignId } of views) for (const touch of await ctx.db.query("marketingTouches").withIndex("by_campaign", (q) => q.eq("companyId", company._id).eq("campaignId", campaignId)).order("desc").take(50)) {
    if (touch.kind !== "inquiry" || now - touch.at < limit) continue;
    const id = ctx.db.normalizeId("salesOpportunities", touch.recordId);
    const row = id ? await ctx.db.get(id) : null;
    if (row && row.stage === "new" && row.lastOutboundAt === undefined) waiting += 1;
  }
  if (waiting) out.push({ id: "slow", tone: "warn", title: `${waiting} ${waiting === 1 ? "person is" : "people are"} waiting for a first reply`, detail: `They asked more than ${Math.round(limit / 60_000)} minutes ago. A fast reply is worth more than more ads.`, action: { label: "Open Sales", href: "/app/agents/sales" } });
  const free = await freeCleanerHours(ctx, company, now).catch(() => null);
  const fits = free && free.cleaners ? servicesThatFit({ freeCleanerHours: free.free, crewSize: free.crewSize, hoursPerService: free.hoursPerService }) : null;
  if (fits === 0) out.push({ id: "full", tone: "warn", title: "Your schedule is full", detail: "There is no free cleaner time in the next two weeks. New requests would have to wait.", action: { label: "Pause the ads", do: "pause" } });
  // A shift is suggested only when both have booked enough to compare, and it is always the Owner's.
  const [a, b] = results.channels;
  if (a && b && !launch.brief.hardLimit && a.booked >= 3 && b.booked >= 3 && a.costPerBookedCents && b.costPerBookedCents) {
    const [good, dear] = a.costPerBookedCents <= b.costPerBookedCents ? [a, b] : [b, a];
    const from = (id: string) => views.find((v) => v.campaignId === id)!;
    const move = Math.floor(from(dear.campaignId).dailyCents / 2);
    if (dear.costPerBookedCents! >= good.costPerBookedCents! * 2 && from(good.campaignId).running && from(dear.campaignId).running && from(dear.campaignId).dailyCents - move >= 100)
      out.push({ id: "shift", tone: "warn", title: `${good.name} is bringing jobs for less`, detail: `${usd(good.costPerBookedCents!)} for each booked job against ${usd(dear.costPerBookedCents!)} on ${dear.name}, from ${good.booked + dear.booked} jobs in your records.`, action: { label: "Review changes", do: "change_budget", rows: [good, dear].map((r) => ({ campaignId: r.campaignId, name: r.name, fromCents: from(r.campaignId).dailyCents, toCents: from(r.campaignId).dailyCents + (r === good ? move : -move) })) } });
  }
  return out;
}

const publicChannel = <T extends { words_: unknown }>({ words_, ...rest }: T) => ({ ...rest, copy: words_ as { headlines: string[]; descriptions: string[]; text: string; keywords: string[]; negatives: string[]; match: "phrase" | "exact"; photo: string | null } });

/** One launch, for every screen: the plan, what each platform will be told, what is ready, and once it runs, how it is doing. */
export const get = companyQuery({
  args: { launchId: v.id("marketingLaunches") },
  handler: async (ctx, args) => {
    const launch = await ctx.db.get(args.launchId);
    if (!launch || launch.companyId !== ctx.companyId) return null;
    const now = Date.now();
    const { channels, key } = await plannedInstructions(ctx, launch);
    const views = [];
    for (const told of channels) views.push(await channelView(ctx, launch, told, await readinessOf(ctx, ctx.company, launch, told), now));
    const days = dayCount(launch.brief.startOn, launch.brief.endOn);
    const plan = planned(views.map((c) => ({ channel: c.channel, dailyCents: c.dailyCents })), Math.max(0, days));
    const whole = await wholeProblems(ctx, ctx.company, launch, channels);
    const ran = hasRun(channels);
    const money = isManager(ctx.role);
    const results = ran ? await resultsOf(ctx, launch, channels, money) : null;
    const terms = await launchTerms(ctx, ctx.company, launch, channels, now);
    const versions = await ctx.db.query("marketingLaunchVersions").withIndex("by_launch_number", (q) => q.eq("companyId", launch.companyId).eq("launchId", launch._id)).order("desc").take(20);
    const names = new Map<string, string>();
    for (const id of new Set([launch.createdBy, launch.approval?.by, launch.authorization?.by, ...versions.map((x) => x.by)])) if (id) names.set(id, (await ctx.db.get(id))?.name ?? "Someone");
    const service = launch.brief.serviceKeys[0];
    const free = await freeCleanerHours(ctx, ctx.company, now).catch(() => null);
    const steps = [];
    for (const { campaign, channel } of channels) for (const s of await ctx.db.query("marketingActions").withIndex("by_campaign", (q) => q.eq("companyId", launch.companyId).eq("campaignId", campaign._id)).order("desc").take(10)) steps.push({ id: s._id, name: channelName(channel), kind: s.kind, state: s.state, result: s.result ?? null, previous: s.previous ?? null, next: s.next ?? null, by: s.requestedBy.kind, cause: s.cause ?? null, at: s.updatedAt });
    return {
      id: launch._id,
      name: launch.name,
      request: launch.request,
      state: launch.state,
      version: launch.version,
      key,
      brief: { ...launch.brief, kindWords: SERVICE_KIND_WORDS[launch.brief.serviceKind], workWords: workWords(launch.brief.serviceKind), days, startWords: dayWords(launch.brief.startOn), endWords: dayWords(launch.brief.endOn), serviceKey: service ?? null },
      plan: { dailyCents: plan.dailyCents, totalCents: plan.totalCents, askedTotalCents: launch.brief.askedTotalCents ?? null },
      watching: WATCHING,
      recommendation: { ...launch.recommendation, channels: launch.recommendation.channels.map(channelName) },
      channels: views.map(publicChannel),
      problems: whole,
      room: free && free.cleaners ? servicesThatFit({ freeCleanerHours: free.free, crewSize: free.crewSize, hoursPerService: free.hoursPerService }) : null,
      approval: launch.approval ? { at: launch.approval.at, by: names.get(launch.approval.by)!, problem: await approvalProblem(ctx, launch, key) } : null,
      authorization: launch.authorization ? { at: launch.authorization.at, by: names.get(launch.authorization.by)!, summary: launch.authorization.summary, startsAt: launch.authorization.startsAt, scheduled: launch.authorization.scheduled } : null,
      /** The exact words the Owner reads above the button. Sent back with the press, so what was read is what is signed. */
      terms: { summary: terms.summary, scheduled: terms.scheduled, startsAt: terms.startsAt, days: terms.days, totalCents: terms.totalCents },
      sentToOwner: launch.sentToOwner && launch.sentToOwner.version === launch.version ? launch.sentToOwner.at : null,
      attention: launch.attention ?? null,
      stoppedAt: launch.stoppedAt ?? null,
      ran,
      results,
      alerts: await alertsFor(ctx, ctx.company, launch, views, results, now),
      leadsGo: launch.brief.destination.kind === "instant_form" || views.some((x) => x.channel === "meta_lead_form") ? "Sales as new inquiries" : launch.brief.destination.kind === "website" ? `whoever answers at ${launch.brief.destination.label}` : "Sales",
      history: versions.map((x) => ({ number: x.number, note: x.note, changes: x.changes, by: names.get(x.by) ?? "Someone", at: x.createdAt })),
      steps: steps.sort((a, b) => b.at - a.at).slice(0, 12),
      can: { edit: isManager(ctx.role) && launchState(ctx.company).ok, decide: isOwner(ctx.role) && !ctx.support && launchState(ctx.company).ok },
      reason: ((s) => (s.ok ? null : s.reason))(launchState(ctx.company)),
    };
  },
});

/** The first screen: what is already known, and what can be carried on or planned again. */
export const home = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = (await ctx.db.query("marketingLaunches").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(30)).filter((l) => l.state !== "archived").slice(0, 12);
    const out = [];
    for (const launch of rows) {
      const channels = await channelsOf(ctx, launch);
      const on = channels.filter((c) => c.campaign.execution?.state === "active");
      const over = launch.brief.endOn < dayIn(Date.now(), ctx.company.timezone);
      out.push({ id: launch._id, name: launch.name, request: launch.request, where: channels.map((c) => channelName(c.channel)).join(" and "), totalCents: planned(channels.map((c) => ({ channel: c.channel, dailyCents: c.version.stages.channel.dailyBudgetCents ?? 0 })), Math.max(0, dayCount(launch.brief.startOn, launch.brief.endOn))).totalCents, dates: `${dayWords(launch.brief.startOn)} to ${dayWords(launch.brief.endOn)}`, state: launch.attention ? ("attention" as const) : on.length ? ("on" as const) : hasRun(channels) ? (over ? ("over" as const) : ("paused" as const)) : launch.authorization && !launch.stoppedAt ? ("scheduled" as const) : launch.approval?.version === launch.version ? ("prepared" as const) : ("draft" as const), ran: hasRun(channels), updatedAt: launch.updatedAt });
    }
    const pages: Record<string, boolean> = {};
    for (const kind of SERVICE_KINDS) pages[kind] = (await pageFor(ctx, ctx.companyId, kind)) !== null;
    return { launches: out, pages, meta: switchedOnHere("ads") && launchMode(ctx.companyId) !== "test", can: { edit: isManager(ctx.role) && launchState(ctx.company).ok, decide: isOwner(ctx.role) && !ctx.support }, open: launchMode(ctx.companyId) !== "closed", reason: ((s) => (s.ok ? null : s.reason))(launchState(ctx.company)) };
  },
});

/** Photos an ad may use, each with its recorded rights. */
export const photos = companyQuery({ args: {}, handler: async (ctx) => adPhotos(ctx, ctx.companyId, 60) });

/** The Google Ads accounts to choose from, for a launch. */
/** What an ad on Facebook and Instagram may choose here. Its account and Page are set up in Ad accounts, its forms in Lead forms. */
export const metaChoices = companyQuery({
  args: {},
  handler: async (ctx) => {
    const page = await metaPageOf(ctx, ctx.companyId, false);
    return { page: page?.name ?? null, instagram: page?.instagramId ? { id: page.instagramId, name: page.instagramName ?? "" } : null, forms: page ? (await leadFormsOf(ctx, ctx.companyId, page.id)).map((f) => ({ id: f.formId, name: f.name })) : [] };
  },
});

export const accounts = companyQuery({
  args: {},
  handler: async (ctx) => (await googleAccounts(ctx, ctx.companyId)).map((r) => ({ id: r.externalId.replace(/-/g, ""), name: r.label, masked: maskedId(r.externalId), through: r.detail ? maskedId(r.detail) : null, verified: r.access === "verified" })),
});
