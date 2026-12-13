/**
 * The shared intelligence layer's own records (docs/intelligence/00-architecture.md). Three tables, each read through
 * an index that starts with companyId:
 *
 *  - situations: something happening across the business that more than one agent should know about, found by a
 *    deterministic check (never a model), kept open while the condition holds and resolved when it clears. One open
 *    row per company and key, so a check that runs again refreshes the row instead of opening a second one.
 *  - agentHandoffs: a typed task contract from one agent to another. It names the objective, the context it carries,
 *    the capabilities the receiver may use for it, its budget, what output is expected and how it is verified.
 *  - decisionRecords: a structured account of one decision: evidence with its source and kind, constraints,
 *    alternatives, what was chosen and why, the step-by-step checks and how reliable the result is. Never a model's
 *    private reasoning. A record may point at an agent runtime step (agentRunSteps) without changing that table.
 *
 * Continuous improvement adds improvementProposals and experiments, which are Selestial's and hold no company's
 * content, and experimentObservations, one company's tally for one shadow experiment.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { agentValidator, literals } from "../lib/statuses";
import { PROPOSAL_CATEGORIES } from "./improvement";

/** capacity_shortfall is found by the forecast (situations.ts); the rest by the shared detectors (detectors.ts). */
export const SITUATION_KINDS = ["capacity_shortfall", "inquiry_waiting", "quote_follow_up_due", "onboarding_blocks_staffing", "visit_uncovered", "repeat_quality_issues", "complaint_before_visit", "booking_pattern_stopped"] as const;
export const PROPOSAL_KINDS = ["often_skipped", "often_changed", "often_expires", "fails_when_carried_out", "situations_dismissed", "rarely_verified", "provider_failures", "missing_context"] as const;
export const PROPOSAL_STATUSES = ["open", "accepted", "rejected", "cleared"] as const;
export const EXPERIMENT_STATUSES = ["proposed", "running", "suspended", "stopped"] as const;
export type ExperimentStatus = (typeof EXPERIMENT_STATUSES)[number];
export type SituationKind = (typeof SITUATION_KINDS)[number];

export const SITUATION_STATUSES = ["open", "resolved", "dismissed"] as const;
export const SEVERITIES = ["watch", "warning", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** How much the evidence behind a finding can be trusted. Judged from the evidence, never from a model's own claim. */
export const RELIABILITY = ["high", "medium", "low"] as const;
export type ReliabilityLevel = (typeof RELIABILITY)[number];
export const reliabilityValidator = v.object({ level: literals(RELIABILITY), reasons: v.array(v.string()) });

/**
 * What a governed response did. `acted`: done within the agent's level. `awaiting_owner`: the level is Ask me first,
 * so a person decides. `observed`: the level is Off, paused or not on the plan, so nothing was done and the Owner
 * was only told. `held`: the evidence was not reliable enough to act on.
 */
export const RESPONSE_STATES = ["acted", "awaiting_owner", "observed", "held", "declined"] as const;
export type ResponseState = (typeof RESPONSE_STATES)[number];

/**
 * Verified outcome tracking (outcomes.ts). An action an agent took (or proposed) and what it was for are kept apart:
 * the action's evidence is what Selestial or a provider recorded doing; the outcome's evidence is a record someone
 * else made happen (a form submitted, a booking confirmed). A model never marks its own objective achieved.
 */
export const OUTCOME_WORKFLOWS = ["applicant_follow_up", "interview_coordination", "staffing_request", "quote_follow_up", "customer_issue", "retention_outreach"] as const;
export type OutcomeWorkflow = (typeof OUTCOME_WORKFLOWS)[number];
export const OUTCOME_STATES = ["proposed", "authorized", "attempted", "completed", "awaiting_evidence", "verified", "not_achieved", "unverifiable", "owner_needed"] as const;
export type OutcomeState = (typeof OUTCOME_STATES)[number];
/** `direct`: the outcome came through what the action carried (a reply, the invitation's own booking link). `associated`: it happened afterwards and may have other causes, so it is never counted as caused. */
export const ATTRIBUTIONS = ["direct", "associated"] as const;
const outcomeRefValidator = v.object({ table: v.string(), id: v.string() });

export const HANDOFF_STATUSES = ["open", "accepted", "done", "failed", "cancelled"] as const;
export type HandoffStatus = (typeof HANDOFF_STATUSES)[number];

/** The step results a process evaluation can give (Process Evaluation Engine). */
export const CHECK_STATUSES = ["passed", "needs_correction", "missing_information", "requires_approval", "blocked", "execution_failed"] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];
export const checkValidator = v.object({ name: v.string(), status: literals(CHECK_STATUSES), detail: v.string() });

