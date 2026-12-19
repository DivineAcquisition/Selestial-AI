/**
 * Objectives (docs/objectives/ledger.md): what an owner asked the team to accomplish, the plan version they
 * started, the evidence counted against it and what happened along the way.
 *
 * Lifecycle (draft → active ⇄ paused → closed) is kept apart from health (how it is going) and result (how it
 * ended), so an objective can be active and at risk, and a standard can stay active through a healthy week.
 * Evidence names its source record and never copies a message or a document: the source stays where it is
 * authorized. Agent work is still an agent run under its own gate; an objective only references it.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { type Agent, AGENTS, agentValidator, literals } from "../statuses";
import { composeValidator } from "./composeSchema";

/** The agent that leads a kind: its prefix, except Customer Care, whose kinds are "care.*". */
export function leadAgent(kind: string): Agent | null {
  const prefix = kind.split(".")[0];
  const agent = prefix === "care" ? "customer-care" : prefix;
  return (AGENTS as readonly string[]).includes(agent) ? (agent as Agent) : null;
}

export const OBJECTIVE_STATES = ["draft", "active", "paused", "closed"] as const;
export type ObjectiveState = (typeof OBJECTIVE_STATES)[number];

/** How it is going. `insufficient_data` is said plainly rather than guessing "on track". */
export const HEALTHS = ["insufficient_data", "on_track", "at_risk", "behind", "blocked", "achieved"] as const;
export type Health = (typeof HEALTHS)[number];

/** How a closed objective ended. `cancelled` cancels the objective only, never bookings, subscriptions or employment. */
export const RESULTS = ["achieved", "partially_met", "missed", "unverified", "cancelled"] as const;
export type Result = (typeof RESULTS)[number];

export const OBJECTIVE_TYPES = ["once", "target", "standard"] as const;

/** The kinds this release supports (lib/objectives/kinds.ts). A new kind adds its scope here and its rules there. */
export const recruiterScopeValidator = v.object({
  kind: v.literal("recruiter.ready_cleaners"),
  /** The hiring role this reuses, when one matches. */
  needId: v.optional(v.id("hiringNeeds")),
  /** Postal codes a cleaner's service areas must overlap. Confirmed by the person on the plan card. */
  zips: v.array(v.string()),
  /** A cleaner counts as available when their weekly windows cover at least this many weekdays (Mon–Fri). 0: any. */
  minWeekdays: v.number(),
});
export const dispatchScopeValidator = v.object({
  kind: v.literal("dispatch.coverage"),
  /** How far ahead each visit is checked, in hours (48: "covered 48 hours ahead"). */
  leadHours: v.number(),
  /** The rolling period the level is judged over, in days (owner decision D12: 7). */
  windowDays: v.number(),
});
export const salesScopeValidator = v.object({
  kind: v.literal("sales.net_recurring"),
  /** add: the net change against the start; reach: the total recurring value a month. Amounts are whole cents. */
  mode: v.union(v.literal("add"), v.literal("reach")),
  /** Whether Sales may offer discounts inside the company's own rules. */
  allowDiscounts: v.boolean(),
  /** The whole team on it (phase 6): Retention protects current customers, Marketing prepares demand when needed. */
  team: v.optional(v.boolean()),
  /** One area only (agent autonomy, workstream 4): the place as the person said it, and the ZIP codes they confirmed. */
  area: v.optional(v.string()),
  zips: v.optional(v.array(v.string())),
  /** What to work first, as the person asked: open quotes, then former customers. Marketing's launch waits on both. */
  focus: v.optional(v.array(v.union(v.literal("open_quotes"), v.literal("former_customers")))),
  /** A ceiling for planning ad spend, in whole cents. Never an authorization: each campaign still needs its own. */
  adCeilingCents: v.optional(v.number()),
});
export const retentionScopeValidator = v.object({
  kind: v.literal("retention.recovered_bookings"),
  /** A customer counts as inactive with no completed visit in this many days and nothing scheduled. */
  inactiveDays: v.number(),
  /** The largest discount a counted booking may carry, in percent. */
  discountCeiling: v.number(),
});
export const careScopeValidator = v.object({
  kind: v.literal("care.first_response"),
  /** Business minutes from the client's message to the first reply that reached them. */
  minutes: v.number(),
  /** The rolling period the level is judged over, in days. */
  windowDays: v.number(),
});
export const qualityScopeValidator = v.object({
  kind: v.literal("quality.review_coverage"),
  /** Hours after the crew reports a visit done by which its review must have run, evidence complete. */
  hours: v.number(),
  windowDays: v.number(),
});
/** Marketing: bookings through a launched campaign's own link. Nothing to set: campaigns are approved one by one. */
export const marketingScopeValidator = v.object({ kind: v.literal("marketing.campaign_bookings") });
/** Prospector: first walkthroughs after a handoff to Sales. Its targets, limit and outreach level stay in its own setup. */
export const prospectorScopeValidator = v.object({ kind: v.literal("prospector.walkthroughs") });
/**
 * A deliverable, not a business measure (agent autonomy, workstream 4): a sourced assessment ("explore opening
 * Annapolis"). It grants no authority to open a territory, change a price, contact a business or spend. Done when each
 * section is submitted with its sources (or its unknowns said plainly) and the decisions for the Owner are listed.
 */
