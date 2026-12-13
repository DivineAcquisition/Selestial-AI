/**
 * Subscription records Selestial keeps beyond Autumn (docs/billing/12-subscription-architecture-ledger.md):
 *
 *   planReleases / planReleaseEvents   who may buy each plan, set by staff, every change audited
 *   planLimitExemptions                companies exempt from the team limits, with when and why (never inferred)
 *   planHolds                          cleaners and office users set inactive to fit a plan, kept with every record
 *   limitSelections                    who an Owner chose to keep active before a plan change
 *   waitlistEntries                    Expand and Enterprise waitlists, for visitors and customers alike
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

export const WAITLIST_PLANS = ["expand", "enterprise"] as const;
export type WaitlistPlan = (typeof WAITLIST_PLANS)[number];
export const waitlistPlanValidator = literals(WAITLIST_PLANS);

/** Why someone joined (the Owner's brief, section 09). */
export const WAITLIST_REASONS = ["new_locations", "commercial_accounts", "service_quality", "larger_workforce", "multiple_businesses", "advanced_automation", "other"] as const;
export type WaitlistReason = (typeof WAITLIST_REASONS)[number];

export const TEAM_SIZES = ["1_4", "5_14", "15_29", "30_74", "75_plus"] as const;
export const LOCATION_COUNTS = ["1", "2_3", "4_10", "11_plus"] as const;
export const REVENUE_BANDS = ["under_25k", "25k_100k", "100k_250k", "250k_1m", "over_1m"] as const;
export const PLATFORMS = ["none", "jobber", "housecall_pro", "zenmaid", "launch27", "bookingkoala", "gohighlevel", "spreadsheets", "other"] as const;

/** Staff's reading of an entry, kept apart from the invitation and the conversion. */
export const QUALIFICATION_STATES = ["new", "contacted", "qualified", "not_a_fit"] as const;
export const INVITATION_STATES = ["none", "invited", "accepted", "withdrawn"] as const;

export const subscriptionTables = {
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
