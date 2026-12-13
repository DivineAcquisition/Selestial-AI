import { v } from "convex/values";

import { DISPATCH_KIND } from "./dispatch";
import { RECRUITER_KIND } from "./recruiter";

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
);

export const changeValidator = v.object({
  target: v.optional(v.number()),
  deadline: v.optional(deadlineValidator),
  zips: v.optional(v.array(v.string())),
  minWeekdays: v.optional(v.number()),
  leadHours: v.optional(v.number()),
});
