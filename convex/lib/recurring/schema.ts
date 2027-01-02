/**
 * Recurring (docs/recurring/00-architecture.md): one place to run every repeating client, over the two kinds of plan the
 * app already keeps. `servicePlans` (Clients and online booking) and `recurringPlans` (Sales and contracts) stay the only
 * records that book a visit or bill for one.
 *
 *  - recurringPlanIndex, recurringCounts, recurringDirty: a list the office can search and page, worked out again from a plan
 *    whenever something about it changes. Nothing books, bills or charges from it, and it can be thrown away and made again.
 *  - recurringIssues: what needs a person, one row for one cause in one period.
 *  - recurringControls: what may run for a company. recurringOperations: large pieces of work and how far each has got.
 *  - recurringDrafts: a plan being set up, before it exists.
 *  - membershipOffers, membershipVersions, memberships, membershipLots, membershipEntries: what a company offers as a
 *    membership, who has one, and the benefits it gives. Benefits are not money, customer credit or AI credits.
 *  - planLinks, planAsks: a client's private page for one plan, and what they asked for on it.
 *  - moneyChecks, moneyDifferences: each look at whether the money agrees, and what didn't.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { actorValidator } from "../eventShapes";
import { quoteInputValidator } from "../services/schema";
import { scheduleValidator } from "../services/spec";
import { literals } from "../statuses";

export const SOURCES = ["service", "sales"] as const;
export type Source = (typeof SOURCES)[number];
export const PLAN_STATES = ["pending", "running", "paused", "ended"] as const;
export type PlanState = (typeof PLAN_STATES)[number];
export const planStateValidator = literals(PLAN_STATES);
export const FREQUENCIES = ["several_weekly", "weekly", "every_2_weeks", "every_4_weeks", "twice_monthly", "monthly", "on_request"] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export const frequencyValidator = literals(FREQUENCIES);
/**
 * How the client is billed. by_hand: nobody agreed anything for this plan, so its visits are invoiced one by one by a person.
 * It is never read as anything more: not from how often it comes, a saved card, a deposit or the word "monthly".
 */
export const BASES = ["per_visit", "monthly_fee", "month_of_visits", "contract_fee", "by_hand"] as const;
export type Basis = (typeof BASES)[number];
export const basisValidator = literals(BASES);
/** What collects it: the client's saved card, an invoice with a pay link, or an invoice the Owner looks at first. */
export const COLLECTS = ["card", "link", "draft", "by_hand"] as const;
export type Collect = (typeof COLLECTS)[number];
export const collectValidator = literals(COLLECTS);

export const ISSUE_CODES = [
  "no_next_visit",
  "visit_overdue",
  "no_cleaner",
  "date_undecided",
  "booking_behind",
  "service_archived",
  "payment_unknown",
  "payment_failed",
  "card_not_allowed",
  "invoice_overdue",
  "benefits_expiring",
  "ending_soon",
  "import_held",
] as const;
export type IssueCode = (typeof ISSUE_CODES)[number];
export const issueCodeValidator = literals(ISSUE_CODES);

export const CONTROLS = ["visible", "create", "book_visits", "make_invoices", "collect", "memberships", "client_changes", "agent_actions"] as const;
export type Control = (typeof CONTROLS)[number];
export const controlValidator = literals(CONTROLS);

/** What a membership gives for each period, and the rules on it. A published version is never edited. */
export const membershipTermsValidator = v.object({
  name: v.string(),
  summary: v.string(),
  /** The service the included visits are for, and any other its benefits may be used on. */
  serviceId: v.id("services"),
  alsoServiceIds: v.array(v.id("services")),
  cadence: v.union(scheduleValidator, v.null()),
  /** What a month costs, before tax. */
  monthlyCents: v.number(),
  /** Visits given each month. */
  visits: v.number(),
  /** Off each visit beyond those given, in hundredths of a percent. */
  extraVisitDiscountBps: v.number(),
  /** What the client reads about the first clean when it costs something else. */
  firstClean: v.union(v.null(), v.object({ cents: v.number(), words: v.string() })),
  propertyKinds: v.array(v.string()),
  /** What isn't used: gone at the end of the month it was given for, or kept for this many more months. */
  rolloverMonths: v.number(),
  /** The most that can be held at once. Zero: no limit beyond what the rollover allows. */
  mostHeld: v.number(),
  minimumMonths: v.number(),
  cancellation: v.string(),
  /** What happens to benefits that are left when it ends. */
  atEnd: v.union(v.literal("expire"), v.literal("use_until_expiry")),
});

