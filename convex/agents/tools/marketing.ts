/**
 * Marketing's runtime tools. A draft post goes into the content queue (marketingContentItems) for the Owner to edit
 * and approve, with the same claims check as the monthly plan: a claim the company has not confirmed is listed under
 * "needs" and blocks approval.
 *
 * `prepare_marketing_step` proposes or queues execution of something already approved (publishing an approved post,
 * creating an approved Google Search campaign paused, turning it on, pausing it, changing its budget) through
 * Marketing's one step queue (lib/marketing/execution.ts prepareStep). That queue applies Agent Controls itself (Off
 * refuses, Ask me first goes to Approvals, money above the limits goes to Approvals), re-checks the approved version,
 * the connection and the ad-spend authorization, and confirms with the platform before anything reads as done. The
 * tool adds no second way to publish or spend, and an unapproved post or version stays blocked here as everywhere.
 */
import { claimProblems } from "../../lib/marketing/claims";
import { setupOf } from "../../lib/marketing/records";
import { CONTENT_CHANNELS, CONTENT_FORMATS, CONTENT_PILLARS } from "../../lib/marketing/spec";
import { permissionFor, prepareStep } from "../../lib/marketing/execution";
import { ACTION_KINDS, type MarketingActionKind } from "../../lib/marketing/schema";
import { allowedByRun, defineTool, type AgentTool } from "../runtime/tool";

const STEP_ACTIONS = ["marketing.publish_post", "marketing.schedule_post", "marketing.create_paused_campaign", "marketing.activate_paid_campaign", "marketing.resume_paid_campaign", "marketing.pause_paid_campaign", "marketing.adjust_budget"] as const;

const dayOn = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));

