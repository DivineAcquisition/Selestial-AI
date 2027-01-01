/**
 * Plans, credits and billing, with Autumn as the authority (convex/lib/billing has the design).
 *
 * The Owner manages the plan, credits and spending controls. Every other member sees only the credit
 * indicator. Each purchase or plan change is an intent: the Owner starts it, Autumn previews it, the Owner
 * confirms the exact charge and date, and only then is anything attached. Its effect is shown only after
 * Autumn reports it (a webhook or a refresh), never because the request was sent.
 */
import { v } from "convex/values";

import { packsHeld, roomFor } from "./lib/aiBudget/ledger";
import { recordCheckoutOpened, recordPlanEnded, recordTrialActivated } from "./acquisition";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { accountFor, agentVerdict, billingState, BLOCK_WORDS, customerIdFor, featureVerdict, verifiedPlan } from "./lib/billing/access";
import { attach, attachBody, finalizeLock, openPortal, previewAttach, setupPayment, updateSubscription, type PreviewData, type RawInvoice } from "./lib/billing/autumn";
import { AGENT_CATALOG, AGENT_IDS, agentReleased, APPROVED_INCLUDED_CREDITS, AUTUMN, BOTH_PLANS_INCLUDE, CREDIT_PACKS, type CreditPack, EARLY_OFFER, earlyCentsOf, earlyPlanOf, FREE_CAP_WORDS, FULL_PLANS, HOLIDAY_OFFER, isComplimentaryAutumnPlan, isEarlyAutumnPlan, isFreeAutumnPlan, isFullPlan, isNoChargeAutumnPlan, lostOnChange, PLAN_FEATURES, PLAN_IDS, planIncludesAgent, planIncludesFeature, PLANS, RECRUITER_INTRO, RETIRED_AGENT_NAMES, type PlanFeature, type PlanId } from "./lib/billing/catalog";
import { isUpgrade, OBJECTIVES, PLAN_LIMITS } from "./lib/subscriptions/plans";
import { assertMaySubscribe, maySubscribe, releaseStates } from "./lib/subscriptions/release";
import { afterPlanStored } from "./lib/subscriptions/sync";
import { offerFor, onAccountSynced, releasePlace, reservePlace } from "./lib/billing/earlyOffer";
import { FREE_FULL_WORDS, freePlaceFor, onFreePlanSynced, releaseFreePlace, reserveFreePlace } from "./lib/billing/freePlaces";
import { returnAllowance } from "./lib/billing/allowance";
import { HOLD_MS, noteExecution } from "./lib/billing/executions";
import { changedOfferWords, offerKey, operateOffer, sameOffer } from "./lib/billing/operateOffer";
import { freeTrial } from "./lib/billing/trial";
import { CARD_WAIT_MS, checkCardThatPaid, CHECK_UNAVAILABLE_WORDS, cardCheckRequired, coveredStart, latestCardCheck, resumeCardWaits } from "./billingCardCheck";
import { openTeamSetup } from "./teamSetup";
import { remaining as remainingRenewals } from "./lib/billing/retention";
import { introFor, onRecruiterSynced, recruiterCredits, releaseIntro, reserveIntro } from "./lib/demo/intro";
import { accessContextFor, entitlementsOf } from "./lib/billing/entitlements";
import { isEnterpriseAutumnPlan } from "./lib/billing/enterprise";
import { onSynced as enterpriseSynced } from "./enterprise";
import { planChangeEffects as effectsOfChange, planChangeWords } from "./lib/billing/planChange";
import { hostedKindOf, hostedKinds, hostedOffered, HOSTED_TTL_MS, planArrived, PRORATION_DRIFT_CENTS, readAnswer, startedWithoutPage, targetPlanOf, termsChanged, trialStartsHere } from "./lib/billing/hosted";
import { closesAt, hostedOnItsWay, pageOffered } from "./lib/billing/hostedPurchase";
import { moveDownRefusal, planMoves } from "./lib/billing/planMoves";
import { effectiveStatus, onboardingOf, onPlanSynced } from "./lib/recruiter/onboarding";
import { settleSetupPurchase } from "./lib/setup/continue";
import type { Projection } from "./lib/billing/projection";
import { TASKS } from "./lib/billing/rateCards";
import { AUTO_TOP_UP_BELOW, AUTO_TOP_UP_MAX_PER_MONTH, creditAutoTopUpWording, holdsBackNext, monthStart, refusedEnough } from "./lib/billing/autoTopUp";
import { cardReadable, cardStatus } from "./lib/billing/card";
import { createPlatformPortalSession, stripeConfig } from "./lib/finance/stripe";
import { portalConfiguration, stripePortalUrl } from "./lib/billing/portal";
import { checkoutFormAvailable, formOpen } from "./lib/billing/checkoutForm";
import { reserveExecution, syncAccount } from "./lib/billing/reserve";
import { purchaseReturnUrl, returnPageFor, type CheckoutOrigin, type ReturnPage } from "./lib/billing/returns";
import { allocateGrants, checkoutState, leastCharge, matchInvoices, orderOf, purchaseReference, UNRESOLVED_STATES, type OpenPurchase } from "./lib/billing/checkout";
import { CHECKOUT_ORIGINS } from "./lib/billing/returns";
import { literals } from "./lib/statuses";
import { blockValidator, DEFAULT_ALERT_PERCENTS, DEFAULT_CONTROLS, EARLIER_DEFAULT_ALERT_PERCENTS, envValidator, storedCardValidator } from "./lib/billing/schema";
import { companyQuery, ownerMutation, ownerQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { appOrigin } from "./lib/invitations";
import { notifyMembers } from "./lib/notify/route";
import { allow } from "./lib/rateLimit";
import { openPlanCancelledWork } from "./lib/texting/offboarding";
import { noticeInApp } from "./lib/activation/notices";
import { activationFailed, onGrantSynced } from "./lib/foundingPartners/grants";

const MINUTE = 60_000;
const ACTIVE_STATES = new Set(["reserving", "reserved"]);

// ── Reservation and settlement (internal) ────────────────────────────────────────────────────────

export const syncTarget = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const state = billingState();
    const company = await ctx.db.get(args.companyId);
    if (!state.connected || !company) return null;
    const account = await accountFor(ctx, company._id, state.env);
    return { env: state.env, customerId: customerIdFor(company._id), companyName: company.name, stripeCustomerId: account?.stripeCustomerId ?? null };
  },
});

export const reserveContext = internalQuery({
  args: { executionId: v.id("aiExecutions") },
  handler: async (ctx, args) => {
    const execution = await ctx.db.get(args.executionId);
    if (!execution) return null;
    const account = await accountFor(ctx, execution.companyId, execution.env);
    return { companyId: execution.companyId, state: execution.state, block: execution.block ?? null, message: execution.message ?? null, syncedAt: account?.syncedAt ?? null, free: isFreeAutumnPlan(account?.autumnPlanId) };
  },
});

/** Release and plan, decided again on the copy of Autumn's record that was just refreshed. */
export const planCheck = internalQuery({
  args: { executionId: v.id("aiExecutions") },
  handler: async (ctx, args) => {
    const execution = (await ctx.db.get(args.executionId))!;
    const company = (await ctx.db.get(execution.companyId))!;
    if (execution.agent === "chat" || execution.agent === "studio" || execution.agent === "services" || execution.agent === "knowledge") {
      const plan = verifiedPlan(company);
      if (!plan) return { ok: false as const, block: "plan" as const, message: "AI work needs an active plan." };
      // Recruiter is a single-agent plan: Company Chat, Creative Studio and research need Operate.
      if (!isFullPlan(plan)) return { ok: false as const, block: "plan" as const, message: "This isn't part of the Recruiter plan. Recruiter's own work runs as usual; Operate includes the rest." };
    } else if (execution.agent === "team-coordinator") {
      // Retired and never released: nothing new runs under its name.
      return { ok: false as const, block: "not_released" as const, message: "Team Coordinator was retired. Its work is Recruiter's and Dispatch's." };
    } else {
      const verdict = agentVerdict(company, execution.agent);
      if (!verdict.ok) return verdict;
    }
    if (execution.feature) {
      const verdict = featureVerdict(company, execution.feature as PlanFeature);
      if (!verdict.ok) return verdict;
    }
    return { ok: true as const };
  },
});

export const beginLock = internalMutation({
  args: { executionId: v.id("aiExecutions") },
  handler: async (ctx, args) => {
    const execution = await ctx.db.get(args.executionId);
    if (!execution || execution.state !== "pending") return null;
    const attempts = execution.lockAttempts + 1;
    const now = Date.now();
    const lockId = `${execution._id}-${attempts}`;
    const expiresAt = now + HOLD_MS[execution.task];
    // Recorded before Autumn is asked, so a crash between the two is found by the sweep and released.
    await ctx.db.patch(execution._id, { state: "reserving", lockId, lockAttempts: attempts, lockExpiresAt: expiresAt, updatedAt: now });
    return { lockId, expiresAt, credits: execution.credits, customerId: customerIdFor(execution.companyId), task: execution.task, agent: execution.agent, rateCardVersion: execution.rateCardVersion };
  },
});

export const lockAnswered = internalMutation({
  args: { executionId: v.id("aiExecutions"), outcome: v.union(v.literal("reserved"), v.literal("denied"), v.literal("paused")), block: v.optional(blockValidator), message: v.optional(v.string()), remaining: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const execution = await ctx.db.get(args.executionId);
    if (!execution) return;
    const now = Date.now();
    if (args.outcome === "reserved") {
      if (execution.state === "reserving") {
        await ctx.db.patch(execution._id, { state: "reserved", updatedAt: now });
        await noteExecution(ctx, execution._id, { kind: "held", credits: execution.credits, note: "Autumn held the credits for this work." });
      }
      return;
    }
    // A hold that may have been made was released by the caller, or returns itself at its expiry.
    await ctx.db.patch(execution._id, { state: args.outcome, block: args.block, message: args.message, settlement: execution.lockId && args.outcome === "paused" ? "released" : execution.settlement, charged: 0, updatedAt: now });
    await noteExecution(ctx, execution._id, { kind: args.outcome === "denied" ? "not_started" : "paused", credits: 0, note: args.message });
    const account = await accountFor(ctx, execution.companyId, execution.env);
    if (!account) return;
    if (args.block === "credits" && (args.remaining ?? 0) <= 0) {
      await notify(ctx, account, "zero_balance", "Selestial Credits ran out, so new AI work is paused. Schedules, records, cleaner links and everything that does not use AI keep working. Buy a top-up or wait for the monthly reset.");
      if (account.credits) await ctx.db.patch(account._id, { credits: { ...account.credits, remaining: 0 } });
    }
    if (args.block === "billing_unavailable") await notify(ctx, account, "billing_unavailable", "Billing could not be checked, so some AI work was paused. Nothing was charged for it.");
  },
});

async function notify(ctx: MutationCtx, account: Doc<"billingAccounts">, kind: Doc<"billingAccounts">["notices"][number]["kind"], text: string) {
  const now = Date.now();
  // One notice of a kind a day is enough.
  if (account.notices.some((row) => row.kind === kind && now - row.at < 24 * 60 * MINUTE)) return;
  await ctx.db.patch(account._id, { notices: [{ kind, at: now, text }, ...account.notices].slice(0, 10) });
  await recordEvent(ctx, { companyId: account.companyId, type: `billing.${kind}`, actor: { kind: "system" }, subject: { table: "billingAccounts", id: account._id }, data: { env: account.env } });
}

const BACKOFF = [1, 5, 15, 60, 180, 360].map((minutes) => minutes * MINUTE);

/** Holds the credits for an execution that was opened in a mutation. True when Autumn verified the hold. */
export const reserve = internalAction({
  args: { executionId: v.id("aiExecutions") },
  handler: async (ctx, args): Promise<boolean> => (await reserveExecution(ctx, args.executionId)).ok,
});

export const settle = internalAction({
  args: { executionId: v.id("aiExecutions") },
  handler: async (ctx, args): Promise<void> => {
    const execution = await ctx.runQuery(internal.billing.settlementOf, { executionId: args.executionId });
    if (!execution || !execution.lockId || (execution.settlement !== "pending_confirm" && execution.settlement !== "pending_release")) return;
    const action = execution.settlement === "pending_confirm" ? "confirm" : "release";
    const answer = await finalizeLock({ customerId: customerIdFor(execution.companyId), lockId: execution.lockId, action, credits: action === "confirm" ? execution.charged : undefined });
    await ctx.runMutation(internal.billing.settleAnswered, { executionId: args.executionId, answer: answer.kind, success: answer.kind === "ok" ? answer.data.success : null, problem: answer.kind === "refused" || answer.kind === "unavailable" ? answer.message : undefined });
    if (action === "confirm") await syncAccount(ctx, execution.companyId);
  },
});

export const settlementOf = internalQuery({
  args: { executionId: v.id("aiExecutions") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.executionId);
    return row ? { companyId: row.companyId, lockId: row.lockId ?? null, settlement: row.settlement, charged: row.charged ?? 0 } : null;
  },
});

export const settleAnswered = internalMutation({
  args: { executionId: v.id("aiExecutions"), answer: v.string(), success: v.union(v.boolean(), v.null()), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.executionId);
    if (!row || (row.settlement !== "pending_confirm" && row.settlement !== "pending_release")) return;
    const confirming = row.settlement === "pending_confirm";
    const now = Date.now();
    if ((args.answer === "ok" && args.success !== false) || args.answer === "replayed") {
      await ctx.db.patch(row._id, { settlement: confirming ? "confirmed" : "released", nextSettleAt: undefined, settleProblem: undefined, updatedAt: now });
      await noteExecution(ctx, row._id, confirming ? { kind: "charged", credits: row.charged ?? 0, note: "Autumn confirmed the charge." } : { kind: "released", credits: 0, note: "Autumn returned the held credits." });
    } else if (args.answer === "degraded") {
      // Autumn accepted it without verifying. Not retried (a retry would only be a replay); listed for reconciliation.
      await ctx.db.patch(row._id, { settlement: "unverified", nextSettleAt: undefined, settleProblem: "Autumn accepted this while degraded and did not verify it.", updatedAt: now });
      await noteExecution(ctx, row._id, { kind: "unverified", note: "Billing was degraded when this settled; it is listed for reconciliation." });
    } else if (args.answer === "refused" || (args.answer === "ok" && args.success === false)) {
      // The lock is gone: it expired, so the credits already went back. Work that completed stays done and is recorded as not billed.
      await ctx.db.patch(row._id, { settlement: confirming ? "unbilled" : "released", nextSettleAt: undefined, settleProblem: args.problem ?? "Autumn no longer had this hold.", updatedAt: now });
      await noteExecution(ctx, row._id, confirming ? { kind: "not_charged", credits: 0, note: "The work finished after its hold expired, so it was not charged." } : { kind: "released", credits: 0, note: "The hold had already expired and its credits went back." });
    } else {
      const attempts = row.settleAttempts + 1;
      if (attempts > BACKOFF.length) await ctx.db.patch(row._id, { settlement: "unverified", settleAttempts: attempts, nextSettleAt: undefined, settleProblem: args.problem ?? "Autumn could not be reached.", updatedAt: now });
      else await ctx.db.patch(row._id, { settleAttempts: attempts, nextSettleAt: now + BACKOFF[attempts - 1], settleProblem: args.problem, updatedAt: now });
    }
  },
});

/** Every few minutes: retries due settlements, and recovers work that stopped part-way. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const settlement of ["pending_confirm", "pending_release"] as const) {
      const due = await ctx.db
        .query("aiExecutions")
        .withIndex("by_settlement_next", (q) => q.eq("settlement", settlement).lte("nextSettleAt", now))
        .take(50);
      for (const row of due) await ctx.scheduler.runAfter(0, internal.billing.settle, { executionId: row._id });
    }
    // A request that stopped between recording the hold and hearing back: release it.
    for (const row of await ctx.db
      .query("aiExecutions")
      .withIndex("by_state_updated", (q) => q.eq("state", "reserving").lt("updatedAt", now - 2 * MINUTE))
      .take(50)) {
      await ctx.db.patch(row._id, { state: "paused", block: "billing_unavailable", message: "The credit hold was not confirmed in time. Nothing was charged.", settlement: "pending_release", nextSettleAt: now, charged: 0, updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.billing.settle, { executionId: row._id });
    }
    // Work that held credits and never reported back: Autumn returns the credits at the hold's expiry.
    for (const row of await ctx.db
      .query("aiExecutions")
      .withIndex("by_state_updated", (q) => q.eq("state", "reserved").lt("updatedAt", now - 5 * MINUTE))
      .take(100)) {
      if ((row.lockExpiresAt ?? 0) < now && row.allowance) {
        // Free setup work that never reported back: nothing was held, and its allowance unit is given back.
        await ctx.db.patch(row._id, { state: "expired", settlement: "none", charged: 0, updatedAt: now });
        await returnAllowance(ctx, row, now);
        await noteExecution(ctx, row._id, { kind: "expired", credits: 0, note: "The work never reported back, so this free setup answer was given back." });
        continue;
      }
      if ((row.lockExpiresAt ?? 0) < now) {
        await ctx.db.patch(row._id, { state: "expired", settlement: "released", charged: 0, settleProblem: "The work did not finish before its hold expired; the credits went back.", updatedAt: now });
        await noteExecution(ctx, row._id, { kind: "expired", credits: 0, note: "The work never reported back, so the hold expired and its credits went back." });
      }
    }
    for (const row of await ctx.db
      .query("aiExecutions")
      .withIndex("by_state_updated", (q) => q.eq("state", "pending").lt("updatedAt", now - 30 * MINUTE))
      .take(100)) {
      await ctx.db.patch(row._id, { state: "canceled", charged: 0, updatedAt: now });
    }
  },
});

// ── Keeping Selestial's copy of Autumn's record ──────────────────────────────────────────────────

/** How long after a read was put aside Autumn is read again: long enough that a burst of webhooks ends in one more read. */
const REREAD_MS = 2_000;

/**
 * Whether this read of Autumn was overtaken. Several run at once (a webhook, the Owner's return, a purchase's own check),
 * and each takes a moment to finish. One started before the read already stored may show the plan as it was before the
 * purchase, and what follows a plan going away (an offer that ends, the Owner told) isn't undone by the next read. So it
 * is put aside, and Autumn is read once more in case it was the newer one after all.
 */
async function supersededRead(ctx: MutationCtx, args: { companyId: Id<"companies">; env: Doc<"billingAccounts">["env"]; readAt?: number }): Promise<boolean> {
  const account = await accountFor(ctx, args.companyId, args.env);
  const now = Date.now();
  if (!account || args.readAt === undefined || account.readAt === undefined || args.readAt >= account.readAt || account.readAt > now) return false;
  if (account.rereadAt === undefined || account.rereadAt <= now) {
    await ctx.db.patch(account._id, { rereadAt: now + REREAD_MS });
    await ctx.scheduler.runAfter(REREAD_MS, internal.billing.syncCompany, { companyId: args.companyId });
  }
  return true;
}

