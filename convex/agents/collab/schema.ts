/**
 * Work agents do together (docs/agents/collaboration.md). Asking another agent used to be one-way: it started a run and
 * nothing brought the answer back. These records hold the question, who owes the next step, the answer with what it was
 * checked against, and the way back to the chat or the record that asked.
 *
 *   agentConversations         one piece of shared work: who may see it, the limits the person set, what it has spent
 *   agentConversationLinks     the records it is about, so a customer's or a visit's page can show it
 *   agentRequests              one question, with its state and holder. A changed question is a new revision, not a new row
 *   agentConversationMessages  what was said, in order: questions, checks, answers, a person's instructions
 *   agentContinuations         the way back: what waits for which answers, and whether the answer was read
 *   agentSubscriptions         one agent waiting for one kind of change to one record
 *   collaborationSettings      the company's switches. No row: off
 *
 * Nothing here is a model's private reasoning, a prompt or a raw tool payload. A handoff that carries real work is still an
 * `agentHandoffs` contract; a request only points at it.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { agentValidator, literals } from "../../lib/statuses";

/**
 * consult: read and answer, nothing else. delegate: carry out work under a handoff contract (convex/intelligence/handoffs.ts).
 */
export const REQUEST_MODES = ["consult", "delegate"] as const;
export type RequestMode = (typeof REQUEST_MODES)[number];

export const REQUEST_STATES = ["working", "needs_information", "awaiting_approval", "answered", "resolved", "blocked", "expired", "cancelled", "superseded"] as const;
export type RequestState = (typeof REQUEST_STATES)[number];
/** Someone still owes something. */
export const OPEN_REQUESTS: readonly RequestState[] = ["working", "needs_information", "awaiting_approval"];

export const CONVERSATION_STATUSES = ["active", "waiting", "needs_you", "paused", "blocked", "resolved", "cancelled"] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];
export const OPEN_CONVERSATIONS: readonly ConversationStatus[] = ["active", "waiting", "needs_you", "paused"];

export const CONTINUATION_STATES = ["waiting", "ready", "scheduled", "consumed", "suppressed", "cancelled", "blocked"] as const;
export type ContinuationState = (typeof CONTINUATION_STATES)[number];

/** Limits a person set on the work. They follow it through every question, retry and continuation. */
export const RESTRICTIONS = ["no_contact", "no_booking"] as const;
export type Restriction = (typeof RESTRICTIONS)[number];
export const restrictionsValidator = v.array(literals(RESTRICTIONS));

/**
 * What a fact rests on, decided from Selestial's own records and never from what a model says about itself.
 * verified: a record or a check Selestial ran. person: someone at the company said so, in their words. reported: a customer,
 * cleaner or applicant said so. suggestion: an agent's own statement, matched to nothing.
 */
export const SUPPORT_KINDS = ["verified", "person", "reported", "suggestion"] as const;
export type SupportKind = (typeof SUPPORT_KINDS)[number];

export const refValidator = v.object({ table: v.string(), id: v.string() });
export type Ref = typeof refValidator.type;

export const holderValidator = v.union(
  v.object({ kind: v.literal("agent"), agent: agentValidator }),
  v.object({ kind: v.literal("person"), memberId: v.optional(v.id("members")) }),
  v.object({ kind: v.literal("nobody") }),
);
export type Holder = typeof holderValidator.type;

export const speakerValidator = v.union(
  v.object({ kind: v.literal("agent"), agent: agentValidator }),
  v.object({ kind: v.literal("person"), memberId: v.id("members") }),
  /** Selestial AI, which asks several agents for one person (lib/chat/agentTeamTools.ts). */
  v.object({ kind: v.literal("selestial") }),
  /** Selestial itself: a deadline that passed, a record that changed. */
  v.object({ kind: v.literal("system") }),
);
export type Speaker = typeof speakerValidator.type;

export const evidenceValidator = v.object({
  kind: literals(SUPPORT_KINDS),
  /** What was looked at, in a few words. */
  label: v.string(),
  ref: v.optional(refValidator),
  asOf: v.number(),
});
export type Evidence = typeof evidenceValidator.type;

export const findingValidator = v.object({ metric: v.string(), value: v.union(v.number(), v.string()), outOf: v.optional(v.number()), support: literals(SUPPORT_KINDS) });
export type Finding = typeof findingValidator.type;