/** Where a fact came from, and what kind of fact it is. An AI assumption is never stored as a verified fact. */
export const EVIDENCE_KINDS = ["verified", "owner_preference", "observation", "assumption"] as const;
export const evidenceValidator = v.object({
  fact: v.string(),
  kind: literals(EVIDENCE_KINDS),
  source: v.object({ table: v.string(), id: v.optional(v.string()), read: v.optional(v.string()) }),
  asOf: v.number(),
});

const capacityDayValidator = v.object({
  day: v.string(),
  availableMinutes: v.number(),
  committedMinutes: v.number(),
  openMinutes: v.number(),
  openVisits: v.number(),
  /** Committed and open work over what the ready team said it can work. Null when nobody can work that day. */
  utilization: v.union(v.number(), v.null()),
  shortMinutes: v.number(),
});

/** One service area short on one day (capacity.ts `forecastAreas`). */
const areaDayValidator = v.object({
  area: v.string(),
  day: v.string(),
  freeMinutes: v.number(),
  openMinutes: v.number(),
  shortMinutes: v.number(),
  /** Ready cleaners who serve the area. */
  cleaners: v.number(),
});

/** One skill short on one day (capacity.ts `forecastSkills`). */
const skillDayValidator = v.object({
  skill: v.string(),
  day: v.string(),
  freeMinutes: v.number(),
  openMinutes: v.number(),
  shortMinutes: v.number(),
  /** Ready cleaners who have the skill. */
  cleaners: v.number(),
});

