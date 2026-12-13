import { v } from "convex/values";

import { RECRUITER_KIND } from "./recruiter";

export const deadlineValidator = v.union(v.object({ kind: v.literal("days"), days: v.number() }), v.object({ kind: v.literal("date"), date: v.string() }));

export const requestValidator = v.object({
  kind: v.literal(RECRUITER_KIND),
  target: v.number(),
  deadline: deadlineValidator,
  needId: v.optional(v.id("hiringNeeds")),
  zips: v.optional(v.array(v.string())),
  minWeekdays: v.optional(v.number()),
  request: v.optional(v.string()),
});

export const changeValidator = v.object({
  target: v.optional(v.number()),
  deadline: v.optional(deadlineValidator),
  zips: v.optional(v.array(v.string())),
  minWeekdays: v.optional(v.number()),
});
