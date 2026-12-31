/**
 * Marketing's background drafting: a campaign draft or a month's organic content plan, as durable runs with
 * visible steps (lib/marketing/runs.ts starts them). The writer suggests; code cleans and checks every field,
 * a person's own words are never overwritten, and the result is a new version or draft posts for a person to
 * review. Nothing here publishes, launches or spends.
 */
import { paidAi } from "./lib/aiBudget/paid";
import { authorityFor } from "./lib/authority";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { recordMeter } from "./agentUsage";
import { noticeInApp } from "./lib/activation/notices";
import { pastLessons } from "./marketingReviews";
import { usageMeter } from "./lib/ai/meter";
import { finishExecution } from "./lib/billing/executions";
import { reserveExecution } from "./lib/billing/reserve";
import { entitledBuilders } from "./lib/builders";
import { postToConversation } from "./lib/chat/state";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { requireWorkspace } from "./lib/marketing/access";
import { applyDraft, ownedCampaign, problemsFor, stagesText, startVersion, versionOf, writableStages } from "./lib/marketing/campaigns";
import { claimProblems } from "./lib/marketing/claims";
import { STYLE_SPECS, treatmentOf } from "./lib/marketing/creative/catalog";
import { cleanContent, videoSeconds, wordProblems, type Content } from "./lib/marketing/creative/content";
import { factsOf, itemsOf, revisionOf, today as todayIn, writeRevision } from "./lib/marketing/creative/sets";
import { marketingDrafter, STARTING_PLAYBOOK, type ConceptInput, type DraftInput, type PlanInput } from "./lib/marketing/drafter";
import { servicesOf, setupOf } from "./lib/marketing/records";
import { postingDays, startCampaignDraft, startContentPlan, stepped } from "./lib/marketing/runs";
import { CHANNEL_WORDS, CONTENT_CHANNELS, CONTENT_FORMATS, CONTENT_PILLARS, GOAL_WORDS, SERVICE_KIND_WORDS, STAGE_WORDS, STAGES, type Stage } from "./lib/marketing/spec";
import { businessSettingsOf } from "./lib/settings/business";
import { literals } from "./lib/statuses";

const { companyQuery, managerMutation } = entitledBuilders({ agent: "marketing" });

const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;

// ── Starting ───────────────────────────────────────────────────────────────────────────────────────

export const startDraft = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns"), request: v.optional(v.string()), stages: v.optional(v.array(literals(STAGES))) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const campaign = await ownedCampaign(ctx, args.campaignId);
    return startCampaignDraft(ctx, { company: ctx.company, member: ctx.member, actor: byMember(ctx), campaign, request: args.request, only: args.stages, origin: "member" });
  },
});

export const startPlan = managerMutation({
  fullPlan: true,
  args: { month: v.string(), channels: v.array(literals(CONTENT_CHANNELS)), postsPerWeek: v.number(), request: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    return startContentPlan(ctx, { company: ctx.company, member: ctx.member, actor: byMember(ctx), month: args.month, channels: args.channels, postsPerWeek: args.postsPerWeek, request: args.request, origin: "member" });
  },
});

/** A run that has not started yet can be stopped. Its hold is released; nothing is charged. */
export const cancelRun = managerMutation({
  windDown: true,
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    if (run.state !== "queued") throw userError(run.state === "running" ? "It has already started. It will finish in a moment." : "It has already ended.");
    if (run.executionId) await finishExecution(ctx, run.executionId, { ended: "canceled" });
    await ctx.db.patch(run._id, { state: "canceled", finishedAt: Date.now(), error: "Stopped before it started. Nothing was charged." });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.run_canceled", actor: byMember(ctx), subject: { table: "marketingRuns", id: run._id } });
    return null;
  },
});

export const run = companyQuery({
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.runId);
    if (!row || row.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    return { id: row._id, kind: row.kind, state: row.state, steps: row.steps, error: row.error ?? null, result: row.result ?? null, campaignId: row.campaignId ?? null, versionId: row.versionId ?? null, month: row.month ?? null, queuedAt: row.queuedAt, startedAt: row.startedAt ?? null, finishedAt: row.finishedAt ?? null };
  },
});

// ── Shared ending ──────────────────────────────────────────────────────────────────────────────────