const personShort = v.object({ id: v.string(), name: v.string() });
/** One date of a recurring visit, checked against the schedule (lib/dispatch/recurring.ts). */
export const coverageDateValidator = v.object({
  date: v.string(),
  startsAt: v.number(),
  state: v.union(v.literal("covered"), v.literal("short"), v.literal("closed"), v.literal("unverified")),
  free: v.array(personShort),
  /** Places other visits and holds still need filled at that time. */
  promised: v.number(),
  short: v.number(),
  why: v.string(),
  conflicts: v.array(v.object({ name: v.string(), reason: v.string() })),
});
export const coverageOptionValidator = v.object({
  weekday: v.number(),
  label: v.string(),
  covered: v.number(),
  outOf: v.number(),
  unverified: v.number(),
  /** Who is free on every date, so could lead all of them. */
  sameLead: v.array(personShort),
  dates: v.array(coverageDateValidator),
});
export const coverageAskValidator = v.object({
  postalCode: v.string(),
  skills: v.array(v.string()),
  service: v.optional(v.string()),
  startDate: v.string(),
  weekdays: v.array(v.number()),
  minute: v.number(),
  durationMinutes: v.number(),
  visits: v.number(),
  crew: v.number(),
  timezone: v.string(),
  customerId: v.optional(v.id("customers")),
  propertyId: v.optional(v.id("properties")),
  preferredCleanerIds: v.optional(v.array(v.id("cleaners"))),
});
/** A check Selestial ran for an answer, kept with what was asked so it can be run again before the answer is used. */
export const checkValidator = v.object({
  kind: v.literal("recurring_coverage"),
  ask: coverageAskValidator,
  options: v.array(coverageOptionValidator),
  /** Changes when anything the answer rests on changes. */
  fingerprint: v.string(),
  checkedAt: v.number(),
});
export type Check = typeof checkValidator.type;