export const recurringTables = {
  recurringPlanIndex: defineTable({
    companyId: v.id("companies"),
    /** "service:<id>" or "sales:<id>": which record it is about, and the only name other screens use for it. */
    ref: v.string(),
    source: literals(SOURCES),
    servicePlanId: v.optional(v.id("servicePlans")),
    salesPlanId: v.optional(v.id("recurringPlans")),
    contractId: v.optional(v.id("serviceContracts")),
    customerId: v.id("customers"),
    propertyId: v.id("properties"),
    client: v.string(),
    sortName: v.string(),
    address: v.string(),
    /** Client, contacts, address and contract. Never an access instruction or a note. */
    searchText: v.string(),
    service: v.string(),
    workKind: v.string(),
    state: planStateValidator,
    /** Brought in from another system and not released yet: it books and bills nothing. */
    held: v.boolean(),
    frequency: frequencyValidator,
    frequencyWords: v.string(),
    basis: basisValidator,
    collect: collectValidator,
    /** The agreed amount and what it buys. Null: nobody has agreed one. */
    cents: v.union(v.number(), v.null()),
    unit: v.union(v.literal("visit"), v.literal("month")),
    /** A fixed amount each month while it runs. A contract's fee is on one of its sites only, or split as agreed. */
    monthlyCents: v.number(),
    /** What its visits come to in an average month, when it is billed by the visit. An estimate. */
    visitsMonthCents: v.number(),
    timezone: v.string(),
    startsOn: v.string(),
    lastDay: v.optional(v.string()),
    pausedFrom: v.optional(v.string()),
    /** The day service starts again. */
    pausedUntil: v.optional(v.string()),
    /** The next visit that is booked. Absent: none is. */
    nextAt: v.optional(v.number()),
    nextJobId: v.optional(v.id("jobs")),
    /** Sorts by the next visit, with plans that have none last. */
    nextSort: v.number(),
    lastAt: v.optional(v.number()),
    cleaners: v.array(v.string()),
    assigned: v.boolean(),
    /** The next day something is billed without anyone doing anything, if the plan says so. */
    billsOn: v.optional(v.string()),
    /** Open things that need a person, and the first of them. Money ones are kept apart: not everyone may see them. */
    issues: v.number(),
    moneyIssues: v.number(),
    topIssue: v.optional(issueCodeValidator),
    attention: v.boolean(),
    /** Which of the company's count rows it is added up in. */
    shard: v.number(),
    /** When it should be looked at again though nothing changed: a day passes, or a visit comes close. */
    checkAt: v.number(),
    projectedAt: v.number(),
  })
    .index("by_ref", ["ref"])
    .index("by_company_name", ["companyId", "sortName"])
    .index("by_company_next", ["companyId", "nextSort"])
    .index("by_company_state_next", ["companyId", "state", "nextSort"])
    .index("by_company_attention_next", ["companyId", "attention", "nextSort"])
    .index("by_company_customer", ["companyId", "customerId"])
    .index("by_company_bills", ["companyId", "billsOn"])
    .index("by_check", ["checkAt"])
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["companyId", "state", "frequency", "collect", "attention", "assigned", "workKind"] }),

  /** The index's totals, in a few rows so that two people changing two plans rarely wait for each other. */
  recurringCounts: defineTable({
    companyId: v.id("companies"),
    shard: v.number(),
    pending: v.number(),
    running: v.number(),
    paused: v.number(),
    ended: v.number(),
    /** Plans with something that needs a person, and those with something that isn't about money. */
    attention: v.number(),
    attentionWork: v.number(),
    /** Fixed monthly fees of plans that run now, of ones that are paused, and of ones still to start. */
    monthlyCents: v.number(),
    pausedMonthlyCents: v.number(),
    pendingMonthlyCents: v.number(),
    visitsMonthCents: v.number(),
  }).index("by_company_shard", ["companyId", "shard"]),

  /** A plan that changed and is about to be worked out again. */
  recurringDirty: defineTable({ companyId: v.id("companies"), ref: v.string(), at: v.number() })
    .index("by_ref", ["ref"])
    .index("by_at", ["at"])
    .index("by_company", ["companyId"]),

  recurringIssues: defineTable({
    companyId: v.id("companies"),
    ref: v.string(),
    customerId: v.id("customers"),
    propertyId: v.id("properties"),
    code: issueCodeValidator,
    /** What it is about in time: a day, a visit, an invoice. The same cause in the same period is the same row. */
    period: v.string(),
    key: v.string(),
    money: v.boolean(),
    urgency: v.union(v.literal("now"), v.literal("soon"), v.literal("later")),
    status: v.union(v.literal("open"), v.literal("settled"), v.literal("set_aside")),
    jobId: v.optional(v.id("jobs")),
    invoiceId: v.optional(v.id("invoices")),
    /** A few plain facts for its sentence: a date, a count. Never an amount on a row that isn't about money. */
    facts: v.optional(v.object({ day: v.optional(v.string()), at: v.optional(v.number()), count: v.optional(v.number()), cents: v.optional(v.number()) })),
    ownerId: v.optional(v.id("members")),
    firstSeenAt: v.number(),
    lastSeenAt: v.number(),
    settledAt: v.optional(v.number()),
    /** How it ended: the records put it right, or a person set it aside and said why. */
    settledBy: v.optional(actorValidator),
    reason: v.optional(v.string()),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_status", ["companyId", "status", "firstSeenAt"])
    .index("by_company_money_status", ["companyId", "money", "status", "firstSeenAt"])
    .index("by_ref_status", ["ref", "status"]),

  recurringControls: defineTable({
    companyId: v.id("companies"),
    control: controlValidator,
    on: v.boolean(),
    reason: v.string(),
    by: actorValidator,
    at: v.number(),
  }).index("by_company_control", ["companyId", "control", "at"]),

  recurringOperations: defineTable({
    companyId: v.id("companies"),
    /** Chosen by whoever asked, so asking twice is one operation. */
    key: v.string(),
    kind: v.union(v.literal("rebuild"), v.literal("money_check"), v.literal("dry_run")),
    state: v.union(v.literal("running"), v.literal("done"), v.literal("failed")),
    cursor: v.optional(v.string()),
    stage: v.string(),
    done: v.number(),
    problems: v.array(v.string()),
    result: v.optional(v.string()),
    by: actorValidator,
    startedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_kind", ["companyId", "kind", "startedAt"])
    .index("by_state_updated", ["state", "updatedAt"]),

  /** A plan being set up. It books and bills nothing, and turns into at most one plan. */
  recurringDrafts: defineTable({
    companyId: v.id("companies"),
    status: v.union(v.literal("open"), v.literal("started"), v.literal("dropped")),
    step: v.number(),
    revision: v.number(),
    customerId: v.optional(v.id("customers")),
    propertyId: v.optional(v.id("properties")),
    serviceId: v.optional(v.id("services")),
    cadence: v.optional(scheduleValidator),
    startsOn: v.optional(v.string()),
    startTime: v.optional(v.string()),
    arrivalWindowMinutes: v.optional(v.number()),
    quoteInput: v.optional(quoteInputValidator),
    scopeNote: v.optional(v.string()),
    preferredCleanerIds: v.optional(v.array(v.id("cleaners"))),
    /** How it is billed once it runs. A saved card is never chosen here: only the client can allow that. */
    collect: v.optional(v.union(v.literal("link"), v.literal("draft"), v.literal("by_hand"))),
    offerVersionId: v.optional(v.id("membershipVersions")),
    agreementId: v.optional(v.id("agreements")),
    /** The exact plan somebody looked at and agreed to start. Anything that changes it takes this away. */
    reviewed: v.optional(v.object({ hash: v.string(), at: v.number(), by: v.id("members") })),
    planId: v.optional(v.id("servicePlans")),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_status", ["companyId", "status", "updatedAt"])
    .index("by_company_customer", ["companyId", "customerId"]),

  membershipOffers: defineTable({
    companyId: v.id("companies"),
    status: v.union(v.literal("draft"), v.literal("published"), v.literal("archived")),
    /** What is being written. Publishing copies it into a version. */
    draft: membershipTermsValidator,
    publishedVersion: v.optional(v.number()),
    revision: v.number(),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company_status", ["companyId", "status", "updatedAt"]),

  membershipVersions: defineTable({
    companyId: v.id("companies"),
    offerId: v.id("membershipOffers"),
    version: v.number(),
    terms: membershipTermsValidator,
    hash: v.string(),
    publishedBy: v.id("members"),
    publishedAt: v.number(),
  })
    .index("by_offer_version", ["offerId", "version"])
    .index("by_company_offer", ["companyId", "offerId"]),

  memberships: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    propertyId: v.id("properties"),
    /** The plan that books its visits and bills its month. */
    planId: v.id("servicePlans"),
    offerId: v.id("membershipOffers"),
    versionId: v.id("membershipVersions"),
    state: v.union(v.literal("active"), v.literal("ended")),
    startsOn: v.string(),
    anchorDay: v.number(),
    /** The next month whose benefits are to be given. */
    nextPeriodOn: v.optional(v.string()),
    /** Another version the client agreed to, from this day. Until then the one they have stands. */
    change: v.optional(v.object({ versionId: v.id("membershipVersions"), from: v.string(), agreed: v.string(), by: v.id("members"), at: v.number() })),
    endedOn: v.optional(v.string()),
    revision: v.number(),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_plan", ["planId"])
    .index("by_company_state", ["companyId", "state", "updatedAt"])
    .index("by_company_customer", ["companyId", "customerId"])
    .index("by_offer_state", ["offerId", "state"])
    .index("by_next_period", ["state", "nextPeriodOn"]),

  /** One month's benefits. The counts are always the sum of its entries, written in the same step. */
  membershipLots: defineTable({
    companyId: v.id("companies"),
    membershipId: v.id("memberships"),
    customerId: v.id("customers"),
    periodFrom: v.string(),
    periodThrough: v.string(),
    /** The last day it can be used. */
    expiresOn: v.string(),
    versionId: v.id("membershipVersions"),
    given: v.number(),
    reserved: v.number(),
    spent: v.number(),
    expired: v.number(),
    /** Added or taken away by a person. */
    adjusted: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_membership_period", ["membershipId", "periodFrom"])
    .index("by_company_customer", ["companyId", "customerId"])
    .index("by_expiry", ["expiresOn"]),

  membershipEntries: defineTable({
    companyId: v.id("companies"),
    membershipId: v.id("memberships"),
    lotId: v.id("membershipLots"),
    customerId: v.id("customers"),
    /** One thing that happened, once: asked for again with the same key, nothing more happens. */
    key: v.string(),
    kind: v.union(v.literal("give"), v.literal("reserve"), v.literal("release"), v.literal("spend"), v.literal("expire"), v.literal("adjust"), v.literal("restore")),
    units: v.number(),
    jobId: v.optional(v.id("jobs")),
    invoiceId: v.optional(v.id("invoices")),
    reason: v.optional(v.string()),
    actor: actorValidator,
    at: v.number(),
  })
    .index("by_membership_key", ["membershipId", "key"])
    .index("by_lot", ["lotId", "at"])
    .index("by_company_customer", ["companyId", "customerId", "at"])
    .index("by_company_job", ["companyId", "jobId"]),

  /** A client's private page for one plan. The address itself is never kept (lib/sales/links.ts). */
  planLinks: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    ref: v.string(),
    propertyId: v.id("properties"),
    publicId: v.string(),
    /** What the company lets them ask for here. */
    can: v.object({ skip: v.boolean(), move: v.boolean(), pause: v.boolean(), end: v.boolean(), extra: v.boolean(), money: v.boolean() }),
    expiresAt: v.number(),
    revoked: v.optional(v.object({ at: v.number(), by: v.union(v.id("members"), v.literal("system")), reason: v.string() })),
    /** A code sent to the address on file, for anything about money. Kept only as a hash. */
    code: v.optional(v.object({ hash: v.string(), until: v.number(), tries: v.number(), sentAt: v.number() })),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_publicId", ["publicId"])
    .index("by_company_ref", ["companyId", "ref"])
    .index("by_company_customer", ["companyId", "customerId"]),

  /** What a client asked for on their page. It changes nothing until it is applied. */
  planAsks: defineTable({
    companyId: v.id("companies"),
    linkId: v.id("planLinks"),
    customerId: v.id("customers"),
    ref: v.string(),
    key: v.string(),
    ask: v.union(
      v.object({ kind: v.literal("skip"), jobId: v.id("jobs") }),
      v.object({ kind: v.literal("move"), jobId: v.id("jobs"), day: v.string(), words: v.optional(v.string()) }),
      v.object({ kind: v.literal("pause"), from: v.string(), until: v.optional(v.string()) }),
      v.object({ kind: v.literal("resume") }),
      v.object({ kind: v.literal("end"), from: v.string(), words: v.string() }),
      v.object({ kind: v.literal("extra"), words: v.string() }),
    ),
    state: v.union(v.literal("waiting"), v.literal("done"), v.literal("declined")),
    taskId: v.optional(v.id("tasks")),
    answer: v.optional(v.string()),
    by: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_link_key", ["linkId", "key"])
    .index("by_company_state", ["companyId", "state", "createdAt"])
    .index("by_company_ref", ["companyId", "ref", "createdAt"]),

  moneyChecks: defineTable({
    companyId: v.id("companies"),
    state: v.union(v.literal("running"), v.literal("done"), v.literal("failed")),
    /** Invoices looked at, and how many didn't agree. */
    checked: v.number(),
    different: v.number(),
    cursor: v.optional(v.string()),
    trigger: v.union(v.literal("schedule"), v.literal("person"), v.literal("recovery")),
    startedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_started", ["companyId", "startedAt"])
    .index("by_state_updated", ["state", "updatedAt"]),

  /** One thing about one invoice that doesn't add up. Never netted against another. */
  moneyDifferences: defineTable({
    companyId: v.id("companies"),
    key: v.string(),
    invoiceId: v.id("invoices"),
    customerId: v.id("customers"),
    kind: v.union(v.literal("totals"), v.literal("billed_twice"), v.literal("collected_twice"), v.literal("over_refunded"), v.literal("unsettled"), v.literal("benefit_and_invoice"), v.literal("benefits")),
    /** What the records say it should be and what it is, in cents. */
    expectedCents: v.number(),
    foundCents: v.number(),
    evidence: v.string(),
    status: v.union(v.literal("open"), v.literal("settled")),
    ownerId: v.optional(v.id("members")),
    resolution: v.optional(v.string()),
    firstSeenAt: v.number(),
    lastSeenAt: v.number(),
    settledAt: v.optional(v.number()),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_invoice", ["invoiceId", "status"])
    .index("by_company_status", ["companyId", "status", "firstSeenAt"]),

  /** What recurring clients paid, a day at a time, worked out from the payments and refunds themselves. */
  recurringMoneyDays: defineTable({
    companyId: v.id("companies"),
    day: v.string(),
    currency: v.literal("usd"),
    collectedCents: v.number(),
    refundedCents: v.number(),
    payments: v.number(),
    /** Payments on other invoices that day. Zero and unknown are different: `done` says it was read to the end. */
    done: v.boolean(),
    computedAt: v.number(),
  }).index("by_company_day", ["companyId", "day"]),
};