async function tellConversation(ctx: MutationCtx, run: Doc<"marketingRuns">, text: string, warning: boolean) {
  if (!run.conversationId) return;
  await postToConversation(ctx, run.conversationId, [warning ? { kind: "notice", tone: "warning", text } : { kind: "text", text }]);
}

export const markRunning = internalMutation({
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.state !== "queued") return false;
    const now = Date.now();
    await ctx.db.patch(run._id, { state: "running", startedAt: now, attempts: run.attempts + 1, steps: stepped(run.steps, 0, "running", now) });
    return true;
  },
});

export const progress = internalMutation({
  args: { runId: v.id("marketingRuns"), index: v.number(), detail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.state !== "running") return null;
    await ctx.db.patch(run._id, { steps: stepped(run.steps, args.index, "running", Date.now(), args.detail) });
    return null;
  },
});

/** Ends a run that wrote nothing: the hold is released, nothing is charged, and the reason is shown. */
async function endRunNow(ctx: MutationCtx, runId: Id<"marketingRuns">, reason: string, blocked = false) {
  const run = await ctx.db.get(runId);
  if (!run || (run.state !== "running" && run.state !== "queued")) return null;
  if (run.executionId) await finishExecution(ctx, run.executionId, { ended: "failed" });
  const now = Date.now();
  const at = Math.max(0, run.steps.findIndex((s) => s.state === "running"));
  await ctx.db.patch(run._id, { state: blocked ? "blocked" : "failed", error: reason.slice(0, 300), finishedAt: now, steps: stepped(run.steps, at, "failed", now, reason) });
  await recordEvent(ctx, { companyId: run.companyId, type: "marketing.run_failed", actor: { kind: "agent", agent: "marketing" }, subject: { table: "marketingRuns", id: run._id }, data: { kind: run.kind } });
  await tellConversation(ctx, run, `Marketing could not finish: ${reason}`, true);
  return null;
}

export const endRun = internalMutation({
  args: { runId: v.id("marketingRuns"), reason: v.string(), blocked: v.optional(v.boolean()) },
  handler: async (ctx, args) => endRunNow(ctx, args.runId, args.reason, args.blocked ?? false),
});

// ── Campaign draft ─────────────────────────────────────────────────────────────────────────────────

/** Everything the writer reads, from the company's records. Outside material is marked untrusted. */
async function researchFor(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, campaignId?: Id<"marketingCampaigns">): Promise<DraftInput["research"]> {
  const rows = await ctx.db
    .query("marketingResearch")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(30);
  // Drafting from gathered research (reviews, keyword ideas, the website, uploads) is "Gather research" in Agent
  // Controls: switched off, Marketing drafts from the company's own campaign history alone.
  const permit = await authorityFor(ctx, companyId, "marketing.gather_research");
  const researchAllowed = permit.kind === "level" && permit.level !== "off";
  const found = rows
    .filter(() => researchAllowed)
    .filter((r) => r.state === "ready" && (!r.campaignId || r.campaignId === campaignId))
    .slice(0, 10)
    .flatMap((r) => r.findings.slice(0, 5).map((f) => ({ label: r.title, basis: f.basis, text: f.statement, untrusted: r.untrusted })));
  // What the company's own past campaigns did, from their weekly reviews: its evidence, not a guess.
  const learned = (await pastLessons(ctx, companyId)).map((text) => ({ label: "Your past campaigns", basis: "record" as const, text, untrusted: false }));
  return [...learned, ...found];
}

