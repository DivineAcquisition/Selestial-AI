/**
 * The presenter demo's own records (docs/presenter/00-architecture.md). Written only on a backend that is the
 * presenter demo (convex/lib/presenter/identity.ts); on every other backend these tables stay empty.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const SCENARIOS = ["sales", "recruiter", "dispatch", "care", "quality", "retention", "marketing"] as const;
export type ScenarioId = (typeof SCENARIOS)[number];
export const scenarioValidator = v.union(...SCENARIOS.map((id) => v.literal(id)));

export const presenterTables = {
  /**
   * One demonstration run: a fresh copy of the fictional company, made for one presenter by a reset. Each run is
   * its own company, so work still scheduled for an earlier run can only ever touch that earlier company, which
   * is closed the moment it is replaced (status "retired") and then emptied.
   */
  presenterRuns: defineTable({
    /** The sign-in subject of the presenter the run belongs to. */
    presenter: v.string(),
    presenterEmail: v.string(),
    /** Set once the company exists. */
    companyId: v.optional(v.id("companies")),
    /** The dataset the run was built from (convex/lib/presenter/dataset.ts SEED_VERSION). */
    seedVersion: v.string(),
    /** The start of the company's local day the timeline was built for. "Today" in the dataset. */
    anchorDay: v.number(),
    timezone: v.string(),
    status: v.union(v.literal("seeding"), v.literal("ready"), v.literal("retired"), v.literal("failed")),
    /** What the seed wrote, by kind, so readiness can check nothing went missing. */
    counts: v.optional(v.record(v.string(), v.number())),
    problem: v.optional(v.string()),
    createdAt: v.number(),
    readyAt: v.optional(v.number()),
    retiredAt: v.optional(v.number()),
    /** When every record of the retired company had been removed. */
    purgedAt: v.optional(v.number()),
    /** How far removing a retired run's records has gone: which table, and where in it. */
    purge: v.optional(v.object({ phase: v.union(v.literal("scheduled"), v.literal("tables")), tableIndex: v.number(), cursor: v.union(v.string(), v.null()), removed: v.number(), cancelled: v.number() })),
    /** The company's simulated texting number. Inbound texts find the company by it. */
    smsNumber: v.optional(v.string()),
  })
    .index("by_presenter_created", ["presenter", "createdAt"])
    .index("by_company", ["companyId"])
    .index("by_status", ["status", "createdAt"])
    .index("by_status_purged", ["status", "purgedAt"]),

  /** Where a scenario stands in a run. Advancing moves `step` on only after the step's event really happened. */
  presenterScenarios: defineTable({
    companyId: v.id("companies"),
    runId: v.id("presenterRuns"),
    scenario: scenarioValidator,
    /** The index of the next step in the scenario's script. */
    step: v.number(),
    status: v.union(v.literal("running"), v.literal("done")),
    /** Records the scenario made or uses, by name (for example jobId), as ids. */
    refs: v.record(v.string(), v.string()),
    log: v.array(v.object({ at: v.number(), step: v.number(), kind: v.union(v.literal("setup"), v.literal("external"), v.literal("presenter"), v.literal("note")), words: v.string() })),
    startedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_scenario", ["companyId", "scenario"])
    .index("by_run", ["runId"]),

  /**
   * The simulated outbox: every text and email the demo would have sent, exactly as it would have read (links
   * included), and every reply the presenter simulated. Nothing here reached a provider.
   */
  presenterOutbox: defineTable({
    companyId: v.id("companies"),
    direction: v.union(v.literal("outbound"), v.literal("inbound")),
    channel: v.union(v.literal("sms"), v.literal("email")),
    /** Who: a phone number or an email address (always fictional in the demo). */
    address: v.string(),
    name: v.optional(v.string()),
    subject: v.optional(v.string()),
    body: v.string(),
    purpose: v.optional(v.string()),
    messageId: v.optional(v.id("messages")),
    scenario: v.optional(scenarioValidator),
    at: v.number(),
  }).index("by_company_at", ["companyId", "at"]),
};
