/**
 * What each person was owed and what became of it (docs/notifications/00-architecture.md §3).
 *
 *   noticeSettings     the company's switches: whether any of this runs, and its choices for each notice
 *   noticeTemplates    its own words, in versions. A published version is never edited
 *   noticeObligations  one row per person, thing and moment. The messages that tried to meet it point back to it
 *
 * An obligation is not a message. A person may be told by text, by an email after the text failed, by Care's own reply, or
 * by someone in the office on the phone: the obligation is the one place that says which, and whether anyone still has to act.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { actorValidator } from "../eventShapes";
import { ruleKeyValidator } from "./catalog";

/** off: nothing new goes. preview: what would have gone is recorded and nothing is sent. on: it runs. */
export const noticeStateValidator = v.union(v.literal("off"), v.literal("preview"), v.literal("on"));
export type NoticeState = typeof noticeStateValidator.type;

/** A company's choices for one notice. Anything absent follows Selestial's default. */
export const ruleChoiceValidator = v.object({
  enabled: v.optional(v.boolean()),
  sms: v.optional(v.boolean()),
  email: v.optional(v.boolean()),
  mode: v.optional(v.union(v.literal("first"), v.literal("both"))),
  minutes: v.optional(v.number()),
  /** Who else is told when a person hasn't acted in time. */
  backupId: v.optional(v.id("members")),
});
export type RuleChoice = typeof ruleChoiceValidator.type;

export const wordsValidator = v.object({ sms: v.string(), subject: v.string(), preheader: v.string(), email: v.string(), action: v.string() });

export const OBLIGATION_STATES = [
  /** Waiting for a person to approve the words. */
  "awaiting_approval",
  /** At least one message is planned, held or on its way. */
  "pending",
  /** A provider took it. Not the same as delivered. */
  "sent",
  "delivered",
  /** Nobody knows whether it went. It is not sent again by itself. */
  "unknown",
  /** It could not go, and why is in `why`. */
  "blocked",
  "failed",
  /** Met another way: Care's reply, a workflow, or a person who told them. */
  "met",
  /** Something newer took its place before it went. */
  "superseded",
  /** Recorded while the company was only previewing. Nothing was sent. */
  "preview",
] as const;
export const obligationStateValidator = v.union(...OBLIGATION_STATES.map((state) => v.literal(state)));
export type ObligationState = (typeof OBLIGATION_STATES)[number];
/** Still open: something may yet go, or somebody has to act. */
export const OPEN_STATES: readonly ObligationState[] = ["awaiting_approval", "pending"];

/** Everything about a plan its client hadn't heard when this was written (lib/notices/planNews.ts). */
export const planNewsValidator = v.object({
  /** New times or days, each from its own day. `dates` are the visits they knew of that it replaces; `made`, visits it made that were called off since. */
  changes: v.array(v.object({ from: v.number(), schedule: v.string(), dates: v.array(v.number()), made: v.array(v.number()) })),
  paused: v.union(v.null(), v.object({ from: v.number(), until: v.union(v.number(), v.null()), dates: v.array(v.number()) })),
  resumed: v.union(v.null(), v.object({ from: v.number() })),
  ended: v.union(v.null(), v.object({ from: v.number(), lastDay: v.union(v.number(), v.null()), dates: v.array(v.number()) })),
  /** Single visits that won't happen. */
  off: v.array(v.number()),
  /** Whether they believed the service was paused before this. */
  knewPaused: v.boolean(),
});

export const noticeTables = {
  noticeSettings: defineTable({
    companyId: v.id("companies"),
    state: noticeStateValidator,
    /** Everything of this kind waits, and nothing new is planned, until it is lifted. */
    paused: v.optional(v.object({ at: v.number(), by: v.id("members"), reason: v.optional(v.string()) })),
    rules: v.record(v.string(), ruleChoiceValidator),
    /** Counts saves, so an old browser tab can't undo a newer one. */
    revision: v.number(),
    updatedAt: v.number(),
    updatedBy: v.id("members"),
  })
    .index("by_company", ["companyId"])
    /** The companies that run them, for the sweeps. */
    .index("by_state", ["state"]),

  noticeTemplates: defineTable({
    companyId: v.id("companies"),
    rule: ruleKeyValidator,
    version: v.number(),
    status: v.union(v.literal("draft"), v.literal("published"), v.literal("retired")),
    words: wordsValidator,
    /** A version that brought back an earlier one, or Selestial's own words (0). */
    restoredFrom: v.optional(v.number()),
    createdBy: v.id("members"),
    createdAt: v.number(),
    publishedAt: v.optional(v.number()),
    publishedBy: v.optional(v.id("members")),
  }).index("by_company_rule", ["companyId", "rule", "version"]),

  noticeObligations: defineTable({
    companyId: v.id("companies"),
    /** Names the one thing this is: rule, record, revision, stage and person. The same event twice finds the same row. */
    key: v.string(),
    rule: ruleKeyValidator,
    audience: v.union(v.literal("customer"), v.literal("cleaner")),
    customerId: v.optional(v.id("customers")),
    cleanerId: v.optional(v.id("cleaners")),
    jobId: v.optional(v.id("jobs")),
    assignmentId: v.optional(v.id("assignments")),
    bookingSessionId: v.optional(v.id("bookingSessions")),
    bookingId: v.optional(v.id("bookings")),
    /** A plan, in whichever of the two plan systems it is. */
    planRef: v.optional(v.string()),
    teamPaymentId: v.optional(v.id("teamPayments")),
    /** What a plan's notice says, kept as facts so newer news can be added to it instead of sent beside it. */
    planNews: v.optional(planNewsValidator),
    /** The start time the words name. */
    visitAt: v.optional(v.number()),
    /** The time the client knew the visit by when this was written: not always the time it had last. */
    knownAt: v.optional(v.number()),
    /** The arrival estimate they name. */
    etaAt: v.optional(v.number()),
    /** After this it is no use to them. */
    expiresAt: v.optional(v.number()),
    state: obligationStateValidator,
    /** Why it is in this state, in words a person can act on. Never a provider's raw answer, an address or a link. */
    why: v.optional(v.string()),
    /** The policy's code, or this module's own, for counting. */
    code: v.optional(v.string()),
    /** Who has this work: this module, one of the company's workflows, Care, or a person. */
    owner: v.object({ kind: v.union(v.literal("notices"), v.literal("workflow"), v.literal("care"), v.literal("person")), name: v.optional(v.string()), id: v.optional(v.string()) }),
    /** A person started it and saw the words. Such a message is theirs: a paused rollout doesn't hold it. */
    byPerson: v.boolean(),
    /** Someone told them another way. */
    override: v.optional(v.object({ by: v.id("members"), at: v.number(), note: v.optional(v.string()) })),
    /** What the words were filled in with: names and times, never a link, a code or an amount of pay. */
    vars: v.optional(v.record(v.string(), v.string())),
    /** The words waiting for approval. */
    draft: v.optional(v.object({ words: wordsValidator, dueAt: v.number() })),
    approvedBy: v.optional(v.id("members")),
    /** Told someone else that nobody had acted. */
    escalatedAt: v.optional(v.number()),
    attempts: v.number(),
    taskId: v.optional(v.id("tasks")),
    actor: actorValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_job", ["companyId", "jobId", "createdAt"])
    .index("by_company_plan", ["companyId", "planRef", "createdAt"])
    .index("by_company_session", ["companyId", "bookingSessionId"])
    .index("by_company_state", ["companyId", "state", "updatedAt"]),
};
