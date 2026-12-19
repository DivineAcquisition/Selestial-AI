/**
 * Recruiter's own onboarding: one record per company, from a verified Recruiter subscription to a live
 * application (docs/recruiter/13-purchase-onboarding.md).
 *
 * It is separate from the company's general setup (companySetups): a company that came for Recruiter is
 * never sent through the full-platform setup, and entering the workspace there never counts as Recruiter
 * being set up. This record keeps only where the Owner is, what they chose here and the state of the work
 * prepared for them. The role, the application, the agreement and the inbox stay in their own tables.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

export const ONBOARDING_STAGES = ["company", "role", "inbox", "review"] as const;
export type OnboardingStage = (typeof ONBOARDING_STAGES)[number];

/**
 *  purchase     came for Recruiter and has no verified Recruiter plan yet (still buying, or the payment is
 *               being confirmed). Nothing is prepared.
 *  in_progress  the plan is verified: the guided setup is open and the Owner is led to it.
 *  complete     the application is published and Recruiter is started.
 */
export const ONBOARDING_STATUSES = ["purchase", "in_progress", "complete"] as const;
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number];

/** The prepared work. Each is retried on its own, and none waits for another except where it must. */
export const PREP_KEYS = ["application", "agreement", "messages"] as const;
export type PrepKey = (typeof PREP_KEYS)[number];

/**
 *  queued       waiting to run
 *  working      running now (held by a lease, so a second run can't start)
 *  ready        done and ready to review
 *  needs_info   done as far as it can go: a decision only the Owner can make is missing
 *  failed       stopped after its last attempt; the Owner can retry it
 *  retrying     failed once and will run again by itself
 */
export const PREP_STATES = ["queued", "working", "ready", "needs_info", "failed", "retrying"] as const;
export type PrepState = (typeof PREP_STATES)[number];

export const prepTaskValidator = v.object({
  key: literals(PREP_KEYS),
  state: literals(PREP_STATES),
  /** The onboarding version this was prepared for. A newer version queues it again. */
  version: v.number(),
  attempts: v.number(),
  /** When it may next run (queued or retrying). */
  nextAt: v.optional(v.number()),
  /** A run holds it until then; a run that died is picked up after. */
  leaseUntil: v.optional(v.number()),
  /** What it made, in plain words, and what is still missing. */
  words: v.string(),
  missing: v.array(v.string()),
  /** The plain reason it failed, never a stack trace. */
  problem: v.optional(v.string()),
  updatedAt: v.number(),
});
export type PrepTask = typeof prepTaskValidator.type;

export const onboardingTables = {
  recruiterOnboardings: defineTable({
    companyId: v.id("companies"),
    status: literals(ONBOARDING_STATUSES),
    stage: literals(ONBOARDING_STAGES),
    /** The Owner who started; preparation acts as an active Owner of the company. */
    startedBy: v.id("members"),
    /** How the record began: a purchase on this path, a plan found by billing sync, or a repair of an older subscriber. */
    origin: literals(["purchase", "billing_sync", "repair"] as const),
    /** The Owner's setup workspace (recruiterSetups), which points at the role and the application. */
    setupId: v.optional(v.id("recruiterSetups")),
    /** The workforce agreement prepared here. Never one the company already had. */
    agreementId: v.optional(v.id("agreements")),
    /** The Owner's choice about the hiring inbox: connect now, or later. Later never blocks the link. */
    inbox: v.optional(literals(["connect", "later"] as const)),
    /** Answers that have no other home. Everything else is written where it belongs. */
    answers: v.object({
      state: v.optional(v.string()),
      city: v.optional(v.string()),
      contactEmail: v.optional(v.string()),
      contactPhone: v.optional(v.string()),
      /** Compensation and payment arrangement as the Owner wrote it, for the agreement. Never invented. */
      payWords: v.optional(v.string()),
      /** A schedule key (weekly, biweekly, semimonthly, monthly); older rows may hold the Owner's own words, which are never used as a term. */
      payFrequency: v.optional(v.string()),
      /** The state whose law governs the role's agreement, as the Owner chose it. Never taken from an address. */
      governingState: v.optional(v.string()),
      /** Parts the Owner chose to leave for later, so they aren't asked again. */
      later: v.array(v.string()),
    }),
    /** Rises when an answer that feeds the prepared work changes. Prepared work carries the version it was made for. */
    version: v.number(),
    /** Counts saves, so an older tab or device cannot overwrite a newer one. */
    revision: v.number(),
    tasks: v.array(prepTaskValidator),
    /** The earliest time any task may run: the sweep reads this. Absent when nothing waits. */
    nextAt: v.optional(v.number()),
    /** When each point was first reached. Measured, never estimated. */
    milestones: v.object({
      startedAt: v.number(),
      verifiedAt: v.optional(v.number()),
      companyAt: v.optional(v.number()),
      roleAt: v.optional(v.number()),
      inboxAt: v.optional(v.number()),
      preparedAt: v.optional(v.number()),
      publishedAt: v.optional(v.number()),
      completedAt: v.optional(v.number()),
    }),
    /** The version the one consolidated notice was sent for. A notice is sent once per settled batch. */
    noticedVersion: v.optional(v.number()),
    /**
     * Whether the agreement was ready when that notice was planned. Planning is not delivery: whether the email
     * went is read from its own message row (recruiterOnboarding.emailStatus), never from these fields.
     */
    noticedWithDocument: v.optional(v.boolean()),
    /** When the one follow-up for an agreement that was finished after the first notice was planned. */
    documentNoticedAt: v.optional(v.number()),
    /** Owner-requested resends of the setup email: counted and spaced out, and only ever to the Owner who asked. */
    resends: v.optional(v.object({ count: v.number(), lastAt: v.number() })),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId"])
    .index("by_status_next", ["status", "nextAt"]),
};
