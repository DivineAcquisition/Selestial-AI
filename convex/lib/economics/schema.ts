/** The cost governor's records (lib/economics/governor.ts). Written unless COST_GOVERNOR=off (observe is the default). */
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const governorTables = {
  /** One row per company per month: the AI provider cost recorded so far, and the highest threshold it reached. */
  costGovernorMonths: defineTable({
    companyId: v.id("companies"),
    /** "2026-12" (UTC). */
    month: v.string(),
    /** Known estimated provider cost so far, in millionths of a dollar. */
    knownMicros: v.number(),
    /** Calls whose cost is unknown: the true cost is higher by an unknown amount. */
    unknownCalls: v.number(),
    /** The plan's monthly revenue the budget was taken from, in cents; null for no paid plan. */
    revenueCents: v.union(v.number(), v.null()),
    budgetCents: v.union(v.number(), v.null()),
    /** Where revenueCents came from. Missing on rows from before December 28, 2026: the plan's list price. */
    revenueLabel: v.optional(v.union(v.literal("MEASURED"), v.literal("ESTIMATED"))),
    revenueBasis: v.optional(v.string()),
    revenueCheckedAt: v.optional(v.number()),
    highestThresholdBps: v.union(v.number(), v.null()),
    updatedAt: v.number(),
  })
    .index("by_company_month", ["companyId", "month"])
    // The staff usage check (lib/operations/detectors.ts): this month's companies at or past a threshold.
    .index("by_month_threshold", ["month", "highestThresholdBps"]),
  /** A threshold crossed, or discretionary work deferred: one row per company, month and threshold (deduplicated). */
  costGovernorEvents: defineTable({
    companyId: v.id("companies"),
    month: v.string(),
    kind: v.union(v.literal("threshold"), v.literal("deferred")),
    thresholdBps: v.union(v.number(), v.null()),
    reason: v.string(),
    mode: v.union(v.literal("observe"), v.literal("enforce")),
    /** For a deferral: what waited ("sweep:sales"). */
    work: v.optional(v.string()),
    version: v.string(),
    at: v.number(),
  })
    .index("by_company_month", ["companyId", "month"])
    .index("by_at", ["at"]),
};