export const draftContext = internalQuery({
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args): Promise<{ state: string; executionId: Id<"aiExecutions"> | null; input: DraftInput | null; about?: { companyId: Id<"companies">; record: { table: string; id: string; label: string }; serviceKeys: string[] } }> => {
    const run = await ctx.db.get(args.runId);
    if (!run || !run.campaignId) return { state: "missing", executionId: null, input: null };
    const [company, campaign] = await Promise.all([ctx.db.get(run.companyId), ctx.db.get(run.campaignId)]);
    if (!company || !campaign || campaign.companyId !== run.companyId) return { state: "missing", executionId: null, input: null };
    const version = await versionOf(ctx, campaign, campaign.currentVersionId);
    if (!version) return { state: "missing", executionId: null, input: null };
    const [setup, services] = await Promise.all([setupOf(ctx, company._id), servicesOf(ctx, company._id)]);
    const stages = version.stages;
    const chosen = services.filter((s) => stages.goal.serviceKeys.includes(s.key));
    const writable = writableStages(version.marks, run.stages);
    const keep = STAGES.filter((s) => s !== "review" && !writable.includes(s)).map((s) => STAGE_WORDS[s].label);
    const limits = [setup?.maxDollarOffCents !== undefined ? `Largest dollar discount: ${money(setup.maxDollarOffCents)}.` : null, setup?.maxPercentOff !== undefined ? `Largest percent discount: ${setup.maxPercentOff}%.` : null].filter(Boolean).join(" ");
    const channel = stages.channel.channel;
    return {
      state: run.state,
      executionId: run.executionId ?? null,
      about: { companyId: company._id, record: { table: "marketingCampaigns", id: campaign._id, label: campaign.name }, serviceKeys: stages.goal.serviceKeys ?? [] },
      input: {
        company: company.name,
        channel: channel ? CHANNEL_WORDS[channel] : "not chosen",
        goal: stages.goal.goal ? GOAL_WORDS[stages.goal.goal] : "not chosen",
        serviceKind: stages.goal.serviceKind ? SERVICE_KIND_WORDS[stages.goal.serviceKind] : "not chosen",
        services: (chosen.length ? chosen : services.slice(0, 5)).map((s) => ({ name: s.name, price: s.fromCents !== null ? `from ${money(s.fromCents)}` : "priced on quote", summary: s.summary })),
        areas: [stages.audience.postalCodes.slice(0, 30).join(", "), stages.audience.cities.join("; ")].filter(Boolean).join(" · ") || businessSettingsOf(company).serviceAreas.slice(0, 30).join(", "),
        voice: setup?.voice ?? "",
        avoid: setup?.avoid ?? [],
        claims: (setup?.claims ?? []).map((c) => c.text),
        offerLimits: limits || "No discount limits set. Keep any discount modest and consistent with the published prices.",
        destination: channel === "meta_lead_form" ? "Meta's instant lead form" : channel === "google_lsa" ? "Google Local Services Ads (no ad copy)" : stages.channel.destinationUrl || "not set",
        current: stagesText(stages),
        keep,
        playbook: [...STARTING_PLAYBOOK],
        research: await researchFor(ctx, company._id, campaign._id),
        request: run.request ?? "",
      },
    };
  },
});

export const completeDraft = internalMutation({
  args: { runId: v.id("marketingRuns"), output: v.string() },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.state !== "running" || !run.campaignId) return null;
    const [company, campaign] = await Promise.all([ctx.db.get(run.companyId), ctx.db.get(run.campaignId)]);
    const fail = (reason: string) => endRunNow(ctx, run._id, reason);
    if (!company || !campaign || campaign.state === "archived") return fail("The campaign was archived or removed while Marketing was drafting. Nothing was charged.");
    const current = await versionOf(ctx, campaign, campaign.currentVersionId);
    if (!current) return fail("The campaign has no version to draft. Nothing was charged.");
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(args.output) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object") throw new Error("not an object");
    } catch {
      return fail("The writer's answer could not be read. Nothing was charged.");
    }
    // What a person wrote while the draft ran is kept: writable stages are worked out again now.
    const now = Date.now();
    const applied = applyDraft(current.stages, current.marks, parsed, writableStages(current.marks, run.stages), now);
    if (!applied.changed.length) return fail("The writer's answer had nothing usable for the stages asked for. Nothing was charged.");
    const notes = typeof parsed.notes === "string" ? parsed.notes.replace(/\s+/g, " ").trim().slice(0, 280) : "";
    const version = await startVersion(ctx, campaign, applied.stages, applied.marks, { origin: "agent", runId: run._id, note: notes ? `Marketing: ${notes}` : "Drafted by Marketing." });
    const problems = await problemsFor(ctx, company, applied.stages);
    const blocks = problems.filter((p) => p.level === "block").length;
    let steps = stepped(run.steps, 3, "done", now, blocks ? `${blocks} thing${blocks === 1 ? "" : "s"} to fix before approval.` : "Nothing blocks approval.");
    steps = stepped(steps, 4, "done", now, `Version ${version.number}.`);
    const changed = applied.changed.map((s: Stage) => STAGE_WORDS[s].label).join(", ");
    await ctx.db.patch(run._id, { state: "complete", steps, versionId: version._id, result: `Version ${version.number}: ${changed}.`, finishedAt: now });
    if (run.executionId) await finishExecution(ctx, run.executionId, { completedUnits: 1 });
    await recordEvent(ctx, { companyId: run.companyId, type: "marketing.draft_ready", actor: { kind: "agent", agent: "marketing" }, subject: { table: "marketingCampaigns", id: campaign._id }, data: { version: version.number, problems: blocks } });
    const href = `/app/agents/marketing/campaigns/${campaign._id}`;
    if (run.origin !== "member") await noticeInApp(ctx, { companyId: run.companyId, kind: "task_completed", agent: "marketing", headline: `Draft ready: ${campaign.name}`, summary: `Marketing drafted version ${version.number} (${changed}). Review it before approving. Nothing was launched.`, target: { table: "marketingCampaigns", id: campaign._id, label: campaign.name, href }, key: `marketing-run:${run._id}` });
    await tellConversation(ctx, run, `**Draft ready:** ${campaign.name}, version ${version.number} (${changed}).${blocks ? ` ${blocks} thing${blocks === 1 ? "" : "s"} to fix before approval.` : ""}\n\n[Open the campaign](${href}) to review and edit it. Nothing is launched until you launch it yourself.`, false);
    return null;
  },
});

