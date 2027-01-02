/**
 * The Selestial mobile app's records (mobile/README.md, docs/mobile/00-architecture.md).
 *
 *  - mobileInstallations: one phone's push address for one person in one company and role. Registered only by the
 *    signed-in person through a live membership (the office) or a live My Work binding (a cleaner). A phone has one row,
 *    and only while it is registered: signing out, another person or company on the same phone, or the office
 *    disconnecting My Work deletes it. Marked invalid when Expo says the token is no longer registered. Every send
 *    re-checks the membership or binding first, so someone whose access ended gets nothing.
 *  - mobileNotices: the in-app notification center for the mobile app. A notice holds minimal words (no customer
 *    names, addresses, access details or pay) and a target the app opens after it re-reads the record with the
 *    person's own access. Opening a notice changes nothing but its read time. One notice per event and person
 *    (`dedupeKey`), however often the event is reported. Its push delivery is tracked on the notice.
 *
 * Both are company records: classified in lib/trust/companyDeletion.ts and lib/trust/exportTables.ts.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

export const MOBILE_NOTICE_KINDS = ["offer", "assignment_changed", "urgent_issue", "running_late", "coverage_gap", "approval", "evidence_request", "visit_submitted"] as const;
export type MobileNoticeKind = (typeof MOBILE_NOTICE_KINDS)[number];

/** The phones one person can have registered in one company and role. Another one replaces the oldest. */
export const MOST_PHONES = 10;

export const mobileAudienceValidator = v.union(v.object({ kind: v.literal("member"), memberId: v.id("members") }), v.object({ kind: v.literal("cleaner"), cleanerId: v.id("cleaners") }));

export const mobileTargetValidator = v.union(
  v.object({ kind: v.literal("offer"), assignmentId: v.id("assignments") }),
  v.object({ kind: v.literal("visit"), assignmentId: v.id("assignments") }),
  v.object({ kind: v.literal("schedule") }),
  v.object({ kind: v.literal("job"), jobId: v.id("jobs") }),
  v.object({ kind: v.literal("approval"), approvalId: v.id("approvals") }),
);

export const mobileTables = {
  mobileInstallations: defineTable({
    companyId: v.id("companies"),
    audience: mobileAudienceValidator,
    /** The member's or cleaner's id, for the index. */
    audienceId: v.string(),
    /** The sign-in subject and issuer that registered it. */
    userId: v.string(),
    issuer: v.string(),
    /** A random id the app keeps for this install. One row each: the same phone registering again replaces its row. */
    installationId: v.string(),
    /** The Expo push token. Absent while notifications are not allowed on the phone. */
    expoToken: v.optional(v.string()),
    platform: v.union(v.literal("ios"), v.literal("android")),
    /** The app build's environment (development, preview). A production build never registers against another backend. */
    appEnv: v.string(),
    permission: v.union(v.literal("granted"), v.literal("denied"), v.literal("undetermined")),
    createdAt: v.number(),
    updatedAt: v.number(),
    /** Expo answered DeviceNotRegistered: the token is dead until the app registers a new one. */
    invalidAt: v.optional(v.number()),
  })
    .index("by_audience", ["companyId", "audienceId"])
    .index("by_installation", ["installationId"])
    .index("by_token", ["expoToken"])
    .index("by_company", ["companyId", "createdAt"]),

  mobileNotices: defineTable({
    companyId: v.id("companies"),
    audience: mobileAudienceValidator,
    audienceId: v.string(),
    kind: literals(MOBILE_NOTICE_KINDS),
    /** Lock-screen safe: no names, addresses, access details or amounts. */
    title: v.string(),
    body: v.string(),
    target: mobileTargetValidator,
    /** The event that made it: one notice per event and person. */
    dedupeKey: v.string(),
    createdAt: v.number(),
    readAt: v.optional(v.number()),
    push: v.object({
      state: v.union(v.literal("none"), v.literal("queued"), v.literal("sent"), v.literal("failed"), v.literal("off")),
      attempts: v.number(),
      tickets: v.optional(v.array(v.object({ installationId: v.string(), ticketId: v.optional(v.string()), error: v.optional(v.string()) }))),
      lastError: v.optional(v.string()),
      sentAt: v.optional(v.number()),
      receiptsCheckedAt: v.optional(v.number()),
    }),
  })
    .index("by_audience_created", ["companyId", "audienceId", "createdAt"])
    .index("by_audience_unread", ["companyId", "audienceId", "readAt"])
    .index("by_company_dedupe", ["companyId", "dedupeKey"])
    .index("by_push_created", ["push.state", "createdAt"])
    .index("by_company_created", ["companyId", "createdAt"]),
};
