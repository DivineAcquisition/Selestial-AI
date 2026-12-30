/**
 * Selestial Partners records (convex/partners.ts, convex/lib/partners/rules.ts). Partner identity is its own record,
 * keyed by sign-in: it grants no company membership and no staff access, and a company grants no partner access.
 * Money is whole US cents. Financial rows are never deleted or rewritten: reversals and adjustments are new rows.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

export const PARTNER_STATUSES = ["applied", "changes_requested", "active", "rejected", "suspended"] as const;
export const PARTNER_CHANNELS = ["email", "social", "community", "website", "events", "consulting", "other"] as const;
export const REFERRAL_STATUSES = ["registered", "subscribed", "complete", "ineligible"] as const;
export const PAYOUT_STATUSES = ["reserved", "processing", "transferred", "paid", "failed", "returned"] as const;
export const DESTINATION_KEYS = ["signup", "home", "recruiter", "platform", "call"] as const;

const payoutStatus = literals(PAYOUT_STATUSES);
const actor = v.union(v.object({ kind: v.literal("staff"), staffId: v.id("staff") }), v.object({ kind: v.literal("system") }), v.object({ kind: v.literal("partner"), partnerId: v.id("partners") }));

export const partnerTables = {
  partners: defineTable({
    userId: v.string(),
    issuer: v.string(),
    /** The verified sign-in email at joining; never used to link accounts. */
    email: v.string(),
    name: v.string(),
    kind: v.union(v.literal("individual"), v.literal("business")),
    publicName: v.optional(v.string()),
    website: v.optional(v.string()),
    channels: v.array(literals(PARTNER_CHANNELS)),
    audience: v.optional(v.string()),
    country: v.string(),
    /** Stable, public, lowercase. Never reused. */
    code: v.string(),
    /** customer: was a paying Selestial customer when joining (activated at once). external: needs approval. */
    source: v.union(v.literal("customer"), v.literal("external")),
    status: literals(PARTNER_STATUSES),
    statusNote: v.optional(v.string()),
    /** The one-time staff review before the first payout. */
    approvedForPayout: v.boolean(),
    hold: v.optional(v.object({ reason: v.string(), at: v.number(), staffId: v.id("staff") })),
    termsVersion: v.number(),
    stripeAccountId: v.optional(v.string()),
    payoutsEnabled: v.boolean(),
    payoutDetailsSubmitted: v.boolean(),
    payoutProblem: v.optional(v.string()),
    payoutCheckedAt: v.optional(v.number()),
    emailOptOut: v.optional(v.boolean()),
    /**
     * This partner's own commission rate in basis points (2500 = 25%), used in place of the program's rate. Set for
     * Founding Partners (convex/foundingPartners.ts); absent for everyone else.
     */
    rateBps: v.optional(v.number()),
    /** The Founding Partner grant that set this partner up, when it was one. */
    foundingGrantId: v.optional(v.id("foundingPartnerGrants")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_code", ["code"])
    .index("by_status", ["status", "createdAt"])
    .index("by_stripe_account", ["stripeAccountId"])
    /** Staff finding one person's partner record for a data export or erasure (convex/growthDataRights.ts). Never sign-in. */
    .index("by_email", ["email"]),

  partnerLinks: defineTable({
    partnerId: v.id("partners"),
    destination: literals(DESTINATION_KEYS),
    campaign: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_partner", ["partnerId"]),

  /** A server-recorded link visit. Analytics only: a click is never a referral. The token goes in a first-party cookie. */
  partnerClicks: defineTable({
    token: v.string(),
    partnerId: v.id("partners"),
    linkId: v.optional(v.id("partnerLinks")),
    destination: literals(DESTINATION_KEYS),
    campaign: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_partner_at", ["partnerId", "at"]),

  /** Commission ownership of one company. Locked when made; changed only by audited staff correction. */
  partnerReferrals: defineTable({
    companyId: v.id("companies"),
    partnerId: v.id("partners"),
    method: v.union(v.literal("link"), v.literal("code"), v.literal("staff")),
    clickId: v.optional(v.id("partnerClicks")),
    status: literals(REFERRAL_STATUSES),
    ineligibleReason: v.optional(v.string()),
    /** Masked label partners see, e.g. "S••• Cleaning". Never contact details. */
    label: v.string(),
    rulesVersion: v.number(),
    lockedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId"])
    .index("by_partner", ["partnerId", "lockedAt"]),

  /** One per verified plan invoice. Unique on (env, invoiceRef): a payment reported twice earns once. */
  partnerCommissions: defineTable({
    partnerId: v.id("partners"),
    referralId: v.id("partnerReferrals"),
    companyId: v.id("companies"),
    revenueEventId: v.id("revenueEvents"),
    env: v.union(v.literal("sandbox"), v.literal("production")),
    invoiceRef: v.string(),
    ordinal: v.number(),
    eligibleCents: v.number(),
    rateBps: v.number(),
    cents: v.number(),
    /** Reversed before this commission entered a payout. Later reversals are partnerAdjustments. */
    reversedCents: v.number(),
    currency: v.string(),
    rulesVersion: v.number(),
    earnedAt: v.number(),
    availableAt: v.number(),
    payoutId: v.optional(v.id("partnerPayouts")),
    payoutStatus: v.optional(payoutStatus),
    createdAt: v.number(),
  })
    .index("by_env_invoice", ["env", "invoiceRef"])
    .index("by_company", ["companyId", "earnedAt"])
    .index("by_partner", ["partnerId", "earnedAt"])
    .index("by_referral", ["referralId"])
    .index("by_payout", ["payoutId"]),

  partnerAdjustments: defineTable({
    partnerId: v.id("partners"),
    kind: v.union(v.literal("reversal"), v.literal("reinstatement"), v.literal("manual"), v.literal("write_off")),
    /** Signed cents: negative takes from the partner. */
    cents: v.number(),
    /** On a zero line: the amount taken off (or put back on) the commission itself, before payout. */
    commissionCents: v.optional(v.number()),
    reason: v.string(),
    commissionId: v.optional(v.id("partnerCommissions")),
    /** Idempotency: the Stripe refund/dispute event or staff request this came from. */
    sourceRef: v.string(),
    by: actor,
    at: v.number(),
    payoutId: v.optional(v.id("partnerPayouts")),
    payoutStatus: v.optional(payoutStatus),
  })
    .index("by_source", ["sourceRef"])
    .index("by_partner", ["partnerId", "at"])
    .index("by_commission", ["commissionId"])
    .index("by_payout", ["payoutId"]),

  partnerPayouts: defineTable({
    partnerId: v.id("partners"),
    batchId: v.id("partnerPayoutBatches"),
    cents: v.number(),
    status: payoutStatus,
    /** Sent to Stripe with the transfer; the same key on every retry, so a lost answer never pays twice. */
    idempotencyKey: v.string(),
    stripeAccountId: v.string(),
    stripeTransferId: v.optional(v.string()),
    /** Let go to Stripe at this time. Until its answer is written down, its money counts as gone for every other payout. */
    sendingAt: v.optional(v.number()),
    attempts: v.number(),
    problem: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_partner", ["partnerId", "createdAt"])
    .index("by_batch", ["batchId"])
    .index("by_status", ["status", "updatedAt"])
    .index("by_transfer", ["stripeTransferId"]),

  partnerPayoutBatches: defineTable({
    status: v.union(v.literal("draft"), v.literal("released"), v.literal("canceled")),
    period: v.string(),
    preparedBy: v.id("staff"),
    releasedBy: v.optional(v.id("staff")),
    releaseReason: v.optional(v.string()),
    createdAt: v.number(),
    releasedAt: v.optional(v.number()),
  }).index("by_period", ["period"]),

  /** Program-wide switches. One row. */
  partnerProgram: defineTable({
    rulesVersion: v.number(),
    /** Set by staff once legal has reviewed the terms; until then nothing public quotes them. */
    published: v.boolean(),
    globalHold: v.optional(v.object({ reason: v.string(), at: v.number(), staffId: v.id("staff") })),
    updatedAt: v.number(),
  }),

  partnerAudit: defineTable({
    by: actor,
    partnerId: v.optional(v.id("partners")),
    kind: v.string(),
    reason: v.string(),
    refs: v.optional(v.array(v.string())),
    at: v.number(),
  })
    .index("by_partner", ["partnerId", "at"])
    .index("by_at", ["at"]),
};
