/**
 * Marketing in Chat. Thin: each tool calls the same functions Marketing's screens use, as the member chatting.
 *
 * Chat can read campaigns and results, start a campaign from the company's records, ask Marketing to draft one
 * (the person approves the credit cost first), plan a month of posts, and hand a question to another agent.
 * Chat can also ask Marketing to publish an approved post or to create, turn on, pause or re-budget a campaign it runs,
 * through the same path as Marketing's own steps (lib/marketing/execution.ts `prepareStep`, as the agent): Agent
 * Controls decide whether it waits for Approvals, spending needs the Owner's ad-spend authorization, and Chat never
 * approves anything itself. Approving creative in a campaign never authorizes spend.
 */
import type { Id } from "../../_generated/dataModel";
import { authorityFor, pausedWords } from "../authority";
import type { Actor } from "../events";
import { rank } from "../permissionCatalog";
import { pricing } from "../billing/access";
import { learned } from "../creative/learn";
import { capacityAhead, opportunities, ratingOf, recentJobs } from "../marketing/opportunities";
import { measure, readFunnel } from "../marketing/funnel";
import { ownedCampaign, problemsFor, versionOf, writableStages } from "../marketing/campaigns";
import { activeAuthorization, campaignFacts, capacityFor, checkStep, levelWords, numbersOf, permissionFor, prepareStep, SPENDS, stampOf, type Step, type StepInput } from "../marketing/execution";
import { diagnose, NOT_AVAILABLE, percent } from "../marketing/metrics";
import { PUBLISH_TARGETS, type MarketingActionKind, type PublishTarget } from "../marketing/schema";
import { servicesOf } from "../marketing/records";
import { startCampaignDraft, startContentPlan } from "../marketing/runs";
import { CAMPAIGN_STATE_WORDS, CHANNEL_WORDS, CHANNELS, CONTENT_CHANNELS, GOAL_WORDS, GOALS, HANDOFF_AGENTS, SERVICE_KINDS, STAGE_WORDS, STAGES, type Channel, type ContentChannel, type Goal, type HandoffAgent, type ServiceKind, type Stage } from "../marketing/spec";
import { createCampaignFor, handOffFor } from "../marketing/workspace";
import { reviseLaunch, sendLaunch, stopLaunch } from "../../marketingLaunches";
import { dayIn, channelsOf, plannedInstructions, readinessOf, startLaunch, wholeProblems, type Launch } from "../marketing/launches";
import { channelName, PLATFORM_NAME } from "../marketing/instructions";
import { dayCount, dayWords, planned, usd } from "../marketing/launchPlan";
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
  if (authority.kind === "paused" && authority.by) return refused(`${pausedWords("Marketing", authority.by)} ${authority.by === "run" ? "Ask Marketing in its own chat, or edit" : "You can still edit"} campaigns yourself.`);
  if (authority.kind === "paused") return refused("Marketing is paused, so it cannot do this now. The Owner can turn it back on with resume_agent.");
  if (authority.kind === "unavailable") return refused(authority.why);
  if (authority.kind !== "level" || authority.level === "off") return refused(`Marketing is not allowed to do this: the permission is off (${action}). The Owner can change it with set_agent_permission.`);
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

// ── External steps: the same path as the agent's own (lib/marketing/execution.ts) ─────────────────

const TARGET_WORDS: Record<PublishTarget, string> = { facebook: "Facebook Page", instagram: "Instagram", google_business: "Google Business Profile" };
const STEP_WORDS: Record<MarketingActionKind, string> = { publish_post: "Publish a post", create_paused: "Create it in Google Ads, paused", activate: "Turn it on", resume: "Turn it back on", pause: "Pause it", adjust_budget: "Change its daily budget" };
const money = (cents: number | null | undefined) => (cents === null || cents === undefined ? NOT_AVAILABLE : `$${(cents / 100).toFixed(2)}`);
const MARKETING: Actor = { kind: "agent", agent: "marketing" };
type Asked = { ok: true; input: StepInput } | { ok: false; why: string };

