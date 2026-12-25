/**
 * The stored shape of what a person composed onto an objective (lib/objectives/compose.ts). Kept apart, with nothing
 * but Convex's validators imported, because the schema reads it while every other module is still loading.
 */
import { v, type Infer } from "convex/values";

export const reportValidator = v.object({
  cadence: v.union(v.literal("weekly"), v.literal("daily")),
  /** Weekly: 0 Sunday … 6 Saturday, on the company's clock. */
  weekday: v.optional(v.number()),
  /** Minutes after local midnight. */
  minute: v.number(),
});
export type Report = Infer<typeof reportValidator>;

export const composeValidator = v.object({
  excluded: v.optional(v.array(v.union(v.literal("discounts"), v.literal("advertising"), v.literal("publishing"), v.literal("cold_outreach")))),
  report: v.optional(reportValidator),
});
export type Compose = Infer<typeof composeValidator>;
