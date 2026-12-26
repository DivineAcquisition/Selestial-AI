/**
 * Commercial cleaning: the records between an accepted proposal and the shifts that deliver it.
 *
 *  - bidEstimates: saved revisions of how a site was priced. Internal: wages, costs and margins. Never rewritten; a
 *    change is a new revision, so a bid already issued keeps the numbers it was made from.
 *  - serviceContracts: one per accepted proposal's setup. It links the terms (proposal version and agreement) to the
 *    sites and their recurring plans. The signed agreement remains the authority for the terms.
 *  - contractVersions: each site's scope from a date. An amendment is a new version; visits before it keep theirs.
 *  - contractFees and feePeriods: a fixed monthly fee, its versions, and the one invoice each month of it has.
 *  - contractRenewals: when a contract's term ends, the internal reminders, and what a person decided.
 *  - siteMonths: what the Owner said about one site's costs in one month.
 *  - siteInspections: a person's look at the work due on one visit, task by task.
 *  - clientReports: a month's report to the client, exactly as it was sent.
 *  - facilities: what running a building needs beyond its property record: who works there, who is told, what the site asks
 *    for. The address, access instructions, contacts, visits and quality stay on their own records.
 *  - facilityAlerts: that people were told a shift was short, once for each time it became short.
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

  /** The public calculator's numbers on their way to a proposal draft. No company or person; deleted when used or after a day. */
  bidHandoffs: defineTable({
    keyHash: v.string(),
    numbers: v.object({ people: v.number(), hours: v.number(), visits: v.number(), area: v.union(v.number(), v.null()), pay: v.number(), payroll: v.number(), supplies: v.number(), other: v.number(), overhead: v.number(), margin: v.number() }),
    expiresAt: v.number(),
  })
    .index("by_key", ["keyHash"])
    .index("by_expires", ["expiresAt"]),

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

  /** One AI reading of a walkthrough, or one dictated note. Suggestions and words wait here until a person uses them. */
  walkthroughReadings: defineTable({
    companyId: v.id("companies"),
    assessmentId: v.id("assessments"),
    kind: v.union(v.literal("reading"), v.literal("dictation")),
    status: v.union(v.literal("working"), v.literal("ready"), v.literal("failed")),
    /** What was read: the same notes and photos are never read, or charged, twice. For a dictation, the phone's own key. */
    source: v.string(),
    notes: v.optional(v.string()),
    photos: v.optional(v.array(v.id("_storage"))),
    /** Photos that could not be read, by their number. */
    skipped: v.optional(v.array(v.number())),
    suggestions: v.optional(
      v.array(
        v.object({
          key: v.string(),
          value: v.union(v.string(), v.number()),
          source: v.union(v.literal("notes"), v.literal("photo")),
          quote: v.union(v.string(), v.null()),
          photo: v.union(v.number(), v.null()),
          conflict: v.boolean(),
          decided: v.optional(v.object({ used: v.boolean(), value: v.optional(v.union(v.string(), v.number())), by: v.id("members"), at: v.number() })),
        }),
      ),
    ),
    unclear: v.optional(v.array(v.string())),
    /** Dictation: the recording, deleted once it is transcribed or has failed, and its words. */
    recording: v.optional(v.id("_storage")),
    transcript: v.optional(v.string()),
    usedAt: v.optional(v.number()),
    problem: v.optional(v.string()),
    executionId: v.optional(v.id("aiExecutions")),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_assessment", ["companyId", "assessmentId", "createdAt"])
    .index("by_recording", ["recording"])
    .index("by_status", ["status", "updatedAt"]),

  /** Each version is what the client agreed to pay from a month. A version is never edited, except to divide an undivided price. */
  contractFees: defineTable({
    companyId: v.id("companies"),
    contractId: v.id("serviceContracts"),
    version: v.number(),
    cents: v.number(),
    timing: v.union(v.literal("start"), v.literal("end")),
    partMonth: v.union(v.literal("days"), v.literal("full")),
    /** Each site's part. Absent: one price nobody has divided, so no site's margin is worked out from it. */
    split: v.optional(v.array(v.object({ siteKey: v.string(), cents: v.number() }))),
    /** The first month (YYYY-MM) it applies to. */
    from: v.string(),
    /** The accepted proposal, or how the client agreed to a later fee, as the Owner recorded it. */
    agreed: v.string(),
    by: v.optional(v.id("members")),
    createdAt: v.number(),
  }).index("by_contract", ["contractId", "version"])
    .index("by_company_contract", ["companyId", "contractId"]),

  /** One row for each contract, month and purpose, so a month's fee is billed once whatever runs again. */
  feePeriods: defineTable({
    companyId: v.id("companies"),
    contractId: v.id("serviceContracts"),
    period: v.string(),
    purpose: v.literal("monthly_fee"),
    feeVersion: v.number(),
    invoiceId: v.id("invoices"),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_period", ["contractId", "period", "purpose"])
    .index("by_company_contract", ["companyId", "contractId"])
    .index("by_invoice", ["invoiceId"]),

  contractRenewals: defineTable({
    companyId: v.id("companies"),
    contractId: v.id("serviceContracts"),
    /** The signed agreement whose date this is, when that is where it came from. */
    agreementId: v.optional(v.id("agreements")),
    endsOn: v.string(),
    reminderDays: v.array(v.number()),
    /** Reminders already given for this end date. */
    given: v.array(v.object({ days: v.number(), at: v.number() })),
    ownerId: v.optional(v.id("members")),
    note: v.optional(v.string()),
    /** What a person decided. Recording it changes no price, date, visit or agreement. */
    decision: v.optional(v.object({ kind: v.union(v.literal("renew"), v.literal("change"), v.literal("end")), note: v.optional(v.string()), by: v.id("members"), at: v.number() })),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_contract", ["contractId", "endsOn"])
    .index("by_company_end", ["companyId", "endsOn"])
    .index("by_agreement", ["agreementId"]),

  siteMonths: defineTable({
    companyId: v.id("companies"),
    contractId: v.id("serviceContracts"),
    siteKey: v.string(),
    month: v.string(),
    /** The recorded expenses are all there were. Without it, a month with none recorded is unknown, not $0. */
    costsComplete: v.object({ by: v.id("members"), at: v.number() }),
  }).index("by_site_month", ["contractId", "siteKey", "month"])
    .index("by_company_contract", ["companyId", "contractId"]),

  siteInspections: defineTable({
    companyId: v.id("companies"),
    propertyId: v.id("properties"),
    /** The visit it looks at. One inspection for each visit. */
    jobId: v.id("jobs"),
    status: v.union(v.literal("draft"), v.literal("complete")),
    revision: v.number(),
    /** The visit's own checklist: only the work that was due then. `label` is kept as it was. */
    items: v.array(
      v.object({
        itemId: v.id("checklistItems"),
        scopeTaskId: v.optional(v.string()),
        label: v.string(),
        section: v.optional(v.string()),
        outcome: v.optional(v.union(v.literal("pass"), v.literal("issue"), v.literal("unavailable"), v.literal("not_applicable"))),
        note: v.optional(v.string()),
      }),
    ),
    note: v.optional(v.string()),
    /** Who puts the issues right, and by when. */
    corrective: v.optional(v.object({ ownerId: v.id("members"), dueAt: v.number() })),
    caseId: v.optional(v.id("qualityCases")),
    by: v.id("members"),
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company_job", ["companyId", "jobId"])
    .index("by_company_property", ["companyId", "propertyId", "createdAt"]),

  clientReports: defineTable({
    companyId: v.id("companies"),
    contractId: v.id("serviceContracts"),
    month: v.string(),
    /** The person's own words at the top, for the client. */
    note: v.optional(v.string()),
    revision: v.number(),
    /** Every time it was sent: to whom, by whom, and the exact words. */
    sent: v.array(v.object({ to: v.string(), name: v.string(), subject: v.string(), body: v.string(), messageId: v.id("messages"), by: v.id("members"), at: v.number() })),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_contract_month", ["contractId", "month"])
    .index("by_company_contract", ["companyId", "contractId"]),

  facilities: defineTable({
    companyId: v.id("companies"),
    propertyId: v.id("properties"),
    revision: v.number(),
    /** The client's own contacts (clientContacts), by what they are for here. */
    billingContactId: v.optional(v.id("clientContacts")),
    managerContactId: v.optional(v.id("clientContacts")),
    /** Never a code: those go in the property's access instructions, which only Owners, Managers and the accepted crew see. */
    entryRules: v.optional(v.string()),
    storage: v.optional(v.string()),
    equipment: v.optional(v.string()),
    safety: v.optional(v.string()),
    /** Skills everyone sent here needs, on top of the service's. Checked when a shift is offered and again when it is accepted. */
    requiredSkills: v.array(v.string()),
    /** Dates the building is closed. No recurring visit is booked on them; one already booked is shown for a person to decide. */
    closures: v.array(v.object({ from: v.string(), to: v.string(), reason: v.string() })),
    /** Who works here, best first. An entry with a plan is for that plan's shifts only. A preference: every check still applies. */
    teams: v.array(v.object({ planId: v.optional(v.id("recurringPlans")), crewId: v.optional(v.id("crews")), regularIds: v.array(v.id("cleaners")), backupIds: v.array(v.id("cleaners")) })),
    /** The person in the company who answers for this building. */
    supervisorId: v.optional(v.id("members")),
    /** How long before a shift people are told it is still short. */
    alertHours: v.number(),
    files: v.array(v.object({ storageId: v.id("_storage"), name: v.string(), by: v.id("members"), at: v.number() })),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company_property", ["companyId", "propertyId"]),

  facilityAlerts: defineTable({
    companyId: v.id("companies"),
    facilityId: v.id("facilities"),
    jobId: v.id("jobs"),
    /** The start it was about: a moved shift is looked at again. */
    startsAt: v.number(),
    open: v.number(),
    at: v.number(),
    /** Every place was accepted, or the shift was moved or cancelled. */
    clearedAt: v.optional(v.number()),
  }).index("by_company_job", ["companyId", "jobId", "at"]),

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
