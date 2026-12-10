/**
 * Selestial's own acquisition records (docs/marketing/meta-conversions.md):
 *
 *   acquisitionJourneys  one row per company: where it came from (first and latest campaign visit), the
 *                        advertising choice that travelled with that record, and the browser facts Meta may
 *                        receive only under that choice. Written at sign-up and refreshed at checkout.
 *   revenueEvents        one row per verified payment fact, by kind (first payment, renewal, upgrade, top-ups,
 *                        refund, cancellation). The source of truth for acquisition reports. A first payment
 *                        keeps a copy of the attribution as it stood then, so later visits can't rewrite it.
 *   metaEvents           the outbox for Meta's Conversions API: one row per business event, with its event id
 *                        fixed when the row is made and reused by every retry and by the browser copy.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { PRODUCTS, REVENUE_KINDS } from "./classify";

export const touchValidator = v.object({
  source: v.optional(v.string()),
  medium: v.optional(v.string()),
  campaign: v.optional(v.string()),
  campaignId: v.optional(v.string()),
  term: v.optional(v.string()),
  content: v.optional(v.string()),
  placement: v.optional(v.string()),
  fbclid: v.optional(v.string()),
  landing: v.optional(v.string()),
  at: v.number(),
});

export const META_EVENT_NAMES = ["CompleteRegistration", "InitiateCheckout", "StartTrial", "FirstApplicantReceived", "Subscribe", "Purchase", "PlanUpgraded"] as const;
export type MetaEventName = (typeof META_EVENT_NAMES)[number];

/**
 *   pending             waiting to be sent (or for its first try)
 *   sending             a send is in flight
 *   accepted            Meta answered events_received. Not proof of a match or of ad credit.
 *   retry               a send failed for a reason that may pass; tried again at nextAttemptAt
 *   failed              given up: refused by Meta, too old to send (7 days), or retries used up
 *   suppressed_consent  never sent: advertising wasn't allowed for this journey
 *   suppressed_duplicate never sent: the same business event already has a row
 *   held                not sent because delivery is off or not configured; sent once it's on, if still young enough
 */
export const META_STATUSES = ["pending", "sending", "accepted", "retry", "failed", "suppressed_consent", "suppressed_duplicate", "held"] as const;
export type MetaStatus = (typeof META_STATUSES)[number];

export const PRODUCT_VALIDATOR = literals(PRODUCTS);

export const acquisitionTables = {
  acquisitionJourneys: defineTable({
    companyId: v.id("companies"),
    first: v.optional(touchValidator),
    last: v.optional(touchValidator),
    /** The advertising choice carried with the record from the public site, and when it was made. */
    adsAllowed: v.boolean(),
    consentAt: v.optional(v.number()),
    /** Meta's browser cookies, kept only while adsAllowed. Cleared when it isn't. */
    fbp: v.optional(v.string()),
    fbc: v.optional(v.string()),
    /** The browser's user agent from the sign-up or checkout request itself, never from a webhook. */
    userAgent: v.optional(v.string()),
    registeredAt: v.optional(v.number()),
    /** The member who created the company: their email is the one Meta may receive (hashed). Invited members never are. */
    ownerMemberId: v.optional(v.id("members")),
    /**
     * The company was created before the owner's email was verified. CompleteRegistration waits until it is
     * (acquisition.confirmRegistration). Absent or false: nothing is waiting.
     */
    registrationAwaitingVerification: v.optional(v.boolean()),
    /** Autumn showed a card-required trial actually running. StartTrial was decided then, once. */
    trialActivatedAt: v.optional(v.number()),
    /** The first genuine application (lib/acquisition/applicants.ts). Once, so a later one is not another event. */
    firstApplicantAt: v.optional(v.number()),
    recruiterActivatedAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_company", ["companyId"]),

  revenueEvents: defineTable({
    companyId: v.id("companies"),
    env: v.union(v.literal("sandbox"), v.literal("production")),
    kind: literals(REVENUE_KINDS),
    product: PRODUCT_VALIDATOR,
    /** Stripe's invoice (payments) or charge (refunds), or the Autumn delivery (cancellations). */
    ref: v.string(),
    stripeEventId: v.optional(v.string()),
    amountCents: v.number(),
    /** amountCents without tax: what a purchase is reported as. */
    valueCents: v.number(),
    taxCents: v.number(),
    currency: v.string(),
    occurredAt: v.number(),
    reason: v.string(),
    /** first_payment only: attribution as it stood at payment. Never changed afterwards. */
    first: v.optional(touchValidator),
    last: v.optional(touchValidator),
    createdAt: v.number(),
  })
    .index("by_env_ref_kind", ["env", "ref", "kind"])
    .index("by_company", ["companyId", "occurredAt"])
    .index("by_env_kind_time", ["env", "kind", "occurredAt"]),

  metaEvents: defineTable({
    /** Fixed when the row is made: `<kind>_<opaque id>`. Shared with the browser copy, reused by every retry. */
    eventId: v.string(),
    eventName: literals(META_EVENT_NAMES),
    companyId: v.id("companies"),
    revenueEventId: v.optional(v.id("revenueEvents")),
    product: v.optional(PRODUCT_VALIDATOR),
    valueCents: v.optional(v.number()),
    currency: v.optional(v.string()),
    /** When the business event happened (seconds are derived from this). Never moved by a retry. */
    occurredAt: v.number(),
    /** Host role and path the event is said to have happened on, without any query string. */
    sourcePath: v.string(),
    status: literals(META_STATUSES),
    attempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    httpStatus: v.optional(v.number()),
    traceId: v.optional(v.string()),
    acceptedAt: v.optional(v.number()),
    /** Sent with Meta's test code (Test Events). */
    test: v.optional(v.boolean()),
    /** The browser was given this event's id to send its own copy (it may not have, if the Pixel wasn't allowed). */
    browserIdIssuedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_event_id", ["eventId"])
    .index("by_status_next", ["status", "nextAttemptAt"])
    .index("by_company", ["companyId", "createdAt"])
    .index("by_created", ["createdAt"]),
};
