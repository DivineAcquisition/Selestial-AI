/**
 * Live chat between Selestial and a company's Owners, and the feedback forms sent in it
 * (docs/support/01-live-chat.md). One chat per company, kept for as long as the company is here. It is not Ask
 * Selestial (convex/chat.ts, a company's own AI) and not a support request (./requestSchema.ts): nothing is opened,
 * assigned or resolved, people just talk.
 *
 *  - liveChats          one per company: who wrote last, and what each side has read
 *  - liveChatMessages   what was said, by an Owner or by a person at Selestial; a message may carry a feedback form
 *  - liveChatPresence   who has the chat open this minute, and whether they are typing. Swept daily
 *  - feedbackForms      forms Selestial's staff write. Not a company's data
 *  - feedbackAnswers    an Owner's answers to one form sent in their chat, with the questions as they were asked
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { FORM_STATES, QUESTION_KINDS } from "./feedback";

export const questionValidator = v.object({
  id: v.string(),
  kind: literals(QUESTION_KINDS),
  label: v.string(),
  /** The choices, for a "choice" question. */
  options: v.optional(v.array(v.string())),
  required: v.boolean(),
});

export const answerValidator = v.object({
  questionId: v.string(),
  /** The question as it was asked, so an answer always reads with its own question. */
  label: v.string(),
  kind: literals(QUESTION_KINDS),
  /** The words or the choice picked; for a scale, the number from 1 to 5. */
  value: v.union(v.string(), v.number()),
});

export const sideValidator = v.union(v.literal("owner"), v.literal("staff"));

export const liveChatTables = {
  liveChats: defineTable({
    companyId: v.id("companies"),
    createdAt: v.number(),
    lastMessageAt: v.number(),
    lastAuthor: sideValidator,
    /** The start of the last message, for staff's list. */
    lastWords: v.string(),
    /** The last word is the Owner's and nobody at Selestial has answered it. */
    awaitingStaff: v.boolean(),
    ownerSeenAt: v.number(),
    staffSeenAt: v.number(),
    /** When Owners were last emailed about unread messages: at most once until they read them. */
    ownerEmailedAt: v.optional(v.number()),
    /** When staff were last alerted about unread messages: at most once until one of them reads them. */
    staffAlertedAt: v.optional(v.number()),
  })
    .index("by_company", ["companyId"])
    .index("by_last", ["lastMessageAt"])
    .index("by_awaiting", ["awaitingStaff", "lastMessageAt"]),

  liveChatMessages: defineTable({
    chatId: v.id("liveChats"),
    companyId: v.id("companies"),
    author: sideValidator,
    memberId: v.optional(v.id("members")),
    /** Kept for Selestial's own record; the Owner sees the first name only. */
    staffId: v.optional(v.id("staff")),
    staffName: v.optional(v.string()),
    body: v.string(),
    /** A feedback form sent with this message. Each time a form is sent it can be answered once. */
    formId: v.optional(v.id("feedbackForms")),
    attachmentIds: v.array(v.id("supportAttachments")),
    /** The browser's key for this send, so a retry is the same message. */
    clientKey: v.string(),
    at: v.number(),
  })
    .index("by_chat_at", ["chatId", "at"])
    .index("by_chat_author_at", ["chatId", "author", "at"])
    .index("by_chat_key", ["chatId", "clientKey"])
    .index("by_company_at", ["companyId", "at"])
    .index("by_form", ["formId"]),

  liveChatPresence: defineTable({
    companyId: v.id("companies"),
    side: sideValidator,
    /** The member or staff row's id: one row per person per chat. */
    personId: v.string(),
    name: v.string(),
    at: v.number(),
    typing: v.boolean(),
  })
    .index("by_company_side", ["companyId", "side", "at"])
    .index("by_company_person", ["companyId", "personId"])
    .index("by_at", ["at"]),

  feedbackForms: defineTable({
    title: v.string(),
    intro: v.optional(v.string()),
    questions: v.array(questionValidator),
    state: literals(FORM_STATES),
    createdBy: v.id("staff"),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_state_updated", ["state", "updatedAt"]),

  feedbackAnswers: defineTable({
    companyId: v.id("companies"),
    formId: v.id("feedbackForms"),
    messageId: v.id("liveChatMessages"),
    memberId: v.id("members"),
    formTitle: v.string(),
    answers: v.array(answerValidator),
    at: v.number(),
  })
    .index("by_message", ["messageId"])
    .index("by_form_at", ["formId", "at"])
    .index("by_company_at", ["companyId", "at"]),
};