export const runDraft = internalAction({
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args) => {
    const work = await ctx.runQuery(internal.marketingWork.draftContext, { runId: args.runId });
    if (work.state !== "queued" || !work.executionId || !work.input) {
      if (work.state === "queued") await ctx.runMutation(internal.marketingWork.endRun, { runId: args.runId, reason: "The campaign could not be read. Nothing was charged." });
      return;
    }
    if (!(await ctx.runMutation(internal.marketingWork.markRunning, { runId: args.runId }))) return;
    const reserved = await reserveExecution(ctx, work.executionId);
    if (!reserved.ok) {
      await ctx.runMutation(internal.marketingWork.endRun, { runId: args.runId, reason: reserved.message, blocked: true });
      return;
    }
    const meter = usageMeter(paidAi(ctx, { payer: { executionId: work.executionId }, agent: "marketing", what: "marketing.draft_campaign" }));
    const drafter = marketingDrafter(meter);
    if (!drafter) {
      await ctx.runMutation(internal.marketingWork.endRun, { runId: args.runId, reason: "Marketing's writer isn't connected. Nothing was charged." });
      return;
    }
    await ctx.runMutation(internal.marketingWork.progress, { runId: args.runId, index: 1 });
    const knowledge = work.about ? await ctx.runMutation(internal.knowledgeAgents.consult, { companyId: work.about.companyId, agent: "marketing", audience: "external", query: [work.input.request, work.input.goal, ...work.input.services.map((s) => s.name)].join(" "), purpose: "Draft a campaign", recordGap: false, record: work.about.record, serviceKeys: work.about.serviceKeys }) : null;
    let output: unknown = null;
    try {
      output = await drafter.draft({ ...work.input, knowledge: knowledge?.cited ? knowledge.block : null });
    } catch {
      output = null;
    }
    await recordMeter(ctx, meter, { agent: "marketing", task: "marketing.draft_campaign", executionId: work.executionId });
    if (!output) {
      await ctx.runMutation(internal.marketingWork.endRun, { runId: args.runId, reason: "The draft could not be written. Nothing was charged." });
      return;
    }
    await ctx.runMutation(internal.marketingWork.progress, { runId: args.runId, index: 3 });
    await ctx.runMutation(internal.marketingWork.completeDraft, { runId: args.runId, output: JSON.stringify(output).slice(0, 200_000) });
  },
});

// ── Content plan ───────────────────────────────────────────────────────────────────────────────────