export const MARKETING_TOOLS: AgentTool[] = [
  defineTool({
    name: "read_marketing_context",
    agent: "marketing",
    description: "Read what Marketing works from: the company's confirmed claims, the content queue for a month, and recent campaigns with their state.",
    risk: "read",
    input: { type: "object", properties: { month: { type: "string", max: 7, optional: true, description: "YYYY-MM; this month when left out" } } },
    async execute(ctx, input) {
      const month = typeof input.month === "string" && /^\d{4}-\d{2}$/.test(input.month) ? input.month : dayOn(ctx.now, ctx.company.timezone).slice(0, 7);
      const setup = await setupOf(ctx, ctx.company._id);
      const queue = await ctx.db
        .query("marketingContentItems")
        .withIndex("by_company_month", (q) => q.eq("companyId", ctx.company._id).eq("month", month))
        .take(60);
      const campaigns = await ctx.db
        .query("marketingCampaigns")
        .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.company._id))
        .order("desc")
        .take(15);
      return {
        ok: true,
        summary: `Read ${queue.length} queued post${queue.length === 1 ? "" : "s"} for ${month}.`,
        result: {
          month,
          confirmedClaims: (setup?.claims ?? []).map((c) => c.text),
          queue: queue.map((p) => ({ day: p.day, channel: p.channel, pillar: p.pillar, title: p.title, state: p.state })),
          campaigns: campaigns.map((c) => ({ name: c.name, state: c.state, goal: c.goal ?? null })),
        },
      };
    },
  }),
  defineTool({
    name: "draft_post",
    agent: "marketing",
    description: "Add one draft post to the content queue for the Owner to edit, approve and post themselves. Nothing is published. Use only claims the company has confirmed.",
    risk: "internal_write",
    action: "marketing.draft_content_plan",
    input: {
      type: "object",
      properties: {
        day: { type: "string", max: 10, description: "YYYY-MM-DD, today or later" },
        channel: { type: "string", enum: CONTENT_CHANNELS },
        format: { type: "string", enum: CONTENT_FORMATS },
        pillar: { type: "string", enum: CONTENT_PILLARS },
        title: { type: "string", max: 120 },
        caption: { type: "string", max: 2200 },
        needs: { type: "array", items: { type: "string", max: 160 }, maxItems: 5, optional: true },
      },
    },
    async review(ctx, input) {
      const day = String(input.day);
      const summary = `Draft a ${String(input.channel)} post for ${day}: ${String(input.title)}`;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < dayOn(ctx.now, ctx.company.timezone)) return { summary, refuse: "The day must be today or later, as YYYY-MM-DD." };
      return { summary };
    },
    async execute(ctx, input) {
      const setup = await setupOf(ctx, ctx.company._id);
      const title = String(input.title).trim();
      const caption = String(input.caption).trim();
      const needs = ((input.needs as string[] | undefined) ?? []).map((n) => n.trim()).filter(Boolean);
      const problems = claimProblems(`${title}\n${caption}`, setup?.claims ?? []);
      for (const problem of problems.slice(0, 3)) needs.push(`Fix before approving: ${problem.words}`);
      const day = String(input.day);
      const id = await ctx.db.insert("marketingContentItems", {
        companyId: ctx.company._id,
        month: day.slice(0, 7),
        day,
        channel: input.channel as (typeof CONTENT_CHANNELS)[number],
        format: input.format as (typeof CONTENT_FORMATS)[number],
        pillar: input.pillar as (typeof CONTENT_PILLARS)[number],
        title,
        caption,
        assetIds: [],
        needs: needs.slice(0, 8),
        state: "draft",
        origin: "agent",
        revision: 0,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      });
      const display = [{ kind: "records" as const, title: "Post for review", items: [{
        title, subtitle: caption, badge: problems.length ? "Check claims" : "Draft",
        href: `/app/agents/marketing/content-creative?view=plan&month=${day.slice(0,7)}`,
      }] }];
      return { ok: true, display, summary: problems.length ? `Saved a draft post. ${problems.length} unconfirmed claim${problems.length === 1 ? "" : "s"} must be fixed before it can be approved.` : "Saved a draft post for the Owner to approve.", result: { contentItemId: id, unconfirmedClaims: problems.map((p) => p.phrase) } };
    },
  }),
  defineTool({
    name: "prepare_marketing_step",
    agent: "marketing",
    description:
      "Propose or start one execution step for something already approved: publish an approved post (now, or scheduled), create an approved Google Search campaign in Google Ads paused, turn a paused campaign on, pause one, or change its daily budget. Agent Controls decide whether it runs now or goes to Approvals; spending always needs the campaign's ad-spend authorization. An unapproved post or campaign version is refused. It says it happened only once the platform confirms.",
    risk: "internal_write",
    actions: STEP_ACTIONS,
    input: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [...ACTION_KINDS] },
        campaignId: { type: "string", max: 64, optional: true, description: "For campaign steps." },
        contentItemId: { type: "string", max: 64, optional: true, description: "For publish_post." },
        targets: { type: "array", items: { type: "string", enum: ["facebook", "instagram", "google_business"] }, maxItems: 3, optional: true, description: "For publish_post." },
        scheduledFor: { type: "string", max: 40, optional: true, description: "ISO time to publish later; omit to publish now." },
        dailyCents: { type: "number", optional: true, description: "For adjust_budget: the new daily budget in cents." },
        reason: { type: "string", max: 1000, description: "Why now, from the records you read (capacity, results)." },
      },
    },
    async review(ctx, input) {
      const kind = String(input.kind) as MarketingActionKind;
      const at = typeof input.scheduledFor === "string" ? Date.parse(input.scheduledFor) : undefined;
      if (at !== undefined && Number.isNaN(at)) return { summary: `Marketing step: ${kind}`, refuse: "scheduledFor is not a valid time." };
      const permission = permissionFor(kind, at, ctx.now);
      if (!allowedByRun(ctx.run, permission)) return { summary: `Marketing step: ${kind}`, refuse: "This work was handed over for a narrower purpose, and this step is not part of it." };
      return { summary: `Marketing step: ${kind.replace(/_/g, " ")}` };
    },
    async execute(ctx, input) {
      const kind = String(input.kind) as MarketingActionKind;
      const at = typeof input.scheduledFor === "string" ? Date.parse(input.scheduledFor) : undefined;
      const campaignId = typeof input.campaignId === "string" ? ctx.db.normalizeId("marketingCampaigns", input.campaignId) : null;
      const contentItemId = typeof input.contentItemId === "string" ? ctx.db.normalizeId("marketingContentItems", input.contentItemId) : null;
      if (kind === "publish_post" ? !contentItemId : !campaignId) return { ok: false, why: kind === "publish_post" ? "Name the approved post (contentItemId)." : "Name the campaign (campaignId)." };
      const prepared = await prepareStep(ctx, {
        companyId: ctx.company._id,
        kind,
        ...(campaignId ? { campaignId } : {}),
        ...(contentItemId ? { contentItemId } : {}),
        ...(Array.isArray(input.targets) ? { targets: input.targets as never } : {}),
        ...(at !== undefined ? { scheduledFor: at } : {}),
        ...(typeof input.dailyCents === "number" ? { dailyCents: Math.round(input.dailyCents) } : {}),
        reason: String(input.reason),
        by: { kind: "agent", agent: "marketing" },
      });
      if (!prepared.ok) return { ok: false, why: prepared.why };
      const words: Record<string, string> = { awaiting_approval: "Sent to Approvals. Nothing happens until it is approved.", scheduled: "Scheduled. It runs then if it still checks out.", queued: "Queued. It shows as done only once the platform confirms.", running: "Under way.", done: "Already done." };
      return { ok: true, summary: prepared.existing ? `Already prepared: ${words[prepared.state] ?? prepared.state}` : (words[prepared.state] ?? `Step is ${prepared.state}.`), result: { actionId: prepared.actionId, state: prepared.state, repeated: prepared.existing } };
    },
  }),
];
