/**
 * The proposed Prospector credits' own records (docs/prospector/08-five-views.md, "The wallet"). Nothing here is the plan's shared credits:
 * a piece of work is paid from one or the other, decided when it is asked for, and never from both.
 *
 *  - prospectorWallets: one per company. The balance as it stands, and the row every change goes through, so two at once can't both take
 *    the last credits.
 *  - prospectorLots: credits that came in together and end together: the trial, one month's included credits, or one pack.
 *  - prospectorHolds: credits set aside for one piece of work, and which lots they came from.
 *  - prospectorWalletEntries: everything that ever changed a balance. Only added to.
 *  - prospectorPurchases: one per payment the billing provider reported, granted or not, and why.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../../statuses";
import { PACKS, PRODUCTS } from "./policy";

export const LOT_SOURCES = ["trial", "included", "purchased"] as const;
export const ENTRY_KINDS = ["grant", "purchase", "reserve", "release", "capture", "expiry", "reversal"] as const;
export const HOLD_STATES = ["open", "captured", "released"] as const;
export const PURCHASE_STATES = ["granted", "refused", "refunded"] as const;

export const walletTables = {
  prospectorWallets: defineTable({
    companyId: v.id("companies"),
    /** Free to use now, across every lot that hasn't ended. */
    available: v.number(),
    /** Set aside for work under way. */
    held: v.number(),
    /** The one trial a company ever gets. Kept when its credits are gone. */
    trialAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_company", ["companyId"]),

  prospectorLots: defineTable({
    companyId: v.id("companies"),
    source: literals(LOT_SOURCES),
    policyVersion: v.string(),
    granted: v.number(),
    /** Not set aside and not used. */
    remaining: v.number(),
    /** When what is left ends. Absent: it doesn't. */
    endsAt: v.optional(v.number()),
    /** Ended or taken back: nothing is added to it again, and what comes back to it ends at once. */
    closed: v.optional(v.union(v.literal("ended"), v.literal("reversed"))),
    purchaseId: v.optional(v.id("prospectorPurchases")),
    createdAt: v.number(),
  })
    .index("by_company", ["companyId", "createdAt"])
    .index("by_company_closed", ["companyId", "closed"])
    .index("by_purchase", ["purchaseId"])
    .index("by_closed_ends", ["closed", "endsAt"]),

  prospectorHolds: defineTable({
    companyId: v.id("companies"),
    /** One per piece of work and try: the same request never sets credits aside twice. */
    key: v.string(),
    product: literals(PRODUCTS),
    policyVersion: v.string(),
    /** A fingerprint of what was asked for, so one request's id can't be spent on another's work. */
    scope: v.string(),
    credits: v.number(),
    draws: v.array(v.object({ lotId: v.id("prospectorLots"), credits: v.number() })),
    state: literals(HOLD_STATES),
    openedAt: v.number(),
    closedAt: v.optional(v.number()),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_state", ["companyId", "state", "openedAt"]),

  prospectorWalletEntries: defineTable({
    companyId: v.id("companies"),
    /** Unique for a company: the same event or settlement is written once. */
    key: v.string(),
    kind: literals(ENTRY_KINDS),
    lotId: v.id("prospectorLots"),
    holdId: v.optional(v.id("prospectorHolds")),
    /** What it did to the credits free to use, and to the ones set aside. Every balance is the sum of these. */
    change: v.number(),
    held: v.number(),
    policyVersion: v.string(),
    product: v.optional(literals(PRODUCTS)),
    note: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_at", ["companyId", "at"])
    .index("by_company_kind", ["companyId", "kind", "at"])
    .index("by_lot", ["lotId", "at"]),

  prospectorPurchases: defineTable({
    companyId: v.id("companies"),
    /** The provider's own id for the payment. One payment is one pack, whatever arrives about it and however often. */
    paymentId: v.string(),
    packId: v.optional(literals(PACKS)),
    cents: v.number(),
    currency: v.string(),
    refundedCents: v.number(),
    state: literals(PURCHASE_STATES),
    why: v.optional(v.string()),
    /** The provider's events already counted. */
    events: v.array(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_payment", ["paymentId"])
    .index("by_company", ["companyId", "createdAt"]),
};
