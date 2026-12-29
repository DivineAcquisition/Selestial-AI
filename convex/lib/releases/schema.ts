/**
 * HQ › Release notes (docs/releases/00-runbook.md): product news Selestial sends to the people who use it, about notes in
 * the public changelog. These tables hold drafts, approvals, private evidence and delivery. They are never the source of
 * the public changelog: that is convex/lib/docs/changelog.ts, changed only by a reviewed release.
 *
 *   releaseEditions     one email (or one publication alone): its exact words, who gets each part, and who approved it
 *   releaseDeliveries   one row for each address of an edition: the queue, the outcome, and what that address has had
 *   releaseSettings     whether product news may be sent at all, the usual times, and which notes are history
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { PLAN_FEATURES, type PlanFeature } from "../billing/catalog";
import { AGENT_IDS } from "../billing/publicCatalog";
import { DOC_AUDIENCES } from "../docs/model";
import { RELEASE_AREAS, RELEASE_CATEGORIES } from "../docs/releaseNotes";
import { roleValidator } from "../roles";
import { literals } from "../statuses";

/** announcement: on its own, once it is live. weekly and monthly: gathered, at their usual time. */
export const EDITION_KINDS = ["announcement", "weekly", "monthly"] as const;
export type EditionKind = (typeof EDITION_KINDS)[number];
export const editionKindValidator = literals(EDITION_KINDS);

/**
 * draft, needs_review: words can change. approved: waiting for the approved words to be live. scheduled: and for its time.
 * paused: a person, or a check that failed, stopped it. canceled, sent and failed are final.
 */
export const EDITION_STATUSES = ["draft", "needs_review", "approved", "scheduled", "sending", "sent", "paused", "canceled", "failed"] as const;
export type EditionStatus = (typeof EDITION_STATUSES)[number];

/** publish_only: this edition never sends. Its notes can still be offered in a digest, which needs an approval of its own. */
export const APPROVAL_MODES = ["publish_only", "send_when_live", "schedule"] as const;
export type ApprovalMode = (typeof APPROVAL_MODES)[number];
export const approvalModeValidator = literals(APPROVAL_MODES);

/** A service notice goes whether or not someone wants news, so it holds only what they have to act on (./content.ts). */
export const reachValidator = v.literal("affected");
export type Reach = "affected";

export const releaseAudienceValidator = literals(DOC_AUDIENCES);

export const entryValidator = v.object({
  id: v.string(),
  date: v.string(),
  audience: releaseAudienceValidator,
  title: v.string(),
  body: v.string(),
  links: v.array(v.object({ label: v.string(), href: v.string() })),
  category: v.optional(literals(RELEASE_CATEGORIES)),
  area: v.optional(literals(RELEASE_AREAS)),
  who: v.optional(v.string()),
  steps: v.optional(v.array(v.string())),
  major: v.optional(v.literal(true)),
});

/**
 * What makes a change matter to one company, read from its own records when the notice goes (./affected.ts).
 * instant_form_default_payment: it has a live form that books instantly and nobody chose what customers pay on it.
 */
export const CONDITIONS = ["instant_form_default_payment"] as const;
export type Condition = (typeof CONDITIONS)[number];

/** Who one note is for. Read against the company's plan and the person's role at the moment it goes. */
export const ruleValidator = v.object({
  /** Any one of these agents, on the company's plan now. Empty: whatever agents they have. */
  agents: v.array(literals(AGENT_IDS)),
  /** Only companies on a full plan: Recruiter on its own can view these records but not work them. */
  fullPlan: v.boolean(),
  /** Only companies whose plan has this feature, for something no one agent owns. */
  feature: v.optional(literals(Object.keys(PLAN_FEATURES) as [PlanFeature, PlanFeature, ...PlanFeature[]])),
  /** These roles only. Never empty. */
  roles: v.array(roleValidator),
  /** Only companies this is true of now. A service notice always has one. */
  condition: v.optional(v.literal(CONDITIONS[0])),
});

/** Why staff say a note is live, and since when. Private: never on the site, in an email or in an export. */
export const evidenceValidator = v.object({ availableOn: v.string(), note: v.string(), reference: v.optional(v.string()) });

export const itemValidator = v.object({ entry: entryValidator, rule: v.optional(ruleValidator), evidence: v.optional(evidenceValidator) });

export const DELIVERY_STATES = ["queued", "sending", "accepted", "delivered", "bounced", "complained", "failed", "unconfirmed", "skipped"] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];
/** The provider has it, or may have it: that address is never sent the same note again. */
export const HAD_STATES: readonly DeliveryState[] = ["sending", "accepted", "delivered", "bounced", "complained", "unconfirmed"];

