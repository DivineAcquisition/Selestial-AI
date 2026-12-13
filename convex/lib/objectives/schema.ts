/**
 * Objectives (docs/objectives/00-architecture.md): what an owner asked the team to accomplish, the plan they
 * approved for it, the evidence from business records of how close it is, and what happened along the way.
 *
 * Four tables, each read through an index that starts with the company or the objective:
 *
 *  - objectives: the request, its measurable definition, lifecycle (draft → active ⇄ paused → completed or
 *    cancelled → archived), health (separate from lifecycle: an active objective can be at risk) and result.
 *  - objectiveRevisions: every version of the definition and its bounded, typed plan. Activation binds to one
 *    revision and its `bindsTo` hash; a later edit makes a new draft revision, so nothing stale can run.
 *  - objectiveEvidence: one row per business record and milestone the objective counted or noticed, with the
 *    source record, when it happened and when it was observed. A reversal keeps the row and says why.
 *  - objectiveEvents: the objective's own history, linking to records rather than copying their content.
 *
 * Everything is additive: no existing table changes shape, and agent runs carry an optional reference back.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { agentValidator, literals } from "../statuses";

export const OBJECTIVE_TYPES = ["once", "target", "standard"] as const;
export type ObjectiveType = (typeof OBJECTIVE_TYPES)[number];

export const LIFECYCLES = ["draft", "active", "paused", "completed", "cancelled", "archived"] as const;
export type Lifecycle = (typeof LIFECYCLES)[number];
export const OPEN_LIFECYCLES: readonly Lifecycle[] = ["active", "paused"];

/** How progress looks against time. Never derived from a model's own claim. */
export const HEALTHS = ["not_started", "on_track", "at_risk", "behind", "blocked", "insufficient_data", "met"] as const;
export type Health = (typeof HEALTHS)[number];

export const RESULTS = ["achieved", "partially_met", "missed", "unverified"] as const;
export type Result = (typeof RESULTS)[number];

export const STEP_STATES = ["pending", "running", "waiting_owner", "done", "blocked", "skipped"] as const;
export type StepState = (typeof STEP_STATES)[number];

export const REVISION_STATES = ["draft", "active", "superseded", "discarded"] as const;

/** "add": this many more than the baseline. "reach": this total. Owners mean different things; both are explicit. */
export const targetValidator = v.object({ mode: v.union(v.literal("add"), v.literal("reach")), amount: v.number(), unit: v.string() });
export type Target = typeof targetValidator.type;

/** Typed scope, one optional field per kind of limit. A kind reads only the fields it declares. */
export const scopeValidator = v.object({
  needId: v.optional(v.id("hiringNeeds")),
  place: v.optional(v.string()),
  /** Postal codes. */
  areas: v.optional(v.array(v.string())),
  /** 0 Sunday … 6 Saturday, on the company's clock. */
  weekdays: v.optional(v.array(v.number())),
  /** Hours ahead of the visit at which coverage is checked (Dispatch). */
  checkpointHours: v.optional(v.number()),
  exclusions: v.optional(v.array(v.string())),
});
export type Scope = typeof scopeValidator.type;

export const factValidator = v.object({ label: v.string(), value: v.string(), source: v.optional(v.string()) });
export type Fact = typeof factValidator.type;

export const linkValidator = v.object({ label: v.string(), href: v.string() });

export const stepValidator = v.object({
  key: v.string(),
  agent: agentValidator,
  title: v.string(),
  detail: v.string(),
  /** Catalog actions this step may take. The agent's own levels and approvals still decide each one. */
  actions: v.array(v.string()),
  dependsOn: v.array(v.string()),
  /** What makes the step done, checked against records. */
  completion: v.string(),
  state: literals(STEP_STATES),
  runId: v.optional(v.id("agentRuns")),
  /** Hours between checks while the step is running. */
  cadenceHours: v.optional(v.number()),
  attempts: v.optional(v.number()),
  updatedAt: v.optional(v.number()),
});
export type Step = typeof stepValidator.type;

const actorValidator = v.object({
  kind: v.union(v.literal("member"), v.literal("agent"), v.literal("system"), v.literal("staff")),
  memberId: v.optional(v.id("members")),
  agent: v.optional(agentValidator),
});

