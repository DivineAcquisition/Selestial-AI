/**
 * Founding Partner grants (convex/foundingPartners.ts): complimentary Operate, granted by Selestial staff to one named
 * person by a signed invitation. The super-admin record of every grant: who was invited, when the email went and whether
 * it was delivered, which company activated it, and when its months started and end.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { envValidator } from "../billing/schema";

export const GRANT_STATES = ["invited", "activating", "active", "ended", "converted", "revoked"] as const;
export type GrantState = (typeof GRANT_STATES)[number];

export const DELIVERY_STATES = ["queued", "sent", "delivered", "delayed", "bounced", "complained", "failed", "not_sent"] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

export const deliveryValidator = v.object({
  state: v.union(...DELIVERY_STATES.map((state) => v.literal(state))),
  at: v.number(),
  /** Which send this is: 1 for the first, 2 after a staff retry of one that never went. Part of the idempotency key. */
  sendNumber: v.number(),
  attempts: v.number(),
  /** The email service's id for the message, once it accepted it. Delivery reports are matched on it. */
  providerMessageId: v.optional(v.string()),
  /** Where the copy went (CC), as sent. */
  cc: v.array(v.string()),
  problem: v.optional(v.string()),
  checkedAt: v.optional(v.number()),
});

export const foundingPartnerTables = {
  foundingPartnerGrants: defineTable({
    offerId: v.string(),
    /** FOUNDING_PARTNER.version the invitation was made under. Its terms are kept for this grant whatever changes later. */
    offerVersion: v.string(),
    months: v.number(),
    /** The invited person's address, lower case. Only a signed-in person with this verified address can activate. */
    email: v.string(),
    contactName: v.string(),
    companyName: v.string(),
    cc: v.array(v.string()),
    /** Where replies to the invitation go: a Selestial person, so the invited person's answer reaches someone, not a no-reply box. */
    replyTo: v.optional(v.string()),
    /** Who signs the letter. */
    senderName: v.optional(v.string()),
    /** 128 random bits; the link carries it with an HMAC signature. The full token is never stored. */
    publicId: v.string(),
    state: v.union(...GRANT_STATES.map((state) => v.literal(state))),
    invitedAt: v.number(),
    invitedBy: v.id("staff"),
    delivery: deliveryValidator,
    /** Set when the Owner activates: the company the grant belongs to from then on. */
    companyId: v.optional(v.id("companies")),
    env: v.optional(envValidator),
    userId: v.optional(v.string()),
    intentId: v.optional(v.id("billingIntents")),
    activationRequestedAt: v.optional(v.number()),
    /** When Autumn first showed the complimentary plan active on the company: the months start here. */
    activatedAt: v.optional(v.number()),
    /** activatedAt plus the grant's months. At this moment the plan is ended; nothing is charged. */
    endsAt: v.optional(v.number()),
    reminderSentAt: v.optional(v.number()),
    endRequestedAt: v.optional(v.number()),
    endAttempts: v.optional(v.number()),
    endNextAt: v.optional(v.number()),
    endProblem: v.optional(v.string()),
    endedAt: v.optional(v.number()),
    endReason: v.optional(v.union(v.literal("expired"), v.literal("converted"), v.literal("plan_ended"))),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(v.id("staff")),
    revokeReason: v.optional(v.string()),
    /** What happened to this grant, oldest first: the staff audit trail (before activation there is no company log). */
    log: v.array(v.object({ at: v.number(), what: v.string(), by: v.optional(v.string()) })),
    updatedAt: v.number(),
  })
    .index("by_email", ["email"])
    .index("by_publicId", ["publicId"])
    .index("by_state", ["state"])
    .index("by_company", ["companyId"])
    .index("by_provider_message", ["delivery.providerMessageId"])
    .index("by_delivery", ["delivery.state", "delivery.at"]),
};
