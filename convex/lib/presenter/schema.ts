/**
 * The presenter demo's own records (docs/presenter/00-architecture.md). Written only on a backend that is the
 * presenter demo (convex/lib/presenter/identity.ts); on every other backend these tables stay empty.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { internalRoleValidator } from "./roles";

export const SCENARIOS = ["sales", "recruiter", "dispatch", "care", "quality", "retention", "marketing", "prospector", "team"] as const;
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
   * Who may use this internal backend (the demo or the sandbox), beyond the bootstrap Founders its settings name
   * (DEMO_PRESENTERS on the demo, SANDBOX_FOUNDERS on the sandbox). One row per email. Production never writes or
   * reads it. See convex/internalAccess.ts and docs/environments/03-access.md.
   */
  internalAccess: defineTable({
    /** Lower-cased sign-in email. Access needs this address, confirmed, in the environment's own sign-in service. */
    email: v.string(),
    name: v.optional(v.string()),
    role: internalRoleValidator,
    /** invited: may sign in, has not yet. active: has signed in. suspended: paused, may be restored. revoked: gone for good. */
    status: v.union(v.literal("invited"), v.literal("active"), v.literal("suspended"), v.literal("revoked")),
    invitedBy: v.string(),
    invitedAt: v.number(),
    /** The sign-in service's invitation, once one was sent from the site (src/app/app/internal-access-actions.ts). */
    invitation: v.optional(v.object({ id: v.string(), sentAt: v.number(), sends: v.number() })),
    userId: v.optional(v.string()),
    firstSignInAt: v.optional(v.number()),
    lastActiveAt: v.optional(v.number()),
    suspendedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_email", ["email"])
    .index("by_status", ["status", "updatedAt"]),

  /** Every change to access and every reset on an internal backend, newest last. Never holds a secret. */
  internalAudit: defineTable({
    at: v.number(),
    /** The email of whoever did it, or "system". */
    actor: v.string(),
    action: v.string(),
    target: v.optional(v.string()),
    detail: v.optional(v.string()),
  }).index("by_at", ["at"]),

  /**
   * The sandbox's live-AI switch and limits (docs/environments/04-live-ai.md). One row; none means off. Enforced at
   * the backend's network boundary (lib/presenter/sandboxAi.ts), so no code path calls a model around them.
   */
  sandboxAiSettings: defineTable({
    key: v.literal("settings"),
    enabled: v.boolean(),
    /** The emergency pause: every live call is refused while set, whatever else says. */
    paused: v.boolean(),
    pauseReason: v.optional(v.string()),
    monthlyCents: v.number(),
    dailyCents: v.number(),
    /** The most a single call may ask the model to write (max_tokens). */
    maxOutputTokensPerCall: v.number(),
    /** The models a live call may name. Empty: any model the product routes to. */
    models: v.array(v.string()),
    updatedBy: v.string(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  /** What each live model call in the sandbox cost, for the caps and the cost report. */
  sandboxAiSpend: defineTable({
    at: v.number(),
    /** YYYY-MM-DD (UTC). */
    day: v.string(),
    /** YYYY-MM (UTC). */
    month: v.string(),
    /** The provider host it went to. */
    host: v.string(),
    model: v.string(),
    /** The provider reported usage (false: a stream or an error, charged at the conservative per-call estimate). */
    measured: v.boolean(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    cents: v.number(),
  })
    .index("by_month", ["month", "at"])
    .index("by_day", ["day", "at"]),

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