export const objectiveTables = {
  objectives: defineTable({
    companyId: v.id("companies"),
    /** The registry key (lib/objectives/registry.ts), e.g. "recruiter.ready_cleaners". */
    kind: v.string(),
    type: literals(OBJECTIVE_TYPES),
    title: v.string(),
    /** The owner's own words, kept as asked. */
    request: v.string(),
    createdBy: v.id("members"),
    /** Who is answerable for decisions the objective needs. */
    responsible: v.id("members"),
    lead: agentValidator,
    agents: v.array(agentValidator),
    metric: v.object({ key: v.string(), version: v.number(), unit: v.string(), label: v.string() }),
    scope: scopeValidator,
    timezone: v.string(),
    target: targetValidator,
    /** Read at activation from records, with when and from what. Absent until then, or when it could not be read. */
    baseline: v.optional(v.object({ value: v.number(), at: v.number(), source: v.string(), complete: v.boolean() })),
    deadline: v.optional(v.number()),
    /** The deadline as the owner reads it, on the company's clock: "2027-03-21". */
    deadlineDay: v.optional(v.string()),
    /** For a standard: the review window in days. */
    windowDays: v.optional(v.number()),
    constraints: v.array(v.string()),
    ownerKeeps: v.array(v.string()),
    lifecycle: literals(LIFECYCLES),
    health: literals(HEALTHS),
    result: v.optional(literals(RESULTS)),
    /** The latest measurement: counted from evidence, never from an agent's claim. */
    current: v.optional(v.object({ value: v.number(), at: v.number(), complete: v.boolean() })),
    /** The newest revision number (a draft while being changed). */
    revision: v.number(),
    /** The revision that is running, once activated. */
    activeRevision: v.optional(v.number()),
    /** Bumped on pause, cancel and revision: work started under an older token stops at its next check. */
    workToken: v.number(),
    /** The one thing the owner should look at now, if any. */
    blocker: v.optional(v.object({ kind: v.string(), words: v.string(), impact: v.string(), action: v.optional(linkValidator), since: v.number() })),
    nextStep: v.optional(v.string()),
    /** The last measurement's picture and reasoning, so screens read it without measuring again. */
    progress: v.optional(v.object({ funnel: v.array(v.object({ label: v.string(), value: v.number() })), pipeline: v.union(v.number(), v.null()), healthWhy: v.string() })),
    nextEvaluationAt: v.optional(v.number()),
    lastEvaluatedAt: v.optional(v.number()),
    lastEvidenceAt: v.optional(v.number()),
    /** A wake already scheduled for this time: events in between don't schedule another. */
    wakeAt: v.optional(v.number()),
    pausedUntil: v.optional(v.number()),
    /** The draft a chat request opened, so a double press or a repeated message reuses it. */
    dedupKey: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    activatedAt: v.optional(v.number()),
    activatedBy: v.optional(v.id("members")),
    closedAt: v.optional(v.number()),
    summary: v.optional(v.string()),
  })
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_company_lifecycle_updated", ["companyId", "lifecycle", "updatedAt"])
    .index("by_company_kind_lifecycle", ["companyId", "kind", "lifecycle"])
    .index("by_company_dedup", ["companyId", "dedupKey"])
    .index("by_lifecycle_next", ["lifecycle", "nextEvaluationAt"]),

  objectiveRevisions: defineTable({
    companyId: v.id("companies"),
    objectiveId: v.id("objectives"),
    revision: v.number(),
    state: literals(REVISION_STATES),
    title: v.string(),
    target: targetValidator,
    scope: scopeValidator,
    deadline: v.optional(v.number()),
    deadlineDay: v.optional(v.string()),
    windowDays: v.optional(v.number()),
    constraints: v.array(v.string()),
    steps: v.array(stepValidator),
    ownerKeeps: v.array(v.string()),
    /** What Selestial will do first, in a sentence. */
    firstActions: v.string(),
    /** What the plan was built from, each with where it came from. */
    facts: v.array(factValidator),
    /** What is missing and matters, in plain words. */
    gaps: v.array(v.string()),
    /** Actions that will wait for a person, by name. */
    approvals: v.array(v.string()),
    /** Expected usage in the company's existing units, or why it can't be estimated. */
    usage: v.object({ words: v.string(), credits: v.union(v.number(), v.null()) }),
    /** One question at a time, with quick choices, while something consequential is unknown. */
    question: v.optional(v.object({ key: v.string(), text: v.string(), choices: v.array(v.string()) })),
    /** What activation binds to: a hash of the definition and plan. */
    bindsTo: v.string(),
    /** Why this revision exists ("Asked in chat", "Target changed from 3 to 4"). */
    reason: v.string(),
    createdBy: v.id("members"),
    createdAt: v.number(),
    activatedAt: v.optional(v.number()),
    activatedBy: v.optional(v.id("members")),
  }).index("by_objective_revision", ["objectiveId", "revision"]),

  objectiveEvidence: defineTable({
    companyId: v.id("companies"),
    objectiveId: v.id("objectives"),
    /** One row per record and milestone: `${table}:${id}:${milestone}`. */
    key: v.string(),
    table: v.string(),
    recordId: v.string(),
    milestone: v.string(),
    label: v.string(),
    /** Counted toward the target, or noticed as progress only. */
    counted: v.boolean(),
    reason: v.string(),
    value: v.number(),
    eventAt: v.number(),
    observedAt: v.number(),
    revision: v.number(),
    reversedAt: v.optional(v.number()),
    reversedReason: v.optional(v.string()),
  })
    .index("by_objective_key", ["objectiveId", "key"])
    .index("by_objective_observed", ["objectiveId", "observedAt"]),

  objectiveEvents: defineTable({
    companyId: v.id("companies"),
    objectiveId: v.id("objectives"),
    type: v.string(),
    words: v.string(),
    actor: actorValidator,
    ref: v.optional(v.object({ table: v.string(), id: v.string(), href: v.optional(v.string()) })),
    revision: v.number(),
    /** A milestone the owner sees in the feed and may be told about. */
    milestone: v.optional(v.boolean()),
    at: v.number(),
  }).index("by_objective_at", ["objectiveId", "at"]),
};

/** The optional reference an agent run carries back to the objective step that started it. */
export const objectiveRefValidator = v.object({ id: v.id("objectives"), revision: v.number(), step: v.string(), token: v.number() });