export const planContext = internalQuery({
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args): Promise<{ state: string; executionId: Id<"aiExecutions"> | null; input: PlanInput | null; about?: { companyId: Id<"companies">; record: { table: string; id: string; label: string }; serviceKeys: string[] } }> => {
    const run = await ctx.db.get(args.runId);
    if (!run || !run.month || !run.plan) return { state: "missing", executionId: null, input: null };
    const company = await ctx.db.get(run.companyId);
    if (!company) return { state: "missing", executionId: null, input: null };
    const [setup, services] = await Promise.all([setupOf(ctx, company._id), servicesOf(ctx, company._id)]);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: company.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(run.queuedAt));
    const days = postingDays(run.month, run.plan.postsPerWeek, today);
    return {
      state: run.state,
      executionId: run.executionId ?? null,
      about: { companyId: company._id, record: { table: "marketingRuns", id: run._id, label: `Content plan ${run.month}` }, serviceKeys: [] },
      input: {
        company: company.name,
        month: run.month,
        days,
        channels: run.plan.channels,
        voice: setup?.voice ?? "",
        avoid: setup?.avoid ?? [],
        claims: (setup?.claims ?? []).map((c) => c.text),
        services: services.slice(0, 10).map((s) => `${s.name}${s.fromCents !== null ? ` (from ${money(s.fromCents)})` : ""}`),
        areas: [(setup?.cities ?? []).join("; "), (setup?.postalCodes.length ? setup.postalCodes : businessSettingsOf(company).serviceAreas).slice(0, 20).join(", ")].filter(Boolean).join(" · "),
        research: await researchFor(ctx, company._id),
        request: run.request ?? "",
      },
    };
  },
});

const oneOf = <T extends string>(values: readonly T[], value: unknown): T | null => (typeof value === "string" && (values as readonly string[]).includes(value) ? (value as T) : null);
const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim().slice(0, max) : "");

export const completePlan = internalMutation({
  args: { runId: v.id("marketingRuns"), output: v.string() },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.state !== "running" || !run.month || !run.plan) return null;
    const company = await ctx.db.get(run.companyId);
    const fail = (reason: string) => endRunNow(ctx, run._id, reason);
    if (!company) return fail("The company could not be read. Nothing was charged.");
    let posts: unknown[] = [];
    try {
      const parsed = JSON.parse(args.output) as { posts?: unknown };
      posts = Array.isArray(parsed.posts) ? parsed.posts : [];
    } catch {
      return fail("The writer's answer could not be read. Nothing was charged.");
    }
    const setup = await setupOf(ctx, company._id);
    const claims = setup?.claims ?? [];
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: company.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(run.queuedAt));
    const days = new Set(postingDays(run.month, run.plan.postsPerWeek, today));
    const now = Date.now();
    let saved = 0;
    let flagged = 0;
    for (const raw of posts.slice(0, 40)) {
      const post = (raw ?? {}) as Record<string, unknown>;
      const day = typeof post.day === "string" && days.has(post.day) ? post.day : null;
      const channel = oneOf(run.plan.channels, post.channel);
      const format = oneOf(CONTENT_FORMATS, post.format);
      const pillar = oneOf(CONTENT_PILLARS, post.pillar);
      const title = text(post.title, 120);
      const caption = text(post.caption, 2200);
      if (!day || !channel || !format || !pillar || !title || !caption) continue;
      const needs = (Array.isArray(post.needs) ? post.needs : []).filter((n): n is string => typeof n === "string").map((n) => n.replace(/\s+/g, " ").trim().slice(0, 160)).filter(Boolean).slice(0, 5);
      // The same claims check as ads: anything the company hasn't confirmed is listed, and blocks approval.
      const problems = claimProblems(`${title}\n${caption}`, claims);
      for (const problem of problems.slice(0, 3)) needs.push(`Fix before approving: ${problem.words}`);
      if (problems.length) flagged += 1;
      await ctx.db.insert("marketingContentItems", { companyId: run.companyId, month: run.month, day, channel, format, pillar, title, caption, assetIds: [], needs, state: "draft", origin: "agent", runId: run._id, revision: 0, createdAt: now, updatedAt: now });
      saved += 1;
    }
    if (!saved) return fail("The writer's plan had no usable posts. Nothing was charged.");
    let steps = stepped(run.steps, 2, "done", now, flagged ? `${flagged} post${flagged === 1 ? "" : "s"} name a claim you haven't confirmed.` : "No unconfirmed claims.");
    steps = stepped(steps, 3, "done", now, `${saved} post${saved === 1 ? "" : "s"} saved as drafts.`);
    await ctx.db.patch(run._id, { state: "complete", steps, result: `${saved} draft post${saved === 1 ? "" : "s"} for ${run.month}.`, finishedAt: now });
    if (run.executionId) await finishExecution(ctx, run.executionId, { completedUnits: 1 });
    await recordEvent(ctx, { companyId: run.companyId, type: "marketing.plan_ready", actor: { kind: "agent", agent: "marketing" }, subject: { table: "marketingRuns", id: run._id }, data: { month: run.month, posts: saved, flagged } });
    const href = `/app/agents/marketing/content-creative?view=plan&month=${run.month}`;
    await tellConversation(ctx, run, `**Content plan ready:** ${saved} draft post${saved === 1 ? "" : "s"} for ${run.month}.\n\n[Open the plan](${href}) to edit and approve them. Selestial never posts: you post each one yourself and mark it posted.`, false);
    return null;
  },
});

