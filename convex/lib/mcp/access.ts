/**
 * What an outside assistant's token may do right now (docs/mcp/00-architecture.md). Every call is checked again in full
 * and nothing is remembered, so a revocation, a role or area change, a suspension, an unpaid plan or either stop takes
 * effect on the very next call.
 *
 * A caller comes with one of two things: an access token made in Settings, or a sign-in (OAuth) the web server has already
 * verified, which names a person and an assistant. Effective access is the intersection of:
 *   1. the token: known (by its hash), not revoked or expired, issued for this server and no other (RFC 8707);
 *      or the connection: that person's latest for that assistant, not revoked, finished, and used lately;
 *   2. the company: not closing, suspended, locked or stopped for an unpaid plan, on a plan that includes assistants,
 *      opened to them by Selestial, and not stopped by its Owner;
 *   3. the person it acts for: still an active Owner there, or a Manager while the Owner lets Managers connect, whose
 *      areas include the scope's;
 *   4. the scope the operation needs.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { memberMayUse, type Area } from "../areas";
import { verifiedPlan } from "../billing/access";
import type { PlanId } from "../billing/catalog";
import { isManager, roleOf } from "../roles";
import { assistantOf } from "./clients";
import type { MCP_SCOPES } from "./schema";

export type McpScope = (typeof MCP_SCOPES)[number];

/** The limits, in one place. Every request counts, including the tool list. */
export const MCP_LIMITS = { perTokenMinute: 60, perCompanyMinute: 120, draftsPerCompanyDay: 50 } as const;
/** How long the log of calls is kept: the same as the developer API's request log. */
export const MCP_LOG_DAYS = 30;
/** Live tokens one company may have at once. */
export const MCP_MAX_TOKENS = 10;
/** A connection nobody finished approving is dropped after this. */
export const CONNECT_WITHIN_MS = 60 * 60_000;
/** A connection unused for this long has to be made again. */
export const IDLE_DAYS = 90;
const DAY = 24 * 60 * 60_000;

/**
 * The plans that include assistants (Q1, December 26, 2026): Operate and above. An Enterprise contract and a trial read as
 * the plan they are on. Kept here and not in the plan catalog, which customers read, while this is by invitation.
 */
export const ASSISTANT_PLANS: readonly PlanId[] = ["operate", "expand"];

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
  plan_not_included: { status: 403, words: "Assistants are part of Selestial's Operate plan. The Owner can change plan in Plan & usage.", owner: "Not part of your plan" },
  not_connected: { status: 401, words: "Connect this assistant to Selestial again.", owner: "Not connected" },
  managers: { status: 403, words: "Only the Owner's assistants may use Selestial at this company. The Owner can let Managers connect theirs, under Settings › Assistants.", owner: "Managers may not connect" },
  not_open: { status: 403, words: "Selestial has closed assistants for this company.", owner: "Closed for your company by Selestial" },
  stopped: { status: 403, words: "The Owner has stopped assistant access for this company. They can turn it back on in Selestial, under Settings › Assistants.", owner: "You stopped assistant access" },
  member: { status: 403, words: "The person this assistant acts for no longer has access.", owner: "The person no longer has access" },
  area: { status: 403, words: "The person this assistant acts for doesn't work in that part of the business in Selestial.", owner: "Outside the person's areas" },
  scope: { status: 403, words: "This assistant wasn't given that access. You can give it that access in Selestial, under Settings › Assistants.", owner: "Not part of its access" },
  limit: { status: 429, words: "Too many requests. Wait a little and try again.", owner: "Too many requests" },
} as const satisfies Record<string, { status: 401 | 403 | 429; words: string; owner: string }>;
export type RefusalReason = keyof typeof REFUSALS;

/** What a call came with, once it is known: an access token or a sign-in connection. Both hold the same facts. */
export type Grant = { kind: "token"; row: Doc<"mcpTokens"> } | { kind: "connection"; row: Doc<"mcpConnections"> };
export type Authorized = { grant: Grant; company: Doc<"companies">; member: Doc<"members">; role: ReturnType<typeof roleOf> };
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
export type CompanyRefusal = Extract<RefusalReason, "company_unavailable" | "plan" | "plan_not_included" | "not_open" | "stopped">;

