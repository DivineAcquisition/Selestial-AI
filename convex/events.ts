/** Reading the event log. There is no function that writes, changes or removes an event from outside. */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { companyQuery } from "./lib/builders";
import { subjectValidator } from "./lib/events";
import type { Role } from "./lib/roles";

/**
 * Money is the Owner's: Finance amounts, prices and a cleaner's pay are kept out of what anyone else reads here,
 * as Finance and pay are everywhere else (platform review P4-030: the raw log handed them to Office and Managers).
 */
function shownTo(role: Role, event: Doc<"events">): Doc<"events"> {
  if (role === "owner" || !event.data) return event;
  const data = Object.fromEntries(Object.entries(event.data).filter(([key]) => !/cents$/i.test(key)));
  return { ...event, data };
}

export const recent = companyQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) =>
    (
      await ctx.db
        .query("events")
        .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId))
        .order("desc")
        .take(Math.min(Math.max(Math.trunc(args.limit ?? 50), 1), 200))
    ).map((event) => shownTo(ctx.role, event)),
});

/** One record's history, oldest first. The index starts with the company, so another company's id finds nothing. */
export const forSubject = companyQuery({
  args: { subject: subjectValidator },
  handler: async (ctx, args) =>
    (
      await ctx.db
        .query("events")
        .withIndex("by_company_subject_at", (q) => q.eq("companyId", ctx.companyId).eq("subjectId", args.subject.id))
        .take(500)
    ).map((event) => shownTo(ctx.role, event)),
});
