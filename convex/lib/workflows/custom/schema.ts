/**
 * What a company's own workflows keep (docs/workflows/16-workspace-build.md, "Data").
 *
 *  - customWorkflows           one row per workflow: its name, state and the one editable draft
 *  - customWorkflowRevisions   every published revision, never edited
 *  - customWorkflowTests       each test run and the exact draft it ran on
 *  - customWorkflowRuns        one record going through one revision, from its start to its end
 *  - customWorkflowSteps       what happened to that record, one row for each thing, never edited
 *  - customWorkflowWatches     which records' events a run listens for, while it is open
 *
 * Nothing here sends, asks or decides. A run hands work to the writers each agent already has, and their own records
 * (messages, approvals, tasks) stay the evidence of what happened.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { agentValidator, literals } from "../../statuses";
import { RECORDS } from "./catalog";
import { definitionValidator, layoutValidator } from "./types";

/**
 * draft: never published. live: new records start it. paused: new records follow the Playbook, those inside carry on.
 * held: as paused, and those inside stand still until it is resumed. stopped: as paused, and those inside were ended.
 * deleted: hidden, kept for its history.
 */
export const WORKFLOW_STATES = ["draft", "live", "paused", "held", "stopped", "deleted"] as const;
export type WorkflowState = (typeof WORKFLOW_STATES)[number];

/**
 * active: moving, or waiting for a time, an answer or a send. held: standing still because the workflow or this record
 * was put on hold. needs_person: nothing more happens until a person decides. completed, stopped: ended. skipped:
 * never started, because another workflow already does this work for the record.
 */
