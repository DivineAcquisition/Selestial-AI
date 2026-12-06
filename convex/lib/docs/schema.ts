/**
 * What the documentation learns about itself, and nothing about the reader (docs/docs-hub/00-architecture.md).
 *
 * One row per page (or search wording), per day, per kind: counts only. No account, company, member, address, IP,
 * cookie or key is stored. A search with no results keeps its wording only after it is cleaned: lower case,
 * letters and spaces, at most 60 characters, and anything that looks like an email, a phone number, a key or a
 * long number removed (docs.ts cleanQuery). Helpfulness is a yes or no, never free text.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

export const DOC_SIGNALS = ["helpful", "not_helpful", "search_no_results", "walkthrough_started", "walkthrough_completed", "open_in_app", "help_from_guide"] as const;
export type DocSignal = (typeof DOC_SIGNALS)[number];
export const docSignalValidator = literals(DOC_SIGNALS);

export const docsTables = {
  docSignals: defineTable({
    /** YYYY-MM-DD in UTC. */
    day: v.string(),
    kind: docSignalValidator,
    /** The page id, or for search_no_results the cleaned wording. */
    subject: v.string(),
    count: v.number(),
  })
    .index("by_day_kind_subject", ["day", "kind", "subject"])
    .index("by_kind_day", ["kind", "day"]),
};
