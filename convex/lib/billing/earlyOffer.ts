/**
 * The early-user offer (the Owner's approval of November 22, 2026; docs/billing/README.md, "Early-user offer").
 *
 *   $249 a month for the first 12 months, for the first 25 companies whose FIRST plan payment succeeds ($199 before
 *   December 30, 2026: a company that bought it then keeps $199, on its own Autumn plan "operate_early").
 *   Then $349, moved automatically at the end of the 12th billing period. A company that ever held a place
 *   never gets the price again, and its place is never handed to anyone else: 15 means 15 ever granted.
 *
 * How a place is used, exactly:
 *
 *   1. Preview. An Owner with no plan, or on Recruiter alone (since December 1, 2026), whose company never paid for
 *      Operate or Expand and never held a place, opens the purchase while fewer than 25 places are used: the purchase is previewed as Autumn's "operate_early_249"
 *      plan ($249). Otherwise it is previewed as "operate" ($349). Nothing is reserved yet.
 *   2. Confirm. When the Owner confirms, the confirming mutation reserves a place. Convex runs mutations
 *      serializably, so this is the one point where two companies racing for the last place are decided:
 *      the second finds 15 used, its purchase is NOT sent at $249, and it is previewed again at $349 with
 *      words saying the last place was just taken. Nobody is charged a price they were not shown.
 *   3. Pay. Only a reserved purchase is attached as "operate_early_249". The place is CLAIMED when Autumn's record
 *      (read by storeAccount after the purchase, a webhook or a refresh) shows an early-user plan active. Autumn
 *      activates a plan on payment by default, so active means the first payment succeeded.
 *   4. Abandon. A reservation whose purchase failed is released at once. One that went to a payment page and
 *      was never paid is released once that page can no longer be paid (RESERVE_MS), or by staff.
 *
 * Used places = claimed + ended + reserved-and-not-expired. A payment that Autumn reports for an early-user plan
 * is always honored (the company pays what it was charged), even if staff released its reservation early.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { AutumnEnv } from "./autumn";
import { AUTUMN, CREDIT_PURCHASE_PLANS, EARLY_BONUS_AGENTS, EARLY_OFFER, earlyCentsOf, earlyPlanOf, isEarlyAutumnPlan, PLANS } from "./catalog";
import type { Projection } from "./projection";
import { FOUNDING_OFFER, enrollmentState, type Campaign } from "../founding/offer";

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/**
 * How long a reserved place waits for its payment. Matches the 24 hours a payment page stays open
 * (PAYMENT_WINDOW in convex/billing.ts). Not yet exercised against Autumn: that Autumn's Stripe checkout
 * session expires within 24 hours is Stripe's default, not something Autumn documents.
 */
export const RESERVE_MS = 24 * HOUR;
/** The one reminder goes this long before the price changes. */
export const REMINDER_BEFORE_MS = 30 * DAY;
/** Autumn's period end and Selestial's 12-month date may differ by rounding; this much is the same day. */
export const PERIOD_SLACK_MS = DAY;

/** `at` plus `months` calendar months in UTC, kept to the last day of a shorter month (Stripe's own rule). */
export function addMonthsUTC(at: number, months: number): number {
  const date = new Date(at);
  const day = date.getUTCDate();
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1, date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds()));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.getTime();
}

export async function offerFor(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, env: AutumnEnv): Promise<Doc<"earlyOffers"> | null> {
  return ctx.db
    .query("earlyOffers")
    .withIndex("by_company_env", (q) => q.eq("companyId", companyId).eq("env", env))
    .unique();
}

