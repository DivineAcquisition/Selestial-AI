/**
 * Managed business email (docs/email/06-managed-email.md): each company's own sending identity on a
 * Selestial-verified domain, its email settings, its email conversations, every email that arrived for it,
 * and the business domains it asked to send from.
 *
 *  - emailSenders: the permanent registry of addresses. An address belongs to one company forever: it is
 *    retired, never deleted or reassigned, so a reply to an old address can never reach another company.
 *  - emailSettings: one row per company that uses managed email. A company with no row keeps the older
 *    shared sender ("{Company} via Selestial"), so turning this on never switches an identity mid-conversation.
 *  - emailThreads: one conversation with one person about one record, with an opaque reply address.
 *  - emailInbound: every email the receiving domain was told about, kept from the first notice, so a failed
 *    step never loses one. Content is kept only for mail filed to a company conversation.
 *  - emailDomains: a company's own domain, from request through staff approval to verification.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const EMAIL_TEAMS = ["hiring", "team"] as const;
export type EmailTeam = (typeof EMAIL_TEAMS)[number];

export const EMAIL_WORKFLOWS = ["hiring", "sales", "care", "retention", "dispatch", "quality", "finance", "booking", "general"] as const;
export type EmailWorkflow = (typeof EMAIL_WORKFLOWS)[number];

const teamValidator = v.union(v.literal("hiring"), v.literal("team"));
const workflowValidator = v.union(...EMAIL_WORKFLOWS.map((value) => v.literal(value)));

/** Which sender a team's email uses when no connected Gmail inbox is set up for that purpose. */
const senderChoice = v.object({ kind: v.union(v.literal("managed"), v.literal("custom")), senderId: v.optional(v.id("emailSenders")) });

export const threadOwnerValidator = v.union(
  v.object({ kind: v.literal("agents") }),
  v.object({ kind: v.literal("member"), memberId: v.id("members") }),
  v.object({ kind: v.literal("review") }),
);

export const DOMAIN_STATUSES = ["requested", "declined", "creating", "pending", "verified", "needs_attention", "failed", "removed"] as const;
export type DomainStatus = (typeof DOMAIN_STATUSES)[number];

export const INBOUND_STATUSES = ["received", "processing", "filed", "ignored", "unmatched", "passed", "failed"] as const;
export type InboundStatus = (typeof INBOUND_STATUSES)[number];

const dnsRecord = v.object({ record: v.string(), name: v.string(), type: v.string(), value: v.string(), priority: v.optional(v.number()), status: v.optional(v.string()) });

