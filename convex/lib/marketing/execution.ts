/**
 * Marketing's external steps (docs/marketing/02-execution.md): publishing an approved post, creating an approved
 * Google Search campaign paused, turning it on, pausing it, turning it back on, and changing its daily budget.
 *
 * One path for every caller (the agent, Chat and a person on the screen): `prepareStep` checks the step, writes it
 * to `marketingActions` once (a key makes a retry find it), and either asks for approval or starts it, as Agent
 * Controls say. Each step is checked again when a person approves it (`afterMarketingDecision`) and again by the
 * worker immediately before the platform is asked (convex/marketingExecution.ts `claim`). Anything that spends
 * also needs the Owner's ad-spend authorization for the campaign (lib/marketing/spend.ts), whatever the level.
 *
 * Nothing here talks to a platform: the worker does, and a step shows as done only once the platform confirmed it.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { requestApproval } from "../approvalQueue";
import { authorityFor } from "../authority";
import { reportAction } from "../controls/report";
import { recordEvent, type Actor } from "../events";
import { rank } from "../permissionCatalog";
import { switchedOnHere } from "./metaCapabilities";
import { liveGrant } from "./metaGrants";
import { agentState, workspaceState } from "./access";
import { dailyRows, measure, readFunnel } from "./funnel";
import { capacityPlan, freeCleanerHours } from "./capacity";
import { diagnose, metricsOf, raiseBlocked } from "./metrics";
import type { MarketingActionKind, PublishTarget } from "./schema";
import { emergencyStop, spendVerdict, type SpendOperation, type SpendRequest } from "./spend";

type Ctx = QueryCtx | MutationCtx;
export type Step = Doc<"marketingActions">;

export const PERMISSION: Record<MarketingActionKind, string> = {
  publish_post: "marketing.publish_post",
  create_paused: "marketing.create_paused_campaign",
  activate: "marketing.activate_paid_campaign",
  resume: "marketing.resume_paid_campaign",
  pause: "marketing.pause_paid_campaign",
  adjust_budget: "marketing.adjust_budget",
};
/** The permission a step is decided under: a post for later is scheduling, its own permission in Agent Controls. */
export function permissionFor(kind: MarketingActionKind, scheduledFor: number | undefined, now: number): string {
  return kind === "publish_post" && scheduledFor !== undefined && scheduledFor > now ? "marketing.schedule_post" : PERMISSION[kind];
}
/** Steps that can make a campaign spend more. Only the Owner approves them, and only within an authorization. */
export const SPENDS: readonly MarketingActionKind[] = ["activate", "resume", "adjust_budget"];
const DECIDE_WITHIN = 48 * 60 * 60 * 1000;
export const MAX_SCHEDULE_AHEAD = 60 * 24 * 60 * 60 * 1000;

const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const TARGET_WORDS: Record<PublishTarget, string> = { facebook: "Facebook", instagram: "Instagram", google_business: "Google Business Profile" };

// ── Where Marketing can publish ──────────────────────────────────────────────────────────────────

export async function publishingConnection(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"marketingPublishConnections"> | null> {
  return ctx.db
    .query("marketingPublishConnections")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "connected"))
    .order("desc")
    .first();
}

async function googleConnected(ctx: Ctx, companyId: Id<"companies">, feature: "ads" | "business_profile"): Promise<Doc<"googleConnections"> | null> {
  const rows = await ctx.db
    .query("googleConnections")
    .withIndex("by_company_feature", (q) => q.eq("companyId", companyId).eq("feature", feature))
    .take(5);
  return rows.find((row) => row.status === "connected") ?? null;
}