export const MESSAGE_KINDS = ["question", "clarification", "reply", "check", "answer", "update", "instruction", "blocker", "resolution", "note"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const ORIGIN_KINDS = ["chat", "selestial", "event", "schedule", "workflow", "objective"] as const;
export type OriginKind = (typeof ORIGIN_KINDS)[number];

const objectiveRefValidator = v.object({ objectiveId: v.id("objectives"), revision: v.number(), step: v.string() });

/** What a run is to a conversation (agentRuns.collab). Set by the server only. */
export const COLLAB_ROLES = ["ask", "answer", "clarify", "continue"] as const;
export const runCollabValidator = v.object({
  conversationId: v.id("agentConversations"),
  /** ask: it asked. answer: it answers the request. clarify: it was asked about its own question. continue: it goes on with the answers. */
  role: literals(COLLAB_ROLES),
  requestId: v.optional(v.id("agentRequests")),
  /** The request's revision it was started for. A later revision makes the run obsolete. */
  revision: v.optional(v.number()),
  continuationId: v.optional(v.id("agentContinuations")),
  /** Questions deep this run is, however the work was passed on. */
  depth: v.number(),
  /** Look-ups and the reply only (gate.ts). */
  readOnly: v.optional(v.boolean()),
});
export type RunCollab = typeof runCollabValidator.type;

export const collabTables = {
  agentConversations: defineTable({
    companyId: v.id("companies"),
    /** Written for its own audience: never shown to anyone the conversation is not open to. */
    subject: v.string(),
    /**
     * member: it came from one person's own chat, so it is theirs and the Owner's, like the chat's runs. managers: work
     * nobody asked for in a chat, open to the Owner and to managers who may use every agent in it.
     */
    audience: v.union(v.literal("member"), v.literal("managers")),
    memberId: v.optional(v.id("members")),
    origin: v.object({
      kind: literals(ORIGIN_KINDS),
      runId: v.optional(v.id("agentRuns")),
      threadId: v.optional(v.id("agentThreads")),
      chatId: v.optional(v.id("conversations")),
    }),
    objective: v.optional(objectiveRefValidator),
    participants: v.array(agentValidator),
    restrictions: restrictionsValidator,
    status: literals(CONVERSATION_STATUSES),
    holder: holderValidator,
    /** The nearest deadline still open. */
    dueAt: v.optional(v.number()),
    /** Names the workflow record it follows ("retentionCases:<id>"), so one record has one conversation. */
    key: v.optional(v.string()),
    /** The one task opened when a response was overdue. */
    overdueTaskId: v.optional(v.id("tasks")),
    /** One budget for everything under the first question: every run, retry and follow-on question draws on it. */
    used: v.object({ runs: v.number(), costMicros: v.number(), requests: v.number() }),
    limits: v.object({ runs: v.number(), costMicros: v.number(), requests: v.number() }),
    nextSeq: v.number(),
    /** The last material line, for the list. */
    preview: v.optional(v.string()),
    /** How it ended, in the words the person who asked was given. */
    outcome: v.optional(v.string()),
    pausedAt: v.optional(v.number()),
    pausedBy: v.optional(v.id("members")),
    closedAt: v.optional(v.number()),
    closedBy: v.optional(v.id("members")),
    lastAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_company_last", ["companyId", "lastAt"])
    .index("by_company_status_last", ["companyId", "status", "lastAt"])
    .index("by_company_member_last", ["companyId", "memberId", "lastAt"])
    .index("by_thread", ["origin.threadId", "createdAt"])
    .index("by_chat", ["origin.chatId", "createdAt"])
    .index("by_objective", ["objective.objectiveId", "createdAt"])
    .index("by_company_key", ["companyId", "key"])
    .index("by_status_due", ["status", "dueAt"])
    /** Ended work past its time, across companies (erase.ts purge). */
    .index("by_status_last", ["status", "lastAt"])
    .searchIndex("search_subject", { searchField: "subject", filterFields: ["companyId", "status"] }),

  agentConversationLinks: defineTable({
    companyId: v.id("companies"),
    conversationId: v.id("agentConversations"),
    /** "customers:<id>" */
    key: v.string(),
    lastAt: v.number(),
  })
    .index("by_company_key_last", ["companyId", "key", "lastAt"])
    .index("by_conversation", ["conversationId"]),

  agentRequests: defineTable({
    companyId: v.id("companies"),
    conversationId: v.id("agentConversations"),
    /** The request being answered when this one was asked. */
    parentId: v.optional(v.id("agentRequests")),
    /** Absent when Selestial AI asked for a person. */
    from: v.optional(agentValidator),
    to: agentValidator,
    mode: literals(REQUEST_MODES),
    question: v.string(),
    expected: v.optional(v.string()),
    /** Things the answer must respect, in words. The ones that stop an action are `restrictions`, enforced by the gate. */
    constraints: v.array(v.string()),
    restrictions: restrictionsValidator,
    subjects: v.array(refValidator),
    /** Whether the asker's work waits for this one. */
    required: v.boolean(),
    sourceRunId: v.optional(v.id("agentRuns")),
    /** The run working on it now, or the last one that did. */
    runId: v.optional(v.id("agentRuns")),
    handoffId: v.optional(v.id("agentHandoffs")),
    continuationId: v.optional(v.id("agentContinuations")),
    requestedBy: v.optional(v.object({ memberId: v.id("members"), via: v.union(v.literal("person"), v.literal("selestial")) })),
    revision: v.number(),
    state: literals(REQUEST_STATES),
    holder: holderValidator,
    /** The one thing missing now, while state is needs_information. */
    missing: v.optional(
      v.object({
        messageId: v.id("agentConversationMessages"),
        field: v.string(),
        question: v.string(),
        reason: v.string(),
        /** Set once a person was asked. They are asked once. */
        personAskedAt: v.optional(v.number()),
        memberId: v.optional(v.id("members")),
      }),
    ),
    /** Times something was missing and asked about, across revisions. */
    rounds: v.number(),
    /** Fields already asked of a person, so the same thing is never asked twice. */
    askedPerson: v.array(v.string()),
    /** Tries at the work for this revision after a run ended without an answer. */
    attempts: v.number(),
    /** Times the answer was checked again because a record under it changed. */
    rechecks: v.number(),
    answerId: v.optional(v.id("agentConversationMessages")),
    answeredAt: v.optional(v.number()),
    closedWhy: v.optional(v.string()),
    /** The one task a person has for it, when no agent can go on. */
    fallbackTaskId: v.optional(v.id("tasks")),
    depth: v.number(),
    dueAt: v.number(),
    dedupKey: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    closedAt: v.optional(v.number()),
  })
    .index("by_company_dedup", ["companyId", "dedupKey"])
    .index("by_company_to_state", ["companyId", "to", "state", "updatedAt"])
    .index("by_conversation", ["conversationId", "createdAt"])
    .index("by_state_due", ["state", "dueAt"])
    .index("by_state_updated", ["state", "updatedAt"])
    .index("by_run", ["runId"])
    .index("by_handoff", ["handoffId"]),

  agentConversationMessages: defineTable({
    companyId: v.id("companies"),
    conversationId: v.id("agentConversations"),
    requestId: v.optional(v.id("agentRequests")),
    seq: v.number(),
    kind: literals(MESSAGE_KINDS),
    from: speakerValidator,
    to: v.optional(speakerValidator),
    text: v.string(),
    replyTo: v.optional(v.id("agentConversationMessages")),
    /** The request revision it belongs to. */
    revision: v.optional(v.number()),
    evidence: v.optional(v.array(evidenceValidator)),
    findings: v.optional(v.array(findingValidator)),
    unknowns: v.optional(v.array(v.string())),
    /** What the agent suggests. Never a decision. */
    recommendation: v.optional(v.string()),
    /** What was really carried out while answering, read from the run's log. */
    actions: v.optional(v.array(v.string())),
    check: v.optional(checkValidator),
    /** Why it no longer holds: the question changed, or a record under it did. */
    outdated: v.optional(v.object({ at: v.number(), why: v.string() })),
    runId: v.optional(v.id("agentRuns")),
    /** Its words were removed (an erasure request). */
    redactedAt: v.optional(v.number()),
    /** Names what a line from a workflow stands for, so the same moment is said once. */
    key: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_conversation_seq", ["conversationId", "seq"])
    .index("by_conversation_key", ["conversationId", "key"])
    .index("by_company_at", ["companyId", "at"])
    .index("by_request_kind", ["requestId", "kind", "seq"]),

  agentContinuations: defineTable({
    companyId: v.id("companies"),
    conversationId: v.id("agentConversations"),
    /** answer: go on with the answers. clarify: the asker is asked about its own question. */
    purpose: v.union(v.literal("answer"), v.literal("clarify")),
    /** Absent when Selestial AI asked: the answers are put together in the conversation and no run starts. */
    agent: v.optional(agentValidator),
    originRunId: v.optional(v.id("agentRuns")),
    /** The entity the origin worked on ("thread:<id>", "jobs:<id>"). The fresh run goes there. */
    entityKey: v.string(),
    waitingOn: v.array(v.object({ requestId: v.id("agentRequests"), required: v.boolean() })),
    /** Runs that stopped to wait for this. */
    parked: v.array(v.id("agentRuns")),
    state: literals(CONTINUATION_STATES),
    /** Goes up each time it has new answers to deliver. With the row it names one delivery. */
    revision: v.number(),
    key: v.string(),
    attempts: v.number(),
    nextTryAt: v.optional(v.number()),
    dueAt: v.number(),
    runId: v.optional(v.id("agentRuns")),
    consumedAt: v.optional(v.number()),
    why: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_entity_state", ["companyId", "agent", "entityKey", "state"])
    .index("by_conversation", ["conversationId", "createdAt"])
    .index("by_state_next", ["state", "nextTryAt"])
    .index("by_state_updated", ["state", "updatedAt"]),

  agentSubscriptions: defineTable({
    companyId: v.id("companies"),
    agent: agentValidator,
    conversationId: v.optional(v.id("agentConversations")),
    requestId: v.optional(v.id("agentRequests")),
    /** The record watched ("cleaners:<id>"), or "area:<postal code>" for readiness in an area. */
    subject: v.string(),
    event: v.string(),
    condition: v.optional(v.object({ field: v.string(), equals: v.union(v.string(), v.number(), v.boolean()) })),
    purpose: v.string(),
    recurring: v.boolean(),
    requestedBy: v.optional(v.object({ memberId: v.id("members"), via: v.union(v.literal("person"), v.literal("selestial")) })),
    restrictions: restrictionsValidator,
    createdByRun: v.optional(v.id("agentRuns")),
    status: v.union(v.literal("active"), v.literal("done"), v.literal("cancelled"), v.literal("expired")),
    /** The last event looked at, and when. An event older than this is never replayed. */
    lastEventId: v.optional(v.id("events")),
    lastEventAt: v.number(),
    /** Changes gathered since the last notice, and when they are passed on. */
    pending: v.optional(v.object({ count: v.number(), words: v.array(v.string()), dueAt: v.number() })),
    /** Records already passed on for a one-time change (a cleaner becoming ready), so each is told once. */
    seen: v.array(v.string()),
    timesFired: v.number(),
    expiresAt: v.number(),
    endedWhy: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_company_event_subject", ["companyId", "event", "subject", "status"])
    .index("by_company_status", ["companyId", "status", "createdAt"])
    .index("by_conversation", ["conversationId", "status"])
    .index("by_status_expires", ["status", "expiresAt"]),

  /** No row: off. `enabled` is the rollout, switched by Selestial staff; `stopped` is the Owner's own off switch. */
  collaborationSettings: defineTable({
    companyId: v.id("companies"),
    enabled: v.boolean(),
    stopped: v.boolean(),
    /** When it last came back on: events from before then are never passed on. */
    onSince: v.optional(v.number()),
    /** The most one piece of shared work may spend on models, in millionths of a dollar. Never above the built-in limit. */
    budgetMicros: v.optional(v.number()),
    /** decisions: only when a person must act. updates: when shared work ends as well. */
    notify: v.optional(v.union(v.literal("decisions"), v.literal("updates"))),
    updatedAt: v.number(),
    updatedBy: v.optional(v.id("members")),
    changedAt: v.optional(v.number()),
    changedBy: v.optional(v.id("staff")),
    note: v.optional(v.string()),
  }).index("by_company", ["companyId"]),
};
