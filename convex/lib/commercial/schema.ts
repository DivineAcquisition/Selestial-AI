/**
 * Commercial cleaning: the records between an accepted proposal and the shifts that deliver it.
 *
 *  - bidEstimates: saved revisions of how a site was priced. Internal: wages, costs and margins. Never rewritten; a
 *    change is a new revision, so a bid already issued keeps the numbers it was made from.
 *  - serviceContracts: one per accepted proposal's setup. It links the terms (proposal version and agreement) to the
 *    sites and their recurring plans. The signed agreement remains the authority for the terms.
 *  - contractVersions: each site's scope from a date. An amendment is a new version; visits before it keep theirs.
 *  - scopeObligations: work owed once a month or quarter, one row for each period, so it is neither lost nor done twice.
 *
 * Schedules, visits, checklists, agreements, invoices and properties stay in their own modules.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const recurrenceValidator = v.union(
  v.object({ kind: v.literal("every_visit") }),
  v.object({ kind: v.literal("weekdays"), days: v.array(v.number()) }),
  v.object({ kind: v.literal("first_of_month"), weekday: v.number() }),
  v.object({ kind: v.literal("first_of_quarter"), weekday: v.number() }),
  v.object({ kind: v.literal("dates"), dates: v.array(v.string()) }),
);

/** A row as the scope builder edits it (lib/commercial/scope.ts ScopeRow). */
export const scopeRowValidator = v.object({
  task: v.string(),
  frequency: v.union(v.literal("each_visit"), v.literal("weekly"), v.literal("monthly"), v.literal("quarterly"), v.literal("custom")),
  note: v.optional(v.string()),
  id: v.optional(v.string()),
  zone: v.optional(v.string()),
  recurrence: v.optional(recurrenceValidator),
  instruction: v.optional(v.string()),
  quantity: v.optional(v.number()),
  unit: v.optional(v.string()),
  minutes: v.optional(v.number()),
  requiresPhoto: v.optional(v.boolean()),
  supplies: v.optional(v.union(v.literal("company"), v.literal("client"))),
  extra: v.optional(v.boolean()),
});

/** A task ready for shifts (lib/commercial/scope.ts ScopeTask). */
export const scopeTaskValidator = v.object({
  id: v.string(),
  task: v.string(),
  zone: v.union(v.string(), v.null()),
  recurrence: recurrenceValidator,
  instruction: v.union(v.string(), v.null()),
  minutes: v.union(v.number(), v.null()),
  requiresPhoto: v.boolean(),
  supplies: v.union(v.literal("company"), v.literal("client"), v.null()),
  quantity: v.union(v.number(), v.null()),
  unit: v.union(v.string(), v.null()),
});

const frequencyValidator = v.union(v.object({ per: v.literal("visit") }), v.object({ per: v.literal("week"), times: v.number() }), v.object({ per: v.literal("month"), times: v.number() }), v.object({ per: v.literal("quarter"), times: v.number() }));
const taskBase = { id: v.string(), label: v.string(), frequency: frequencyValidator };
const cost = v.union(v.number(), v.null());

/** lib/commercial/bid.ts BidInput. */
export const bidInputValidator = v.object({
  labor: v.union(
    v.object({ mode: v.literal("quick"), people: v.number(), hoursPerVisit: v.number() }),
    v.object({
      mode: v.literal("detailed"),
      people: v.number(),
      tasks: v.array(
        v.union(
          v.object({ ...taskBase, basis: v.literal("area"), area: v.number(), areaPerPersonHour: v.number() }),
          v.object({ ...taskBase, basis: v.literal("fixture"), quantity: v.number(), minutesEach: v.number() }),
          v.object({ ...taskBase, basis: v.literal("minutes"), minutes: v.number() }),
        ),
      ),
      setupMinutes: v.optional(v.number()),
      travelMinutes: v.optional(v.number()),
    }),
  ),
  visitsPerWeek: v.number(),
  rate: v.union(v.object({ kind: v.literal("loaded"), loadedHourlyCents: v.number() }), v.object({ kind: v.literal("wage"), hourlyCents: v.number(), differentialCents: v.optional(v.number()), payrollPercent: v.number() }), v.null()),
  costs: v.object({ suppliesCents: cost, equipmentCents: cost, travelCents: cost, subcontractCents: cost, overheadCents: cost }),
  targetMarginPercent: v.number(),
  roundToCents: v.number(),
});

