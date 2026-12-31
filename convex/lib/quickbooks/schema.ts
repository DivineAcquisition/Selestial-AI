/**
 * The QuickBooks Online connection (convex/quickbooks.ts): one per company, its sealed tokens, and the
 * one-time states that protect the sign-in round trip.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const QUICKBOOKS_STATUS = ["connected", "needs_reconnect", "disconnected"] as const;

/** income: where sales go. deposit: where money received goes. tax: where collected sales tax waits. */
export const accountKindValidator = v.union(v.literal("income"), v.literal("deposit"), v.literal("tax"));
const accountValidator = v.object({ id: v.string(), name: v.string() });

export const quickbooksTables = {
  quickbooksConnections: defineTable({
    companyId: v.id("companies"),
    /** Intuit's id for the QuickBooks company (realmId). */
    realmId: v.string(),
    environment: v.union(v.literal("sandbox"), v.literal("production")),
    /** connected; needs_reconnect: Intuit ended the authorization; disconnected: the Owner (or Intuit) disconnected. */
    status: v.union(v.literal("connected"), v.literal("needs_reconnect"), v.literal("disconnected")),
    companyName: v.optional(v.string()),
    problem: v.optional(v.string()),
    connectedBy: v.id("members"),
    connectedAt: v.number(),
    lastRefreshAt: v.optional(v.number()),
    lastCheckedAt: v.optional(v.number()),
    /** When the refresh token stops working unless it is used before then. */
    refreshExpiresAt: v.optional(v.number()),
    disconnectedAt: v.optional(v.number()),
    /** The last error from QuickBooks, kept so it can be shown to the Owner and shared with Intuit support. */
    lastError: v.optional(
      v.object({
        at: v.number(),
        kind: v.string(),
        status: v.optional(v.number()),
        /** Intuit's request id (the intuit_tid response header). */
        intuitTid: v.optional(v.string()),
        message: v.string(),
      }),
    ),
    /** The company's own accounts in QuickBooks, as last read, for the Owner to choose from. */
    accounts: v.optional(v.object({ at: v.number(), rows: v.array(v.object({ id: v.string(), name: v.string(), kind: accountKindValidator })) })),
    /** Copying invoices, payments and refunds into QuickBooks (convex/quickbooksSync.ts). Absent until the Owner turns it on. */
    sync: v.optional(
      v.object({
        on: v.boolean(),
        /** Only invoices issued from here on are copied. What came before is the bookkeeper's. */
        from: v.number(),
        income: accountValidator,
        deposit: accountValidator,
        /** Where collected sales tax goes. Absent: an invoice with tax waits for the choice. */
        tax: v.optional(accountValidator),
        /** The two products made in QuickBooks for Selestial's lines. */
        itemId: v.optional(v.string()),
        taxItemId: v.optional(v.string()),
        /** Every invoice changed before this has been looked at. */
        cursor: v.number(),
        /** One run at a time. */
        leaseUntil: v.optional(v.number()),
        lastRunAt: v.optional(v.number()),
        turnedOnBy: v.id("members"),
        turnedOnAt: v.number(),
      }),
    ),
  })
    .index("by_company", ["companyId"])
    .index("by_realm", ["realmId"])
    .index("by_status", ["status"]),

  /**
   * What Selestial has written into a QuickBooks company: which record there is which record here. Kept by QuickBooks company,
   * not by connection, so disconnecting and connecting again never writes anything twice.
   */
  quickbooksRecords: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("quickbooksConnections"),
    realmId: v.string(),
    kind: v.union(v.literal("customer"), v.literal("invoice"), v.literal("payment"), v.literal("refund")),
    /** The id of the record here. */
    localId: v.string(),
    /** waiting: to be written, or written again. failed: QuickBooks refused it. by_hand: the bookkeeper has to record it. */
    state: v.union(v.literal("waiting"), v.literal("synced"), v.literal("failed"), v.literal("by_hand"), v.literal("voided")),
    remoteId: v.optional(v.string()),
    /** What was last written, so the same thing isn't written again. */
    fingerprint: v.optional(v.string()),
    /** When QuickBooks was asked to make it, while its answer isn't known: it is looked for before asking again. */
    askedAt: v.optional(v.number()),
    /** How many times QuickBooks refused to make it. */
    refusals: v.optional(v.number()),
    /** The invoice's own `updatedAt` this row has dealt with. */
    sourceAt: v.optional(v.number()),
    /** "INV-1042 · Dana Whitfield", for the Owner's list. */
    label: v.optional(v.string()),
    words: v.optional(v.string()),
    tries: v.number(),
    nextAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_realm_local", ["companyId", "realmId", "kind", "localId"])
    .index("by_connection_state", ["connectionId", "state", "nextAt"]),

  /** The sealed tokens for one connection, bound to its id. Never sent to a browser and never exported. */
  quickbooksCredentials: defineTable({
    companyId: v.id("companies"),
    connectionId: v.id("quickbooksConnections"),
    sealedRefreshToken: v.string(),
    sealedAccessToken: v.string(),
    accessExpiresAt: v.number(),
    updatedAt: v.number(),
  }).index("by_connection", ["connectionId"]),

  /** Intuit's discovery document, as last read, so a mutation can build the sign-in address without a network call. */
  quickbooksDiscovery: defineTable({
    environment: v.union(v.literal("sandbox"), v.literal("production")),
    authorization: v.string(),
    token: v.string(),
    revocation: v.string(),
    fetchedAt: v.number(),
  }).index("by_environment", ["environment"]),

  /** A sign-in in progress. Only the state's hash is kept; it is used once, within ten minutes. */
  quickbooksStates: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    stateHash: v.string(),
    returnOrigin: v.optional(v.string()),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    /**
     * Intuit's answer, waiting for the member who started to confirm it in the app. The callback has no session,
     * so it proves who STARTED, not whose browser came back: nothing is connected until the confirmation.
     * Tokens are sealed to this state row and are revoked at Intuit if nobody confirms them in time.
     */
    pending: v.optional(
      v.object({
        realmId: v.string(),
        environment: v.union(v.literal("sandbox"), v.literal("production")),
        sealedRefreshToken: v.string(),
        sealedAccessToken: v.string(),
        accessExpiresAt: v.number(),
        refreshExpiresAt: v.number(),
        until: v.number(),
      }),
    ),
    confirmHash: v.optional(v.string()),
  })
    .index("by_stateHash", ["stateHash"])
    .index("by_confirmHash", ["confirmHash"]),
};
