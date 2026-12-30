/**
 * Watch progress of the public Selestial demo video, keyed by the GoHighLevel contact id in the nurture link.
 * Not a cleaning-company table: these rows belong to Selestial's own booked-call contacts.
 *
 *   demoVideoProgress   one row per contact: merged unique intervals, seconds, percent, GHL delivery state
 *   demoVideoSetup      custom-field ids last read from the tracking location
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

export const DEMO_VIDEO_SYNC_STATUSES = ["held", "queued", "working", "completed", "retry", "failed", "skipped", "needs_attention"] as const;

export const demoVideoTables = {
  demoVideoProgress: defineTable({
    cid: v.string(),
    intervals: v.array(v.object({ start: v.number(), end: v.number() })),
    secondsWatched: v.number(),
    maxPercent: v.number(),
    tagsApplied: v.array(v.string()),
    status: literals(DEMO_VIDEO_SYNC_STATUSES),
    attempts: v.number(),
    nextAttemptAt: v.number(),
    lastError: v.optional(v.string()),
    lockUntil: v.optional(v.number()),
    lastWatchedAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_cid", ["cid"])
    .index("by_status_next", ["status", "nextAttemptAt"]),

  demoVideoSetup: defineTable({
    fieldIds: v.record(v.string(), v.string()),
    missing: v.array(v.string()),
    checkedAt: v.number(),
  }),
};