/** Which targets this company can publish to right now, and why the others can't be used. */
export async function publishTargets(ctx: Ctx, companyId: Id<"companies">): Promise<Record<PublishTarget, { ok: boolean; why: string; label: string }>> {
  const meta = await publishingConnection(ctx, companyId);
  const page = meta?.pages.find((p) => p.id === meta.pageId);
  const business = await googleConnected(ctx, companyId, "business_profile");
  const locations = business
    ? (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", "business_location")).take(20)).filter((r) => r.access !== "lost" && r.detail)
    : [];
  return {
    facebook: page ? { ok: true, why: "", label: page.name } : { ok: false, why: "No Facebook Page is connected for publishing.", label: "Facebook" },
    instagram:
      page?.instagramId && meta!.scopes.includes("instagram_content_publish")
        ? { ok: true, why: "", label: page.instagramName ? `@${page.instagramName}` : "Instagram" }
        : { ok: false, why: page ? "The connected Facebook Page has no Instagram professional account Selestial may post to." : "No Facebook Page with an Instagram account is connected for publishing.", label: "Instagram" },
    google_business: locations.length === 1 ? { ok: true, why: "", label: locations[0].label ?? "Google Business Profile" } : { ok: false, why: locations.length > 1 ? "More than one Business Profile location is connected; post to them yourself for now." : "Google Business Profile isn't connected with a location.", label: "Google Business Profile" },
  };
}

// ── What a step rests on ─────────────────────────────────────────────────────────────────────────

/** Why the post's photos can't go out publicly, or null. Every one must be approved for public use; a real job photo also needs its permission. */
async function photoProblem(ctx: Ctx, item: Doc<"marketingContentItems">): Promise<string | null> {
  for (const id of item.assetIds) {
    const assetId = ctx.db.normalizeId("mediaAssets", id);
    const asset = assetId ? await ctx.db.get(assetId) : null;
    if (!asset || asset.companyId !== item.companyId || asset.archivedAt !== undefined) return "A photo in this post is no longer in Creative Studio.";
    if (asset.adApproval?.state !== "approved") return `"${asset.label}" hasn't been approved for public posts. Approve it in Creative Studio first.`;
    if ((asset.evidenceId || asset.jobId) && !asset.marketingPermission) return `"${asset.label}" is a real job photo without permission recorded to use it in marketing.`;
  }
  return null;
}

export async function firstPhotoUrl(ctx: Ctx, item: Doc<"marketingContentItems">): Promise<string | null> {
  for (const id of item.assetIds) {
    const assetId = ctx.db.normalizeId("mediaAssets", id);
    const asset = assetId ? await ctx.db.get(assetId) : null;
    if (asset && asset.kind !== "video") return ctx.storage.getUrl(asset.storageId);
  }
  return null;
}

/** What Marketing knows about a campaign's spending and results, for the spend check and the numbers. */
export async function campaignFacts(ctx: Ctx, campaign: Doc<"marketingCampaigns">, company: Doc<"companies">, now: number) {
  const { rows, records } = await readFunnel(ctx, campaign.companyId, campaign._id);
  const measured = measure({ rows, records, launchedAt: campaign.launch?.at ?? null, now });
  // Spending is judged only on what the platform the campaign runs on reported, never on a file or a hand entry.
  const platform = campaign.execution?.platform ?? "google";
  const google = dailyRows(rows.filter((row) => row.source === platform));
  const month = new Date(now).toLocaleDateString("en-CA", { timeZone: company.timezone }).slice(0, 7);
  const readAt = (await ctx.db
    .query("marketingResults")
    .withIndex("by_campaign_source_day", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaign._id).eq("source", platform))
    .order("desc")
    .first())?.updatedAt ?? null;
  const funnel = { spendCents: google.length ? measured.reported.spendCents : null, leads: measured.matched.inquiries, bookings: measured.matched.booked, revenueCents: measured.matched.revenueCents };
  return {
    measured,
    funnel,
    spentTotalCents: google.length || readAt ? google.reduce((sum, row) => sum + row.spendCents, 0) : null,
    spentMonthCents: google.length || readAt ? google.filter((row) => row.day.startsWith(month)).reduce((sum, row) => sum + row.spendCents, 0) : null,
    spendReadAt: readAt,
    platformLeads: google.length ? google.reduce((sum, row) => sum + row.platformLeads, 0) : null,
  };
}

export async function activeAuthorization(ctx: Ctx, campaign: Doc<"marketingCampaigns">): Promise<Doc<"marketingAdAuthorizations"> | null> {
  return ctx.db
    .query("marketingAdAuthorizations")
    .withIndex("by_campaign_state", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaign._id).eq("state", "active"))
    .first();
}

/** The spend check for one step, with every fact read now. */
export async function spendCheck(ctx: Ctx, campaign: Doc<"marketingCampaigns">, request: SpendRequest & { operation: SpendOperation }, now: number) {
  const company = (await ctx.db.get(campaign.companyId))!;
  const auth = await activeAuthorization(ctx, campaign);
  const facts = await campaignFacts(ctx, campaign, company, now);
  const findings = request.operation === "adjust_budget" ? diagnose({ funnel: facts.funnel, capacityServices: null }) : [];
  const verdict = spendVerdict(auth ? { state: auth.state, versionId: auth.versionId, terms: auth.terms } : null, request, {
    now,
    approvedVersionId: campaign.approvedVersionId ?? null,
    spentTotalCents: facts.spentTotalCents,
    spentMonthCents: facts.spentMonthCents,
    spendReadAt: facts.spendReadAt,
    neverRan: !(campaign.execution?.everRan ?? false),
    raiseBlockedBy: raiseBlocked(findings),
  });
  return { verdict, auth, facts };
}

/** What a step was prepared against. Approving or running it after any of this changed does nothing. */
export function stampOf(kind: MarketingActionKind, input: { item?: Doc<"marketingContentItems"> | null; campaign?: Doc<"marketingCampaigns"> | null }): string {
  if (kind === "publish_post") return `${input.item!._id}:${input.item!.revision}`;
  const c = input.campaign!;
  return `${c._id}:${c.approvedVersionId ?? ""}:${c.execution?.state ?? "none"}:${c.execution?.dailyCents ?? 0}`;
}

/**
 * Why a Meta campaign step can't happen, or null. Pausing is never refused here. Anything else needs the deployment to offer
 * it and the ad account to be the one the campaign was made in.
 */