/** Places used in this environment: claimed, ended, and reservations still waiting for their payment. */
export async function placesUsed(ctx: QueryCtx | MutationCtx, env: AutumnEnv, now: number): Promise<number> {
  let used = 0;
  for (const state of ["claimed", "ended"] as const) {
    used += (
      await ctx.db
        .query("earlyOffers")
        .withIndex("by_env_state", (q) => q.eq("env", env).eq("state", state))
        .take(200)
    ).length;
  }
  const reserved = await ctx.db
    .query("earlyOffers")
    .withIndex("by_env_state", (q) => q.eq("env", env).eq("state", "reserved"))
    .take(200);
  return used + reserved.filter((row) => row.reservedUntil > now).length;
}

/** Autumn plan ids a Recruiter subscriber pays for without ever paying for Operate or Expand. */
const RECRUITER_ERA_PLANS: ReadonlySet<string> = new Set([AUTUMN.plans.recruiter, AUTUMN.recruiterIntroPlan, ...CREDIT_PURCHASE_PLANS, AUTUMN.messagingTopUpPlan]);

function recruiterOnlyInvoice(invoice: Doc<"billingAccounts">["invoices"][number]): boolean {
  const plans = invoice.planIds ?? [];
  return plans.length > 0 && plans.every((plan) => RECRUITER_ERA_PLANS.has(plan));
}

export type Eligibility = { eligible: boolean; placesLeft: number; reason: "eligible" | "off" | "full" | "held_before" | "paid_before" | "has_plan" | "enrollment_closed" };

/** The Founding Access campaign (convex/lib/founding/offer.ts), or null before one was ever activated. */
export async function foundingCampaign(ctx: QueryCtx | MutationCtx): Promise<(Campaign & { _id: Id<"foundingCampaigns"> }) | null> {
  const row = await ctx.db
    .query("foundingCampaigns")
    .withIndex("by_offer", (q) => q.eq("offerId", FOUNDING_OFFER.id))
    .unique();
  return row ? { _id: row._id, status: row.status, enrollmentStartsAt: row.enrollmentStartsAt, enrollmentEndsAt: row.enrollmentEndsAt, closedAt: row.closedAt } : null;
}

/**
 * Once a Founding Access campaign has been activated, its shared window is part of the offer: after the
 * deadline (or a staff close) no new place is offered, whatever EARLY_OFFER says. Before any activation the
 * rule is unchanged. A company's own live reservation is still honoured, so an Owner who confirmed before
 * the deadline can finish paying inside the reservation's 24 hours.
 */
async function enrollmentClosed(ctx: QueryCtx | MutationCtx, used: number, now: number): Promise<boolean> {
  const campaign = await foundingCampaign(ctx);
  if (!campaign || campaign.status === "draft") return false;
  const state = enrollmentState(campaign, used, now);
  return state === "closed" || state === "closed_deadline" || state === "not_open";
}

/**
 * The offer is sold only once it is switched on: EARLY_OFFER=on on the Convex deployment. Off by default,
 * because the "operate_early_249" plan must exist in Autumn first (cd billing && npx atmn push); attaching a plan
 * Autumn does not know would fail the purchase. While off, every company is offered Operate at $349, nothing
 * shows the offer, and places already held keep working (claims, the month-12 move and reminders still run).
 */
export function earlyOfferOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.EARLY_OFFER?.trim().toLowerCase() === "on";
}

/**
 * Whether this company would be offered the early-user price now. A company that reserved a place itself and has not paid
 * yet keeps its own reservation (it is not counted against it).
 */
