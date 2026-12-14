/**
 * Security events (./catalog.ts; docs/operations/10-security-events.md): one row per event, or per hour for a
 * counted signal. Ids, kinds and short allowed facts only: never a token, a secret, an email address, a message or
 * a reason someone typed. Read only by Selestial staff admins, and kept SECURITY_RETENTION_DAYS.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { SECURITY_CATEGORIES, SECURITY_SEVERITIES } from "./catalog";

export const securityCategoryValidator = v.union(...SECURITY_CATEGORIES.map((category) => v.literal(category)));
export const securitySeverityValidator = v.union(...SECURITY_SEVERITIES.map((severity) => v.literal(severity)));

export const securityTables = {
  securityEvents: defineTable({
    /** A company event type (member.role_changed) or a signal (access.webhook_signature_refused). */
    type: v.string(),
    category: securityCategoryValidator,
    severity: securitySeverityValidator,
    /** Absent for something about Selestial rather than one company (a webhook, a staff change). */
    companyId: v.optional(v.id("companies")),
    /** Who did it, by kind and id only: a member, a staff member, an agent, an integration, the system. */
    actor: v.optional(v.object({ kind: v.string(), id: v.optional(v.string()) })),
    /** What it was about, by table and id. */
    subject: v.optional(v.object({ table: v.string(), id: v.string() })),
    /** The sign-in service's id for the account, when the event is about a sign-in. Never an email address. */
    account: v.optional(v.string()),
    /** A few allowed facts (catalog COPIED_FACTS), or a fixed reason. At most 200 characters. */
    detail: v.optional(v.string()),
    /** For a counted signal: the signal, what it is about, and the hour. Absent for a single event. */
    key: v.optional(v.string()),
    count: v.number(),
    firstAt: v.number(),
    /** The latest time it happened. */
    at: v.number(),
  })
    .index("by_at", ["at"])
    .index("by_category_at", ["category", "at"])
    .index("by_company_at", ["companyId", "at"])
    .index("by_key", ["key"]),
};