async function metaStepProblem(ctx: Ctx, input: Pick<StepInput, "kind" | "metaPlan">, campaign: Doc<"marketingCampaigns">): Promise<string | null> {
  if (input.kind === "pause") return null;
  const grant = await liveGrant(ctx, campaign.companyId, "ads");
  if (!switchedOnHere("ads") && !grant?.simulated) return "Selestial runs Google Search campaigns only for now. Launch this one yourself from its launch package.";
  if (!grant || grant.status !== "connected" || !grant.assetId) return "No Meta ad account is connected for running campaigns.";
  const accountId = input.kind === "create_paused" ? input.metaPlan?.accountId : campaign.execution?.meta?.accountId;
  if (accountId !== grant.assetId) return "This campaign belongs to a different Meta ad account than the one connected now.";
  return null;
}

export type StepInput = {
  companyId: Id<"companies">;
  kind: MarketingActionKind;
  campaignId?: Id<"marketingCampaigns">;
  contentItemId?: Id<"marketingContentItems">;
  targets?: PublishTarget[];
  scheduledFor?: number;
  dailyCents?: number;
  /** Making a Meta campaign: what the Owner saw and chose (convex/marketingMetaAds.ts). */
  metaPlan?: Step["metaPlan"];
  reason: string;
  metrics?: string;
  expected?: string;
  by: Actor;
  /** A person asking from the screen, with their role: they decide for themselves, within what their role may decide. */
  person?: { memberId: Id<"members">; owner: boolean };
};

type Checked = { ok: true; item?: Doc<"marketingContentItems">; campaign?: Doc<"marketingCampaigns">; previous?: string; next: string; summary: string; authorizes: string; targets?: PublishTarget[]; dailyCents?: number } | { ok: false; why: string };

