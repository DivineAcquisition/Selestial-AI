/**
 * The introductory Recruiter price: $29 for the first month, then $39 a month (catalog.ts RECRUITER_INTRO;
 * docs/sales/demo-confirmed.md). Offered on the /recruiter landing page and on the pre-call page alike (the Owner's
 * decision of December 2, 2026: a booked call is no longer required). The same shape as the early-user price
 * (earlyOffer.ts):
 *
 *   1. Eligibility, on the server: checkout is open, the company has never had Recruiter or the introductory
 *      month, and it isn't on a plan that already includes it. A linked demo booking, if any, is recorded.
 *   2. Reserve: the confirming mutation reserves the introductory month for this purchase (Convex runs mutations
 *      one at a time, so two tabs can't both get it). Nothing is redeemed yet.
 *   3. Claim: only when Autumn's record shows "recruiter_intro" active, which means the first payment went
 *      through. A checkout success page never claims anything.
 *   4. Release: a purchase that failed is released at once; one that was abandoned on the payment page is
 *      released when its 24 hours run out. Neither uses up the offer.
 *   5. Move: during the first paid month Autumn is asked once to move the company to "recruiter" at the end of
 *      that month, so the second payment is $39. convex/recruiterOffer.ts runs it and confirms it.
 *
 * The price is its own Autumn plan, never a coupon, so nothing else on the account can be discounted and no
 * other promotion stacks with it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { AutumnEnv } from "../billing/autumn";
import { APPROVED_INCLUDED_CREDITS, AUTUMN, isFreeAutumnPlan, isFullPlan, RECRUITER_INTRO, type PlanId } from "../billing/catalog";
import type { Projection } from "../billing/projection";

/** A reserved introductory month waits this long for its payment: as long as a payment page stays open. */
export const INTRO_RESERVE_MS = 24 * 3_600_000;

/**
 * Recruiter's monthly credit allowance: the approved 650 (lib/billing/catalog.ts APPROVED_INCLUDED_CREDITS).
 * SELESTIAL_RECRUITER_CREDITS overrides it for the sandbox and tests only; it must match what was pushed to Autumn.
 *
 * Online checkout for Recruiter is open only when switched on (RECRUITER_CHECKOUT=on). Off by default: the
 * "recruiter" and "recruiter_intro" plans must exist in Autumn first (docs/billing/09-catalog-process.md).
 */
export function recruiterCredits(env: Record<string, string | undefined> = process.env): number {
  const value = Number(env.SELESTIAL_RECRUITER_CREDITS);
  return env.SELESTIAL_RECRUITER_CREDITS?.trim() && Number.isInteger(value) && value > 0 ? value : APPROVED_INCLUDED_CREDITS.recruiter;
}
export function recruiterCheckoutOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.RECRUITER_CHECKOUT?.trim().toLowerCase() === "on";
}

/**
 * Recruiter Free (lib/billing/catalog.ts RECRUITER_FREE) is offered only when switched on (RECRUITER_FREE=on). Off by
 * default: the "recruiter_free" plan must exist in Autumn first (docs/billing/09-catalog-process.md).
 */
export function recruiterFreeOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.RECRUITER_FREE?.trim().toLowerCase() === "on";
}

export async function introFor(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, env: AutumnEnv): Promise<Doc<"recruiterIntros"> | null> {
  return ctx.db
    .query("recruiterIntros")
    .withIndex("by_company_env", (q) => q.eq("companyId", companyId).eq("env", env))
    .unique();
}

