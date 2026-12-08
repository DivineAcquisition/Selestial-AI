/**
 * What a key may do right now. Every request is checked again in full; nothing is cached, so a revocation,
 * a suspension, a plan change or a company being deleted takes effect on the very next request.
 *
 * Effective access is the intersection of:
 *   1. the key: it exists, its secret matches, it is not revoked or expired;
 *   2. its connection: active, and its partner (if any) not suspended by Selestial;
 *   3. the company: not being deleted, not locked for an unpaid plan, with developer access granted;
 *   4. scopes: the key's, within the connection's, within what the company's plan includes;
 *   5. the operation's agent: inquiries need a plan with Sales, applications a plan with Recruiter.
 * Members' own roles and permissions are not widened by any of this: an integration acts only through the
 * intake the app already has, as itself.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { verifiedPlan } from "../billing/access";
import { planIncludesAgent } from "../billing/catalog";
import type { PlanId } from "../billing/catalog";
import { SCOPE_AGENT, SCOPES, type ErrorCode, type KeyMode, type Limits, type Scope } from "./contract";
import { sameHash } from "./keys";
import { limitsFor } from "./limits";

export type Authorized = {
  company: Doc<"companies">;
  access: Doc<"developerAccess">;
  connection: Doc<"integrationConnections">;
  partner: Doc<"integrationPartners"> | null;
  key: Doc<"apiKeys">;
  mode: KeyMode;
  plan: PlanId;
  /** The scopes the key holds, the connection allows and the plan covers. */
  scopes: Scope[];
  /** The key's and connection's scopes that the plan does not cover. */
  outsidePlan: Scope[];
  limits: Limits;
};

export type Refusal = { code: ErrorCode; message?: string; key?: Doc<"apiKeys">; connection?: Doc<"integrationConnections"> };

/** Whether a plan covers a scope. Consent travels with an inquiry or an application, so either agent covers it. */
export function planCovers(plan: PlanId | null, scope: Scope): boolean {
  if (scope === "consent:write") return planIncludesAgent(plan, "sales") || planIncludesAgent(plan, "recruiter");
  return planIncludesAgent(plan, SCOPE_AGENT[scope]);
}

/** The scopes in both lists, in the catalog's order. */
export function within(a: readonly Scope[], b: readonly Scope[]): Scope[] {
  return SCOPES.filter((scope) => a.includes(scope) && b.includes(scope));
}

export async function developerAccessOf(ctx: QueryCtx, companyId: Doc<"companies">["_id"]): Promise<Doc<"developerAccess"> | null> {
  return ctx.db
    .query("developerAccess")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .unique();
}

/**
 * The key named by `keyId`, if `secretHash` matches it. A key that is not found and a key whose secret does
 * not match get the same answer, so the public part of a key reveals nothing on its own.
 */
export async function keyFor(ctx: QueryCtx, keyId: string, secretHash: string): Promise<Doc<"apiKeys"> | null> {
  const key = await ctx.db
    .query("apiKeys")
    .withIndex("by_keyId", (q) => q.eq("keyId", keyId))
    .unique();
  if (!key || !sameHash(secretHash, key.secretHash)) return null;
  return key;
}

export async function authorize(ctx: QueryCtx, input: { keyId: string; secretHash: string; mode: KeyMode }, now: number): Promise<{ ok: true; auth: Authorized } | ({ ok: false } & Refusal)> {
  const key = await keyFor(ctx, input.keyId, input.secretHash);
  if (!key || key.mode !== input.mode) return { ok: false, code: "invalid_credentials" };
  // Only someone holding the whole key learns that it was revoked or expired.
  if (key.revokedAt !== undefined) return { ok: false, code: "key_revoked", key };
  if (key.expiresAt !== undefined && key.expiresAt <= now) return { ok: false, code: "key_expired", key };
  const connection = await ctx.db.get(key.connectionId);
  if (!connection || connection.companyId !== key.companyId) return { ok: false, code: "invalid_credentials" };
  if (connection.status !== "active") return { ok: false, code: "connection_inactive", key, connection };
  let partner: Doc<"integrationPartners"> | null = null;
  if (connection.kind === "partner") {
    partner = connection.partnerId ? await ctx.db.get(connection.partnerId) : null;
    if (!partner || partner.status !== "active") return { ok: false, code: "partner_suspended", key, connection };
  }
  const company = await ctx.db.get(connection.companyId);
  // Suspended by Selestial, being deleted, or deleted (convex/companyDeletion.ts): nothing acts for it.
  if (!company || company.suspendedAt !== undefined || company.closingAt !== undefined || company.deletedAt !== undefined) return { ok: false, code: "company_unavailable", key, connection };
  const access = await developerAccessOf(ctx, company._id);
  if (!access || access.status !== "granted") return { ok: false, code: "access_not_granted", key, connection };
  if (company.billingStoppedAt !== undefined) return { ok: false, code: "plan_inactive", message: "The company's Selestial plan is unpaid, so the API is paused until it is paid.", key, connection };
  const plan = verifiedPlan(company);
  if (!plan) return { ok: false, code: "plan_inactive", key, connection };
  const granted = within(key.scopes, connection.scopes);
  const scopes = granted.filter((scope) => planCovers(plan, scope));
  return { ok: true, auth: { company, access, connection, partner, key, mode: key.mode, plan, scopes, outsidePlan: granted.filter((scope) => !scopes.includes(scope)), limits: limitsFor(access) } };
}

/** Why a request for one of `needed` is refused, or null when the key may make it. */
export function scopeRefusal(auth: Authorized, needed: readonly Scope[]): Refusal | null {
  if (needed.length === 0 || needed.some((scope) => auth.scopes.includes(scope))) return null;
  if (needed.some((scope) => auth.outsidePlan.includes(scope))) return { code: "plan_not_included", message: auth.plan === "recruiter" && needed.some((scope) => scope.startsWith("inquiries")) ? "The company's Recruiter plan does not include Sales, so the API cannot accept or read inquiries for it." : undefined };
  return { code: "insufficient_scope", message: `This API key needs the ${needed.join(" or ")} scope for this request.` };
}

/**
 * Why a connection may not be used right now (for a webhook delivery, or a screen), or null. The same checks a
 * request makes, apart from the key: the connection, its partner, the company, its developer access and plan.
 */
export async function connectionProblem(ctx: QueryCtx, connection: Doc<"integrationConnections"> | null): Promise<ErrorCode | null> {
  if (!connection || connection.status !== "active") return "connection_inactive";
  if (connection.kind === "partner") {
    const partner = connection.partnerId ? await ctx.db.get(connection.partnerId) : null;
    if (!partner || partner.status !== "active") return "partner_suspended";
  }
  const company = await ctx.db.get(connection.companyId);
  if (!company || company.suspendedAt !== undefined || company.closingAt !== undefined || company.deletedAt !== undefined) return "company_unavailable";
  const access = await developerAccessOf(ctx, company._id);
  if (!access || access.status !== "granted") return "access_not_granted";
  if (company.billingStoppedAt !== undefined || !verifiedPlan(company)) return "plan_inactive";
  return null;
}

/** Whether a connection's events of a kind may go out: it holds the scope, and the company's plan covers it. */
export function connectionCovers(company: Pick<Doc<"companies">, "plan">, connection: Pick<Doc<"integrationConnections">, "scopes">, scope: Scope): boolean {
  return connection.scopes.includes(scope) && planCovers(verifiedPlan(company), scope);
}
