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

export const SITUATION_KINDS = ["capacity_shortfall"] as const;
export const PROPOSAL_KINDS = ["often_skipped", "often_changed", "often_expires", "fails_when_carried_out", "situations_dismissed"] as const;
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
    kind: v.literal("capacity_shortfall"),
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
            }),
          ),
        ),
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
};
