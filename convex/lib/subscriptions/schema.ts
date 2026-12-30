/**
 * Subscription records Selestial keeps beyond Autumn (docs/billing/12-subscription-architecture-ledger.md):
 *
 *   planReleases / planReleaseEvents   who may buy each plan, set by staff, every change audited
 *   planLimitExemptions                companies exempt from the team limits, with when and why (never inferred)
 *   planHolds                          cleaners and office users set inactive to fit a plan, kept with every record
 *   limitSelections                    who an Owner chose to keep active before a plan change
 *   waitlistEntries                    Expand and Enterprise waitlists, for visitors and customers alike
 *   enterpriseContracts                one company's negotiated Enterprise terms and its own Autumn plan
 *
 * Autumn stays the authority on which plan a company has; none of these grant a plan.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { LIMITED_RESOURCES, RELEASABLE_PLANS, RELEASE_STATES } from "./plans";

export const releaseStateValidator = literals(RELEASE_STATES);
export const releasablePlanValidator = literals(RELEASABLE_PLANS);
export const limitedResourceValidator = literals(LIMITED_RESOURCES);

import { INVITATION_STATES, LOCATION_COUNTS, PLATFORMS, QUALIFICATION_STATES, REVENUE_BANDS, TEAM_SIZES, WAITLIST_PLANS, WAITLIST_REASONS } from "./waitlistOptions";

export { INVITATION_STATES, LOCATION_COUNTS, PLATFORMS, QUALIFICATION_STATES, REVENUE_BANDS, TEAM_SIZES, WAITLIST_PLANS, WAITLIST_REASONS } from "./waitlistOptions";
export type { WaitlistPlan, WaitlistReason } from "./waitlistOptions";
export const waitlistPlanValidator = literals(WAITLIST_PLANS);

export const subscriptionTables = {
  /**
   * An Enterprise contract (the Owner's decisions of December 14, 2026; lib/billing/enterprise.ts): all released agents,
   * limits set per contract with Expand's as the floor, its own Autumn plan at the negotiated price, created and ended by
   * staff admins only. It grants nothing until Autumn reports that plan paid and active (billing sync), and when it ends
   * the company has no plan.
   *
   *   draft     staff are still writing the terms; editable
   *   creating  the Autumn plan is being made
   *   offered   the Autumn plan exists; the company's Owner can accept and pay in Plan & Usage
   *   active    Autumn reports the plan; access and limits follow the contract
   *   ended     ended by staff, at its end date, or because the subscription ended; never reopened
   */
  enterpriseContracts: defineTable({
    companyId: v.id("companies"),
    state: v.union(v.literal("draft"), v.literal("creating"), v.literal("offered"), v.literal("active"), v.literal("ended")),
    /** The negotiated monthly price, in cents. */
    monthlyCents: v.number(),
    /** AI credits included each month, reset at renewal. */
    includedCredits: v.number(),
    limits: v.object({ office_users: v.number(), active_cleaners: v.number(), locations: v.number(), objectives: v.number() }),
    /** When access may start, and when the contract ends (none: until ended by staff or the subscription ends). */
    startsAt: v.number(),
    endsAt: v.optional(v.number()),
    /** Autumn's plan id, once made: enterprise_<company>_<n>. */
    autumnPlanId: v.optional(v.string()),
    note: v.optional(v.string()),
    problem: v.optional(v.string()),
    activatedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    endReason: v.optional(v.union(v.literal("staff"), v.literal("end_date"), v.literal("subscription_ended"), v.literal("replaced"))),
    /** Whether Autumn has ended its subscription too: asked and not answered, confirmed, handed to staff, or nothing to end. */
    cancelState: v.optional(v.union(v.literal("waiting"), v.literal("done"), v.literal("staff"), v.literal("none"))),
    /** Every change, by whom: a staff member, or billing itself. Nothing is ever removed from it. */
    history: v.array(v.object({ at: v.number(), by: v.union(v.id("staff"), v.literal("billing")), action: v.string(), note: v.optional(v.string()) })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_state", ["companyId", "state"])
    .index("by_autumn_plan", ["autumnPlanId"])
    .index("by_state_cancel", ["state", "cancelState", "updatedAt"]),


  /** One row per plan once staff first set its state. No row: the code default (plans.ts RELEASE_DEFAULTS). */
  planReleases: defineTable({
    plan: releasablePlanValidator,
    state: releaseStateValidator,
    changedAt: v.number(),
    changedBy: v.id("staff"),
    reason: v.string(),
    /** The first time the plan became publicly available. Essentials' launch: the moment the team limits start. */
    firstPublicAt: v.optional(v.number()),
  }).index("by_plan", ["plan"]),

  /** Every release change, append-only. */
  planReleaseEvents: defineTable({
    plan: releasablePlanValidator,
    from: releaseStateValidator,
    to: releaseStateValidator,
    at: v.number(),
    by: v.id("staff"),
    reason: v.string(),
    /** For Essentials' first public release: how many companies were recorded as exempt from the team limits. */
    exemptionsGranted: v.optional(v.number()),
  }).index("by_plan_at", ["plan", "at"]),

  /**
   * A company exempt from the cleaner, office-user and location limits (the Owner's decisions of December 12 and 13, 2026).
   * Granted once, server-side, with its source; ended, never deleted, when the company leaves Operate or higher.
   */
  planLimitExemptions: defineTable({
    companyId: v.id("companies"),
    since: v.number(),
    /** pre_essentials_launch: on Operate or Expand when Essentials launched. staff: granted by a person, with a reason. */
    source: v.union(v.literal("pre_essentials_launch"), v.literal("staff")),
    /** The plan (and Autumn's own id) the company was on when it was granted. */
    plan: v.string(),
    autumnPlanId: v.optional(v.string()),
    grantedBy: v.optional(v.id("staff")),
    note: v.optional(v.string()),
    endedAt: v.optional(v.number()),
    /** The plan it moved to (or "none"), in words for the record. */
    endedReason: v.optional(v.string()),
  }).index("by_company", ["companyId"]),

  /**
   * A cleaner or office user set inactive so the company fits its plan. Nothing is deleted: the cleaner keeps their
   * record, history and documents, and is paused for new work; the office user keeps their membership and can't sign in
   * to act until an Owner makes them active again within the plan's limit.
   */
  planHolds: defineTable({
    companyId: v.id("companies"),
    resource: v.union(v.literal("office_users"), v.literal("active_cleaners")),
    cleanerId: v.optional(v.id("cleaners")),
    memberId: v.optional(v.id("members")),
    /** A cleaner's engagement status before the hold, restored when the hold is lifted. */
    previousStatus: v.optional(v.string()),
    plan: v.string(),
    heldAt: v.number(),
    heldBy: v.union(v.id("members"), v.literal("billing")),
    releasedAt: v.optional(v.number()),
    releasedBy: v.optional(v.id("members")),
  })
    .index("by_company_resource", ["companyId", "resource", "releasedAt"])
    .index("by_cleaner", ["cleanerId"])
    .index("by_member", ["memberId"]),

  /** Who stays active after a plan change, chosen by the Owner before confirming it. Applied once, when the plan changes. */
  limitSelections: defineTable({
    companyId: v.id("companies"),
    plan: v.string(),
    intentId: v.optional(v.id("billingIntents")),
    keepCleaners: v.array(v.id("cleaners")),
    keepMembers: v.array(v.id("members")),
    chosenBy: v.id("members"),
    chosenAt: v.number(),
    appliedAt: v.optional(v.number()),
  }).index("by_company_chosen", ["companyId", "chosenAt"]),

  /** One entry per plan and email, for visitors and customers alike (the Owner's brief, section 09). */
  waitlistEntries: defineTable({
    plan: waitlistPlanValidator,
    /** Lower-cased, trimmed: one entry per plan and address however it is typed. */
    email: v.string(),
    name: v.string(),
    companyName: v.string(),
    phone: v.optional(v.string()),
    teamSize: literals(TEAM_SIZES),
    locations: literals(LOCATION_COUNTS),
    revenue: v.optional(literals(REVENUE_BANDS)),
    platform: literals(PLATFORMS),
    reasons: v.array(literals(WAITLIST_REASONS)),
    otherReason: v.optional(v.string()),
    /** A signed-in customer: their company, membership and plan when they joined. */
    companyId: v.optional(v.id("companies")),
    memberId: v.optional(v.id("members")),
    userId: v.optional(v.string()),
    currentPlan: v.optional(v.string()),
    /** Where they joined (pricing page, an upgrade prompt in the app, an agent page) and the campaign that brought them. */
    source: v.string(),
    attribution: v.optional(v.object({ source: v.optional(v.string()), medium: v.optional(v.string()), campaign: v.optional(v.string()), landingPage: v.optional(v.string()) })),
    /**
     * Consent, kept apart: joining means updates about this plan's availability, and nothing else. Marketing email is a
     * separate, unticked choice; texts only with the separate box ticked and a number given.
     */
    consent: v.object({ waitlistAt: v.number(), marketingAt: v.optional(v.number()), smsAt: v.optional(v.number()), wording: v.string() }),
    qualification: literals(QUALIFICATION_STATES),
    ownerStaffId: v.optional(v.id("staff")),
    contactedAt: v.optional(v.number()),
    notes: v.array(v.object({ at: v.number(), by: v.id("staff"), text: v.string() })),
    invitation: v.object({ state: literals(INVITATION_STATES), at: v.optional(v.number()), by: v.optional(v.id("staff")), companyId: v.optional(v.id("companies")) }),
    conversion: v.optional(v.object({ companyId: v.id("companies"), plan: v.string(), at: v.number() })),
    /** The Growth prospect this entry is filed under, so follow-up happens in Growth, not a second CRM. */
    prospectId: v.optional(v.id("prospects")),
    confirmation: v.optional(v.object({ state: v.union(v.literal("sent"), v.literal("failed"), v.literal("skipped")), at: v.number() })),
    submissions: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_plan_email", ["plan", "email"])
    .index("by_company_plan", ["companyId", "plan"])
    .index("by_plan_created", ["plan", "createdAt"])
    .index("by_created", ["createdAt"]),
};