export const intelligenceTables = {
  situations: defineTable({
    companyId: v.id("companies"),
    kind: literals(SITUATION_KINDS),
    /** One open row per company and key. */
    key: v.string(),
    status: literals(SITUATION_STATUSES),
    severity: literals(SEVERITIES),
    /** The agent whose lane found it. */
    observedBy: agentValidator,
    /** Agents that should hear about it. */
    concerns: v.array(agentValidator),
    title: v.string(),
    /** What happened and why it matters, in a sentence or two. */
    summary: v.string(),
    /** What Selestial is doing about it, and whether the Owner needs to do anything. */
    response: v.string(),
    responseState: literals(RESPONSE_STATES),
    reliability: reliabilityValidator,
    capacity: v.optional(
      v.object({
        horizonDays: v.number(),
        days: v.array(capacityDayValidator),
        /** Extra cleaner-days the busiest short day needs, at the team's average working day. */
        cleanersNeeded: v.number(),
        firstShortDay: v.string(),
        /** Areas short on a day, even when the company's total fits. Absent on rows found before areas were read. */
        areas: v.optional(v.array(areaDayValidator)),
        /** Skills short on a day. Absent on rows found before skills were read. */
        skills: v.optional(v.array(skillDayValidator)),
        /** Ways out, tried on a copy of the forecast (simulate.ts). Never carried out by Selestial. */
        options: v.optional(
          v.array(
            v.object({
              kind: v.union(v.literal("add_one"), v.literal("add_needed"), v.literal("move_visits")),
              label: v.string(),
              clears: v.boolean(),
              shortDaysLeft: v.number(),
              shortMinutesLeft: v.number(),
              cleanersAdded: v.optional(v.number()),
              moves: v.optional(v.array(v.object({ from: v.string(), to: v.string() }))),
              /** What must be true, and checked again, before anyone acts on it. Absent on rows found before. */
              evidenceNeeded: v.optional(v.array(v.string())),
            }),
          ),
        ),
        /** How to read the options (simulate.ts assessmentFor). Absent on rows found before it was written. */
        assessment: v.optional(
          v.object({
            current: v.string(),
            inputs: v.array(v.string()),
            assumptions: v.array(v.string()),
            modeled: v.array(v.string()),
            notModeled: v.array(v.string()),
          }),
        ),
      }),
    ),
    /**
     * A detector's grouped finding (detectors.ts): how many records show it, up to ten of them with the fact each
     * shows, and whether every record needed could be read (`partial` says what could not).
     */
    findings: v.optional(
      v.object({
        count: v.number(),
        items: v.array(v.object({ label: v.string(), fact: v.string(), source: v.object({ table: v.string(), id: v.string() }), asOf: v.number() })),
        dataState: v.union(v.literal("confirmed"), v.literal("partial")),
        missing: v.array(v.string()),
        href: v.string(),
      }),
    ),
    rulesVersion: v.string(),
    handoffId: v.optional(v.id("agentHandoffs")),
    /** The task a person decides on, when the level is Ask me first. */
    ownerTaskId: v.optional(v.id("tasks")),
    decisionId: v.optional(v.id("decisionRecords")),
    firstSeenAt: v.number(),
    lastSeenAt: v.number(),
    closedAt: v.optional(v.number()),
    closedBy: v.optional(v.union(v.literal("condition_cleared"), v.literal("owner"))),
  })
    .index("by_company_key_status", ["companyId", "key", "status"])
    .index("by_company_status_seen", ["companyId", "status", "lastSeenAt"])
    .index("by_status_seen", ["status", "lastSeenAt"]),

  agentHandoffs: defineTable({
    companyId: v.id("companies"),
    from: agentValidator,
    to: agentValidator,
    /** What kind of contract this is, e.g. "staffing_need". */
    kind: v.string(),
    objective: v.string(),
    /** The facts the receiver needs, small and structured. Never message text from outside the company. */
    context: v.record(v.string(), v.union(v.string(), v.number(), v.boolean(), v.null())),
    /** What the receiver may do for it: action keys from the permission catalog. Its own levels still apply. */
    capabilities: v.array(v.string()),
    expectedOutput: v.string(),
    verification: v.string(),
    budget: v.object({ maxSteps: v.number(), maxCostMicros: v.number(), timeoutMs: v.number() }),
    /** How many handoffs deep this one is. A handoff may not start another past MAX_HANDOFF_DEPTH. */
    depth: v.number(),
    parentId: v.optional(v.id("agentHandoffs")),
    situationId: v.optional(v.id("situations")),
    /** The receiver's work item: a task in its lane, so the existing screens show it. */
    taskId: v.optional(v.id("tasks")),
    /** The runtime run that took it, where the Owner turned the runtime on for the receiver. */
    runId: v.optional(v.id("agentRuns")),
    dedupKey: v.string(),
    status: literals(HANDOFF_STATUSES),
    outcome: v.optional(v.string()),
    /** The records the work is about, e.g. the situation or the customer. Absent on contracts opened before 2026-12-10. */
    related: v.optional(v.array(v.object({ table: v.string(), id: v.string() }))),
    /** When the facts in `context` were read. The receiver reads its own records again before acting. */
    evidenceAsOf: v.optional(v.number()),
    /** When the work is due: the receiver's task's due time. */
    deadlineAt: v.optional(v.number()),
    /** Who holds the work now: the receiving agent's run, or the Owner when the receiver is not switched on. */
    holder: v.optional(v.union(v.literal("agent"), v.literal("owner"))),
    /**
     * The specialized workflow that carries the work out, when the contract records an existing handoff
     * (contracts.ts): onboarding, a Care hand-off, a Retention case. That workflow keeps its own records, tasks and
     * permissions; the contract is the common account of who has what, by when, and how it ended.
     */
    specialized: v.optional(v.object({ table: v.string(), id: v.string() })),
    /** What closed it: the evidence of completion, or why it was escalated. */
    closingEvidence: v.optional(v.object({ kind: v.string(), words: v.string(), ref: v.optional(v.object({ table: v.string(), id: v.string() })) })),
    createdAt: v.number(),
    closedAt: v.optional(v.number()),
  })
    .index("by_company_dedup", ["companyId", "dedupKey"])
    .index("by_company_to_status", ["companyId", "to", "status"])
    .index("by_company_task", ["companyId", "taskId"])
    /** Staff's view across companies (api.ts `staffOverview`). */
    .index("by_status_created", ["status", "createdAt"]),

  decisionRecords: defineTable({
    companyId: v.id("companies"),
    agent: agentValidator,
    situationId: v.optional(v.id("situations")),
    runId: v.optional(v.id("agentRuns")),
    stepId: v.optional(v.id("agentRunSteps")),
    objective: v.string(),
    evidence: v.array(evidenceValidator),
    constraints: v.array(v.string()),
    assumptions: v.array(v.string()),
    alternatives: v.array(v.object({ option: v.string(), chosen: v.boolean(), why: v.string() })),
    selected: v.string(),
    rationale: v.string(),
    approvalsRequired: v.array(v.string()),
    expectedOutcome: v.string(),
    verification: v.array(v.string()),
    checks: v.array(checkValidator),
    reliability: reliabilityValidator,
    /** Which reasoning level decided it, and with what (Compute Router). "deterministic" means code, no model. */
    compute: v.object({ level: v.number(), tier: v.string(), model: v.optional(v.string()), costMicros: v.number() }),
    rulesVersion: v.string(),
    createdAt: v.number(),
  })
    .index("by_company_situation", ["companyId", "situationId"])
    .index("by_company_agent_created", ["companyId", "agent", "createdAt"])
    .index("by_company_step", ["companyId", "stepId"])
    /** Staff's view across companies (api.ts `staffOverview`). */
    .index("by_created", ["createdAt"]),

  // ── Continuous improvement (improvement.ts). Platform-wide: counts across companies, no company's content. ──────
  /** A pattern in what people did with agents' work, for Selestial staff to look at. Never adopted on its own. */
  improvementProposals: defineTable({
    /** One row per pattern ("often_skipped:<action>"): a later review refreshes it instead of adding another. */
    key: v.string(),
    kind: literals(PROPOSAL_KINDS),
    /** Where the fix would sit (improvement.ts CATEGORY_OF). Absent on rows written before categories. */
    category: v.optional(literals(PROPOSAL_CATEGORIES)),
    agent: agentValidator,
    action: v.optional(v.string()),
    title: v.string(),
    recommendation: v.string(),
    /** Counts only, over the window, across at least two companies. Reasons are labels from the fixed lists. */
    evidence: v.object({
      windowDays: v.number(),
      decided: v.number(),
      matched: v.number(),
      rate: v.number(),
      companies: v.number(),
      reasons: v.array(v.object({ label: v.string(), count: v.number() })),
    }),
    /** open: waiting on staff. accepted: staff will act on it. rejected: staff decided not to. cleared: the pattern went away. */
    status: literals(PROPOSAL_STATUSES),
    decidedBy: v.optional(v.id("staff")),
    note: v.optional(v.string()),
    rulesVersion: v.string(),
    firstSeenAt: v.number(),
    lastSeenAt: v.number(),
    closedAt: v.optional(v.number()),
  })
    .index("by_key", ["key"])
    .index("by_status_seen", ["status", "lastSeenAt"]),

  /**
   * What happened after agents' work, per agent, across companies, as of one review (improvement.ts measuresFrom).
   * Counts only. An agent seen at fewer than two companies is left out. Observation only: nothing reads it to act.
   */
  /**
   * Whether a company is one of Selestial's own or an internal test company (internal.ts): one row per change, set by a
   * staff admin with a note. The newest row is in force; the rest are its history.
   */
  internalCompanyMarks: defineTable({
    companyId: v.id("companies"),
    internal: v.boolean(),
    by: v.id("staff"),
    note: v.string(),
    at: v.number(),
  }).index("by_company_at", ["companyId", "at"]),

  improvementMeasures: defineTable({
    at: v.number(),
    rulesVersion: v.string(),
    windowDays: v.number(),
    capped: v.boolean(),
    agents: v.array(
      v.object({
        agent: agentValidator,
        companies: v.number(),
        closed: v.number(),
        verified: v.number(),
        notAchieved: v.number(),
        unverifiable: v.number(),
        repeated: v.number(),
        medianHoursToVerified: v.union(v.number(), v.null()),
        corrections: v.number(),
        decided: v.number(),
        approvalRate: v.union(v.number(), v.null()),
        runsDone: v.number(),
        runsFailed: v.number(),
        providerFailures: v.number(),
        costMicrosPerVerified: v.union(v.number(), v.null()),
        optOuts: v.number(),
        bounced: v.number(),
        gaps: v.number(),
      }),
    ),
    withheld: v.number(),
    customerIssues: v.number(),
    companyPreferences: v.number(),
  }).index("by_at", ["at"]),

  /**
   * A shadow experiment: alternative capacity thresholds judged next to the live ones on a sample of companies. It
   * records only how the two judgements compare. It never opens a situation, hands off work or tells anyone.
   */
  experiments: defineTable({
    key: v.string(),
    subject: v.literal("capacity_rules"),
    hypothesis: v.string(),
    /** The live rules it is compared with, by version. */
    baselineVersion: v.string(),
    variant: v.object({ nearCapacity: v.number(), criticalWithinDays: v.number() }),
    /** The share of companies in the sample, in basis points (at most improvement.ts EXPERIMENT_LIMITS.maxExposureBps). */
    exposureBps: v.number(),
    guardrail: v.object({ maxVariantOnlyRate: v.number(), minPasses: v.number() }),
    status: literals(EXPERIMENT_STATUSES),
    createdBy: v.id("staff"),
    approvedBy: v.optional(v.id("staff")),
    startedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    endedBy: v.optional(v.union(v.literal("staff"), v.literal("guardrail"), v.literal("time"))),
    endedWhy: v.optional(v.string()),
    /** The last tally of its observations (improvementJobs.ts `review`). */
    results: v.optional(v.object({ companies: v.number(), passes: v.number(), agree: v.number(), variantOnly: v.number(), baselineOnly: v.number(), severityDiffers: v.number(), at: v.number() })),
    createdAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_status", ["status"]),

  /** One company's tally for one experiment. One row per pair, updated in place, so companies never contend. */
  experimentObservations: defineTable({
    companyId: v.id("companies"),
    experimentId: v.id("experiments"),
    passes: v.number(),
    agree: v.number(),
    variantOnly: v.number(),
    baselineOnly: v.number(),
    severityDiffers: v.number(),
    lastAt: v.number(),
  })
    .index("by_company_experiment", ["companyId", "experimentId"])
    .index("by_experiment", ["experimentId"]),

  /** One tracked action and its outcome (outcomes.ts). One open row per company, workflow and key. */
  outcomeRecords: defineTable({
    companyId: v.id("companies"),
    workflow: literals(OUTCOME_WORKFLOWS),
    agent: agentValidator,
    /** What the outcome is about, e.g. "application:<id>" or "customer:<id>". */
    key: v.string(),
    state: literals(OUTCOME_STATES),
    /** True while the row can still change; false once verified, not achieved or unverifiable. */
    open: v.boolean(),
    /** The person or record the owner knows it by, captured when it opened. */
    about: v.string(),
    /** The latest action and its evidence. Repeated actions on the same key add to `attempts`. */
    action: v.object({ kind: v.string(), ref: outcomeRefValidator, at: v.number() }),
    attempts: v.number(),
    outcome: v.optional(v.object({ kind: v.string(), ref: v.optional(outcomeRefValidator), at: v.number(), attribution: literals(ATTRIBUTIONS) })),
    /** What the owner reads, in a sentence or two. */
    summary: v.string(),
    /** When Selestial stops waiting for outcome evidence. */
    windowEndsAt: v.number(),
    handoffId: v.optional(v.id("agentHandoffs")),
    situationId: v.optional(v.id("situations")),
    history: v.array(v.object({ state: literals(OUTCOME_STATES), at: v.number(), words: v.string() })),
    rulesVersion: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    closedAt: v.optional(v.number()),
  })
    .index("by_company_workflow_key_open", ["companyId", "workflow", "key", "open"])
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_company_agent_updated", ["companyId", "agent", "updatedAt"])
    .index("by_company_handoff", ["companyId", "handoffId"])
    .index("by_open_window", ["open", "windowEndsAt"]),
};
