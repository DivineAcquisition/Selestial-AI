/**
 * Marketing's learning loop (docs/marketing/00-architecture.md, Phase 5): a weekly review of each launched campaign
 * from what the platforms reported and what Selestial matched in the company's own records, a results read every
 * six hours, the question a review raises for another agent (suggested; a person sends it), and the lessons past
 * campaigns teach the next draft.
 *
 * Reviews are rules, not a model, and cost nothing. A verdict is a recommendation: Marketing never pauses, edits or
 * changes the budget of a campaign. The Owner does that in Meta or Google, if they agree.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { noticeInApp } from "./lib/activation/notices";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { agentState, requireAgent, switchedOn } from "./lib/marketing/access";
import { versionOf } from "./lib/marketing/campaigns";
import { measure, readFunnel } from "./lib/marketing/funnel";
import { lessons, suggestHandoff, type LessonInput } from "./lib/marketing/learning";
import { capacityAhead, recentJobs, type CapacityRead } from "./lib/marketing/opportunities";
import { outcomesOf, readPeople, signals } from "./lib/marketing/outcomes";
import { setupOf } from "./lib/marketing/records";
import { weekOf, weeklyVerdict, type Verdict } from "./lib/marketing/review";
import type { Step } from "./lib/marketing/schema";
import { handOffFor } from "./lib/marketing/workspace";
import { queueReads } from "./marketingResults";

const { managerMutation } = entitledBuilders({ agent: "marketing" });

const dayIn = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
export const weekNow = (company: Doc<"companies">, now = Date.now()) => weekOf(dayIn(now, company.timezone));

export const VERDICT_WORDS: Record<Verdict, string> = { too_early: "too early to tell", no_data: "nothing to judge", keep: "worth keeping", improve: "to improve", stop: "worth stopping" };
const REVIEW_STEPS = ["Read what the ad platforms reported", "Match your own records", "Compare with your targets", "Save the reviews for you"] as const;

type CompanyFacts = { setup: Doc<"marketingSetups"> | null; averageJobCents: number | null; capacity: () => Promise<CapacityRead | null> };

async function factsFor(ctx: MutationCtx, company: Doc<"companies">, now: number): Promise<CompanyFacts> {
  const setup = await setupOf(ctx, company._id);
  const jobs = await recentJobs(ctx, company, now);
  let room: Promise<CapacityRead | null> | null = null;
  // The schedule is read only when a review needs it: a campaign that is booking work.
  const capacity = () => (room ??= capacityAhead(ctx, company, now).catch(() => null));
  return { setup, averageJobCents: jobs.completed ? Math.round(jobs.revenueCents / jobs.completed) : null, capacity };
}

export type Reviewed = { id: Id<"marketingReviews"> | null; verdict: Verdict; recommendation: string; created: boolean };

/**
 * This week's review of one launched campaign. A week too early to judge stores nothing. An open review is brought
 * up to date; one a person already decided on is left as they left it.
 */