/** Everything a step rests on, checked against the records as they are now. The same check at every stage. */
export async function checkStep(ctx: Ctx, input: Pick<StepInput, "companyId" | "kind" | "campaignId" | "contentItemId" | "targets" | "scheduledFor" | "dailyCents" | "metaPlan"> & { byPerson?: boolean; ownSince?: number }, now: number): Promise<Checked> {
  const company = await ctx.db.get(input.companyId);
  if (!company) return { ok: false, why: "The company no longer exists." };
  // Pausing stops spending, so nothing stands in its way. Otherwise a suspended company does nothing, and a paused
  // Marketing does only what a person on the screen asks for.
  const state = agentState(company);
  if (!state.ok && input.kind !== "pause" && !(state.code === "paused" && input.byPerson)) return { ok: false, why: state.reason };
  if (input.kind === "publish_post") {
    const item = input.contentItemId ? await ctx.db.get(input.contentItemId) : null;
    if (!item || item.companyId !== input.companyId) return { ok: false, why: "That post no longer exists." };
    if (item.state !== "approved" || item.approvedAt === undefined) return { ok: false, why: "Only an approved post can be published. Approve it first." };
    if (!item.caption.trim()) return { ok: false, why: "The post has no caption." };
    const targets = [...new Set(input.targets ?? [])].sort() as PublishTarget[];
    if (!targets.length) return { ok: false, why: "Choose where to publish it." };
    const available = await publishTargets(ctx, input.companyId);
    for (const target of targets) if (!available[target].ok) return { ok: false, why: available[target].why };
    // Published, or perhaps published (an answer that was lost), blocks posting it again, except the step's own
    // attempt being carried out (`ownSince`), which looks for its post before trying again.
    const done = item.publishing?.results.filter((r) => r.state !== "failed" && !(input.ownSince !== undefined && r.at >= input.ownSince && r.state === "uncertain")).map((r) => r.target) ?? [];
    const again = targets.filter((t) => done.includes(t));
    if (again.length) return { ok: false, why: `Already published to ${again.map((t) => TARGET_WORDS[t]).join(" and ")}. Selestial doesn't post the same thing twice.` };
    if (targets.includes("instagram") && !(await firstPhotoUrl(ctx, item))) return { ok: false, why: "Instagram needs a photo. Add an approved photo to the post." };
    const photo = await photoProblem(ctx, item);
    if (photo) return { ok: false, why: photo };
    if (input.scheduledFor !== undefined && (input.scheduledFor <= now || input.scheduledFor > now + MAX_SCHEDULE_AHEAD)) return { ok: false, why: "Choose a time in the next 60 days." };
    const where = targets.map((t) => TARGET_WORDS[t]).join(", ");
    const when = input.scheduledFor ? ` on ${new Date(input.scheduledFor).toLocaleString("en-US", { timeZone: company.timezone, dateStyle: "medium", timeStyle: "short" })}` : " now";
    return { ok: true, item, targets, next: `Published to ${where}`, summary: `Publish "${item.title}" to ${where}${when}`, authorizes: `Publishing this post, exactly as approved (revision ${item.revision}), to ${where}${when}. Nothing else, and no spending.` };
  }
  const campaign = input.campaignId ? await ctx.db.get(input.campaignId) : null;
  if (!campaign || campaign.companyId !== input.companyId) return { ok: false, why: "That campaign no longer exists." };
  if (campaign.archivedAt !== undefined || campaign.state === "ended" || campaign.state === "archived") return { ok: false, why: "The campaign has ended." };
  if (!campaign.approvedVersionId) return { ok: false, why: "The campaign has no approved version." };
  const version = await ctx.db.get(campaign.approvedVersionId);
  if (!version) return { ok: false, why: "The approved version is missing." };
  const ex = campaign.execution;
  const meta = ex?.platform === "meta" || input.metaPlan !== undefined;
  if (meta) {
    const why = await metaStepProblem(ctx, input, campaign);
    if (why) return { ok: false, why };
  } else {
    if (version.stages.channel.channel !== "google_search") return { ok: false, why: "Selestial runs Google Search campaigns only for now. Launch this one yourself from its launch package." };
    if (!(await googleConnected(ctx, input.companyId, "ads"))) return { ok: false, why: "Google Ads isn't connected." };
  }
  const where = meta ? "Meta" : "Google Ads";
  const name = campaign.name;
  switch (input.kind) {
    case "create_paused": {
      if (ex && ex.state !== "failed") return { ok: false, why: `Selestial already created this campaign in ${where}.` };
      if (campaign.state !== "approved" || campaign.launch) return { ok: false, why: "Only an approved campaign that hasn't been launched can be created." };
      const daily = version.stages.channel.dailyBudgetCents;
      if (!daily) return { ok: false, why: "The approved version has no daily budget." };
      return { ok: true, campaign, dailyCents: daily, next: `Paused in ${where} at ${money(daily)} a day`, summary: `Create "${name}" in ${where}, paused`, authorizes: `Creating the campaign as approved (version ${version.number}) in ${where}, PAUSED, with a ${money(daily)} daily budget. It does not run or spend until it is turned on, which is a separate decision.` };
    }
    case "activate":
    case "resume": {
      if (!ex || ex.state !== "paused") return { ok: false, why: "Only a paused campaign Selestial created can be turned on." };
      if (input.kind === "activate" && ex.everRan) return { ok: false, why: "This campaign has run before: turning it back on is resuming it." };
      if (input.kind === "resume" && !ex.everRan) return { ok: false, why: "This campaign has never run: turning it on is activating it." };
      if (input.kind === "resume" && ex.pausedBy !== "marketing") return { ok: false, why: ex.pausedBy === "person" ? "A person paused this campaign. Only a person turns it back on." : "Stop Advertising or its emergency stop paused this campaign. Only the Owner turns it back on, after authorizing again." };
      return { ok: true, campaign, dailyCents: ex.dailyCents, previous: "Paused", next: `Running at ${money(ex.dailyCents)} a day`, summary: `Turn on "${name}" at ${money(ex.dailyCents)} a day`, authorizes: `Turning the campaign on in ${where} at ${money(ex.dailyCents)} a day, within its ad-spend authorization. It spends from then on until it is paused or the authorization ends.` };
    }
    case "pause": {
      if (!ex || ex.state !== "active") return { ok: false, why: "Only a running campaign Selestial created can be paused." };
      return { ok: true, campaign, dailyCents: ex.dailyCents, previous: `Running at ${money(ex.dailyCents)} a day`, next: "Paused", summary: `Pause "${name}"`, authorizes: `Pausing the campaign in ${where}. It stops spending. Nothing else changes.` };
    }
    case "adjust_budget": {
      if (!ex || (ex.state !== "active" && ex.state !== "paused")) return { ok: false, why: "Only a campaign Selestial created can have its budget changed." };
      const daily = input.dailyCents;
      if (daily === undefined || !Number.isInteger(daily) || daily < 100) return { ok: false, why: "Give the new daily budget in whole cents, at least $1." };
      if (daily === ex.dailyCents) return { ok: false, why: "That is already the daily budget." };
      return { ok: true, campaign, dailyCents: daily, previous: `${money(ex.dailyCents)} a day`, next: `${money(daily)} a day`, summary: `Change "${name}" from ${money(ex.dailyCents)} to ${money(daily)} a day`, authorizes: `Changing the campaign's daily budget in ${where} from ${money(ex.dailyCents)} to ${money(daily)}, within its ad-spend authorization.` };
    }
  }
  return { ok: false, why: "That isn't something Marketing does." };
}

// ── Preparing ────────────────────────────────────────────────────────────────────────────────────

export type Prepared = { ok: true; actionId: Id<"marketingActions">; state: Step["state"]; existing: boolean } | { ok: false; why: string };

const levelWords = (level: string) => (level === "off" ? "Off" : level === "propose" ? "Ask me first" : level === "execute_and_report" ? "Act and notify me" : "Act automatically");

/**
 * Prepares one step, once. The agent and Chat go through Agent Controls: Off refuses, Ask me first asks, Act
 * levels start it. A person on the screen decides for themselves, within their role: only the Owner can create
 * or spend. Either way a step that spends needs a current ad-spend authorization for the campaign.
 */