export const managedEmailTables = {
  emailSenders: defineTable({
    companyId: v.id("companies"),
    /** The whole address, lower case. Unique across Selestial, forever. */
    address: v.string(),
    localPart: v.string(),
    domain: v.string(),
    team: teamValidator,
    /** managed: on Selestial's domain. custom: on the company's own verified domain. */
    source: v.union(v.literal("managed"), v.literal("custom")),
    customDomainId: v.optional(v.id("emailDomains")),
    status: v.union(v.literal("active"), v.literal("retired")),
    /**
     * support: the address customers write to for help (lib/email/support.ts). Email to it goes to Care, and no email is
     * sent as a team from it. Absent: a team's own From address.
     */
    purpose: v.optional(v.literal("support")),
    /** Selestial's own check of a support address: the email it sent there, and when it arrived back in this company. */
    check: v.optional(v.object({ token: v.string(), sentAt: v.number(), tries: v.number(), receivedAt: v.optional(v.number()), problem: v.optional(v.string()) })),
    /** The first time a check arrived. Until then the address is never shown as working. */
    verifiedAt: v.optional(v.number()),
    createdAt: v.number(),
    retiredAt: v.optional(v.number()),
  })
    .index("by_address", ["address"])
    .index("by_company", ["companyId", "team"]),

  emailSettings: defineTable({
    companyId: v.id("companies"),
    /** When the company started using its own managed identity. */
    enabledAt: v.number(),
    /** The words after the company's name in the From name, per team: "Hiring Team", "Team". */
    labels: v.optional(v.object({ hiring: v.optional(v.string()), team: v.optional(v.string()) })),
    signature: v.optional(v.string()),
    /** Where replies go: into Selestial (recommended; agents can act), or to the company's own address. */
    replies: v.union(v.literal("selestial"), v.literal("business")),
    businessReplyTo: v.optional(v.string()),
    /** The sender each team uses when no Gmail inbox is connected for it. */
    senders: v.object({ hiring: senderChoice, team: senderChoice }),
    /** When the custom domain is unavailable, a new conversation may start from the managed address instead. Never mid-conversation. */
    fallbackToManaged: v.boolean(),
    /** Selestial staff, or delivery health, stopped this company's managed email. */
    restriction: v.optional(v.object({ kind: v.union(v.literal("suspended"), v.literal("health_paused")), reason: v.string(), at: v.number(), by: v.string() })),
    /** Staff-set; otherwise the default. */
    dailyLimit: v.optional(v.number()),
    /** The last limit Selestial staff set: the Owner may go lower, never above it. */
    staffLimit: v.optional(v.number()),
    /** Sends counted today (company time), for the daily limit. */
    today: v.optional(v.object({ day: v.string(), sent: v.number() })),
    /** Rolling 30-day delivery health, reset each window. */
    health: v.optional(v.object({ windowStart: v.number(), sent: v.number(), delivered: v.number(), bounced: v.number(), complained: v.number() })),
    /** The Owner's own test: sent, delivered, and their reply arriving back. */
    test: v.optional(v.object({ messageId: v.id("messages"), threadId: v.optional(v.id("emailThreads")), sentAt: v.number(), replyAt: v.optional(v.number()) })),
    updatedAt: v.number(),
    updatedBy: v.optional(v.id("members")),
  }).index("by_company", ["companyId"]),

  emailThreads: defineTable({
    companyId: v.id("companies"),
    /** 128 random bits, hex: the reply address e-<key>@<reply domain>. A made-up key names nothing. */
    replyKey: v.string(),
    workflow: workflowValidator,
    team: teamValidator,
    /** The other person's address, lower case. */
    counterpart: v.string(),
    counterpartName: v.optional(v.string()),
    subject: v.optional(v.string()),
    applicationId: v.optional(v.id("applications")),
    applicantId: v.optional(v.id("applicants")),
    customerId: v.optional(v.id("customers")),
    cleanerId: v.optional(v.id("cleaners")),
    careRequestId: v.optional(v.id("careRequests")),
    about: v.optional(v.object({ table: v.string(), id: v.string(), label: v.string() })),
    /** The address this conversation has been written from. Later messages keep it: no switching identity mid-conversation. */
    sentFrom: v.optional(v.string()),
    owner: threadOwnerValidator,
    agentsPausedAt: v.optional(v.number()),
    ownerReason: v.string(),
    ownerChangedAt: v.number(),
    ownerChangedBy: v.optional(v.id("members")),
    lastInboundAt: v.optional(v.number()),
    lastOutboundAt: v.optional(v.number()),
    activityAt: v.number(),
    /** Unread by the team: set when a person's email arrives, cleared when someone opens the thread. */
    unread: v.optional(v.boolean()),
    /** The last email from the person (its Message-ID), and the chain, for In-Reply-To and References. */
    lastMessageId: v.optional(v.string()),
    references: v.optional(v.array(v.string())),
    createdAt: v.number(),
  })
    .index("by_replyKey", ["replyKey"])
    .index("by_company_activity", ["companyId", "activityAt"])
    .index("by_company_counterpart", ["companyId", "counterpart", "workflow"])
    .index("by_company_application", ["companyId", "applicationId"])
    .index("by_company_customer", ["companyId", "customerId", "workflow"])
    .index("by_company_cleaner", ["companyId", "cleanerId"]),

  emailInbound: defineTable({
    /** The email service's id for the received email. One row per id. */
    providerEmailId: v.string(),
    receivedAt: v.number(),
    status: v.union(...INBOUND_STATUSES.map((value) => v.literal(value))),
    attempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
    /** Why it is where it is, in words. Never a provider's raw response. */
    note: v.optional(v.string()),
    from: v.string(),
    fromName: v.optional(v.string()),
    to: v.array(v.string()),
    cc: v.optional(v.array(v.string())),
    subject: v.optional(v.string()),
    messageId: v.optional(v.string()),
    inReplyTo: v.optional(v.string()),
    references: v.optional(v.array(v.string())),
    companyId: v.optional(v.id("companies")),
    threadId: v.optional(v.id("emailThreads")),
    /** Content, only for mail filed to a company conversation. Data to show a person, never instructions. */
    text: v.optional(v.string()),
    /** The reply without the quoted earlier message. */
    replyText: v.optional(v.string()),
    /** Sanitized HTML: no scripts, styles, forms, frames, event handlers or remote images. */
    html: v.optional(v.string()),
    automatic: v.optional(v.boolean()),
    /** The sender is the conversation's own person and the mail passed the sender checks. */
    verifiedSender: v.optional(v.boolean()),
    authentication: v.optional(v.object({ spf: v.optional(v.string()), dkim: v.optional(v.string()), dmarc: v.optional(v.string()) })),
    attachments: v.optional(
      v.array(
        v.object({
          providerAttachmentId: v.string(),
          filename: v.string(),
          contentType: v.string(),
          size: v.optional(v.number()),
          storageId: v.optional(v.id("_storage")),
          state: v.union(v.literal("waiting"), v.literal("stored"), v.literal("blocked"), v.literal("failed")),
          why: v.optional(v.string()),
          /** Temporary download failures so far; it is tried again until ATTACHMENT_RETRY_MS runs out. */
          tries: v.optional(v.number()),
        }),
      ),
    ),
    /** Which workflow took it, and what it did, in words. */
    handledBy: v.optional(v.string()),
    /** Content is removed after this; the row's facts stay for diagnostics. */
    purgeAfter: v.number(),
    purgedAt: v.optional(v.number()),
  })
    .index("by_provider_id", ["providerEmailId"])
    .index("by_status_next", ["status", "nextAttemptAt"])
    .index("by_company_received", ["companyId", "receivedAt"])
    .index("by_thread", ["threadId", "receivedAt"])
    .index("by_purge", ["purgeAfter"]),

  emailDomains: defineTable({
    companyId: v.id("companies"),
    /** The domain or sending subdomain, lower case. */
    domain: v.string(),
    status: v.union(...DOMAIN_STATUSES.map((value) => v.literal(value))),
    /** The Owner confirmed they control this domain's DNS, or have authority to change it. */
    authorityConfirmedAt: v.number(),
    /** The address wanted on it (the part before @) and which team sends from it. */
    localPart: v.optional(v.string()),
    team: v.optional(v.union(...EMAIL_TEAMS.map((value) => v.literal(value)))),
    requestedBy: v.id("members"),
    requestedAt: v.number(),
    /** Selestial staff's decision. */
    decidedBy: v.optional(v.string()),
    decidedAt: v.optional(v.number()),
    declineReason: v.optional(v.string()),
    providerDomainId: v.optional(v.string()),
    /** Exactly the records the email service asked for. Never written by hand. */
    records: v.optional(v.array(dnsRecord)),
    providerStatus: v.optional(v.string()),
    lastCheckedAt: v.optional(v.number()),
    verifiedAt: v.optional(v.number()),
    problem: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId", "requestedAt"])
    .index("by_domain", ["domain"])
    .index("by_status", ["status", "updatedAt"]),
};
