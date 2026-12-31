/**
 * Public research runs (agent autonomy brief, workstream 5): one row per research request, with its findings, what it
 * cost, and how it ended. The same row is the company's cache: an identical question within a day reuses it, never
 * another company's.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { agentValidator } from "../statuses";
import { WATCH_KINDS } from "./grok";

export const watchKindValidator = v.union(...WATCH_KINDS.map((kind) => v.literal(kind)));

export const findingValidator = v.object({
  business: v.string(),
  domain: v.union(v.string(), v.null()),
  fact: v.string(),
  openedOn: v.union(v.string(), v.null()),
  publishedOn: v.union(v.string(), v.null()),
  geography: v.string(),
  sourceUrl: v.union(v.string(), v.null()),
  sourceTitle: v.union(v.string(), v.null()),
  publisher: v.union(v.string(), v.null()),
  basis: v.union(v.literal("verified"), v.literal("inferred"), v.literal("unknown")),
  validation: v.union(v.literal("cited"), v.literal("citation_missing"), v.literal("no_search"), v.literal("no_source")),
  alsoSeenAt: v.array(v.string()),
  conflict: v.union(v.string(), v.null()),
  nextAction: v.string(),
  deadline: v.optional(v.union(v.string(), v.null())),
  observedAt: v.number(),
});

export const researchTables = {
  publicResearchRuns: defineTable({
    companyId: v.id("companies"),
    agent: agentValidator,
    /** The agent run that asked, when one did. */
    runId: v.optional(v.id("agentRuns")),
    provider: v.union(v.literal("grok"), v.literal("claude")),
    question: v.string(),
    location: v.string(),
    options: v.object({ domains: v.array(v.string()), excludeDomains: v.array(v.string()), includeX: v.boolean(), fromDate: v.optional(v.string()), toDate: v.optional(v.string()) }),
    /** The watch this look belongs to (lib/prospector/watches.ts). Absent when an agent asked. */
    watch: v.optional(watchKindValidator),
    /** Prospector's receipt for it, counted in its monthly limit. Absent when an agent asked. */
    receiptId: v.optional(v.id("prospectorReceipts")),
    cacheKey: v.string(),
    /** held: not run, with why (no key, switched off, the plan or spending controls). */
    state: v.union(v.literal("queued"), v.literal("running"), v.literal("done"), v.literal("failed"), v.literal("unavailable"), v.literal("held")),
    why: v.optional(v.string()),
    executionId: v.optional(v.id("aiExecutions")),
    model: v.optional(v.string()),
    findings: v.array(findingValidator),
    skippedKnown: v.optional(v.number()),
    merged: v.optional(v.number()),
    citations: v.optional(v.array(v.string())),
    usage: v.optional(v.object({ webCalls: v.number(), xPosts: v.number(), xUsers: v.number(), inputTokens: v.number(), cachedTokens: v.number(), outputTokens: v.number(), reasoningTokens: v.number() })),
    /** What the provider charged Selestial, in micro-dollars. Staff reporting only. */
    providerCostMicros: v.optional(v.number()),
    /** Taken up by code that asks the monthly AI ceiling before it sends, so the ledger knows its cost and the count of earlier work leaves it out. */
    underCeiling: v.optional(v.boolean()),
    /** More searches than one research brief's unit assumes: measured, reported to staff, not billed extra. */
    overUnit: v.optional(v.boolean()),
    attempts: v.number(),
    createdAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_state", ["state", "createdAt"])
    .index("by_company_key", ["companyId", "cacheKey", "createdAt"])
    .index("by_company_created", ["companyId", "createdAt"]),
};