function postStep(ctx: ToolCtx, args: Record<string, unknown>): Asked {
  const itemId = typeof args.itemId === "string" ? ctx.db.normalizeId("marketingContentItems", args.itemId) : null;
  if (!itemId) return { ok: false, why: "No post with that id in this company." };
  const targets = (Array.isArray(args.targets) ? args.targets : []).map((t) => oneOf<PublishTarget>(PUBLISH_TARGETS, t)).filter((t): t is PublishTarget => t !== undefined);
  if (!targets.length) return { ok: false, why: "Choose where to publish it." };
  let scheduledFor: number | undefined;
  if (typeof args.scheduledFor === "string" && args.scheduledFor) {
    scheduledFor = Date.parse(args.scheduledFor);
    if (!Number.isFinite(scheduledFor)) return { ok: false, why: "That time isn't a date and time Selestial can read." };
  }
  return { ok: true, input: { companyId: ctx.company._id, kind: "publish_post", contentItemId: itemId, targets: [...new Set(targets)], scheduledFor, reason: "Asked in Chat by someone on your team.", by: MARKETING } };
}

async function campaignStepOf(ctx: ToolCtx, args: Record<string, unknown>): Promise<Asked & { name?: string }> {
  const campaign = await campaignFrom(ctx, args.campaignId);
  if (!campaign) return { ok: false, why: "No campaign with that id in this company." };
  const kind = oneOf<MarketingActionKind>(["create_paused", "activate", "resume", "adjust_budget", "pause"], args.step);
  if (!kind) return { ok: false, why: "Choose the step." };
  if (kind !== "pause" && ctx.role !== "owner") return { ok: false, why: "Only the Owner can ask for this. Anyone who manages Marketing can pause a campaign." };
  const dailyCents = kind === "adjust_budget" ? Math.round(Number(args.dailyDollars) * 100) : undefined;
  if (kind === "adjust_budget" && !(dailyCents! > 0)) return { ok: false, why: "Give the new daily budget in dollars." };
  const reason = typeof args.reason === "string" && args.reason.trim() ? args.reason.trim() : "Asked in Chat by someone on your team.";
  return { ok: true, name: campaign.name, input: { companyId: ctx.company._id, kind, campaignId: campaign._id, dailyCents, reason, by: MARKETING } };
}

async function previewStep(ctx: ToolCtx, input: StepInput, summary: string): Promise<Outcome> {
  const permission = permissionFor(input.kind, input.scheduledFor, Date.now());
  const authority = await authorityFor(ctx, ctx.company._id, permission);
  if (authority.kind === "paused" && input.kind !== "pause") return refused("Marketing is paused, so it cannot do this now. The Owner can turn it back on with resume_agent.");
  if (authority.kind === "unavailable") return refused(authority.why);
  if (authority.kind === "level" && authority.level === "off") return refused(`This is Off for Marketing (${permission}). The Owner can change it with set_agent_permission.`);
  const checked = await checkStep(ctx, input, Date.now());
  if (!checked.ok) return refused(checked.why);
  const waits = authority.kind !== "level" || rank(authority.level) <= rank("propose");
  const spends = SPENDS.includes(input.kind);
  return {
    status: "needs_approval",
    preview: {
      summary,
      lines: [
        checked.summary,
        checked.authorizes,
        waits ? `Agent Controls say Ask me first, so this goes to Approvals${spends || input.kind === "create_paused" ? " for the Owner" : ""}. Nothing happens until it is approved.` : `Agent Controls are set to ${levelWords(authority.kind === "level" ? authority.level : "propose")}, so it goes ahead once you confirm${spends ? " (within Marketing's money limits; above them it goes to Approvals)" : ""}.`,
        "Selestial says it happened only once the platform confirms it.",
      ],
      bindsTo: stableHash({ kind: input.kind, stamp: stampOf(input.kind, checked), targets: checked.targets ?? null, daily: checked.dailyCents ?? null, scheduledFor: input.scheduledFor ?? null, waits }),
    },
  };
}

