/**
 * A launch: the Owner reviews what setup prepared, approves it once, and Selestial publishes it piece by piece
 * (docs/setup/launch.md). Setup's own work stays private and can't publish (lib/setup, lib/configure); this is the one
 * place that carries an explicit approval through to published records.
 *
 *  - launches             one per company: the decisions, exactly what was approved, and where it stands
 *  - launchItems          one per deliverable and company, whatever happens twice: each is tried, blocked and undone alone
 *  - launchLog            what was made, reused, changed, published, held, failed or taken back, for the Owner to read
 *  - agreementJurisdictions  who reviewed which agreement text for which state, and the official sources behind it
 *  - staffingPlans        the saved seven-day plan
 *  - retentionPrograms    the three repeat-business sequences, as the Owner edits them
 *  - launchCreatives      the ten marketing drafts: each slot's current file, idea and style
 *  - creativeStyles       the operator's inspected reference videos, by version
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { ITEM_STATES, ROWS } from "./checklist";
import { GOALS } from "./creative/concepts";

export const LINES = ["residential", "commercial"] as const;
export const lineValidator = literals(LINES);
export type Line = typeof lineValidator.type;
export const PRICE_CHOICES = ["as_drafted", "standard", "estimate", "keep"] as const;
export const HIRING_MODES = ["opening", "talent_pool", "private"] as const;

export const hiringChoiceValidator = v.object({
  mode: literals(HIRING_MODES),
  /** The Owner's own answer. Never worked out from anything else, and never assumed. */
  engagement: v.optional(v.union(v.literal("employee"), v.literal("contractor"))),
  openings: v.optional(v.number()),
  location: v.optional(v.string()),
  /** 0 is Monday, as Recruiter's roles store them. */
  days: v.optional(v.array(v.number())),
  shift: v.optional(v.union(v.literal("daytime"), v.literal("evening"), v.literal("overnight"), v.literal("flexible"))),
});
export type HiringChoice = typeof hiringChoiceValidator.type;

export const policyValueValidator = v.union(v.string(), v.number(), v.boolean());

export const AUTHORIZE = ["services", "agreements", "forms", "hiring", "workflows", "standards", "support", "emails", "media", "research"] as const;
export type Authorize = (typeof AUTHORIZE)[number];

export const decisionsValidator = v.object({
  lines: v.array(lineValidator),
  /** Service templates to publish (lib/services/templates.ts). */
  offered: v.array(v.string()),
  goal: v.optional(literals(GOALS)),
  /** What to do about each service's price. A template's example amount goes live only as "standard", which the Owner chose. */
  prices: v.record(v.string(), literals(PRICE_CHOICES)),
  /** Two-letter states the company works in. */
  states: v.array(v.string()),
  /** The Owner's own terms, by agreement field (lib/agreements/variables.ts). */
  policies: v.record(v.string(), policyValueValidator),
  /** The public address: /b/<handle> and /apply/<handle>. */
  handle: v.optional(v.string()),
  hiring: v.object({ residential: hiringChoiceValidator, commercial: hiringChoiceValidator }),
  /** The work they want to staff for, when no visits are on record. */
  workload: v.object({ residentialVisitsPerWeek: v.optional(v.number()), commercialVisitsPerWeek: v.optional(v.number()) }),
  dispatch: v.object({ offerWindowMinutes: v.number(), travelBufferMinutes: v.number(), reminderLeadMinutes: v.number(), backupOfferWindowMinutes: v.number() }),
  /** Who Care brings in. Absent: the Owner. */
  escalationMemberId: v.optional(v.id("members")),
  /** What the Owner allows this launch to do. Anything not here is prepared and left private. */
  authorize: v.object(Object.fromEntries(AUTHORIZE.map((key) => [key, v.boolean()])) as Record<Authorize, ReturnType<typeof v.boolean>>),
  /** Things the Owner had paused, archived or taken down, that they chose by name to bring back. */
  restore: v.array(v.string()),
});
export type Decisions = typeof decisionsValidator.type;

