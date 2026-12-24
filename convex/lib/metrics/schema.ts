/**
 * What a person keeps about the Performance dashboard: their own view of it, and the owner's goals.
 *
 * Neither holds any customer data or any figure. A saved view is a list of measure ids, a period preset and filter
 * values; it grants nothing, and it is checked again against the person's access whenever it is read.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { COMPARISONS, PRESETS } from "./periods";

export const LANDINGS = ["today", "performance"] as const;
export const CHARTS = ["cumulative", "daily"] as const;
export const BREAKDOWNS = ["service", "segment", "area"] as const;

export const filtersValidator = v.object({
  area: v.optional(v.string()),
  service: v.optional(v.string()),
  segment: v.optional(v.string()),
  source: v.optional(v.string()),
});

export const savedViewValidator = v.object({
  name: v.string(),
  preset: literals(PRESETS),
  comparison: literals(COMPARISONS),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
  filters: filtersValidator,
  headlines: v.array(v.string()),
});

export const GOAL_METRICS = ["completed_revenue", "inquiry_conversion", "client_retention", "capacity_committed"] as const;
export const GOAL_PERIODS = ["week", "month", "quarter"] as const;

export const performanceTables = {
  performanceViews: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    /** Where Home opens for this person. Other members keep their own; nobody's is changed by another. */
    landing: literals(LANDINGS),
    headlines: v.array(v.string()),
    chart: literals(CHARTS),
    breakdownBy: literals(BREAKDOWNS),
    panels: v.object({ attention: v.boolean(), breakdown: v.boolean(), capacity: v.boolean() }),
    saved: v.array(savedViewValidator),
    updatedAt: v.number(),
  }).index("by_company_member", ["companyId", "memberId"]),

  /**
   * An owner's goal for one measure. Versioned: a change writes a new row and closes the old one, so a past period
   * is always judged against the goal that was in force then. No default benchmark is ever supplied.
   */
  performanceGoals: defineTable({
    companyId: v.id("companies"),
    metric: literals(GOAL_METRICS),
    period: literals(GOAL_PERIODS),
    /** at_least / at_most for a figure; band for capacity, which is healthy between two shares. */
    direction: v.union(v.literal("at_least"), v.literal("at_most"), v.literal("band")),
    /** Cents for money; basis points (10,000 = 100%) for a rate. */
    target: v.number(),
    targetHigh: v.optional(v.number()),
    /** First day the goal applies, on the company's calendar. */
    effectiveFrom: v.string(),
    area: v.optional(v.string()),
    version: v.number(),
    /** Set when a newer version or a removal replaced it. */
    endedAt: v.optional(v.number()),
    setBy: v.id("members"),
    createdAt: v.number(),
  }).index("by_company_metric", ["companyId", "metric", "version"]),
};