export const storeAccount = internalMutation({
  args: {
    companyId: v.id("companies"),
    env: envValidator,
    customerId: v.string(),
    projection: v.string(),
    invoices: v.string(),
    ledger: v.optional(v.string()),
    /** The card on file as Stripe just reported it (null: none). Left out when Stripe couldn't say, so the stored copy stays. */
    card: v.optional(v.union(v.null(), storedCardValidator)),
    stripeCustomerId: v.optional(v.string()),
    /** When this read of Autumn was started. */
    readAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (await supersededRead(ctx, args)) return;
    const reported = JSON.parse(args.projection) as Projection;
    // An Enterprise plan counts only while its contract does (convex/enterprise.ts); an ended contract's plan is no plan.
    const enterprise = billingState().connected ? await enterpriseSynced(ctx, args.companyId, reported.autumnPlanId ?? null) : { counts: true };
    const projection: Projection = enterprise.counts ? reported : { ...reported, plan: null };
    const rawInvoices = JSON.parse(args.invoices) as RawInvoice[];
    const invoices = rawInvoices.slice(0, 24).map((row) => ({ id: row.id, status: row.status, cents: Math.round(Number(row.total) * 100), currency: row.currency, createdAt: row.created_at, url: row.hosted_invoice_url ?? null, planIds: (row.plan_ids ?? []).slice(0, 10), ...(typeof row.stripe_id === "string" && /^in_\w+$/.test(row.stripe_id) ? { stripeId: row.stripe_id } : {}) }));
    const now = Date.now();
    let account = await accountFor(ctx, args.companyId, args.env);
    const before = account ? { plan: account.plan, endsAt: account.subscription.endsAt } : null;
    const ledger = args.ledger ? (JSON.parse(args.ledger) as Doc<"billingAccounts">["ledger"]) : undefined;
    const fields = { plan: projection.plan, autumnPlanId: projection.autumnPlanId ?? null, subscription: projection.subscription, credits: projection.credits, syncedAt: now, ...(args.readAt !== undefined ? { readAt: args.readAt } : {}), syncProblem: undefined, ...(projection.messaging ? { messaging: { ...projection.messaging, at: now } } : {}), ...(invoices.length ? { invoices } : {}), ...(ledger ? { ledger } : {}), ...(args.card !== undefined ? { card: args.card } : {}), ...(args.stripeCustomerId ? { stripeCustomerId: args.stripeCustomerId } : {}) };
    if (account) await ctx.db.patch(account._id, fields);
    else {
      const id = await ctx.db.insert("billingAccounts", { companyId: args.companyId, env: args.env, customerId: args.customerId, controls: DEFAULT_CONTROLS, alertsSent: { period: "", percents: [] }, notices: [], invoices, ...fields });
      account = (await ctx.db.get(id))!;
    }
    account = (await ctx.db.get(account._id))!;
    // The company's plan is only ever what Autumn reported, for the environment this deployment bills in.
    const company = (await ctx.db.get(args.companyId))!;
    if (billingState().connected && (verifiedPlan(company) ?? null) !== projection.plan) {
      await ctx.db.patch(company._id, { plan: projection.plan ?? undefined });
      await recordEvent(ctx, { companyId: company._id, type: "company.plan_changed", actor: { kind: "system" }, subject: { table: "companies", id: company._id }, data: { from: verifiedPlan(company), to: projection.plan, source: "autumn" } });
      // The plan ended while a texting number is still set up: a work item for Selestial staff, so the number and
      // its fees are not forgotten. It releases nothing; only the Owner's own request can (convex/lib/texting/offboarding.ts).
      if (!projection.plan && verifiedPlan(company)) await openPlanCancelledWork(ctx, company._id, "owner_cancelled");
      // Kept in Selestial's own acquisition records as a cancellation, apart from any purchase.
      if (!projection.plan && verifiedPlan(company)) await recordPlanEnded(ctx, company._id, args.env, verifiedPlan(company), now);
      // The team-limit exemption ends when the company leaves Operate or higher; an Expand invitation it used converts.
      await afterPlanStored(ctx, company._id, projection.plan, now);
    }
    const low = account.controls.lowBalance;
    if (low !== undefined && projection.credits && projection.credits.remaining > 0 && projection.credits.remaining < low) await notify(ctx, account, "low_balance", `Fewer than ${low.toLocaleString("en-US")} credits are left. AI work pauses at zero; buy a top-up or wait for the monthly reset.`);
    if (projection.subscription.pastDue) await notify(ctx, account, "past_due", "The last payment for this plan did not go through. Update the payment method in Plan & usage to keep the plan.");
    await usageAlerts(ctx, account);
    if (billingState().connected) {
      await noteSettledTopUps(ctx, account, now);
      await maybeAutoTopUp(ctx, account, projection, now);
    }
    await closePaidIntents(ctx, args.companyId, args.env, projection, rawInvoices, now);
    await nameStripeInvoices(ctx, args.companyId, invoices);
    await settleHostedPlans(ctx, args.companyId, args.env, projection, rawInvoices, (await ctx.db.get(account._id))!, now);
    // A plan start that was waiting for a card goes on to its $1.00 check once the card is here (convex/billingCardCheck.ts).
    if (billingState().connected) await resumeCardWaits(ctx, { companyId: args.companyId, env: args.env, account, now });
    if (billingState().connected) await subscriptionNotices(ctx, args.companyId, args.env, before, projection, now);
    // A trial counts only once Autumn itself shows it running. Opening the payment page does not.
    if (billingState().connected && projection.plan && projection.subscription.trialEndsAt) {
      await recordTrialActivated(ctx, { companyId: args.companyId, autumnPlanId: projection.autumnPlanId, at: projection.subscription.startedAt ?? now, endsAt: projection.subscription.trialEndsAt });
    }
    // The holiday offer's team setup: opened once Autumn shows the trial bought under it running (convex/teamSetup.ts).
    if (billingState().connected && projection.plan) await openTeamSetup(ctx, { companyId: args.companyId, env: args.env, trialRunning: typeof projection.subscription.trialEndsAt === "number" && projection.subscription.trialEndsAt > now, now });
    // The early-user offer: a place is claimed only here, once Autumn shows the early-user plan paid and active.
    if (billingState().connected) {
      const offer = await onAccountSynced(ctx, { companyId: args.companyId, env: args.env, projection, invoices, now });
      if (offer) await recordEvent(ctx, { companyId: args.companyId, type: `billing.early_offer_${offer}`, actor: { kind: "system" }, subject: { table: "companies", id: args.companyId }, data: { source: "autumn" } });
      // Founding Access: the Owner hears once that the claim is verified. The notice is kept once by its key,
      // so a duplicate or out-of-order webhook that re-runs this sends nothing twice.
      if (offer === "claimed") {
        const row = await offerFor(ctx, args.companyId, args.env);
        if (row) await notifyMembers(ctx, { companyId: args.companyId, event: "founding_claimed", ref: row._id, key: "claimed", now });
      }
    }
    // Founding Partner: the complimentary months start only here, once Autumn shows the plan active; a move away ends them.
    if (billingState().connected) await onGrantSynced(ctx, { companyId: args.companyId, env: args.env, projection, now });
    // The booked-demo introductory Recruiter month: claimed only here, once Autumn shows the $39 plan paid and active.
    if (billingState().connected) {
      const intro = await onRecruiterSynced(ctx, { companyId: args.companyId, env: args.env, projection, now });
      if (intro) await recordEvent(ctx, { companyId: args.companyId, type: `billing.recruiter_intro_${intro}`, actor: { kind: "system" }, subject: { table: "companies", id: args.companyId }, data: { source: "autumn" } });
    }
    // Recruiter Free: one of its 15 places is claimed for good once Autumn shows the plan active.
    if (billingState().connected) await onFreePlanSynced(ctx, { companyId: args.companyId, env: args.env, projection, now });
    // A Recruiter purchase confirmed late (the Owner closed the tab, or the payment took time): its guided setup opens now.
    await onPlanSynced(ctx, args.companyId, now);
    // A plan bought from company setup: the workspace the Owner asked for is built once, from here, whether or not their
    // browser is still open (lib/setup/continue.ts). A plan bought anywhere else changes nothing in setup.
    if (billingState().connected) await settleSetupPurchase(ctx, args.companyId, now);
    // Funds arrived (a purchase paid on Stripe's page, an automatic top-up): messages that waited are checked again and sent.
    if (projection.messaging && projection.messaging.remaining > 0) await ctx.scheduler.runAfter(0, internal.messagingBilling.releaseHeld, { companyId: args.companyId });
  },
});

/**
 * Messaging top-ups get Stripe's id for their invoice as soon as Autumn's list shows it, beside Autumn's own: a refund or
 * a dispute comes from Stripe and names only that one (convex/messagingFunds.ts paymentEvent).
 */
async function nameStripeInvoices(ctx: MutationCtx, companyId: Id<"companies">, invoices: Doc<"billingAccounts">["invoices"]): Promise<void> {
  const stripeIdOf = new Map(invoices.filter((row) => row.stripeId !== undefined).map((row) => [row.id, row.stripeId!]));
  if (!stripeIdOf.size) return;
  const topUps = await ctx.db
    .query("messagingTopUps")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(24);
  for (const row of topUps) {
    const stripeInvoiceId = row.stripeInvoiceId === undefined && row.invoiceId !== undefined ? stripeIdOf.get(row.invoiceId) : undefined;
    if (stripeInvoiceId) await ctx.db.patch(row._id, { stripeInvoiceId });
  }
}

/** Whether an accepted retention offer still has discounted renewals to come (convex/cancellation.ts). */
export async function discountRunning(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, env: Doc<"billingIntents">["env"], now: number): Promise<boolean> {
  const rows = await ctx.db
    .query("retentionOffers")
    .withIndex("by_company_accepted", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(5);
  return rows.some((row) => row.env === env && row.state !== "failed" && remainingRenewals(row.renewals, now).length > 0);
}

/**
 * The Owner's confirmations of a cancellation, a reactivation and the end of access, sent only when Autumn's
 * record itself shows the change (never because a button was pressed). Each is keyed by the date it is about,
 * so a duplicate or out-of-order webhook that re-runs this sync sends nothing twice. Out-of-order events can't
 * reverse anything here: the record read back from Autumn is the current one, whatever the event said.
 */
async function subscriptionNotices(ctx: MutationCtx, companyId: Id<"companies">, env: Doc<"billingIntents">["env"], before: { plan: Projection["plan"]; endsAt: number | null } | null, projection: Projection, now: number) {
  if (!before) return;
  const endsAt = projection.subscription.endsAt;
  const ref = companyId as string;
  if (projection.plan && before.plan && before.endsAt === null && endsAt !== null) {
    await notifyMembers(ctx, { companyId, event: "plan_subscription", ref, key: `cancel_scheduled:${endsAt}`, facts: { kind: "cancel_scheduled", endsAt, env }, now });
    await recordEvent(ctx, { companyId, type: "billing.cancel_scheduled", actor: { kind: "system" }, subject: { table: "companies", id: companyId }, data: { endsAt, source: "autumn" } });
  }
  if (projection.plan && before.plan && before.endsAt !== null && endsAt === null) {
    await notifyMembers(ctx, { companyId, event: "plan_subscription", ref, key: `reactivated:${before.endsAt}`, facts: { kind: "reactivated", periodEnd: projection.subscription.periodEnd, env }, now });
    await recordEvent(ctx, { companyId, type: "billing.reactivated", actor: { kind: "system" }, subject: { table: "companies", id: companyId }, data: { source: "autumn" } });
  }
  if (!projection.plan && before.plan) {
    // A plan canceled for being unpaid already told the Owner (plan_access "canceled"): not told twice.
    const unpaid = (
      await ctx.db
        .query("billingDunning")
        .withIndex("by_company_resolved", (q) => q.eq("companyId", companyId).gte("resolvedAt", now - 2 * 86_400_000))
        .take(10)
    ).some((row) => row.resolution === "canceled");
    if (unpaid) return;
    await notifyMembers(ctx, { companyId, event: "plan_subscription", ref, key: `ended:${before.endsAt ?? Math.floor(now / 86_400_000)}`, facts: { kind: "ended", endedAt: before.endsAt ?? now, env }, now });
  }
}

/**
 * How far back purchases are still matched to their invoices: as far back as Billing lists them as open
 * (`openPurchases`). An invoice that shows up late, or was missed by an earlier sync, still closes its purchase.
 */
const OPEN_PURCHASE_WINDOW = 7 * 24 * 60 * MINUTE;

/**
 * Purchases that left for the payment page, or whose outcome billing never confirmed, are closed here once
 * Autumn's own record shows them: the plan for a plan change, a paid invoice for a top-up. Each invoice
 * closes one purchase. Purchases Autumn charged directly claim their invoice first, so a later purchase's
 * invoice is never taken for an earlier one that was abandoned.
 */
async function closePaidIntents(ctx: MutationCtx, companyId: Id<"companies">, env: Doc<"billingIntents">["env"], projection: Projection, invoices: RawInvoice[], now: number) {
  const recent = (
    await ctx.db
      .query("billingIntents")
      .withIndex("by_company_created", (q) => q.eq("companyId", companyId).gt("createdAt", now - OPEN_PURCHASE_WINDOW))
      .order("desc")
      .take(60)
  )
    .filter((row) => row.env === env)
    .reverse();
  const claimed = new Set(recent.map((row) => row.invoiceId).filter((id): id is string => id !== undefined));
  const isTopUp = (row: Doc<"billingIntents">) => row.kind === "top_up" || row.kind === "messaging_top_up";
  // Purchases still owed an invoice: charged directly ("done") without one yet, waiting on a payment page, or sent
  // with no answer. Matched by the order id on the invoice first, never by guesswork when two could own it.
  const waiting = recent.filter((row) => isTopUp(row) && row.invoiceId === undefined && (row.stage === "done" || row.stage === "payment_needed" || (row.stage === "failed" && (row.unconfirmed || row.hosted?.closedAt !== undefined))));
  const open: OpenPurchase[] = waiting.map((row) => ({ id: row._id, kind: row.kind as OpenPurchase["kind"], planId: row.planId ?? null, quantity: row.quantity ?? null, createdAt: row.createdAt, chargedDirectly: row.stage === "done", closed: row.hosted?.closedAt !== undefined, stripeInvoiceId: row.stripeInvoiceId ?? null, confirmedCents: row.preview?.dueNowCents ?? null }));
  const { matches, ambiguous, how } = matchInvoices(open, invoices, claimed);
  for (const intent of waiting) {
    const invoice = matches.get(intent._id);
    if (!invoice) {
      if (ambiguous.has(intent._id) && intent.reconcile !== "ambiguous") {
        // Left open for support (an Operations incident lists it): the payment is not guessed, and nothing is granted twice.
        await ctx.db.patch(intent._id, { reconcile: "ambiguous", updatedAt: now });
        await recordEvent(ctx, { companyId, type: "billing.reconcile_ambiguous", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.kind, planId: intent.planId ?? null } });
      }
      continue;
    }
    // A hosted page can be paid with a discount or in another currency Selestial never offered. The payment is real, but it
    // isn't what was bought: it is claimed for this purchase, never marked paid, and staff decide.
    if (intent.hosted && (Number(invoice.total) + 0.001 < leastCharge({ kind: intent.kind as OpenPurchase["kind"], planId: intent.planId ?? null, quantity: intent.quantity ?? null }) || (intent.preview && invoice.currency.toLowerCase() !== intent.preview.currency.toLowerCase()))) {
      if (intent.reconcile !== "stuck") {
        await ctx.db.patch(intent._id, { stage: "done", url: undefined, reconcile: "stuck", problem: "This payment isn't the amount this purchase costs, so support is checking it. Please don't pay again.", updatedAt: now });
        await recordEvent(ctx, { companyId, type: "billing.hosted_total_mismatch", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.kind, env } });
      }
      continue;
    }
    const closing = intent.stage !== "done";
    const stripeInvoiceId = intent.stripeInvoiceId ?? stripeInvoiceOf(invoice) ?? undefined;
    await ctx.db.patch(intent._id, { invoiceId: invoice.id, ...(stripeInvoiceId ? { stripeInvoiceId } : {}), paidAt: intent.paidAt ?? now, reconcile: undefined, ...(closing ? { stage: "done" as const, url: undefined, problem: undefined, unconfirmed: undefined } : {}), updatedAt: now });
    await funnelStep(ctx, { ...intent, paidAt: now }, "payment_verified", { match: how.get(intent._id) ?? "unique" });
    if (closing) await recordEvent(ctx, { companyId, type: `billing.${intent.kind}_done`, actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { planId: intent.planId ?? null, source: "autumn" } });
    if (closing && intent.stage === "failed") await funnelStep(ctx, intent, "recovered");
    // Paid on a hosted page: read a set number of times more until what it bought shows, then staff hear about it.
    if (intent.hosted && intent.kind === "top_up") await ctx.scheduler.runAfter(MINUTE, internal.billingHosted.check, { intentId: intent._id, step: 0, mode: "settle" });
    // The funds it bought are recorded paid only now, with their invoice, so a refund of it is matched (platform review P4-046).
    if (intent.kind === "messaging_top_up") {
      const topUp = await ctx.db.query("messagingTopUps").withIndex("by_intent", (q) => q.eq("intentId", intent._id)).first();
      if (topUp && !topUp.invoiceId) await ctx.db.patch(topUp._id, { invoiceId: invoice.id });
      await ctx.scheduler.runAfter(0, internal.messagingFunds.purchaseAnswered, { intentId: intent._id, paid: true, url: invoice.hosted_invoice_url ?? undefined });
    }
  }
  // A credit pack is added once Autumn's purchased-credit grant shows it, counted from what was granted when the Owner confirmed.
  const packs = (
    await Promise.all(recent.filter((row) => row.kind === "top_up").map((row) => ctx.db.get(row._id)))
  ).filter((row): row is Doc<"billingIntents"> => row !== null && row.kind === "top_up");
  const granted = projection.credits?.purchased.granted;
  if (granted !== undefined) {
    const done = allocateGrants(packs.map((row) => ({ id: row._id, quantity: row.quantity ?? 0, createdAt: row.createdAt, baseline: row.grantBaseline ?? null, fulfilled: row.fulfilledAt !== undefined, paid: row.paidAt !== undefined })), granted);
    for (const row of packs) {
      if (row.fulfilledAt !== undefined || row.paidAt === undefined) continue;
      // A purchase from before baselines were kept has only its invoice as evidence; it is treated as before.
      if (done.has(row._id) || row.grantBaseline === undefined) {
        await ctx.db.patch(row._id, { fulfilledAt: now });
        await funnelStep(ctx, row, "fulfilled");
      }
    }
  }
  for (const intent of recent) {
    if (intent.kind !== "plan_change" || intent.hosted) continue;
    if (intent.stage !== "payment_needed" && !(intent.stage === "failed" && intent.unconfirmed)) continue;
    if (projection.plan !== intent.planId && projection.subscription.scheduledPlan !== intent.planId) continue;
    await ctx.db.patch(intent._id, { stage: "done", url: undefined, problem: undefined, unconfirmed: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId, type: `billing.${intent.kind}_done`, actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { planId: intent.planId ?? null, source: "autumn" } });
  }
}

/**
 * Plans bought on a hosted page. Two facts are kept apart: Autumn's paid invoice for this order (`paidAt`), and the exact
 * plan on Autumn's record (`fulfilledAt`). The Owner reads "active" once both are there, or the plan alone when nothing
 * was due (a trial). Neither the page nor the address they came back to counts for anything.
 */