export const RUN_STATUSES = ["active", "held", "needs_person", "completed", "stopped", "skipped"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const OPEN_RUNS: readonly RunStatus[] = ["active", "held", "needs_person"];

/** What an active run is in the middle of. */
export const DOING = ["waiting", "writing", "approval", "question", "sending", "paused_agent", "agent"] as const;

export const runStateValidator = v.object({
  at: v.union(v.string(), v.null()),
  phase: v.union(v.literal("arrive"), v.literal("waiting"), v.literal("acting")),
  arrivedAt: v.number(),
  wakeAt: v.optional(v.number()),
  since: v.number(),
  moves: v.number(),
  visits: v.record(v.string(), v.number()),
  messages: v.number(),
  own: v.optional(v.array(v.string())),
});

/** What a run's results are counted from (results.ts). Written as each thing happens, never worked out afterwards. */
export const TALLY = ["waits", "failed", "asked", "approved", "declined", "people", "delivered", "uncertain", "credits"] as const;
export type Tally = (typeof TALLY)[number];
export const tallyValidator = v.object(Object.fromEntries(TALLY.map((key) => [key, v.optional(v.number())])) as Record<Tally, ReturnType<typeof v.optional<ReturnType<typeof v.number>>>>);

/** The one operation a run has handed over and not heard back about. */
export const pendingValidator = v.object({
  opKey: v.string(),
  stepId: v.string(),
  kind: literals(["action", "ask"] as const),
  /** The amount and words an approval was asked for. Approved, they must still be true and go exactly as shown. */
  amountCents: v.optional(v.number()),
  words: v.optional(v.object({ subject: v.optional(v.string()), body: v.string(), channel: v.optional(v.union(v.literal("email"), v.literal("sms"))), byAi: v.optional(v.boolean()), note: v.optional(v.string()) })),
  /** The record's own details those words state (the visit's day and time, the quote's date), by field. They must still be true when it goes. */
  states: v.optional(v.array(v.string())),
  approvalId: v.optional(v.id("approvals")),
  approvedBy: v.optional(v.id("members")),
  messageId: v.optional(v.id("messages")),
  executionId: v.optional(v.id("aiExecutions")),
  /** The agent's run this step waits for (agentStep.ts), and whether the step started it or joined work already under way. */
  agentRunId: v.optional(v.id("agentRuns")),
  agentOwn: v.optional(v.boolean()),
  at: v.number(),
});

export const customWorkflowTables = {
  customWorkflows: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    state: literals(WORKFLOW_STATES),
    /** The trigger of the live revision, so an event finds the workflows it starts. Absent: never published. */
    liveTrigger: v.optional(v.string()),
    liveRevision: v.optional(v.number()),
    /** When it first went live since it last stopped: the older of two that could both start goes first. */
    liveSince: v.optional(v.number()),
    draft: definitionValidator,
    /** Goes up with every change to the draft, never with a moved step. */
    draftVersion: v.number(),
    /** definitionKey of the draft: a test belongs to exactly this. */
    draftKey: v.string(),
    /** definitionKey of the live revision, to say when the draft has changes nobody published. */
    liveKey: v.optional(v.string()),
    layout: layoutValidator,
    layoutVersion: v.number(),
    /** Steps only someone who can publish may change. */
    locked: v.optional(v.array(v.string())),
    origin: v.union(v.literal("blank"), v.literal("template"), v.literal("ai"), v.literal("copy")),
    templateKey: v.optional(v.string()),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedBy: v.id("members"),
    updatedAt: v.number(),
    /** Whether AI made the last change to the draft, for the person whose work it was. */
    updatedVia: v.optional(v.union(v.literal("person"), v.literal("ai"))),
    lastRunAt: v.optional(v.number()),
  })
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_company_live_trigger", ["companyId", "liveTrigger", "state"]),

  customWorkflowRevisions: defineTable({
    companyId: v.id("companies"),
    workflowId: v.id("customWorkflows"),
    revision: v.number(),
    name: v.string(),
    definition: definitionValidator,
    key: v.string(),
    layout: layoutValidator,
    changes: v.array(v.object({ label: v.string(), before: v.string(), after: v.string() })),
    note: v.optional(v.string()),
    testId: v.id("customWorkflowTests"),
    publishedBy: v.id("members"),
    publishedVia: v.union(v.literal("person"), v.literal("ai")),
    publishedAt: v.number(),
    restoredFrom: v.optional(v.number()),
  })
    .index("by_workflow_revision", ["workflowId", "revision"])
    .index("by_company", ["companyId", "publishedAt"]),

  customWorkflowTests: defineTable({
    companyId: v.id("companies"),
    workflowId: v.id("customWorkflows"),
    key: v.string(),
    draftVersion: v.number(),
    passed: v.boolean(),
    cases: v.array(v.object({ id: v.string(), title: v.string(), kind: v.union(v.literal("path"), v.literal("scenario")), outcome: v.string(), words: v.string(), passed: v.boolean(), broken: v.array(v.string()), messages: v.number(), approvals: v.number() })),
    problems: v.array(v.string()),
    mostMessages: v.number(),
    by: v.id("members"),
    at: v.number(),
  })
    .index("by_workflow_at", ["workflowId", "at"])
    .index("by_company", ["companyId", "at"]),

  customWorkflowRuns: defineTable({
    companyId: v.id("companies"),
    workflowId: v.id("customWorkflows"),
    revision: v.number(),
    record: v.object({ kind: literals(RECORDS), id: v.string(), label: v.string() }),
    recordId: v.string(),
    /** Names this start: the same event starts a workflow for a record once. */
    key: v.string(),
    /** The work it does for the record (catalog.ts `claim`). Nothing else does it while this run has the record. */
    claims: v.array(v.string()),
    status: literals(RUN_STATUSES),
    doing: v.optional(literals(DOING)),
    /** What it is waiting for, or how it ended, in the owner's words. */
    words: v.string(),
    state: runStateValidator,
    pending: v.optional(pendingValidator),
    /** When it next looks, and the number of that appointment: a job for an earlier one does nothing. */
    nextAt: v.optional(v.number()),
    epoch: v.number(),
    /** Set when this one record was put on hold by a person, apart from its workflow. */
    heldAlone: v.optional(v.boolean()),
    tally: v.optional(tallyValidator),
    /** What the workflow is for (catalog.ts `goal`): true already when it started, and true when it ended. */
    goalBefore: v.optional(v.boolean()),
    goal: v.optional(v.boolean()),
    /** Whom it belongs to for filters: the agent of its record. */
    agent: agentValidator,
    startedAt: v.number(),
    updatedAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index("by_company_started", ["companyId", "startedAt"])
    .index("by_company_status", ["companyId", "status", "updatedAt"])
    .index("by_company_record", ["companyId", "recordId"])
    .index("by_company_key", ["companyId", "key"])
    .index("by_workflow_status", ["workflowId", "status", "updatedAt"])
    .index("by_workflow_started", ["workflowId", "startedAt"])
    .index("by_status_next", ["status", "nextAt"]),

  customWorkflowSteps: defineTable({
    companyId: v.id("companies"),
    runId: v.id("customWorkflowRuns"),
    workflowId: v.id("customWorkflows"),
    stepId: v.union(v.string(), v.null()),
    kind: v.string(),
    words: v.string(),
    exit: v.optional(v.string()),
    opKey: v.optional(v.string()),
    at: v.number(),
    /** The records that show it happened. */
    messageId: v.optional(v.id("messages")),
    approvalId: v.optional(v.id("approvals")),
    taskId: v.optional(v.id("tasks")),
    agentRunId: v.optional(v.id("agentRuns")),
    by: v.optional(v.id("members")),
  })
    .index("by_run_at", ["runId", "at"])
    .index("by_company", ["companyId", "at"]),

  customWorkflowWatches: defineTable({
    companyId: v.id("companies"),
    runId: v.id("customWorkflowRuns"),
    ref: v.string(),
  })
    .index("by_company_ref", ["companyId", "ref"])
    .index("by_run", ["runId"]),
};