async function runStep(ctx: ToolCtx, input: StepInput): Promise<Outcome> {
  const prepared = await prepareStep(ctx, input);
  if (!prepared.ok) return refused(prepared.why);
  const words: Partial<Record<Step["state"], string>> = { awaiting_approval: "Sent to Approvals. Nothing happens until it is approved.", scheduled: "Scheduled. It publishes at that time if it still checks out then.", queued: "Started. Selestial says it happened only once the platform confirms it.", running: "Under way.", done: "Already done." };
  return { status: prepared.state === "awaiting_approval" ? "proposed" : "done", summary: words[prepared.state] ?? `Step is ${prepared.state}.`, data: { actionId: prepared.actionId, state: prepared.state, repeated: prepared.existing }, link: input.campaignId ? { href: `/app/agents/marketing/campaigns/${input.campaignId}?stage=launch`, label: "Open the Launch page" } : { href: "/app/agents/marketing/content-creative?view=publishing", label: "Open publishing" } };
}

// ── Launching ads: the same draft the screens use (lib/marketing/launches.ts) ────────────────────

const launchPath = (id: string, step = "plan") => ({ href: `/app/agents/marketing/launch/${id}?step=${step}`, label: step === "review" ? "Review the ads" : "Open the plan" });
/** The launch named, else the newest one still open. Another company's is simply not found. */
async function launchFrom(ctx: ToolCtx, value: unknown): Promise<Launch | null> {
  const id = typeof value === "string" && value ? ctx.db.normalizeId("marketingLaunches", value) : null;
  const row = id ? await ctx.db.get(id) : typeof value === "string" && value ? null : await ctx.db.query("marketingLaunches").withIndex("by_company_state", (q) => q.eq("companyId", ctx.company._id).eq("state", "open")).order("desc").first();
  return row && row.companyId === ctx.company._id ? row : null;
}
/** The plan as Chat says it: the same figures and checks the screen shows. */
async function planData(ctx: ToolCtx, launch: Launch) {
  const { channels } = await plannedInstructions(ctx, launch);
  const days = dayCount(launch.brief.startOn, launch.brief.endOn);
  const plan = planned(channels.map((c) => ({ channel: c.channel, dailyCents: c.version.stages.channel.dailyBudgetCents ?? 0 })), days);
  const rows = [];
  for (const told of channels) {
    const ready = await readinessOf(ctx, ctx.company, launch, told);
    const s = told.version.stages;
    const ex = told.campaign.execution;
    rows.push({ channel: channelName(told.channel), perDay: usd(s.channel.dailyBudgetCents ?? 0), total: usd((s.channel.dailyBudgetCents ?? 0) * days), area: s.audience.cities.length ? s.audience.cities : `${s.audience.postalCodes.length} ZIP codes you serve`, headline: s.creative.headlines[0] ?? "", stands: !ex ? "Nothing made yet" : ex.state === "active" ? (ex.pauseWantedAt ? `Pause asked for, not confirmed by ${PLATFORM_NAME[ex.platform]}` : `On. ${ex.observed?.words ?? "Not seen yet."}`) : ex.state === "paused" ? "Made, paused" : ex.state, needs: ready.checks.filter((c) => c.state === "blocked").map((c) => c.words), notKnown: ready.checks.filter((c) => c.state === "unknown").map((c) => c.words) });
  }
  return { launchId: launch._id, name: launch.name, goal: launch.brief.capacityGoal ? `${launch.brief.capacityGoal} new clients: a goal, not a promise` : null, dates: `${dayWords(launch.brief.startOn)} to ${dayWords(launch.brief.endOn)}`, days, perDayTogether: usd(plan.dailyCents), plannedTotal: usd(plan.totalCents), peopleGoTo: launch.brief.destination.label, leadsGoTo: "Sales", why: launch.recommendation.why, assumed: launch.brief.notes, questions: launch.brief.questions.map((q) => ({ ask: q.words, choices: q.options.map((o) => o.label) })), problems: await wholeProblems(ctx, ctx.company, launch, channels), channels: rows, note: "Planned amounts are daily averages unless the plan says maximum. Nothing runs until the Owner approves the ads and then authorizes the spending on the launch page. Never promise bookings." };
}