export const releaseTables = {
  releaseEditions: defineTable({
    kind: editionKindValidator,
    audience: releaseAudienceValidator,
    /** Absent: product news, for people who turned it on. affected: a service notice, for the people whose account it changes. */
    reach: v.optional(reachValidator),
    /** One edition for each occasion, such as weekly:product:2027-01-08. Preparing it twice makes one. */
    key: v.string(),
    status: literals(EDITION_STATUSES),
    subject: v.string(),
    preheader: v.string(),
    /** One or two sentences above the notes. Shown only to someone who gets every note in the edition. */
    intro: v.string(),
    cta: v.optional(v.object({ label: v.string(), href: v.string() })),
    items: v.array(itemValidator),
    /** Goes up with every change. An approval names the revision it is for. */
    revision: v.number(),
    /** The time offered for a digest, and the time asked for by a schedule. */
    sendAt: v.optional(v.number()),
    /** The exact words, audience, links and time a person approved. Any change removes it. */
    approval: v.optional(
      v.object({
        by: v.id("staff"),
        at: v.number(),
        revision: v.number(),
        digest: v.string(),
        mode: approvalModeValidator,
        sendAt: v.optional(v.number()),
        timezone: v.string(),
        /** After this the approval is no longer good: the time was missed, or the notes never went live. */
        until: v.number(),
        eligible: v.number(),
        excluded: v.number(),
        audienceWords: v.string(),
      }),
    ),
    /** Whether the approved words are on the public page, from the page itself. Apart from the email's own status. */
    publication: v.object({ state: v.union(v.literal("not_checked"), v.literal("waiting"), v.literal("live"), v.literal("unreachable")), words: v.optional(v.string()), checkedAt: v.optional(v.number()), liveAt: v.optional(v.number()) }),
    /** Why it waits for a person, in words. */
    hold: v.optional(v.object({ at: v.number(), reason: v.string() })),
    pausedFrom: v.optional(v.union(v.literal("approved"), v.literal("scheduled"), v.literal("sending"))),
    /** How far the address list has been read. */
    listing: v.optional(v.object({ cursor: v.union(v.string(), v.null()), done: v.boolean() })),
    startedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
    /** Absent when it was prepared on schedule. */
    createdBy: v.optional(v.id("staff")),
    updatedBy: v.optional(v.id("staff")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_status", ["status", "updatedAt"])
    .index("by_created", ["createdAt"]),

  releaseDeliveries: defineTable({
    editionId: v.id("releaseEditions"),
    /** One address, lower case, whatever number of companies it belongs to. No company is named here. */
    address: v.string(),
    /** The notes this address got, or is getting. */
    entryIds: v.array(v.string()),
    state: literals(DELIVERY_STATES),
    /** Why it was skipped, or failed, in words that name nobody. */
    reason: v.optional(v.string()),
    attempts: v.number(),
    dueAt: v.number(),
    /** The same key goes with every try, so the provider sends one email however often it is asked. */
    idempotencyKey: v.string(),
    /** Exactly what was handed over, kept only while the outcome is open: a repeat must be the same message. */
    message: v.optional(v.object({ from: v.string(), replyTo: v.string(), subject: v.string(), html: v.string(), text: v.string(), headers: v.record(v.string(), v.string()) })),
    firstAt: v.optional(v.number()),
    sendingAt: v.optional(v.number()),
    provider: v.optional(v.string()),
    providerMessageId: v.optional(v.string()),
    reconciled: v.optional(v.boolean()),
    acceptedAt: v.optional(v.number()),
    deliveredAt: v.optional(v.number()),
    clickedAt: v.optional(v.number()),
    unsubscribedAt: v.optional(v.number()),
    complainedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_edition_address", ["editionId", "address"])
    .index("by_edition_state", ["editionId", "state"])
    .index("by_address", ["address", "createdAt"])
    .index("by_provider_message", ["provider", "providerMessageId"])
    .index("by_state_due", ["state", "dueAt"])
    .index("by_created", ["createdAt"]),

  releaseSettings: defineTable({
    key: v.literal("main"),
    /** Off until an admin turns it on, which the server allows only when everything it needs is in place. */
    sending: v.boolean(),
    /** Stops every product news email at once, in the middle of one if need be. */
    paused: v.optional(v.object({ by: v.id("staff"), at: v.number(), reason: v.string() })),
    timezone: v.string(),
    /** Minutes after midnight. weekday: 0 is Sunday. `prepare`: a draft is made for review two days ahead. */
    weekly: v.object({ prepare: v.boolean(), weekday: v.number(), minute: v.number() }),
    /** The first Monday of the month. */
    monthly: v.object({ prepare: v.boolean(), minute: v.number() }),
    /** The notes that were already public when this began. They are history: no digest ever gathers them. */
    history: v.array(v.string()),
    updatedBy: v.optional(v.id("staff")),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),
};
