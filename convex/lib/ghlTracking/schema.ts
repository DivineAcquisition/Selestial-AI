/**
 * Selestial's own funnel tracking in the GoHighLevel location that holds the "Selestial Trial" pipeline.
 * Separate from the retired prospect CRM sync (convex/prospectSync.ts) and from a cleaning company's
 * HighLevel connection.
 *
 *   ghlTrackingJobs    one outbox row per real product event, sent in the background
 *   ghlTrackingLinks   the GoHighLevel contact and opportunity already matched to an email
 *   ghlTrackingSetup   pipeline, stage and custom-field ids last read from that location
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { touchValidator } from "../acquisition/schema";

export const GHL_TRACKING_EVENTS = ["signup", "trial_started", "demo_booked", "customer", "lost", "demo_cancelled", "demo_no_show"] as const;
export type GhlTrackingEvent = (typeof GHL_TRACKING_EVENTS)[number];

export const GHL_TRACKING_STATUSES = ["held", "queued", "working", "completed", "retry", "failed", "needs_attention"] as const;

export const ghlTrackingTables = {
  ghlTrackingJobs: defineTable({
    /** Fixed when the row is made, so a repeated webhook or a second trial check queues nothing new. */
    eventKey: v.string(),
    event: literals(GHL_TRACKING_EVENTS),
    email: v.string(),
    name: v.optional(v.string()),
    companyName: v.optional(v.string()),
    companyId: v.optional(v.id("companies")),
    demoBookingId: v.optional(v.id("demoBookings")),
    first: v.optional(touchValidator),
    last: v.optional(touchValidator),
    occurredAt: v.number(),
    status: literals(GHL_TRACKING_STATUSES),
    attempts: v.number(),
    nextAttemptAt: v.number(),
    lastError: v.optional(v.string()),
    ghlContactId: v.optional(v.string()),
    ghlOpportunityId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_event_key", ["eventKey"])
    .index("by_status_next", ["status", "nextAttemptAt"])
    .index("by_email", ["email", "createdAt"])
    .index("by_company", ["companyId"]),

  ghlTrackingLinks: defineTable({
    email: v.string(),
    ghlContactId: v.optional(v.string()),
    ghlOpportunityId: v.optional(v.string()),
    stage: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_email", ["email"]),

  ghlTrackingSetup: defineTable({
    pipelineId: v.optional(v.string()),
    stageIds: v.record(v.string(), v.string()),
    fieldIds: v.record(v.string(), v.string()),
    missing: v.array(v.string()),
    checkedAt: v.number(),
  }),
};
