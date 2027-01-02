/**
 * The shared directory (docs/prospector/08-five-views.md): public facts about places and public contract notices, read by every
 * company and owned by none. Nothing a company brought, bought, saved or decided is ever here. What a company does with a
 * place or a notice is on its own rows (lib/prospector/schema.ts).
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { NOTICE_STATES } from "./samGov";

export const directoryTables = {
  /** A physical place of business, from an open source that allows keeping it. */
  directoryPlaces: defineTable({
    source: v.literal("overture"),
    /** The source's own stable id. */
    sourceId: v.string(),
    /** The source's release this was last seen in. */
    release: v.string(),
    name: v.string(),
    nameKey: v.string(),
    /** The name and part of the id: a page's place in the list, never shared by two. */
    sortKey: v.string(),
    /** One of Prospector's kinds of business. */
    segment: v.string(),
    /** The source's own word for the kind. */
    category: v.string(),
    line1: v.optional(v.string()),
    city: v.optional(v.string()),
    region: v.string(),
    postalCode: v.optional(v.string()),
    lat: v.number(),
    lng: v.number(),
    /** The square it is listed under, and the larger one it was loaded with (cells.ts). */
    cell: v.string(),
    area: v.string(),
    /** The square a search by name looks in. */
    square: v.string(),
    website: v.optional(v.string()),
    domain: v.optional(v.string()),
    phone: v.optional(v.string()),
    confidence: v.number(),
    /** Who contributed it, and the license each part is under, for the attribution. */
    datasets: v.array(v.string()),
    licenses: v.array(v.string()),
    sourceUpdatedAt: v.optional(v.number()),
    collectedAt: v.number(),
  })
    .index("by_source", ["source", "sourceId"])
    .index("by_cell", ["cell", "segment", "sortKey"])
    .index("by_area_release", ["area", "release"])
    // How a company's own record of the same business is recognized.
    .index("by_name", ["nameKey", "postalCode"])
    .index("by_postal", ["postalCode", "segment", "sortKey"])
    .searchIndex("search_name", { searchField: "name", filterFields: ["square"] }),

  /** A part of the map that was loaded: how many of each kind, and when. No row: never loaded, which a screen says. */
  directoryAreas: defineTable({
    /** A loading area ("a:390:-772") or a ZIP code ("z:20850"). */
    key: v.string(),
    source: v.literal("overture"),
    release: v.string(),
    /** loading: a refresh is under way, and what was there before still shows. */
    state: v.union(v.literal("loading"), v.literal("loaded")),
    counts: v.record(v.string(), v.number()),
    regions: v.array(v.string()),
    loadedAt: v.number(),
  }).index("by_key", ["key"]),

  /** One refresh of a source, for its health: what was read, what was kept and why the rest wasn't. */
  directoryLoads: defineTable({
    source: v.union(v.literal("overture"), v.literal("sam_gov")),
    release: v.string(),
    state: v.union(v.literal("running"), v.literal("done"), v.literal("failed")),
    received: v.number(),
    kept: v.number(),
    removed: v.number(),
    rejected: v.record(v.string(), v.number()),
    /** Why it failed, in words. */
    problem: v.optional(v.string()),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
  }).index("by_source_started", ["source", "startedAt"]),

  /** A public request for cleaning, one row across its amendments and copies. */
  publicNotices: defineTable({
    source: v.literal("sam_gov"),
    key: v.string(),
    /** The newest notice behind it. */
    noticeId: v.string(),
    solicitation: v.optional(v.string()),
    title: v.string(),
    issuer: v.string(),
    state: literals(NOTICE_STATES),
    typeWords: v.string(),
    naics: v.optional(v.string()),
    psc: v.optional(v.string()),
    setAside: v.optional(v.string()),
    postedAt: v.optional(v.number()),
    deadlineAt: v.optional(v.number()),
    deadlineText: v.optional(v.string()),
    city: v.optional(v.string()),
    region: v.optional(v.string()),
    postalCode: v.optional(v.string()),
    url: v.string(),
    /** Bumped each time something a bidder needs changed. */
    revision: v.number(),
    /** What changed, newest last. */
    changes: v.array(v.object({ at: v.number(), words: v.string() })),
    firstSeenAt: v.number(),
    /** Last seen in the feed. */
    checkedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_region_state", ["region", "state", "deadlineAt"])
    .index("by_state_deadline", ["state", "deadlineAt"])
    .index("by_state_checked", ["state", "checkedAt"]),
};