export async function reviewCampaign(ctx: MutationCtx, company: Doc<"companies">, campaign: Doc<"marketingCampaigns">, facts: CompanyFacts, now: number): Promise<Reviewed> {
  const week = weekNow(company, now);
  const funnel = measure({ ...(await readFunnel(ctx, company._id, campaign._id)), launchedAt: campaign.launch?.at ?? null, now });
  const out = weeklyVerdict({ measure: funnel, targetCostPerBookedCents: facts.setup?.targetCostPerBookedCents, targetCostPerQualifiedCents: facts.setup?.targetCostPerQualifiedCents, averageJobCents: facts.averageJobCents });
  if (out.verdict === "too_early") return { id: null, verdict: out.verdict, recommendation: out.recommendation, created: false };
  const held = await ctx.db
    .query("marketingReviews")
    .withIndex("by_campaign_week", (q) => q.eq("companyId", company._id).eq("campaignId", campaign._id).eq("week", week))
    .first();
  if (held && held.state !== "open") return { id: held._id, verdict: held.verdict, recommendation: held.recommendation, created: false };
  const suggestion = suggestHandoff(campaign.name, funnel, { capacity: funnel.matched.booked >= 3 ? await facts.capacity() : null });
  const { reported, matched } = funnel;
  // Where the people are getting stuck, from the company's own records: slow replies, leads that don't book, links that lost their name.
  const { people } = await readPeople(ctx, company._id, campaign._id);
  const seen = signals({ campaignId: campaign._id, spend: { spendCents: reported.spendCents, impressions: reported.impressions, linkClicks: reported.clicks, platformLeads: reported.platformLeads, currency: null }, outcomes: outcomesOf(people), targetMinutes: facts.setup?.speedToLeadMinutes ?? null, stuckLeads: 0, servicesAhead: null });
  const fields = {
    verdict: out.verdict,
    findings: [...out.findings, ...seen.map((s) => ({ statement: `${s.says} ${s.do}`, basis: "record" as const }))].slice(0, 10),
    recommendation: out.recommendation.slice(0, 500),
    metrics: { spendCents: reported.spendCents, impressions: reported.impressions, clicks: reported.clicks, platformLeads: reported.platformLeads, inquiries: matched.inquiries, qualified: matched.qualified, booked: matched.booked, completed: matched.completed, revenueCents: matched.revenueCents },
    // A question already sent stays as it was sent.
    suggestedHandoff: held?.handoffId ? held.suggestedHandoff : (suggestion ?? undefined),
  };
  if (held) {
    await ctx.db.patch(held._id, fields);
    return { id: held._id, verdict: out.verdict, recommendation: fields.recommendation, created: false };
  }
  const id = await ctx.db.insert("marketingReviews", { companyId: company._id, campaignId: campaign._id, week, ...fields, state: "open", createdAt: now });
  await recordEvent(ctx, { companyId: company._id, type: "marketing.review_made", actor: { kind: "agent", agent: "marketing" }, subject: { table: "marketingReviews", id }, data: { verdict: out.verdict, week } });
  return { id, verdict: out.verdict, recommendation: fields.recommendation, created: true };
}

/** One company's weekly review: every launched campaign (at most 50), once a week, one notice for all of them. */
export const reviewCompany = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company || !agentState(company).ok) return { reviewed: 0 };
    if (!(await switchedOn(ctx, company._id, "marketing.review_results"))) return { reviewed: 0 };
    const now = Date.now();
    const week = weekNow(company, now);
    const key = `weekly_review:${week}`;
    const done = await ctx.db
      .query("marketingRuns")
      .withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", key))
      .first();
    if (done) return { reviewed: 0 };
    const campaigns = await ctx.db
      .query("marketingCampaigns")
      .withIndex("by_company_state", (q) => q.eq("companyId", company._id).eq("state", "launched"))
      .take(50);
    if (!campaigns.length) return { reviewed: 0 };
    const facts = await factsFor(ctx, company, now);
    const counts: Partial<Record<Verdict, number>> = {};
    let first: { campaign: Doc<"marketingCampaigns">; verdict: Verdict } | null = null;
    for (const campaign of campaigns) {
      const out = await reviewCampaign(ctx, company, campaign, facts, now);
      counts[out.verdict] = (counts[out.verdict] ?? 0) + 1;
      if (!first && (out.verdict === "stop" || out.verdict === "improve" || out.verdict === "no_data")) first = { campaign, verdict: out.verdict };
    }
    const summary = (Object.entries(counts) as [Verdict, number][]).map(([verdict, n]) => `${n} ${VERDICT_WORDS[verdict]}`).join(", ");
    const steps: Step[] = REVIEW_STEPS.map((label, i) => ({ label, state: "done", at: now, ...(i === 3 ? { detail: summary } : {}) }));
    await ctx.db.insert("marketingRuns", { companyId: company._id, kind: "weekly_review", key, state: "complete", steps, origin: "automatic", attempts: 1, result: `${campaigns.length} campaign${campaigns.length === 1 ? "" : "s"} reviewed: ${summary}.`, queuedAt: now, startedAt: now, finishedAt: now });
    const judged = campaigns.length - (counts.too_early ?? 0);
    if (judged > 0) {
      const target = first?.campaign ?? campaigns[0];
      await noticeInApp(ctx, {
        companyId: company._id,
        kind: "task_completed",
        agent: "marketing",
        headline: `Marketing's weekly review: ${summary}`,
        summary: `${judged} launched campaign${judged === 1 ? "" : "s"} reviewed from what the ad platforms reported and what your records show. ${first ? `"${first.campaign.name}" is ${VERDICT_WORDS[first.verdict]}.` : ""} Nothing was changed in your ad accounts.`,
        target: { table: "marketingCampaigns", id: target._id, label: target.name, href: `/app/agents/marketing/campaigns/${target._id}?stage=results` },
        key: `marketing-week:${week}`,
      });
    }
    return { reviewed: campaigns.length };
  },
});