export async function eligibility(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, env: AutumnEnv, account: Doc<"billingAccounts"> | null, now: number): Promise<Eligibility> {
  const used = await placesUsed(ctx, env, now);
  const row = await offerFor(ctx, companyId, env);
  const mine = row?.state === "reserved" && row.reservedUntil > now;
  const placesLeft = Math.max(0, EARLY_OFFER.places - used);
  const no = (reason: Eligibility["reason"]): Eligibility => ({ eligible: false, placesLeft, reason });
  // Claimed or ended: the company held a place. A reservation that was never paid (released or expired) is not holding one.
  if (row && (row.state === "claimed" || row.state === "ended")) return no("held_before");
  // Switched off: no new place is offered, though a reservation already made is still honoured.
  if (!earlyOfferOn() && !mine) return no("off");
  if (!mine && (await enrollmentClosed(ctx, used, now))) return no("enrollment_closed");
  // A company on Recruiter alone moving to Operate is offered the place too (the Owner's decision of December 1,
  // 2026): its first payment for Operate. One already on Operate or Expand is not.
  if (account?.plan && account.plan !== "recruiter") return no("has_plan");
  // A company that ever paid for Operate or Expand is not a first payment. Recruiter's own payments, and top-ups
  // bought while on Recruiter, don't count; a paid invoice that doesn't say what it was for is counted, to be safe.
  if (account?.invoices.some((invoice) => invoice.status === "paid" && invoice.cents > 0 && !recruiterOnlyInvoice(invoice))) return no("paid_before");
  if (!mine && placesLeft <= 0) return no("full");
  return { eligible: true, placesLeft, reason: "eligible" };
}

/**
 * Reserves a place for this company's confirmed purchase. Must run inside the confirming mutation: that
 * transaction is the single point where the last place is decided. True when the company holds a place.
 */
export async function reservePlace(ctx: MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; intentId: Id<"billingIntents">; account: Doc<"billingAccounts"> | null; now: number }): Promise<boolean> {
  const verdict = await eligibility(ctx, input.companyId, input.env, input.account, input.now);
  if (!verdict.eligible) return false;
  const row = await offerFor(ctx, input.companyId, input.env);
  const fields = { state: "reserved" as const, intentId: input.intentId, reservedAt: input.now, reservedUntil: input.now + RESERVE_MS, releasedAt: undefined, releaseReason: undefined, releasedBy: undefined, offerVersion: FOUNDING_OFFER.version, updatedAt: input.now };
  if (row) await ctx.db.patch(row._id, fields);
  else await ctx.db.insert("earlyOffers", { companyId: input.companyId, env: input.env, ...fields });
  return true;
}

/** Gives back a place that was reserved and never paid. A claimed place is never released. */
export async function releasePlace(ctx: MutationCtx, row: Doc<"earlyOffers">, reason: string, by: Id<"staff"> | "system", now: number): Promise<boolean> {
  if (row.state !== "reserved") return false;
  await ctx.db.patch(row._id, { state: "released", releasedAt: now, releaseReason: reason.slice(0, 300), releasedBy: by, updatedAt: now });
  return true;
}

/**
 * Called whenever Selestial's copy of Autumn's record is refreshed (storeAccount). Claims a place when the
 * early-user plan shows active, notices the month-12 move once Autumn shows it scheduled, and ends the offer when
 * the company moved to the full price or cancelled. Returns what changed, for the event log.
 */
/**
 * Gives a company that claimed an early-user place its bonus agents, once. It is never taken back by the
 * offer ending: early users keep Quality after their 12 months (the Owner's decision of November 23, 2026).
 */
export async function grantEarlyBonus(ctx: MutationCtx, companyId: Id<"companies">, since: number): Promise<boolean> {
  const company = await ctx.db.get(companyId);
  if (!company) return false;
  const have = company.agentBonuses ?? [];
  const add = EARLY_BONUS_AGENTS.filter((agent) => !have.some((bonus) => bonus.agent === agent));
  if (!add.length) return false;
  await ctx.db.patch(companyId, { agentBonuses: [...have, ...add.map((agent) => ({ agent, reason: "early_user" as const, since }))] });
  return true;
}

/**
 * Whether the first payment after a free trial is on Autumn's record. The plan stays active, and not past due, from the
 * moment the trial ends: Stripe writes the invoice then and charges it about an hour later, so the plan alone says nothing
 * about it. When no paid invoice can be read a day after the trial (RESERVE_MS), the plan still active and not past due is
 * taken as the answer: a card that failed would show as past due by then.
 */
