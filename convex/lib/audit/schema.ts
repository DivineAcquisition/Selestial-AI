import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { AUDIT_AREAS } from "./places";

export const auditAreaValidator = literals(AUDIT_AREAS);

export const auditTables = {
  /**
   * Who changed what (convex/auditLog.ts). One line for each change a person made, written by the one gate every member's
   * change passes (convex/lib/builders.ts), so a new feature is in it without anyone remembering. Never changed or deleted
   * while the company exists. No IP address or device: the Privacy notice says what is kept about how someone signs in.
   */
  auditEntries: defineTable({
    companyId: v.id("companies"),
    at: v.number(),
    /** The person. Absent for Selestial Support working in the company, which `via` says. */
    memberId: v.optional(v.id("members")),
    via: literals(["app", "chat", "support"] as const),
    area: auditAreaValidator,
    /** The function, "services:publish". Never shown: the page turns it into words. */
    did: v.string(),
    /** The activity this change recorded, which says more. */
    eventIds: v.optional(v.array(v.id("events"))),
    /** What it was about, when the change named one record. */
    record: v.optional(v.object({ table: literals(["customers", "cleaners", "jobs", "members", "invoices", "properties"] as const), id: v.string() })),
  })
    .index("by_company_at", ["companyId", "at"])
    .index("by_company_member", ["companyId", "memberId", "at"])
    .index("by_company_area", ["companyId", "area", "at"]),
};