/** Every Monday: each company with a launched campaign gets its review, one company at a time. */
export const weeklySweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("marketingCampaigns")
      .withIndex("by_state_updated", (q) => q.eq("state", "launched"))
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    for (const companyId of new Set(page.page.map((c) => c.companyId))) await ctx.scheduler.runAfter(0, internal.marketingReviews.reviewCompany, { companyId });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.marketingReviews.weeklySweep, { cursor: page.continueCursor });
    return null;
  },
});

/** Every six hours: reported results are read for launched campaigns (read-only calls; 50 campaigns per company). */
export const readSweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("marketingCampaigns")
      .withIndex("by_state_updated", (q) => q.eq("state", "launched"))
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    for (const companyId of new Set(page.page.map((c) => c.companyId))) await ctx.scheduler.runAfter(0, internal.marketingReviews.readCompany, { companyId });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.marketingReviews.readSweep, { cursor: page.continueCursor });
    return null;
  },
});

export const readCompany = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company || !agentState(company).ok) return null;
    if (!(await switchedOn(ctx, company._id, "marketing.read_results"))) return null;
    return queueReads(ctx, company, {});
  },
});

/** A review of one campaign now, on request. Too early to judge says so and stores nothing. */
export const reviewNow = managerMutation({
  fullPlan: true,
  args: { campaignId: v.id("marketingCampaigns") },
  handler: async (ctx, args) => {
    requireAgent(ctx.company);
    const campaign = await owned(ctx, args.campaignId);
    if (campaign.state !== "launched") throw userError("Only a launched campaign is reviewed.");
    const now = Date.now();
    return reviewCampaign(ctx, ctx.company, campaign, await factsFor(ctx, ctx.company, now), now);
  },
});

/** A person read the review: they act on it in the ad platform themselves, or set it aside. */
export const decideReview = managerMutation({
  fullPlan: true,
  args: { reviewId: v.id("marketingReviews"), decision: v.union(v.literal("acknowledged"), v.literal("dismissed")) },
  handler: async (ctx, args) => {
    const review = await owned(ctx, args.reviewId);
    if (review.state !== "open") throw userError("This review was already decided.");
    await ctx.db.patch(review._id, { state: args.decision, decidedBy: ctx.member._id, decidedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.review_decided", actor: byMember(ctx), subject: { table: "marketingReviews", id: review._id }, data: { decision: args.decision } });
    return null;
  },
});

/** Sends the question a review suggested to the other agent, as a task its people see. Once. */
export const handOffFromReview = managerMutation({
  fullPlan: true,
  args: { reviewId: v.id("marketingReviews") },
  handler: async (ctx, args) => {
    const review = await owned(ctx, args.reviewId);
    if (!review.suggestedHandoff) throw userError("This review suggests no question for another agent.");
    if (review.handoffId) return review.handoffId;
    const id = await handOffFor(ctx, { campaignId: review.campaignId, ...review.suggestedHandoff, actor: byMember(ctx) });
    await ctx.db.patch(review._id, { handoffId: id });
    return id;
  },
});

/**
 * What past campaigns taught, for the next draft: one line per campaign from its latest judged review. The
 * company's own evidence; drafts label it so.
 */
export async function pastLessons(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<string[]> {
  const rows = (
    await Promise.all(
      (["open", "acknowledged", "dismissed"] as const).map((state) =>
        ctx.db
          .query("marketingReviews")
          .withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", state))
          .order("desc")
          .take(20),
      ),
    )
  )
    .flat()
    .sort((a, b) => b.createdAt - a.createdAt);
  const input: LessonInput[] = [];
  for (const review of rows.slice(0, 30)) {
    const campaign = await ctx.db.get(review.campaignId);
    if (!campaign || campaign.companyId !== companyId) continue;
    const version = await versionOf(ctx, campaign, campaign.approvedVersionId);
    input.push({ campaign: campaign.name, channel: campaign.channel, offer: version?.stages.offer.kind, verdict: review.verdict, week: review.week, spendCents: review.metrics.spendCents, booked: review.metrics.booked, qualified: review.metrics.qualified });
  }
  return lessons(input);
}