async function settleHostedPlans(ctx: MutationCtx, companyId: Id<"companies">, env: Doc<"billingIntents">["env"], projection: Projection, invoices: RawInvoice[], account: Doc<"billingAccounts">, now: number) {
  const recent = (
    await ctx.db
      .query("billingIntents")
      .withIndex("by_company_created", (q) => q.eq("companyId", companyId).gt("createdAt", now - OPEN_PURCHASE_WINDOW))
      .order("desc")
      .take(60)
  ).filter((row) => row.env === env);
  const waiting = recent.filter((row) => row.kind === "plan_change" && row.hosted !== undefined && row.fulfilledAt === undefined && (row.stage === "payment_needed" || row.stage === "done" || (row.stage === "failed" && (row.unconfirmed || row.hosted.closedAt !== undefined))));
  if (!waiting.length) return;
  // Open purchases first: one whose page was closed is looked at last, and never on the strength of the plan alone, which
  // a later purchase may have brought.
  const isClosed = (row: Doc<"billingIntents">) => row.hosted?.closedAt !== undefined;
  waiting.sort((a, b) => Number(isClosed(a)) - Number(isClosed(b)));
  const claimed = new Set(recent.map((row) => row.invoiceId).filter((id): id is string => id !== undefined));
  const paid = invoices.filter((row) => row.status === "paid" && !claimed.has(row.id));
  const due = (row: Doc<"billingIntents">) => (row.preview?.dueNowCents ?? 0) > 0;
  /** Other purchases of the same plan that were sent, hosted or not: any of them could be the one that was paid. */
  const others = (row: Doc<"billingIntents">) => recent.filter((other) => other._id !== row._id && other.kind === "plan_change" && targetPlanOf(other) === targetPlanOf(row) && (other.stage === "done" || other.stage === "payment_needed" || other.stage === "submitting"));
  for (const intent of waiting) {
    const target = targetPlanOf(intent);
    let invoiceId = intent.invoiceId;
    if (invoiceId === undefined && due(intent)) {
      const exact = paid.find((row) => !claimed.has(row.id) && (orderOf(row) === intent._id || (intent.stripeInvoiceId !== undefined && row.stripe_id === intent.stripeInvoiceId)));
      // Untagged: only when one invoice names the plan since the purchase began, and no other purchase could own it.
      const loose = exact ? [] : paid.filter((row) => !claimed.has(row.id) && orderOf(row) === null && (row.plan_ids ?? []).includes(target) && row.created_at >= intent.createdAt && Number(row.total) > 0);
      const rival = isClosed(intent) ? others(intent).length > 0 : waiting.some((other) => other._id !== intent._id && !isClosed(other) && other.invoiceId === undefined && targetPlanOf(other) === target);
      const found = exact ?? (loose.length === 1 && !rival ? loose[0] : undefined);
      if (found) {
        invoiceId = found.id;
        claimed.add(found.id);
        // Autumn started the plan on it, so it is honoured; an amount well under what was reviewed (a promotion code) is noted.
        if (Number(found.total) * 100 < (intent.preview?.dueNowCents ?? 0) - PRORATION_DRIFT_CENTS) await recordEvent(ctx, { companyId, type: "billing.hosted_total_mismatch", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.kind, env } });
      }
    }
    const newlyPaid = intent.paidAt === undefined && invoiceId !== undefined;
    const onPlan = planArrived(target, { autumnPlanId: projection.autumnPlanId, scheduledAutumnPlanId: projection.subscription.scheduledAutumnPlanId });
    const arrived = onPlan && (!isClosed(intent) || invoiceId !== undefined || (!due(intent) && others(intent).length === 0));
    const fulfilled = arrived && (invoiceId !== undefined || !due(intent));
    // Nothing new: still unpaid, or on the plan with its invoice still to come (which was already said and is being read for).
    if (!newlyPaid && !fulfilled && (!arrived || intent.stage === "done")) continue;
    await ctx.db.patch(intent._id, {
      // Paid, or already on the plan: the page is used up and never offered again.
      stage: "done",
      url: undefined,
      problem: undefined,
      unconfirmed: undefined,
      ...(newlyPaid ? { invoiceId, paidAt: now } : {}),
      ...(fulfilled ? { fulfilledAt: now, reconcile: undefined } : {}),
      updatedAt: now,
    });
    if (newlyPaid) await funnelStep(ctx, intent, "payment_verified");
    if (intent.stage === "failed") await funnelStep(ctx, intent, "recovered");
    if (fulfilled) {
      await funnelStep(ctx, intent, "fulfilled");
      await recordEvent(ctx, { companyId, type: "billing.plan_change_done", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { planId: intent.planId ?? null, source: "autumn" } });
      await checkCardThatPaid(ctx, { intent, account, now });
    } else if (newlyPaid || intent.stage !== "done") await ctx.scheduler.runAfter(MINUTE, internal.billingHosted.check, { intentId: intent._id, step: 0, mode: "settle" });
  }
}

/** Checkout steps, counted once per purchase (the billing.checkout_* events). Sandbox and live are told apart by `env`; nothing about the card or amount is kept. */
export const FUNNEL_STEPS = ["opened", "preview_ready", "method_needed", "submitted", "form_opened", "page_opened", "page_closed", "bank_action", "payment_verified", "fulfilled", "failed", "recovered"] as const;
type FunnelStep = (typeof FUNNEL_STEPS)[number];
export async function funnelStep(ctx: MutationCtx, intent: Doc<"billingIntents">, step: FunnelStep, extra: Record<string, string> = {}) {
  const fresh = await ctx.db.get(intent._id);
  if (!fresh || (fresh.funnel ?? []).includes(step)) return;
  await ctx.db.patch(fresh._id, { funnel: [...(fresh.funnel ?? []), step] });
  await recordEvent(ctx, { companyId: fresh.companyId, type: `billing.checkout_${step}`, actor: { kind: "system" }, subject: { table: "billingIntents", id: fresh._id }, data: { kind: fresh.kind, env: fresh.env, automatic: fresh.automatic === true, origin: fresh.origin ?? null, ...extra } });
}

async function usageAlerts(ctx: MutationCtx, account: Doc<"billingAccounts">) {
  const credits = account.credits;
  if (!credits || credits.included.granted <= 0) return;
  const period = String(credits.nextResetAt ?? "");
  const used = Math.round((100 * (credits.included.granted - credits.included.remaining)) / credits.included.granted);
  const sent = account.alertsSent.period === period ? account.alertsSent.percents : [];
  // An account still on the earlier default (never set by an Owner) alerts at the current levels.
  const levels = account.controls.alertPercents.join() === EARLIER_DEFAULT_ALERT_PERCENTS.join() ? DEFAULT_ALERT_PERCENTS : account.controls.alertPercents;
  const crossed = levels.filter((percent) => used >= percent && !sent.includes(percent));
  if (!crossed.length) {
    if (account.alertsSent.period !== period) await ctx.db.patch(account._id, { alertsSent: { period, percents: [] } });
    return;
  }
  const top = Math.max(...crossed);
  await ctx.db.patch(account._id, { alertsSent: { period, percents: [...sent, ...crossed] }, notices: [{ kind: "usage_alert" as const, at: Date.now(), text: `This company has used ${top}% of this month's included credits.` }, ...account.notices].slice(0, 10) });
  await recordEvent(ctx, { companyId: account.companyId, type: "billing.usage_alert", actor: { kind: "system" }, subject: { table: "billingAccounts", id: account._id }, data: { percent: top } });
}

export const syncFailed = internalMutation({
  args: { companyId: v.id("companies"), env: envValidator, problem: v.string() },
  handler: async (ctx, args) => {
    const account = await accountFor(ctx, args.companyId, args.env);
    if (account) await ctx.db.patch(account._id, { syncProblem: args.problem.slice(0, 300) });
  },
});

export const syncCompany = internalAction({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<void> => {
    await syncAccount(ctx, args.companyId);
  },
});

/** An Autumn webhook, verified by the HTTP route. It only says "look again": the record is read back from Autumn. */
export const webhookReceived = internalMutation({
  args: { deliveryId: v.string(), type: v.string(), customerId: v.optional(v.string()), featureId: v.optional(v.string()), quantity: v.optional(v.number()), invoiceId: v.optional(v.string()), invoiceUrl: v.optional(v.string()), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const state = billingState();
    if (!state.connected) return;
    const seen = await ctx.db
      .query("billingWebhooks")
      .withIndex("by_env_delivery", (q) => q.eq("env", state.env).eq("deliveryId", args.deliveryId))
      .first();
    if (seen) return;
    const account = args.customerId
      ? await ctx.db
          .query("billingAccounts")
          .withIndex("by_env_customer", (q) => q.eq("env", state.env).eq("customerId", args.customerId!))
          .first()
      : null;
    await ctx.db.insert("billingWebhooks", { env: state.env, deliveryId: args.deliveryId.slice(0, 200), type: args.type.slice(0, 80), customerId: args.customerId?.slice(0, 200), companyId: account?.companyId, receivedAt: Date.now() });
    if (account) await ctx.scheduler.runAfter(0, internal.billing.syncCompany, { companyId: account.companyId });
    // Automatic top-ups of the messaging balance: recorded for the Owner's history, or a failure they are told about.
    if (account && args.featureId === AUTUMN.messaging && (args.type === "billing.auto_topup_succeeded" || args.type === "billing.auto_topup_failed")) {
      await ctx.scheduler.runAfter(0, internal.messagingFunds.autoTopUpEvent, { companyId: account.companyId, succeeded: args.type === "billing.auto_topup_succeeded", quantity: args.quantity, invoiceId: args.invoiceId, invoiceUrl: args.invoiceUrl, reason: args.reason });
    }
  },
});

/**
 * The retired staff-set plans ("growth", "scale") granted chat allowances and nothing was ever charged
 * for them. They grant nothing now; this clears them so only Autumn's verified plan remains. Run once:
 * `npx convex run billing:clearLegacyPlans`.
 */
export const clearLegacyPlans = internalMutation({
  args: {},
  handler: async (ctx) => {
    let cleared = 0;
    for (const company of await ctx.db.query("companies").take(5000)) {
      if (company.plan !== "growth" && company.plan !== "scale") continue;
      await ctx.db.patch(company._id, { plan: undefined });
      await recordEvent(ctx, { companyId: company._id, type: "company.plan_changed", actor: { kind: "system" }, subject: { table: "companies", id: company._id }, data: { from: company.plan, to: null, source: "legacy_plan_retired" } });
      cleared += 1;
    }
    return { cleared };
  },
});

// ── The Owner's purchases and changes ────────────────────────────────────────────────────────────

export function connectedOrRefuse() {
  const state = billingState();
  if (!state.connected) throw userError("Billing isn’t available yet.", "limit");
  return state;
}

/**
 * The approved credit packs on sale (lib/billing/catalog.ts CREDIT_PACKS). BILLING_TOP_UP_PACKS is the switch:
 * unset (the default) means none, "on" all four, or a list of credit amounts (e.g. "185,480") those packs only.
 * It is turned on once the pack plans are in Autumn's catalog. It can never offer a size that was not approved.
 */
export function topUpPacks(): CreditPack[] {
  const state = billingState();
  if (!state.connected || !state.card) return [];
  const raw = (process.env.BILLING_TOP_UP_PACKS ?? "").trim().toLowerCase();
  if (!raw) return [];
  if (raw === "on") return [...CREDIT_PACKS];
  const sizes = new Set(raw.split(",").map((value) => Number(value.trim())));
  return CREDIT_PACKS.filter((pack) => sizes.has(pack.credits));
}

export async function startIntent(ctx: MutationCtx & { companyId: Id<"companies">; member: Doc<"members"> }, fields: { kind: Doc<"billingIntents">["kind"]; planId?: string; quantity?: number; stage: "previewing" | "submitting"; offer?: "early" | "recruiter_intro" | "recruiter_free" | "founding_partner"; trialDays?: number; promo?: string; flowId?: Id<"cancelFlows">; returnTo?: ReturnPage; origin?: CheckoutOrigin; atRenewal?: boolean }) {
  const state = connectedOrRefuse();
  // One payment page at a time for a kind of purchase: a second click, another tab or another pack gets the open one back,
  // to finish or start over, never a second page that could also be paid.
  const started = Date.now();
  const onItsWay = fields.stage === "previewing" ? await hostedOnItsWay(ctx, { companyId: ctx.companyId, env: state.env, kind: fields.kind, now: started }) : null;
  if (onItsWay) {
    if (onItsWay.dismissedAt !== undefined) await ctx.db.patch(onItsWay._id, { dismissedAt: undefined });
    return onItsWay._id;
  }
  // Whether it is paid on the provider's own page is decided once, here, and kept with the purchase (lib/billing/hosted.ts).
  const holding = fields.stage === "previewing" ? await accountFor(ctx, ctx.companyId, state.env) : null;
  const hostedKind = fields.stage === "previewing" ? hostedKindOf(fields, { plan: holding?.plan ?? null, autumnPlanId: holding?.autumnPlanId }) : null;
  const hosted = hostedKind && hostedKinds().has(hostedKind) ? { kind: hostedKind } : null;
  if (!(await allow(ctx, `billing:${ctx.companyId}`, 20, 10 * MINUTE))) throw userError("That is a lot of billing requests in a few minutes. Wait a moment and try again.", "limit");
  const now = Date.now();
  const intentId = await ctx.db.insert("billingIntents", { companyId: ctx.companyId, env: state.env, kind: fields.kind, planId: fields.planId, quantity: fields.quantity, memberId: ctx.member._id, stage: fields.stage, createdAt: now, updatedAt: now, ...(fields.offer ? { offer: fields.offer } : {}), ...(fields.offer === "early" ? { offerPlanId: AUTUMN.earlyPlan } : {}), ...(fields.trialDays ? { trialDays: fields.trialDays } : {}), ...(fields.promo ? { promo: fields.promo } : {}), ...(fields.flowId ? { flowId: fields.flowId } : {}), ...(fields.returnTo ? { returnTo: fields.returnTo } : {}), ...(fields.origin ? { origin: fields.origin } : {}), ...(hosted ? { hosted } : {}), ...(fields.atRenewal ? { atRenewal: true } : {}) });
  await recordEvent(ctx, { companyId: ctx.companyId, type: `billing.${fields.kind}_started`, actor: byMember(ctx), subject: { table: "billingIntents", id: intentId }, data: { planId: fields.planId ?? null, quantity: fields.quantity ?? null } });
  await ctx.scheduler.runAfter(0, internal.billing.runIntent, { intentId });
  return intentId;
}

export const startPlanChange = ownerMutation({
  // Essentials and Expand are known plans; whether this company may start one is decided below, on the server.
  // `from: "setup"` only decides where a hosted payment page returns (setup, which waits for billing to confirm);
  // the price, offer, card check and every rule below are the same for every route.
  // Recruiter is here only as a move down at renewal: a first Recruiter plan starts on its own page (convex/recruiterOffer.ts).
  args: { plan: v.union(v.literal("essentials"), v.literal("operate"), v.literal("expand"), v.literal("recruiter")), from: v.optional(v.literal("setup")) },
  handler: async (ctx, args) => startPlanChangeFor(ctx, args),
});

/** The plan purchase every route shares (Plan & Usage, setup's plan step): one set of rules, decided on the server. */
export async function startPlanChangeFor(ctx: MutationCtx & { companyId: Id<"companies">; company: Doc<"companies">; member: Doc<"members"> }, args: { plan: PlanId; from?: "setup" }): Promise<Id<"billingIntents">> {
    const state = connectedOrRefuse();
    const account = await accountFor(ctx, ctx.companyId, state.env);
    if (args.plan === "recruiter" && (!account?.plan || isFreeAutumnPlan(account.autumnPlanId))) throw userError("Start Recruiter from its own page. Nothing was charged.");
    // A complimentary Founding Partner grant reads as Operate; choosing Operate itself is the Owner's explicit move to paying.
    const complimentary = isComplimentaryAutumnPlan(account?.autumnPlanId);
    if (account?.plan === args.plan && !account.subscription.scheduledPlan && !complimentary) throw userError(`This company is already on ${PLANS[args.plan].name}.`);
    // A smaller plan waits for the renewal: one set of rules, here and again at confirmation (lib/billing/planMoves.ts).
    const down = !!account?.plan && account.plan !== args.plan && !isUpgrade(account.plan, args.plan);
    if (down) {
      const refusal = await moveDownRefusal(ctx, ctx.company, account, args.plan);
      if (refusal) throw userError(refusal);
    }
    // A plan the company may not start (its release state: lib/subscriptions/release.ts) can only be kept, by undoing a
    // scheduled move away from it, never newly bought. Expand on its waitlist is refused here for every route.
    else if (account?.plan !== args.plan && args.plan !== "recruiter") await assertMaySubscribe(ctx, ctx.company, args.plan);
    // A retention discount is tied to the current plan's price: changing plan while it runs would end it unseen.
    if (account?.plan && (await discountRunning(ctx, ctx.companyId, state.env, Date.now()))) throw userError("Your subscription discount applies to your current plan until its last discounted payment. You can change plans after that, or write to support@selestial.io.");
    // The one Operate offer calculation (lib/billing/operateOffer.ts): the early-user price, the trial and the holiday
    // offer, exactly as the plan card showed them. Nothing is reserved yet: that happens when the Owner confirms.
    const offer = args.plan === "operate" ? await operateOffer(ctx, { companyId: ctx.companyId, env: state.env, account, now: Date.now() }) : null;
    // Launch has the same free trial, and no other offer (lib/billing/trial.ts).
    const launchTrial = args.plan === "essentials" && !down ? await freeTrial(ctx, { companyId: ctx.companyId, env: state.env, account }) : null;
    const trialDays = offer?.trialDays ?? (launchTrial?.eligible ? launchTrial.days : null);
    if (down) return startIntent(ctx, { kind: "plan_change", planId: args.plan, stage: "previewing", returnTo: "billing", origin: "plan", atRenewal: true });
    return startIntent(ctx, { kind: "plan_change", planId: args.plan, stage: "previewing", ...(offer?.offer ? { offer: offer.offer } : {}), ...(trialDays ? { trialDays } : {}), ...(offer?.promo ? { promo: offer.promo } : {}), ...(args.from === "setup" ? { returnTo: "setup" as const, origin: "plan" as const } : {}) });
}

/** The company's Owner accepts the Enterprise offer staff made: the same confirmed request as any plan, at the contract's price. */
export const acceptEnterprise = ownerMutation({
  args: {},
  handler: async (ctx) => {
    connectedOrRefuse();
    const offered = await ctx.db
      .query("enterpriseContracts")
      .withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", "offered"))
      .first();
    if (!offered?.autumnPlanId) throw userError("There is no Enterprise offer to accept. Selestial will send one when your contract is ready.", "not_found");
    if (offered.startsAt > Date.now()) throw userError(`This offer opens on ${new Date(offered.startsAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}.`);
    return startIntent(ctx, { kind: "plan_change", planId: offered.autumnPlanId, stage: "previewing" });
  },
});

export const startTopUp = ownerMutation({
  /** `origin`: where the Owner opened the checkout, so it returns them there (lib/billing/returns.ts). */
  args: { credits: v.optional(v.number()), origin: v.optional(literals(CHECKOUT_ORIGINS)) },
  handler: async (ctx, args) => {
    const state = connectedOrRefuse();
    // Opened without a pack (Usage, the low-credit notice): the middle pack on sale is selected, and the Owner can change it before paying.
    const packs = topUpPacks();
    let pack = args.credits === undefined ? packs[Math.floor(packs.length / 2)] : packs.find((row) => row.credits === args.credits);
    if (!pack) throw userError("That top-up is not offered.");
    const account = await accountFor(ctx, ctx.companyId, state.env);
    if (!account?.plan) throw userError("Top-ups add credits to an active plan. Choose a plan first.");
    // Recruiter Free has its monthly allowance only: more credits come with a paid plan.
    if (isFreeAutumnPlan(account.autumnPlanId)) throw userError(FREE_CAP_WORDS);
    let held = await packsHeld(ctx, ctx.companyId, Date.now(), pack.credits);
    // Nobody chose the size, so the largest that can be used this month is offered instead.
    for (const smaller of args.credits === undefined && held ? packs.filter((row) => row.credits < pack!.credits).sort((a, b) => b.credits - a.credits) : []) {
      if (!(held = await packsHeld(ctx, ctx.companyId, Date.now(), smaller.credits))) {
        pack = smaller;
        break;
      }
    }
    if (held) throw userError(held, "limit");
    return startIntent(ctx, { kind: "top_up", planId: pack.planId, quantity: pack.credits, stage: "previewing", ...(args.origin ? { origin: args.origin } : {}) });
  },
});

