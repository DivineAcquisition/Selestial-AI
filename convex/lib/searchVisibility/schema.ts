/**
 * Search visibility (docs/website/02-search-visibility.md): visits from search engines and AI assistants, counted per
 * day, and the staff audits of the public site. And AI recommendations (docs/website/07-ai-recommendations.md): what each
 * assistant answered when a person asked it the benchmark's questions, one row per test, with every change kept.
 *
 * A referral row is a count per day, source and site section: no address, IP, cookie, user agent or query is
 * stored. An audit row is what the public site answered: status codes, titles and the issues found, never a page's
 * text.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { ASSISTANTS, RESULTS, ROUNDS, UNAVAILABLE_REASONS } from "./recommendations";
import { LANDING_SECTIONS, REFERRAL_SOURCES } from "./sources";

export const referralSourceValidator = literals(REFERRAL_SOURCES);
export const landingSectionValidator = literals(LANDING_SECTIONS);

export const assistantValidator = literals(ASSISTANTS);
export const roundValidator = literals(ROUNDS);
export const resultValidator = literals(RESULTS);
export const unavailableReasonValidator = literals(UNAVAILABLE_REASONS);

/** What a test found: an answer that was scored, or why there wasn't one. The two are never mixed (an unavailable test isn't Absent). */
export const testOutcomeValidator = v.union(
  v.object({ kind: v.literal("completed"), result: resultValidator, directCitation: v.boolean() }),
  v.object({ kind: v.literal("unavailable"), reason: unavailableReasonValidator }),
);
/** What one version of a row said. */
const testVersion = v.object({ date: v.string(), outcome: testOutcomeValidator, notes: v.string() });
const testKey = { series: v.string(), round: roundValidator, assistant: assistantValidator, /** The question's id in the series (recommendations.ts). */ question: v.string() };

const crawlerCheck = v.object({ token: v.string(), operator: v.string(), purpose: v.string(), readsPublic: v.boolean(), keptFromPrivate: v.boolean() });

export const searchVisibilityTables = {
  searchReferrals: defineTable({
    /** YYYY-MM-DD in UTC. */
    day: v.string(),
    source: referralSourceValidator,
    landing: landingSectionValidator,
    count: v.number(),
  })
    .index("by_day_source_landing", ["day", "source", "landing"])
    .index("by_day", ["day"]),
  searchAudits: defineTable({
    requestedAt: v.number(),
    requestedBy: v.id("staff"),
    origin: v.string(),
    state: v.union(v.literal("running"), v.literal("done"), v.literal("failed")),
    finishedAt: v.optional(v.number()),
    /** Why it failed, in plain words. */
    error: v.optional(v.string()),
    robots: v.optional(v.array(v.object({ host: v.string(), status: v.number(), checks: v.array(crawlerCheck) }))),
    sitemap: v.optional(v.object({ status: v.number(), urls: v.number(), skipped: v.number() })),
    llms: v.optional(v.object({ status: v.number() })),
    pages: v.optional(
      v.array(
        v.object({
          url: v.string(),
          status: v.number(),
          title: v.optional(v.string()),
          noindex: v.boolean(),
          canonical: v.optional(v.string()),
          structuredData: v.number(),
          textLength: v.number(),
          issues: v.array(v.string()),
        }),
      ),
    ),
    duplicateTitles: v.optional(v.array(v.object({ title: v.string(), urls: v.array(v.string()) }))),
  }).index("by_requested", ["requestedAt"]),
  /** One test: a series, round, assistant and question. At most one row each, whoever records it and however often. */
  aiTests: defineTable({
    ...testKey,
    /** YYYY-MM-DD in America/New_York, the day it was run. */
    date: v.string(),
    outcome: testOutcomeValidator,
    /** Untrusted text: shown as text, never followed or fetched. */
    notes: v.string(),
    /** Goes up by one with every change, so a correction names exactly what it replaces. */
    revision: v.number(),
    source: v.union(v.literal("manual"), v.literal("import")),
    updatedAt: v.number(),
    updatedBy: v.id("staff"),
  }).index("by_key", ["series", "round", "assistant", "question"]),
  /** Every time a test was recorded, corrected or removed, by whom and why. Only ever added to. */
  aiTestChanges: defineTable({
    ...testKey,
    kind: v.union(v.literal("recorded"), v.literal("corrected"), v.literal("removed")),
    revision: v.number(),
    before: v.optional(testVersion),
    after: v.optional(testVersion),
    reason: v.optional(v.string()),
    source: v.union(v.literal("manual"), v.literal("import")),
    /** The imported file's name. */
    file: v.optional(v.string()),
    staffId: v.id("staff"),
    at: v.number(),
  }).index("by_key", ["series", "round", "assistant", "question", "at"]),
};
