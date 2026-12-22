/**
 * Demo bookings made through Selestial's calendar, Cal.com or GoHighLevel (convex/demoBookings.ts), and the booked-demo
 * introductory Recruiter offer (convex/recruiterOffer.ts). docs/sales/demo-confirmed.md has the design.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { envValidator } from "../billing/schema";
import { touchValidator } from "../acquisition/schema";
import { literals } from "../statuses";
import { DEMO_FOCUS } from "./booking";

export const demoFocusValidator = literals(DEMO_FOCUS);

/** Whose word an answer is: the booking form, the confirmation page, or a staff correction (convex/lib/demo/answers.ts). */
export const answerSourceValidator = v.union(v.literal("booking"), v.literal("page"), v.literal("staff"));
const answerValidator = v.object({ value: v.string(), source: answerSourceValidator, at: v.number() });
export const demoTopicValidator = v.union(v.literal("commercial"), v.literal("quality"));

export const fitValidator = v.object({
  version: v.string(),
  complete: v.boolean(),
  answers: v.object({ time_drain: v.optional(v.string()), team_size: v.optional(v.string()), current_system: v.optional(v.string()) }),
  score: v.optional(v.number()),
  tier: v.optional(v.union(v.literal("strong"), v.literal("potential"), v.literal("focused"))),
  missing: v.optional(v.array(v.string())),
  flags: v.array(v.string()),
  at: v.number(),
});

