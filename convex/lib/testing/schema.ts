/**
 * The Testing Center's own record of its sandbox checks (convex/testingCenter.ts). Stages, times and reasons only: no
 * message, address, key or customer record is ever kept here, and the records a check made are gone before it is written.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const STAGES = ["trigger", "eligibility", "approval", "attempt", "provider", "delivery", "outcome", "charge", "dashboard"] as const;
export type StageKey = (typeof STAGES)[number];
export const STAGE_LABELS: Record<StageKey, string> = {
  trigger: "Trigger received",
  eligibility: "Eligibility checked",
  approval: "Approval recorded",
  attempt: "Action attempted",
  provider: "Provider accepted",
  delivery: "Delivery confirmed",
  outcome: "Business outcome saved",
  charge: "Usage charged",
  dashboard: "Dashboard updated",
};
export const stageValidator = v.object({
  key: v.union(...(STAGES.map((key) => v.literal(key)) as [ReturnType<typeof v.literal<StageKey>>, ReturnType<typeof v.literal<StageKey>>, ...ReturnType<typeof v.literal<StageKey>>[]])),
  state: v.union(v.literal("passed"), v.literal("failed"), v.literal("not_applicable"), v.literal("not_reached")),
  detail: v.string(),
});

export const testingTables = {
  testRuns: defineTable({
    scenario: v.string(),
    status: v.union(v.literal("running"), v.literal("passed"), v.literal("failed"), v.literal("blocked")),
    environment: v.string(),
    /** The release this backend runs, when its settings name one. */
    build: v.optional(v.string()),
    stages: v.array(stageValidator),
    /** Why it failed or could not run, without anything a record held. */
    reason: v.optional(v.string()),
    startedAt: v.number(),
    elapsedMs: v.optional(v.number()),
    /** 0 first, then one more for each retry of the same check. */
    attempt: v.number(),
    retryOf: v.optional(v.id("testRuns")),
    /** The staff member who started it. Absent: the daily check. */
    startedBy: v.optional(v.id("staff")),
  })
    .index("by_scenario", ["scenario", "startedAt"])
    .index("by_started", ["startedAt"]),
};