export const researchScopeValidator = v.object({
  kind: v.literal("research.assessment"),
  topic: v.string(),
  location: v.string(),
  questions: v.array(v.string()),
  sections: v.array(v.string()),
});
export const scopeValidator = v.union(recruiterScopeValidator, dispatchScopeValidator, salesScopeValidator, retentionScopeValidator, careScopeValidator, qualityScopeValidator, marketingScopeValidator, prospectorScopeValidator, researchScopeValidator);

/** A condition read from the records (lib/objectives/graph.ts StepCheck). */
export const stepCheckValidator = v.union(
  v.object({ kind: v.literal("capacity"), minutes: v.number(), days: v.number() }),
  v.object({ kind: v.literal("checkpoint"), afterDays: v.number() }),
  v.object({ kind: v.literal("gap_open") }),
  v.object({ kind: v.literal("section"), section: v.string() }),
);

/** One bounded, typed step of a plan. Never free-form model output: the server builds and validates these. */
export const stepValidator = v.object({
  key: v.string(),
  agent: agentValidator,
  /** What the agent does, in the owner's words. */
  words: v.string(),
  /** The only catalog actions the step's runs may take. The gate's levels and approvals still apply to each. */
  allowedActions: v.array(v.string()),
  dependsOn: v.array(v.string()),
  /** How often the step is woken when nothing happens, in hours. 0: only on events. */
  cadenceHours: v.number(),
  /** Runs this step may start over the objective's life; renewal is a revision the person sees. */
  maxRuns: v.number(),
  /** Conditions that must also hold before it starts (graph.ts). Absent on plans saved before dependencies existed. */
  startWhen: v.optional(v.array(stepCheckValidator)),
  /** What completes it, so steps waiting on it may start. Absent: ongoing work that never unlocks anything. */
  completeWhen: v.optional(stepCheckValidator),
});

export const actorValidator = v.union(
  v.object({ kind: v.literal("member"), memberId: v.id("members") }),
  v.object({ kind: v.literal("agent"), agent: agentValidator }),
  v.object({ kind: v.literal("system") }),
);

export const refValidator = v.object({ table: v.string(), id: v.string() });

