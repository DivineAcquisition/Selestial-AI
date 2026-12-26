/**
 * What an outside assistant's token may do right now (docs/mcp/00-architecture.md). Every call is checked again in full
 * and nothing is remembered, so a revocation, a role or area change, a suspension, an unpaid plan or either stop takes
 * effect on the very next call.
 *
 * Effective access is the intersection of:
 *   1. the token: known (by its hash), not revoked or expired, issued for this server and no other (RFC 8707);
 *   2. the company: not closing, suspended, locked or stopped for an unpaid plan, on a verified plan, opened to
 *      assistants by Selestial, and not stopped by its Owner;
 *   3. the person it acts for: still an active Owner or Manager there, whose areas include the scope's;
 *   4. the scope the operation needs.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { memberMayUse, type Area } from "../areas";
import { verifiedPlan } from "../billing/access";
import { isManager, roleOf } from "../roles";
import type { MCP_SCOPES } from "./schema";

export type McpScope = (typeof MCP_SCOPES)[number];

/** The limits, in one place. Every request counts, including the tool list. */
export const MCP_LIMITS = { perTokenMinute: 60, perCompanyMinute: 120, draftsPerCompanyDay: 50 } as const;
/** How long the log of calls is kept: the same as the developer API's request log. */
export const MCP_LOG_DAYS = 30;
/** Live tokens one company may have at once. */
export const MCP_MAX_TOKENS = 10;

/** The part of the business each scope reads or writes, for a member limited to some areas (lib/areas.ts). */
export const SCOPE_AREA: Record<McpScope, Area> = { "objectives:read": "operations", "capacity:read": "operations", "objectives:draft": "operations" };

/** What each scope lets an assistant do, in an Owner's words. */
export const SCOPE_WORDS: Record<McpScope, string> = {
  "objectives:read": "See your objectives and how each is going",
  "capacity:read": "See open and booked cleaner time for the next two weeks",
  "objectives:draft": "Save a draft objective for you to review. It can't start one",
};

/**
 * Why a call is refused. `status` is the HTTP answer; `words` go to the assistant, so they say what the person can do
 * and nothing about how Selestial works. `owner` is the short form in the Owner's activity list.
 */
export const REFUSALS = {
  unknown_token: { status: 401, words: "Invalid or expired token.", owner: "Unknown token" },
  revoked: { status: 401, words: "Invalid or expired token.", owner: "Access was revoked" },
  expired: { status: 401, words: "Invalid or expired token.", owner: "The token expired" },
  audience: { status: 401, words: "This token wasn't issued for this server.", owner: "Token for another address" },
  company_unavailable: { status: 403, words: "This company's Selestial account isn't available right now.", owner: "Company account not available" },
  plan: { status: 403, words: "This company needs an active Selestial plan. The Owner can check Plan & usage in Selestial.", owner: "No active plan" },
  not_open: { status: 403, words: "Selestial hasn't opened assistants to this company yet.", owner: "Not open for your company" },
  stopped: { status: 403, words: "The Owner has stopped assistant access for this company. They can turn it back on in Selestial, under Settings › Assistants.", owner: "You stopped assistant access" },
  member: { status: 403, words: "The person this token acts for no longer has access.", owner: "The person no longer has access" },
  area: { status: 403, words: "The person this token acts for doesn't work in that part of the business in Selestial.", owner: "Outside the person's areas" },
  scope: { status: 403, words: "This token wasn't given that access. The Owner can create one that has it in Selestial, under Settings › Assistants.", owner: "Not part of this token's access" },
  limit: { status: 429, words: "Too many requests. Wait a little and try again.", owner: "Too many requests" },
} as const satisfies Record<string, { status: 401 | 403 | 429; words: string; owner: string }>;
export type RefusalReason = keyof typeof REFUSALS;

export type Authorized = { token: Doc<"mcpTokens">; company: Doc<"companies">; member: Doc<"members">; role: ReturnType<typeof roleOf> };
export type Refused = { ok: false; status: 401 | 403 | 429; why: string; reason: RefusalReason; retryAfterSeconds?: number };

export const refuse = (reason: RefusalReason, retryAfterSeconds?: number): Refused => ({ ok: false, status: REFUSALS[reason].status, why: REFUSALS[reason].words, reason, ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}) });

const tidy = (uri: string) => uri.replace(/\/+$/, "").toLowerCase();

/** The canonical URI tokens are issued for: this deployment's MCP endpoint. */
export function mcpAudience(env: Record<string, string | undefined> = process.env): string {
  const explicit = env.MCP_RESOURCE_URL?.trim();
  if (explicit) return tidy(explicit);
  return tidy(`${tidy(env.APP_ORIGIN?.trim() || env.SITE_ORIGIN?.trim() || "https://app.selestial.io")}/api/mcp`);
}

export async function sha256(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The refusals that are about the company as a whole. */
export type CompanyRefusal = Extract<RefusalReason, "company_unavailable" | "plan" | "not_open" | "stopped">;

/** Whether the company as it is now may use assistants at all: null, or the first reason it can't. */
export function companyRefusal(company: Doc<"companies"> | null): CompanyRefusal | null {
  if (!company || company.deletedAt !== undefined || company.closingAt !== undefined || company.suspendedAt !== undefined) return "company_unavailable";
  if (company.billingLockedAt !== undefined || company.billingStoppedAt !== undefined || !verifiedPlan(company)) return "plan";
  if (!company.assistants?.open) return "not_open";
  if (company.assistants.stoppedAt !== undefined) return "stopped";
  return null;
}

/** Every check, on every call. `scope: null` checks everything but the scope (the protocol itself, such as the tool list). */
export async function authorize(ctx: MutationCtx, input: { token: string; audience: string; scope: McpScope | null }): Promise<{ ok: true; who: Authorized } | (Refused & { token: Doc<"mcpTokens"> | null })> {
  if (!input.token.startsWith("smcp_") || input.token.length > 200) return { ...refuse("unknown_token"), token: null };
  const hash = await sha256(input.token);
  const token = await ctx.db
    .query("mcpTokens")
    .withIndex("by_hash", (q) => q.eq("tokenHash", hash))
    .unique();
  if (!token) return { ...refuse("unknown_token"), token: null };
  const no = (reason: RefusalReason) => ({ ...refuse(reason), token });
  if (token.revokedAt !== undefined) return no("revoked");
  if (token.expiresAt <= Date.now()) return no("expired");
  if (token.audience !== tidy(input.audience) || token.audience !== mcpAudience()) return no("audience");
  const company = await ctx.db.get(token.companyId);
  const blocked = companyRefusal(company);
  if (!company || blocked) return no(blocked ?? "company_unavailable");
  const member = await ctx.db.get(token.memberId);
  if (!member || member.companyId !== company._id || member.status !== "active") return no("member");
  const role = roleOf(member.role);
  if (!isManager(role)) return no("member");
  if (input.scope !== null) {
    if (!token.scopes.includes(input.scope)) return no("scope");
    if (!memberMayUse(member, role, SCOPE_AREA[input.scope])) return no("area");
  }
  return { ok: true, who: { token, company, member, role } };
}