/**
 * The Owner picks a different pack before paying. The purchase they were reviewing was never confirmed, so it is
 * closed (nothing was sent) and the new pack is previewed as its own purchase, from the same place.
 */
export const switchTopUp = ownerMutation({
  args: { intentId: v.id("billingIntents"), credits: v.number() },
  handler: async (ctx, args) => {
    const state = connectedOrRefuse();
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.companyId !== ctx.companyId || intent.kind !== "top_up") throw userError("That request was not found.", "not_found");
    if (intent.stage !== "previewing" && intent.stage !== "awaiting_confirmation" && intent.stage !== "failed") throw userError("This purchase was already sent, so its pack can't be changed. It shows in Billing until billing confirms it.");
    if (intent.stage === "failed" && intent.unconfirmed) throw userError("We're still checking the earlier payment. Wait for it before buying another pack.");
    const pack = topUpPacks().find((row) => row.credits === args.credits);
    if (!pack) throw userError("That top-up is not offered.");
    const account = await accountFor(ctx, ctx.companyId, state.env);
    if (!account?.plan) throw userError("Top-ups add credits to an active plan. Choose a plan first.");
    if (isFreeAutumnPlan(account.autumnPlanId)) throw userError(FREE_CAP_WORDS);
    if (intent.dismissedAt === undefined) await ctx.db.patch(intent._id, { dismissedAt: Date.now() });
    return startIntent(ctx, { kind: "top_up", planId: pack.planId, quantity: pack.credits, stage: "previewing", ...(intent.origin ? { origin: intent.origin } : {}) });
  },
});

/** The checkout's own steps the server can't see (it was opened; a payment method was needed). Counted once per purchase. */
export const noteCheckout = ownerMutation({
  args: { intentId: v.id("billingIntents"), step: v.union(v.literal("opened"), v.literal("method_needed")) },
  whileLocked: true,
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.companyId !== ctx.companyId) return null;
    await funnelStep(ctx, intent, args.step);
    return null;
  },
});

/** A purchase still being sent this long after its last step has nobody working on it, and holds nothing back. */
const SENDING_MS = 30 * MINUTE;

/**
 * One plan start at a time. A start with no page of its own (Recruiter Free, a grant, or hosted checkout off) isn't found
 * by hostedOnItsWay: confirmed beside another one and waiting for the same card, both were sent once it came, with two
 * holds, and whichever arrived last was the plan. One still waiting for its card was never sent, so the plan confirmed
 * now takes its place. One further along is finished first.
 */
async function onePlanStart(ctx: MutationCtx, intent: Doc<"billingIntents">): Promise<void> {
  const now = Date.now();
  const rows = await ctx.db
    .query("billingIntents")
    .withIndex("by_company_created", (q) => q.eq("companyId", intent.companyId).gt("createdAt", now - 24 * 60 * MINUTE))
    .order("desc")
    .take(40);
  const others = rows.filter((row) => row.env === intent.env && row.kind === "plan_change" && row._id !== intent._id && row.hosted === undefined);
  if (others.some((row) => row.stage === "checking_card" || (row.stage === "submitting" && now - row.updatedAt < SENDING_MS))) throw userError("Another plan is already being started. Nothing was charged here. Wait a moment for billing to confirm it, then check your plan before choosing a different one.");
  for (const row of others) {
    if (row.stage !== "card_needed") continue;
    const words = "You chose another plan, so this one wasn't started. Nothing was charged.";
    await ctx.db.patch(row._id, { stage: "failed", url: undefined, problem: words, updatedAt: now });
    await releaseReserved(ctx, row, { early: true, now });
    if (row.offer === "founding_partner") await activationFailed(ctx, row, words);
    await recordEvent(ctx, { companyId: row.companyId, type: "billing.plan_change_failed", actor: { kind: "system" }, subject: { table: "billingIntents", id: row._id }, data: { planId: row.planId ?? null, replaced: true } });
    await funnelStep(ctx, row, "failed");
  }
}

/** The Owner confirms the exact charge and date they were shown. */
export const confirmIntent = ownerMutation({
  args: {
    intentId: v.id("billingIntents"),
    /** The total the Owner was shown, in cents. Sent by the checkout: if the purchase's total is anything else, nothing is confirmed. */
    expectedTotalCents: v.optional(v.number()),
    /** The payment method the Owner was shown ("visa:4242", or "none"). If the method on file changed since, nothing is confirmed. */
    expectedMethod: v.optional(v.string()),
    /**
     * Pay in Stripe's embedded form for the Checkout Session Autumn creates (lib/billing/checkoutForm.ts): credit packs
     * only, with no card on file, where every key is the sandbox's. Without it, a pack is charged to the card on file.
     */
    payInForm: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.companyId !== ctx.companyId) throw userError("That request was not found.", "not_found");
    if (intent.stage !== "awaiting_confirmation") throw userError(intent.stage === "submitting" || intent.stage === "done" ? "This was already confirmed." : "This is no longer waiting to be confirmed.");
    if (Date.now() - intent.updatedAt > 30 * MINUTE) throw userError("This price is more than 30 minutes old. Start again to see the current one.");
    // What the Owner agreed to is checked against the purchase itself: a total or a method that changed is never paid on old consent.
    if (args.expectedTotalCents !== undefined && args.expectedTotalCents !== intent.preview?.dueNowCents) throw userError("The total changed while you were reviewing it. Nothing was charged. Check the new total before you pay.");
    // Two tabs reviewed the same thing: whichever confirmed first is the purchase.
    const elsewhere = await hostedOnItsWay(ctx, { companyId: ctx.companyId, env: intent.env, kind: intent.kind, now: Date.now(), except: intent._id });
    if (elsewhere) throw userError("A checkout for this is already open. Nothing was charged here. Finish it, or start over from Open purchases in Billing.");
    if (intent.kind === "plan_change" && !intent.atRenewal) await onePlanStart(ctx, intent);
    const payingAccount = await accountFor(ctx, ctx.companyId, intent.env);
    if (args.expectedMethod !== undefined && args.expectedMethod !== methodKey(payingAccount?.card, Date.now())) throw userError("Your payment method changed while you were reviewing this. Nothing was charged. Check the method shown before you pay.");
    // The embedded form is for a first card: a returning customer's pack is charged to the card they already saved.
    if (args.payInForm && (intent.hosted || intent.kind !== "top_up" || !checkoutFormAvailable(intent.env) || methodKey(payingAccount?.card, Date.now()) !== "none")) throw userError("Paying in the form isn't available for this purchase. Nothing was charged. Close this and start again.");
    if (intent.kind === "top_up") {
      // Eligibility is decided again: a pack taken off sale, a plan that ended or a move to the free plan since the preview.
      if (!topUpPacks().some((pack) => pack.planId === intent.planId)) throw userError("This credit pack isn't on sale any more. Nothing was charged.");
      if (!payingAccount?.plan) throw userError("Credit packs add to an active plan, and this company has none now. Nothing was charged.");
      if (isFreeAutumnPlan(payingAccount.autumnPlanId)) throw userError(FREE_CAP_WORDS);
      const held = await packsHeld(ctx, ctx.companyId, Date.now(), intent.quantity ?? 0);
      if (held) throw userError(held, "limit");
    }
    // A move down is checked again too: anything that changed since (a cancellation, another change, a payment that failed) stops it.
    if (intent.atRenewal) {
      const refusal = await moveDownRefusal(ctx, ctx.company, payingAccount, intent.planId as PlanId);
      if (refusal) throw userError(refusal);
    }
    // Checked again at the moment of confirmation: a plan withdrawn since the preview is never bought.
    if (intent.kind === "plan_change" && !intent.atRenewal && (intent.planId === "essentials" || intent.planId === "operate" || intent.planId === "expand")) {
      const account = await accountFor(ctx, ctx.companyId, intent.env);
      if (account?.plan !== intent.planId) await assertMaySubscribe(ctx, ctx.company, intent.planId);
    }
    // An Enterprise offer is checked again: one staff ended since the preview is never bought.
    if (intent.kind === "plan_change" && isEnterpriseAutumnPlan(intent.planId)) {
      const offered = await ctx.db.query("enterpriseContracts").withIndex("by_autumn_plan", (q) => q.eq("autumnPlanId", intent.planId!)).first();
      if (!offered || offered.companyId !== ctx.companyId || offered.state !== "offered") throw userError("This Enterprise offer is no longer open. Nothing was charged.");
    }
    if (intent.kind === "plan_change" && !intent.atRenewal && intent.planId === "operate") {
      // The offer is worked out again at the moment of confirmation. If anything that decides the charge changed
      // since the preview (a place taken, the holiday offer ended, a trial used meanwhile), nothing is sent: the
      // purchase is previewed again with the new terms for the Owner to confirm.
      const account = await accountFor(ctx, ctx.companyId, intent.env);
      const current = await operateOffer(ctx, { companyId: ctx.companyId, env: intent.env, account, now: Date.now() });
      if (!sameOffer(offerKey(intent), offerKey(current))) {
        await ctx.db.patch(intent._id, { offer: current.offer ?? undefined, offerPlanId: current.offerPlanId ?? undefined, trialDays: current.trialDays ?? undefined, promo: current.promo ?? undefined, stage: "previewing", preview: undefined, problem: changedOfferWords(offerKey(intent), current), updatedAt: Date.now() });
        await recordEvent(ctx, { companyId: ctx.companyId, type: "billing.offer_changed_before_confirm", actor: byMember(ctx), subject: { table: "billingIntents", id: intent._id }, data: { offer: current.offer ?? "none", trialDays: current.trialDays ?? 0 } });
        await ctx.scheduler.runAfter(0, internal.billing.runIntent, { intentId: intent._id });
        return null;
      }
    }
    if (intent.kind === "plan_change" && !intent.atRenewal && intent.planId === "essentials") {
      // Launch's trial is worked out again too: one used or switched off since the preview is shown again as a charge today.
      const trial = await freeTrial(ctx, { companyId: ctx.companyId, env: intent.env, account: payingAccount });
      const days = trial.eligible ? trial.days : undefined;
      if (days !== intent.trialDays) {
        const what = days ? `the free trial is now ${days} days` : "the free trial is no longer included, so the first payment is today";
        await ctx.db.patch(intent._id, { trialDays: days, stage: "previewing", preview: undefined, problem: `Your purchase changed before it was confirmed: ${what}. Nothing was charged. Check the new terms before you confirm.`, updatedAt: Date.now() });
        await recordEvent(ctx, { companyId: ctx.companyId, type: "billing.offer_changed_before_confirm", actor: byMember(ctx), subject: { table: "billingIntents", id: intent._id }, data: { offer: "none", trialDays: days ?? 0 } });
        await ctx.scheduler.runAfter(0, internal.billing.runIntent, { intentId: intent._id });
        return null;
      }
    }
    if (intent.offer === "early") {
      // The one point where the last place is decided: this mutation reserves it or finds none left. Without a
      // place nothing is sent at the early-user price; the purchase is shown again at the full price for the Owner to confirm.
      const account = await accountFor(ctx, ctx.companyId, intent.env);
      if (!(await reservePlace(ctx, { companyId: ctx.companyId, env: intent.env, intentId: intent._id, account, now: Date.now() }))) {
        await ctx.db.patch(intent._id, { offer: undefined, offerPlanId: undefined, stage: "previewing", preview: undefined, problem: `The last early-user place was just taken, so the price is ${PLANS.operate.name}'s full $${PLANS.operate.monthlyCents / 100} a month. Nothing was charged. Check the new price before you confirm.`, updatedAt: Date.now() });
        await ctx.scheduler.runAfter(0, internal.billing.runIntent, { intentId: intent._id });
        return null;
      }
    }
    if (intent.offer === "recruiter_intro") {
      // The one point where the introductory month is decided for this purchase: reserved, or refused before
      // anything is charged (used already, another checkout open, or the booking was cancelled meanwhile).
      const account = await accountFor(ctx, ctx.companyId, intent.env);
      if (!(await reserveIntro(ctx, { companyId: ctx.companyId, env: intent.env, intentId: intent._id, account, now: Date.now() }))) {
        await ctx.db.patch(intent._id, { stage: "failed", problem: "The $39 introductory month isn't available for this company any more, so nothing was charged. Open the page again to see what's available.", updatedAt: Date.now() });
        return null;
      }
    }
    // The one point where the last of the 15 free places is decided: held here, or refused before anything is attached.
    if (intent.offer === "recruiter_free" && !(await reserveFreePlace(ctx, { companyId: ctx.companyId, env: intent.env, intentId: intent._id, now: Date.now() }))) {
      await ctx.db.patch(intent._id, { stage: "failed", problem: FREE_FULL_WORDS, updatedAt: Date.now() });
      return null;
    }
    const shown = payingAccount?.card && methodKey(payingAccount.card, Date.now()) !== "none" ? { brand: payingAccount.card.brand, last4: payingAccount.card.last4 } : undefined;
    await ctx.db.patch(intent._id, { stage: "submitting", updatedAt: Date.now(), ...(intent.kind === "top_up" ? { grantBaseline: payingAccount?.credits?.purchased.granted ?? 0 } : {}), ...(shown && !intent.hosted ? { confirmedMethod: shown } : {}), ...(args.payInForm ? { payInForm: true } : {}) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: `billing.${intent.kind}_confirmed`, actor: byMember(ctx), subject: { table: "billingIntents", id: intent._id }, data: { dueNowCents: intent.preview?.dueNowCents ?? null } });
    if (intent.kind === "top_up" || intent.kind === "messaging_top_up" || intent.kind === "plan_change") await funnelStep(ctx, intent, "submitted");
    await ctx.scheduler.runAfter(0, internal.billing.runIntent, { intentId: intent._id });
    return null;
  },
});

/**
 * A cancel or keep already on its way for this company: a second click, a second tab or the flow and the
 * plain button together get the same request back instead of sending Autumn another one.
 */
async function inFlightChange(ctx: MutationCtx & { companyId: Id<"companies"> }, env: Doc<"billingIntents">["env"]) {
  const now = Date.now();
  return (
    await ctx.db
      .query("billingIntents")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gt("createdAt", now - 30 * MINUTE))
      .order("desc")
      .take(10)
  ).find((row) => row.env === env && (row.kind === "cancel" || row.kind === "uncancel") && row.stage === "submitting");
}

/**
 * Ends the plan at the end of the paid period (Autumn's cancel_end_of_cycle): paid access continues until
 * then. From the cancellation flow, `flowId` links the request to the Owner's answers for the report.
 */
export const cancelPlan = ownerMutation({
  args: { flowId: v.optional(v.id("cancelFlows")) },
  handler: async (ctx, args) => {
    const state = connectedOrRefuse();
    const account = await accountFor(ctx, ctx.companyId, state.env);
    const pending = await inFlightChange(ctx, state.env);
    if (pending?.kind === "cancel") return pending._id;
    if (pending) throw userError("A change to this plan is still being confirmed. Try again in a moment.");
    if (!account?.plan) throw userError("There is no active plan to cancel.");
    if (account.subscription.endsAt) throw userError("This plan is already set to end.");
    let flowId: Id<"cancelFlows"> | undefined;
    if (args.flowId) {
      const flow = await ctx.db.get(args.flowId);
      if (!flow || flow.companyId !== ctx.companyId) throw userError("That cancellation wasn't found. Close this and start again.", "not_found");
      flowId = flow._id;
      await ctx.db.patch(flow._id, { outcome: "cancel_requested", updatedAt: Date.now() });
    }
    // Autumn's own plan id: the early-user price is its own plan ("operate_early_249").
    return startIntent(ctx, { kind: "cancel", planId: account.autumnPlanId ?? account.plan, stage: "submitting", flowId });
  },
});

/** Keeps a plan that was set to end (Reactivate subscription), or drops a scheduled plan change. No charge: the plan simply renews as before. */
export const resumePlan = ownerMutation({
  args: { flowId: v.optional(v.id("cancelFlows")) },
  handler: async (ctx, args) => {
    const state = connectedOrRefuse();
    const account = await accountFor(ctx, ctx.companyId, state.env);
    const pending = await inFlightChange(ctx, state.env);
    if (pending?.kind === "uncancel") return pending._id;
    if (pending) throw userError("A change to this plan is still being confirmed. Try again in a moment.");
    if (!account?.plan || (!account.subscription.endsAt && !account.subscription.scheduledPlan)) throw userError("Nothing is scheduled to change.");
    // The move to the full price after the early-user year is part of the offer the company accepted; it is not undone here.
    if (!account.subscription.endsAt && account.autumnPlanId === AUTUMN.recruiterIntroPlan && account.subscription.scheduledAutumnPlanId === AUTUMN.plans.recruiter) throw userError(`The move to Recruiter's regular $${PLANS.recruiter.monthlyCents / 100} a month after your introductory month is part of the offer, so it can't be undone. Nothing else is scheduled to change.`);
    if (!account.subscription.endsAt && isEarlyAutumnPlan(account.autumnPlanId) && account.subscription.scheduledAutumnPlanId === AUTUMN.plans.operate) throw userError("The move to the full Operate price at the end of your early-user year is part of the offer, so it can't be undone. Nothing else is scheduled to change.");
    const flow = args.flowId ? await ctx.db.get(args.flowId) : null;
    return startIntent(ctx, { kind: "uncancel", planId: account.autumnPlanId ?? account.plan, stage: "submitting", flowId: flow && flow.companyId === ctx.companyId ? flow._id : undefined });
  },
});

export const openBillingPortal = ownerMutation({
  args: { purpose: v.union(v.literal("portal"), v.literal("payment_method")) },
  // Updating the card is how a locked account gets paid.
  whileLocked: true,
  handler: async (ctx, args) => startIntent(ctx, { kind: args.purpose, stage: "submitting" }),
});

export const refresh = ownerMutation({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    connectedOrRefuse();
    if (!(await allow(ctx, `billing.refresh:${ctx.companyId}`, 6, MINUTE))) throw userError("Refreshed a moment ago. Try again shortly.", "limit");
    await ctx.scheduler.runAfter(0, internal.billing.syncCompany, { companyId: ctx.companyId });
    // "I've paid, check again": Stripe is asked about the unpaid invoice itself, and the lock lifts only if Stripe says it is paid.
    // An unpaid invoice whose payment is processing (the account opened provisionally) is asked about too.
    const unpaid = ctx.company.billingLockedAt !== undefined || (await ctx.db.query("billingDunning").withIndex("by_company_resolved", (q) => q.eq("companyId", ctx.companyId).eq("resolvedAt", undefined)).first()) !== null;
    if (unpaid) await ctx.scheduler.runAfter(0, internal.billingLock.recheck, { companyId: ctx.companyId });
    return null;
  },
});

/**
 * Asks for the card on file to be read when it never has been, for a page that needs it before the Owner can
 * go on (the texting Review step). Quietly does nothing when a read can't help or was asked for just now.
 */
