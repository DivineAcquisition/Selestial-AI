/**
 * Who may connect Jobber (docs/integrations/jobber/phase-5.md).
 *
 * Jobber declined to list Selestial in its App Marketplace, so Selestial's Jobber app stays a Draft app.
 * Jobber's developer docs say a Draft app's API access is blocked once it is connected to more than 5
 * paying Jobber accounts, which would stop Jobber for every company at once. So connecting is invite-only,
 * and invitations are capped at 5 paying accounts. Jobber developer testing accounts don't count.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

/** Jobber's limit for a Draft app: more than this many paying accounts and its API access is blocked. */
export const PAYING_LIMIT = 5;

export const NOT_INVITED = "Live Jobber sync is open to a small number of businesses for now. A Jobber export brings your clients and properties in from Setup.";

export async function inviteOf(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">) {
  return ctx.db
    .query("jobberInvites")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
}

export async function isInvited(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<boolean> {
  return (await inviteOf(ctx, companyId)) !== null;
}
