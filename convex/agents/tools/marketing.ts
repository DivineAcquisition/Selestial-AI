/**
 * Marketing's runtime tools. Marketing drafts; it never publishes and never spends. A post goes into the content
 * queue (marketingContentItems) as a draft for the Owner to edit, approve and post themselves, with the same
 * claims check as the monthly plan: a claim the company has not confirmed is listed under "needs" and blocks
 * approval. There is no tool that touches an ad account, a budget or a live post.
 */
import { claimProblems } from "../../lib/marketing/claims";
import { setupOf } from "../../lib/marketing/records";
import { CONTENT_CHANNELS, CONTENT_FORMATS, CONTENT_PILLARS } from "../../lib/marketing/spec";
import { defineTool, type AgentTool } from "../runtime/tool";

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
];
