/**
 * Search visibility (docs/website/02-search-visibility.md): visits from search engines and AI assistants, counted per
 * day, and the staff audits of the public site.
 *
 * A referral row is a count per day, source and site section: no address, IP, cookie, user agent or query is
 * stored. An audit row is what the public site answered: status codes, titles and the issues found, never a page's
 * text.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { LANDING_SECTIONS, REFERRAL_SOURCES } from "./sources";

export const referralSourceValidator = literals(REFERRAL_SOURCES);
export const landingSectionValidator = literals(LANDING_SECTIONS);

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
};