export const checkCard = ownerMutation({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const state = billingState();
    if (!state.connected || !cardReadable(state.env)) return null;
    const account = await accountFor(ctx, ctx.companyId, state.env);
    if (account?.card !== undefined) return null;
    if (!(await allow(ctx, `billing.card:${ctx.companyId}`, 3, 10 * MINUTE))) return null;
    await ctx.scheduler.runAfter(0, internal.billing.syncCompany, { companyId: ctx.companyId });
    return null;
  },
});

/** The Owner closes the dialog for a purchase. It is not reopened; the purchase itself is left as it is. */
export const dismissIntent = ownerMutation({
  args: { intentId: v.id("billingIntents") },
  whileLocked: true,
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.companyId !== ctx.companyId) throw userError("That request was not found.", "not_found");
    if (intent.dismissedAt === undefined) await ctx.db.patch(intent._id, { dismissedAt: Date.now() });
    return null;
  },
});

/** After a purchase was sent and billing did not answer, it is sent again after these waits, under the same Idempotency-Key. */
export const UNKNOWN_RETRY = [1, 5, 15].map((minutes) => minutes * MINUTE);
const UNCONFIRMED_SO_FAR = "We couldn’t confirm this with billing yet, so we don’t know whether it went through. We’re checking again, and you won’t be charged twice for it.";
const UNCONFIRMED = "We couldn’t confirm whether this went through. Check your invoices on the Billing tab before trying again. If you were charged, it will show here once billing reports it; if it doesn’t, contact Selestial support.";

/** What a request to end or keep a plan says when billing never confirmed it. */
export const LOST_PLAN_REQUEST: Partial<Record<Doc<"billingIntents">["kind"], string>> = {
  cancel: "Billing never confirmed this, so your plan may still renew. If it shows no end date, cancel it again.",
  uncancel: "Billing never confirmed this, so your plan may still end. If it shows an end date, ask to keep it again.",
};

/** Whether the Owner has asked for something else for their plan since. The later choice stands. */
export async function planRequestReplaced(ctx: MutationCtx, intent: Doc<"billingIntents">): Promise<boolean> {
  const since = await ctx.db.query("billingIntents").withIndex("by_company_created", (q) => q.eq("companyId", intent.companyId).gt("createdAt", intent.createdAt)).take(100);
  return since.some((row) => row.env === intent.env && row.stage !== "failed" && (row.kind === "cancel" || row.kind === "uncancel" || (row.kind === "plan_change" && row.stage !== "previewing" && row.stage !== "awaiting_confirmation")));
}

async function tellPlanRequestLost(ctx: MutationCtx, intent: Doc<"billingIntents">): Promise<void> {
  if ((intent.kind !== "cancel" && intent.kind !== "uncancel") || (await planRequestReplaced(ctx, intent))) return;
  const cancel = intent.kind === "cancel";
  await noticeInApp(ctx, {
    companyId: intent.companyId,
    kind: "needs_information",
    headline: cancel ? "Your plan may still renew" : "Your plan may still end",
    summary: cancel ? "You asked to cancel it and billing never confirmed that. Look at Settings › Plan & usage, and cancel it again if it shows no end date." : "You asked to keep it and billing never confirmed that. Look at Settings › Plan & usage, and ask again if it shows an end date.",
    key: `plan_request_lost:${intent._id}`,
  });
}

/**
 * A purchase was sent and its outcome is not known (a timeout, a busy or failing billing service). The
 * intent stays as it is and is sent again later under the same key, so it can only ever be one purchase.
 * Returns false once the retries are used up; the Owner is then told plainly that it could not be confirmed.
 */
export const intentUnknown = internalMutation({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args): Promise<boolean> => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.stage !== "submitting") return true;
    const attempts = intent.attempts ?? 0;
    const now = Date.now();
    if (attempts >= UNKNOWN_RETRY.length) {
      await ctx.db.patch(intent._id, { stage: "failed", unconfirmed: true, problem: LOST_PLAN_REQUEST[intent.kind] ?? UNCONFIRMED, updatedAt: now });
      await tellPlanRequestLost(ctx, intent);
      await recordEvent(ctx, { companyId: intent.companyId, type: `billing.${intent.kind}_failed`, actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { planId: intent.planId ?? null, unconfirmed: true } });
      if (intent.automatic) {
        const account = await accountFor(ctx, intent.companyId, intent.env);
        if (account) await notify(ctx, account, "auto_top_up_failed", "We couldn't confirm an automatic credit top-up with billing, so it may or may not have been charged. It shows under open purchases in Billing, and no other one is bought while we check.");
      }
      return false;
    }
    await ctx.db.patch(intent._id, { attempts: attempts + 1, problem: UNCONFIRMED_SO_FAR, updatedAt: now });
    await ctx.scheduler.runAfter(UNKNOWN_RETRY[attempts], internal.billing.runIntent, { intentId: intent._id });
    return true;
  },
});

export const intentFor = internalQuery({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent) return null;
    const account = await accountFor(ctx, intent.companyId, intent.env);
    const company = await ctx.db.get(intent.companyId);
    return { intent, plan: account?.plan ?? null, autumnPlanId: account?.autumnPlanId ?? null, ending: !!account?.subscription.endsAt, changing: !!account?.subscription.scheduledPlan, bonuses: company?.agentBonuses ?? [], stripeCustomerId: account?.stripeCustomerId ?? null };
  },
});

/** What a purchase that went no further had reserved is given back: an introductory month, a free place, and (when `early`) an early-user place. */
export async function releaseReserved(ctx: MutationCtx, intent: Doc<"billingIntents">, input: { early: boolean; now: number }): Promise<void> {
  if (intent.offer === "recruiter_intro") {
    const intro = await introFor(ctx, intent.companyId, intent.env);
    if (intro?.intentId === intent._id) await releaseIntro(ctx, intro, "The purchase did not go through, so the introductory month was not used.", input.now);
  }
  if (intent.offer === "recruiter_free") {
    const place = await freePlaceFor(ctx, intent.companyId, intent.env);
    if (place?.intentId === intent._id) await releaseFreePlace(ctx, place, input.now);
  }
  if (intent.offer === "early" && input.early) {
    const offer = await offerFor(ctx, intent.companyId, intent.env);
    if (offer?.intentId === intent._id) await releasePlace(ctx, offer, "The purchase did not go through, so the place was given back.", "system", input.now);
  }
}

export const intentAnswered = internalMutation({
  args: { intentId: v.id("billingIntents"), stage: v.union(v.literal("awaiting_confirmation"), v.literal("done"), v.literal("payment_needed"), v.literal("failed")), preview: v.optional(v.string()), url: v.optional(v.string()), problem: v.optional(v.string()), stripeInvoiceId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent) return;
    await ctx.db.patch(intent._id, { stage: args.stage, preview: args.preview ? JSON.parse(args.preview) : intent.preview, url: args.url, problem: args.problem?.slice(0, 300), ...(args.stripeInvoiceId ? { stripeInvoiceId: args.stripeInvoiceId } : {}), updatedAt: Date.now() });
    // A real payment page was opened for a plan: InitiateCheckout (convex/acquisition.ts), once per purchase attempt.
    if (args.stage === "payment_needed" && args.url && intent.stage !== "payment_needed") await recordCheckoutOpened(ctx, (await ctx.db.get(intent._id)) ?? intent);
    // An early-user purchase that was refused or never reached billing gives its reserved place back at once.
    if (args.stage === "failed") await releaseReserved(ctx, intent, { early: true, now: Date.now() });
    // Ended on a try of its own, long after the Owner left the page: they are told, or they'd go on believing it was done.
    if (args.stage === "failed" && (intent.attempts ?? 0) > 0) await tellPlanRequestLost(ctx, intent);
    // A Founding Partner activation that billing refused goes back to waiting, so the link can be used again.
    if (args.stage === "failed" && intent.offer === "founding_partner") await activationFailed(ctx, intent, args.problem ?? null);
    // The flow's own record of how it ended: canceled once Autumn accepted it; a failure leaves it open to try again.
    if (intent.flowId && intent.kind === "cancel") {
      const flow = await ctx.db.get(intent.flowId);
      if (flow) await ctx.db.patch(flow._id, { outcome: args.stage === "done" ? "canceled" : args.stage === "failed" ? undefined : flow.outcome, updatedAt: Date.now() });
    }
    if (intent.automatic && (args.stage === "payment_needed" || args.stage === "failed")) {
      const account = await accountFor(ctx, intent.companyId, intent.env);
      if (account) await notify(ctx, account, "auto_top_up_failed", args.stage === "payment_needed" ? "An automatic credit top-up couldn't be charged to the card on file. Pay it under Billing, or update the card. Automatic top-ups wait until it is settled." : "An automatic credit top-up didn't go through. Nothing was charged. It is tried again, twice a day at most. Check the card on file and the top-up settings.");
    }
    if (args.stage === "done" || args.stage === "failed") await recordEvent(ctx, { companyId: intent.companyId, type: `billing.${intent.kind}_${args.stage}`, actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { planId: intent.planId ?? null } });
    if (intent.kind === "top_up" || intent.kind === "messaging_top_up" || intent.kind === "plan_change") {
      if (args.stage === "awaiting_confirmation") await funnelStep(ctx, intent, "preview_ready");
      if (args.stage === "payment_needed" && !intent.hosted) await funnelStep(ctx, intent, "bank_action");
      if (args.stage === "failed") await funnelStep(ctx, intent, "failed");
    }
  },
});

const cents = (major: number | undefined | null) => Math.round(Number(major ?? 0) * 100);

/** The payment method on file as the checkout names it: "visa:4242", or "none" when there is no usable one. */
export function methodKey(card: Doc<"billingAccounts">["card"] | undefined, now: number): string {
  return card && cardStatus(card, now) === "valid" ? `${card.brand}:${card.last4}` : "none";
}
const stripeInvoiceOf = (invoice: { stripe_id?: string | null } | undefined) => (invoice?.stripe_id && /^in_\w+$/.test(invoice.stripe_id) ? invoice.stripe_id : null);

/** Autumn's preview, as the Owner is shown it and as the purchase is checked against at submission. Amounts in cents. */
function previewOf(data: PreviewData, target: string, lost: { agents: string[]; features: string[] }) {
  const incoming = data.incoming?.find((row) => row.plan_id === target);
  return {
    currency: data.currency,
    dueNowCents: cents(data.total),
    nextCycleCents: data.next_cycle ? cents(data.next_cycle.total) : null,
    nextCycleAt: data.next_cycle?.starts_at ?? null,
    effectiveAt: incoming?.effective_at ?? null,
    activates: data.plan_activates ?? "on_payment",
    lines: (data.line_items ?? []).slice(0, 10).map((row) => ({ label: String(row.display_name ?? row.description ?? "Charge").slice(0, 120), cents: cents(row.total) })),
    lostAgents: lost.agents,
    lostFeatures: lost.features,
    ...(typeof data.subtotal === "number" ? { subtotalCents: cents(data.subtotal) } : {}),
    // Tax is shown as a number only when Autumn says its calculation is complete; otherwise it is "not confirmed".
    ...(data.tax?.status === "complete" && typeof data.tax.total === "number" ? { taxCents: cents(data.tax.total) } : {}),
  };
}

/** What a preview charges before tax: the approved pack price is checked against this, so confirmed tax on top never refuses a pack. */
const beforeTax = (preview: { dueNowCents: number; taxCents?: number }) => preview.dueNowCents - (preview.taxCents ?? 0);

/** The total changed between the Owner's confirmation and the purchase. Nothing was sent; the new total goes back to them. */
export const totalChanged = internalMutation({
  args: { intentId: v.id("billingIntents"), preview: v.string() },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent || intent.stage !== "submitting") return;
    const preview = JSON.parse(args.preview) as NonNullable<Doc<"billingIntents">["preview"]>;
    const before = intent.preview ? `${(intent.preview.dueNowCents / 100).toFixed(2)} ${intent.preview.currency.toUpperCase()}` : "the earlier total";
    const now = `${(preview.dueNowCents / 100).toFixed(2)} ${preview.currency.toUpperCase()}`;
    await ctx.db.patch(intent._id, { stage: "awaiting_confirmation", preview, problem: `The total changed from ${before} to ${now} after you reviewed it. Nothing was charged. Check the new total before you pay.`, grantBaseline: undefined, confirmedMethod: undefined, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: intent.companyId, type: "billing.total_changed_before_charge", actor: { kind: "system" }, subject: { table: "billingIntents", id: intent._id }, data: { kind: intent.kind } });
  },
});

