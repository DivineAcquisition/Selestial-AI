/**
 * Developer access: the invite-only Selestial API and its outbound webhooks (docs/developer/00-architecture.md).
 *
 * Nothing here holds a credential in the clear. An API key is kept as the SHA-256 hash of its secret, shown to
 * the Owner once; a webhook signing secret is sealed with MAILBOX_TOKEN_KEY (convex/lib/recruiter/secrets.ts),
 * bound to its endpoint, and also shown once. The request log keeps no request body, header or credential.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { EVENT_TYPES, KEY_MODES, SCOPES } from "./contract";

export const scopeValidator = literals(SCOPES);
export const modeValidator = literals(KEY_MODES);
export const eventTypeValidator = literals(EVENT_TYPES);

export const ACCESS_STATUSES = ["requested", "granted", "declined", "suspended", "revoked"] as const;
export type AccessStatus = (typeof ACCESS_STATUSES)[number];

/** Who did something to developer access: the company's Owner, or Selestial staff (named only to staff). */
const changedByValidator = v.union(
  v.object({ kind: v.literal("member"), memberId: v.id("members") }),
  v.object({ kind: v.literal("staff"), staffId: v.id("staff") }),
  v.object({ kind: v.literal("system") }),
);
export type ChangedBy = typeof changedByValidator.type;