export const objectiveTables = {
  objectives: defineTable({
    companyId: v.id("companies"),
    kind: v.string(),
    type: literals(OBJECTIVE_TYPES),
    title: v.string(),
    /** The person's own words, as asked. */
    request: v.string(),
    createdBy: v.id("members"),
    /** The person responsible: who is asked for decisions. */
    ownerId: v.id("members"),
    /** The company's clock when it was created; dates are shown on it. */
    timezone: v.string(),
    state: literals(OBJECTIVE_STATES),
    health: literals(HEALTHS),
    result: v.optional(literals(RESULTS)),
    metric: v.object({ key: v.string(), version: v.string(), unit: v.string() }),
    /** The plan revision in force (objectiveRevisions.revision). */
    revision: v.number(),
    /** The revision a person started, and who; work for any other revision is refused. */
    activated: v.optional(v.object({ revision: v.number(), by: v.id("members"), at: v.number() })),
    target: v.number(),
    /** What was already true when it started, from the records, and when it was read. Absent until started. */
    baseline: v.optional(v.object({ value: v.number(), at: v.number(), ids: v.array(v.string()) })),
    /** The verified result so far (counted evidence), and when it was last re-read from the records. */
    actual: v.number(),
    measuredAt: v.optional(v.number()),
    /** For a standard: what the level is made of, read at the last check. */
    standing: v.optional(v.object({ counted: v.number(), eligible: v.number(), excluded: v.number(), exceptions: v.number() })),
    /** For a standard checked at moments (each visit's checkpoint): checks up to here are recorded. */
    cursorAt: v.optional(v.number()),
    deadlineAt: v.optional(v.number()),
    nextCheckAt: v.optional(v.number()),
    /** A worker holds this while it evaluates, so two never evaluate the same objective at once. */
    leaseUntil: v.optional(v.number()),
    /** Paused until this moment, when a date was given; the sweep resumes it then. */
    resumeAt: v.optional(v.number()),
    /**
     * A change suggested when it fell behind (lib/objectives/reassess.ts), for the revision it was made on. Never
     * applied by Selestial: a person previews and confirms it through the normal change path.
     */
    recommendation: v.optional(
      v.object({
        words: v.string(),
        change: v.optional(v.object({ deadline: v.optional(v.object({ kind: v.literal("date"), date: v.string() })), allowDiscounts: v.optional(v.boolean()) })),
        revision: v.number(),
        at: v.number(),
      }),
    ),
    /** The reporting schedule in force, from the current plan: the next update, and when the last one went out. */
    report: v.optional(v.object({ cadence: v.union(v.literal("weekly"), v.literal("daily")), weekday: v.optional(v.number()), minute: v.number(), nextAt: v.number(), lastAt: v.optional(v.number()) })),
    /** The one thing that needs a person, when there is one. */
    blocker: v.optional(v.object({ words: v.string(), href: v.optional(v.string()), ref: v.optional(refValidator) })),
    /** The caller's key for the request that created it, so a double-click or a retried chat call saves one draft. */
    requestKey: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    closedAt: v.optional(v.number()),
  })
    .index("by_company_state_updated", ["companyId", "state", "updatedAt"])
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_company_kind_state", ["companyId", "kind", "state"])
    .index("by_state_next", ["state", "nextCheckAt"])
    .index("by_company_request", ["companyId", "requestKey"]),

  /** Every version of the plan. Earlier ones are kept: the original baseline and target stay readable. */
  objectiveRevisions: defineTable({
    companyId: v.id("companies"),
    objectiveId: v.id("objectives"),
    revision: v.number(),
    scope: scopeValidator,
    target: v.number(),
    deadlineAt: v.optional(v.number()),
    steps: v.array(stepValidator),
    /** What stays with people, in the owner's words. */
    withYou: v.array(v.string()),
    /** What the person ruled out and how often they want an update (lib/objectives/compose.ts). Absent on older plans. */
    compose: v.optional(composeValidator),
    reason: v.string(),
    createdBy: v.id("members"),
    createdAt: v.number(),
  })
    .index("by_objective_revision", ["objectiveId", "revision"])
    .index("by_company_objective", ["companyId", "objectiveId", "revision"]),

  /**
   * One source record considered for the measure. `counted` rows make up `actual`; an exclusion keeps its reason. A
   * later correction (a cleaner paused, a booking cancelled) sets `active: false` and says why, so history stays.
   */
  objectiveEvidence: defineTable({
    companyId: v.id("companies"),
    objectiveId: v.id("objectives"),
    /** One row per business fact: two objectives may cite the same record, one objective never counts it twice. */
    dedupKey: v.string(),
    source: refValidator,
    role: v.union(v.literal("counted"), v.literal("excluded"), v.literal("milestone")),
    words: v.string(),
    value: v.number(),
    /** When it happened in the business, and when Selestial read it. */
    eventAt: v.number(),
    observedAt: v.number(),
    active: v.boolean(),
    correction: v.optional(v.object({ at: v.number(), words: v.string() })),
    /** Where it came from, for context ("Recruiter hiring", "Added by a person"). */
    via: v.optional(v.string()),
  })
    .index("by_objective_dedup", ["objectiveId", "dedupKey"])
    .index("by_objective_observed", ["objectiveId", "observedAt"])
    .index("by_company_source", ["companyId", "source.table", "source.id"]),

  objectiveEvents: defineTable({
    companyId: v.id("companies"),
    objectiveId: v.id("objectives"),
    at: v.number(),
    actor: actorValidator,
    type: v.string(),
    words: v.string(),
    revision: v.optional(v.number()),
    ref: v.optional(refValidator),
    /** Names a fact once, so a retried worker never logs it twice. */
    dedupKey: v.optional(v.string()),
  })
    .index("by_objective_at", ["objectiveId", "at"])
    .index("by_company_at", ["companyId", "at"])
    .index("by_objective_dedup", ["objectiveId", "dedupKey"]),

  /**
   * One section of an assessment's deliverable, as an agent submitted it (research.assessment). Each new submission is a
   * new version; earlier ones are kept. Findings keep what is verified (with its source), inferred and unknown apart.
   */
  objectiveDeliverables: defineTable({
    companyId: v.id("companies"),
    objectiveId: v.id("objectives"),
    revision: v.number(),
    section: v.string(),
    version: v.number(),
    agent: agentValidator,
    runId: v.id("agentRuns"),
    summary: v.string(),
    findings: v.array(
      v.object({
        fact: v.string(),
        basis: v.union(v.literal("verified"), v.literal("inferred"), v.literal("unknown")),
        sourceUrl: v.optional(v.string()),
        sourceTitle: v.optional(v.string()),
        publisher: v.optional(v.string()),
        observedOn: v.optional(v.string()),
        publishedOn: v.optional(v.string()),
      }),
    ),
    decisions: v.array(v.object({ question: v.string(), options: v.array(v.string()), why: v.string() })),
    accepted: v.boolean(),
    why: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_objective_revision_section", ["objectiveId", "revision", "section", "version"])
    // For a company export or deletion (convex/lib/trust).
    .index("by_company", ["companyId"]),

  /**
   * Each step's state for one plan version, as the engine last decided it (lib/objectives/graph.ts stepStates): the
   * projection the objective's screens read. `completedAt` is kept once set, so a later dip in what completed it
   * never re-locks the steps that already started after it.
   */
  objectiveStepStates: defineTable({
    companyId: v.id("companies"),
    objectiveId: v.id("objectives"),
    revision: v.number(),
    key: v.string(),
    state: v.union(v.literal("ready"), v.literal("waiting"), v.literal("completed"), v.literal("blocked"), v.literal("skipped")),
    why: v.string(),
    since: v.number(),
    completedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_objective_revision_key", ["objectiveId", "revision", "key"])
    // For a company deletion (convex/lib/trust/companyDeletion.ts).
    .index("by_company", ["companyId"]),

  /**
   * The company's switches. No row: on, as for every company; nothing starts without a person's press. `enabled`
   * false is Selestial staff's off switch for the company; `stopped` is the Owner's stop. Either halts
   * objective-owned work and new starts only.
   */
  objectiveSettings: defineTable({
    companyId: v.id("companies"),
    enabled: v.boolean(),
    stopped: v.boolean(),
    updatedAt: v.number(),
    updatedBy: v.optional(v.id("members")),
    /** The last time Selestial staff switched objectives on or off for the company, by whom and why. */
    changedAt: v.optional(v.number()),
    changedBy: v.optional(v.id("staff")),
    note: v.optional(v.string()),
  }).index("by_company", ["companyId"]),
};
