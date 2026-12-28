/**
 * The email support agent's own records (docs/support/00-architecture.md, "Email support agent"). A request made any other
 * way, or before this existed, has none, and is never answered automatically.
 *
 *  - supportEmailCases: one per request the agent works on: which turn it is on, what is due next, and why it stopped.
 *  - supportEmailTurns: one per answer, check-in or handoff: what was checked, what was decided and what was written. STAFF
 *    ONLY: a proposed or cancelled reply is never shown to the company.
 *  - supportEmailOptOuts: a member who turned automatic check-ins off, in one company.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * investigating: a turn is due or running. replying: its email is in the outbox. waiting_user: it was sent, and the person
 * has the next step. waiting_provider: nobody here has one; it is looked at again. staff: a person has it. paused: staff
 * stopped it. closed: the request was resolved.
 */
export const phaseValidator = v.union(v.literal("investigating"), v.literal("replying"), v.literal("waiting_user"), v.literal("waiting_provider"), v.literal("staff"), v.literal("paused"), v.literal("closed"));
export type CasePhase = typeof phaseValidator.type;

/** How the last automatic email went, as the outbox and the provider report it. */
export const deliveryValidator = v.union(v.literal("queued"), v.literal("sent"), v.literal("delivered"), v.literal("failed"), v.literal("cancelled"), v.literal("unconfirmed"));
export type AiDelivery = typeof deliveryValidator.type;

export const turnKindValidator = v.union(v.literal("answer"), v.literal("reminder"), v.literal("confirm"), v.literal("handoff"));
export type TurnKind = typeof turnKindValidator.type;

export const evidenceValidator = v.object({ id: v.string(), label: v.string(), state: v.string(), say: v.string(), unknown: v.optional(v.string()), checkedAt: v.union(v.number(), v.null()), stale: v.boolean() });

export const supportEmailTables = {
  supportEmailCases: defineTable({
    companyId: v.id("companies"),
    requestId: v.id("supportRequests"),
    requesterId: v.id("members"),
    /** draft: replies are only ever prepared for staff. auto: they are sent. Kept as it was when the request came in. */
    mode: v.union(v.literal("draft"), v.literal("auto")),
    phase: phaseValidator,
    /** Goes up with everything the person or staff do. Work done for an earlier number is thrown away. */
    turn: v.number(),
    /** The customer message being answered. */
    sourceMessageId: v.optional(v.id("supportMessages")),
    topics: v.array(v.string()),
    lease: v.optional(v.object({ token: v.string(), until: v.number() })),
    attempts: v.number(),
    rechecks: v.number(),
    /** 0: nothing is due. */
    nextAt: v.number(),
    nextKind: v.optional(v.union(v.literal("run"), v.literal("reminder"), v.literal("give_up"), v.literal("outbox"), v.literal("review"))),
    /** The reply in the outbox or last sent, and its email. */
    turnId: v.optional(v.id("supportEmailTurns")),
    noticeId: v.optional(v.id("messages")),
    delivery: v.optional(deliveryValidator),
    deliveryFailures: v.number(),
    /** When the provider confirmed taking it: every clock starts here, never from when it was queued. */
    lastSentAt: v.optional(v.number()),
    firstSentAt: v.optional(v.number()),
    answers: v.number(),
    /** Check-ins sent. Never set back while the request stays unresolved, however often the person writes. */
    reminders: v.number(),
    /** Steps given or already tried, and questions asked: none is given twice. */
    steps: v.array(v.string()),
    tried: v.array(v.string()),
    questions: v.array(v.string()),
    /** What the last sent answer rested on. */
    facts: v.array(v.string()),
    confirming: v.optional(v.boolean()),
    handoff: v.optional(v.object({ reason: v.string(), at: v.number() })),
    handoffs: v.array(v.string()),
    overdueAt: v.optional(v.number()),
    /** A staff member replied, took it over, or resolved it. */
    staffTouched: v.boolean(),
    costMicros: v.number(),
    /** The email it began with, so answers stay in its thread. */
    thread: v.optional(v.object({ subject: v.string(), messageId: v.optional(v.string()) })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_request", ["requestId"])
    .index("by_next", ["nextAt"])
    .index("by_created", ["createdAt"])
    .index("by_company", ["companyId"]),

  supportEmailTurns: defineTable({
    caseId: v.id("supportEmailCases"),
    requestId: v.id("supportRequests"),
    companyId: v.id("companies"),
    turn: v.number(),
    kind: turnKindValidator,
    /** proposed: waiting for staff. queued: in the outbox. published: on the request, and its email was handed to the provider. */
    state: v.union(v.literal("running"), v.literal("proposed"), v.literal("queued"), v.literal("published"), v.literal("done"), v.literal("stale"), v.literal("cancelled"), v.literal("discarded"), v.literal("used"), v.literal("failed")),
    evidence: v.array(evidenceValidator),
    tried: v.array(v.string()),
    /** Why it answered, handed over or stopped, in words staff read. Never the model's own reasoning. */
    decision: v.optional(v.string()),
    reason: v.optional(v.string()),
    step: v.optional(v.string()),
    question: v.optional(v.string()),
    text: v.optional(v.string()),
    token: v.optional(v.string()),
    /** Set once this turn's model cost is in the ledger, so it is never counted twice. */
    costedAt: v.optional(v.number()),
    model: v.optional(v.string()),
    messageId: v.optional(v.id("supportMessages")),
    noticeId: v.optional(v.id("messages")),
    sentAt: v.optional(v.number()),
    delivery: v.optional(deliveryValidator),
    at: v.number(),
  })
    .index("by_request_at", ["requestId", "at"])
    .index("by_company", ["companyId"]),

  supportEmailOptOuts: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    via: v.union(v.literal("email"), v.literal("app")),
    at: v.number(),
  }).index("by_company_member", ["companyId", "memberId"]),
};
