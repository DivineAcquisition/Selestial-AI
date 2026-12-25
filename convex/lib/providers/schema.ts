/** Provider readiness checks (agent autonomy brief, workstream 6): each retest's answer, for "last checked" and history. */
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const providerTables = {
  providerChecks: defineTable({
    companyId: v.id("companies"),
    key: v.string(),
    state: v.string(),
    words: v.string(),
    by: v.optional(v.id("members")),
    at: v.number(),
  }).index("by_company_key_at", ["companyId", "key", "at"]),
};
