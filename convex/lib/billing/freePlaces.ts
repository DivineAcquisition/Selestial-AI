/**
 * Recruiter Free is limited to 15 companies (RECRUITER_FREE.places; the Owner's decision of December 22, 2026).
 *
 *   1. Confirm. The confirming mutation reserves a place. Convex runs mutations serializably, so this is the one point
 *      where two companies racing for the last place are decided: the second is refused before anything is attached.
 *   2. Claim. Once Autumn's record shows "recruiter_free" active (billing.storeAccount), the place is the company's for
 *      good: upgrading or leaving never hands it to anyone else, so 15 means 15 ever given.
 *   3. Release. A start that failed gives its place back at once; an abandoned one when its 24 hours run out.
 *
 * Companies already on Recruiter Free before this limit have no row until their next billing sync, so they are counted
 * from their billing account. Companies staff marked as test, demo or staff (excludeFromCounts) use no place.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { AutumnEnv } from "./autumn";
import { AUTUMN, isFreeAutumnPlan, RECRUITER_FREE } from "./catalog";

/** As long as an early-user place or an introductory month is held for an unfinished start. */
export const FREE_RESERVE_MS = 24 * 3_600_000;

export const FREE_FULL_WORDS = `All ${RECRUITER_FREE.places} free Recruiter places are taken. Nothing was started and nothing was charged. You can still start Recruiter on a paid plan.`;

export async function freePlaceFor(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, env: AutumnEnv): Promise<Doc<"recruiterFreePlaces"> | null> {
  return ctx.db
    .query("recruiterFreePlaces")
    .withIndex("by_company_env", (q) => q.eq("companyId", companyId).eq("env", env))
    .unique();
}

/**
 * Places used in this environment. Without `now` (the public page's cached query, where a clock would freeze) every
 * reservation counts until the hourly sweep releases it, so the count is never too low.
 */
export async function freePlacesUsed(ctx: QueryCtx | MutationCtx, env: AutumnEnv, now?: number): Promise<number> {
  const companies = new Set<Id<"companies">>();
  for (const state of ["claimed", "reserved"] as const) {
    const rows = await ctx.db
      .query("recruiterFreePlaces")
      .withIndex("by_env_state", (q) => q.eq("env", env).eq("state", state))
      .take(200);
    for (const row of rows) if (state === "claimed" || now === undefined || row.reservedUntil > now) companies.add(row.companyId);
  }
  const accounts = await ctx.db
    .query("billingAccounts")
    .withIndex("by_env_autumn_plan", (q) => q.eq("env", env).eq("autumnPlanId", AUTUMN.recruiterFreePlan))
    .take(200);
  for (const account of accounts) if (account.plan) companies.add(account.companyId);
  let used = 0;
  for (const id of companies) if (!(await ctx.db.get(id))?.excludeFromCounts) used += 1;
  return used;
}

/** Whether this company can start Recruiter Free now: it already holds a place, or one is left. */
export async function freePlaceOpen(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, env: AutumnEnv, now: number): Promise<boolean> {
  const row = await freePlaceFor(ctx, companyId, env);
  if (row?.state === "claimed" || (row?.state === "reserved" && row.reservedUntil > now)) return true;
  if ((await ctx.db.get(companyId))?.excludeFromCounts) return true;
  return (await freePlacesUsed(ctx, env, now)) < RECRUITER_FREE.places;
}

/** Holds a place for this confirmed start. Must run inside the confirming mutation. False when none is left. */
export async function reserveFreePlace(ctx: MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; intentId: Id<"billingIntents">; now: number }): Promise<boolean> {
  if (!(await freePlaceOpen(ctx, input.companyId, input.env, input.now))) return false;
  const row = await freePlaceFor(ctx, input.companyId, input.env);
  if (row?.state === "claimed") return true;
  const fields = { state: "reserved" as const, intentId: input.intentId, reservedAt: input.now, reservedUntil: input.now + FREE_RESERVE_MS, releasedAt: undefined, updatedAt: input.now };
  if (row) await ctx.db.patch(row._id, fields);
  else await ctx.db.insert("recruiterFreePlaces", { companyId: input.companyId, env: input.env, ...fields });
  return true;
}

/** Gives back a place whose start did not go through. A claimed place is never released. */
export async function releaseFreePlace(ctx: MutationCtx, row: Doc<"recruiterFreePlaces">, now: number): Promise<boolean> {
  if (row.state !== "reserved") return false;
  await ctx.db.patch(row._id, { state: "released", releasedAt: now, updatedAt: now });
  return true;
}

/** Called on every billing sync: claims the place once Autumn shows the company on Recruiter Free. */
export async function onFreePlanSynced(ctx: MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; projection: { plan: string | null; autumnPlanId?: string | null }; now: number }): Promise<boolean> {
  if (!input.projection.plan || !isFreeAutumnPlan(input.projection.autumnPlanId)) return false;
  const row = await freePlaceFor(ctx, input.companyId, input.env);
  if (row?.state === "claimed") return false;
  const fields = { state: "claimed" as const, claimedAt: input.now, releasedAt: undefined, updatedAt: input.now };
  if (row) await ctx.db.patch(row._id, fields);
  else await ctx.db.insert("recruiterFreePlaces", { companyId: input.companyId, env: input.env, reservedAt: input.now, reservedUntil: input.now, ...fields });
  return true;
}
