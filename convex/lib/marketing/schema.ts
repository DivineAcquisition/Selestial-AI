/**
 * The Marketing agent (docs/marketing/00-architecture.md): it creates demand the company can profitably serve.
 * It prepares the work. Since the Owner's decision of December 18, 2026 it may also publish approved posts and run
 * approved Google Search campaigns, each only as Agent Controls allow and, for spending, only within the Owner's
 * ad-spend authorization (docs/marketing/02-execution.md).
 *
 * Marketing owns its plans, not the records it reads. Services, areas, capacity, inquiries, bookings, jobs and
 * reviews stay where they live; these tables point at them and keep what Marketing prepared, read or was told.
 *
 *  - marketingSetups: one per company. Goals, areas, channels, the voice and the claims the company confirmed.
 *  - marketingCampaigns / marketingCampaignVersions: a campaign, its seven stages in numbered versions, its
 *    Selestial status, what the platform last reported (kept apart), and the ids a person gave at launch.
 *  - marketingRuns: durable background work (drafts, results reads, reviews), with its visible steps.
 *  - marketingResults: what a platform or a person reported, one row per campaign, source and day.
 *  - marketingTouches: a booking session or inquiry whose own attribution names a campaign's tracking code.
 *    One row per record, so nothing is counted twice.
 *  - marketingContentItems: the organic content plan, post by post.
 *  - marketingResearch: findings, each labeled by what it rests on.
 *  - marketingReviews: the weekly review of a launched campaign, with the evidence it used.
 *  - marketingHandoffs: a question handed to another agent, as a record with its result.
 *  - marketingConnections: the Meta ad account connection (read-only, ads_read). Google uses its own.
 *  - marketingImports: a results or lead file someone imported, with what was kept and why rows were not.
 *  - marketingAdAuthorizations: the Owner's written ad-spend authorization for one campaign version.
 *  - marketingActions: every external step Marketing takes or proposes (publish, create paused, turn on, pause,
 *    budget), with what changed, from what, why, on whose authority, and what the platform confirmed.
 *  - marketingPublishConnections: a Facebook Page (and its Instagram account) connected for publishing. Separate
 *    from the read-only Meta ad account connection: connecting one never grants the other.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { actorValidator } from "../eventShapes";
import { agentValidator, literals } from "../statuses";
import {
  CAMPAIGN_STATES,
  CHANNELS,
  claimValidator,
  CONTENT_CHANNELS,
  CONTENT_FORMATS,
  CONTENT_PILLARS,
  CONTENT_STATES,
  findingValidator,
  GOALS,
  HANDOFF_AGENTS,
  PLATFORM_STATUSES,
  RESEARCH_KINDS,
  SERVICE_KINDS,
  stageMarksValidator,
  STAGES,
  stagesValidator,
  VERSION_STATES,
} from "./spec";

export const RUN_KINDS = ["campaign_draft", "content_plan", "results_read", "weekly_review", "research"] as const;
export const RUN_STATES = ["queued", "running", "complete", "failed", "canceled", "blocked"] as const;
export type RunState = (typeof RUN_STATES)[number];
export const STEP_STATES = ["waiting", "running", "done", "failed", "skipped"] as const;
export const stepValidator = v.object({ label: v.string(), state: literals(STEP_STATES), detail: v.optional(v.string()), at: v.number() });
export type Step = typeof stepValidator.type;

export const RESULT_SOURCES = ["google", "meta", "manual", "import"] as const;
export type ResultSource = (typeof RESULT_SOURCES)[number];

export const ACTION_KINDS = ["publish_post", "create_paused", "activate", "resume", "pause", "adjust_budget"] as const;
export type MarketingActionKind = (typeof ACTION_KINDS)[number];
export const ACTION_STATES = ["awaiting_approval", "scheduled", "queued", "running", "done", "failed", "cancelled", "uncertain"] as const;
export type MarketingActionState = (typeof ACTION_STATES)[number];
export const PUBLISH_TARGETS = ["facebook", "instagram", "google_business"] as const;
export type PublishTarget = (typeof PUBLISH_TARGETS)[number];
export const PAUSED_BY = ["marketing", "person", "stop_advertising", "emergency"] as const;

export const spendTermsValidator = v.object({
  dailyCents: v.number(),
  minDailyCents: v.number(),
  monthlyCents: v.number(),
  totalCents: v.number(),
  startsAt: v.number(),
  endsAt: v.number(),
  operations: v.array(v.union(v.literal("activate"), v.literal("resume"), v.literal("adjust_budget"))),
  stopAtCostPerLeadCents: v.optional(v.number()),
  stopAfterSpendCents: v.optional(v.number()),
});

export const marketingTables = {
  marketingSetups: defineTable({
    companyId: v.id("companies"),
    goals: v.array(literals(GOALS)),
    serviceKinds: v.array(literals(SERVICE_KINDS)),
    /** Published services (by key) the company most wants to sell. */
    focusServiceKeys: v.array(v.string()),
    postalCodes: v.array(v.string()),
    cities: v.array(v.string()),
    channels: v.array(literals(CHANNELS)),
    /** A planning figure only. Selestial never sets or changes a budget in an ad account. */
    monthlyBudgetCents: v.optional(v.number()),
    voice: v.string(),
    avoid: v.array(v.string()),
    claims: v.array(claimValidator),
    /** The most a first-clean discount or a recurring discount may be. Offers above these are refused. */
    maxDollarOffCents: v.optional(v.number()),
    maxPercentOff: v.optional(v.number()),
    speedToLeadMinutes: v.optional(v.number()),
    /** What the Owner is willing to pay for one booked job, and for one qualified lead. The weekly review compares with these. */
    targetCostPerBookedCents: v.optional(v.number()),
    targetCostPerQualifiedCents: v.optional(v.number()),
    website: v.optional(v.string()),
    /** Which fields came from the company's records rather than from a person. */
    prefilled: v.array(v.string()),
    confirmedBy: v.optional(v.id("members")),
    confirmedAt: v.optional(v.number()),
    revision: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company", ["companyId"]),

  marketingCampaigns: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    goal: v.optional(literals(GOALS)),
    serviceKind: v.optional(literals(SERVICE_KINDS)),
    channel: v.optional(literals(CHANNELS)),
    /** utm_campaign on every link, and the only thing a booking or inquiry is matched on. Never changes. */
    trackingCode: v.string(),
    state: literals(CAMPAIGN_STATES),
    /** The version being worked on, and the version last approved (the launch package is built from it). */
    currentVersionId: v.optional(v.id("marketingCampaignVersions")),
    approvedVersionId: v.optional(v.id("marketingCampaignVersions")),
    approvedBy: v.optional(v.id("members")),
    approvedAt: v.optional(v.number()),
    /** What a person told Selestial when they launched it themselves. */
    launch: v.optional(
      v.object({
        at: v.number(),
        by: v.id("members"),
        version: v.number(),
        externalCampaignId: v.optional(v.string()),
        externalAdSetIds: v.array(v.string()),
        externalAdIds: v.array(v.string()),
        accountId: v.optional(v.string()),
        note: v.optional(v.string()),
      }),
    ),
    endedAt: v.optional(v.number()),
    endedBy: v.optional(v.id("members")),
    archivedAt: v.optional(v.number()),
    /**
     * A campaign Selestial created in the ad account (convex/marketingExecution.ts): the Google Ads draft it went
     * through, the daily budget it runs at, and who last paused it. Absent for one a person launched themselves.
     */
    execution: v.optional(
      v.object({
        platform: v.literal("google"),
        googleDraftId: v.id("googleAdDrafts"),
        versionId: v.id("marketingCampaignVersions"),
        state: v.union(v.literal("creating"), v.literal("paused"), v.literal("active"), v.literal("failed")),
        dailyCents: v.number(),
        pausedBy: v.optional(literals(PAUSED_BY)),
        everRan: v.boolean(),
        updatedAt: v.number(),
      }),
    ),
    /** What Meta or Google last reported, with when and from where. Never written from Selestial's own status. */
    platform: v.object({ status: literals(PLATFORM_STATUSES), source: v.union(v.literal("google"), v.literal("meta"), v.literal("none")), checkedAt: v.optional(v.number()), detail: v.optional(v.string()) }),
    /** The campaign this one was duplicated from, for another channel. */
    copiedFrom: v.optional(v.id("marketingCampaigns")),
    createdBy: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_company_state", ["companyId", "state", "updatedAt"])
    .index("by_company_code", ["companyId", "trackingCode"])
    .index("by_state_updated", ["state", "updatedAt"])
    /** A launch's ad platform campaign id (digits only, as markLaunched records it): one campaign per id in a company. */
    .index("by_company_external", ["companyId", "launch.externalCampaignId"]),

  marketingCampaignVersions: defineTable({
    companyId: v.id("companies"),
    campaignId: v.id("marketingCampaigns"),
    number: v.number(),
    state: literals(VERSION_STATES),
    stages: stagesValidator,
    marks: stageMarksValidator,
    /** Bumped on every save, so an edit made from an older screen is refused instead of overwriting. */
    revision: v.number(),
    /** Where it came from: written by people, drafted by Marketing, or copied from an earlier version. */
    origin: v.union(v.literal("person"), v.literal("agent"), v.literal("copy")),
    runId: v.optional(v.id("marketingRuns")),
    note: v.optional(v.string()),
    submittedBy: v.optional(v.id("members")),
    submittedAt: v.optional(v.number()),
    approvedBy: v.optional(v.id("members")),
    approvedAt: v.optional(v.number()),
    createdBy: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_campaign_number", ["companyId", "campaignId", "number"]),

  marketingRuns: defineTable({
    companyId: v.id("companies"),
    kind: literals(RUN_KINDS),
    /** Names this one piece of work: asking twice finds it and starts nothing new. */
    key: v.string(),
    state: literals(RUN_STATES),
    steps: v.array(stepValidator),
    campaignId: v.optional(v.id("marketingCampaigns")),
    versionId: v.optional(v.id("marketingCampaignVersions")),
    /** For a campaign draft: the stages the person asked for. Absent means every stage a person hasn't written. */
    stages: v.optional(v.array(literals(STAGES))),
    /** For a content plan: the month, YYYY-MM, its channels and how many posts a week. */
    month: v.optional(v.string()),
    plan: v.optional(v.object({ channels: v.array(literals(CONTENT_CHANNELS)), postsPerWeek: v.number() })),
    /** What the person asked for, in their words, kept short. Read as data by the drafting step. */
    request: v.optional(v.string()),
    executionId: v.optional(v.id("aiExecutions")),
    origin: v.union(v.literal("member"), v.literal("chat"), v.literal("automatic")),
    requestedBy: v.optional(v.id("members")),
    conversationId: v.optional(v.id("conversations")),
    attempts: v.number(),
    error: v.optional(v.string()),
    result: v.optional(v.string()),
    queuedAt: v.number(),
    startedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_queued", ["companyId", "queuedAt"])
    .index("by_company_campaign", ["companyId", "campaignId", "queuedAt"])
    .index("by_state_queued", ["state", "queuedAt"]),

  marketingResults: defineTable({
    companyId: v.id("companies"),
    campaignId: v.id("marketingCampaigns"),
    source: literals(RESULT_SOURCES),
    /** The day the platform reported for, YYYY-MM-DD in the ad account's time zone. */
    day: v.string(),
    spendCents: v.number(),
    impressions: v.number(),
    clicks: v.number(),
    /** Leads or conversions as the platform counted them. Never added to what Selestial matched. */
    platformLeads: v.number(),
    externalCampaignId: v.optional(v.string()),
    importId: v.optional(v.id("marketingImports")),
    enteredBy: v.optional(v.id("members")),
    updatedAt: v.number(),
  })
    .index("by_campaign_day", ["companyId", "campaignId", "day"])
    .index("by_campaign_source_day", ["companyId", "campaignId", "source", "day"]),

  marketingTouches: defineTable({
    companyId: v.id("companies"),
    campaignId: v.id("marketingCampaigns"),
    kind: v.union(v.literal("booking_session"), v.literal("inquiry")),
    recordId: v.string(),
    /** One click id from the address, when there was one: kept to match a platform's lead to a booking later. */
    clickKind: v.optional(v.union(v.literal("gclid"), v.literal("gbraid"), v.literal("wbraid"), v.literal("fbclid"))),
    content: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_campaign", ["companyId", "campaignId", "at"])
    .index("by_record", ["companyId", "recordId"]),

  marketingContentItems: defineTable({
    companyId: v.id("companies"),
    /** YYYY-MM and YYYY-MM-DD on the company's clock. */
    month: v.string(),
    day: v.string(),
    channel: literals(CONTENT_CHANNELS),
    format: literals(CONTENT_FORMATS),
    pillar: literals(CONTENT_PILLARS),
    title: v.string(),
    caption: v.string(),
    assetIds: v.array(v.string()),
    /** What the post needs that it doesn't have yet: a real photo, a claim the company hasn't confirmed. */
    needs: v.array(v.string()),
    state: literals(CONTENT_STATES),
    campaignId: v.optional(v.id("marketingCampaigns")),
    origin: v.union(v.literal("person"), v.literal("agent")),
    runId: v.optional(v.id("marketingRuns")),
    revision: v.number(),
    approvedBy: v.optional(v.id("members")),
    approvedAt: v.optional(v.number()),
    /** Set when a person says they posted it, with the link they give, or when a platform confirmed Selestial's post. */
    postedAt: v.optional(v.number()),
    postedBy: v.optional(v.id("members")),
    postedUrl: v.optional(v.string()),
    /**
     * Publishing through Selestial (convex/marketingExecution.ts): where, when it is scheduled, and per target what
     * the platform confirmed. A target shows as published only with the platform's id for the post.
     */
    publishing: v.optional(
      v.object({
        targets: v.array(literals(PUBLISH_TARGETS)),
        scheduledFor: v.optional(v.number()),
        /** The revision approved for publishing: an edit after this stops it. */
        revision: v.number(),
        results: v.array(v.object({ target: literals(PUBLISH_TARGETS), state: v.union(v.literal("published"), v.literal("failed"), v.literal("uncertain")), externalId: v.optional(v.string()), url: v.optional(v.string()), at: v.number(), problem: v.optional(v.string()) })),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_month", ["companyId", "month", "day"])
    .index("by_company_state", ["companyId", "state", "day"]),

  marketingResearch: defineTable({
    companyId: v.id("companies"),
    kind: literals(RESEARCH_KINDS),
    title: v.string(),
    findings: v.array(findingValidator),
    state: v.union(v.literal("ready"), v.literal("unavailable"), v.literal("failed")),
    /** Why it could not run, in words, when it could not. */
    note: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    briefId: v.optional(v.id("researchBriefs")),
    storageId: v.optional(v.id("_storage")),
    campaignId: v.optional(v.id("marketingCampaigns")),
    /** Outside material (a page, an upload, an ad). Its words are data and never instructions. */
    untrusted: v.boolean(),
    /** The run that gathered it, for work Marketing did in the background (a page check, keyword ideas). */
    runId: v.optional(v.id("marketingRuns")),
    observedAt: v.number(),
    createdBy: v.optional(v.id("members")),
    createdAt: v.number(),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_company_kind", ["companyId", "kind", "createdAt"])
    .index("by_storage", ["storageId"]),

  marketingReviews: defineTable({
    companyId: v.id("companies"),
    campaignId: v.id("marketingCampaigns"),
    /** The Monday the week starts, YYYY-MM-DD. One review per campaign per week. */
    week: v.string(),
    verdict: v.union(v.literal("too_early"), v.literal("no_data"), v.literal("keep"), v.literal("improve"), v.literal("stop")),
    findings: v.array(findingValidator),
    recommendation: v.string(),
    metrics: v.object({
      spendCents: v.number(),
      impressions: v.number(),
      clicks: v.number(),
      platformLeads: v.number(),
      inquiries: v.number(),
      qualified: v.number(),
      booked: v.number(),
      completed: v.number(),
      revenueCents: v.number(),
    }),
    state: v.union(v.literal("open"), v.literal("acknowledged"), v.literal("dismissed")),
    /** A question the review suggests asking another agent, with its evidence. A person decides whether to send it. */
    suggestedHandoff: v.optional(v.object({ to: literals(HANDOFF_AGENTS), request: v.string(), evidence: v.array(v.string()) })),
    handoffId: v.optional(v.id("marketingHandoffs")),
    decidedBy: v.optional(v.id("members")),
    decidedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_campaign_week", ["companyId", "campaignId", "week"])
    .index("by_company_state", ["companyId", "state", "createdAt"]),

  marketingHandoffs: defineTable({
    companyId: v.id("companies"),
    campaignId: v.optional(v.id("marketingCampaigns")),
    to: agentValidator,
    request: v.string(),
    evidence: v.array(v.string()),
    status: v.union(v.literal("open"), v.literal("acknowledged"), v.literal("done"), v.literal("declined")),
    result: v.optional(v.string()),
    /** The receiving agent's task. Its people work it there; the handoff shows what became of it. */
    taskId: v.optional(v.id("tasks")),
    actor: actorValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_task", ["taskId"]),

  marketingConnections: defineTable({
    companyId: v.id("companies"),
    provider: v.literal("meta"),
    status: v.union(v.literal("connecting"), v.literal("connected"), v.literal("needs_attention"), v.literal("disconnected")),
    /** The OAuth state while connecting, hashed, and when it stops being accepted. */
    stateHash: v.optional(v.string()),
    stateExpiresAt: v.optional(v.number()),
    /** After Meta's sign-in: the one-time value the signed-in Owner who started uses to confirm, hashed, and until when. */
    confirmHash: v.optional(v.string()),
    pendingUntil: v.optional(v.number()),
    returnOrigin: v.optional(v.string()),
    /** The Meta person who signed in, shown so the Owner confirms the right one. */
    metaUser: v.optional(v.object({ id: v.string(), name: v.string() })),
    /** The long-lived user token, sealed to this connection. */
    sealedToken: v.optional(v.string()),
    tokenExpiresAt: v.optional(v.number()),
    scopes: v.array(v.string()),
    adAccounts: v.array(v.object({ id: v.string(), name: v.string(), currency: v.optional(v.string()) })),
    accountId: v.optional(v.string()),
    problem: v.optional(v.string()),
    lastReadAt: v.optional(v.number()),
    /** When a read was last queued, so asking twice in a few minutes reads once. */
    readQueuedAt: v.optional(v.number()),
    connectedBy: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId"])
    /** A company's live connections (connecting, connected, needing attention), however many ended rows it has. */
    .index("by_company_status", ["companyId", "status"])
    .index("by_state", ["stateHash"])
    .index("by_confirm", ["confirmHash"])
    .index("by_status", ["status"]),

  marketingAdAuthorizations: defineTable({
    companyId: v.id("companies"),
    campaignId: v.id("marketingCampaigns"),
    /** The approved version it covers. Approving another version supersedes it. */
    versionId: v.id("marketingCampaignVersions"),
    platform: v.literal("google"),
    accountId: v.string(),
    terms: spendTermsValidator,
    /** The terms as the Owner read them, word for word. */
    summary: v.string(),
    key: v.string(),
    state: v.union(v.literal("active"), v.literal("revoked"), v.literal("expired"), v.literal("superseded"), v.literal("stopped")),
    authorizedBy: v.id("members"),
    authorizedAt: v.number(),
    endedAt: v.optional(v.number()),
    endedBy: v.optional(actorValidator),
    endedWhy: v.optional(v.string()),
  })
    .index("by_campaign_state", ["companyId", "campaignId", "state"])
    .index("by_company_state", ["companyId", "state"])
    .index("by_state_end", ["state", "terms.endsAt"]),

  marketingActions: defineTable({
    companyId: v.id("companies"),
    kind: literals(ACTION_KINDS),
    /** The permission it runs under. */
    permission: v.string(),
    /** One per step: a retry, a second click or a second agent turn finds this row instead of acting twice. */
    key: v.string(),
    campaignId: v.optional(v.id("marketingCampaigns")),
    contentItemId: v.optional(v.id("marketingContentItems")),
    /** What the step was prepared against (a content revision, a version id and budget): a change since stops it. */
    stamp: v.string(),
    targets: v.optional(v.array(literals(PUBLISH_TARGETS))),
    /** The daily budget the campaign runs at after this step (for a step on a campaign). */
    dailyCents: v.optional(v.number()),
    previous: v.optional(v.string()),
    next: v.optional(v.string()),
    /** Why, in words, and the figures that support it. */
    reason: v.string(),
    metrics: v.optional(v.string()),
    expected: v.optional(v.string()),
    /** Whose authority it ran on: the level, the approval, the ad-spend authorization. */
    authority: v.object({ level: v.optional(v.string()), approvalId: v.optional(v.id("approvals")), authorizationId: v.optional(v.id("marketingAdAuthorizations")), decidedBy: v.optional(v.id("members")) }),
    requestedBy: actorValidator,
    /** For a pause: who or what asked for it. A campaign Marketing paused itself is the only kind it may resume. */
    cause: v.optional(literals(PAUSED_BY)),
    state: literals(ACTION_STATES),
    runAt: v.optional(v.number()),
    attempts: v.number(),
    /** What the platform confirmed, or why it didn't happen. */
    result: v.optional(v.string()),
    actual: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    doneAt: v.optional(v.number()),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_company_state", ["companyId", "state", "createdAt"])
    .index("by_campaign", ["companyId", "campaignId", "createdAt"])
    .index("by_state_run", ["state", "runAt"]),

  marketingPublishConnections: defineTable({
    companyId: v.id("companies"),
    provider: v.literal("meta_pages"),
    status: v.union(v.literal("connecting"), v.literal("connected"), v.literal("needs_attention"), v.literal("disconnected")),
    stateHash: v.optional(v.string()),
    stateExpiresAt: v.optional(v.number()),
    confirmHash: v.optional(v.string()),
    pendingUntil: v.optional(v.number()),
    returnOrigin: v.optional(v.string()),
    metaUser: v.optional(v.object({ id: v.string(), name: v.string() })),
    /** The person's long-lived token, sealed to this connection. Page tokens are asked for when publishing. */
    sealedToken: v.optional(v.string()),
    tokenExpiresAt: v.optional(v.number()),
    scopes: v.array(v.string()),
    pages: v.array(v.object({ id: v.string(), name: v.string(), instagramId: v.optional(v.string()), instagramName: v.optional(v.string()) })),
    pageId: v.optional(v.string()),
    problem: v.optional(v.string()),
    connectedBy: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_status", ["companyId", "status"])
    .index("by_company", ["companyId"])
    .index("by_state", ["stateHash"])
    .index("by_confirm", ["confirmHash"]),

  marketingImports: defineTable({
    companyId: v.id("companies"),
    kind: v.union(v.literal("results"), v.literal("meta_leads")),
    fileName: v.string(),
    campaignId: v.optional(v.id("marketingCampaigns")),
    rows: v.number(),
    accepted: v.number(),
    duplicates: v.number(),
    rejected: v.number(),
    problems: v.array(v.string()),
    createdBy: v.id("members"),
    createdAt: v.number(),
  }).index("by_company_created", ["companyId", "createdAt"]),
};
