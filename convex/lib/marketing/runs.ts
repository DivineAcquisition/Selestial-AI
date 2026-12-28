/**
 * Starting Marketing's billed work: a campaign draft or a month's content plan. Shared by the screens
 * (convex/marketingWork.ts) and Chat's tools, so both refuse, cap and charge the same way.
 *
 * Bounds (docs/marketing/00-architecture.md): one open run per campaign, one open content plan per company,
 * and at most 20 runs a day per company. A run that fails, or writes nothing usable, is not charged.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { openExecution } from "../billing/executions";
import { userError } from "../errors";
import { recordEvent, type Actor } from "../events";
import { requireAgent } from "./access";
import { versionOf, writableStages } from "./campaigns";
import { drafterConfigured } from "./drafter";
import type { Step } from "./schema";
import { STAGE_WORDS, type ContentChannel, type Stage } from "./spec";

const DAY = 24 * 60 * 60 * 1000;
export const DAILY_RUN_CAP = 20;

export const DRAFT_STEPS = ["Read your records and setup", "Write the offer and message", "Write the ads for the channel", "Check claims, limits and destination", "Save a new version for you to review"] as const;
export const PLAN_STEPS = ["Read your records and setup", "Plan the month's posts", "Check claims and media", "Save the plan for you to review"] as const;

export const CREATIVE_STEPS = ["Read the brief and your records", "Write the openings and words", "Check claims, offer and openings", "Save a new version of each ad"] as const;

export const NO_WRITER = "Marketing's writer isn't connected on this deployment, so it can't draft. You can still fill in every stage yourself. Nothing was charged.";

export const waitingSteps = (labels: readonly string[], at: number): Step[] => labels.map((label) => ({ label, state: "waiting" as const, at }));

/** Steps with one changed, and every step before it marked done. */
export function stepped(steps: readonly Step[], index: number, state: Step["state"], at: number, detail?: string): Step[] {
  return steps.map((step, i) => (i === index ? { ...step, state, at, ...(detail ? { detail: detail.slice(0, 200) } : {}) } : i < index && (step.state === "waiting" || step.state === "running") ? { ...step, state: "done" as const, at } : step));
}

async function underDailyCap(ctx: MutationCtx, companyId: Id<"companies">, now: number) {
  const recent = await ctx.db
    .query("marketingRuns")
    .withIndex("by_company_queued", (q) => q.eq("companyId", companyId).gte("queuedAt", now - DAY))
    .take(200);
  const billed = recent.filter((r) => r.kind === "campaign_draft" || r.kind === "content_plan" || r.kind === "creative_set");
  if (billed.length >= DAILY_RUN_CAP) throw userError(`Marketing has drafted ${DAILY_RUN_CAP} times in the last day, its daily limit. Try again tomorrow, or edit the stages yourself.`, "limit");
}

export type Started = { runId: Id<"marketingRuns">; state: "queued" | "blocked"; message: string | null; repeated: boolean };

