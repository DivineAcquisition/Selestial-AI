import { v } from "convex/values";

import { CARE_KIND } from "./care";
import { DISPATCH_KIND } from "./dispatch";
import { MARKETING_KIND } from "./marketing";
import { PROSPECTOR_KIND } from "./prospector";
import { QUALITY_KIND } from "./quality";
import { RECRUITER_KIND } from "./recruiter";
import { RETENTION_KIND } from "./retention";
import { SALES_KIND } from "./sales";

export const deadlineValidator = v.union(
  v.object({ kind: v.literal("days"), days: v.number() }),
  v.object({ kind: v.literal("date"), date: v.string() }),
);

export const requestValidator = v.union(
  v.object({
    kind: v.literal(RECRUITER_KIND),
    target: v.number(),
    deadline: deadlineValidator,
    needId: v.optional(v.id("hiringNeeds")),
    zips: v.optional(v.array(v.string())),
    minWeekdays: v.optional(v.number()),
    request: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(DISPATCH_KIND),
    /** The percentage of visits covered at their checkpoint. */
    target: v.number(),
    leadHours: v.optional(v.number()),
    /** Optional end date; a standard otherwise runs until it is stopped. */
    deadline: v.optional(deadlineValidator),
    request: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(SALES_KIND),
    /** "add $5,000" is the net change; "reach $40,000" is the total. Whole cents a month. */
    mode: v.union(v.literal("add"), v.literal("reach")),
    amountCents: v.number(),
    deadline: deadlineValidator,
    allowDiscounts: v.optional(v.boolean()),
    team: v.optional(v.boolean()),
    area: v.optional(v.string()),
    zips: v.optional(v.array(v.string())),
    focus: v.optional(v.array(v.union(v.literal("open_quotes"), v.literal("former_customers")))),
    adCeilingCents: v.optional(v.number()),
    request: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(RETENTION_KIND),
    /** Booking value to win back, in whole cents. */
    amountCents: v.number(),
    deadline: deadlineValidator,
    inactiveDays: v.optional(v.number()),
    discountCeiling: v.optional(v.number()),
    request: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(CARE_KIND),
    /** The percentage of routine requests with a first reply in time. */
    target: v.number(),
    minutes: v.optional(v.number()),
    deadline: v.optional(deadlineValidator),
    request: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(QUALITY_KIND),
    /** The percentage of done visits reviewed in time, evidence complete. */
    target: v.number(),
    hours: v.optional(v.number()),
    deadline: v.optional(deadlineValidator),
    request: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(MARKETING_KIND),
    /** Bookings through campaigns. */
    target: v.number(),
    deadline: deadlineValidator,
    request: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal(PROSPECTOR_KIND),
    /** Businesses with a first walkthrough booked. */
    target: v.number(),
    deadline: deadlineValidator,
    request: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal("research.assessment"),
    topic: v.string(),
    location: v.string(),
    questions: v.optional(v.array(v.string())),
    deadline: deadlineValidator,
    request: v.optional(v.string()),
  })
);

export const changeValidator = v.object({
  target: v.optional(v.number()),
  deadline: v.optional(deadlineValidator),
  zips: v.optional(v.array(v.string())),
  minWeekdays: v.optional(v.number()),
  leadHours: v.optional(v.number()),
  /** Sales: whether discounts inside the company's rules are allowed. "Keep the goal but drop discounts". */
  allowDiscounts: v.optional(v.boolean()),
  /** Sales team plans: the most Marketing may plan in ads, in whole cents. Planning only: spend needs its own authorization. */
  adCeilingCents: v.optional(v.number()),
  /** Retention: the largest discount a return offer may carry, in percent. */
  discountCeiling: v.optional(v.number()),
  /** Care: business minutes to a first reply. */
  minutes: v.optional(v.number()),
  /** Quality: hours after a visit is done to a complete review. */
  hours: v.optional(v.number()),
});
