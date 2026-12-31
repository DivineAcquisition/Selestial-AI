/**
 * The records behind the monthly AI ceiling (docs/economics/11-ai-ceiling.md). One ledger: a paid provider call is allowed
 * only by a row here, and what it cost is counted here once. aiUsage stays what it was, the record of what the work used, and
 * is compared against this one every day; it can't allow anything. Internal: no company-facing function returns an amount.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

export const ATTEMPT_STATES = [
  /** Allowed and set aside, not sent yet. */
  "reserved",
  /** Its one send has been claimed. It may have been billed from here on. */
  "dispatched",
  "settled",
  /** Sent, and nobody knows what it cost. The whole amount stays set aside until someone does. */
  "unresolved",
  /** Never sent, or the provider turned it away before starting. Nothing is set aside any more. */
  "released",
] as const;
export type AttemptState = (typeof ATTEMPT_STATES)[number];

export const INCIDENT_KINDS = ["overrun", "blocked_adapter", "denied", "stage", "forecast", "unresolved", "ledger_mismatch", "invoice_mismatch", "uncertain_start", "stale_rate", "margin"] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number];

const usedValidator = v.object({ inputTokens: v.optional(v.number()), outputTokens: v.optional(v.number()), cacheReadTokens: v.optional(v.number()), cacheWriteTokens: v.optional(v.number()), seconds: v.optional(v.number()), characters: v.optional(v.number()) });