export async function startCampaignDraft(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; member: Doc<"members">; actor: Actor; campaign: Doc<"marketingCampaigns">; request?: string; only?: Stage[]; origin: "member" | "chat"; conversationId?: Id<"conversations"> },
): Promise<Started> {
  requireAgent(input.company);
  if (!drafterConfigured()) throw userError(NO_WRITER);
  const campaign = input.campaign;
  if (campaign.state === "archived") throw userError("Restore the campaign before asking for a draft.");
  const open = await ctx.db
    .query("marketingRuns")
    .withIndex("by_company_campaign", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaign._id))
    .order("desc")
    .take(5);
  const running = open.find((r) => r.state === "queued" || r.state === "running");
  if (running) return { runId: running._id, state: "queued", message: null, repeated: true };
  const now = Date.now();
  await underDailyCap(ctx, campaign.companyId, now);
  const version = await versionOf(ctx, campaign, campaign.currentVersionId);
  if (!version) throw userError("This campaign has no version to draft.");
  if (version.state === "in_review") throw userError("This version is waiting for approval. Approve it or send it back before asking for a new draft.");
  if (!version.stages.channel.channel) throw userError(`Choose a channel first (${STAGE_WORDS.channel.label}), so Marketing knows which ads to write.`);
  const only = input.only?.length ? [...new Set(input.only)] : undefined;
  if (!writableStages(version.marks, only).length) throw userError("Every stage asked for was written by a person, and Marketing never overwrites what a person wrote. Clear a stage, or edit it yourself.");
  const request = (input.request ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
  const runId = await ctx.db.insert("marketingRuns", {
    companyId: campaign.companyId,
    kind: "campaign_draft",
    key: `draft:${campaign._id}:${now}`,
    state: "queued",
    steps: waitingSteps(DRAFT_STEPS, now),
    campaignId: campaign._id,
    versionId: version._id,
    ...(only ? { stages: only } : {}),
    ...(request ? { request } : {}),
    origin: input.origin,
    requestedBy: input.member._id,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    attempts: 0,
    queuedAt: now,
  });
  const opened = await openExecution(ctx, {
    company: input.company,
    key: `marketing:run:${runId}`,
    agent: "marketing",
    task: "campaign_generation",
    units: 1,
    autonomous: false,
    memberId: input.member._id,
    source: { table: "marketingRuns", id: runId },
    origin: input.origin,
    link: { label: campaign.name, path: `/app/agents/marketing/campaigns/${campaign._id}` },
  });
  if (!opened.ok) {
    await ctx.db.patch(runId, { state: "blocked", error: opened.message.slice(0, 300), finishedAt: now });
    return { runId, state: "blocked", message: opened.message, repeated: false };
  }
  await ctx.db.patch(runId, { executionId: opened.executionId });
  await ctx.scheduler.runAfter(0, internal.marketingWork.runDraft, { runId });
  await recordEvent(ctx, { companyId: campaign.companyId, type: "marketing.draft_requested", actor: input.actor, subject: { table: "marketingCampaigns", id: campaign._id }, data: { run: runId, origin: input.origin } });
  return { runId, state: "queued", message: null, repeated: false };
}