function firstPaymentSeen(invoices: Doc<"billingAccounts">["invoices"], trialEndedAt: number, now: number): boolean {
  if (now >= trialEndedAt + RESERVE_MS) return true;
  return invoices.some((invoice) => invoice.status === "paid" && invoice.cents > 0 && ((invoice.planIds ?? []).length === 0 || invoice.planIds!.some(isEarlyAutumnPlan)) && invoice.createdAt >= trialEndedAt - PERIOD_SLACK_MS);
}

export async function onAccountSynced(ctx: MutationCtx, input: { companyId: Id<"companies">; env: AutumnEnv; projection: Projection; invoices: Doc<"billingAccounts">["invoices"]; now: number }): Promise<"claimed" | "switch_confirmed" | "ended" | null> {
  const { projection, now } = input;
  const row = await offerFor(ctx, input.companyId, input.env);
  // A place claimed before the bonus existed gets it on the next sync.
  if (row?.claimedAt !== undefined) await grantEarlyBonus(ctx, input.companyId, row.claimedAt);
  const onEarly = projection.plan !== null && isEarlyAutumnPlan(projection.autumnPlanId);
  if (onEarly) {
    if (!row || row.state === "reserved" || row.state === "released") {
      // Bought with a free trial (the holiday offer): nothing is paid yet. The place stays held through the trial and
      // its first payment, and is claimed once Autumn shows the plan paid. A first payment that didn't go through
      // keeps it held while Autumn retries.
      const trialEndsAt = projection.subscription.trialEndsAt ?? null;
      const trialWas = row?.trialEndsAt;
      if ((trialEndsAt !== null && trialEndsAt > now) || (trialWas !== undefined && projection.subscription.pastDue)) {
        const until = Math.max(row?.reservedUntil ?? 0, (trialEndsAt ?? now) + RESERVE_MS);
        const hold = { state: "reserved" as const, reservedUntil: until, ...(trialEndsAt !== null ? { trialEndsAt } : {}), releasedAt: undefined, releaseReason: undefined, releasedBy: undefined, updatedAt: now };
        if (row) {
          if (row.state !== "reserved" || row.reservedUntil !== until || (trialEndsAt !== null && row.trialEndsAt !== trialEndsAt)) await ctx.db.patch(row._id, hold);
        } else await ctx.db.insert("earlyOffers", { companyId: input.companyId, env: input.env, reservedAt: now, offerVersion: FOUNDING_OFFER.version, ...hold });
        return null;
      }
      // The trial is over and its first payment isn't in yet: the place stays held, and nothing is said to be paid.
      if (row?.state === "reserved" && trialWas !== undefined && !firstPaymentSeen(input.invoices, trialWas, now)) return null;
      // The first plan payment succeeded. Autumn's subscription start is used when it is plausible for a
      // purchase that just happened; otherwise now. After a free trial the 12 months count from the trial's end,
      // the first paid period. Not yet exercised against Autumn: that `started_at` is the start of the first paid period.
      const started = projection.subscription.startedAt;
      const plausible = started !== null && started <= now && started > now - 40 * DAY ? started : now;
      const startedAt = trialWas !== undefined && trialWas <= now ? Math.max(plausible, trialWas) : plausible;
      // The version the company reserved under is kept; a payment with no reservation takes the current one.
      const fields = { state: "claimed" as const, claimedAt: now, startedAt, offerEndsAt: addMonthsUTC(startedAt, EARLY_OFFER.months), offerVersion: row?.offerVersion ?? FOUNDING_OFFER.version, updatedAt: now };
      if (row) await ctx.db.patch(row._id, fields);
      else await ctx.db.insert("earlyOffers", { companyId: input.companyId, env: input.env, reservedAt: now, reservedUntil: now, ...fields });
      await grantEarlyBonus(ctx, input.companyId, now);
      return "claimed";
    }
    if (row.state === "claimed" && !row.switchConfirmedAt && projection.subscription.scheduledAutumnPlanId === AUTUMN.plans.operate) {
      await ctx.db.patch(row._id, { switchConfirmedAt: now, switchProblem: undefined, switchNextAt: undefined, updatedAt: now });
      return "switch_confirmed";
    }
    if (row.state === "claimed" && row.switchConfirmedAt && projection.subscription.endsAt === null && projection.subscription.scheduledAutumnPlanId !== AUTUMN.plans.operate) {
      // The move that was scheduled is no longer on Autumn's record (for example a cancellation that was taken
      // back cleared it). It is asked for again, under a new key, by the next sweep.
      await ctx.db.patch(row._id, { switchConfirmedAt: undefined, switchRequestedAt: undefined, switchNextAt: undefined, switchAttempts: (row.switchAttempts ?? 0) + 1, updatedAt: now });
      return null;
    }
    return null;
  }
  // A trial that ended without becoming a paid plan (cancelled, or its card check declined) gives the place back.
  if (row?.state === "reserved" && row.trialEndsAt !== undefined) {
    await releasePlace(ctx, row, "The free trial ended without a payment, so the place was given back.", "system", now);
    return null;
  }
  if (row?.state === "claimed") {
    const reason = projection.plan === null ? ("cancelled" as const) : ("moved_to_full_price" as const);
    await ctx.db.patch(row._id, { state: "ended", endedAt: now, endReason: reason, updatedAt: now });
    return "ended";
  }
  return null;
}