export const developerTables = {
  /**
   * Whether a company may use the API at all: Selestial invites each company (staff grant it, usually after the
   * Owner asks). One row per company. Suspending or revoking it stops every connection, key and webhook at once.
   */
  developerAccess: defineTable({
    companyId: v.id("companies"),
    status: literals(ACCESS_STATUSES),
    /** The Owner's request, as they wrote it. */
    request: v.optional(
      v.object({
        by: v.id("members"),
        at: v.number(),
        useCase: v.string(),
        kind: v.union(v.literal("own"), v.literal("partner"), v.literal("both")),
        partnerName: v.optional(v.string()),
        /** The Help & Support request it opened, so both sides can follow the conversation there. */
        supportRequestId: v.optional(v.id("supportRequests")),
      }),
    ),
    /** Staff's most recent decision, and why (shown to the Owner, so written for them). */
    decidedAt: v.optional(v.number()),
    reason: v.optional(v.string()),
    /** Per-company request limits set by staff; anything not set uses DEFAULT_LIMITS (contract.ts). */
    limits: v.optional(
      v.object({
        requestsPerMinute: v.optional(v.number()),
        writesPerMinute: v.optional(v.number()),
        liveWritesPerDay: v.optional(v.number()),
        testWritesPerDay: v.optional(v.number()),
      }),
    ),
    /** Every change, newest last (at most 50). */
    history: v.array(v.object({ status: literals(ACCESS_STATUSES), at: v.number(), by: changedByValidator, reason: v.optional(v.string()) })),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId"])
    .index("by_status_updated", ["status", "updatedAt"]),

  /**
   * An agency or software company Selestial has approved to connect companies through the API. Staff create
   * them; an Owner connects one by entering its partner code, and authorizes each company on its own. The code
   * names the partner and grants nothing.
   */
  integrationPartners: defineTable({
    name: v.string(),
    /** P- and six letters and digits. Shown to Owners so they can connect the partner. */
    code: v.string(),
    website: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("suspended")),
    statusReason: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.id("staff"),
    history: v.array(v.object({ status: v.union(v.literal("active"), v.literal("suspended")), at: v.number(), by: v.id("staff"), reason: v.optional(v.string()) })),
  })
    .index("by_code", ["code"])
    .index("by_status", ["status"]),

  /**
   * What one integration may do for one company, as the Owner authorized it: the company's own website or
   * software ("direct"), or an approved partner ("partner"). Keys and webhook endpoints hang off a connection,
   * and records the API creates belong to the connection that sent them.
   */
  integrationConnections: defineTable({
    companyId: v.id("companies"),
    kind: v.union(v.literal("direct"), v.literal("partner")),
    partnerId: v.optional(v.id("integrationPartners")),
    name: v.string(),
    scopes: v.array(scopeValidator),
    status: v.union(v.literal("active"), v.literal("revoked")),
    authorizedBy: v.id("members"),
    authorizedAt: v.number(),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(changedByValidator),
    revokeReason: v.optional(v.string()),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_company", ["companyId"])
    .index("by_partner", ["partnerId"]),

  /** A credential for one connection. Only the hash of the secret is kept. */
  apiKeys: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("integrationConnections"),
    mode: modeValidator,
    /** The public part of the key (12 letters and digits): safe to show and log. */
    keyId: v.string(),
    /** SHA-256 of the secret, hex. */
    secretHash: v.string(),
    last4: v.string(),
    label: v.string(),
    scopes: v.array(scopeValidator),
    createdBy: v.id("members"),
    createdAt: v.number(),
    expiresAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(changedByValidator),
    revokeReason: v.optional(v.string()),
    /** Rotation: the key this one replaced, and the key that replaced this one. */
    rotatedFrom: v.optional(v.id("apiKeys")),
    replacedBy: v.optional(v.id("apiKeys")),
  })
    .index("by_keyId", ["keyId"])
    .index("by_connection", ["connectionId"])
    .index("by_company", ["companyId"]),

  /**
   * A record the API accepted, by the id the API shows (inq_…, app_…). Live records point at the inquiry or
   * application they became; test records point at nothing and are never contacted or worked.
   */
  apiRecords: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("integrationConnections"),
    mode: modeValidator,
    type: v.union(v.literal("inquiry"), v.literal("application")),
    publicId: v.string(),
    externalId: v.optional(v.string()),
    opportunityId: v.optional(v.id("salesOpportunities")),
    applicationId: v.optional(v.id("applications")),
    roleId: v.optional(v.string()),
    /**
     * The status the API last reported. `statusAt` orders the half-hourly sweep (a check that finds no change moves it
     * to the back of the line), so when the status really changed is kept in `changedAt`; missing on older rows until
     * their next check or change.
     */
    status: v.string(),
    statusAt: v.number(),
    changedAt: v.optional(v.number()),
    /** Still able to change status: swept now and then in case a change raised no event. */
    open: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_publicId", ["publicId"])
    .index("by_connection_type_created", ["connectionId", "mode", "type", "createdAt"])
    .index("by_connection_type_external", ["connectionId", "mode", "type", "externalId"])
    .index("by_opportunity", ["opportunityId"])
    .index("by_application", ["applicationId"])
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_open_status", ["open", "statusAt"]),

  /** The answer given to a POST, kept for 24 hours under its Idempotency-Key so a retry gets the same answer. */
  apiIdempotency: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("integrationConnections"),
    mode: modeValidator,
    key: v.string(),
    requestHash: v.string(),
    status: v.number(),
    body: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_connection_key", ["connectionId", "mode", "key"])
    .index("by_expires", ["expiresAt"])
    .index("by_company", ["companyId"]),

  /** One row per request a key made: what, when and the outcome. Never a body, header or credential. Kept 30 days. */
  apiRequests: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("integrationConnections"),
    apiKeyId: v.id("apiKeys"),
    mode: modeValidator,
    requestId: v.string(),
    method: v.string(),
    /** The route's template ("/v1/inquiries/{id}"), never the address with ids or query. */
    route: v.string(),
    operation: v.optional(v.string()),
    status: v.number(),
    code: v.optional(v.string()),
    /** The record it created or read, by its API id. */
    recordId: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_company_at", ["companyId", "at"])
    .index("by_connection_at", ["connectionId", "at"])
    .index("by_at", ["at"]),

  /** Where a connection's events are sent. The signing secret is sealed; the previous one works for 24 hours after a rotation. */
  webhookEndpoints: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("integrationConnections"),
    url: v.string(),
    description: v.optional(v.string()),
    events: v.array(eventTypeValidator),
    mode: modeValidator,
    status: v.union(v.literal("enabled"), v.literal("disabled")),
    disabledReason: v.optional(v.union(v.literal("owner"), v.literal("failures"), v.literal("staff"))),
    disabledAt: v.optional(v.number()),
    sealedSecret: v.string(),
    secretLast4: v.string(),
    previousSealedSecret: v.optional(v.string()),
    previousSecretUntil: v.optional(v.number()),
    createdBy: v.id("members"),
    createdAt: v.number(),
    failedInRow: v.number(),
    lastSuccessAt: v.optional(v.number()),
    lastFailureAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
  })
    .index("by_company", ["companyId"])
    .index("by_connection", ["connectionId"]),

  /** One thing that happened, as its webhook payload. The exact bytes are kept, so a re-delivery is the same event. */
  webhookEvents: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("integrationConnections"),
    mode: modeValidator,
    publicId: v.string(),
    type: v.string(),
    recordId: v.optional(v.id("apiRecords")),
    payload: v.string(),
    occurredAt: v.number(),
  })
    .index("by_publicId", ["publicId"])
    .index("by_company_occurred", ["companyId", "occurredAt"])
    .index("by_occurred", ["occurredAt"]),

  /** Sending one event to one endpoint: each attempt, its answer, and when the next one is due. */
  webhookDeliveries: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("integrationConnections"),
    endpointId: v.id("webhookEndpoints"),
    eventId: v.id("webhookEvents"),
    status: v.union(v.literal("pending"), v.literal("delivered"), v.literal("failed"), v.literal("cancelled")),
    attempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
    lastAttemptAt: v.optional(v.number()),
    /** The receiver's HTTP status, or a short reason code ("timeout", "redirect", "unsafe_destination"). Never its body. */
    lastResult: v.optional(v.string()),
    log: v.array(v.object({ at: v.number(), result: v.string(), ms: v.number() })),
    /** A person asked for this delivery: a re-delivery or a test event. */
    manual: v.optional(v.union(v.literal("replay"), v.literal("test"))),
    replayOf: v.optional(v.id("webhookDeliveries")),
    cancelledReason: v.optional(v.string()),
    createdAt: v.number(),
    deliveredAt: v.optional(v.number()),
  })
    .index("by_endpoint_created", ["endpointId", "createdAt"])
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_event", ["eventId"])
    .index("by_status_next", ["status", "nextAttemptAt"])
    .index("by_created", ["createdAt"]),
};