export const runIntent = internalAction({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args): Promise<void> => {
    const found = await ctx.runQuery(internal.billing.intentFor, { intentId: args.intentId });
    if (!found) return;
    const { intent, bonuses, stripeCustomerId } = found;
    let plan = found.plan;
    const customerId = customerIdFor(intent.companyId);
    // A fixed Selestial page chosen on the server (lib/billing/returns.ts); a browser never supplies the address.
    // A Recruiter purchase returns to Recruiter's own page, for the same company, which waits for billing to
    // confirm the payment and then opens the guided setup. The return itself proves nothing: only sync does.
    const recruiterPurchase = intent.offer === "recruiter_intro" || (intent.kind === "plan_change" && intent.planId === "recruiter");
    const returnPage: ReturnPage = intent.returnTo ?? (recruiterPurchase ? "recruiter_start" : intent.origin ? returnPageFor(intent.origin) : "billing");
    const returnUrl = purchaseReturnUrl(appOrigin(), returnPage, intent._id, intent.companyId);
    const answered = async (stage: "awaiting_confirmation" | "done" | "payment_needed" | "failed", extra: { preview?: string; url?: string; problem?: string; stripeInvoiceId?: string } = {}): Promise<void> => {
      await ctx.runMutation(internal.billing.intentAnswered, { intentId: intent._id, stage, ...extra });
    };
    const failed = (answer: { kind: string; message?: string }): Promise<void> => answered("failed", { problem: answer.kind === "unavailable" ? "Billing could not be reached. Nothing was charged. Try again in a few minutes." : (answer.message ?? "Autumn refused this request. Nothing was charged.") });

    // Sent, and billing did not say what happened: never "nothing was charged". The same request goes again later.
    const unknown = async (): Promise<void> => {
      if (await ctx.runMutation(internal.billing.intentUnknown, { intentId: intent._id })) return;
      if (intent.kind === "messaging_top_up") await ctx.runMutation(internal.messagingFunds.purchaseAnswered, { intentId: intent._id, paid: false, problem: UNCONFIRMED });
    };

    // The customer must exist in Autumn before anything is attached to it.
    if (!(await syncAccount(ctx, intent.companyId))) return intent.stage === "submitting" && (intent.attempts ?? 0) > 0 ? unknown() : failed({ kind: "unavailable" });

    // Decided on the plan billing just reported, not the copy from before. A move down whose plan ended meanwhile has no
    // renewal to wait for, and sending the smaller plan then would buy it today; a plan start whose company got another
    // plan meanwhile would replace that one.
    let onAutumnPlan = found.autumnPlanId;
    if (intent.kind === "plan_change" && (intent.atRenewal || intent.stage === "submitting")) {
      const fresh = await ctx.runQuery(internal.billing.intentFor, { intentId: intent._id });
      plan = fresh?.plan ?? null;
      onAutumnPlan = fresh?.autumnPlanId ?? null;
    }

    if (intent.kind === "portal") {
      // Stripe's billing portal for the company's own Stripe customer on Selestial's account, opened by Selestial with
      // the secret key that matches this environment. Autumn's portal link is the fallback (no customer known yet,
      // keys of another mode, or Stripe refusing, for example with no portal configuration saved for this mode).
      const configuration = portalConfiguration();
      if (stripeCustomerId && cardReadable(intent.env)) {
        const direct = await createPlatformPortalSession({ customerId: stripeCustomerId, returnUrl, configuration });
        if (direct.kind === "ok" && stripePortalUrl(direct.data.url)) return answered("done", { url: direct.data.url });
        console.warn(`billing: Stripe's portal could not be opened directly (${direct.kind === "ok" ? "unexpected link" : direct.kind}); using Autumn's`);
      }
      const answer = await openPortal(customerId, returnUrl, configuration);
      return answer.kind === "ok" ? answered("done", { url: answer.data.url }) : failed(answer as never);
    }
    if (intent.kind === "payment_method") {
      const answer = await setupPayment(customerId, returnUrl);
      return answer.kind === "ok" ? answered("done", { url: answer.data.url }) : failed(answer as never);
    }
    if (intent.kind === "cancel" || intent.kind === "uncancel") {
      // A free plan has no billing cycle: Autumn refuses to end it "at the end of the cycle", so it ends now.
      const answer = await updateSubscription({ customerId, planId: intent.planId!, cancelAction: intent.kind === "cancel" ? (isNoChargeAutumnPlan(intent.planId) ? "cancel_immediately" : "cancel_end_of_cycle") : "uncancel" }, `intent:${intent._id}`);
      if (answer.kind === "ok" || answer.kind === "replayed") {
        await answered("done");
        await syncAccount(ctx, intent.companyId);
        return;
      }
      if (answer.kind !== "unavailable") return failed(answer as never);
      // The answer was lost, so Autumn may have made the change all the same: its own record says whether it did. If that
      // can't be read either, it is read once more in a minute, so the page doesn't go on showing the plan as it was.
      if (!(await syncAccount(ctx, intent.companyId))) {
        await ctx.scheduler.runAfter(MINUTE, internal.billing.syncCompany, { companyId: intent.companyId });
        return answered("failed", { problem: "Billing didn’t answer, so we don’t know yet whether this went through. Nothing was charged. Your plan shows what billing has in a few minutes: check it before trying again." });
      }
      const after = await ctx.runQuery(internal.billing.intentFor, { intentId: intent._id });
      const took = intent.kind === "cancel" ? !after?.plan || after.ending : !!after?.plan && !after.ending && !after.changing;
      return took ? answered("done") : failed(answer as never);
    }

    // The early-user price is Autumn's own plan; the intent still names the app's plan (Operate).
    const target = targetPlanOf(intent);
    // A move to a cheaper plan (Expand or Operate down to Operate or Essentials) waits for renewal and lists what is lost;
    // every other plan change is an upgrade that starts now, prorated by Autumn (lib/subscriptions/plans.ts PLAN_RANK).
    const toPlan = intent.kind === "plan_change" && (PLAN_IDS as readonly string[]).includes(intent.planId ?? "") ? (intent.planId as PlanId) : null;
    const downgrade = plan !== null && toPlan !== null && plan !== toPlan && !isUpgrade(plan, toPlan);
    // Read from billing just now: a move down whose larger plan has ended or changed would start a plan today, so it isn't sent.
    if (intent.atRenewal && !downgrade) return answered("failed", { problem: "Your plan changed since you asked for this, so nothing was scheduled and nothing was charged. Check your plan and choose again." });
    // The other way round: a plan the Owner chose to start now is never turned into a move down, and a free start never
    // takes the place of a plan the company has since. A purchase already sent once may have gone through, so it says less.
    if (intent.stage === "submitting" && !intent.atRenewal && (downgrade || (intent.offer === "recruiter_free" && plan !== null && onAutumnPlan !== target))) return answered("failed", { problem: (intent.attempts ?? 0) > 0 ? "Your plan changed while this was being confirmed, so it wasn't sent again. Check your plan and your invoices before choosing again." : "This company already has a larger plan, so this one wasn't started and nothing was charged. Check your plan and choose again." });
    // Two trials confirmed side by side (Launch and Operate): the second is never sent once the other plan has started.
    if (intent.kind === "plan_change" && intent.trialDays && toPlan && plan !== toPlan && isFullPlan(plan)) return answered("failed", { problem: `This company already started ${PLANS[plan!].name}, so a second free trial wasn't started. Nothing was charged. Choose the plan again to see its price.` });
    const topUp = intent.kind === "top_up" || intent.kind === "messaging_top_up";
    // On a hosted page (lib/billing/hosted.ts) the request is the same order, asking for the page instead of a direct charge.
    const leftUrl = purchaseReturnUrl(appOrigin(), returnPage, intent._id, intent.companyId, "left");
    const bodyFor = (hosted?: { expiresAt: number; cancelUrl: string; onlyIfNeeded?: boolean }) => attachBody({ customerId, planId: target, successUrl: returnUrl, quantity: topUp ? intent.quantity : undefined, featureId: intent.kind === "messaging_top_up" ? AUTUMN.messaging : undefined, schedule: intent.kind === "plan_change" ? (downgrade ? "end_of_cycle" : "immediate") : undefined, trialDays: intent.kind === "plan_change" ? intent.trialDays : undefined, orderId: intent._id, hosted });
    // A free trial starts on the checked card without a second page. Decided when the total is shown, then kept.
    const onlyIfNeeded = intent.stage === "previewing" ? trialStartsHere(intent, cardCheckRequired(intent.env)) : intent.hosted?.startsHere === true;
    const hostedBody = (sentAt: number) => bodyFor({ expiresAt: sentAt + HOSTED_TTL_MS, cancelUrl: leftUrl, onlyIfNeeded });
    const body = bodyFor();

    if (intent.stage === "previewing") {
      const answer = await previewAttach(intent.hosted ? hostedBody(Date.now()) : body);
      if (answer.kind !== "ok") return failed(answer as never);
      const data = answer.data;
      const lost = downgrade && plan && toPlan ? lostOnChange(plan, toPlan, bonuses) : { agents: [], features: [] };
      const preview = previewOf(data, target, lost);
      // A move down is offered only as "nothing today". If billing would charge anything now, it is not shown as one.
      if (intent.atRenewal && preview.dueNowCents !== 0) return answered("failed", { problem: "This change can't be scheduled for your renewal right now. Nothing was changed or charged. Please contact support@selestial.io." });
      // A credit pack is sold only at its approved price: if Autumn would charge anything else, nothing is offered.
      const pack = intent.kind === "top_up" ? CREDIT_PACKS.find((row) => row.planId === intent.planId) : undefined;
      if (intent.kind === "top_up" && (!pack || beforeTax(preview) !== pack.priceCents)) return answered("failed", { problem: "This credit pack can't be bought right now. Nothing was charged. Please contact support@selestial.io." });
      // An automatic top-up was agreed in advance (convex/lib/billing/autoTopUp.ts): at the approved price, it goes ahead.
      if (intent.automatic) {
        await ctx.runMutation(internal.billing.autoTopUpConfirm, { intentId: intent._id, preview: JSON.stringify(preview) });
        return;
      }
      if (intent.hosted) {
        // The page is promised by Autumn before the Owner reviews anything, or the purchase is paid here and says so.
        const startsHere = onlyIfNeeded && preview.dueNowCents === 0;
        const page = hostedOffered(data);
        if (startsHere) await ctx.runMutation(internal.billingHosted.offered, { intentId: intent._id, startsHere });
        else if (!page) return void (await ctx.runMutation(internal.billingHosted.notOffered, { intentId: intent._id, preview: JSON.stringify(preview) }));
        else await ctx.runMutation(internal.billingHosted.offered, { intentId: intent._id, offered: page });
      }
      // A note made before this preview (the last early-user place was taken) stays in front of the Owner.
      return answered("awaiting_confirmation", { preview: JSON.stringify(preview), ...(intent.problem ? { problem: intent.problem } : {}) });
    }
    if (intent.stage !== "submitting") return;
    // The amount, currency and approved price are asked for again at the moment of purchase, before anything is
    // sent. If they differ from what the Owner confirmed, nothing is bought: the new total goes back to them.
    // An automatic top-up was previewed just now; a purchase sent again after a lost answer must stay the same request.
    if (topUp && !intent.hosted && !intent.automatic && !(intent.attempts ?? 0) && intent.preview) {
      const again = await previewAttach(body);
      if (again.kind !== "ok") return failed(again as never);
      const fresh = previewOf(again.data, target, { agents: [], features: [] });
      const pack = intent.kind === "top_up" ? CREDIT_PACKS.find((row) => row.planId === intent.planId) : undefined;
      if (intent.kind === "top_up" && (!pack || beforeTax(fresh) !== pack.priceCents)) return answered("failed", { problem: "This credit pack can't be bought right now. Nothing was charged. Please contact support@selestial.io." });
      if (fresh.dueNowCents !== intent.preview.dueNowCents || fresh.currency !== intent.preview.currency || (fresh.taxCents ?? null) !== (intent.preview.taxCents ?? null)) {
        await ctx.runMutation(internal.billing.totalChanged, { intentId: intent._id, preview: JSON.stringify(fresh) });
        return;
      }
    }
    // Every plan start, free ones included, needs a card on file that takes a $1.00 hold, released at once, before
    // Autumn attaches anything (convex/billingCardCheck.ts). A move down at renewal charges nothing now and isn't checked.
    // A purchase sent again because its answer was lost goes through the gate again: the gate answers from the check it
    // already passed (never a second hold), so a retry count is never a way past it.
    // A new Recruiter start (coveredStart) is never attached unchecked: where the check can't run here, it is refused.
    const strict = coveredStart(intent, plan);
    if (strict && !cardCheckRequired(intent.env)) return answered("failed", { problem: CHECK_UNAVAILABLE_WORDS });
    if (intent.kind === "plan_change" && !downgrade && cardCheckRequired(intent.env)) {
      const gate = await ctx.runMutation(internal.billingCardCheck.gate, { intentId: intent._id, strict });
      if (gate.kind === "stop") return;
      if (gate.kind === "fail") return answered("failed", { problem: gate.problem });
      if (gate.kind === "card_needed") {
        // Autumn's hosted add-card page, returning here. Without it the Owner still has Selestial's own card form.
        const page = await setupPayment(customerId, returnUrl);
        await ctx.runMutation(internal.billingCardCheck.waitForCard, { intentId: intent._id, expired: gate.expired, ...(page.kind === "ok" ? { url: page.data.url } : {}) });
        return;
      }
    }
    if (intent.hosted) return sendHosted();
    // A pack paid in Stripe's embedded form: Autumn creates the Checkout Session and returns its client secret, not a link.
    const answer = await attach(intent.payInForm ? { ...body, redirect_mode: "elements" } : body, `intent:${intent._id}`);
    if (answer.kind === "ok" && intent.payInForm && answer.data.client_secret && !answer.data.payment_url) {
      if (await ctx.runMutation(internal.billingCheckoutForm.opened, { intentId: intent._id, clientSecret: answer.data.client_secret })) return;
      return answered("failed", { problem: "Stripe's payment form couldn't be opened. Nothing was charged. Try again, or add a card first." });
    }
    if (answer.kind === "ok") {
      // Plans and credits count only once Autumn reports them; the sync below, or the webhook, does that.
      // A Stripe invoice that still needs paying (a declined card, or the bank asking the Owner) can be paid in Selestial
      // (convex/billingWorkspace.ts payInvoice): it is Autumn's own invoice, so Autumn sees the payment as usual.
      // "done" is the legacy internal stage for "Autumn accepted it without a payment page". It is not proof of
      // payment: the Owner is told "paid" only once Autumn's paid invoice for this purchase is read back, and
      // "added" only once the grant shows (lib/billing/checkout.ts). Stripe's invoice id is kept to match it exactly.
      const stripeInvoiceId = stripeInvoiceOf(answer.data.invoice);
      if (answer.data.payment_url) await answered("payment_needed", { url: answer.data.payment_url, problem: answer.data.required_action?.reason, ...(stripeInvoiceId ? { stripeInvoiceId } : {}) });
      else await answered("done", stripeInvoiceId ? { stripeInvoiceId } : {});
      // Recorded before the sync, which marks it paid once the invoice is found: never paid on the answer alone.
      if (intent.kind === "messaging_top_up") await ctx.runMutation(internal.messagingFunds.purchaseAnswered, { intentId: intent._id, paid: false, confirming: !answer.data.payment_url, url: answer.data.payment_url ?? answer.data.invoice?.hosted_invoice_url ?? undefined });
      await syncAccount(ctx, intent.companyId);
      // Charged without a payment page: Autumn's invoice can land after this read, so it is read again. A purchase sent
      // to Stripe's page is read when the Owner comes back from it, and by billing's webhook.
      if (topUp && !answer.data.payment_url) await ctx.scheduler.runAfter(PURCHASE_CHECKS[0], internal.billing.checkPurchase, { intentId: intent._id, step: 0 });
      return;
    }
    if (answer.kind === "replayed") {
      if (!topUp) {
        // The plan is Autumn's already: its record is read now, so the plan (and a setup that was waiting for it) doesn't
        // wait for the webhook or the next check.
        await answered("done");
        await syncAccount(ctx, intent.companyId);
        return;
      }
      // Autumn already has this exact purchase from an earlier try whose answer was lost. Whether it was paid
      // is read from Autumn's record: the sync closes it as soon as its paid invoice is there.
      await answered("payment_needed", { problem: "Billing already has this purchase. It shows here as soon as the payment is confirmed." });
      if (intent.kind === "messaging_top_up") await ctx.runMutation(internal.messagingFunds.purchaseAnswered, { intentId: intent._id, paid: false, confirming: true });
      await syncAccount(ctx, intent.companyId);
      await ctx.scheduler.runAfter(PURCHASE_CHECKS[0], internal.billing.checkPurchase, { intentId: intent._id, step: 0 });
      return;
    }
    // A timeout, 429 or 5xx after the purchase was sent: it may have gone through.
    if (answer.kind === "unavailable") return unknown();
    if (intent.kind === "messaging_top_up") await ctx.runMutation(internal.messagingFunds.purchaseAnswered, { intentId: intent._id, paid: false, problem: "The purchase was refused. Nothing was charged." });
    return failed(answer as never);

    /**
     * The hosted end of the same purchase: every check above has passed (the $1.00 hold included). The total and the page
     * are asked for once more, and only an answer that is a page the Owner hasn't been charged on is opened.
     */
    async function sendHosted(): Promise<void> {
      const messagingAnswered = (extra: { confirming?: boolean; problem?: string }) => (intent.kind === "messaging_top_up" ? ctx.runMutation(internal.messagingFunds.purchaseAnswered, { intentId: intent._id, paid: false, ...extra }) : null);
      if (!(intent.attempts ?? 0) && intent.preview) {
        const again = await previewAttach(hostedBody(Date.now()));
        if (again.kind !== "ok") return failed(again as never);
        const fresh = previewOf(again.data, target, { agents: intent.preview.lostAgents, features: intent.preview.lostFeatures });
        const pack = intent.kind === "top_up" ? CREDIT_PACKS.find((row) => row.planId === intent.planId) : undefined;
        if (intent.kind === "top_up" && (!pack || beforeTax(fresh) !== pack.priceCents)) return answered("failed", { problem: "This credit pack can't be bought right now. Nothing was charged. Please contact support@selestial.io." });
        if (!onlyIfNeeded && !hostedOffered(again.data)) return void (await ctx.runMutation(internal.billingHosted.notOffered, { intentId: intent._id, preview: JSON.stringify(fresh) }));
        if (termsChanged(intent.preview, fresh, intent.kind)) return void (await ctx.runMutation(internal.billing.totalChanged, { intentId: intent._id, preview: JSON.stringify(fresh) }));
      }
      const sentAt = await ctx.runMutation(internal.billingHosted.sending, { intentId: intent._id });
      if (sentAt === null) return;
      const answer = await attach(hostedBody(sentAt), `intent:${intent._id}`);
      if (answer.kind === "ok") {
        const read = readAnswer(answer.data, intent.env);
        const stripeInvoiceId = stripeInvoiceOf(answer.data.invoice);
        const named = stripeInvoiceId ? { stripeInvoiceId } : {};
        // Started on the card on file. If Autumn asks for a page all the same, the Owner is sent to it like any other.
        if (onlyIfNeeded && startedWithoutPage(answer.data)) await ctx.runMutation(internal.billingHosted.startedHere, { intentId: intent._id });
        else if (read.kind === "open") {
          await ctx.runMutation(internal.billingHosted.opened, { intentId: intent._id, url: read.url, destination: read.page.destination, host: read.page.host, ...(read.page.sessionId ? { sessionId: read.page.sessionId } : {}), attempted: read.attempted, ...named });
          await messagingAnswered({});
        } else if (read.kind === "refused") await ctx.runMutation(internal.billingHosted.refused, { intentId: intent._id, host: read.host });
        else {
          await ctx.runMutation(internal.billingHosted.maybeCharged, { intentId: intent._id, ...named });
          await messagingAnswered({ confirming: true });
        }
        await syncAccount(ctx, intent.companyId);
        return;
      }
      if (answer.kind === "replayed") {
        await ctx.runMutation(internal.billingHosted.pageLost, { intentId: intent._id });
        await messagingAnswered({ confirming: true });
        await syncAccount(ctx, intent.companyId);
        return;
      }
      if (answer.kind === "unavailable") return unknown();
      await messagingAnswered({ problem: "The purchase was refused. Nothing was charged." });
      return failed(answer as never);
    }
  },
});

/**
 * After a purchase is sent, Autumn's record is read again at these waits until the purchase is confirmed (or plainly
 * not paid): Autumn writes the paid invoice and the credits only once Stripe reports the payment, which can lag the
 * attach. Each check only reads; nothing is sent to billing again.
 */
const PURCHASE_CHECKS = [1, 3, 10, 30, 120].map((minutes) => minutes * MINUTE);

/** A purchase still waiting on evidence of payment or of its credits, or null when there is nothing left to check. */
export const purchaseAwaiting = internalQuery({
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.intentId);
    if (!row || (row.kind !== "top_up" && row.kind !== "messaging_top_up")) return null;
    if (row.fulfilledAt !== undefined || (row.stage === "failed" && !row.unconfirmed)) return null;
    if (row.stage !== "done" && row.stage !== "payment_needed" && row.stage !== "failed") return null;
    return { companyId: row.companyId };
  },
});

export const checkPurchase = internalAction({
  args: { intentId: v.id("billingIntents"), step: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const before = await ctx.runQuery(internal.billing.purchaseAwaiting, { intentId: args.intentId });
    if (!before) return;
    await syncAccount(ctx, before.companyId);
    const after = await ctx.runQuery(internal.billing.purchaseAwaiting, { intentId: args.intentId });
    const next = args.step + 1;
    if (after && next < PURCHASE_CHECKS.length) await ctx.scheduler.runAfter(PURCHASE_CHECKS[next], internal.billing.checkPurchase, { intentId: args.intentId, step: next });
  },
});