export const runPlan = internalAction({
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args) => {
    const work = await ctx.runQuery(internal.marketingWork.planContext, { runId: args.runId });
    if (work.state !== "queued" || !work.executionId || !work.input) {
      if (work.state === "queued") await ctx.runMutation(internal.marketingWork.endRun, { runId: args.runId, reason: "The plan could not be read. Nothing was charged." });
      return;
    }
    if (!work.input.days.length) {
      await ctx.runMutation(internal.marketingWork.endRun, { runId: args.runId, reason: "No days are left in that month to plan. Nothing was charged." });
      return;
    }
    if (!(await ctx.runMutation(internal.marketingWork.markRunning, { runId: args.runId }))) return;
    const reserved = await reserveExecution(ctx, work.executionId);
    if (!reserved.ok) {
      await ctx.runMutation(internal.marketingWork.endRun, { runId: args.runId, reason: reserved.message, blocked: true });
      return;
    }
    const meter = usageMeter(paidAi(ctx, { payer: { executionId: work.executionId }, agent: "marketing", what: "marketing.draft_content_plan" }));
    const drafter = marketingDrafter(meter);
    if (!drafter) {
      await ctx.runMutation(internal.marketingWork.endRun, { runId: args.runId, reason: "Marketing's writer isn't connected. Nothing was charged." });
      return;
    }
    await ctx.runMutation(internal.marketingWork.progress, { runId: args.runId, index: 1 });
    const knowledge = work.about ? await ctx.runMutation(internal.knowledgeAgents.consult, { companyId: work.about.companyId, agent: "marketing", audience: "external", query: [work.input.request, "brand voice positioning", ...work.input.services].join(" "), purpose: "Plan a month of posts", recordGap: false, record: work.about.record }) : null;
    let output: unknown = null;
    try {
      output = await drafter.plan({ ...work.input, knowledge: knowledge?.cited ? knowledge.block : null });
    } catch {
      output = null;
    }
    await recordMeter(ctx, meter, { agent: "marketing", task: "marketing.draft_content_plan", executionId: work.executionId });
    if (!output) {
      await ctx.runMutation(internal.marketingWork.endRun, { runId: args.runId, reason: "The plan could not be written. Nothing was charged." });
      return;
    }
    await ctx.runMutation(internal.marketingWork.progress, { runId: args.runId, index: 2 });
    await ctx.runMutation(internal.marketingWork.completePlan, { runId: args.runId, output: JSON.stringify(output).slice(0, 200_000) });
  },
});

// ── New words for a creative set ───────────────────────────────────────────────────────────────────

