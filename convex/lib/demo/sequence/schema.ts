/**
 * Selestial's own emails and appointment texts around a booked sales call (docs/sales/demo-follow-up.md).
 *
 * A chain is one person's booking, kept through every reschedule. Its steps are the messages planned for it, one row per
 * message that should ever exist (`effectKey`), and its attempts are what a provider was actually asked to do. Selestial's
 * own records: no company here, no company's balance, and never a cleaning company's customers, applicants or cleaners.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../../statuses";
import { demoTopicValidator } from "../schema";

export const STEP_KINDS = ["confirmation", "prep", "reminder_day", "join", "rescheduled", "canceled", "no_show", "recap", "check_in", "text_confirmation", "text_rescheduled", "text_canceled"] as const;
export type StepKind = (typeof STEP_KINDS)[number];
export const STEP_STATES = ["scheduled", "review", "sending", "sent", "delivered", "unconfirmed", "failed", "suppressed", "skipped", "canceled", "dry_run"] as const;
export type StepState = (typeof STEP_STATES)[number];

export const ownerValidator = v.union(v.literal("cal"), v.literal("selestial"), v.literal("none"));
const window = v.object({ startHour: v.number(), endHour: v.number() });

/** What Malik writes down after the call. The recap uses these words only; booking answers are never meeting notes. */
export const callNotesValidator = v.object({
  topic: v.string(),
  process: v.string(),
  obstacle: v.string(),
  recommendation: v.string(),
  nextStep: v.optional(v.string()),
  nextStepUrl: v.optional(v.string()),
  /** Something really sent or shown to them, which the one check-in may ask about. */
  sharedItem: v.optional(v.string()),
  detail: v.optional(v.string()),
});

export const observationValidator = v.object({
  kind: v.string(),
  /** The one sentence and question the note may use, from the approved list (research/observe.ts). */
  sentence: v.string(),
  question: v.string(),
  offer: v.string(),
  subject: v.string(),
});