export async function prepareStep(ctx: MutationCtx, input: StepInput): Promise<Prepared> {
  const now = Date.now();
  const permission = permissionFor(input.kind, input.scheduledFor, now);
  const spends = SPENDS.includes(input.kind);
  let level: string | null = null;
  if (input.person) {
    if ((spends || input.kind === "create_paused") && !input.person.owner) return { ok: false, why: "Only the Owner creates campaigns in an ad account or makes one spend." };
  } else {
    const authority = await authorityFor(ctx, input.companyId, permission, now);
    if (authority.kind === "unavailable") return { ok: false, why: authority.why };
    if (authority.kind === "paused") return { ok: false, why: "Marketing is paused." };
    if (authority.kind !== "level") return { ok: false, why: "Marketing can't do this." };
    if (authority.level === "off") return { ok: false, why: `This is Off for Marketing in Agent Controls (${permission}).` };
    level = authority.level;
    if (spends && rank(authority.level) > rank("propose")) {
      const daily = input.dailyCents ?? (input.campaignId ? (await ctx.db.get(input.campaignId))?.execution?.dailyCents : undefined) ?? 0;
      if (authority.perActionCents !== undefined && daily > authority.perActionCents) level = "propose";
      if (authority.perDayCents !== undefined && daily > authority.perDayCents) level = "propose";
    }
  }
  const checked = await checkStep(ctx, { ...input, byPerson: input.person !== undefined }, now);
  if (!checked.ok) return checked;
  if (spends) {
    const op = input.kind as SpendOperation;
    const { verdict } = await spendCheck(ctx, checked.campaign!, { operation: op, dailyCents: checked.dailyCents!, currentDailyCents: checked.campaign!.execution?.dailyCents }, now);
    if (!verdict.ok) return { ok: false, why: verdict.why };
  }
  const stamp = stampOf(input.kind, checked);
  const key = input.kind === "publish_post" ? `publish:${stamp}:${checked.targets!.join(",")}` : `${input.kind}:${stamp}:${checked.dailyCents ?? ""}${input.metaPlan ? `:${input.metaPlan.key}` : ""}`;
  const existing = await ctx.db
    .query("marketingActions")
    .withIndex("by_company_key", (q) => q.eq("companyId", input.companyId).eq("key", key))
    .first();
  if (existing && existing.state !== "failed" && existing.state !== "cancelled") return { ok: true, actionId: existing._id, state: existing.state, existing: true };
  const waits = !input.person && level === "propose";
  const actionId = await ctx.db.insert("marketingActions", {
    companyId: input.companyId,
    kind: input.kind,
    permission,
    key: existing ? `${key}:${now}` : key,
    ...(checked.campaign ? { campaignId: checked.campaign._id } : {}),
    ...(checked.item ? { contentItemId: checked.item._id } : {}),
    stamp,
    ...(checked.targets ? { targets: checked.targets } : {}),
    ...(checked.dailyCents !== undefined ? { dailyCents: checked.dailyCents } : {}),
    ...(input.metaPlan ? { metaPlan: input.metaPlan } : {}),
    ...(checked.previous ? { previous: checked.previous } : {}),
    next: checked.next,
    reason: input.reason.slice(0, 2000),
    ...(input.metrics ? { metrics: input.metrics.slice(0, 2000) } : {}),
    ...(input.expected ? { expected: input.expected.slice(0, 1000) } : {}),
    authority: { ...(level ? { level } : { level: "person" }), ...(input.person ? { decidedBy: input.person.memberId } : {}) },
    requestedBy: input.by,
    state: waits ? "awaiting_approval" : "queued",
    ...(input.scheduledFor ? { runAt: input.scheduledFor } : {}),
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  });
  await recordEvent(ctx, { companyId: input.companyId, type: "marketing.step_prepared", actor: input.by, subject: { table: "companies", id: input.companyId }, data: { kind: input.kind, level: level ?? "person" } });
  if (waits) {
    const approvalId = await requestApproval(ctx, {
      companyId: input.companyId,
      action: permission,
      summary: checked.summary,
      reason: input.reason,
      authorizes: checked.authorizes,
      ifWaiting: "Nothing happens. It expires in 48 hours and is never treated as approved.",
      decideBy: Math.min(now + DECIDE_WITHIN, input.scheduledFor ?? Infinity),
      proposal: { kind: "marketing_action", actionId, stamp, ...(spends ? { ownerOnly: true } : {}) },
    });
    await ctx.db.patch(actionId, { authority: { level: level ?? "propose", approvalId } });
    return { ok: true, actionId, state: "awaiting_approval", existing: false };
  }
  const step = (await ctx.db.get(actionId))!;
  await start(ctx, step);
  return { ok: true, actionId, state: (await ctx.db.get(actionId))!.state, existing: false };
}

