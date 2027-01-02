/**
 * Field operations: the records a visit's day adds to the shared model, kept apart from everything they sit
 * beside (docs/field/00-architecture.md).
 *
 *  - timeEntries: what a cleaner recorded about their own time on one assignment: work sessions (check-in to
 *    check-out) and breaks inside them. A time entry is a record of time, never approved pay: Team Pay reads
 *    it as the "worked" minutes and the Owner still approves every earning.
 *  - timeCorrections: a cleaner's request to change a time entry (or add a missing one), and a person's
 *    decision, with what the entry was before and after. Nothing changes a time entry without one.
 *  - cleanerAccounts: a sign-in bound to one cleaner in one company, for My Work. It grants that cleaner's own
 *    work and nothing an office member can see. Bound only by proving the cleaner's identity (a verified
 *    portal link, or the sign-in's verified email matching the cleaner's), and revocable by the office.
 *
 *  - checklistAreas: an area of one visit's checklist that asks for its own before and after photos, or for the
 *    crew lead to confirm it. Issued with the checklist and only where the service's checklist says so.
 *
 * Every timestamp a cleaner's phone reports is kept beside the server's own receipt time, never in its
 * place: "reported" is what the phone said, "startedAt"/"endedAt" is when Selestial received it.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { AREA_OUTCOMES } from "../checklist/areas";
import { literals } from "../statuses";

/** What a cleaner can report from a visit. Each has an owner (lib/field/issues.ts). */
export const ISSUE_CATEGORIES = ["no_access", "extra_work", "condition_differs", "supplies", "damage_safety", "running_late", "unable_to_finish", "other"] as const;
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];
export const ISSUE_URGENCIES = ["routine", "soon", "urgent"] as const;
export type IssueUrgency = (typeof ISSUE_URGENCIES)[number];

export const TIME_VIA = ["link", "my_work", "office"] as const;
export type TimeVia = (typeof TIME_VIA)[number];

const positionValidator = v.object({ lat: v.number(), lng: v.number(), accuracyM: v.optional(v.number()) });

/** Company settings for the field: safety guidance shown to cleaners, and what customers are told before a visit. */
export const fieldSettingsValidator = v.object({
  /** Who a cleaner calls about an urgent safety or damage concern. Shown on every visit page. */
  safetyPhone: v.optional(v.string()),
  /** The company's own words for an emergency, shown above the issue form. Absent: the default guidance. */
  emergencyGuidance: v.optional(v.string()),
  /** What a customer should do before a visit, shown on their visit page. */
  customerPrep: v.optional(v.string()),
  /** Hours after a visit's end before an open work session is flagged as a missing check-out. */
  checkoutGraceHours: v.optional(v.number()),
});
export type FieldSettings = typeof fieldSettingsValidator.type;

export const fieldTables = {
  checklistAreas: defineTable({
    companyId: v.id("companies"),
    jobId: v.id("jobs"),
    /** The area's id on the checklist it came from. Tasks and photos of the area carry it. */
    key: v.string(),
    order: v.number(),
    name: v.string(),
    /** Needs a before and an after photo of this area. */
    photos: v.boolean(),
    /** The crew lead says Complete, Partial or Not done. Complete needs both photos; the others need a note. */
    confirm: v.boolean(),
    outcome: v.optional(v.object({ status: literals(AREA_OUTCOMES), note: v.optional(v.string()), byCleanerId: v.id("cleaners"), at: v.number() })),
    revision: v.optional(v.number()),
  }).index("by_company_job", ["companyId", "jobId", "order"]),

  timeEntries: defineTable({
    companyId: v.id("companies"),
    jobId: v.id("jobs"),
    assignmentId: v.id("assignments"),
    cleanerId: v.id("cleaners"),
    kind: v.union(v.literal("work"), v.literal("break")),
    /** When Selestial received the start. */
    startedAt: v.number(),
    /** When Selestial received the end. Absent while the session or break is open. */
    endedAt: v.optional(v.number()),
    /** What the phone said, when it sent its own time (for example a tap queued while offline). Never used in place of the receipt time. */
    reportedStartAt: v.optional(v.number()),
    reportedEndAt: v.optional(v.number()),
    startVia: literals(TIME_VIA),
    endVia: v.optional(literals(TIME_VIA)),
    /** Only for a work session's start (check-in) and end (check-out), and only when the phone gave one. Taken once, for that action. */
    startPosition: v.optional(positionValidator),
    endPosition: v.optional(positionValidator),
    /** Something a person should look at. Set by the sweep or a refused overlap; never a conclusion about the cleaner. */
    flag: v.optional(v.union(v.literal("checkout_missing"), v.literal("overlap"))),
    /** Counts every change, so a stale correction cannot overwrite a newer one. */
    revision: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_assignment", ["companyId", "assignmentId", "startedAt"])
    .index("by_company_cleaner", ["companyId", "cleanerId", "startedAt"])
    .index("by_company_job", ["companyId", "jobId", "startedAt"])
    /** Open sessions across companies, for the missing check-out sweep. */
    .index("by_kind_open", ["kind", "endedAt", "flag", "startedAt"]),

  timeCorrections: defineTable({
    companyId: v.id("companies"),
    jobId: v.id("jobs"),
    assignmentId: v.id("assignments"),
    cleanerId: v.id("cleaners"),
    /** The entry to change. Absent: a session or break that was never recorded. */
    entryId: v.optional(v.id("timeEntries")),
    /** The entry's revision the request was made against. */
    entryRevision: v.optional(v.number()),
    kind: v.union(v.literal("work"), v.literal("break")),
    requested: v.object({ startedAt: v.optional(v.number()), endedAt: v.optional(v.number()) }),
    /** The cleaner's (or the office's) words. Untrusted text. */
    reason: v.string(),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("declined"), v.literal("withdrawn")),
    via: literals(TIME_VIA),
    /** Set when the office made the correction itself rather than a cleaner asking. */
    byMember: v.optional(v.id("members")),
    requestedAt: v.number(),
    decision: v.optional(v.object({ by: v.id("members"), at: v.number(), note: v.optional(v.string()) })),
    /** The entry as it was, and as the approval left it. */
    before: v.optional(v.object({ startedAt: v.number(), endedAt: v.optional(v.number()) })),
    after: v.optional(v.object({ startedAt: v.number(), endedAt: v.optional(v.number()) })),
  })
    .index("by_company_status", ["companyId", "status", "requestedAt"])
    /** One visit's corrections by status, so a visit's own pending ones are read however many wait elsewhere. */
    .index("by_company_job_status", ["companyId", "jobId", "status", "requestedAt"])
    .index("by_company_assignment", ["companyId", "assignmentId", "requestedAt"])
    .index("by_company_cleaner", ["companyId", "cleanerId", "requestedAt"]),

  cleanerAccounts: defineTable({
    companyId: v.id("companies"),
    cleanerId: v.id("cleaners"),
    /** The sign-in subject and its issuer. */
    userId: v.string(),
    issuer: v.string(),
    email: v.string(),
    linkedAt: v.number(),
    linkedVia: v.union(v.literal("portal_link"), v.literal("verified_email")),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(v.id("members")),
    revokeReason: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_company_cleaner", ["companyId", "cleanerId"]),
};
