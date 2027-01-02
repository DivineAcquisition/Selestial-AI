/**
 * Selestial's operational records (docs/operations/02-incidents.md). These are Selestial's own records
 * about the service, read in the staff Operations workspace:
 *
 *  - incidents         one tracked problem, found again by its key, closed only once its check finds it gone
 *  - incidentUpdates   what happened to an incident, in order: opened, state changes, recovery seen, notes
 *  - monitorChecks     when each check last started and last finished, so a check that stopped shows as stale
 *  - opsSignals        failures that leave no record of their own (a provider callback that could not be
 *                      processed, a screen's failure it could only report), kept a week for the checks to read
 *
 * Nothing here holds a secret, a token or a message body. Recipients and addresses are masked.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { areaValidator, checkValidator, kindValidator, severityValidator, stateValidator } from "./catalog";

export const relatedValidator = v.object({ table: v.string(), id: v.string() });

export const operationsTables = {
  incidents: defineTable({
    /** The condition this is, so the same problem found again updates this row (for example mailbox_reconnect:<connection id>). */
    key: v.string(),
    check: checkValidator,
    kind: kindValidator,
    area: areaValidator,
    /** Absent: a platform incident, about Selestial or a provider rather than one company. */
    companyId: v.optional(v.id("companies")),
    /** A company's incident that is part of a shared one (one provider failing for several companies). */
    parentId: v.optional(v.id("incidents")),
    /** The provider involved, when there is one: google, telnyx, resend, autumn, gmail, microsoft... */
    provider: v.optional(v.string()),
    severity: severityValidator,
    state: stateValidator,
    /** For staff: what is wrong, in one line. */
    title: v.string(),
    /** What business activity it blocks, in plain words. */
    impact: v.string(),
    /** The next thing that should happen, and by whom. */
    nextAction: v.string(),
    /** Provider states and codes for staff. Never a secret or a message body. */
    diagnostics: v.optional(v.string()),
    /** The records it is about, most recent first, at most MAX_RELATED. */
    related: v.array(relatedValidator),
    /** How many records showed the condition the last time the check looked. */
    occurrences: v.number(),
    /** Automatic recovery attempts seen on those records (retries, settlement attempts, read failures). */
    recoveryAttempts: v.number(),
    firstSeenAt: v.number(),
    lastSeenAt: v.number(),
    /** When its check last confirmed the condition was still there. */
    lastCheckedAt: v.number(),
    /** When this open period began: set on opening and on reopening, so notices are once per period. */
    openedAt: v.optional(v.number()),
    /**
     * Who has been told during this open period (convex/lib/operations/notify.ts), so nobody is told twice:
     * the owner that they must act, that work is interrupted, that Selestial's team took over, whether an
     * email went, and whether staff were alerted. Cleared when it reopens.
     */
    notified: v.optional(
      v.object({
        action: v.optional(v.number()),
        interruption: v.optional(v.number()),
        escalated: v.optional(v.number()),
        emailed: v.optional(v.number()),
        staff: v.optional(v.number()),
        support: v.optional(v.number()),
      }),
    ),
    assignedTo: v.optional(v.id("staff")),
    /** Times it was found again after being resolved (section 29: shown as Reopened while open). */
    reopens: v.optional(v.number()),
    /** The release running when it opened or last reopened (SELESTIAL_RELEASE on the backend), when one is set. */
    release: v.optional(v.string()),
    /** 0 while open; when it was resolved. */
    resolvedAt: v.number(),
    resolvedBy: v.optional(v.union(v.literal("system"), v.id("staff"))),
    resolution: v.optional(v.string()),
    /** What showed it was resolved: the check that found the condition gone, or the staff member's reason. */
    evidence: v.optional(v.string()),
    /** Closed because its reports stopped, not because anything showed the problem gone. Shown as "No further reports", never as fixed. */
    closedQuiet: v.optional(v.boolean()),
    updatedAt: v.number(),
  })
    .index("by_key_resolved", ["key", "resolvedAt"])
    .index("by_check_resolved", ["check", "resolvedAt"])
    .index("by_resolved_seen", ["resolvedAt", "lastSeenAt"])
    .index("by_company_resolved", ["companyId", "resolvedAt", "lastSeenAt"])
    .index("by_parent", ["parentId", "resolvedAt"])
    .index("by_kind_resolved", ["kind", "resolvedAt", "lastSeenAt"]),

  incidentUpdates: defineTable({
    incidentId: v.id("incidents"),
    kind: v.union(
      v.literal("opened"),
      v.literal("reopened"),
      v.literal("state"),
      v.literal("severity"),
      v.literal("recovery"),
      v.literal("grouped"),
      v.literal("assigned"),
      v.literal("note"),
      v.literal("resolved"),
    ),
    words: v.string(),
    /** The state it moved to, for opened, reopened, state and resolved: what the owner's timeline is written from. */
    state: v.optional(stateValidator),
    by: v.union(v.literal("system"), v.id("staff")),
    at: v.number(),
  }).index("by_incident_at", ["incidentId", "at"]),

  /**
   * Alerts waiting to go to Selestial staff, grouped into one message per person each time the sender runs
   * (convex/lib/operations/alerts.ts). One per incident and reason per open period.
   */
  staffAlerts: defineTable({
    incidentId: v.id("incidents"),
    reason: v.union(v.literal("critical"), v.literal("needs_staff"), v.literal("recovery_exhausted"), v.literal("owner_asked")),
    at: v.number(),
    /** 0 while waiting; when it went out. */
    sentAt: v.number(),
  })
    .index("by_sent_at", ["sentAt", "at"])
    .index("by_incident_at", ["incidentId", "at"]),

  /** One row: who staff alerts reach and when, set by a staff admin (lib/operations/alertSettings.ts). */
  alertSettings: defineTable({
    minSeverity: v.union(v.literal("critical"), v.literal("high"), v.literal("medium")),
    /** Absent: every active admin and support member. */
    recipients: v.optional(v.array(v.id("staff"))),
    textCritical: v.boolean(),
    cooldownMinutes: v.number(),
    updatedBy: v.id("staff"),
    updatedAt: v.number(),
  }),

  /**
   * One row: whether staff alerts are reaching anyone (convex/operations.ts sendStaffAlerts). An alert is
   * marked sent only when a person was reached; otherwise it stays waiting and this says since when and why.
   */
  alertDelivery: defineTable({
    lastAttemptAt: v.number(),
    lastDeliveredAt: v.optional(v.number()),
    /** Set while no alert is reaching anyone; cleared by the next delivery. */
    failingSince: v.optional(v.number()),
    /** A reason code (convex/lib/operations/alerts.ts AlertProblem). Never an address or a key. */
    problem: v.optional(v.string()),
  }),

  monitorChecks: defineTable({
    check: checkValidator,
    /** When the scheduler last asked for it. */
    lastStartedAt: v.number(),
    /** When it last finished. A start much later than the last finish means it is failing. */
    lastFinishedAt: v.optional(v.number()),
    /** Conditions it found the last time it finished. */
    found: v.optional(v.number()),
  }).index("by_check", ["check"]),

  /**
   * A restore's lock-down (convex/restoration.ts, docs/operations/05-recovery-runbook.md): every company's
   * outbound sending suspended and agents paused until provider state is reconciled, with what each
   * company had before, so release puts back exactly that.
   */
  lockdowns: defineTable({
    reason: v.string(),
    startedAt: v.number(),
    releasedAt: v.optional(v.number()),
    releaseNote: v.optional(v.string()),
  }).index("by_started", ["startedAt"]),

  lockdownCompanies: defineTable({
    lockdownId: v.id("lockdowns"),
    companyId: v.id("companies"),
    priorSuspendedAt: v.optional(v.number()),
    priorPausedAgents: v.array(v.string()),
    /** The suspension time the lock-down itself wrote, when the company was not suspended before. Release clears only this. */
    suspendedAtSet: v.optional(v.number()),
    /** When staff suspended or unsuspended the company during the lock-down: release then leaves it as staff left it. */
    staffDecidedAt: v.optional(v.number()),
  })
    .index("by_lockdown_company", ["lockdownId", "companyId"])
    .index("by_lockdown", ["lockdownId"]),

  /**
   * One circuit breaker per Selestial-wide sending provider (convex/lib/providerBreaker.ts): closed while it answers;
   * open after repeated failures, when sends wait with their content kept and one test send is let through at
   * `probeAt`; closed again by the first success. Holds no request or answer, only counts, times and one line.
   */
  providerBreakers: defineTable({
    provider: v.string(),
    state: v.union(v.literal("closed"), v.literal("open")),
    /** Retryable failures in a row (reset by any success). */
    failures: v.number(),
    /** Times it has opened, or a probe has failed, in this outage: sets the wait before the next probe. */
    opens: v.number(),
    openedAt: v.optional(v.number()),
    /** When the next test send may go. */
    probeAt: v.optional(v.number()),
    lastFailureAt: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    /** The last failure's first line, without request contents. */
    lastProblem: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_provider", ["provider"])
    .index("by_state", ["state"]),

  /**
   * When each provider last called in and was believed: the only proof a webhook's signing secret works. One row per
   * route (its first two path segments, never a query or an id), written at most every ten minutes. No contents.
   */
  providerCallbacks: defineTable({
    route: v.string(),
    lastAcceptedAt: v.number(),
  }).index("by_route", ["route"]),

  opsSignals: defineTable({
    /**
     * `webhook_failed`: a provider callback threw. `provider_probe`: the hourly read-only check of a provider
     * account (convex/providerHealth.ts): its key works, it answers, and what balance it has left.
     * `client_failure`: a screen hit a failure it could only report (convex/clientFailures.ts). Its source is
     * the failure's fingerprint (area, kind, route with identifiers removed) and its detail the refusal's code.
     * `site_probe`: whether Selestial's own website answered this backend (convex/siteWatch.ts).
     * `ai_account`: whether Selestial's account with an AI provider can pay, one row per provider (lib/ai/account.ts).
     */
    kind: v.union(v.literal("webhook_failed"), v.literal("provider_probe"), v.literal("client_failure"), v.literal("ai_account"), v.literal("site_probe")),
    /** Where it happened, for example the webhook path /webhooks/telnyx, or the provider probed. */
    source: v.string(),
    /** The error's first line, without request contents. */
    detail: v.string(),
    at: v.number(),
    /** A probe's answer: the key works, the key is refused, or the provider couldn't be reached. */
    outcome: v.optional(v.union(v.literal("ok"), v.literal("refused"), v.literal("unreachable"))),
    /** What the provider account can still spend, in units of $0.0001 (USD only). */
    balanceUnits: v.optional(v.number()),
    /**
     * A client failure's reporter and workspace, each as a one-way hash, so a check can count how many people
     * and companies hit it without the signal naming anyone.
     */
    reporter: v.optional(v.string()),
    workspace: v.optional(v.string()),
    /** Shown to a person who asked for help with a failure before their company can open support requests. Random; it names nobody. */
    reference: v.optional(v.string()),
  }).index("by_kind_at", ["kind", "at"]),
};
