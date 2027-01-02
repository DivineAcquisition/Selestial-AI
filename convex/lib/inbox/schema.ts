/**
 * The Inbox's own records (docs/inbox/00-architecture.md). The conversation itself, its texts and who answers it are
 * in lib/quo/schema.ts (`smsConversations`, `smsInbound`) and `messages`; these tables hold what a team adds around
 * a conversation: internal notes, who is looking at it, what each person has read, saved replies, the pictures
 * carried by texts, and the AI help a person asked for while writing.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";

/** What a person can ask the Inbox's AI help for while writing. */
export const ASSIST_KINDS = ["suggest", "shorter", "friendlier", "spanish", "summary"] as const;
export type AssistKind = (typeof ASSIST_KINDS)[number];

export const ASSIST_STATES = ["running", "done", "failed", "unavailable"] as const;

/** A picture carried by a text. `fetching`: on its way from the provider. `refused`: not kept, with the reason. */
export const MEDIA_STATES = ["fetching", "stored", "refused", "failed"] as const;

export const inboxTables = {
  /** A note the team writes in a conversation. Never texted, never shown to the customer. */
  inboxNotes: defineTable({
    companyId: v.id("companies"),
    conversationId: v.id("smsConversations"),
    authorId: v.id("members"),
    body: v.string(),
    /** The teammates it names with @, each told once. */
    mentions: v.array(v.id("members")),
    createdAt: v.number(),
  })
    .index("by_conversation", ["conversationId", "createdAt"])
    .index("by_company", ["companyId", "createdAt"]),

  /** Who has a conversation open right now, and whether they are writing. A row older than a minute means nobody. */
  inboxPresence: defineTable({
    companyId: v.id("companies"),
    conversationId: v.id("smsConversations"),
    memberId: v.id("members"),
    typing: v.boolean(),
    at: v.number(),
  })
    .index("by_conversation", ["conversationId", "at"])
    .index("by_member_conversation", ["memberId", "conversationId"])
    .index("by_company", ["companyId", "at"]),

  /** How far each person has read each conversation, so the Inbox can say what is new to them. */
  inboxReads: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    conversationId: v.id("smsConversations"),
    readAt: v.number(),
  })
    .index("by_member_conversation", ["memberId", "conversationId"])
    .index("by_company_member", ["companyId", "memberId"]),

  /** Words the team texts often. `{first}` and `{company}` are filled in for each conversation. */
  inboxSavedReplies: defineTable({
    companyId: v.id("companies"),
    title: v.string(),
    body: v.string(),
    createdBy: v.id("members"),
    updatedAt: v.number(),
    archivedAt: v.optional(v.number()),
  }).index("by_company", ["companyId", "updatedAt"]),

  /**
   * A picture carried by a text: one a customer sent (kept from the provider's copy, which expires), or one a person
   * sends from the Inbox. Kept as long as its conversation, and deleted with it by the company's erasure and deletion.
   */
  inboxMedia: defineTable({
    companyId: v.id("companies"),
    conversationId: v.id("smsConversations"),
    direction: v.union(v.literal("in"), v.literal("out")),
    inboundId: v.optional(v.id("smsInbound")),
    messageId: v.optional(v.id("messages")),
    storageId: v.optional(v.id("_storage")),
    /** Where the provider holds it until it is fetched. Cleared once fetched. */
    sourceUrl: v.optional(v.string()),
    contentType: v.string(),
    size: v.optional(v.number()),
    state: literals(MEDIA_STATES),
    reason: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_conversation", ["conversationId", "at"])
    .index("by_company", ["companyId", "at"])
    .index("by_storage", ["storageId"])
    .index("by_message", ["messageId"])
    .index("by_inbound", ["inboundId"])
    .index("by_state_at", ["state", "at"]),

  /** AI help a person asked for in a conversation: a reply suggestion, a rewrite of their draft, or a summary. */
  inboxAssists: defineTable({
    companyId: v.id("companies"),
    conversationId: v.id("smsConversations"),
    memberId: v.id("members"),
    kind: literals(ASSIST_KINDS),
    /** The person's own draft, for a rewrite. */
    draft: v.optional(v.string()),
    state: literals(ASSIST_STATES),
    text: v.optional(v.string()),
    problem: v.optional(v.string()),
    executionId: v.optional(v.id("aiExecutions")),
    createdAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_conversation_member", ["conversationId", "memberId", "createdAt"])
    .index("by_company", ["companyId", "createdAt"])
    /** Writing help that has said "running" too long (convex/stuckWork.ts). */
    .index("by_state", ["state", "createdAt"]),
};