/** Hands a step to the worker: a scheduled post waits for its time; the rest go now. */
export async function start(ctx: MutationCtx, step: Step) {
  const now = Date.now();
  if (step.kind === "publish_post" && step.runAt !== undefined && step.runAt > now) {
    await ctx.db.patch(step._id, { state: "scheduled", updatedAt: now });
    const item = step.contentItemId ? await ctx.db.get(step.contentItemId) : null;
    if (item) await ctx.db.patch(item._id, { publishing: { targets: step.targets ?? [], scheduledFor: step.runAt, revision: item.revision, results: item.publishing?.results ?? [] }, updatedAt: now });
    return;
  }
  await ctx.db.patch(step._id, { state: "queued", runAt: now, updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.marketingExecution.dispatch, { actionId: step._id });
}

export async function settle(ctx: MutationCtx, step: Step, state: "done" | "failed" | "cancelled" | "uncertain", result: string, actual?: string) {
  const now = Date.now();
  await ctx.db.patch(step._id, { state, result: result.slice(0, 1000), ...(actual ? { actual: actual.slice(0, 1000) } : {}), updatedAt: now, ...(state === "done" ? { doneAt: now } : {}) });
  await recordEvent(ctx, { companyId: step.companyId, type: `marketing.step_${state}`, actor: { kind: "system" }, subject: { table: "companies", id: step.companyId }, data: { kind: step.kind, actionId: step._id } });
  if (step.authority.approvalId && state !== "done") {
    const approval = await ctx.db.get(step.authority.approvalId);
    if (approval?.status === "pending") await ctx.db.patch(approval._id, { status: "expired", note: `No longer needed: ${result}`.slice(0, 500), decidedAt: now });
  }
  // "Act and notify me": the Owner and Managers hear once the platform confirmed it, never before. A step a person
  // approved or asked for isn't reported again.
  if (step.requestedBy.kind === "agent" && !step.authority.approvalId && step.authority.level === "execute_and_report" && (state === "done" || state === "failed")) {
    await reportAction(ctx, { companyId: step.companyId, agent: "marketing", action: step.permission, level: "execute_and_report", subject: { table: "companies", id: step.companyId }, ref: step._id, stage: "delivered", kind: step.kind, ok: state === "done" });
  }
}

// ── Deciding ─────────────────────────────────────────────────────────────────────────────────────

export function isMarketingProposal(approval: Pick<Doc<"approvals">, "proposal">): boolean {
  return approval.proposal?.kind === "marketing_action";
}

export function marketingOwnerOnly(approval: Pick<Doc<"approvals">, "proposal">): boolean {
  return approval.proposal?.kind === "marketing_action" && approval.proposal.ownerOnly === true;
}

async function carried(ctx: MutationCtx, approval: Doc<"approvals">, result: { ok: boolean; detail: string }) {
  const carriedOut = { ...result, at: Date.now() };
  await ctx.db.patch(approval._id, { carriedOut });
  return carriedOut;
}

/** Approving binds to exactly this step as prepared. Every check runs again now; spending is checked against the authorization again. */
export async function afterMarketingDecision(ctx: MutationCtx, approval: Doc<"approvals">, decision: "approved" | "changed" | "skipped", decidedBy: Actor) {
  const proposal = approval.proposal;
  if (proposal?.kind !== "marketing_action") return null;
  const step = await ctx.db.get(proposal.actionId);
  if (!step || step.companyId !== approval.companyId) return carried(ctx, approval, { ok: false, detail: "Not carried out. The step no longer exists." });
  if (step.state !== "awaiting_approval") return carried(ctx, approval, { ok: false, detail: `Not carried out. It was already ${step.state.replace(/_/g, " ")}.` });
  if (decision !== "approved") {
    await settle(ctx, { ...step, authority: { ...step.authority, approvalId: undefined } }, "cancelled", decision === "changed" ? `A person chose to handle it another way: ${approval.note ?? ""}` : "Not approved.");
    return carried(ctx, approval, { ok: true, detail: "Set aside. Nothing was published, created or changed." });
  }
  const now = Date.now();
  const checked = await checkStep(ctx, { companyId: step.companyId, kind: step.kind, campaignId: step.campaignId, contentItemId: step.contentItemId, targets: step.targets, scheduledFor: step.runAt !== undefined && step.runAt > now ? step.runAt : undefined, dailyCents: step.dailyCents }, now);
  const why = !checked.ok ? checked.why : stampOf(step.kind, checked) !== step.stamp || proposal.stamp !== step.stamp ? "It changed after this was prepared." : null;
  let authorizationId: Id<"marketingAdAuthorizations"> | undefined;
  let spendWhy: string | null = null;
  if (!why && SPENDS.includes(step.kind) && checked.ok) {
    const { verdict, auth } = await spendCheck(ctx, checked.campaign!, { operation: step.kind as SpendOperation, dailyCents: checked.dailyCents!, currentDailyCents: checked.campaign!.execution?.dailyCents }, now);
    spendWhy = verdict.ok ? null : verdict.why;
    authorizationId = auth?._id;
  }
  const refused = why ?? spendWhy;
  if (refused) {
    await settle(ctx, { ...step, authority: { ...step.authority, approvalId: undefined } }, "cancelled", `Approved, but not carried out: ${refused}`);
    return carried(ctx, approval, { ok: false, detail: `Not carried out. ${refused}` });
  }
  const decider = decidedBy.kind === "member" ? decidedBy.memberId : undefined;
  await ctx.db.patch(step._id, { authority: { ...step.authority, ...(decider ? { decidedBy: decider } : {}), ...(authorizationId ? { authorizationId } : {}) }, updatedAt: now });
  await start(ctx, (await ctx.db.get(step._id))!);
  await recordEvent(ctx, { companyId: step.companyId, type: "marketing.step_approved", actor: decidedBy, subject: { table: "companies", id: step.companyId }, data: { kind: step.kind, actionId: step._id } });
  return carried(ctx, approval, { ok: true, detail: step.kind === "publish_post" ? "Approved. It shows as published once the platform confirms it, with its link." : `Approved. It's being sent to ${checked.ok && checked.campaign?.execution?.platform === "meta" ? "Meta" : "Google Ads"}, and shows as done once ${checked.ok && checked.campaign?.execution?.platform === "meta" ? "Meta" : "Google"} confirms.` });
}

export async function afterMarketingExpiry(ctx: MutationCtx, approval: Doc<"approvals">) {
  const proposal = approval.proposal;
  if (proposal?.kind !== "marketing_action") return;
  const step = await ctx.db.get(proposal.actionId);
  if (step?.state === "awaiting_approval") await settle(ctx, { ...step, authority: { ...step.authority, approvalId: undefined } }, "cancelled", "Nobody decided in time, so it was not done.");
}

// ── Google Ads drafts made for Marketing ─────────────────────────────────────────────────────────

/** The paused campaign exists in Google Ads (or couldn't be made): the Marketing campaign and its step follow. */
export async function afterMarketingDraft(ctx: MutationCtx, draft: Doc<"googleAdDrafts">, outcome: { created: true; resourceName: string } | { created: false; problem: string }) {
  if (!draft.marketing) return;
  const campaign = await ctx.db.get(draft.marketing.campaignId);
  const step = await ctx.db.get(draft.marketing.actionId);
  const now = Date.now();
  if (campaign?.execution && campaign.execution.googleDraftId === draft._id) {
    if (outcome.created) {
      const externalId = outcome.resourceName.replace(/^.*campaigns\//, "");
      const version = campaign.approvedVersionId ? await ctx.db.get(campaign.approvedVersionId) : null;
      const by = step?.authority.decidedBy ?? draft.approvedBy ?? campaign.approvedBy;
      await ctx.db.patch(campaign._id, {
        execution: { ...campaign.execution, state: "paused", pausedBy: "marketing", updatedAt: now },
        // Recorded as launched so results are read and matched, like a campaign a person launched.
        ...(by ? { state: "launched" as const, launch: { at: now, by, version: version?.number ?? 0, externalCampaignId: externalId, externalAdSetIds: [], externalAdIds: [], accountId: draft.accountId, note: "Created paused by Selestial in Google Ads." } } : {}),
        updatedAt: now,
      });
    } else await ctx.db.patch(campaign._id, { execution: { ...campaign.execution, state: "failed", updatedAt: now }, updatedAt: now });
  }
  if (step && (step.state === "running" || step.state === "queued")) await settle(ctx, step, outcome.created ? "done" : "failed", outcome.created ? "Google Ads confirmed the campaign, paused." : outcome.problem, outcome.created ? outcome.resourceName : undefined);
}

// ── Emergency stop ───────────────────────────────────────────────────────────────────────────────

/** Whether a running campaign's emergency stop has tripped, from what Google last reported. */
export async function emergencyFor(ctx: Ctx, campaign: Doc<"marketingCampaigns">, now: number): Promise<string | null> {
  if (campaign.execution?.state !== "active") return null;
  const company = (await ctx.db.get(campaign.companyId))!;
  if (campaign.execution.platform === "meta") {
    // Asked for while the access to do it is still there.
    if (!workspaceState(company).ok) return "Your plan doesn't include Marketing any more.";
    if (!switchedOnHere("ads") && !(await liveGrant(ctx, campaign.companyId, "ads"))?.simulated) return "Selestial stopped running Meta campaigns.";
  }
  const auth = await activeAuthorization(ctx, campaign);
  if (!auth) return "Its ad-spend authorization is no longer active.";
  if (now >= auth.terms.endsAt) return "Its ad-spend authorization has ended.";
  const facts = await campaignFacts(ctx, campaign, company, now);
  if (facts.spentTotalCents !== null && facts.spentTotalCents >= auth.terms.totalCents) return "It reached the total spend you authorized.";
  if (facts.spentMonthCents !== null && facts.spentMonthCents >= auth.terms.monthlyCents) return "It reached this month's spend limit.";
  return emergencyStop(auth.terms, { spendCents: facts.spentTotalCents, leads: facts.platformLeads });
}

export { levelWords };

/**
 * A Google job for a Marketing step ended without its executor settling the step (Google disconnected, it gave up
 * after its attempts): the step ends too, as not done, so nothing waits forever or reports a success it didn't have.
 */
export async function marketingJobEnded(ctx: MutationCtx, job: Doc<"googleJobs">, outcome: "failed" | "cancelled", why: string | undefined) {
  if (job.kind !== "marketing_post" && job.kind !== "marketing_ads" && job.kind !== "ads_campaign") return;
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(job.payload) as Record<string, unknown>;
  } catch {
    return;
  }
  let actionId: Id<"marketingActions"> | null = null;
  if (job.kind === "ads_campaign") {
    const draftId = typeof payload.draftId === "string" ? ctx.db.normalizeId("googleAdDrafts", payload.draftId) : null;
    const draft = draftId ? await ctx.db.get(draftId) : null;
    if (!draft?.marketing) return;
    if (draft.state === "approved") await afterMarketingDraft(ctx, draft, { created: false, problem: why ?? "Google Ads didn't create it." });
    return;
  }
  actionId = typeof payload.actionId === "string" ? ctx.db.normalizeId("marketingActions", payload.actionId) : null;
  const step = actionId ? await ctx.db.get(actionId) : null;
  if (!step || (step.state !== "running" && step.state !== "queued")) return;
  if (step.kind === "publish_post") {
    await recordTarget(ctx, step, "google_business", { state: "failed", problem: why ?? "Google didn't publish it." });
    return;
  }
  await settle(ctx, step, outcome, why ?? "Google Ads didn't make the change.");
}

/**
 * One target's outcome for a post. The post shows as published on a target only with the platform's id for it. Once
 * every target has an outcome, the step settles: done if all published, uncertain if any can't be told, else failed.
 */
export async function recordTarget(ctx: MutationCtx, step: Step, target: PublishTarget, outcome: { state: "published" | "failed" | "uncertain"; externalId?: string; url?: string; problem?: string }) {
  const now = Date.now();
  const item = step.contentItemId ? await ctx.db.get(step.contentItemId) : null;
  if (item) {
    const results = (item.publishing?.results ?? []).filter((r) => r.target !== target);
    results.push({ target, state: outcome.state, ...(outcome.externalId ? { externalId: outcome.externalId } : {}), ...(outcome.url ? { url: outcome.url } : {}), at: now, ...(outcome.problem ? { problem: outcome.problem.slice(0, 300) } : {}) });
    const publishing = { targets: item.publishing?.targets ?? step.targets ?? [target], revision: item.publishing?.revision ?? item.revision, results };
    const published = results.filter((r) => r.state === "published");
    const allPosted = (step.targets ?? []).every((t) => published.some((r) => r.target === t));
    await ctx.db.patch(item._id, {
      publishing,
      // Posted, with the platform's own link, only when every target the step named confirmed it.
      ...(allPosted && item.state === "approved" ? { state: "posted" as const, postedAt: now, ...(published[0]?.url ? { postedUrl: published[0].url } : {}) } : {}),
      updatedAt: now,
    });
  }
  const fresh = (await ctx.db.get(step._id))!;
  const latest = item ? (await ctx.db.get(item._id))!.publishing?.results ?? [] : [];
  const mine = (step.targets ?? []).map((t) => latest.find((r) => r.target === t && r.at >= step.createdAt));
  if (mine.some((r) => !r)) return;
  const states = mine.map((r) => r!.state);
  const words = mine.map((r) => `${TARGET_WORDS[r!.target]}: ${r!.state === "published" ? `published${r!.url ? ` (${r!.url})` : ""}` : r!.state === "uncertain" ? "not confirmed yet" : `not published${r!.problem ? ` (${r!.problem})` : ""}`}`).join("; ");
  const state = states.every((s) => s === "published") ? "done" : states.some((s) => s === "uncertain") ? "uncertain" : "failed";
  await settle(ctx, fresh, state, words, mine.filter((r) => r!.state === "published").map((r) => `${r!.target}:${r!.externalId}`).join(", "));
}

// ── Numbers, for the screens and Chat ──────────────────────────────────────────────────────────

type Facts = Awaited<ReturnType<typeof campaignFacts>>;

/** Reported and confirmed figures side by side, never added together. Unknown is null, shown as "Not available". */
export function numbersOf(facts: Facts) {
  const confirmed = metricsOf(facts.funnel);
  const reported = metricsOf({ spendCents: facts.funnel.spendCents, leads: facts.platformLeads, bookings: null });
  return {
    spendCents: facts.funnel.spendCents,
    reportedLeads: facts.platformLeads,
    confirmedLeads: facts.funnel.leads,
    confirmedBookings: facts.funnel.bookings,
    revenueCents: facts.funnel.revenueCents,
    reported: { costPerLeadCents: reported.costPerLeadCents },
    confirmed,
    spendReadAt: facts.spendReadAt,
  };
}

export async function capacityFor(ctx: Ctx, company: Doc<"companies">, now: number, facts: Facts | null) {
  const free = await freeCleanerHours(ctx, company, now);
  if (free.cleaners === 0) return null;
  const m = facts ? metricsOf(facts.funnel) : null;
  return { ...capacityPlan({ freeCleanerHours: free.free, offeredCleanerHours: free.offered, crewSize: free.crewSize, hoursPerService: free.hoursPerService, leadToBooking: m?.leadToBooking ?? null, costPerLeadCents: m?.costPerLeadCents ?? null }), offeredCleanerHours: Math.round(free.offered), bookedCleanerHours: Math.round(free.booked) };
}