/** An automatic top-up's price checked out: it is sent, as if the Owner had confirmed it, under its own key. */
export const autoTopUpConfirm = internalMutation({
  args: { intentId: v.id("billingIntents"), preview: v.string() },
  handler: async (ctx, args) => {
    const intent = await ctx.db.get(args.intentId);
    if (!intent?.automatic || intent.stage !== "previewing") return;
    const account = await accountFor(ctx, intent.companyId, intent.env);
    await ctx.db.patch(intent._id, { stage: "submitting", preview: JSON.parse(args.preview), grantBaseline: account?.credits?.purchased.granted ?? 0, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.billing.runIntent, { intentId: intent._id });
  },
});

/**
 * This company's automatic top-ups that matter now: `used` this calendar month, and whether an earlier one holds back the
 * next (lib/billing/autoTopUp.ts). They are read from before the month too, back to the Owner's agreement: one opened as
 * the month turned, or never paid, still counts in the new one.
 */
async function automaticTopUps(ctx: QueryCtx | MutationCtx, account: Doc<"billingAccounts">, now: number): Promise<{ used: number; holding: "busy" | "owed" | null }> {
  const month = monthStart(now);
  const rows = await automaticSince(ctx, account, now);
  const holds = rows.map((row) => holdsBackNext(row, { now, window: OPEN_PURCHASE_WINDOW, month }));
  return { used: rows.filter((row) => row.stage === "done" && row.createdAt >= month).length, holding: holds.includes("owed") ? "owed" : holds.includes("busy") || refusedEnough(rows, now) ? "busy" : null };
}

async function automaticSince(ctx: QueryCtx | MutationCtx, account: Doc<"billingAccounts">, now: number): Promise<Doc<"billingIntents">[]> {
  const since = Math.min(monthStart(now), now - OPEN_PURCHASE_WINDOW, account.controls.autoTopUp.authorizedAt ?? now);
  const rows = await ctx.db
    .query("billingIntents")
    .withIndex("by_company_created", (q) => q.eq("companyId", account.companyId).gte("createdAt", since))
    .collect();
  return rows.filter((row) => row.automatic && row.env === account.env);
}

/** Automatic top-ups that couldn't be charged and whose invoice billing now lists as paid, or closed with nothing left to charge. */
async function noteSettledTopUps(ctx: MutationCtx, account: Doc<"billingAccounts">, now: number): Promise<void> {
  if (!account.controls.autoTopUp.enabled) return;
  const settled = new Set(account.invoices.filter((invoice) => ["paid", "void", "uncollectible"].includes(invoice.status)).map((invoice) => invoice.stripeId));
  for (const row of await automaticSince(ctx, account, now)) {
    if (row.stage === "payment_needed" && row.settledAt === undefined && row.stripeInvoiceId !== undefined && settled.has(row.stripeInvoiceId)) await ctx.db.patch(row._id, { settledAt: now });
  }
}

/**
 * After billing sync: buys one approved credit pack when the Owner's automatic top-up says to, within the limits they
 * agreed. Each step that could buy twice is checked here, in one transaction, before a purchase is opened.
 */
async function maybeAutoTopUp(ctx: MutationCtx, account: Doc<"billingAccounts">, projection: Projection, now: number) {
  const policy = account.controls.autoTopUp;
  if (!policy.enabled || !policy.credits || !policy.belowCredits || !policy.maxPerMonth || !policy.authorizedBy) return;
  const remaining = projection.credits?.remaining;
  if (remaining === undefined || remaining >= policy.belowCredits) return;
  if (!projection.plan || projection.subscription.pastDue || isFreeAutumnPlan(projection.autumnPlanId)) return;
  const company = await ctx.db.get(account.companyId);
  if (!company || company.billingLockedAt !== undefined) return;
  const pack = topUpPacks().find((row) => row.credits === policy.credits);
  if (!pack) return;
  // Credits the month's AI ceiling leaves nothing to spend on are never bought by themselves. It goes on once there is room.
  if (await packsHeld(ctx, account.companyId, now, pack.credits)) return;
  // The Owner agreed to these words, price included. If they read differently now (the pack's price changed), nothing
  // is bought on the old agreement: automatic top-up turns off and the Owner is asked to agree to the new terms.
  if (creditAutoTopUpWording({ pack, belowCredits: policy.belowCredits, maxPerMonth: policy.maxPerMonth }) !== policy.wording) {
    await ctx.db.patch(account._id, { controls: { ...account.controls, autoTopUp: { enabled: false, credits: policy.credits, belowCredits: policy.belowCredits, maxPerMonth: policy.maxPerMonth } } });
    await recordEvent(ctx, { companyId: account.companyId, type: "billing.auto_top_up_off", actor: { kind: "system" }, subject: { table: "billingAccounts", id: account._id }, data: { reason: "terms_changed" } });
    await notify(ctx, account, "auto_top_up_failed", "Automatic credit top-ups are off: the credit pack's terms changed since you agreed to them. Nothing was charged. Agree to the new terms under Automatic top-up to turn them back on.");
    return;
  }
  const member = await ctx.db.get(policy.authorizedBy);
  if (!member || member.companyId !== account.companyId) return;
  // One still on its way, unconfirmed or unpaid stops the next: nothing is bought twice, and a failing card isn't tried in a loop.
  const { used, holding } = await automaticTopUps(ctx, account, now);
  if (holding) return;
  if (used >= Math.min(policy.maxPerMonth, AUTO_TOP_UP_MAX_PER_MONTH)) return;
  const intentId = await ctx.db.insert("billingIntents", { companyId: account.companyId, env: account.env, kind: "top_up", planId: pack.planId, quantity: pack.credits, memberId: member._id, stage: "previewing", automatic: true, createdAt: now, updatedAt: now });
  await recordEvent(ctx, { companyId: account.companyId, type: "billing.auto_top_up_started", actor: { kind: "system" }, subject: { table: "billingIntents", id: intentId }, data: { credits: pack.credits, below: policy.belowCredits, remaining } });
  await ctx.scheduler.runAfter(0, internal.billing.runIntent, { intentId });
}

/**
 * The Owner turns automatic AI credit top-ups on (with the exact wording they agreed to) or off. Only approved packs
 * on sale can be chosen, and only with an active plan and a card on file.
 */
export const setCreditAutoTopUp = ownerMutation({
  args: { enabled: v.boolean(), credits: v.optional(v.number()), belowCredits: v.optional(v.number()), maxPerMonth: v.optional(v.number()), wording: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const state = connectedOrRefuse();
    const account = await accountFor(ctx, ctx.companyId, state.env);
    if (!account) throw userError("Open Plan & usage once so the billing account can be set up, then try again.");
    const current = account.controls.autoTopUp;
    if (!args.enabled) {
      await ctx.db.patch(account._id, { controls: { ...account.controls, autoTopUp: { enabled: false, credits: current.credits, belowCredits: current.belowCredits, maxPerMonth: current.maxPerMonth } } });
      if (current.enabled) await recordEvent(ctx, { companyId: ctx.companyId, type: "billing.auto_top_up_off", actor: byMember(ctx), subject: { table: "billingAccounts", id: account._id }, data: {} });
      return null;
    }
    const pack = topUpPacks().find((row) => row.credits === args.credits);
    if (!pack) throw userError("Choose one of the credit packs on sale.");
    if (!account.plan || isFreeAutumnPlan(account.autumnPlanId)) throw userError("Automatic top-ups need an active paid plan.");
    if (cardStatus(account.card, Date.now()) !== "valid") throw userError("Add a valid card first: automatic top-ups charge the card on file.");
    const below = args.belowCredits ?? 0;
    if (!Number.isInteger(below) || below < AUTO_TOP_UP_BELOW.min || below > AUTO_TOP_UP_BELOW.max) throw userError(`Choose a whole number of credits from ${AUTO_TOP_UP_BELOW.min} to ${AUTO_TOP_UP_BELOW.max.toLocaleString("en-US")}.`);
    const max = args.maxPerMonth ?? 0;
    if (!Number.isInteger(max) || max < 1 || max > AUTO_TOP_UP_MAX_PER_MONTH) throw userError(`Choose from 1 to ${AUTO_TOP_UP_MAX_PER_MONTH} top-ups a month.`);
    const wording = creditAutoTopUpWording({ pack, belowCredits: below, maxPerMonth: max });
    if (args.wording !== wording) throw userError("The terms changed while you were reading them. Check them again and agree to the ones shown.");
    const now = Date.now();
    await ctx.db.patch(account._id, { controls: { ...account.controls, autoTopUp: { enabled: true, credits: pack.credits, belowCredits: below, maxPerMonth: max, authorizedAt: now, authorizedBy: ctx.member._id, wording } } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "billing.auto_top_up_authorized", actor: byMember(ctx), subject: { table: "billingAccounts", id: account._id }, data: { credits: pack.credits, below, max } });
    return null;
  },
});

/** What Plan & Usage shows for automatic AI credit top-ups: the policy, the packs it can use, and this month's use. */
export const creditAutoTopUp = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const state = billingState();
    if (!state.connected) return null;
    const account = await accountFor(ctx, ctx.companyId, state.env);
    if (!account) return null;
    const policy = account.controls.autoTopUp;
    const now = Date.now();
    const { used, holding } = await automaticTopUps(ctx, account, now);
    const member = policy.authorizedBy ? await ctx.db.get(policy.authorizedBy) : null;
    return {
      enabled: policy.enabled,
      credits: policy.credits ?? null,
      belowCredits: policy.belowCredits ?? null,
      maxPerMonth: policy.maxPerMonth ?? null,
      wording: policy.enabled ? (policy.wording ?? null) : null,
      authorizedAt: policy.enabled ? (policy.authorizedAt ?? null) : null,
      authorizedBy: policy.enabled && member ? member.name : null,
      usedThisMonth: used,
      waitingForPayment: holding === "owed",
      packs: isFreeAutumnPlan(account.autumnPlanId) ? [] : topUpPacks().map((pack) => ({ credits: pack.credits, priceCents: pack.priceCents })),
      hasPlan: !!account.plan && !isFreeAutumnPlan(account.autumnPlanId),
      cardValid: cardStatus(account.card, now) === "valid",
      limits: { below: AUTO_TOP_UP_BELOW, maxPerMonth: AUTO_TOP_UP_MAX_PER_MONTH },
    };
  },
});

const PROBLEMS_PER_MONTH = 31 * 24 * 60 * MINUTE;

export const setSpendingControls = ownerMutation({
  args: {
    /** Hard: no single piece of work holds more. */
    maxPerExecution: v.union(v.number(), v.null()),
    /** Soft: work above it waits for the Owner. */
    approvalThreshold: v.union(v.number(), v.null()),
    /** Hard: monthly credits for work no one asked for. */
    autonomousMonthly: v.union(v.number(), v.null()),
    /** Hard: monthly credits per agent ("chat", "studio" or an agent id). */
    agentBudgets: v.record(v.string(), v.number()),
    /** Alert only: tell the Owner when available credits fall below this. */
    lowBalance: v.union(v.number(), v.null()),
    /** Alert only: percentages of the monthly allowance. */
    alertPercents: v.array(v.number()),
    autoTopUp: v.object({ enabled: v.boolean(), credits: v.optional(v.number()), maxPerMonth: v.optional(v.number()) }),
  },
  handler: async (ctx, args) => {
    const state = connectedOrRefuse();
    const account = await accountFor(ctx, ctx.companyId, state.env);
    if (!account) throw userError("Open Plan & usage once so the billing account can be set up, then try again.");
    const whole = (value: number | null, label: string) => {
      if (value === null) return undefined;
      if (!Number.isInteger(value) || value < 1 || value > 10_000_000) throw userError(`${label} must be a whole number of credits.`);
      return value;
    };
    const alerts = [...new Set(args.alertPercents)].sort((a, b) => a - b);
    if (alerts.length > 5 || alerts.some((value) => !Number.isInteger(value) || value < 1 || value > 100)) throw userError("Alerts are up to five percentages between 1 and 100.");
    if (args.autoTopUp.enabled && !account.controls.autoTopUp.enabled) throw userError("Turn automatic top-ups on under Automatic top-up, where you agree to their terms.");
    const budgets: Record<string, number> = {};
    for (const [agent, value] of Object.entries(args.agentBudgets)) {
      if (agent !== "chat" && agent !== "studio" && agent !== "services" && agent !== "knowledge" && !(AGENT_IDS as readonly string[]).includes(agent)) throw userError("That agent is not known.");
      budgets[agent] = whole(value, `The budget for ${agentName(agent as Doc<"aiExecutions">["agent"])}`)!;
    }
    const maxPerExecution = whole(args.maxPerExecution, "The maximum for one piece of work");
    const approvalThreshold = whole(args.approvalThreshold, "The approval threshold");
    if (maxPerExecution !== undefined && approvalThreshold !== undefined && approvalThreshold > maxPerExecution) throw userError("The approval threshold must not be above the maximum for one piece of work.");
    await ctx.db.patch(account._id, { controls: { maxPerExecution, approvalThreshold, autonomousMonthly: whole(args.autonomousMonthly, "The monthly budget"), agentBudgets: budgets, lowBalance: whole(args.lowBalance, "The low-balance alert"), alertPercents: alerts, autoTopUp: account.controls.autoTopUp } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "billing.controls_changed", actor: byMember(ctx), subject: { table: "billingAccounts", id: account._id }, data: { maxPerExecution: args.maxPerExecution, approvalThreshold: args.approvalThreshold, autonomousMonthly: args.autonomousMonthly, lowBalance: args.lowBalance } });
    return null;
  },
});

// ── What people see ──────────────────────────────────────────────────────────────────────────────

/** Credits held right now for work in progress. */
async function reservedCredits(ctx: { db: QueryCtx["db"] }, companyId: Id<"companies">, since: number) {
  const rows = await ctx.db
    .query("aiExecutions")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId).gte("createdAt", since))
    .order("desc")
    .take(500);
  return rows.filter((row) => ACTIVE_STATES.has(row.state)).reduce((sum, row) => sum + row.credits, 0);
}

/** The compact indicator in Chat and before AI work. Every member sees it; it holds no prices or invoices. */
export const creditIndicator = companyQuery({
  args: {},
  handler: async (ctx) => {
    const state = billingState();
    if (!state.connected) return { state: "not_connected" as const, message: state.message, available: null, reserved: 0, low: false };
    if (!state.card) return { state: "not_approved" as const, message: state.problem ?? "", available: null, reserved: 0, low: false };
    const account = await accountFor(ctx, ctx.companyId, state.env);
    const reserved = await reservedCredits(ctx, ctx.companyId, Date.now() - 24 * 60 * MINUTE);
    if (!account) return { state: "unknown" as const, message: "Credits are checked when AI work starts.", available: null, reserved, low: false };
    // The month's AI ceiling comes first: with it used, credits say nothing about whether work can start.
    const room = await roomFor(ctx, ctx.companyId, Date.now());
    if (room.state === "used" || room.state === "paused") return { state: "ai_limit" as const, message: room.state === "used" ? `This month's AI work is used. New AI work opens again on ${room.resumesOn}, and everything else keeps working.` : (room.words ?? ""), available: account.credits?.remaining ?? 0, reserved, low: false };
    if (!account.plan) return { state: "no_plan" as const, message: "AI work needs an active plan.", available: account.credits?.remaining ?? 0, reserved, low: true };
    const available = account.credits?.remaining ?? 0;
    const included = account.credits?.included.granted ?? 0;
    return { state: available <= 0 ? ("empty" as const) : ("ok" as const), message: available <= 0 ? "No credits left. New AI work is paused; everything else keeps working." : "", available, reserved, low: included > 0 && available < included * 0.1 };
  },
});

export const intent = ownerQuery({
  whileLocked: true,
  args: { intentId: v.id("billingIntents") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.intentId);
    if (!row || row.companyId !== ctx.companyId) return null;
    const plan = row.kind === "plan_change" && row.planId && (PLAN_IDS as readonly string[]).includes(row.planId) ? (row.planId as keyof typeof PLANS) : null;
    // What the Owner agrees to, shown beside Autumn's exact charge before anything is paid.
    // The discount and trial are read from this intent, the record the provider request is built from, so the words agree with the charge.
    const discount = row.offer === "early" ? { firstMonthlyCents: earlyCentsOf(earlyPlanOf(row)), discountMonths: EARLY_OFFER.months } : row.offer === "recruiter_intro" ? { firstMonthlyCents: RECRUITER_INTRO.firstMonthCents, discountMonths: 1 } : row.offer === "recruiter_free" ? { firstMonthlyCents: 0, discountMonths: null } : null;
    // One company's Enterprise plan: its terms are the contract's (convex/enterprise.ts), never a list price.
    const contract = row.kind === "plan_change" && isEnterpriseAutumnPlan(row.planId) ? await ctx.db.query("enterpriseContracts").withIndex("by_autumn_plan", (q) => q.eq("autumnPlanId", row.planId!)).first() : null;
    const enterprise = contract && contract.companyId === ctx.companyId ? contract : null;
    const enterpriseAgents = AGENT_IDS.filter((agent) => agentReleased(agent) && planIncludesAgent("expand", agent)).map((agent) => AGENT_CATALOG[agent].name);
    const terms = enterprise
      ? { planName: "Enterprise", regularMonthlyCents: enterprise.monthlyCents, includedCredits: enterprise.includedCredits, agents: enterpriseAgents, firstMonthlyCents: enterprise.monthlyCents, discountMonths: null, trialDays: null, messagingSeparate: true }
      : plan
      ? {
          planName: PLANS[plan].name,
          regularMonthlyCents: PLANS[plan].monthlyCents,
          includedCredits: plan === "recruiter" ? recruiterCredits() : APPROVED_INCLUDED_CREDITS[plan],
          agents: AGENT_IDS.filter((agent) => agentReleased(agent) && planIncludesAgent(plan, agent)).map((agent) => AGENT_CATALOG[agent].name),
          firstMonthlyCents: discount?.firstMonthlyCents ?? PLANS[plan].monthlyCents,
          discountMonths: discount?.discountMonths ?? null,
          trialDays: row.trialDays ?? null,
          /** Text messages and emails Selestial sends are paid from the separate messaging balance, never from AI credits. */
          messagingSeparate: true,
        }
      : null;
    // An upgrade says what the company gains: the released agents the new plan includes that the current one doesn't.
    const current = verifiedPlan(ctx.company);
    const change = enterprise
      ? { fromName: current ? PLANS[current].name : null, fromMonthlyCents: current ? PLANS[current].monthlyCents : null, toName: "Enterprise", toMonthlyCents: enterprise.monthlyCents, gains: AGENT_IDS.filter((agent) => agentReleased(agent) && planIncludesAgent("expand", agent) && !(current && planIncludesAgent(current, agent))).map((agent) => ({ agent, name: AGENT_CATALOG[agent].name })) }
      : plan ? { fromName: current ? PLANS[current].name : null, fromMonthlyCents: current ? PLANS[current].monthlyCents : null, toName: PLANS[plan].name, toMonthlyCents: PLANS[plan].monthlyCents, gains: AGENT_IDS.filter((agent) => agentReleased(agent) && planIncludesAgent(plan, agent) && !(current && planIncludesAgent(current, agent))).map((agent) => ({ agent, name: AGENT_CATALOG[agent].name })) } : null;
    // The payment method Autumn will charge, for the checkout: brand, last four and expiry only.
    const state = billingState();
    const account = state.connected ? await accountFor(ctx, ctx.companyId, state.env) : null;
    const now = Date.now();
    const card = account ? { status: cardStatus(account.card, now), details: account.card ? { brand: account.card.brand, last4: account.card.last4, expMonth: account.card.expMonth, expYear: account.card.expYear } : null } : null;
    // The $1.00 check this purchase waits on, in words the dialog can act on: never the secret itself (billingCardCheck.authentication).
    const check = row.cardCheckId ? await ctx.db.get(row.cardCheckId) : null;
    const cardCheck = check && check.companyId === ctx.companyId ? { status: check.status, strict: check.strict === true, authExpiresAt: check.status === "authenticating" ? (check.authExpiresAt ?? null) : null } : null;
    // A new Recruiter start needs the check before anything is attached, and says so before the Owner confirms.
    const strictStart = coveredStart(row, account?.plan ?? null);
    const payInvoiceId = row.stage === "payment_needed" && !row.hosted && row.stripeInvoiceId && cardReadable(row.env) ? row.stripeInvoiceId : null;
    // Stripe's embedded form for Autumn's Checkout Session: its client secret only while the session is open, and only
    // while every key is still the sandbox's. The publishable key comes from the server, matched to the secret key's mode.
    const publishableKey = stripeConfig()?.publishableKey ?? null;
    const pageOpen = pageOffered(row, now);
    const form = formOpen(row, now) && checkoutFormAvailable(row.env) && publishableKey ? { clientSecret: row.form!.clientSecret!, publishableKey, submitted: row.form!.submittedAt !== undefined } : null;
    return { id: row._id, kind: row.kind, planId: row.kind === "top_up" ? null : (row.planId ?? null), quantity: row.quantity ?? null, stage: row.stage, preview: row.preview ?? null, url: row.hosted && row.stage === "payment_needed" && !pageOpen ? null : (row.url ?? null), problem: row.problem ?? null, offer: row.offer ?? null, trialDays: row.trialDays ?? null, promo: row.promo ?? null, terms, change, card, cardCheck, cardCheckDisclosure: strictStart, cardCheckRequired: row.kind === "plan_change" && cardCheckRequired(row.env), payInvoiceId, form, atRenewal: row.atRenewal === true, renewsAt: account?.subscription.periodEnd ?? null, checkout: await checkoutView(ctx, row, account, payInvoiceId !== null, now) };
  },
});

/**
 * What the checkout shows about a purchase, from evidence (lib/billing/checkout.ts): its customer-visible state, the
 * company it is for, the balance it adds to, the invoice that paid it, and a support reference. Never another
 * company's: the caller already checked the purchase is this company's, and the invoice is read from its own account.
 */
async function checkoutView(ctx: QueryCtx & { company: Doc<"companies"> }, row: Doc<"billingIntents">, account: Doc<"billingAccounts"> | null, payInvoice: boolean, now: number) {
  const ledger = row.kind === "messaging_top_up" ? await ctx.db.query("messagingTopUps").withIndex("by_intent", (q) => q.eq("intentId", row._id)).first() : null;
  const planObserved = row.hosted && row.kind === "plan_change" ? planArrived(targetPlanOf(row), { autumnPlanId: account?.autumnPlanId, scheduledAutumnPlanId: account?.subscription.scheduledAutumnPlanId }) : row.kind === "plan_change" && !!row.planId && (account?.plan === row.planId || account?.autumnPlanId === row.planId || account?.subscription.scheduledPlan === row.planId);
  const state = checkoutState({ kind: row.kind, stage: row.stage, attempts: row.attempts, unconfirmed: row.unconfirmed, reconcile: row.reconcile, paidAt: row.paidAt, fulfilledAt: row.fulfilledAt, url: row.url ?? null, payInvoice, planObserved, refunded: ledger?.status === "refunded" || ledger?.status === "partly_refunded" || (await packRefunded(ctx, row, account)), pageOpen: pageOffered(row, now), ...(row.hosted && row.kind === "plan_change" ? { hostedPlan: { due: (row.preview?.dueNowCents ?? 0) > 0 } } : {}), atRenewal: row.atRenewal === true, payForm: formOpen(row, now) && checkoutFormAvailable(row.env) && row.form?.submittedAt === undefined });
  const invoice = row.invoiceId ? (account?.invoices.find((entry) => entry.id === row.invoiceId) ?? null) : null;
  const policy = account?.controls.autoTopUp;
  return {
    state,
    origin: row.origin ?? null,
    companyName: ctx.company.name,
    env: row.env,
    reference: purchaseReference(row._id),
    createdAt: row.createdAt,
    sinceMs: now - row.updatedAt,
    paidAt: row.paidAt ?? null,
    fulfilledAt: row.fulfilledAt ?? null,
    automatic: row.automatic === true,
    /** Two identical purchases could own the same payment: support reconciles it, and nothing is bought again meanwhile. */
    reconciling: row.reconcile === "ambiguous",
    /** Staff are looking at a payment that didn't turn into what was bought. */
    withSupport: row.reconcile !== undefined,
    /** Paid on the provider's own page: whose page, whether it is open, and why it closed. Never its address here (`url` holds it while it is open). */
    hosted: row.hosted ? { kind: row.hosted.kind, page: row.hosted.destination ?? row.hosted.offered ?? null, startsHere: row.hosted.startsHere === true, open: pageOffered(row, now), closesAt: row.hosted.openedAt !== undefined ? closesAt(row) : null, closed: row.hosted.closed ?? null, completed: row.hosted.completedAt !== undefined } : null,
    /** The plan bought is on Autumn's record, whether or not its invoice has been matched yet. */
    planActive: planObserved,
    /** The method the Owner confirmed with: brand and last four. */
    paidWith: row.confirmedMethod ?? null,
    /** The method on file right now, as the purchase would be charged ("visa:4242" or "none"). */
    methodKey: methodKey(account?.card, now),
    taxConfirmed: row.preview?.taxCents !== undefined,
    /** A first card can be entered in Stripe's embedded form for Autumn's Checkout Session (sandbox only, lib/billing/checkoutForm.ts). */
    formAvailable: row.kind === "top_up" && checkoutFormAvailable(row.env),
    invoice: invoice ? { stripeId: invoice.stripeId ?? null, url: invoice.url, cents: invoice.cents, currency: invoice.currency, status: invoice.status } : null,
    credits:
      row.kind === "top_up" && account?.credits
        ? { available: account.credits.remaining, included: account.credits.included.remaining, purchased: account.credits.purchased.remaining, purchasedExpiresAt: account.credits.purchased.expiresAt, syncedAt: account.syncedAt }
        : null,
    messagingRemaining: row.kind === "messaging_top_up" ? (account?.messaging?.remaining ?? null) : null,
    /** Packs the Owner can switch to before paying: the same ones Billing sells, at their approved prices. */
    packs: row.kind === "top_up" && !isFreeAutumnPlan(account?.autumnPlanId) ? topUpPacks().map((pack) => ({ credits: pack.credits, priceCents: pack.priceCents, bonusPercent: pack.bonusPercent })) : [],
    autoReload: row.kind === "top_up" && policy ? { enabled: policy.enabled, credits: policy.credits ?? null, belowCredits: policy.belowCredits ?? null } : null,
  };
}

