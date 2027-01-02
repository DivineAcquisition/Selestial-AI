/**
 * Agent chat (docs/agents/chat.md): talking to one agent directly. A thread belongs to one person and one agent;
 * each message they send starts (or joins) a runtime run on that thread, so an answer is a run, and its steps,
 * tool cards and approvals are the run's own (agents/runtime). Each agent also has one feed thread per company,
 * where it posts what it did or wants approved on its own (from an event or a daily sweep), so it can speak first.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { contextRefValidator } from "../../lib/chat/schema";
import { agentValidator } from "../../lib/statuses";

export const agentChatTables = {
  agentThreads: defineTable({
    companyId: v.id("companies"),
    agent: agentValidator,
    /** chat: one person's conversation. feed: the agent's own posts, read by the company's managers. */
    kind: v.union(v.literal("chat"), v.literal("feed")),
    /** The person a chat thread belongs to. Absent on a feed. */
    memberId: v.optional(v.id("members")),
    /** The real role and private form this thread prepared, retained when setup switches roles. */
    recruiting: v.optional(v.object({ needId: v.id("hiringNeeds"), formId: v.optional(v.id("applicationForms")) })),
    /** The opportunity this Sales thread worked on, and its booking draft once there is one: the estimate beside the chat. */
    selling: v.optional(v.object({ opportunityId: v.id("salesOpportunities"), draftId: v.optional(v.id("salesDrafts")) })),
    title: v.string(),
    /** Set once the person names the chat themselves. A chat's own title is never replaced. */
    titleSource: v.optional(v.literal("person")),
    /** Set while the person keeps this chat pinned. A chat has one owner, so the pin is theirs alone; a feed has none. */
    pinnedAt: v.optional(v.number()),
    /** The Selestial AI conversation that handed work to this chat, for the way back. Absent when a person started it. */
    fromConversationId: v.optional(v.id("conversations")),
    lastAt: v.number(),
    /** What the last message said, for the list. */
    preview: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_company_member_last", ["companyId", "memberId", "lastAt"])
    .index("by_member_agent_last", ["companyId", "memberId", "agent", "lastAt"])
    .index("by_company_kind_agent", ["companyId", "kind", "agent"])
    .index("by_company_member_pinned", ["companyId", "memberId", "pinnedAt"])
    // Titles only, never what was said. Every search names the company and the member the chats belong to.
    .searchIndex("search_title", { searchField: "title", filterFields: ["companyId", "memberId", "agent"] }),

  agentThreadMessages: defineTable({
    companyId: v.id("companies"),
    threadId: v.id("agentThreads"),
    role: v.union(v.literal("user"), v.literal("agent")),
    memberId: v.optional(v.id("members")),
    text: v.string(),
    /** Written by Selestial AI in the person's name, handing work over. Absent: the person wrote it, or it predates this. */
    via: v.optional(v.literal("selestial")),
    /** Pictures the person attached (agentChatFiles). */
    images: v.optional(v.array(v.id("_storage"))),
    /** The page they were on, so the agent knows what "this" is. */
    context: v.optional(v.object({ path: v.string(), label: v.optional(v.string()) })),
    /** Records the person attached, named by the server for someone who may read them (lib/chat/context.ts). */
    contextRefs: v.optional(v.array(contextRefValidator)),
    /** The run that answers (user) or that this post is about (agent). */
    runId: v.optional(v.id("agentRuns")),
    /** Selestial's own line where work went on with other agents' answers: the shared work it belongs to. */
    collabId: v.optional(v.id("agentConversations")),
    /**
     * Chosen by the sender's browser for each message, so a send retried after a dropped connection finds the
     * first one instead of starting a second run (audit finding 06). Absent on older rows and agent posts.
     */
    clientKey: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_thread_created", ["threadId", "createdAt"])
    .index("by_thread_run", ["threadId", "runId"])
    .index("by_member_client", ["memberId", "clientKey"]),

  /** A picture attached in agent chat, claimed by the person who uploaded it. Keeps the file from being taken by another record. */
  agentChatFiles: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    storageId: v.id("_storage"),
    /** The chats it was sent in, so deleting one of them leaves it for the others. Unset until it is sent. */
    threadIds: v.optional(v.array(v.id("agentThreads"))),
    createdAt: v.number(),
  })
    .index("by_storage", ["storageId"])
    .index("by_company", ["companyId"]),

  /** When each person last read a thread, for the unread dot on the launcher. */
  agentThreadReads: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    threadId: v.id("agentThreads"),
    readAt: v.number(),
  })
    .index("by_member_thread", ["memberId", "threadId"])
    .index("by_company", ["companyId"]),
};