export const creativeContext = internalQuery({
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args): Promise<{ state: string; executionId: Id<"aiExecutions"> | null; input: ConceptInput | null; about?: { companyId: Id<"companies">; record: { table: string; id: string; label: string }; serviceKeys: string[] } }> => {
    const run = await ctx.db.get(args.runId);
    const set = run?.creative ? await ctx.db.get(run.creative.setId) : null;
    const company = run ? await ctx.db.get(run.companyId) : null;
    if (!run?.creative || !set || !company || set.companyId !== run.companyId) return { state: "missing", executionId: null, input: null };
    const [facts, setup] = await Promise.all([factsOf(ctx, company, set.brief), setupOf(ctx, company._id)]);
    const ads: ConceptInput["ads"] = [];
    const keepOpenings: string[] = [];
    for (const item of await itemsOf(ctx, set)) {
      const c = (await revisionOf(ctx, item, item.revisionId))?.content;
      if (!c) continue;
      if (!run.creative.itemIds.includes(item._id) || item.locked) {
        keepOpenings.push(c.hook);
        continue;
      }
      const spoken = c.scenes.filter((x) => x.say);
      ads.push({ id: item._id, kind: STYLE_SPECS[item.style].name, way: treatmentOf(item.style, item.treatment).label, current: [c.hook, c.line, c.primaryText, ...spoken.map((x) => x.say), ...c.cards.map((x) => `${x.title}: ${x.body}`)].join("\n"), spokenBy: !spoken.length ? "nobody" : item.treatment === "ai_presenter" ? "an AI presenter" : "a person", scenes: spoken.length, cards: c.cards.length });
    }
    const { offer, destination, place, audience } = set.brief;
    return {
      state: run.state,
      executionId: run.executionId ?? null,
      about: { companyId: company._id, record: { table: "marketingCreativeSets", id: set._id, label: set.name }, serviceKeys: set.brief.serviceKey ? [set.brief.serviceKey] : [] },
      input: { company: company.name, services: facts.service ? [{ name: facts.service.name, price: facts.service.fromCents !== null ? `from ${money(facts.service.fromCents)}` : "priced on quote", summary: facts.service.summary }] : [], included: facts.service?.included ?? [], place, audience, voice: set.brief.tone || (setup?.voice ?? ""), avoid: setup?.avoid ?? [], claims: facts.claims.map((c) => c.text), offer: [offer.text, offer.terms].filter(Boolean).join(" "), destination: destination.label, ads, keepOpenings, request: run.request ?? "" },
    };
  },
});

/** Only what passes the same rules as a person's words is kept. An ad edited or locked while it was being written stays as it is. */
export const completeCreative = internalMutation({
  args: { runId: v.id("marketingRuns"), output: v.string(), asked: v.array(v.object({ itemId: v.id("marketingCreativeItems"), revisionId: v.id("marketingCreativeRevisions") })) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.state !== "running" || !run.creative) return null;
    const fail = (reason: string) => endRunNow(ctx, run._id, reason);
    const [company, set] = await Promise.all([ctx.db.get(run.companyId), ctx.db.get(run.creative.setId)]);
    if (!company || !set || set.state !== "open") return fail("The set was put away while Marketing was writing. Nothing was charged.");
    let rows: Record<string, unknown>[] = [];
    try {
      const parsed = JSON.parse(args.output) as { ads?: unknown };
      rows = (Array.isArray(parsed.ads) ? parsed.ads : []).filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object");
    } catch {
      return fail("The writer's answer could not be read. Nothing was charged.");
    }
    const facts = await factsOf(ctx, company, set.brief);
    const items = await itemsOf(ctx, set);
    const openings = new Set<string>();
    for (const item of items) if (!rows.some((r) => r.id === item._id) || item.locked) openings.add(((await revisionOf(ctx, item, item.revisionId))?.content.hook ?? "").toLowerCase());
    let saved = 0;
    let refused = 0;
    for (const raw of rows.slice(0, 20)) {
      const item = items.find((i) => i._id === raw.id);
      const asked = args.asked.find((a) => a.itemId === item?._id);
      if (!item || !asked || item.locked || item.revisionId !== asked.revisionId) continue;
      const was = (await revisionOf(ctx, item, item.revisionId))!.content;
      const word = (value: unknown, keep: string) => text(value, 3000) || keep;
      const spoken = Array.isArray(raw.spoken) ? raw.spoken.map((x) => text(x, 400)) : [];
      const cards = Array.isArray(raw.cards) ? raw.cards.map((x) => (x ?? {}) as Record<string, unknown>) : [];
      let line = 0;
      const next: Content = {
        ...was,
        hook: word(raw.hook, was.hook),
        line: word(raw.line, was.line),
        primaryText: word(raw.primaryText, was.primaryText),
        headline: word(raw.headline, was.headline),
        description: word(raw.description, was.description),
        // As many lines as there were, in the same scenes: footage already placed keeps its place.
        scenes: was.scenes.map((s) => (s.say ? { ...s, say: spoken[line++] || s.say } : s.show === was.hook ? { ...s, show: word(raw.hook, s.show) } : s)),
        cards: was.cards.map((c, i) => (item.style === "before_after" ? c : { ...c, title: word(cards[i]?.title, c.title), body: word(cards[i]?.body, c.body) })),
      };
      const clean = cleanContent(next);
      const quote = facts.quotes.find((q) => q.id === was.quoteId) ?? null;
      const spokenLength = clean.ok ? videoSeconds(clean.content.scenes) : 0;
      const problems = clean.ok ? wordProblems({ style: item.style, treatment: item.treatment, content: clean.content, brief: set.brief, facts, quote, generated: false, realPhotos: true, today: todayIn(company) }) : [];
      if (!clean.ok || problems.length || spokenLength > 60 || openings.has(clean.content.hook.toLowerCase())) {
        refused += 1;
        continue;
      }
      openings.add(clean.content.hook.toLowerCase());
      await writeRevision(ctx, item, { content: clean.content, origin: "agent", note: "New words from Marketing." });
      saved += 1;
    }
    if (!saved) return fail(refused ? "What the writer sent said something you haven't confirmed, or repeated an opening, so none of it was kept. Nothing was charged." : "The writer's answer had nothing usable. Nothing was charged.");
    const now = Date.now();
    let steps = stepped(run.steps, 2, "done", now, refused ? `${refused} not kept: they broke a rule.` : "Nothing you haven't confirmed.");
    steps = stepped(steps, 3, "done", now, `${saved} ${saved === 1 ? "ad" : "ads"}.`);
    await ctx.db.patch(run._id, { state: "complete", steps, result: `New words for ${saved} ${saved === 1 ? "ad" : "ads"}.${refused ? ` ${refused} kept ${refused === 1 ? "its" : "their"} own.` : ""}`, finishedAt: now });
    await ctx.db.patch(set._id, { revision: set.revision + 1, updatedAt: now });
    if (run.executionId) await finishExecution(ctx, run.executionId, { completedUnits: 1 });
    await recordEvent(ctx, { companyId: run.companyId, type: "marketing.creative_words_ready", actor: { kind: "agent", agent: "marketing" }, subject: { table: "marketingCreativeSets", id: set._id }, data: { ads: saved, refused } });
    return null;
  },
});