/** Whether Stripe refunded this credit pack's invoice in full. The credits themselves are Autumn's balance and are not taken back here. */
async function packRefunded(ctx: QueryCtx, row: Doc<"billingIntents">, account: Doc<"billingAccounts"> | null): Promise<boolean> {
  if (row.kind !== "top_up" || row.invoiceId === undefined) return false;
  const invoice = account?.invoices.find((entry) => entry.id === row.invoiceId);
  if (!invoice?.stripeId) return false;
  const refunds = await ctx.db
    .query("revenueEvents")
    .withIndex("by_env_ref_kind", (q) => q.eq("env", row.env).gte("ref", `refund:${invoice.stripeId}:`).lt("ref", `refund:${invoice.stripeId};`))
    .take(20);
  return refunds.length > 0 && refunds.reduce((sum, entry) => sum + entry.amountCents, 0) >= invoice.cents;
}

/**
 * Purchases where money may be moving, whether or not their dialog was closed: Billing and AI credits list them, so
 * closing a checkout never hides a charge, and the Owner can check one again instead of buying it twice.
 */
export const openPurchases = ownerQuery({
  whileLocked: true,
  args: {},
  handler: async (ctx) => {
    const state = billingState();
    if (!state.connected) return [];
    const now = Date.now();
    const account = await accountFor(ctx, ctx.companyId, state.env);
    const rows = await ctx.db
      .query("billingIntents")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gt("createdAt", now - OPEN_PURCHASE_WINDOW))
      .order("desc")
      .take(50);
    const out = [];
    for (const row of rows) {
      if (row.env !== state.env || (row.kind !== "top_up" && row.kind !== "messaging_top_up" && row.kind !== "plan_change")) continue;
      const view = await checkoutView(ctx, row, account, row.stage === "payment_needed" && !!row.stripeInvoiceId && cardReadable(row.env), now);
      if (!UNRESOLVED_STATES.has(view.state)) continue;
      out.push({ id: row._id, kind: row.kind, quantity: row.quantity ?? null, planName: row.planId && (PLAN_IDS as readonly string[]).includes(row.planId) ? PLANS[row.planId as PlanId].name : null, state: view.state, reference: view.reference, createdAt: row.createdAt, totalCents: row.preview?.dueNowCents ?? null, currency: row.preview?.currency ?? "usd", resumeUrl: pageOffered(row, now) ? (row.url ?? null) : null, canStartOver: row.hosted !== undefined && view.state === "page_open" });
    }
    return out.slice(0, 10);
  },
});

/**
 * The purchase an Owner just came back from a payment page for (?purchase=<id>), and whether billing has
 * confirmed it. Returning from the payment page proves nothing: this answers "confirmed" only once Autumn's own
 * record closed the purchase (the plan is active, or its paid invoice is there). An id from another company, one that
 * isn't an id at all, and a visit where nothing was bought (Stripe's billing portal, the page that adds a card) answer null.
 */
export const returning = ownerQuery({
  whileLocked: true,
  args: { purchase: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("billingIntents", args.purchase.slice(0, 64));
    const row = id ? await ctx.db.get(id) : null;
    if (!row || row.companyId !== ctx.companyId) return null;
    // The portal and the card page return here too. They finish without a payment, so there is none to call confirmed.
    if (row.kind !== "plan_change" && row.kind !== "top_up" && row.kind !== "messaging_top_up") return null;
    const plan = verifiedPlan(ctx.company);
    const now = Date.now();
    const hostedView = row.hosted ? await checkoutView(ctx, row, await accountFor(ctx, ctx.companyId, row.env), false, now) : null;
    const confirmed = hostedView ? hostedView.state === "fulfilled" : row.stage === "done" && (row.kind !== "plan_change" || plan === row.planId || row.planId === undefined);
    return {
      kind: row.kind,
      planId: row.planId ?? null,
      planName: row.planId && (PLAN_IDS as readonly string[]).includes(row.planId) ? PLANS[row.planId as keyof typeof PLANS].name : null,
      state: confirmed ? ("confirmed" as const) : row.stage === "failed" ? ("failed" as const) : ("confirming" as const),
      problem: row.stage === "failed" ? (row.problem ?? "The payment did not go through. Nothing was charged.") : null,
      sinceMs: Date.now() - row.updatedAt,
      /** A payment page that still needs the Owner (a card was declined, or the bank asked for verification). */
      url: (row.stage === "payment_needed" && (!row.hosted || pageOffered(row, now))) || (row.hosted && row.stage === "card_needed") ? (row.url ?? null) : null,
      /** For a purchase on the provider's page: exactly where it is, from the same evidence as its dialog. Null: paid in Selestial. */
      hosted: hostedView && hostedView.hosted ? { ...hostedView.hosted, intentId: row._id, state: hostedView.state, stage: row.stage, reference: hostedView.reference, planActive: hostedView.planActive, trialEndsAt: (await accountFor(ctx, ctx.companyId, row.env))?.subscription.trialEndsAt ?? null, invoice: hostedView.invoice, quantity: row.quantity ?? null, withSupport: hostedView.withSupport, authenticating: row.stage === "checking_card" && row.cardCheckId !== undefined && (await ctx.db.get(row.cardCheckId))?.status === "authenticating", note: row.problem ?? null } : null,
    };
  },
});

/**
 * Whether this company's verified plan is Recruiter on its own: its full-platform records (clients, jobs,
 * invoices, bookings, services, Google Ads) are read-only until it upgrades (lib/builders.ts fullPlan).
 */
export const planScope = companyQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const plan = verifiedPlan(ctx.company);
    const recruiterOnly = plan !== null && !isFullPlan(plan);
    if (!recruiterOnly) return { recruiterOnly, upgradeTo: null };
    // The cheapest full plan anyone can buy today (Launch once it is public, otherwise Operate): the one checkout accepts.
    const releases = await releaseStates(ctx);
    const target = FULL_PLANS.filter((id) => releases[id] === "public").sort((a, b) => PLANS[a].monthlyCents - PLANS[b].monthlyCents)[0] ?? null;
    return { recruiterOnly, upgradeTo: target ? PLANS[target].name : null };
  },
});

/**
 * The one entitlement answer for every screen: each agent's state for this company (included, finish setup,
 * upgrade with the plan that includes it, not released), from the verified plan and the live catalog
 * (convex/lib/billing/entitlements.ts). Screens read this; the server checks the same policy on every call.
 */
export const entitlements = companyQuery({
  args: {},
  whileLocked: true,
  handler: async (ctx) => {
    const onboarding = await onboardingOf(ctx, ctx.companyId);
    const recruiterSetUp = onboarding ? onboarding.status === "complete" : (await ctx.db.query("hiringNeeds").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "open")).first()) !== null;
    const context = await accessContextFor(ctx, ctx.company);
    return { ...entitlementsOf(ctx.company, { recruiter: recruiterSetUp }, context), onboarding: onboarding ? { status: effectiveStatus(onboarding, ctx.company), stage: onboarding.stage } : null };
  },
});

/** Settings → Plan & usage. The Owner only. */
/**
 * What moving to a cheaper plan changes here, screen by screen, shown with the confirmation (lib/billing/planChange.ts).
 * Null for a move up or to the same plan: an upgrade removes nothing.
 */
export const planChangeEffects = ownerQuery({
  args: { plan: v.union(v.literal("essentials"), v.literal("operate"), v.literal("expand"), v.literal("recruiter")) },
  handler: async (ctx, args) => {
    const from = verifiedPlan(ctx.company);
    if (!from || from === args.plan || isUpgrade(from, args.plan)) return null;
    const effects = await effectsOfChange(ctx, ctx.company, args.plan);
    const state = billingState();
    const account = state.connected ? await accountFor(ctx, ctx.companyId, state.env) : null;
    return effects ? { ...effects, toName: PLANS[args.plan].name, lines: planChangeWords(effects), /** The early-user price ends with the move and is never offered again. */ givesUpEarlyPrice: isEarlyAutumnPlan(account?.autumnPlanId) } : null;
  },
});

export const planAndUsage = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const state = billingState();
    const plan = verifiedPlan(ctx.company);
    const buyable = new Set<PlanId>();
    for (const id of ["essentials", "operate", "expand"] as const) if ((await maySubscribe(ctx, ctx.company, id)).ok) buyable.add(id);
    const holding = state.connected ? await accountFor(ctx, ctx.companyId, state.env) : null;
    const { moves, problem: moveDownBlocked } = await planMoves(ctx, ctx.company, holding);
    const catalog = {
      // Plans on sale, plus the one this company is on (a plan no longer sold is kept, never offered).
      // Plans this company may start now (their release state: lib/subscriptions/release.ts), plus the one it is on (a plan
      // no longer sold is kept, never offered). Expand's price reaches only a company on Expand or invited to it.
      // The smaller plans it can move down to at renewal are listed too, Recruiter included.
      plans: PLAN_IDS.filter((id) => buyable.has(id) || id === plan || moves.some((move) => move.plan === id)).map((id) => ({
        id,
        name: PLANS[id].name,
        monthlyCents: PLANS[id].monthlyCents,
        positioning: PLANS[id].positioning,
        summary: PLANS[id].summary,
        onSale: buyable.has(id),
        // What the plan holds, so a plan card can say what changes against the plan a company is on: the month's
        // included credits, its team limits, its running objectives, and its features that work today.
        details: {
          credits: id === "recruiter" ? recruiterCredits() : APPROVED_INCLUDED_CREDITS[id],
          limits: PLAN_LIMITS[id],
          objectives: id === "recruiter" ? null : OBJECTIVES.limits[id],
          objectivesBuilt: OBJECTIVES.built,
          features: (Object.keys(PLAN_FEATURES) as PlanFeature[]).filter((feature) => PLAN_FEATURES[feature].built && planIncludesFeature(id, feature)).map((feature) => PLAN_FEATURES[feature].name),
        },
      })),
      bothInclude: [...BOTH_PLANS_INCLUDE],
      agents: AGENT_IDS.map((agent) => ({ agent, name: AGENT_CATALOG[agent].name, department: AGENT_CATALOG[agent].department, released: agentReleased(agent), essentials: planIncludesAgent("essentials", agent), operate: planIncludesAgent("operate", agent), expand: planIncludesAgent("expand", agent), recruiter: planIncludesAgent("recruiter", agent), here: agentVerdict(ctx.company, agent).ok })),
      features: (Object.keys(PLAN_FEATURES) as PlanFeature[]).map((feature) => ({ feature, name: PLAN_FEATURES[feature].name, built: PLAN_FEATURES[feature].built, expandOnly: !planIncludesFeature("operate", feature), here: plan ? planIncludesFeature(plan, feature) && PLAN_FEATURES[feature].built : false })),
    };
    if (!state.connected) return { connected: false as const, message: state.message, plan, catalog };
    const account = await accountFor(ctx, ctx.companyId, state.env);
    const now = Date.now();
    const periodStart = account?.credits?.nextResetAt ? new Date(account.credits.nextResetAt).setUTCMonth(new Date(account.credits.nextResetAt).getUTCMonth() - 1) : Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);
    const executions = await ctx.db
      .query("aiExecutions")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gte("createdAt", Math.min(periodStart, now - PROBLEMS_PER_MONTH)))
      .order("desc")
      .take(2000);
    const inPeriod = executions.filter((row) => row.createdAt >= periodStart && row.env === state.env);
    const usage = new Map<string, { agent: string; task: string; label: string; units: number; credits: number }>();
    for (const row of inPeriod) {
      if (row.state !== "completed") continue;
      const key = `${row.agent}:${row.task}`;
      const entry = usage.get(key) ?? { agent: agentName(row.agent), task: row.task, label: TASKS[row.task].label, units: 0, credits: 0 };
      entry.units += row.completedUnits ?? 0;
      entry.credits += row.charged ?? 0;
      usage.set(key, entry);
    }
    const intents = await ctx.db
      .query("billingIntents")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(5);
    // The one Operate offer calculation, the same startPlanChange previews and confirmIntent re-checks.
    const offer = await operateOffer(ctx, { companyId: ctx.companyId, env: state.env, account, now });
    return {
      connected: true as const,
      env: state.env,
      problem: state.problem,
      /** The plans this company can move to: a larger one now, a smaller one at renewal. And why the smaller ones can't be chosen now. */
      moves,
      moveDownBlocked,
      rateCard: state.card ? { version: state.card.version, fixture: state.card.fixture, rates: TASKS_LIST.map((task) => ({ task, label: TASKS[task].label, unit: TASKS[task].unit, available: TASKS[task].available, credits: state.card!.rates[task] })) } : null,
      plan,
      catalog,
      account: account
        ? {
            plan: account.plan,
            /** On Recruiter Free: no charge, a small monthly allowance, no credit packs; upgrades are offered instead. */
            free: isFreeAutumnPlan(account.autumnPlanId),
            subscription: account.subscription,
            credits: account.credits,
            reserved: inPeriod.filter((row) => ACTIVE_STATES.has(row.state)).reduce((sum, row) => sum + row.credits, 0),
            controls: account.controls,
            notices: account.notices,
            invoices: account.invoices,
            syncedAt: account.syncedAt,
            syncProblem: account.syncProblem ?? null,
            // Owner-only, like everything here: the card's brand, last four digits and expiry, and nothing else.
            card: { status: cardStatus(account.card, now), details: account.card ? { brand: account.card.brand, last4: account.card.last4, expMonth: account.card.expMonth, expYear: account.card.expYear } : null },
            /** The trial's $1.00 card check (convex/billingCardCheck.ts), if one was made. */
            cardCheck: await latestCardCheck(ctx, ctx.companyId, state.env),
          }
        : null,
      usage: [...usage.values()].sort((a, b) => b.credits - a.credits),
      recent: executions.slice(0, 25).map((row) => ({ id: row._id, at: row.createdAt, agent: agentName(row.agent), task: TASKS[row.task].label, units: row.completedUnits ?? row.units, credits: row.charged ?? (ACTIVE_STATES.has(row.state) ? row.credits : 0), state: row.state, settlement: row.settlement, block: row.block ? BLOCK_WORDS[row.block] : null, rateCard: row.rateCardVersion, source: row.source ?? null })),
      /** The free trial the next Operate purchase actually includes, or null (lib/billing/operateOffer.ts). */
      operateTrialDays: offer.trialDays,
      /** The free trial the next Launch purchase includes, or null: the same rule as Operate's. */
      launchTrialDays: offer.eligibility.trial.eligible ? offer.eligibility.trial.days : null,
      /** The holiday offer, when the next Operate purchase is bought under it: its trial, then the early-user price if a place is open. */
      holidayOffer: offer.promo === HOLIDAY_OFFER.id ? { endsAt: HOLIDAY_OFFER.endsAt, teamSetup: true } : null,
      /** Exactly what the next Operate purchase would be: the plan card shows this, and the purchase sends it. */
      operateOffer: {
        offer: offer.offer,
        trialDays: offer.trialDays,
        promo: offer.promo,
        firstMonthlyCents: offer.firstMonthlyCents,
        discountMonths: offer.discountMonths,
        regularMonthlyCents: offer.regularMonthlyCents,
        includedCredits: APPROVED_INCLUDED_CREDITS.operate,
        teamSetup: offer.teamSetup,
        /** What the company could have, apart from what is selected. */
        eligibility: { early: offer.eligibility.early?.eligible === true, earlyReason: offer.eligibility.early?.reason ?? "has_plan", placesLeft: offer.eligibility.early?.placesLeft ?? null, trialDays: offer.eligibility.trial.eligible ? offer.eligibility.trial.days : null },
      },
      /** Selestial's team setting the company up with the Owner (convex/teamSetup.ts), once a holiday trial started. */
      teamSetup: await (async () => {
        const row = await ctx.db
          .query("teamSetups")
          .withIndex("by_company_promo", (q) => q.eq("companyId", ctx.companyId).eq("promo", HOLIDAY_OFFER.id))
          .first();
        return row && row.env === state.env ? { state: row.state } : null;
      })(),
      topUps: { packs: (isFreeAutumnPlan(account?.autumnPlanId) ? [] : topUpPacks()).map((pack) => ({ credits: pack.credits, priceCents: pack.priceCents, bonusPercent: pack.bonusPercent })), validity: "Purchased credits are used after the month's included credits run out. They do not reset or expire on a date, and can be used only while the company has an active plan.", consumption: "Included credits first, then purchased credits." },
      // A purchase still in progress is reopened for the Owner, unless they closed it or it has sat untouched for half an hour.
      pendingIntent: intents.find((row) => (row.stage === "previewing" || row.stage === "awaiting_confirmation" || row.stage === "card_needed" || row.stage === "checking_card" || row.stage === "submitting" || row.stage === "payment_needed") && row.dismissedAt === undefined && now - row.updatedAt < (row.stage === "card_needed" ? CARD_WAIT_MS : 30 * MINUTE))?._id ?? null,
    };
  },
});

const TASKS_LIST = Object.keys(TASKS) as (keyof typeof TASKS)[];

function agentName(agent: Doc<"aiExecutions">["agent"]): string {
  return agent === "chat" ? "Company Chat" : agent === "studio" ? "Marketing · Creative Studio" : agent === "services" ? "Services research" : agent === "knowledge" ? "Company knowledge" : agent === "team-coordinator" ? RETIRED_AGENT_NAMES[agent] : AGENT_CATALOG[agent].name;
}
