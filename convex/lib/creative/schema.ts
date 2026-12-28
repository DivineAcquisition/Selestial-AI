/** Creative sets: a brief, its ads, and the quotes a person approved for them (docs/marketing/09-creative-sets.md). */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { JOB_KINDS, capabilityValidator } from "../ai/schema";
import { TASK_IDS } from "../billing/rateCards";
import { literals } from "../statuses";
import { briefValidator, FORMATS, ITEM_STATES, itemContentValidator, SET_STATES } from "./spec";

/** One paid step inside a line, as it was priced. Staff only: who makes it and what it costs never leave the server. */
export const quoteStepValidator = v.object({
  /** The same step for two ads has the same key, and is made once. */
  key: v.string(),
  shot: v.string(),
  kind: literals(JOB_KINDS),
  capability: capabilityValidator,
  provider: v.string(),
  model: v.string(),
  prompt: v.string(),
  params: v.string(),
  /** Steps that must finish first, by key. */
  after: v.array(v.string()),
  /** Counted against the month's pictures or clips. */
  images: v.number(),
  videos: v.number(),
  estimateMicros: v.union(v.number(), v.null()),
  regularMicros: v.union(v.number(), v.null()),
  estimateLabel: v.union(v.literal("MEASURED"), v.literal("ESTIMATED"), v.literal("ASSUMED"), v.literal("UNKNOWN")),
  /** For a premium request: the answer the provider gave for exactly this body. */
  quoted: v.optional(v.object({ at: v.number(), config: v.string(), fingerprint: v.string() })),
});
export type QuoteStep = typeof quoteStepValidator.type;

export const quoteLineValidator = v.object({
  /** Absent for a generation on its own. */
  itemId: v.optional(v.id("creativeItems")),
  /** The item as it was priced. A later edit makes the quote stale. */
  revision: v.number(),
  title: v.string(),
  status: v.union(v.literal("ready"), v.literal("unavailable")),
  /** Why it can't be made now and what would fix it. */
  problems: v.array(v.object({ words: v.string(), fix: v.union(v.literal("edit"), v.literal("upload"), v.literal("permission"), v.literal("confirm"), v.literal("switch_format"), v.literal("smaller"), v.literal("wait"), v.literal("ask_selestial"), v.literal("plan")) })),
  task: v.union(literals(TASK_IDS), v.null()),
  /** The setup the rate was read for, as the rate card's Variant. */
  variant: v.optional(v.string()),
  rate: v.number(),
  credits: v.number(),
  steps: v.array(quoteStepValidator),
  /** Each source's permission and archive state when it was priced. */
  rights: v.string(),
  reuses: v.number(),
});
export type QuoteLine = typeof quoteLineValidator.type;

/**
 *   checking    waiting for a provider's own price
 *   open        may be approved until it expires
 *   claimed     approved once; its credits are being held
 *   authorized  every hold is verified and work may start
 *   released    a hold failed or it was stopped: everything was given back and nothing was charged
 *   replaced    a newer quote took its place, or something in it changed
 */
export const QUOTE_STATES = ["checking", "open", "claimed", "authorized", "released", "replaced", "expired"] as const;

export const creativeTables = {
  creativeSets: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    brief: briefValidator,
    state: literals(SET_STATES),
    mode: v.union(v.literal("full"), v.literal("economical")),
    revision: v.number(),
    /** The newest quote, and what the last approval came to when it didn't go through. */
    quoteId: v.optional(v.id("creativeQuotes")),
    notice: v.optional(v.string()),
    /** Where it came from: a person's brief, or one suggested change to an ad that ran. */
    origin: v.union(v.literal("person"), v.literal("suggestion")),
    fromItem: v.optional(v.id("creativeItems")),
    campaignId: v.optional(v.id("marketingCampaigns")),
    /** A person without the Owner's rights asked the Owner for more credits for this set. */
    askedOwner: v.optional(v.object({ at: v.number(), by: v.id("members"), credits: v.number() })),
    createdBy: v.id("members"),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company_updated", ["companyId", "updatedAt"]),

  creativeItems: defineTable({
    companyId: v.id("companies"),
    setId: v.id("creativeSets"),
    position: v.number(),
    format: literals(FORMATS),
    why: v.string(),
    content: itemContentValidator,
    /** Bumped on every change, so a quote or an edit made from an older screen is refused. */
    revision: v.number(),
    removed: v.boolean(),
    /** A person said which photo is the before and which the after, of the same job. Cleared when either changes. */
    orderConfirmed: v.optional(v.object({ by: v.id("members"), at: v.number(), before: v.id("mediaAssets"), after: v.id("mediaAssets") })),
    state: literals(ITEM_STATES),
    /** The voice made for the current script. Kept while the script is unchanged. */
    voice: v.optional(v.object({ assetId: v.id("mediaAssets"), script: v.string() })),
    quoteId: v.optional(v.id("creativeQuotes")),
    executionId: v.optional(v.id("aiExecutions")),
    renderJobId: v.optional(v.id("mediaJobs")),
    /** What stopped it, in words. */
    problem: v.optional(v.string()),
    code: v.string(),
    /** How many finished versions there are, and the files of the newest. Earlier versions stay in the library. */
    version: v.number(),
    outputs: v.array(v.id("mediaAssets")),
    /** The words and pictures the newest version was made from, so a change since then is known. */
    deliveredRevision: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_set", ["setId", "position"])
    .index("by_company_state", ["companyId", "state"])
    .index("by_state_updated", ["state", "updatedAt"]),

  /** One priced revision of a set. Its lines and totals never change after it opens; only its state does. */
  creativeQuotes: defineTable({
    companyId: v.id("companies"),
    /** What it is for: a set, some of its ads, or one generation on its own. */
    scope: v.union(v.object({ kind: v.literal("set"), setId: v.id("creativeSets") }), v.object({ kind: v.literal("single"), request: v.string() })),
    /** The one job a generation on its own was queued as, so approving it twice finds it. */
    jobId: v.optional(v.id("mediaJobs")),
    number: v.number(),
    state: literals(QUOTE_STATES),
    lines: v.array(quoteLineValidator),
    credits: v.number(),
    images: v.number(),
    videos: v.number(),
    env: v.string(),
    rateCard: v.string(),
    config: v.string(),
    fingerprint: v.string(),
    createdBy: v.id("members"),
    claimedBy: v.optional(v.id("members")),
    claimedAt: v.optional(v.number()),
    authorizedAt: v.optional(v.number()),
    /** Why it was given back, in words. */
    notice: v.optional(v.string()),
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_state_updated", ["state", "updatedAt"]),

  /** Each provider webhook once, by its own id. Only which request it named is kept. */
  mediaWebhooks: defineTable({ deliveryId: v.string(), requestId: v.string(), at: v.number() }).index("by_delivery", ["deliveryId"]).index("by_at", ["at"]),
};
