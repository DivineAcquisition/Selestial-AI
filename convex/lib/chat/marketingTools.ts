/**
 * Marketing in Chat. Thin: each tool calls the same functions Marketing's screens use, as the member chatting.
 *
 * Chat can read campaigns and results, start a campaign from the company's records, ask Marketing to draft one
 * (the person approves the credit cost first), plan a month of posts, and hand a question to another agent.
 * Chat never approves a campaign, records a launch, publishes, posts or changes a budget: approval is a person's
 * decision on the campaign itself, and launching happens in Meta or Google, by the Owner.
 */
import type { Id } from "../../_generated/dataModel";
import { authorityFor } from "../authority";
import { pricing } from "../billing/access";
import { capacityAhead, opportunities, ratingOf, recentJobs } from "../marketing/opportunities";
import { measure, readFunnel } from "../marketing/funnel";
import { ownedCampaign, problemsFor, versionOf, writableStages } from "../marketing/campaigns";
import { servicesOf } from "../marketing/records";
import { startCampaignDraft, startContentPlan } from "../marketing/runs";
import { CAMPAIGN_STATE_WORDS, CHANNEL_WORDS, CHANNELS, CONTENT_CHANNELS, GOAL_WORDS, GOALS, HANDOFF_AGENTS, SERVICE_KINDS, STAGE_WORDS, STAGES, type Channel, type ContentChannel, type Goal, type HandoffAgent, type ServiceKind, type Stage } from "../marketing/spec";
import { createCampaignFor, handOffFor } from "../marketing/workspace";
import { stableHash, type Field } from "./fields";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

const ID = (description: string): Field => ({ type: "string", description, max: 64 });
const refused = (why: string): Outcome => ({ status: "refused", why });
const say = (error: unknown, fallback: string) => (error as { data?: { message?: string } }).data?.message ?? fallback;
const campaignLink = (id: string) => ({ href: `/app/agents/marketing/campaigns/${id}`, label: "Open the campaign" });
const dollars = (cents: number | null) => (cents === null ? null : `$${(cents / 100).toFixed(2)}`);
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined => (typeof value === "string" && (values as readonly string[]).includes(value) ? (value as T) : undefined);

async function agentMay(ctx: ToolCtx, action: string): Promise<Outcome | null> {
  const authority = await authorityFor(ctx, ctx.company._id, action);
  if (authority.kind === "paused") return refused("Marketing is paused, so it cannot do this now. You can still edit campaigns yourself.");
  if (authority.kind === "unavailable") return refused(authority.why);
  if (authority.kind !== "level" || authority.level === "off") return refused("Marketing is not allowed to do this (the permission is off in Agent permissions).");
  return null;
}

async function campaignFrom(ctx: ToolCtx, value: unknown) {
  const id = typeof value === "string" ? ctx.db.normalizeId("marketingCampaigns", value) : null;
  if (!id) return null;
  try {
    return await ownedCampaign({ ...ctx, companyId: ctx.company._id }, id);
  } catch {
    return null;
  }
}

function credits(): { ok: true; credits: number } | { ok: false; message: string } {
  const price = pricing("campaign_generation", 1);
  return price.ok ? { ok: true, credits: price.credits } : { ok: false, message: price.message };
}

