/**
 * The agent runtime's record (docs/agents/runtime.md). One `agentRuns` row per piece of agent work, one
 * `agentRunSteps` row per model turn or tool call, so every run can be read back and replayed step by step.
 * Payloads are stored redacted (redact.ts); the frozen, unredacted input of a proposed action is kept on its
 * step only until the approval is decided, because carrying it out needs it exactly as the owner saw it.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { END_REASONS } from "../../lib/executionLifecycle";
import { literals, agentValidator } from "../../lib/statuses";
import { restrictionsValidator, runCollabValidator } from "../collab/schema";

/**
 * waiting_reply: the run asked another agent (or is missing a detail) and stopped to wait. It is neither finished nor
 * working: nothing is charged for it, no fallback starts, and its chat or record is free for other work. A stored
 * continuation starts a fresh run with the answer (agents/collab/deliver.ts), and this one then reads as done.
 */
export const RUN_STATUSES = ["queued", "running", "waiting_approval", "waiting_reply", "done", "failed", "stopped"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const runStatusValidator = literals(RUN_STATUSES);
export const ACTIVE_RUN_STATUSES: readonly RunStatus[] = ["queued", "running", "waiting_approval"];

export const RISKS = ["read", "internal_write", "external_send", "money"] as const;
export type Risk = (typeof RISKS)[number];
export const riskValidator = literals(RISKS);

/** What the gate decided for one tool call. */
export const DECISIONS = ["read", "executed", "executed_reported", "proposed", "refused", "blocked", "invalid", "error", "repeated"] as const;
export type Decision = (typeof DECISIONS)[number];
export const decisionValidator = literals(DECISIONS);

export const TRIGGER_KINDS = ["event", "schedule", "manual", "resume"] as const;
export const triggerValidator = v.object({
  kind: literals(TRIGGER_KINDS),
  /** The event type or schedule name, e.g. "application.received" or "sales.follow_up_sweep". */
  name: v.string(),
  /** The record the trigger came from, when there is one. */
  ref: v.optional(v.object({ table: v.string(), id: v.string() })),
});

/**
 * Content that came from outside the company (an email, a text, an application, a web page). It is shown to the
 * model only inside an <untrusted> wrapper, and while a run carries it the gate holds any send to someone other
 * than its sender for approval (gate.ts, "injection").
 */
export const untrustedValidator = v.object({ from: v.optional(v.string()), channel: v.optional(v.string()), text: v.string() });

export const agentRuntimeTables = {
  agentRuns: defineTable({
    companyId: v.id("companies"),
    agent: agentValidator,
    trigger: triggerValidator,
    /**
     * What the model is writing in the turn under way, for a chat to show as it is written (loop.ts writeLive). Redacted
     * like a step's words, cleared when the turn is recorded or the run ends. Never a record of what was said.
     */
    live: v.optional(v.object({ text: v.string(), at: v.number() })),
    /** The record this run works on ("applications:<id>"). One active run per agent and entity. */
    entityKey: v.string(),
    /** Names the event that started it, so the same event never starts two runs. */
    dedupKey: v.string(),
    goal: v.string(),
    untrusted: v.optional(v.array(untrustedValidator)),
    /**
     * When set, the only catalog actions this run may take (a handoff's contract). Reads are always allowed;
     * any other action is refused, whatever its level.
     */
    allowedActions: v.optional(v.array(v.string())),
    /**
     * The person whose request this run works on: their message in the agent's chat, or Selestial AI handing their
     * task over. Absent for work the agent does on its own (an event, a schedule): such a run acts for nobody, and
     * actions that need a person's authority (setup changes) are refused there rather than given an invented owner.
     */
    requestedBy: v.optional(v.object({ memberId: v.id("members"), via: v.union(v.literal("person"), v.literal("selestial")) })),
    status: runStatusValidator,
    /** The conversation so far, provider-neutral JSON (provider.ts LLMMessage[]). */
    transcript: v.string(),
    /** Events that arrived for this entity while the run was active; read at its next step. */
    inbox: v.optional(v.array(v.string())),
    /** Every logged step: model turns and tool calls. */
    steps: v.number(),
    /** Model turns, counted against limits.maxSteps. */
    turns: v.number(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    /** Estimated model cost in millionths of a US dollar, from the registry's published rates. */
    costMicros: v.number(),
    limits: v.object({ maxSteps: v.number(), maxCostMicros: v.number(), timeoutMs: v.number() }),
    /** Times Selestial staff resumed this run after an interruption (convex/agentHealth.ts, at most MAX_RESUMES). */
    resumes: v.optional(v.number()),
    /** Times the runtime itself went on with this run after the model failed or its worker stopped (runtime/recover.ts). */
    autoRetries: v.optional(v.number()),
    /** When its next step is due while it is queued. One still waiting well past this lost its worker (loop.ts sweep). */
    dueAt: v.optional(v.number()),
    /** Tool calls refused for repeating an identical earlier call in this run (gate.ts, REPEAT_LIMIT). Two stop the run. */
    repeats: v.optional(v.number()),
    /**
     * The reasoning level the compute router gave this run (convex/intelligence/router.ts), from what started it:
     * the tier, the model it chose (absent when the deployment's own model was kept) and why.
     */
    route: v.optional(v.object({ level: v.number(), tier: v.string(), model: v.optional(v.string()), why: v.string(), version: v.string() })),
    /**
     * The credit charge for this run (convex/intelligence/charging.ts): opened when the run first starts, held before
     * its first model call, charged only if it ends done. Absent when the run is not charged (billing not connected,
     * or the rate card in force has no agent_run price).
     */
    executionId: v.optional(v.id("aiExecutions")),
    /** Set once the charge was looked at; a resumed run opens a new one only if its hold lapsed while it waited. */
    chargeOpenedAt: v.optional(v.number()),
    /** Which charge this is: 0 first, then one more each time a hold lapsed while the run waited on an approval. */
    chargeAttempt: v.optional(v.number()),
    provider: v.optional(v.string()),
    model: v.optional(v.string()),
    /** Approvals this run is waiting on. It resumes when the last is decided or expires. */
    waitingOn: v.optional(v.array(v.id("approvals"))),
    /** What this run is to agents' shared work (agents/collab): the one asking, answering or going on. Set by the server. */
    collab: v.optional(runCollabValidator),
    /** What the person said not to do, kept through every hand-over of the work. The gate refuses it. */
    restrictions: v.optional(restrictionsValidator),
    /**
     * The business record the work is about ("jobs:<id>") when entityKey names something else, such as one question:
     * memory about that record is read and written under this key.
     */
    subjectKey: v.optional(v.string()),
    /** The objective step this run works for (convex/objectives.ts). Absent for every other run. */
    objective: v.optional(v.object({ objectiveId: v.id("objectives"), revision: v.number(), step: v.string() })),
    result: v.optional(v.string()),
    error: v.optional(v.string()),
    /** Why a stopped or failed run ended, for its lifecycle (lib/executionLifecycle.ts). Absent on runs from before it was kept. */
    endReason: v.optional(literals(END_REASONS)),
    createdAt: v.number(),
    startedAt: v.optional(v.number()),
    heartbeatAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
  })
    .index("by_company_agent_entity", ["companyId", "agent", "entityKey"])
    .index("by_company_dedup", ["companyId", "dedupKey"])
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_company_agent_created", ["companyId", "agent", "createdAt"])
    .index("by_status_heartbeat", ["status", "heartbeatAt"])
    .index("by_status_due", ["status", "dueAt"])
    // Staff › Operations › Agent health reads recent runs across companies.
    .index("by_created", ["createdAt"]),

  agentRunSteps: defineTable({
    companyId: v.id("companies"),
    runId: v.id("agentRuns"),
    agent: agentValidator,
    index: v.number(),
    kind: v.union(v.literal("model"), v.literal("tool"), v.literal("note")),
    /** Model turn: the text it wrote and the tools it asked for. */
    text: v.optional(v.string()),
    tool: v.optional(v.string()),
    callId: v.optional(v.string()),
    action: v.optional(v.string()),
    risk: v.optional(riskValidator),
    decision: v.optional(decisionValidator),
    /** The level the action ran under at that moment. */
    level: v.optional(v.string()),
    /** Why the gate decided as it did, in words. */
    why: v.optional(v.string()),
    input: v.optional(v.string()),
    output: v.optional(v.string()),
    /** The exact input to carry out on approval. Cleared once the approval is decided. */
    frozenInput: v.optional(v.string()),
    /** What the approved preview was bound to (Review.bindsTo): approving applies only while it is still the same. */
    bindsTo: v.optional(v.string()),
    /**
     * The agent whose tool this step called: the run's own agent, or the one whose tool it used through use_agent_tool.
     * An approval carries out only that agent's tool of this name, so a later registry change can never swap it.
     * Absent on steps from before it was kept (approvals.ts checks the action and risk instead).
     */
    toolAgent: v.optional(agentValidator),
    /**
     * A one-way fingerprint of the recipient the proposal was reviewed for (never the address itself). An approval
     * applies only while the tool's review still names the same recipient.
     */
    recipientKey: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
    approvalId: v.optional(v.id("approvals")),
    /** Money the call moved (or would move), for the per-day limit and the metrics. */
    amountCents: v.optional(v.number()),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    costMicros: v.optional(v.number()),
    /** What the step shows in agent chat (tool.ts Display[]), as JSON. */
    display: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_run_index", ["runId", "index"])
    .index("by_company_key", ["companyId", "idempotencyKey"])
    .index("by_company_agent_at", ["companyId", "agent", "at"])
    .index("by_approval", ["approvalId"]),

  /** The owner's runtime settings, one row per agent. No row: the runtime is off for that agent (the rollout flag). */
  agentRuntimeSettings: defineTable({
    companyId: v.id("companies"),
    agent: agentValidator,
    enabled: v.boolean(),
    /**
     * The Owner switched this agent off. Agents answer and act in their own chat without being switched on
     * (settings.ts runtimeEnabled); once the Owner switches one off, it doesn't do that either until switched on again.
     */
    switchedOff: v.optional(v.boolean()),
    /** The most the agent may spend on models in one day, in millionths of a dollar. */
    dailyBudgetMicros: v.optional(v.number()),
    /** The most messages to customers, applicants or cleaners the agent may send in one day. */
    dailySendCap: v.optional(v.number()),
    /** How the agent should sound. Data for the prompt; it can never change a permission. */
    toneNotes: v.optional(v.string()),
    updatedAt: v.number(),
    updatedBy: v.optional(v.id("members")),
  }).index("by_company_agent", ["companyId", "agent"]),

  /** The company-wide kill switch: every runtime action stops at its next step. */
  agentRuntimeCompany: defineTable({
    companyId: v.id("companies"),
    killed: v.boolean(),
    reason: v.optional(v.string()),
    updatedAt: v.number(),
    updatedBy: v.optional(v.id("members")),
  }).index("by_company", ["companyId"]),

  /**
   * Work an agent repeats on a schedule a person asked for ("check quiet customers every Monday"): each time it is due
   * a run starts with the note, for the same person, under every check a run has. Anyone who can see the agent's
   * chat stops it from Settings › Agent permissions, and it stops by itself at its end date or after its number of runs.
   */
  agentRoutines: defineTable({
    companyId: v.id("companies"),
    agent: agentValidator,
    note: v.string(),
    everyHours: v.number(),
    nextAt: v.number(),
    /** When it stops by itself. */
    until: v.number(),
    timesRun: v.number(),
    active: v.boolean(),
    requestedBy: v.optional(v.object({ memberId: v.id("members"), via: v.union(v.literal("person"), v.literal("selestial")) })),
    createdByRun: v.id("agentRuns"),
    createdAt: v.number(),
    stoppedAt: v.optional(v.number()),
    stoppedBy: v.optional(v.id("members")),
    /** Why it stopped by itself, when it did (person.ts: the person who asked no longer has access). */
    stoppedWhy: v.optional(v.string()),
  })
    .index("by_company_active", ["companyId", "active"])
    .index("by_company_agent", ["companyId", "agent"]),

  /** What each agent used today: model cost and sends, for the daily caps and the metrics. */
  agentDailyUsage: defineTable({
    companyId: v.id("companies"),
    agent: agentValidator,
    /** UTC day, "2026-12-09". */
    day: v.string(),
    costMicros: v.number(),
    /**
     * Sends counted against this agent's daily send cap: its own, and those another agent made with its tools
     * (use_agent_tool), which count against both agents' caps. An allowance, not a count of messages delivered.
     */
    sends: v.number(),
    /**
     * Of `sends`, those another agent made with this agent's tools: already counted on the borrowing agent's row too,
     * so the company's unique sends for the day are the sum of `sends` less the sum of this.
     */
    borrowedSends: v.optional(v.number()),
    runs: v.number(),
    proposed: v.number(),
    executed: v.number(),
  }).index("by_company_agent_day", ["companyId", "agent", "day"]),

  /**
   * What an agent remembers. Company memory (scope "company") is business rules, pricing notes, tone and service
   * area; entity memory is about one client, applicant, cleaner or job. Owners can read, edit and delete every entry.
   */
  agentMemories: defineTable({
    companyId: v.id("companies"),
    scope: v.union(v.literal("company"), v.literal("entity")),
    entityKey: v.optional(v.string()),
    /** The agent that wrote it; absent for the owner's own entries. Every agent of the company reads company memory. */
    agent: v.optional(agentValidator),
    kind: v.union(v.literal("note"), v.literal("preference"), v.literal("rule"), v.literal("rejection"), v.literal("history"), v.literal("issue")),
    text: v.string(),
    source: v.union(v.literal("agent"), v.literal("owner"), v.literal("approval")),
    runId: v.optional(v.id("agentRuns")),
    embedding: v.optional(v.array(v.float64())),
    /**
     * confirmed: the Owner wrote it, or it came from their decision. inferred: an agent concluded it, nobody confirmed
     * it. Absent on rows written before: read from `source` (memory/store.ts verificationOf).
     */
    verification: v.optional(v.union(v.literal("confirmed"), v.literal("inferred"))),
    /** When an inferred memory is worth a person's look. */
    reviewAt: v.optional(v.number()),
    /** After this, agents no longer read it. Inferred memories expire; confirmed ones don't unless set. */
    expiresAt: v.optional(v.number()),
    /** The Owner's edit that replaced it. Agents read only the newest. */
    supersededBy: v.optional(v.id("agentMemories")),
    /** restricted: read only by runs about its own record, never retrieved for another. */
    sensitivity: v.optional(v.union(v.literal("normal"), v.literal("restricted"))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_scope", ["companyId", "scope", "updatedAt"])
    .index("by_company_entity", ["companyId", "entityKey", "updatedAt"])
    .vectorIndex("by_embedding", { vectorField: "embedding", dimensions: 1536, filterFields: ["companyId", "entityKey"] }),
};
