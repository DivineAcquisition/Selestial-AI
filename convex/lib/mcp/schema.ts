/**
 * MCP access (agent autonomy brief, workstream 8): tokens an outside assistant uses to reach Selestial's narrow MCP
 * surface, kept apart from the invite-only v1 API keys (an API key never gains an MCP scope, and an MCP token never
 * opens the v1 API), and a log of each call with its operation and status only, never its body.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

export const MCP_SCOPES = ["objectives:read", "capacity:read", "objectives:draft"] as const;
export const mcpScopeValidator = v.union(v.literal("objectives:read"), v.literal("capacity:read"), v.literal("objectives:draft"));

export const mcpTables = {
  mcpTokens: defineTable({
    companyId: v.id("companies"),
    /** The person the assistant acts for: their role and areas bound every call, read again each time. */
    memberId: v.id("members"),
    name: v.string(),
    /** SHA-256 of the token. The token itself is shown once, at creation, and never stored. */
    tokenHash: v.string(),
    prefix: v.string(),
    scopes: v.array(mcpScopeValidator),
    /** The canonical URI of Selestial's MCP server the token was issued for (RFC 8707 audience). */
    audience: v.string(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(v.id("members")),
    lastUsedAt: v.optional(v.number()),
    createdBy: v.id("members"),
    createdAt: v.number(),
  })
    .index("by_hash", ["tokenHash"])
    .index("by_company_created", ["companyId", "createdAt"]),

  /**
   * One person's assistant, connected by signing in (docs/mcp/00-architecture.md). The sign-in token proves who the person
   * is and which assistant is asking; what it may do lives here, so revoking it works at once whatever the token says.
   * One is in force per person and assistant: connecting again, for this company or another, ends the one before.
   */
  mcpConnections: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    /** The person's sign-in id, as the token names them. */
    userId: v.string(),
    /** The assistant's published identity (lib/mcp/clients.ts). */
    clientId: v.string(),
    scopes: v.array(mcpScopeValidator),
    createdAt: v.number(),
    /** Set by the first call. Until then the person hasn't finished approving, and an old unfinished one is refused. */
    firstUsedAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(v.id("members")),
  })
    .index("by_user_client", ["userId", "clientId", "createdAt"])
    .index("by_company_created", ["companyId", "createdAt"]),

  mcpCalls: defineTable({
    companyId: v.id("companies"),
    /** What the call came with: one or the other. */
    tokenId: v.optional(v.id("mcpTokens")),
    connectionId: v.optional(v.id("mcpConnections")),
    operation: v.string(),
    /** Why a refused call was refused: a code from lib/mcp/access.ts REFUSALS. Absent on calls that were allowed. */
    reason: v.optional(v.string()),
    status: v.union(v.literal("ok"), v.literal("refused"), v.literal("error")),
    /** A reference to follow in logs; never a request or response body. */
    trace: v.string(),
    at: v.number(),
  })
    .index("by_company_at", ["companyId", "at"])
    // For the daily cleanup (convex/mcpAccess.ts purge).
    .index("by_at", ["at"]),
};
