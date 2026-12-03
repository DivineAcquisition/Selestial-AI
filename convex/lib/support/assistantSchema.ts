/**
 * The support assistant (docs/support/00-architecture.md, Phase 3): what it stores beyond the request and its
 * messages (./requestSchema.ts).
 *
 * A conversation with the assistant IS a support request at stage "assistant": only the member who started it
 * sees it, it is in no staff queue, and no email goes. "Talk to our team" moves that same request to stage
 * "team" once; asking again returns it.
 *
 *  - supportAssistantRuns    one answer being written: its state, steps, tokens and cost. Internal: never read
 *                            by a company function except through the message it writes.
 *  - supportAssistantSpend   what the assistant cost Selestial in a month, across every company, so a
 *                            platform cap can stop it before more is spent. Never customer credits.
 *  - supportAssistantStats   counts per company per day (questions, answers, helpful, escalations, cost). Kept
 *                            after a conversation's words are deleted (90 days), so nothing needed for metrics
 *                            depends on keeping what people wrote.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { fixTargetValidator } from "./fixSchema";

// The same list as requestSchema's: kept here so the two schema files don't import each other.
const healthKeyValidator = v.union(v.literal("email"), v.literal("texting"), v.literal("apps"), v.literal("imports"), v.literal("billing"), v.literal("agents"), v.literal("setup"));
const toneValidator = v.union(v.literal("good"), v.literal("working"), v.literal("attention"), v.literal("problem"), v.literal("neutral"));
const linkValidator = v.union(v.object({ label: v.string(), href: v.string() }), v.null());

/** What a fact card is about, for its heading and icon. Each comes from one read-only tool. */
export const FACT_TOPICS = ["configuration", "timeline", "approvals", "delivery", "usage", "issues"] as const;
export type FactTopic = (typeof FACT_TOPICS)[number];

/**
 * A card in an assistant answer. Every card is built by code from what a tool read, for this member, at that
 * moment: the model chooses which tools to call, never what a card says. Cards are facts; the model's words
 * around them may include possibilities, which it must label as such.
 *
 *  - status: one part of account health (lib/support/health.ts), with its fix link and "Check again".
 *  - facts: rows read by one tool (agent settings, activity, approvals, delivery, credit use).
 *  - guide: a published help guide, opened in place.
 *  - team: the assistant suggests talking to Selestial's team, and why.
 *  - fix: a fix from the allowlist (./fixes.ts) the assistant offers. The card stores only what to fix; what
 *    it does, before and after, and whether this person may make it are read live when it is shown, and it
 *    runs only when the person presses Confirm (convex/supportFixes.ts apply). The assistant never runs it.
 */
export const cardValidator = v.union(
  v.object({
    kind: v.literal("status"),
    key: healthKeyValidator,
    label: v.string(),
    tone: toneValidator,
    summary: v.string(),
    details: v.array(v.string()),
    checkedAt: v.union(v.number(), v.null()),
    stale: v.boolean(),
    fix: linkValidator,
    guide: v.union(v.string(), v.null()),
    canCheck: v.boolean(),
    noCheck: v.union(v.string(), v.null()),
  }),
  v.object({
    kind: v.literal("facts"),
    topic: v.union(v.literal("configuration"), v.literal("timeline"), v.literal("approvals"), v.literal("delivery"), v.literal("usage"), v.literal("issues")),
    title: v.string(),
    summary: v.string(),
    rows: v.array(v.object({ label: v.string(), value: v.string(), tone: toneValidator, at: v.union(v.number(), v.null()) })),
    link: linkValidator,
    /** When these facts were read. */
    readAt: v.number(),
  }),
  v.object({ kind: v.literal("guide"), id: v.string(), title: v.string(), purpose: v.string() }),
  v.object({ kind: v.literal("team"), reason: v.string() }),
  v.object({ kind: v.literal("fix"), target: fixTargetValidator, title: v.string() }),
);
export type Card = typeof cardValidator.type;

/**
 * The summary a person reviews before their conversation goes to the team. Drafted by the assistant (or from
 * what was checked, when the assistant can't write one), edited by the person, and stored as they sent it.
 */
export const escalationFields = {
  /** What's wrong, in the person's words as edited. */
  issue: v.string(),
  /** What the assistant checked and found: one line per card, written by code, not editable. */
  checked: v.array(v.string()),
  /** What's still unknown. */
  unknown: v.string(),
  /** How it affects the business. */
  impact: v.string(),
  /** What the person or the assistant suggests the team look at first. */
  nextStep: v.string(),
};

export const escalationDraftValidator = v.union(
  v.object({ state: v.literal("writing"), at: v.number() }),
  v.object({ state: v.literal("ready"), at: v.number(), by: v.union(v.literal("assistant"), v.literal("checks")), area: v.optional(v.string()), ...escalationFields }),
);

export const escalationValidator = v.object({
  at: v.number(),
  memberId: v.id("members"),
  ...escalationFields,
  /** Whether the team may read the conversation with the assistant. Off: they see only this summary. */
  shareConversation: v.boolean(),
  /** Whether account status for the area went with it (the request's `diagnostics`). */
  shareStatus: v.boolean(),
});

export const runStatusValidator = v.union(v.literal("queued"), v.literal("running"), v.literal("completed"), v.literal("stopped"), v.literal("failed"));
export type AssistantRunStatus = typeof runStatusValidator.type;

export const assistantTables = {
  supportAssistantRuns: defineTable({
    companyId: v.id("companies"),
    requestId: v.id("supportRequests"),
    memberId: v.id("members"),
    /** answer: a reply in the conversation. summary: the escalation draft. */
    kind: v.union(v.literal("answer"), v.literal("summary")),
    userMessageId: v.optional(v.id("supportMessages")),
    assistantMessageId: v.optional(v.id("supportMessages")),
    status: runStatusValidator,
    stopRequestedAt: v.optional(v.number()),
    startedAt: v.number(),
    heartbeatAt: v.number(),
    endedAt: v.optional(v.number()),
    steps: v.number(),
    usage: v.object({ inputTokens: v.number(), outputTokens: v.number() }),
    /** What this run cost Selestial, in millionths of a dollar, at the model's listed rates. */
    costMicros: v.number(),
    /** provider:model that last answered. Never shown to the company. */
    model: v.optional(v.string()),
    /** A backup provider continued after an outage. */
    usedBackup: v.optional(v.boolean()),
    error: v.optional(v.string()),
  })
    .index("by_request_started", ["requestId", "startedAt"])
    .index("by_status_heartbeat", ["status", "heartbeatAt"])
    .index("by_company_started", ["companyId", "startedAt"]),

  supportAssistantSpend: defineTable({
    /** "2026-12", in UTC. */
    month: v.string(),
    micros: v.number(),
    runs: v.number(),
  }).index("by_month", ["month"]),

  supportAssistantStats: defineTable({
    companyId: v.id("companies"),
    /** "2026-12-03", in UTC. */
    day: v.string(),
    conversations: v.number(),
    questions: v.number(),
    answers: v.number(),
    failed: v.number(),
    limited: v.number(),
    helpful: v.number(),
    unhelpful: v.number(),
    escalations: v.number(),
    micros: v.number(),
    /** Answers a backup provider finished after the main one failed. Absent on days before it was counted. */
    backups: v.optional(v.number()),
  })
    .index("by_company_day", ["companyId", "day"])
    // Support metrics across companies (convex/supportMetrics.ts).
    .index("by_day", ["day"]),
};