export const sequenceTables = {
  demoChains: defineTable({
    rootUid: v.string(),
    currentUid: v.string(),
    /** The one person who booked. Other attendees are never written to and never named. */
    email: v.string(),
    name: v.optional(v.string()),
    timeZone: v.optional(v.string()),
    startTime: v.number(),
    endTime: v.number(),
    /** Which appointment time this is: 1, then one more for every move. Reminders belong to one occurrence. */
    occurrence: v.number(),
    occurrenceKey: v.string(),
    occurrenceAt: v.number(),
    bookedAt: v.number(),
    state: v.union(v.literal("upcoming"), v.literal("waiting"), v.literal("canceled"), v.literal("needs_outcome"), v.literal("attended"), v.literal("no_show"), v.literal("host_missed"), v.literal("closed")),
    /** The key in the founder emails' reply address, d-<key>@GROWTH_REPLY_DOMAIN. */
    replyKey: v.string(),
    /** Malik's own notes stop: the person answered, or staff paused them. Appointment emails go on. */
    /** An email with Malik copied bounced, and the report doesn’t say whose copy: the next ones go to the person alone. */
    copyOff: v.optional(v.boolean()),
    founderPaused: v.optional(v.object({ at: v.number(), reason: v.string(), by: v.optional(v.id("staff")) })),
    /** Everything waits, reminders included: they asked to cancel or move and nobody has done it in Cal.com yet. */
    hold: v.optional(v.object({ at: v.number(), reason: v.string() })),
    /** They had a call, or Malik's introduction, before this booking. */
    priorContact: v.optional(v.boolean()),
    /** Selestial's own people testing. Never counted. */
    test: v.boolean(),
    origin: v.union(v.literal("webhook"), v.literal("staff")),
    source: v.optional(v.string()),
    outcomeAt: v.optional(v.number()),
    outcomeBy: v.optional(v.id("staff")),
    notes: v.optional(callNotesValidator),
    notesAt: v.optional(v.number()),
    notesBy: v.optional(v.id("staff")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_root", ["rootUid"])
    .index("by_email", ["email", "startTime"])
    .index("by_reply_key", ["replyKey"])
    .index("by_state_end", ["state", "endTime"])
    .index("by_start", ["startTime"]),

  demoSteps: defineTable({
    chainId: v.id("demoChains"),
    kind: literals(STEP_KINDS),
    occurrence: v.number(),
    /** One row per message that may ever exist: `<chain>:<kind>` or `<chain>:<occurrence>:<kind>`. */
    effectKey: v.string(),
    sender: v.union(v.literal("selestial"), v.literal("malik")),
    /** Which way it went, or is planned to go. The 15-minute reminder decides between the two when it is sent. */
    channel: v.union(v.literal("email"), v.literal("sms")),
    dueAt: v.number(),
    state: literals(STEP_STATES),
    /** Why it was skipped, held or failed, in words for staff, and what to do about it. */
    reason: v.optional(v.string()),
    next: v.optional(v.string()),
    /** Words staff wrote or approved in place of the template. Used only while the answers it was written from stand. */
    draft: v.optional(
      v.object({
        subject: v.string(),
        body: v.string(),
        source: v.union(v.literal("staff"), v.literal("research")),
        basis: v.string(),
        at: v.number(),
        by: v.optional(v.id("staff")),
        approvedAt: v.optional(v.number()),
        /** Who approved it, or none when a rule did (research set to send approved sentences). */
        approvedBy: v.optional(v.id("staff")),
      }),
    ),
    /** Staff approved this step's sending itself (a recap; a second personal note). */
    approvedAt: v.optional(v.number()),
    approvedBy: v.optional(v.id("staff")),
    attempts: v.number(),
    /** A text failed for certain and the email took its place. At most once. */
    fallback: v.optional(v.boolean()),
    /** A send with no answer was asked about again under its own key. At most once. */
    reconciled: v.optional(v.boolean()),
    sendingAt: v.optional(v.number()),
    sentAt: v.optional(v.number()),
    deliveredAt: v.optional(v.number()),
    /** What was written, for the record: a dry run's words, or the sent message's. Join links are masked. */
    subject: v.optional(v.string()),
    body: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_effect", ["effectKey"])
    .index("by_chain", ["chainId", "dueAt"])
    .index("by_state_due", ["state", "dueAt"]),

  demoAttempts: defineTable({
    stepId: v.id("demoSteps"),
    chainId: v.id("demoChains"),
    channel: v.union(v.literal("email"), v.literal("sms")),
    idempotencyKey: v.string(),
    number: v.number(),
    /** Exactly what is sent, kept only until the send is settled so a retry is the same message. */
    message: v.optional(v.object({ to: v.string(), cc: v.optional(v.array(v.string())), from: v.string(), replyTo: v.optional(v.string()), subject: v.optional(v.string()), text: v.string(), html: v.optional(v.string()), profileId: v.optional(v.string()), headers: v.optional(v.record(v.string(), v.string())) })),
    destination: v.string(),
    /** Malik was copied, so a bounce may be his address and not theirs. */
    copied: v.optional(v.boolean()),
    state: v.union(v.literal("sending"), v.literal("accepted"), v.literal("sent"), v.literal("delivered"), v.literal("unconfirmed"), v.literal("failed")),
    provider: v.optional(v.string()),
    providerMessageId: v.optional(v.string()),
    segments: v.optional(v.number()),
    /** What the provider says it charged, in units of $0.0001. */
    providerCost: v.optional(v.number()),
    problem: v.optional(v.string()),
    at: v.number(),
    updatedAt: v.number(),
  })
    .index("by_step", ["stepId", "at"])
    .index("by_provider_message", ["provider", "providerMessageId"])
    .index("by_channel_at", ["channel", "at"]),

  demoReplies: defineTable({
    chainId: v.optional(v.id("demoChains")),
    /** More than one booking could be meant: staff say which. */
    candidates: v.optional(v.array(v.id("demoChains"))),
    channel: v.union(v.literal("email"), v.literal("sms")),
    kind: v.union(v.literal("reply"), v.literal("cancel_request"), v.literal("move_request"), v.literal("opt_out"), v.literal("unverified"), v.literal("unresolved")),
    from: v.string(),
    subject: v.optional(v.string()),
    body: v.string(),
    providerKey: v.string(),
    at: v.number(),
    handledAt: v.optional(v.number()),
    handledBy: v.optional(v.id("staff")),
  })
    .index("by_provider_key", ["providerKey"])
    .index("by_chain", ["chainId", "at"])
    .index("by_handled", ["handledAt", "at"]),

  /** Permission to text about one appointment, with what was agreed to and how. Every change is a new row or a mark on one. */
  demoSmsConsents: defineTable({
    chainId: v.id("demoChains"),
    email: v.string(),
    phone: v.string(),
    bookingUid: v.string(),
    source: v.union(v.literal("cal_form"), v.literal("confirmation_page")),
    wordingVersion: v.string(),
    wording: v.string(),
    at: v.number(),
    revokedAt: v.optional(v.number()),
    revokedWhy: v.optional(v.string()),
  })
    .index("by_chain", ["chainId", "at"])
    .index("by_phone", ["phone", "at"]),

  /** What needs a person. */
  demoTasks: defineTable({
    chainId: v.optional(v.id("demoChains")),
    key: v.string(),
    title: v.string(),
    detail: v.optional(v.string()),
    at: v.number(),
    /** Malik was emailed that something waits here (never what the person wrote). */
    alertedAt: v.optional(v.number()),
    doneAt: v.optional(v.number()),
    doneBy: v.optional(v.id("staff")),
  })
    .index("by_key", ["key"])
    .index("by_done", ["doneAt", "at"])
    .index("by_chain", ["chainId", "at"]),

  demoResearch: defineTable({
    chainId: v.id("demoChains"),
    state: v.union(v.literal("queued"), v.literal("running"), v.literal("matched"), v.literal("conflict"), v.literal("nothing"), v.literal("discarded")),
    company: v.optional(v.string()),
    domain: v.optional(v.string()),
    startedFrom: v.optional(v.union(v.literal("email_domain"), v.literal("staff_url"), v.literal("search"))),
    /** Set by staff, when the person gave them: the only place a search may name. */
    location: v.optional(v.string()),
    evidence: v.array(v.string()),
    candidates: v.array(v.object({ domain: v.string(), title: v.string(), why: v.string() })),
    facts: v.array(v.object({ kind: v.string(), url: v.string(), excerpt: v.string(), checkedAt: v.number() })),
    observation: v.optional(observationValidator),
    relevance: v.optional(v.string()),
    unanswered: v.optional(v.string()),
    scenario: v.optional(v.string()),
    /** Why the note went, or will go, with the booking answers only. */
    fallback: v.optional(v.string()),
    searches: v.number(),
    pages: v.number(),
    automatic: v.boolean(),
    at: v.number(),
    finishedAt: v.optional(v.number()),
    reviewedBy: v.optional(v.id("staff")),
  })
    .index("by_chain", ["chainId", "at"])
    .index("by_at", ["at"]),

  /** What a verified site said, for at most seven days. Business facts only, no person's. */
  demoResearchCache: defineTable({
    domain: v.string(),
    siteName: v.string(),
    facts: v.array(v.object({ kind: v.string(), url: v.string(), excerpt: v.string(), checkedAt: v.number() })),
    at: v.number(),
  })
    .index("by_domain", ["domain"])
    .index("by_at", ["at"]),

  demoSequenceSettings: defineTable({
    key: v.literal("main"),
    mode: v.union(v.literal("off"), v.literal("dry_run"), v.literal("live")),
    /** While `test`, only the internal test inbox and handset are ever sent to, in any mode. */
    audience: v.union(v.literal("test"), v.literal("everyone")),
    /** Only bookings Cal.com reports after this are followed up: turning it on never writes to people already booked. */
    activatedAt: v.optional(v.number()),
    /** Who sends each kind of appointment notice. One owner each: the other never sends it. */
    owners: v.object({ confirmation: ownerValidator, changes: ownerValidator, cancellation: ownerValidator, reminder_day: ownerValidator, join: ownerValidator }),
    founder: v.object({ prep: v.boolean(), no_show: v.boolean(), recap: v.boolean(), check_in: v.boolean() }),
    /** Every prep note waits for a person's approval, not only the unclear ones. */
    prepReview: v.boolean(),
    hiringVersion: v.union(v.literal("preferred"), v.literal("tools"), v.literal("role")),
    timing: v.object({ prepDelayMinutes: v.number(), prepMinRemainingMinutes: v.number(), dayReminderMinNoticeHours: v.number(), joinLeadMinutes: v.number(), joinMinNoticeMinutes: v.number(), spacingHours: v.number(), checkInBusinessDays: v.number(), founderWindow: window, smsWindow: window }),
    video: v.object({ url: v.optional(v.string()), checkedAt: v.optional(v.number()), problem: v.optional(v.string()), enabled: v.boolean() }),
    /** A person saw a real reply to a founder email arrive here. */
    repliesVerifiedAt: v.optional(v.number()),
    repliesVerifiedBy: v.optional(v.id("staff")),
    research: v.object({ mode: v.union(v.literal("off"), v.literal("review"), v.literal("approved_sentences")), monthlyLookups: v.number(), monthlySearches: v.number() }),
    sms: v.object({
      join: v.boolean(),
      confirmation: v.boolean(),
      changes: v.boolean(),
      /** The registered use case allows the meeting link in the text. Otherwise it points at the calendar invite. */
      linksAllowed: v.boolean(),
      inviteVerified: v.boolean(),
      monthlyTexts: v.number(),
      useCaseConfirmedAt: v.optional(v.number()),
      useCaseConfirmedBy: v.optional(v.id("staff")),
      check: v.optional(v.object({ at: v.number(), from: v.string(), profileId: v.string(), items: v.array(v.object({ id: v.string(), ok: v.boolean(), words: v.string() })) })),
    }),
    updatedAt: v.number(),
    updatedBy: v.optional(v.id("staff")),
  }).index("by_key", ["key"]),

  demoAudit: defineTable({
    chainId: v.optional(v.id("demoChains")),
    kind: v.string(),
    words: v.string(),
    staffId: v.optional(v.id("staff")),
    at: v.number(),
  })
    .index("by_chain", ["chainId", "at"])
    .index("by_at", ["at"]),
};

export { demoTopicValidator };