export const PRICE_BASES = ["direct", "covering_overhead", "custom"] as const;
export const priceBasisValidator = v.union(v.literal("direct"), v.literal("covering_overhead"), v.literal("custom"));

export const commercialTables = {
  bidEstimates: defineTable({
    companyId: v.id("companies"),
    draftId: v.id("salesDrafts"),
    siteKey: v.string(),
    name: v.string(),
    revision: v.number(),
    input: bidInputValidator,
    /** Where the wage and production rates came from, in the estimator's words. */
    rateSource: v.optional(v.string()),
    /** Set once, when a person chose the price: which price, how much a month, and why when it isn't a calculated one. */
    decision: v.optional(v.object({ basis: priceBasisValidator, monthlyCents: v.number(), perVisitCents: v.number(), visitsPerMonth: v.number(), people: v.number(), shiftMinutes: v.number(), reason: v.optional(v.string()), by: v.id("members"), at: v.number() })),
    createdBy: v.id("members"),
    createdAt: v.number(),
  })
    .index("by_company_draft", ["companyId", "draftId", "siteKey", "revision"]),

  serviceContracts: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    /** One contract for each setup: a retry finds it and makes nothing. */
    setupId: v.id("serviceSetups"),
    proposalId: v.id("proposals"),
    proposalVersion: v.number(),
    title: v.string(),
    /** pending until a site starts. Whether service is running today is read from the sites' plans. */
    status: v.union(v.literal("pending"), v.literal("active")),
    timezone: v.string(),
    currentVersion: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_setup", ["setupId"])
    .index("by_company_status", ["companyId", "status", "updatedAt"])
    .index("by_company_customer", ["companyId", "customerId"]),

  contractVersions: defineTable({
    companyId: v.id("companies"),
    contractId: v.id("serviceContracts"),
    version: v.number(),
    /** The first date this scope applies to. */
    effectiveFrom: v.string(),
    state: v.union(v.literal("active"), v.literal("proposed"), v.literal("declined")),
    sites: v.array(v.object({ key: v.string(), propertyId: v.id("properties"), label: v.string(), tasks: v.array(scopeTaskValidator) })),
    /** An amendment: the site it changes, the version it was written against, and why. */
    change: v.optional(v.object({ siteKey: v.string(), from: v.number(), reason: v.string() })),
    /** How the client agreed to the amendment, as recorded by the person who approved it. */
    decision: v.optional(v.object({ by: v.id("members"), at: v.number(), clientAgreed: v.optional(v.string()), note: v.optional(v.string()) })),
    createdBy: v.optional(v.id("members")),
    createdAt: v.number(),
  })
    .index("by_contract_version", ["contractId", "version"])
    .index("by_company_contract", ["companyId", "contractId"]),

  scopeObligations: defineTable({
    companyId: v.id("companies"),
    contractId: v.id("serviceContracts"),
    siteKey: v.string(),
    planId: v.id("recurringPlans"),
    taskId: v.string(),
    task: v.string(),
    /** "2027-03" or "2027-Q1". With the contract, site and task it names one piece of owed work. */
    period: v.string(),
    dueDate: v.string(),
    /** The visit it is on. Absent when its day had no visit: a person decides. */
    jobId: v.optional(v.id("jobs")),
    /** A person moved it to another visit, or agreed it isn't owed this period. */
    decision: v.optional(v.object({ kind: v.union(v.literal("moved"), v.literal("waived")), reason: v.string(), by: v.id("members"), at: v.number() })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_task_period", ["contractId", "siteKey", "taskId", "period"])
    .index("by_company_contract", ["companyId", "contractId", "dueDate"])
    .index("by_plan_due", ["planId", "dueDate"]),
};