/** The months a plan can be made for: this one and the next two, on the company's clock. */
export function plannableMonths(now: number, timezone: string): string[] {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit" }).formatToParts(new Date(now));
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  return [0, 1, 2].map((add) => {
    const m = month - 1 + add;
    return `${year + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
  });
}

/** The days to post on: spread evenly from the later of the month's first day and tomorrow. */
export function postingDays(month: string, postsPerWeek: number, today: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days: string[] = [];
  for (let d = 1; d <= last; d += 1) {
    const day = `${month}-${String(d).padStart(2, "0")}`;
    if (day > today) days.push(day);
  }
  const want = Math.min(days.length, Math.round((days.length / 7) * postsPerWeek));
  if (want <= 0) return [];
  const step = days.length / want;
  return Array.from({ length: want }, (_, i) => days[Math.floor(i * step)]);
}

export async function startContentPlan(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; member: Doc<"members">; actor: Actor; month: string; channels: ContentChannel[]; postsPerWeek: number; request?: string; origin: "member" | "chat"; conversationId?: Id<"conversations"> },
): Promise<Started> {
  requireAgent(input.company);
  if (!drafterConfigured()) throw userError(NO_WRITER);
  const now = Date.now();
  if (!plannableMonths(now, input.company.timezone).includes(input.month)) throw userError("Plan this month or one of the next two.");
  const channels = [...new Set(input.channels)];
  if (!channels.length) throw userError("Choose at least one place to post.");
  const postsPerWeek = Math.round(input.postsPerWeek);
  if (!Number.isFinite(postsPerWeek) || postsPerWeek < 1 || postsPerWeek > 7) throw userError("Between one and seven posts a week.");
  const open = await ctx.db
    .query("marketingRuns")
    .withIndex("by_company_queued", (q) => q.eq("companyId", input.company._id).gte("queuedAt", now - DAY))
    .take(200);
  const running = open.find((r) => r.kind === "content_plan" && (r.state === "queued" || r.state === "running"));
  if (running) return { runId: running._id, state: "queued", message: null, repeated: true };
  await underDailyCap(ctx, input.company._id, now);
  const request = (input.request ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
  const runId = await ctx.db.insert("marketingRuns", {
    companyId: input.company._id,
    kind: "content_plan",
    key: `plan:${input.month}:${now}`,
    state: "queued",
    steps: waitingSteps(PLAN_STEPS, now),
    month: input.month,
    plan: { channels, postsPerWeek },
    ...(request ? { request } : {}),
    origin: input.origin,
    requestedBy: input.member._id,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    attempts: 0,
    queuedAt: now,
  });
  const opened = await openExecution(ctx, {
    company: input.company,
    key: `marketing:run:${runId}`,
    agent: "marketing",
    task: "campaign_generation",
    units: 1,
    autonomous: false,
    memberId: input.member._id,
    source: { table: "marketingRuns", id: runId },
    origin: input.origin,
    link: { label: `Content plan, ${input.month}`, path: `/app/agents/marketing/content-creative?view=plan&month=${input.month}` },
  });
  if (!opened.ok) {
    await ctx.db.patch(runId, { state: "blocked", error: opened.message.slice(0, 300), finishedAt: now });
    return { runId, state: "blocked", message: opened.message, repeated: false };
  }
  await ctx.db.patch(runId, { executionId: opened.executionId });
  await ctx.scheduler.runAfter(0, internal.marketingWork.runPlan, { runId });
  await recordEvent(ctx, { companyId: input.company._id, type: "marketing.plan_requested", actor: input.actor, subject: { table: "marketingRuns", id: runId }, data: { month: input.month, origin: input.origin } });
  return { runId, state: "queued", message: null, repeated: false };
}

/** New words for the ads of a creative set. One open run per set: asking twice finds it. */
export async function startCreativeWords(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; member: Doc<"members">; actor: Actor; set: Doc<"marketingCreativeSets">; itemIds: Id<"marketingCreativeItems">[]; request?: string },
): Promise<Started> {
  requireAgent(input.company);
  if (!drafterConfigured()) throw userError("Marketing's writer isn't connected here. You can still write every word yourself, or use another opening. Nothing was charged.");
  const { set } = input;
  const open = set.runId ? await ctx.db.get(set.runId) : null;
  if (open && (open.state === "queued" || open.state === "running")) return { runId: open._id, state: "queued", message: null, repeated: true };
  const now = Date.now();
  await underDailyCap(ctx, set.companyId, now);
  const request = (input.request ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
  const runId = await ctx.db.insert("marketingRuns", { companyId: set.companyId, kind: "creative_set", key: `creative:${set._id}:${now}`, state: "queued", steps: waitingSteps(CREATIVE_STEPS, now), creative: { setId: set._id, itemIds: input.itemIds }, ...(request ? { request } : {}), origin: "member", requestedBy: input.member._id, attempts: 0, queuedAt: now });
  await ctx.db.patch(set._id, { runId });
  const opened = await openExecution(ctx, { company: input.company, key: `marketing:run:${runId}`, agent: "marketing", task: "campaign_generation", units: 1, autonomous: false, memberId: input.member._id, source: { table: "marketingRuns", id: runId }, origin: "member", link: { label: set.name, path: `/app/agents/marketing/content-creative?view=sets&set=${set._id}` } });
  if (!opened.ok) {
    await ctx.db.patch(runId, { state: "blocked", error: opened.message.slice(0, 300), finishedAt: now });
    return { runId, state: "blocked", message: opened.message, repeated: false };
  }
  await ctx.db.patch(runId, { executionId: opened.executionId });
  await ctx.scheduler.runAfter(0, internal.marketingWork.runCreative, { runId });
  await recordEvent(ctx, { companyId: set.companyId, type: "marketing.creative_words_requested", actor: input.actor, subject: { table: "marketingCreativeSets", id: set._id }, data: { run: runId, ads: input.itemIds.length } });
  return { runId, state: "queued", message: null, repeated: false };
}
