/**
 * What the notes brought in with a client seem to say (noteFacts.ts), until a person decides. The record itself (the
 * note on the client, the HighLevel note) stays as it came; this only points at it.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

/** What a note can seem to say (noteFacts.ts reads them). Here because the schema imports no reader. */
export const FINDING_KINDS = ["frequency", "time_window", "cleaner", "pets", "access", "instruction", "complaint", "commitment", "do_not_contact", "old_price"] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];
export const FINDING_STATES = ["suggested", "confirmed", "dismissed"] as const;
export const FINDING_SOURCES = ["spreadsheet", "connected_system", "migration", "highlevel_note"] as const;

export const findingsTables = {
  importedFindings: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    kind: literals(FINDING_KINDS),
    /** What it seems to say. A person's correction replaces it, and `read` keeps what was first read. */
    says: v.string(),
    read: v.optional(v.string()),
    /** The words it was read from, without access codes. Untrusted. */
    evidence: v.string(),
    source: literals(FINDING_SOURCES),
    /** Where it came from in the Owner's words: a file's name, "HighLevel". */
    from: v.string(),
    /** When the words were written, when the source says. Not when they were imported. */
    writtenAt: v.optional(v.number()),
    migrationId: v.optional(v.id("migrations")),
    /** The HighLevel note it was read from. A note deleted there takes an undecided finding with it. */
    noteId: v.optional(v.string()),
    state: literals(FINDING_STATES),
    decidedBy: v.optional(v.id("members")),
    decidedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_company_customer", ["companyId", "customerId"])
    .index("by_company_state", ["companyId", "state", "createdAt"])
    .index("by_migration", ["migrationId"]),
};