export const demoTables = {
  /**
   * One Cal.com booking, as Cal.com's signed webhook reported it. A row the browser announced (the embed's
   * "booking successful" event) and the webhook hasn't confirmed yet is `pending` and shows no details. A
   * reschedule is a new booking: the old row becomes `rescheduled` and points at the new one.
   */
  demoBookings: defineTable({
    uid: v.string(),
    status: v.union(v.literal("pending"), v.literal("requested"), v.literal("accepted"), v.literal("cancelled"), v.literal("rescheduled")),
    title: v.optional(v.string()),
    startTime: v.optional(v.number()),
    endTime: v.optional(v.number()),
    /** The attendee's time zone as Cal.com recorded it, else the host's. */
    timeZone: v.optional(v.string()),
    hostName: v.optional(v.string()),
    /** Where the meeting is, in words ("Google Meet", a phone number, an address). */
    location: v.optional(v.string()),
    /** A join link, only when Cal.com gave an http(s) one. */
    meetingUrl: v.optional(v.string()),
    /** For Selestial's team only: never shown on the public page, never sent to analytics. */
    attendeeName: v.optional(v.string()),
    attendeeEmail: v.optional(v.string()),
    rescheduledTo: v.optional(v.string()),
    /** GoHighLevel only: the appointment this contact's row stands for now (convex/lib/demo/ghl.ts). */
    appointmentId: v.optional(v.string()),
    rescheduledFrom: v.optional(v.string()),
    /** "What would you most like Selestial to help with?" One answer per booking chain, changeable. */
    focus: v.optional(demoFocusValidator),
    focusSource: v.optional(answerSourceValidator),
    focusAt: v.optional(v.number()),
    /**
     * The booking form's other answers, cleaned (convex/lib/demo/answers.ts). Staff and the follow-up emails only: never
     * on the public page, in an address, in analytics or in a log. `interest` is their own words; `focus` above is what
     * they mean. `phoneRef` is a one-way reference, to compare with a number given later for texts; the number itself
     * is not kept here.
     */
    prep: v.optional(
      v.object({
        company: v.optional(answerValidator),
        teamSize: v.optional(answerValidator),
        tools: v.optional(answerValidator),
        interest: v.optional(answerValidator),
        topic: v.optional(demoTopicValidator),
        conflicts: v.optional(v.array(v.string())),
        phoneRef: v.optional(v.string()),
      }),
    ),
    /** Cal.com's event type and host for this booking (convex/lib/demo/sequence/settings.ts, `notASalesCall`). */
    eventTypeId: v.optional(v.number()),
    organizerId: v.optional(v.number()),
    organizerUsername: v.optional(v.string()),
    /** When Cal.com says the newest applied delivery happened. An older one arriving late never replaces newer facts. */
    lastEventAt: v.optional(v.number()),
    /** Why the person wasn't there, when staff know. `attended: false` alone never says whose absence it was. */
    absence: v.optional(v.union(v.literal("attendee"), v.literal("host"), v.literal("unknown"))),
    /** The company the booking was linked to by its Owner, through the confirmation page's handoff. */
    companyId: v.optional(v.id("companies")),
    linkedBy: v.optional(v.string()),
    linkedAt: v.optional(v.number()),
    /** Set by Selestial staff who ran the call: the only source of "attended". */
    attended: v.optional(v.boolean()),
    attendedBy: v.optional(v.id("staff")),
    attendedAt: v.optional(v.number()),
    attribution: v.optional(v.object({ source: v.optional(v.string()), medium: v.optional(v.string()), campaign: v.optional(v.string()) })),
    /**
     * The visitor's first and latest campaign visits (src/lib/attribution, the selestial_attr cookie) as the
     * confirmation page's request carried them: Meta's campaign, ad set and ad ids and the placement included.
     */
    touches: v.optional(v.object({ first: v.optional(touchValidator), last: v.optional(touchValidator) })),
    /**
     * The advertising choice the confirmation page's request carried, and Meta's browser facts kept only under
     * it (convex/lib/demo/schedule.ts). The server copy of Meta's "Schedule" is sent only when adsAllowed.
     */
    meta: v.optional(v.object({ adsAllowed: v.boolean(), consentAt: v.optional(v.number()), fbp: v.optional(v.string()), fbc: v.optional(v.string()), userAgent: v.optional(v.string()) })),
    /** Which calendar took the booking. Older rows have none: a `ghl_` uid is GoHighLevel, any other Cal.com. */
    provider: v.optional(v.union(v.literal("cal"), v.literal("ghl"), v.literal("iclosed"))),
    /**
     * The /ai-team booking questions and Selestial's internal fit score (convex/lib/demo/fit.ts). Stable answer
     * ids and the scoring version; `complete: false` (with `missing`) when an answer didn't arrive, never a zero.
     * Staff only: never shown to the prospect, never used to refuse or redirect a booking.
     */
    fit: v.optional(fitValidator),
    /** Webhook deliveries already applied, so a repeat changes nothing. */
    events: v.array(v.string()),
    firstSeenAt: v.number(),
    verifiedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_uid", ["uid"])
    .index("by_company", ["companyId"])
    .index("by_attendee_email", ["attendeeEmail"])
    .index("by_first_seen", ["firstSeenAt"]),

  /**
   * The shared secret GoHighLevel's workflow sends to /webhooks/ghl (convex/lib/demo/ghl.ts), stored only as a
   * hash. The newest row without `retiredAt` is current. Rotating sets the old one's `retiredAt` an hour ahead
   * (it keeps working until then, unless an admin ends it at once); rows are kept as the record of who
   * created which secret when.
   */
  ghlWebhookSecrets: defineTable({
    hash: v.string(),
    /** The secret's last four characters, to tell which one GHL holds. */
    hint: v.string(),
    createdAt: v.number(),
    createdBy: v.id("staff"),
    retiredAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_hash", ["hash"])
    .index("by_created", ["createdAt"]),

  /**
   * Opaque keys to a booking, stored only as hashes. `confirm`: the confirmation page's link (kept in the URL
   * fragment, so it never reaches a server log, a referrer or analytics). `handoff`: a short-lived key that
   * carries the booking through sign-up into /app/recruiter-start.
   */
  demoBookingKeys: defineTable({
    hash: v.string(),
    kind: v.union(v.literal("confirm"), v.literal("handoff")),
    /** The booking the key was issued for. Reschedules are followed from here to the current booking. */
    uid: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  }).index("by_hash", ["hash"]),

  /**
   * The booked-demo introductory Recruiter price, one row per company that ever reserved or held it, kept after
   * cancellation so the introductory month is redeemed once. Like earlyOffers: `reserved` while its checkout
   * is open, `claimed` once Autumn's record shows "recruiter_intro" active (the first payment succeeded),
   * `ended` once it moved to $49 or was cancelled, `released` if the checkout failed or was abandoned.
   */
  recruiterIntros: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    state: v.union(v.literal("reserved"), v.literal("claimed"), v.literal("ended"), v.literal("released")),
    bookingUid: v.optional(v.string()),
    intentId: v.optional(v.id("billingIntents")),
    offerVersion: v.string(),
    reservedAt: v.number(),
    reservedUntil: v.number(),
    claimedAt: v.optional(v.number()),
    /** The move to "recruiter" ($49) at the end of the first paid period: asked of Autumn, then seen on its record. */
    switchRequestedAt: v.optional(v.number()),
    switchConfirmedAt: v.optional(v.number()),
    switchAttempts: v.optional(v.number()),
    switchNextAt: v.optional(v.number()),
    switchProblem: v.optional(v.string()),
    endedAt: v.optional(v.number()),
    endReason: v.optional(v.union(v.literal("moved_to_full_price"), v.literal("cancelled"))),
    releasedAt: v.optional(v.number()),
    releaseReason: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_company_env", ["companyId", "env"])
    .index("by_env_state", ["env", "state"]),
};