export const creativeVersions = internalQuery({
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    const out: { itemId: Id<"marketingCreativeItems">; revisionId: Id<"marketingCreativeRevisions"> }[] = [];
    for (const itemId of run?.creative?.itemIds ?? []) {
      const item = await ctx.db.get(itemId);
      if (item?.revisionId) out.push({ itemId, revisionId: item.revisionId });
    }
    return out;
  },
});

export const runCreative = internalAction({
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args): Promise<void> => {
    const work = await ctx.runQuery(internal.marketingWork.creativeContext, { runId: args.runId });
    const end = (reason: string, blocked = false) => ctx.runMutation(internal.marketingWork.endRun, { runId: args.runId, reason, blocked });
    if (work.state !== "queued" || !work.executionId || !work.input?.ads.length) {
      if (work.state === "queued") await end("There was no ad left to write. Nothing was charged.");
      return;
    }
    if (!(await ctx.runMutation(internal.marketingWork.markRunning, { runId: args.runId }))) return;
    const asked = await ctx.runQuery(internal.marketingWork.creativeVersions, { runId: args.runId });
    const reserved = await reserveExecution(ctx, work.executionId);
    if (!reserved.ok) return void (await end(reserved.message, true));
    const meter = usageMeter(paidAi(ctx, { payer: { executionId: work.executionId }, agent: "marketing", what: "marketing.write_creative_set" }));
    const drafter = marketingDrafter(meter);
    if (!drafter) return void (await end("Marketing's writer isn't connected. Nothing was charged."));
    await ctx.runMutation(internal.marketingWork.progress, { runId: args.runId, index: 1 });
    const knowledge = work.about ? await ctx.runMutation(internal.knowledgeAgents.consult, { companyId: work.about.companyId, agent: "marketing", audience: "external", query: [work.input.request, ...work.input.services.map((s) => s.name)].join(" "), purpose: "Write a creative set", recordGap: false, record: work.about.record, serviceKeys: work.about.serviceKeys }) : null;
    const output = await drafter.concepts({ ...work.input, knowledge: knowledge?.cited ? knowledge.block : null }).catch(() => null);
    await recordMeter(ctx, meter, { agent: "marketing", task: "marketing.write_creative_set", executionId: work.executionId });
    if (!output) return void (await end("The words could not be written. Nothing was charged."));
    await ctx.runMutation(internal.marketingWork.progress, { runId: args.runId, index: 2 });
    await ctx.runMutation(internal.marketingWork.completeCreative, { runId: args.runId, output: JSON.stringify(output).slice(0, 200_000), asked });
  },
});
