/**
 * The Impact report's records (docs/impact/00-architecture.md) and the staff-only economics allocations.
 *
 * impactWork is a normalized ledger of eligible completed work, one row per business task (registry.ts), written
 * idempotently by the collector (convex/impact.ts) from evidence already in Selestial's records. impactDaily keeps
 * per-day totals so a period is summed from at most a year of small rows instead of every piece of work.
 * impactCoverage says how far each source has been read, so a report never presents a partial read as complete.
 * impactAssumptions keeps every version of the Owner's minutes and rates, so a past report can be made again.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const IMPACT_SOURCES = ["messages", "executions", "assignments_accepted", "assignments_reported", "bookings", "events"] as const;
export type ImpactSource = (typeof IMPACT_SOURCES)[number];

const bucket = v.object({ calls: v.number(), actualMicros: v.number(), estimatedMicros: v.number(), missingCalls: v.number(), failedCalls: v.number() });

export const impactTables = {
  impactWork: defineTable({
    companyId: v.id("companies"),
    /** The registry version the row was counted under. */
    registryVersion: v.string(),
    taskType: v.string(),
    agent: v.string(),
    /** What makes it count once: one message, one execution, one visit, one booking, one interview. */
    businessKey: v.string(),
    quantity: v.number(),
    /** When the work was actually completed: delivered, finished, accepted, confirmed. Never when it was queued. */
    completedAt: v.number(),
    /** UTC day of completedAt (YYYY-MM-DD), the impactDaily bucket it is counted in. */
    day: v.string(),
    source: v.object({ table: v.string(), id: v.string() }),
    /** What was completed, in words: "Interview reminder delivered". */
    what: v.string(),
    /** What it was about, in words the Owner reads, and where it can be opened (subject to their permissions). */
    subject: v.optional(v.object({ kind: v.string(), label: v.string() })),
    path: v.optional(v.string()),
    /** Set when the evidence was withdrawn later (a delivery report corrected to failed). Voided rows count for nothing. */
    voidedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_key", ["companyId", "taskType", "businessKey"])
    .index("by_company_completed", ["companyId", "completedAt"])
    .index("by_company_agent_completed", ["companyId", "agent", "completedAt"]),

  /** Totals per company per UTC day: { taskType: quantity }. Kept exactly in step with impactWork. */
  impactDaily: defineTable({
    companyId: v.id("companies"),
    day: v.string(),
    counts: v.record(v.string(), v.number()),
    updatedAt: v.number(),
  }).index("by_company_day", ["companyId", "day"]),

  /** How far the collector has read each source for a company. */
  impactCoverage: defineTable({
    companyId: v.id("companies"),
    /** Per source: the last index value read, and whether the source is read up to the present. */
    sources: v.record(v.string(), v.object({ cursor: v.number(), caughtUp: v.boolean(), firstAt: v.optional(v.number()) })),
    lastRunAt: v.number(),
    running: v.optional(v.boolean()),
  }).index("by_company", ["companyId"]),

  /**
   * Every version of a company's assumptions, never edited: a change adds a version. A report uses the version
   * in force at the end of its period unless the Owner asks to recalculate with the current one.
   */
  impactAssumptions: defineTable({
    companyId: v.id("companies"),
    version: v.number(),
    registryVersion: v.string(),
    minutes: v.record(v.string(), v.number()),
    rates: v.record(v.string(), v.number()),
    effectiveAt: v.number(),
    createdBy: v.id("members"),
    note: v.optional(v.string()),
  }).index("by_company_version", ["companyId", "version"])
    .index("by_company_effective", ["companyId", "effectiveAt"]),

  /**
   * Staff-only: shared platform costs Selestial spreads across companies, each with its method written down.
   * Never read by a company-facing function.
   */
  economicsAllocations: defineTable({
    env: v.union(v.literal("sandbox"), v.literal("production")),
    category: v.string(),
    /** What the shared cost is, per month, in cents. */
    monthlyCents: v.number(),
    method: v.union(v.literal("equal_per_active_company"), v.literal("by_ai_cost_share"), v.literal("by_message_share")),
    effectiveFrom: v.number(),
    effectiveTo: v.optional(v.number()),
    note: v.optional(v.string()),
    createdBy: v.id("staff"),
    createdAt: v.number(),
  }).index("by_env_from", ["env", "effectiveFrom"]),

  /**
   * Staff-only: one company's economics for one UTC calendar month in one billing environment, recomputed in
   * full each time (convex/economics.ts), so a rerun never double-counts. Never read by a company-facing function.
   */
  economicsMonthly: defineTable({
    companyId: v.id("companies"),
    env: v.union(v.literal("sandbox"), v.literal("production")),
    month: v.string(),
    revenue: v.union(
      v.object({ available: v.literal(false), why: v.string() }),
      v.object({
        available: v.literal(true),
        planCents: v.number(),
        creditTopUpCents: v.number(),
        messagingTopUpCents: v.number(),
        otherCents: v.number(),
        refundsCents: v.number(),
        discountsCents: v.number(),
        disputesCents: v.number(),
        totalCents: v.number(),
        /** Cost attributed to the month, as the Owner's Impact report shows it; not used in the margin. */
        attributedCents: v.union(v.number(), v.null()),
        gaps: v.array(v.string()),
      }),
    ),
    ai: v.object({ total: bucket, byAgent: v.record(v.string(), bucket), byProvider: v.record(v.string(), bucket), byTask: v.record(v.string(), bucket), agentMetered: v.number() }),
    messaging: v.object({ captured: v.number(), providerUnits: v.number(), missing: v.number(), byChannel: v.record(v.string(), v.object({ captured: v.number(), providerUnits: v.number(), missing: v.number() })) }),
    /** Reads that hit their cap: the month's figures are then known to be short. */
    truncated: v.array(v.string()),
    billingSyncedAt: v.optional(v.number()),
    computedAt: v.number(),
  })
    .index("by_env_month", ["env", "month"])
    .index("by_company_env_month", ["companyId", "env", "month"]),
};
