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

  mcpCalls: defineTable({
    companyId: v.id("companies"),
    tokenId: v.id("mcpTokens"),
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
