import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

/** Where a company's team accounts live. All speak SAML; the names decide which steps the Owner is shown. */
export const SSO_PROVIDERS = ["google", "microsoft", "okta", "other"] as const;
export type SsoProvider = (typeof SSO_PROVIDERS)[number];
export const ssoProviderValidator = literals(SSO_PROVIDERS);

/** What is being asked of an outside service right now. One at a time; the page says so and a sweep finds one that died. */
export const SSO_JOBS = ["prove", "connect", "identity", "test", "result", "on", "off", "remove", "look"] as const;
export type SsoJob = (typeof SSO_JOBS)[number];

export const ssoTables = {
  /**
   * A company's single sign-on (docs/foundation/11-single-sign-on.md): one per company, for one email domain. The sign-in
   * service holds the connection itself; this keeps what the Owner proved, what was tested, and whether it is on.
   */
  ssoConnections: defineTable({
    companyId: v.id("companies"),
    domain: v.string(),
    /** What the domain's DNS must say before anything is made for it: whoever holds a domain's sign-in can be anyone on it. */
    token: v.string(),
    provedAt: v.optional(v.number()),
    provider: v.optional(ssoProviderValidator),
    /** The sign-in service's own id for the connection. Made switched off, once the domain is proved. */
    remoteId: v.optional(v.string()),
    /** What the Owner copies into their identity provider. */
    acsUrl: v.optional(v.string()),
    entityId: v.optional(v.string()),
    /** The identity provider's side is in, and until when its certificate is good. */
    identityAt: v.optional(v.number()),
    certificateEndsAt: v.optional(v.number()),
    /** When the Owner was last told the certificate is ending, so each warning goes once. */
    warnedFor: v.optional(v.number()),
    /** A test sign-in: its short-lived address, and the last one that worked. A changed provider needs a new one. */
    testUrl: v.optional(v.string()),
    testAskedAt: v.optional(v.number()),
    testedAt: v.optional(v.number()),
    testedAs: v.optional(v.string()),
    /** While on, everyone with an address on the domain signs in through the company's identity provider and no other way. */
    onAt: v.optional(v.number()),
    /** Who can still get in with a code by email if that provider stops working: the Owner, when their address is on the domain. */
    keeperUserId: v.optional(v.string()),
    /** `by` is whoever pressed the button, for the record of who turned it on or off. */
    job: v.optional(v.object({ kind: literals(SSO_JOBS), at: v.number(), by: v.optional(v.id("members")) })),
    problem: v.optional(v.string()),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId"])
    .index("by_domain", ["domain"])
    .index("by_job", ["job.at"])
    .index("by_certificate", ["certificateEndsAt"]),
};