export const MARKETING_TOOLS: ChatTool[] = [
  {
    name: "marketing_overview",
    label: "Reading Marketing",
    description: "Marketing's campaigns by status, and opportunity cards from the company's own records (schedule room, recurring share, top service, busiest ZIPs, rating), each with the evidence it rests on. Where records are too thin, it says what is missing instead of guessing.",
    kind: "read",
    minimumRole: "office",
    specialist: "marketing",
    input: { type: "object", properties: {} },
    run: async (ctx) => {
      const now = Date.now();
      const rows = await ctx.db.query("marketingCampaigns").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.company._id)).order("desc").take(50);
      const [services, capacity, jobs, rating, ready] = await Promise.all([
        servicesOf(ctx, ctx.company._id),
        capacityAhead(ctx, ctx.company, now).catch(() => null),
        recentJobs(ctx, ctx.company, now),
        ratingOf(ctx, ctx.company),
        ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", "ready")).take(500),
      ]);
      const cards = opportunities({ capacity, jobs, services, rating, readyCleaners: ready.length });
      return {
        status: "done",
        summary: `${rows.filter((r) => r.state !== "archived").length} campaigns, ${cards.length} opportunit${cards.length === 1 ? "y" : "ies"}`,
        data: {
          campaigns: rows.filter((r) => r.state !== "archived").slice(0, 20).map((r) => ({ campaignId: r._id, name: r.name, status: CAMPAIGN_STATE_WORDS[r.state], channel: r.channel ? CHANNEL_WORDS[r.channel] : null, trackingCode: r.trackingCode })),
          opportunities: cards.map((c) => ({ title: c.title, why: c.why, evidence: c.evidence.map((e) => `${e.statement} (${e.basis})`), startsWith: c.start, handOff: c.handOff ?? null })),
          completedVisitsLast90Days: jobs.completed,
          note: "Opportunities rest on the company's records only. Selestial's own experience is not this company's evidence.",
        },
        link: { href: "/app/agents/marketing", label: "Open Marketing" },
      };
    },
  },
  {
    name: "marketing_campaign",
    label: "Reading a campaign",
    description: "One Marketing campaign: its status (Selestial's and, separately, what the ad platform last reported), its seven stages as they stand, what blocks approval, and its results if launched.",
    kind: "read",
    minimumRole: "office",
    specialist: "marketing",
    input: { type: "object", properties: { campaignId: ID("The campaign's id, from marketing_overview.") } },
    run: async (ctx, args) => {
      const campaign = await campaignFrom(ctx, args.campaignId);
      if (!campaign) return refused("No campaign with that id in this company.");
      const version = await versionOf(ctx, campaign, campaign.currentVersionId);
      const problems = version ? await problemsFor(ctx, ctx.company, version.stages) : [];
      const results = campaign.launch ? measure({ ...(await readFunnel(ctx, ctx.company._id, campaign._id)), launchedAt: campaign.launch.at, now: Date.now() }) : null;
      return {
        status: "done",
        summary: `${campaign.name}: ${CAMPAIGN_STATE_WORDS[campaign.state]}`,
        data: {
          name: campaign.name,
          status: CAMPAIGN_STATE_WORDS[campaign.state],
          platformStatus: { status: campaign.platform.status, source: campaign.platform.source, checkedAt: campaign.platform.checkedAt ?? null },
          trackingCode: campaign.trackingCode,
          version: version ? { number: version.number, state: version.state, stages: version.stages, writtenBy: Object.fromEntries(STAGES.map((s) => [s, version.marks[s].state])) } : null,
          blocksApproval: problems.filter((p) => p.level === "block").map((p) => `${STAGE_WORDS[p.stage].label}: ${p.words}`),
          warnings: problems.filter((p) => p.level === "warn").map((p) => `${STAGE_WORDS[p.stage].label}: ${p.words}`),
          results: results ? { reported: results.reported, matched: results.matched, costPerBookedJob: dollars(results.costPerBookedCents), costPerQualifiedLead: dollars(results.costPerQualifiedCents), judged: results.readiness.judged, why: results.readiness.why, notes: results.notes } : null,
        },
        link: campaignLink(campaign._id),
      };
    },
  },
  {
    name: "start_marketing_campaign",
    label: "Starting a campaign",
    description: "Start a Marketing campaign draft from the company's records (services, service area, booking page, setup). Free: nothing is written by AI and nothing is published. The company chooses the goal; ask if the person hasn't said it.",
    kind: "draft",
    minimumRole: "manager",
    specialist: "marketing",
    input: {
      type: "object",
      properties: {
        goal: { type: "string", enum: [...GOALS] },
        channel: { type: "string", enum: [...CHANNELS], optional: true },
        serviceKind: { type: "string", enum: [...SERVICE_KINDS], optional: true },
        name: { type: "string", max: 120, optional: true },
      },
    },
    run: async (ctx, args) => {
      try {
        const id = await createCampaignFor({ ...ctx, companyId: ctx.company._id }, { goal: oneOf<Goal>(GOALS, args.goal), channel: oneOf<Channel>(CHANNELS, args.channel), serviceKind: oneOf<ServiceKind>(SERVICE_KINDS, args.serviceKind), name: typeof args.name === "string" ? args.name : undefined });
        return { status: "proposed", summary: "Campaign started from your records. Nothing was written by AI or published.", data: { campaignId: id, goal: args.goal ? GOAL_WORDS[args.goal as Goal] : null }, link: campaignLink(id) };
      } catch (error) {
        return refused(say(error, "The campaign could not be started."));
      }
    },
  },
  {
    name: "draft_marketing_campaign",
    label: "Marketing is drafting a campaign",
    description: "Ask Marketing to draft a campaign's audience, offer, message and ads from the company's records. It never overwrites a stage a person wrote, makes no claim the company hasn't confirmed, and saves a new version for review. It costs AI credits; the person approves first. Nothing is launched.",
    kind: "write",
    minimumRole: "manager",
    specialist: "marketing",
    confirm: true,
    input: {
      type: "object",
      properties: {
        campaignId: ID("The campaign's id."),
        request: { type: "string", max: 1000, optional: true, description: "What the person asked for, in their words." },
        stages: { type: "array", items: { type: "string", enum: STAGES.filter((s) => s !== "review") }, maxItems: 6, optional: true, description: "Only these stages. Leave out for every stage a person hasn't written." },
      },
    },
    preview: async (ctx, args) => {
      const blocked = await agentMay(ctx, "marketing.draft_campaign");
      if (blocked) return blocked;
      const campaign = await campaignFrom(ctx, args.campaignId);
      if (!campaign) return refused("No campaign with that id in this company.");
      const version = await versionOf(ctx, campaign, campaign.currentVersionId);
      if (!version) return refused("This campaign has no version to draft.");
      const only = Array.isArray(args.stages) ? (args.stages.filter((s) => (STAGES as readonly string[]).includes(String(s))) as Stage[]) : undefined;
      const writable = writableStages(version.marks, only);
      if (!writable.length) return refused("Every stage asked for was written by a person; Marketing never overwrites those.");
      const price = credits();
      if (!price.ok) return refused(price.message);
      return {
        status: "needs_approval",
        preview: {
          summary: `Draft "${campaign.name}" (${writable.length} stage${writable.length === 1 ? "" : "s"})`,
          lines: [`Writes: ${writable.map((s) => STAGE_WORDS[s].label).join(", ")}.`, `Keeps as written: ${STAGES.filter((s) => s !== "review" && !writable.includes(s)).map((s) => STAGE_WORDS[s].label).join(", ") || "nothing"}.`, `Costs ${price.credits} AI credit${price.credits === 1 ? "" : "s"}. Not charged if it fails or writes nothing usable.`, "Saves a new version for you to review. Nothing is launched or published."],
          bindsTo: stableHash({ campaign: campaign._id, version: version._id, revision: version.revision, writable, credits: price.credits }),
        },
      };
    },
    run: async (ctx, args) => {
      const campaign = await campaignFrom(ctx, args.campaignId);
      if (!campaign) return refused("No campaign with that id in this company.");
      try {
        const only = Array.isArray(args.stages) ? (args.stages.filter((s) => (STAGES as readonly string[]).includes(String(s))) as Stage[]) : undefined;
        const started = await startCampaignDraft(ctx, { company: ctx.company, member: ctx.member, actor: { kind: "member", memberId: ctx.member._id }, campaign, request: typeof args.request === "string" ? args.request : undefined, only, origin: "chat", conversationId: ctx.conversationId });
        if (started.state === "blocked") return refused(started.message ?? "The draft could not start.");
        return { status: "done", summary: started.repeated ? "Marketing is already drafting this campaign" : "Marketing started drafting", data: { runId: started.runId, state: "queued", note: "It runs in the background; this conversation hears when the new version is ready." }, link: campaignLink(campaign._id) };
      } catch (error) {
        return refused(say(error, "The draft could not start."));
      }
    },
  },
  {
    name: "plan_marketing_content",
    label: "Marketing is planning posts",
    description: "Ask Marketing to plan a month of organic posts (Facebook, Instagram, Google Business Profile, Nextdoor, TikTok, LinkedIn) as drafts to edit and approve. Selestial never posts: the person posts each one. Costs AI credits; the person approves first.",
    kind: "write",
    minimumRole: "manager",
    specialist: "marketing",
    confirm: true,
    input: {
      type: "object",
      properties: {
        month: { type: "string", max: 7, description: "YYYY-MM: this month or one of the next two." },
        channels: { type: "array", items: { type: "string", enum: [...CONTENT_CHANNELS] }, maxItems: 6 },
        postsPerWeek: { type: "number", integer: true, min: 1, max: 7 },
        request: { type: "string", max: 1000, optional: true },
      },
    },
    preview: async (ctx, args) => {
      const blocked = await agentMay(ctx, "marketing.draft_content_plan");
      if (blocked) return blocked;
      const price = credits();
      if (!price.ok) return refused(price.message);
      const channels = (Array.isArray(args.channels) ? args.channels : []).map(String);
      return {
        status: "needs_approval",
        preview: {
          summary: `Plan ${args.postsPerWeek} post${args.postsPerWeek === 1 ? "" : "s"} a week for ${String(args.month)}`,
          lines: [`On: ${channels.join(", ")}.`, `Costs ${price.credits} AI credit${price.credits === 1 ? "" : "s"}. Not charged if it fails.`, "Saves draft posts for you to edit and approve. Selestial never posts."],
          bindsTo: stableHash({ month: args.month, channels, postsPerWeek: args.postsPerWeek, credits: price.credits }),
        },
      };
    },
    run: async (ctx, args) => {
      try {
        const started = await startContentPlan(ctx, { company: ctx.company, member: ctx.member, actor: { kind: "member", memberId: ctx.member._id }, month: String(args.month), channels: (Array.isArray(args.channels) ? args.channels : []).map((c) => oneOf<ContentChannel>(CONTENT_CHANNELS, c)).filter((c): c is ContentChannel => c !== undefined), postsPerWeek: Number(args.postsPerWeek), request: typeof args.request === "string" ? args.request : undefined, origin: "chat", conversationId: ctx.conversationId });
        if (started.state === "blocked") return refused(started.message ?? "The plan could not start.");
        return { status: "done", summary: started.repeated ? "Marketing is already planning posts" : "Marketing started planning posts", data: { runId: started.runId, state: "queued" }, link: { href: `/app/agents/marketing/content-creative?view=plan&month=${String(args.month)}`, label: "Open the content plan" } };
      } catch (error) {
        return refused(say(error, "The plan could not start."));
      }
    },
  },
  {
    name: "marketing_results",
    label: "Reading campaign results",
    description: "Results for launched campaigns: what the ad platform (or a person) reported, kept apart from what Selestial's own records matched by tracking code (visits, inquiries, qualified, booked, completed, revenue), with cost per booked job and per qualified lead. Says when it is too early to judge.",
    kind: "read",
    minimumRole: "office",
    specialist: "marketing",
    input: { type: "object", properties: {} },
    run: async (ctx) => {
      const rows = (await ctx.db.query("marketingCampaigns").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.company._id)).order("desc").take(100)).filter((r) => r.launch).slice(0, 10);
      const out = [];
      for (const row of rows) {
        const m = measure({ ...(await readFunnel(ctx, ctx.company._id, row._id as Id<"marketingCampaigns">)), launchedAt: row.launch!.at, now: Date.now() });
        out.push({ campaignId: row._id, name: row.name, status: CAMPAIGN_STATE_WORDS[row.state], reported: m.reported, matched: m.matched, costPerBookedJob: dollars(m.costPerBookedCents), costPerQualifiedLead: dollars(m.costPerQualifiedCents), judged: m.readiness.judged, why: m.readiness.why, notes: m.notes });
      }
      return { status: "done", summary: out.length ? `Results for ${out.length} launched campaign${out.length === 1 ? "" : "s"}` : "No launched campaigns yet", data: { campaigns: out, note: "Reported and matched figures are never added together." }, link: { href: "/app/agents/marketing/results", label: "Open Results" } };
    },
  },
  {
    name: "marketing_hand_off",
    label: "Handing a question to another agent",
    description: "Hand a question from Marketing to Sales, Dispatch, Retention, Quality, Customer Care or Recruiter, as a task in their queue with the evidence. For example: the schedule is full, so Recruiter should consider hiring.",
    kind: "write",
    minimumRole: "manager",
    specialist: "marketing",
    input: {
      type: "object",
      properties: {
        to: { type: "string", enum: [...HANDOFF_AGENTS] },
        request: { type: "string", max: 500 },
        evidence: { type: "array", items: { type: "string", max: 300 }, maxItems: 5, optional: true },
        campaignId: { ...ID("The campaign it is about, if any."), optional: true },
      },
    },
    run: async (ctx, args) => {
      const blocked = await agentMay(ctx, "marketing.hand_off");
      if (blocked) return blocked;
      const to = oneOf<HandoffAgent>(HANDOFF_AGENTS, args.to);
      if (!to) return refused("Choose who to hand it to.");
      const campaign = args.campaignId ? await campaignFrom(ctx, args.campaignId) : null;
      if (args.campaignId && !campaign) return refused("No campaign with that id in this company.");
      try {
        const id = await handOffFor({ ...ctx, companyId: ctx.company._id }, { ...(campaign ? { campaignId: campaign._id } : {}), to, request: String(args.request ?? ""), evidence: (Array.isArray(args.evidence) ? args.evidence : []).map(String), actor: { kind: "member", memberId: ctx.member._id } });
        return { status: "done", summary: `Handed to ${to}`, data: { handoffId: id } };
      } catch (error) {
        return refused(say(error, "The handoff could not be made."));
      }
    },
  },
];