const LAUNCH_TOOLS: ChatTool[] = [
  {
    name: "prepare_ad_launch",
    label: "Planning the ads",
    description: "Plan ads from what the person asked for, in their own words: the work, the money, how long, where. It reads the company's services, prices, service area, pages and photos, recommends Google Search, Facebook and Instagram, or both, and saves one draft with the combined budget split between them. Free. Nothing is made in an ad account and nothing is spent. Pass the person's words unchanged. If the answer has questions, ask the first one. Use this for any request to run, set up or launch ads.",
    kind: "draft",
    minimumRole: "manager",
    specialist: "marketing",
    input: { type: "object", properties: { request: { type: "string", max: 1000, description: "What the person asked for, word for word." } } },
    run: async (ctx, args) => {
      try {
        const id = await startLaunch({ ...ctx, companyId: ctx.company._id }, { request: String(args.request ?? ""), origin: "chat" });
        const data = await planData(ctx, (await ctx.db.get(id))!);
        return { status: "proposed", summary: `Planned: ${data.plannedTotal} over ${data.days} days on ${data.channels.map((c) => c.channel).join(" and ")}`, data, link: launchPath(id) };
      } catch (error) {
        return refused(say(error, "The ads could not be planned."));
      }
    },
  },
  {
    name: "revise_ad_launch",
    label: "Changing the plan",
    description: "Change a planned launch in the person's words: \"only target Towson\", \"use our office photo\", \"remove the discount\", \"Google only\", \"change the total to $250\", \"start Monday\". Changes only what they said and keeps words a person wrote. A changed plan needs the Owner's approval again. Ads that already ran can't be changed here.",
    kind: "draft",
    minimumRole: "manager",
    specialist: "marketing",
    input: { type: "object", properties: { launchId: { ...ID("The launch, from prepare_ad_launch. The newest open one when left out."), optional: true }, change: { type: "string", max: 1000, description: "What to change, word for word." } } },
    run: async (ctx, args) => {
      const launch = await launchFrom(ctx, args.launchId);
      if (!launch) return refused("There is no open launch to change. Plan one first.");
      try {
        const out = await reviseLaunch({ ...ctx, companyId: ctx.company._id }, launch, String(args.change ?? ""));
        return { status: "proposed", summary: out.changes.length ? `Changed: ${out.changes.map((c) => c.label.toLowerCase()).slice(0, 4).join(", ")}` : "Nothing needed changing", data: { changes: out.changes.map((c) => ({ what: c.label, channel: c.channel ? channelName(c.channel) : null, before: c.before, after: c.after })), plan: await planData(ctx, (await ctx.db.get(launch._id))!) }, link: launchPath(launch._id) };
      } catch (error) {
        return refused(say(error, "That change could not be made."));
      }
    },
  },
  {
    name: "ad_launch_status",
    label: "Checking the ads",
    description: "A launch as it stands: the plan, what each ad platform was last seen doing, what it still needs, and what isn't known. An ad is only said to be showing when the platform reported that people saw it.",
    kind: "read",
    minimumRole: "office",
    specialist: "marketing",
    input: { type: "object", properties: { launchId: { ...ID("The launch. The newest open one when left out."), optional: true } } },
    run: async (ctx, args) => {
      const launch = await launchFrom(ctx, args.launchId);
      if (!launch) return refused("There is no open launch.");
      const today = dayIn(Date.now(), ctx.company.timezone);
      return { status: "done", summary: `${launch.name}${launch.brief.endOn < today ? ", past its last day" : ""}`, data: { ...(await planData(ctx, launch)), approved: launch.approval?.version === launch.version, authorized: launch.authorization ? launch.authorization.summary : null, needsDecision: launch.attention?.words ?? null }, link: launchPath(launch._id, launch.authorization ? "live" : "plan") };
    },
  },
  {
    name: "send_ad_launch_to_owner",
    label: "Sending it to the Owner",
    description: "Put a planned launch in front of the Owner, with a link straight to its review page. It approves nothing and allows no spending.",
    kind: "write",
    minimumRole: "manager",
    specialist: "marketing",
    input: { type: "object", properties: { launchId: { ...ID("The launch. The newest open one when left out."), optional: true } } },
    run: async (ctx, args) => {
      const launch = await launchFrom(ctx, args.launchId);
      if (!launch) return refused("There is no open launch to send.");
      try {
        await sendLaunch({ ...ctx, companyId: ctx.company._id }, launch);
        return { status: "done", summary: "Sent to the Owner to review", data: { launchId: launch._id, note: "The Owner approves and authorizes on the launch page. Nothing runs until then." }, link: launchPath(launch._id, "review") };
      } catch (error) {
        return refused(say(error, "It could not be sent."));
      }
    },
  },
  {
    name: "stop_ad_launch",
    label: "Stopping the ads",
    description: "Stop advertising for one launch: its permission to spend ends at once, anything waiting to start is cancelled, and each ad is paused. Say it is stopped only when the status says each platform confirmed the pause. Turning it back on is the Owner's, on the launch page.",
    kind: "write",
    minimumRole: "manager",
    specialist: "marketing",
    confirm: true,
    input: { type: "object", properties: { launchId: { ...ID("The launch. The newest open one when left out."), optional: true } } },
    preview: async (ctx, args) => {
      const launch = await launchFrom(ctx, args.launchId);
      if (!launch) return refused("There is no open launch to stop.");
      const on = (await channelsOf(ctx, launch)).filter((c) => c.campaign.execution?.state === "active").map((c) => channelName(c.channel));
      return { status: "needs_approval", preview: { summary: `Stop advertising: ${launch.name}`, lines: [on.length ? `Pauses ${on.join(" and ")}.` : "No ad is on now. Anything waiting to start is cancelled.", "Its permission to spend ends at once. Only the Owner can give a new one."], bindsTo: stableHash({ launch: launch._id, on, authorization: launch.authorization?.at ?? null }) } };
    },
    run: async (ctx, args) => {
      const launch = await launchFrom(ctx, args.launchId);
      if (!launch) return refused("There is no open launch to stop.");
      const out = await stopLaunch(ctx, launch, { kind: "member", memberId: ctx.member._id }, "Stop advertising, asked for in Chat.");
      await ctx.db.patch(launch._id, { stoppedAt: Date.now(), updatedAt: Date.now() });
      return { status: "done", summary: out.paused ? "Pausing. Not confirmed yet" : "Nothing was on. Nothing can start", data: { pausesAsked: out.paused, cancelled: out.cancelled, note: "Each pause is confirmed by the ad platform. Check ad_launch_status before saying it has stopped." }, link: launchPath(launch._id, "live") };
    },
  },
];