/** Whether the company as it is now may use assistants at all: null, or the first reason it can't. */
export function companyRefusal(company: Doc<"companies"> | null): CompanyRefusal | null {
  if (!company || company.deletedAt !== undefined || company.closingAt !== undefined || company.suspendedAt !== undefined) return "company_unavailable";
  if (company.billingLockedAt !== undefined || company.billingStoppedAt !== undefined ) return "plan";
  const plan = verifiedPlan(company);
  if (!plan) return "plan";
  if (!ASSISTANT_PLANS.includes(plan)) return "plan_not_included";
  if (company.assistants?.open === false) return "not_open";
  if (company.assistants?.stoppedAt !== undefined) return "stopped";
  return null;
}

/** Whether this person may have an assistant at this company: null, or why not. */
export function memberRefusal(company: Pick<Doc<"companies">, "assistants">, member: Doc<"members"> | null): "member" | "managers" | null {
  if (!member || member.status !== "active") return "member";
  const role = roleOf(member.role);
  if (!isManager(role)) return "member";
  // A connected assistant reads the whole company, so someone limited to some branches can't lend it their access.
  if (member.scope) return "member";
  return role === "owner" || company.assistants?.managers === true ? null : "managers";
}

/** Whether a connection still works by itself, before the company and the person are looked at. */
export function connectionState(row: Doc<"mcpConnections">, now: number): "active" | "waiting" | "revoked" | "expired" {
  if (row.revokedAt !== undefined) return "revoked";
  if (row.firstUsedAt === undefined) return now - row.createdAt > CONNECT_WITHIN_MS ? "expired" : "waiting";
  return now - (row.lastUsedAt ?? row.firstUsedAt) > IDLE_DAYS * DAY ? "expired" : "active";
}

/** Who is calling: a token as it was sent, or the person and assistant a verified sign-in names. */
export type Caller = { token: string } | { userId: string; clientId: string };

async function grantOf(ctx: MutationCtx, caller: Caller, audience: string): Promise<{ grant: Grant | null; refused: RefusalReason | null }> {
  if ("token" in caller) {
    if (!caller.token.startsWith("smcp_") || caller.token.length > 200) return { grant: null, refused: "unknown_token" };
    const hash = await sha256(caller.token);
    const row = await ctx.db
      .query("mcpTokens")
      .withIndex("by_hash", (q) => q.eq("tokenHash", hash))
      .unique();
    if (!row) return { grant: null, refused: "unknown_token" };
    const wrongPlace = row.audience !== tidy(audience) || row.audience !== mcpAudience();
    return { grant: { kind: "token", row }, refused: row.revokedAt !== undefined ? "revoked" : row.expiresAt <= Date.now() ? "expired" : wrongPlace ? "audience" : null };
  }
  // The web server verified the sign-in for this address; it is checked again that it was this deployment's own.
  if (tidy(audience) !== mcpAudience() || !assistantOf(caller.clientId)) return { grant: null, refused: "not_connected" };
  const row = await ctx.db
    .query("mcpConnections")
    .withIndex("by_user_client", (q) => q.eq("userId", caller.userId).eq("clientId", caller.clientId))
    .order("desc")
    .first();
  if (!row) return { grant: null, refused: "not_connected" };
  const state = connectionState(row, Date.now());
  // A 401 for each, so the assistant offers to connect again.
  return { grant: { kind: "connection", row }, refused: state === "revoked" || state === "expired" ? state : null };
}

/** Every check, on every call. `scope: null` checks everything but the scope (the protocol itself, such as the tool list). */
export async function authorize(ctx: MutationCtx, input: { caller: Caller; audience: string; scope: McpScope | null }): Promise<{ ok: true; who: Authorized } | (Refused & { grant: Grant | null })> {
  const { grant, refused } = await grantOf(ctx, input.caller, input.audience);
  if (!grant || refused) return { ...refuse(refused ?? "unknown_token"), grant };
  const no = (reason: RefusalReason) => ({ ...refuse(reason), grant });
  const company = await ctx.db.get(grant.row.companyId);
  const blocked = companyRefusal(company);
  if (!company || blocked) return no(blocked ?? "company_unavailable");
  const member = await ctx.db.get(grant.row.memberId);
  const person = memberRefusal(company, member);
  // The sign-in must still be this member's own: a person whose sign-in changed connects again.
  if (!member || member.companyId !== company._id || person || (grant.kind === "connection" && member.userId !== grant.row.userId)) return no(person ?? "member");
  const role = roleOf(member.role);
  if (input.scope !== null) {
    if (!grant.row.scopes.includes(input.scope)) return no("scope");
    if (!memberMayUse(member, role, SCOPE_AREA[input.scope])) return no("area");
  }
  return { ok: true, who: { grant, company, member, role } };
}