export const linkValidator = v.object({ label: v.string(), href: v.string(), /** A public address people outside can open. */ public: v.optional(v.boolean()) });
export type ItemLink = typeof linkValidator.type;
export const factValidator = v.object({ label: v.string(), value: v.string() });

/** What an item changed, so exactly that can be taken back. Never the work people did since. */
export const undoValidator = v.object({
  /** made: the record didn't exist before. changed: it did, and `before` is what it was. */
  how: v.union(v.literal("made"), v.literal("changed")),
  table: v.string(),
  id: v.string(),
  before: v.optional(v.any()),
});
export type Undo = typeof undoValidator.type;

export const launchTables = {
  launches: defineTable({
    companyId: v.id("companies"),
    /** review: nothing published. running: approved and working. settled: nothing is moving. undone: taken back. */
    status: v.union(v.literal("review"), v.literal("running"), v.literal("settled"), v.literal("undone")),
    /** Counts approvals. An item says which one last acted on it. */
    version: v.number(),
    /** Counts saves of the decisions, so an older screen can't overwrite a newer one. */
    revision: v.number(),
    decisions: decisionsValidator,
    approved: v.optional(
      v.object({
        by: v.id("members"),
        at: v.number(),
        decisions: decisionsValidator,
        /** What the Owner saw, by item: a hash of the draft. A draft that changed since is not published from this approval. */
        seen: v.record(v.string(), v.string()),
        hash: v.string(),
      }),
    ),
    checkedAt: v.optional(v.number()),
    settledAt: v.optional(v.number()),
    /** Set once, when the Owner was told everything that could finish has. */
    toldAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId"])
    .index("by_status_updated", ["status", "updatedAt"]),

  launchItems: defineTable({
    companyId: v.id("companies"),
    launchId: v.id("launches"),
    /** Stable for the company: "service:res-standard", "agreement:commercial_msa:MD", "creative:video-1". One row each, ever. */
    key: v.string(),
    row: literals(ROWS),
    kind: v.string(),
    title: v.string(),
    /** Its place on the screen. */
    order: v.number(),
    /** What it is about: a template, a state, a slot. */
    about: v.record(v.string(), v.string()),
    /** Items that must stop moving first. They need not succeed: a later one works with what there is. */
    after: v.array(v.string()),
    version: v.number(),
    state: literals(ITEM_STATES),
    words: v.string(),
    /** created, reused or changed: what this launch did to the record. */
    how: v.optional(v.union(v.literal("created"), v.literal("reused"), v.literal("changed"))),
    ref: v.optional(v.object({ table: v.string(), id: v.string() })),
    links: v.array(linkValidator),
    /** What was read back as proof, for the Owner. */
    facts: v.array(factValidator),
    /** Published and running are two things: null where the idea doesn't apply. */
    live: v.optional(v.object({ published: v.boolean(), running: v.union(v.boolean(), v.null()), why: v.optional(v.string()) })),
    blocker: v.optional(v.object({ words: v.string(), who: v.union(v.literal("owner"), v.literal("reviewer"), v.literal("selestial"), v.literal("provider")), action: v.optional(v.object({ label: v.string(), href: v.string() })) })),
    undo: v.optional(v.array(undoValidator)),
    /** Something outside this row it is waiting for (a check email, a render), and when to stop. */
    watch: v.optional(v.object({ kind: v.string(), id: v.string(), until: v.number() })),
    attempts: v.number(),
    leaseUntil: v.optional(v.number()),
    nextRunAt: v.number(),
    lastError: v.optional(v.string()),
    checkedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_launch_order", ["launchId", "order"])
    .index("by_state_next", ["state", "nextRunAt"]),

  launchLog: defineTable({
    companyId: v.id("companies"),
    launchId: v.id("launches"),
    key: v.string(),
    title: v.string(),
    what: v.union(v.literal("approved"), v.literal("created"), v.literal("reused"), v.literal("changed"), v.literal("published"), v.literal("held"), v.literal("failed"), v.literal("sent"), v.literal("verified"), v.literal("undone"), v.literal("retried")),
    words: v.string(),
    at: v.number(),
  }).index("by_launch_at", ["launchId", "at"]).index("by_company_at", ["companyId", "at"]),

  agreementJurisdictions: defineTable({
    /** Absent: Selestial's own reviewed coverage, for every company. Present: this company's own lawyer's review. */
    companyId: v.optional(v.id("companies")),
    state: v.string(),
    docType: v.string(),
    /** The exact clause text that was reviewed. Text that changed since is not covered by this. */
    textHash: v.string(),
    status: v.union(v.literal("reviewed"), v.literal("unresolved")),
    /** Who is qualified and read it, in the words of the person recording it. Never written by a model. */
    reviewer: v.string(),
    reviewedOn: v.string(),
    note: v.optional(v.string()),
    /** After this day it has to be looked at again. */
    reviewAgainOn: v.string(),
    recordedBy: v.string(),
    createdAt: v.number(),
  })
    .index("by_company_state_type", ["companyId", "state", "docType"])
    .index("by_company", ["companyId"]),

  staffingPlans: defineTable({
    companyId: v.id("companies"),
    /** The first of the seven days, on the company's calendar. */
    startDay: v.string(),
    plan: v.any(),
    basis: v.union(v.literal("records"), v.literal("target"), v.literal("empty")),
    madeBy: v.id("members"),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company_day", ["companyId", "startDay"]),

  retentionPrograms: defineTable({
    companyId: v.id("companies"),
    key: v.union(v.literal("first_clean"), v.literal("protect_recurring"), v.literal("win_back")),
    /** The words sent, by step. Nothing here is sent by itself: a published workflow carries it. */
    messages: v.array(v.object({ step: v.string(), subject: v.string(), body: v.string() })),
    timing: v.record(v.string(), v.number()),
    /** The workflow that runs it, once there is one. */
    workflowId: v.optional(v.id("customWorkflows")),
    /** Exactly what was last published from here. A workflow that differs was changed in Workflow Builder, and is left alone. */
    publishedKey: v.optional(v.string()),
    revision: v.number(),
    editedBy: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company_key", ["companyId", "key"]),

  launchCreatives: defineTable({
    companyId: v.id("companies"),
    slot: v.string(),
    /** The idea it was drawn from, as data, so it can be edited and drawn again. */
    concept: v.any(),
    /** A hash of the idea, the brand and the style: the same inputs are never drawn twice. */
    inputKey: v.string(),
    styleVersion: v.number(),
    status: v.union(v.literal("queued"), v.literal("drawing"), v.literal("ready"), v.literal("failed")),
    /** One of these per attempt; a file that comes back from an older one is thrown away. */
    ticket: v.string(),
    attempts: v.number(),
    assetId: v.optional(v.id("mediaAssets")),
    file: v.optional(v.object({ width: v.number(), height: v.number(), seconds: v.optional(v.number()), frames: v.optional(v.number()), bytes: v.number() })),
    /** The Owner changed its words: a new brand or style asks before replacing it. */
    edited: v.optional(v.boolean()),
    problem: v.optional(v.string()),
    heartbeatAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_slot", ["companyId", "slot"])
    .index("by_status_heartbeat", ["status", "heartbeatAt"]),

  creativeStyles: defineTable({
    version: v.number(),
    label: v.string(),
    /** The timing and movement read from a reference video by scripts/launch/inspect-reference.mjs. */
    style: v.any(),
    /** Which file was inspected, by its SHA-256, and what was found. The file itself stays with the operator. */
    reference: v.object({ sha256: v.string(), seconds: v.number(), shots: v.number(), note: v.optional(v.string()) }),
    active: v.boolean(),
    addedBy: v.string(),
    createdAt: v.number(),
  }).index("by_version", ["version"]),
};