export const MARKETING_TOOLS: ChatTool[] = [
  ...LAUNCH_TOOLS,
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
    description: "Ask Marketing to plan a month of organic posts (Facebook, Instagram, Google Business Profile, Nextdoor, TikTok, LinkedIn) as drafts to edit and approve. Nothing is published by planning: an approved post is published only through publish_marketing_post or the Content page, under Agent Controls. Costs AI credits; the person approves first.",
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
          lines: [`On: ${channels.join(", ")}.`, `Costs ${price.credits} AI credit${price.credits === 1 ? "" : "s"}. Not charged if it fails.`, "Saves draft posts for you to edit and approve. Nothing is published by planning."],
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
    description: "Results for launched campaigns: what the ad platform (or a person) reported, kept apart from what Selestial's own records matched by tracking code (visits, inquiries, qualified, booked, completed, revenue), with cost per booked job and per qualified lead. Also how each finished ad did by its own code, and one change worth testing next. Says when it is too early to judge.",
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
      // Finished ads from Creative Studio, each on its own, and the one thing worth changing next (lib/creative/learn.ts).
      const creative = await learned(ctx, ctx.company, 28, Date.now());
      const ads = creative.rows.slice(0, 20).map((row) => ({ title: row.title, code: row.code, tracked: row.attribution === "tracked", spend: dollars(row.spendCents), leads: row.leads, booked: row.booked, costPerBooking: dollars(row.costPerBookingCents), judged: row.judged, words: row.words }));
      const nextAd = creative.next ? { ad: creative.next.title, change: creative.next.change, from: creative.next.from, to: creative.next.to, why: creative.next.why, how: "A person starts it under Creative Studio, Create a set. Nothing is made or charged until they approve its price." } : null;
      return { status: "done", summary: out.length ? `Results for ${out.length} launched campaign${out.length === 1 ? "" : "s"}` : "No launched campaigns yet", data: { campaigns: out, ...(ads.length ? { ads, adsFrom: creative.from, adsTo: creative.to, nextAd, nextAdWhy: creative.why } : {}), note: "Reported and matched figures are never added together. An ad that isn't tracked has no known results; that is not the same as none." }, link: { href: "/app/agents/marketing/results", label: "Open Results" } };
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
  {
    name: "marketing_spend_status",
    label: "Reading what a campaign spends",
    description: "For a campaign Selestial runs in Google Ads: whether it is paused or running, its daily budget, the Owner's ad-spend authorization (limits and dates), the change log, cost per lead and per booking (platform-reported and Selestial-confirmed kept apart; unknown figures say Not available), what the numbers point to, and how many more services the schedule can take in cleaner-hours.",
    kind: "read",
    minimumRole: "office",
    specialist: "marketing",
    input: { type: "object", properties: { campaignId: ID("The campaign's id, from marketing_overview.") } },
    run: async (ctx, args) => {
      const campaign = await campaignFrom(ctx, args.campaignId);
      if (!campaign) return refused("No campaign with that id in this company.");
      const now = Date.now();
      const auth = await activeAuthorization(ctx, campaign);
      const facts = await campaignFacts(ctx, campaign, ctx.company, now);
      const capacity = await capacityFor(ctx, ctx.company, now, facts).catch(() => null);
      const numbers = numbersOf(facts);
      const findings = diagnose({ funnel: facts.funnel, capacityServices: capacity?.services ?? null });
      const steps = await ctx.db.query("marketingActions").withIndex("by_campaign", (q) => q.eq("companyId", ctx.company._id).eq("campaignId", campaign._id)).order("desc").take(10);
      return {
        status: "done",
        summary: campaign.execution ? `${campaign.name}: ${campaign.execution.state}${auth ? ", authorized" : ", no ad-spend authorization"}` : `${campaign.name}: not running in an ad account through Selestial`,
        data: {
          execution: campaign.execution ? { state: campaign.execution.state, dailyBudget: money(campaign.execution.dailyCents), pausedBy: campaign.execution.pausedBy ?? null } : null,
          authorization: auth ? { summary: auth.summary, endsAt: new Date(auth.terms.endsAt).toISOString() } : null,
          spend: money(numbers.spendCents),
          leads: { reportedByPlatform: numbers.reportedLeads ?? NOT_AVAILABLE, confirmedBySelestial: numbers.confirmedLeads ?? NOT_AVAILABLE },
          confirmedBookings: numbers.confirmedBookings ?? NOT_AVAILABLE,
          costPerLead: { reported: money(numbers.reported.costPerLeadCents), confirmed: money(numbers.confirmed.costPerLeadCents) },
          costPerBooking: money(numbers.confirmed.costPerBookingCents),
          leadToBooking: percent(numbers.confirmed.leadToBooking),
          findings: findings.map((f) => ({ finding: f.key, says: f.says, handTo: f.handTo ?? null, moreSpendHelps: f.moreSpendHelps })),
          capacity: capacity ? { servicesThatFit: capacity.services, freeCleanerHours: capacity.freeCleanerHours } : NOT_AVAILABLE,
          recentChanges: steps.map((s) => ({ kind: s.kind, state: s.state, previous: s.previous ?? null, next: s.next ?? null, reason: s.reason, result: s.result ?? null })),
          note: "Reported and confirmed figures are never added together. More spend is never the answer to leads that don't book.",
        },
        link: { href: `/app/agents/marketing/campaigns/${campaign._id}?stage=launch`, label: "Open the Launch page" },
      };
    },
  },
  {
    name: "marketing_capacity",
    label: "Checking schedule room",
    description: "How many more services the next two weeks can take, in cleaner-hours: free hours of ready cleaners after booked jobs, divided by the usual crew size times hours per service. Says when there are no ready cleaners to count.",
    kind: "read",
    minimumRole: "office",
    specialist: "marketing",
    input: { type: "object", properties: {} },
    run: async (ctx) => {
      const capacity = await capacityFor(ctx, ctx.company, Date.now(), null).catch(() => null);
      if (!capacity) return { status: "done", summary: "No ready cleaners with availability to count", data: { capacity: NOT_AVAILABLE } };
      return { status: "done", summary: `Room for about ${capacity.services} more service${capacity.services === 1 ? "" : "s"} in the next two weeks`, data: { ...capacity }, link: { href: "/app/agents/marketing", label: "Open Marketing" } };
    },
  },
  {
    name: "publish_marketing_post",
    label: "Asking Marketing to publish a post",
    description: "Ask Marketing to publish an approved post to the company's connected Facebook Page, Instagram account or Google Business Profile, now or at a time. Goes through Agent Controls like any Marketing step: Off refuses, Ask me first sends it to Approvals, and nothing is said to be published until the platform confirms it.",
    kind: "write",
    minimumRole: "manager",
    specialist: "marketing",
    confirm: true,
    input: {
      type: "object",
      properties: {
        itemId: ID("The approved post's id."),
        targets: { type: "array", items: { type: "string", enum: [...PUBLISH_TARGETS] }, maxItems: 3 },
        scheduledFor: { type: "string", max: 40, optional: true, description: "ISO date and time to publish at. Leave out to publish once allowed." },
      },
    },
    preview: async (ctx, args) => {
      const step = postStep(ctx, args);
      if (!step.ok) return refused(step.why);
      return previewStep(ctx, step.input, `Publish to ${step.input.targets!.map((t) => TARGET_WORDS[t]).join(", ")}${step.input.scheduledFor ? ` at ${new Date(step.input.scheduledFor).toISOString()}` : ""}`);
    },
    run: async (ctx, args) => {
      const step = postStep(ctx, args);
      if (!step.ok) return refused(step.why);
      return runStep(ctx, step.input);
    },
  },
  {
    name: "marketing_campaign_step",
    label: "Asking Marketing to change a campaign",
    description: "Ask Marketing to create an approved Google Search campaign in the ad account (paused), turn it on, turn it back on, change its daily budget, or pause it. Goes through Agent Controls: Off refuses and Ask me first sends it to Approvals. Turning on, resuming and budgets also need the Owner's ad-spend authorization for that campaign, and only the Owner approves them. Approving a campaign's creative never authorizes spend.",
    kind: "write",
    minimumRole: "manager",
    specialist: "marketing",
    confirm: true,
    input: {
      type: "object",
      properties: {
        campaignId: ID("The campaign's id."),
        step: { type: "string", enum: ["create_paused", "activate", "resume", "adjust_budget", "pause"] },
        dailyDollars: { type: "number", min: 1, max: 5000, optional: true, description: "The new daily budget in dollars, for adjust_budget." },
        reason: { type: "string", max: 500, optional: true, description: "Why, with the numbers it rests on." },
      },
    },
    preview: async (ctx, args) => {
      const step = await campaignStepOf(ctx, args);
      if (!step.ok) return refused(step.why);
      return previewStep(ctx, step.input, `${STEP_WORDS[step.input.kind]}: ${step.name}`);
    },
    run: async (ctx, args) => {
      const step = await campaignStepOf(ctx, args);
      if (!step.ok) return refused(step.why);
      return runStep(ctx, step.input);
    },
  },
];