/** What the Owner is told about the offer, in one place, so the screen never shows the price when it won't be honored. */
export type OwnerOffer =
  | { kind: "none" }
  | { kind: "available"; placesLeft: number; places: number; monthlyCents: number; fullCents: number; months: number }
  | { kind: "reserved"; until: number; monthlyCents: number; fullCents: number; months: number }
  | { kind: "trial"; startsAt: number; monthlyCents: number; fullCents: number; months: number }
  | { kind: "active"; endsAt: number; monthlyCents: number; fullCents: number; switchScheduled: boolean; ending: boolean };

export async function ownerOffer(ctx: QueryCtx, companyId: Id<"companies">, env: AutumnEnv, account: Doc<"billingAccounts"> | null, now: number): Promise<OwnerOffer> {
  const fullCents = PLANS[EARLY_OFFER.plan].monthlyCents;
  // A company already on the early-user price is told what it pays, which may be an earlier price than the one on sale.
  const paying = { monthlyCents: earlyCentsOf(account?.autumnPlanId), fullCents };
  const row = await offerFor(ctx, companyId, env);
  if (row?.state === "claimed" && row.offerEndsAt && isEarlyAutumnPlan(account?.autumnPlanId)) {
    return { kind: "active", endsAt: row.offerEndsAt, ...paying, switchScheduled: row.switchConfirmedAt !== undefined, ending: account!.subscription.endsAt !== null };
  }
  // In the free trial the early-user price was bought with: it starts when the trial ends.
  if (row?.state === "reserved" && row.trialEndsAt !== undefined && row.reservedUntil > now && isEarlyAutumnPlan(account?.autumnPlanId)) return { kind: "trial", startsAt: row.trialEndsAt, ...paying, months: EARLY_OFFER.months };
  if (account?.plan && account.plan !== "recruiter") return { kind: "none" };
  if (row?.state === "reserved" && row.reservedUntil > now) {
    const purchase = row.intentId ? await ctx.db.get(row.intentId) : null;
    return { kind: "reserved", until: row.reservedUntil, monthlyCents: earlyCentsOf(earlyPlanOf(purchase)), fullCents, months: EARLY_OFFER.months };
  }
  const verdict = await eligibility(ctx, companyId, env, account, now);
  if (!verdict.eligible) return { kind: "none" };
  return { kind: "available", placesLeft: verdict.placesLeft, places: EARLY_OFFER.places, monthlyCents: EARLY_OFFER.monthlyCents, fullCents, months: EARLY_OFFER.months };
}