/** The booking a company linked, followed through reschedules to the booking that is current. */
export async function linkedBooking(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"demoBookings"> | null> {
  const rows = await ctx.db
    .query("demoBookings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(20);
  // The current booking: the one nothing replaced. A verified one beats one still waiting for Cal.com.
  const current = rows.filter((row) => row.status !== "rescheduled");
  return current.find((row) => row.status === "accepted" || row.status === "requested") ?? current[0] ?? null;
}

export type IntroVerdict =
  /** bookingUid: the company's linked demo booking, when it has one. Not required. */
  | { kind: "eligible"; bookingUid: string | null }
  | { kind: "closed" }
  | { kind: "included" }
  | { kind: "subscribed" }
  | { kind: "used" }
  | { kind: "not_new" };

const RECRUITER_PLAN_IDS: readonly string[] = [AUTUMN.plans.recruiter, AUTUMN.recruiterIntroPlan];

export async function introEligibility(ctx: QueryCtx | MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; account: Doc<"billingAccounts"> | null; now: number }): Promise<IntroVerdict> {
  const plan = (input.account?.plan ?? null) as PlanId | null;
  if (isFullPlan(plan)) return { kind: "included" };
  // Recruiter Free is not a purchase: a company on it can still take the introductory month.
  if (plan === "recruiter" && !isFreeAutumnPlan(input.account?.autumnPlanId)) return { kind: "subscribed" };
  const row = await introFor(ctx, input.companyId, input.env);
  if (row && (row.state === "claimed" || row.state === "ended")) return { kind: "used" };
  // New Recruiter subscribers only: any paid Recruiter invoice means it was had before.
  if (input.account?.invoices.some((invoice) => invoice.status === "paid" && invoice.cents > 0 && (invoice.planIds ?? []).some((id) => RECRUITER_PLAN_IDS.includes(id)))) return { kind: "not_new" };
  if (!recruiterCheckoutOn()) return { kind: "closed" };
  const booking = await linkedBooking(ctx, input.companyId);
  return { kind: "eligible", bookingUid: booking && booking.status !== "cancelled" ? booking.uid : null };
}

/** Reserves the introductory month for this confirmed purchase. Must run inside the confirming mutation. */
export async function reserveIntro(ctx: MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; intentId: Id<"billingIntents">; account: Doc<"billingAccounts"> | null; now: number }): Promise<boolean> {
  const row = await introFor(ctx, input.companyId, input.env);
  // Already reserved for this very purchase (a retry of the same confirmation).
  if (row?.state === "reserved" && row.intentId === input.intentId && row.reservedUntil > input.now) return true;
  // Reserved for another purchase that is still open: only one at a time.
  if (row?.state === "reserved" && row.reservedUntil > input.now) return false;
  const verdict = await introEligibility(ctx, { companyId: input.companyId, env: input.env, account: input.account, now: input.now });
  if (verdict.kind !== "eligible") return false;
  const fields = { state: "reserved" as const, intentId: input.intentId, bookingUid: verdict.bookingUid ?? undefined, offerVersion: RECRUITER_INTRO.version, reservedAt: input.now, reservedUntil: input.now + INTRO_RESERVE_MS, releasedAt: undefined, releaseReason: undefined, updatedAt: input.now };
  if (row) await ctx.db.patch(row._id, fields);
  else await ctx.db.insert("recruiterIntros", { companyId: input.companyId, env: input.env, ...fields });
  return true;
}

export async function releaseIntro(ctx: MutationCtx, row: Doc<"recruiterIntros">, reason: string, now: number): Promise<boolean> {
  if (row.state !== "reserved") return false;
  await ctx.db.patch(row._id, { state: "released", releasedAt: now, releaseReason: reason.slice(0, 300), updatedAt: now });
  return true;
}

/**
 * Called whenever Selestial's copy of Autumn's record is refreshed (billing.storeAccount). Claims the
 * introductory month when "recruiter_intro" shows active, notices the move to $39 once Autumn has it
 * scheduled, and ends it once the company is on $39 or has no plan.
 */
export async function onRecruiterSynced(ctx: MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; projection: Projection; now: number }): Promise<"claimed" | "switch_confirmed" | "ended" | null> {
  const { projection, now } = input;
  const row = await introFor(ctx, input.companyId, input.env);
  const onIntro = projection.plan !== null && projection.autumnPlanId === AUTUMN.recruiterIntroPlan;
  if (onIntro) {
    if (!row || row.state === "reserved" || row.state === "released") {
      // A payment Autumn reports is always honoured, even if its reservation had lapsed.
      const fields = { state: "claimed" as const, claimedAt: now, offerVersion: row?.offerVersion ?? RECRUITER_INTRO.version, switchNextAt: now, updatedAt: now };
      if (row) await ctx.db.patch(row._id, fields);
      else await ctx.db.insert("recruiterIntros", { companyId: input.companyId, env: input.env, reservedAt: now, reservedUntil: now, ...fields });
      return "claimed";
    }
    if (row.state === "claimed" && !row.switchConfirmedAt && projection.subscription.scheduledAutumnPlanId === AUTUMN.plans.recruiter) {
      await ctx.db.patch(row._id, { switchConfirmedAt: now, switchProblem: undefined, switchNextAt: undefined, updatedAt: now });
      return "switch_confirmed";
    }
    if (row.state === "claimed" && row.switchConfirmedAt && projection.subscription.endsAt === null && projection.subscription.scheduledAutumnPlanId !== AUTUMN.plans.recruiter) {
      // The scheduled move is gone from Autumn's record (a cancellation taken back clears it): asked again.
      await ctx.db.patch(row._id, { switchConfirmedAt: undefined, switchRequestedAt: undefined, switchNextAt: now, switchAttempts: (row.switchAttempts ?? 0) + 1, updatedAt: now });
    }
    return null;
  }
  if (row?.state === "claimed") {
    await ctx.db.patch(row._id, { state: "ended", endedAt: now, endReason: projection.plan === null ? "cancelled" : "moved_to_full_price", updatedAt: now });
    return "ended";
  }
  return null;
}