export const aiBudgetTables = {
  /**
   * One owner's month. `owner` is "company:<id>" (the company every workspace of that business counts towards) or
   * "platform:<work>". A row is made once and never replaced: nothing a company buys, changes or restarts makes another.
   */
  aiBudgetPeriods: defineTable({
    owner: v.string(),
    companyId: v.optional(v.id("companies")),
    /** "2026-12", UTC. */
    month: v.string(),
    /** counting: what was spent before the ceiling began is still being added up. held: some of it isn't known, so staff decide. */
    state: v.union(v.literal("counting"), v.literal("open"), v.literal("held")),
    settledMicros: v.number(),
    openMicros: v.number(),
    unresolvedMicros: v.number(),
    /** Expense found outside this ledger (a daily comparison, an invoice). Only ever added. */
    adjustmentMicros: v.number(),
    /** Of settledMicros, what was spent before the ceiling began. */
    broughtMicros: v.number(),
    /** Of settledMicros, calls that began in the month before and are counted there too. Left out of portfolio totals. */
    mirroredMicros: v.number(),
    /** Money providers gave back. Never makes room again. */
    refundedMicros: v.number(),
    byAgent: v.record(v.string(), v.number()),
    byProvider: v.record(v.string(), v.number()),
    byDay: v.record(v.string(), v.number()),
    calls: v.number(),
    stage: v.number(),
    counting: v.optional(v.object({ source: v.number(), cursor: v.union(v.string(), v.null()), until: v.number(), unknown: v.number() })),
    comparedAt: v.optional(v.number()),
    openedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner_month", ["owner", "month"])
    .index("by_month", ["month"]),

  /** One send to a provider. A retry, a stand-in provider and a fallback model are each their own row. */
  aiSpendAttempts: defineTable({
    owner: v.string(),
    companyId: v.optional(v.id("companies")),
    /** The month it is counted in first; the next one too when it could still be running then. */
    months: v.array(v.string()),
    /** Unique for ever. A second send under the same key is refused. */
    key: v.string(),
    /** The piece of work it is for. Work marked once is never sent again while an earlier send may have happened. */
    task: v.string(),
    agent: v.string(),
    what: v.string(),
    work: v.union(v.literal("customer"), v.literal("discretionary")),
    provider: v.string(),
    model: v.string(),
    /** A hash of the exact request, to tell a repeat from a new one. Never the request. */
    fingerprint: v.string(),
    tariff: v.string(),
    reservedMicros: v.number(),
    /** What is set aside now. Lower than reservedMicros once part of the cost is known. */
    heldMicros: v.number(),
    settledMicros: v.optional(v.number()),
    state: literals(ATTEMPT_STATES),
    leaseUntil: v.number(),
    executionId: v.optional(v.id("aiExecutions")),
    requestId: v.optional(v.string()),
    used: v.optional(usedValidator),
    /** How the end is known: "usage_reported", "http_429", "lease_ended", or what staff wrote. */
    evidence: v.optional(v.string()),
    at: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index("by_key", ["key"])
    .index("by_task", ["task"])
    .index("by_owner_at", ["owner", "at"])
    .index("by_state_lease", ["state", "leaseUntil"])
    .index("by_at", ["at"]),

  /** Work that wasn't started because it didn't fit. Append-only, so a burst of refusals never holds up the ledger. */
  aiBudgetDenials: defineTable({
    owner: v.string(),
    companyId: v.optional(v.id("companies")),
    month: v.string(),
    reason: v.string(),
    agent: v.string(),
    what: v.string(),
    provider: v.string(),
    model: v.string(),
    /** The most it could have cost. Null when that couldn't be worked out. */
    boundMicros: v.union(v.number(), v.null()),
    detail: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_owner_month", ["owner", "month"])
    .index("by_month", ["month"]),

  /**
   * Approved lower limits: for one company ("company:<id>"), everyone on a plan ("plan:operate"), or everyone who isn't
   * paying yet ("offer:trial", "offer:free", "offer:partner"). The lowest that applies holds. A row can only lower the ceiling.
   */
  aiBudgetLimits: defineTable({
    scope: v.string(),
    limitMicros: v.number(),
    rolling: v.optional(v.boolean()),
    note: v.string(),
    setBy: v.id("staff"),
    at: v.number(),
    /** What it was before, newest last. */
    before: v.optional(v.array(v.object({ limitMicros: v.number(), note: v.string(), setBy: v.id("staff"), at: v.number() }))),
  }).index("by_scope", ["scope"]),

  /** The emergency stop. scope: "all", "provider:<name>", "model:<provider>:<model>" or "company:<id>". On while `endedAt` is absent. */
  aiBudgetStops: defineTable({
    scope: v.string(),
    reason: v.string(),
    startedBy: v.union(v.id("staff"), v.literal("system")),
    at: v.number(),
    endedAt: v.optional(v.number()),
    endedBy: v.optional(v.id("staff")),
    endReason: v.optional(v.string()),
  }).index("by_scope_ended", ["scope", "endedAt"]),

  /** What staff should look at, once per company, month and condition. */
  aiBudgetIncidents: defineTable({
    key: v.string(),
    kind: literals(INCIDENT_KINDS),
    owner: v.string(),
    companyId: v.optional(v.id("companies")),
    month: v.string(),
    severity: v.union(v.literal("info"), v.literal("warning"), v.literal("urgent")),
    title: v.string(),
    detail: v.string(),
    /** What to do about it, in one sentence. */
    next: v.string(),
    amountMicros: v.optional(v.number()),
    count: v.number(),
    state: v.union(v.literal("open"), v.literal("resolved")),
    firstAt: v.number(),
    lastAt: v.number(),
    resolvedAt: v.optional(v.number()),
    resolvedBy: v.optional(v.union(v.id("staff"), v.literal("system"))),
    resolution: v.optional(v.string()),
  })
    .index("by_key", ["key"])
    .index("by_state_last", ["state", "lastAt"])
    .index("by_owner_month", ["owner", "month"]),

  /** What a provider's invoice says a month cost, entered by staff, to compare with the ledger. */
  aiProviderInvoices: defineTable({ provider: v.string(), month: v.string(), micros: v.number(), source: v.string(), enteredBy: v.id("staff"), at: v.number() }).index("by_month_provider", ["month", "provider"]),

  /** When the ceiling began on this backend. One row, made by the first call it saw. Months before it are counted from older records. */
  aiBudgetStart: defineTable({ at: v.number() }),
};
