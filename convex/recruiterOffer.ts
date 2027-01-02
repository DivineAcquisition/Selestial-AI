/**
 * The introductory Recruiter offer ($39, then $69), inside the workspace (/app/recruiter-start): link a verified
 * booking to the company when there is one, show what this company can do, start the $39 checkout through the existing billing
 * intent, and keep the month-one move to $69 running. The rule is convex/lib/demo/intro.ts; the design is
 * docs/sales/demo-confirmed.md.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { startIntent } from "./billing";
import { accountFor, billingState, customerIdFor } from "./lib/billing/access";
import { attach, attachBody } from "./lib/billing/autumn";
import { cardStatus } from "./lib/billing/card";
import { isOwner } from "./lib/roles";
import { AUTUMN, isFreeAutumnPlan, isFullPlan, PLANS, RECRUITER_FREE, RECRUITER_INTRO } from "./lib/billing/catalog";
import { FREE_FULL_WORDS, freePlaceOpen, freePlacesUsed, releaseFreePlace } from "./lib/billing/freePlaces";
import { syncAccount } from "./lib/billing/reserve";
import { areaBuilders, publicQuery, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { DEMO_FOCUS_WORDS, keyHash } from "./lib/demo/booking";
import { introEligibility, introFor, linkedBooking, recruiterCheckoutOn, recruiterCredits, recruiterFreeOn, releaseIntro, type IntroVerdict } from "./lib/demo/intro";
import { appOrigin } from "./lib/invitations";
import { rateCardAt } from "./lib/messagingBilling/rates";
import { beginOnboarding } from "./lib/recruiter/onboarding";

/** Recruiting area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { companyQuery, ownerMutation } = areaBuilders("recruiting");

const HOUR = 3_600_000;
const SWITCH_BACKOFF = [1, 3, 6].map((hours) => hours * HOUR);
const SWITCH_VERIFY_MS = 6 * HOUR;

/** What Recruiter costs and includes, from the catalog and configuration only. Shown before anyone pays. */
export function recruiterTerms() {
  return {
    firstMonthCents: RECRUITER_INTRO.firstMonthCents,
    monthlyCents: PLANS.recruiter.monthlyCents,
    /** Selestial Credits included each month, or null when no allowance is configured (checkout stays closed). */
    credits: recruiterCredits(),
    /** Recruiter Free's monthly credits. No charge, but a card on file that takes a $1.00 hold, released at once. */
    freeCredits: RECRUITER_FREE.credits,
    /** How many companies can ever have Recruiter Free. */
    freePlaces: RECRUITER_FREE.places,
    /** The messaging rates in force (units of $0.0001), charged from the prepaid balance, apart from the plan. */
    messaging: rateCardAt(Date.now()).rates,
  };
}

// ── Linking the booking ──────────────────────────────────────────────────────────────────────────

/** The booking a sign-up handoff key names, followed through reschedules. Null for an unknown or expired key. */
async function bookingForHandoff(ctx: QueryCtx | MutationCtx, handoff: string, now: number): Promise<Doc<"demoBookings">[] | null> {
  const key = await ctx.db
    .query("demoBookingKeys")
    .withIndex("by_hash", (q) => q.eq("hash", keyHash(handoff.trim())))
    .unique();
  if (!key || key.kind !== "handoff" || key.expiresAt < now) return null;
  const chain: Doc<"demoBookings">[] = [];
  let uid: string | undefined = key.uid;
  for (let hop = 0; uid && hop < 10; hop += 1) {
    const row: Doc<"demoBookings"> | null = await ctx.db
      .query("demoBookings")
      .withIndex("by_uid", (q) => q.eq("uid", uid!))
      .unique();
    if (!row) break;
    chain.push(row);
    uid = row.rescheduledTo;
  }
  return chain.length ? chain : null;
}

/**
 * A company that came for Recruiter goes to Recruiter's own guided setup: the full-platform setup (services,
 * pricing, dispatch, booking pages) is never forced on it, and it stays available from the workspace. Nothing
 * is marked as set up here: Recruiter counts as set up only once its application is published
 * (convex/recruiterOnboarding.ts). Before a purchase is verified the record waits in "purchase".
 */
async function enterForRecruiter(ctx: MutationCtx & MemberAccess, now: number) {
  await beginOnboarding(ctx, "purchase", now);
}

/** /app/recruiter-start opened by its Owner (from the landing page or a booked demo): skip the full-platform setup. */
export const enter = ownerMutation({
  args: {},
  handler: async (ctx) => {
    await enterForRecruiter(ctx, Date.now());
    return null;
  },
});

/**
 * Links the verified booking to this company. The handoff key (made from the confirmation link, valid two
 * hours) is the proof: an email address that happens to match is never enough. A booking already linked to a
 * different company stays with it.
 */
export const linkBooking = ownerMutation({
  args: { handoff: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const chain = await bookingForHandoff(ctx, args.handoff, now);
    if (!chain) return { status: "expired" as const };
    const other = chain.find((row) => row.companyId && row.companyId !== ctx.companyId);
    if (other) return { status: "linked_elsewhere" as const };
    for (const row of chain) if (!row.companyId) await ctx.db.patch(row._id, { companyId: ctx.companyId, linkedBy: ctx.member.userId ?? String(ctx.member._id), linkedAt: now, updatedAt: now });
    await enterForRecruiter(ctx, now);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "demo.booking_linked", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { bookings: chain.length } });
    return { status: "linked" as const };
  },
});

// ── What the page shows ──────────────────────────────────────────────────────────────────────────

export type RecruiterProgress = { kind: "not_started" } | { kind: "started" } | { kind: "ready"; applications: number };

/** How far Recruiter's own setup has come, from the company's real records only. */
export async function recruiterProgress(ctx: QueryCtx, companyId: Id<"companies">): Promise<RecruiterProgress> {
  const need = (status?: "open") =>
    ctx.db
      .query("hiringNeeds")
      .withIndex("by_company_status", (q) => (status ? q.eq("companyId", companyId).eq("status", status) : q.eq("companyId", companyId)))
      .first();
  if (!(await need())) return { kind: "not_started" };
  if (!(await need("open"))) return { kind: "started" };
  const applications = await ctx.db
    .query("applications")
    .withIndex("by_company_stage", (q) => q.eq("companyId", companyId))
    .take(500);
  return { kind: "ready", applications: applications.length };
}

/** /app/recruiter-start: everything the page decides from, worked out on the server. */
export const state = companyQuery({
  args: {},
  handler: async (ctx) => {
    const billing = billingState();
    const now = Date.now();
    const env = billing.connected ? billing.env : null;
    const account = env ? await accountFor(ctx, ctx.companyId, env) : null;
    const booking = await linkedBooking(ctx, ctx.companyId);
    const verdict: IntroVerdict = env ? await introEligibility(ctx, { companyId: ctx.companyId, env, account, now }) : { kind: "closed" };
    const intro = env ? await introFor(ctx, ctx.companyId, env) : null;
    const intents = await ctx.db
      .query("billingIntents")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gt("createdAt", now - 24 * HOUR))
      .order("desc")
      .take(10);
    const open = intents.find((row) => row.offer !== "recruiter_free" && (row.offer === "recruiter_intro" || (row.kind === "plan_change" && row.planId === "recruiter")) && (row.stage === "previewing" || row.stage === "awaiting_confirmation" || row.stage === "card_needed" || row.stage === "checking_card" || row.stage === "submitting" || row.stage === "payment_needed"));
    const onRecruiter = account?.plan === "recruiter";
    const onFree = onRecruiter && isFreeAutumnPlan(account?.autumnPlanId);
    const freeOffered = billing.connected && recruiterFreeOn() && !account?.plan;
    const freeAvailable = freeOffered && env !== null && (await freePlaceOpen(ctx, ctx.companyId, env, now));
    const startingFree = intents.find((row) => row.offer === "recruiter_free" && (row.stage === "submitting" || row.stage === "previewing" || row.stage === "awaiting_confirmation" || row.stage === "card_needed" || row.stage === "checking_card"));
    return {
      role: ctx.role,
      connected: billing.connected,
      plan: account?.plan ?? null,
      /** Recruiter is active on Autumn's record (paid, or Recruiter Free). */
      active: onRecruiter,
      /** On Recruiter Free: the paid plans are offered as upgrades. */
      free: onFree,
      /** Recruiter Free can be started here: switched on, a place is left, and the company has no plan yet. */
      freeAvailable,
      /** It would be, but all of its places are taken. */
      freeFull: freeOffered && !freeAvailable,
      /**
       * Owner only, and only while Recruiter Free can be started: the card on file (brand, last four, expiry), so the
       * paywall can check that card and ask before a new one replaces it as the default.
       */
      card: isOwner(ctx.role) && freeAvailable ? { status: cardStatus(account?.card, now), details: account?.card ? { brand: account.card.brand, last4: account.card.last4, expMonth: account.card.expMonth, expYear: account.card.expYear } : null } : null,
      /** Recruiter Free is being started (no payment): shown as "starting", never offered twice. */
      startingFree: !onRecruiter && startingFree !== undefined,
      /** That free start's purchase: it waits for a card on file and its $1.00 check (convex/billingCardCheck.ts). */
      freeIntentId: !onRecruiter && startingFree ? startingFree._id : null,
      introMonth: account?.autumnPlanId === AUTUMN.recruiterIntroPlan,
      eligibility: verdict.kind,
      /** A purchase is under way: shown as processing, never as "buy again". */
      processing: !onRecruiter && (open !== undefined || (intro?.state === "reserved" && intro.reservedUntil > now)),
      openIntentId: open?._id ?? null,
      booking: booking ? { status: booking.status, startTime: booking.startTime ?? null, focus: booking.focus ? DEMO_FOCUS_WORDS[booking.focus] : null } : null,
      terms: recruiterTerms(),
      checkoutOpen: recruiterCheckoutOn(),
      /** Recruiter at its regular $69 a month, for a company the introductory month doesn't apply to. */
      regular: billing.connected && recruiterCheckoutOn() && (!onRecruiter || onFree) && !isFullPlan(account?.plan ?? null) && verdict.kind !== "eligible",
      renewsAt: account?.subscription.periodEnd ?? null,
      progress: onRecruiter || isFullPlan(account?.plan ?? null) ? await recruiterProgress(ctx, ctx.companyId) : null,
    };
  },
});

// ── The public count ─────────────────────────────────────────────────────────────────────────────

export type PublicFreePlaces = { places: number; used: number };

/** The landing page's live count of Recruiter Free places: one aggregate, no company. Null when it isn't offered here. */
export const freePlaces = publicQuery({
  args: {},
  handler: async (ctx): Promise<PublicFreePlaces | null> => {
    const billing = billingState();
    if (!billing.connected || !recruiterFreeOn()) return null;
    return { places: RECRUITER_FREE.places, used: Math.min(RECRUITER_FREE.places, await freePlacesUsed(ctx, billing.env)) };
  },
});

// ── Starting the purchase ────────────────────────────────────────────────────────────────────────

const REFUSALS: Record<Exclude<IntroVerdict["kind"], "eligible">, string> = {
  closed: "Online checkout for Recruiter isn't open yet. Your demo is still booked.",
  included: "Recruiter is already included in your plan.",
  subscribed: "Recruiter is already active for this company.",
  used: "This company has already used the introductory month.",
  not_new: "The introductory month is for companies new to Recruiter.",
};

/**
 * Starts the $39 purchase, Owner only, as the existing billing intent: Autumn previews the exact charge
 * (taxes included where they apply), the Owner confirms, and the introductory month is reserved then.
 * A second click while one is open returns the same purchase.
 */
export const start = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const billing = billingState();
    if (!billing.connected) throw userError("Billing isn’t available yet.", "limit");
    const now = Date.now();
    const open = (
      await ctx.db
        .query("billingIntents")
        .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gt("createdAt", now - 30 * 60_000))
        .order("desc")
        .take(10)
    ).find((row) => row.offer === "recruiter_intro" && (row.stage === "previewing" || row.stage === "awaiting_confirmation" || row.stage === "card_needed" || row.stage === "checking_card" || row.stage === "submitting" || row.stage === "payment_needed"));
    if (open) return open._id;
    const account = await accountFor(ctx, ctx.companyId, billing.env);
    const verdict = await introEligibility(ctx, { companyId: ctx.companyId, env: billing.env, account, now });
    if (verdict.kind !== "eligible") throw userError(REFUSALS[verdict.kind]);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "demo.recruiter_checkout_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { offer: RECRUITER_INTRO.offerId, version: RECRUITER_INTRO.version } });
    return startIntent(ctx, { kind: "plan_change", planId: "recruiter", stage: "previewing", offer: "recruiter_intro", returnTo: "recruiter_start" });
  },
});

/**
 * Starts Recruiter at its regular $69 a month, Owner only: for a company the introductory month doesn't apply to
 * (it had Recruiter before). The same billing intent and dialog as every plan.
 */
export const startRegular = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const billing = billingState();
    if (!billing.connected) throw userError("Billing isn’t available yet.", "limit");
    if (!recruiterCheckoutOn()) throw userError(REFUSALS.closed);
    const now = Date.now();
    const open = (
      await ctx.db
        .query("billingIntents")
        .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gt("createdAt", now - 30 * 60_000))
        .order("desc")
        .take(10)
    ).find((row) => row.kind === "plan_change" && row.planId === "recruiter" && (row.stage === "previewing" || row.stage === "awaiting_confirmation" || row.stage === "card_needed" || row.stage === "checking_card" || row.stage === "submitting" || row.stage === "payment_needed"));
    if (open) return open._id;
    const account = await accountFor(ctx, ctx.companyId, billing.env);
    if (isFullPlan(account?.plan ?? null)) throw userError(REFUSALS.included);
    if (account?.plan === "recruiter" && !isFreeAutumnPlan(account.autumnPlanId)) throw userError(REFUSALS.subscribed);
    // Someone who can still get the $39 month is never charged $69 for it by mistake.
    if ((await introEligibility(ctx, { companyId: ctx.companyId, env: billing.env, account, now })).kind === "eligible") throw userError("Recruiter's $39 first month is available to you. Start it from the button for $39.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recruiter.checkout_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { price: "regular" } });
    return startIntent(ctx, { kind: "plan_change", planId: "recruiter", stage: "previewing", returnTo: "recruiter_start" });
  },
});

/**
 * Starts Recruiter Free, Owner only. Nothing is charged, but like every plan start it needs a card on file that takes a
 * $1.00 hold, released at once (convex/billingCardCheck.ts, strict for a new Recruiter start). So it is previewed and
 * confirmed like every plan: the Owner sees the plan, $0 due now, the monthly credits, the card and the hold before
 * anything happens. Billing sync then moves Recruiter's guided setup on, as after a purchase. Offered to a company with
 * no plan only (lib/billing/catalog.ts RECRUITER_FREE). A second click while one is open returns it.
 */
export const startFree = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const billing = billingState();
    if (!billing.connected) throw userError("Billing isn’t available yet.", "limit");
    if (!recruiterFreeOn()) throw userError("Recruiter Free isn't available yet. Nothing has been charged.");
    const now = Date.now();
    const open = (
      await ctx.db
        .query("billingIntents")
        .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gt("createdAt", now - 30 * 60_000))
        .order("desc")
        .take(10)
    ).find((row) => row.offer === "recruiter_free" && (row.stage === "previewing" || row.stage === "awaiting_confirmation" || row.stage === "submitting" || row.stage === "card_needed" || row.stage === "checking_card"));
    if (open) return open._id;
    const account = await accountFor(ctx, ctx.companyId, billing.env);
    if (account?.plan === "recruiter") throw userError(REFUSALS.subscribed);
    if (account?.plan) throw userError(REFUSALS.included);
    if (!(await freePlaceOpen(ctx, ctx.companyId, billing.env, now))) throw userError(FREE_FULL_WORDS, "limit");
    await enterForRecruiter(ctx, now);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "recruiter.free_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { offer: RECRUITER_FREE.offerId, version: RECRUITER_FREE.version } });
    return startIntent(ctx, { kind: "plan_change", planId: "recruiter", stage: "previewing", offer: "recruiter_free", returnTo: "recruiter_start" });
  },
});

// ── The month-one move to $69, and abandoned checkouts ───────────────────────────────────────────

/**
 * Hourly (convex/crons.ts). Each step is idempotent. A company stays "claimed" for its whole first month, after its move
 * was confirmed too, so those are read to the end a page at a time: a bounded read never got past the first of them.
 */
export const sweep = internalMutation({
  args: { env: v.optional(v.union(v.literal("sandbox"), v.literal("production"))), cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<void> => {
    const now = Date.now();
    const env = args.env ?? "sandbox";
    if (args.cursor === undefined) {
      // Free starts nobody finished give their place back.
      for (const row of await ctx.db
        .query("recruiterFreePlaces")
        .withIndex("by_env_state", (q) => q.eq("env", env).eq("state", "reserved"))
        .take(200)) {
        if (row.reservedUntil <= now) await releaseFreePlace(ctx, row, now);
      }
      for (const row of await ctx.db
        .query("recruiterIntros")
        .withIndex("by_env_state", (q) => q.eq("env", env).eq("state", "reserved"))
        .take(200)) {
        if (row.reservedUntil <= now && (await releaseIntro(ctx, row, "The payment was not completed in time, so the introductory month was not used.", now))) {
          await recordEvent(ctx, { companyId: row.companyId, type: "billing.recruiter_intro_released", actor: { kind: "system" }, subject: { table: "companies", id: row.companyId }, data: { reason: "expired" } });
        }
      }
    }
    const claimed = await ctx.db
      .query("recruiterIntros")
      .withIndex("by_env_state", (q) => q.eq("env", env).eq("state", "claimed"))
      .paginate({ cursor: args.cursor ?? null, numItems: 200 });
    for (const row of claimed.page) {
      if (row.switchConfirmedAt || (row.switchNextAt ?? 0) > now) continue;
      const account = await accountFor(ctx, row.companyId, env);
      if (!account || account.autumnPlanId !== AUTUMN.recruiterIntroPlan || account.subscription.endsAt !== null) continue;
      await ctx.db.patch(row._id, { switchRequestedAt: row.switchRequestedAt ?? now, switchNextAt: now + SWITCH_VERIFY_MS, updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.recruiterOffer.scheduleSwitch, { introId: row._id });
    }
    if (!claimed.isDone) await ctx.scheduler.runAfter(0, internal.recruiterOffer.sweep, { env, cursor: claimed.continueCursor });
    else if (env === "sandbox") await ctx.scheduler.runAfter(0, internal.recruiterOffer.sweep, { env: "production" });
  },
});

export const switchContext = internalQuery({
  args: { introId: v.id("recruiterIntros") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.introId);
    if (!row || row.state !== "claimed" || row.switchConfirmedAt) return null;
    const state = billingState();
    if (!state.connected || state.env !== row.env) return null;
    return { companyId: row.companyId, customerId: customerIdFor(row.companyId), attempts: row.switchAttempts ?? 0 };
  },
});

/**
 * Asks Autumn to move the company from "recruiter_intro" to "recruiter" at the end of the first paid month.
 * $69 costs more, so without `plan_schedule: "end_of_cycle"` Autumn would charge the difference now. The same
 * call, and the same caveat, as the early-user move (convex/earlyOffer.ts scheduleSwitch).
 */
export const scheduleSwitch = internalAction({
  args: { introId: v.id("recruiterIntros") },
  handler: async (ctx, args): Promise<void> => {
    const target = await ctx.runQuery(internal.recruiterOffer.switchContext, args);
    if (!target) return;
    const body = attachBody({ customerId: target.customerId, planId: AUTUMN.plans.recruiter, successUrl: `${appOrigin() ?? "https://app.selestial.io"}/app/settings/billing`, schedule: "end_of_cycle" });
    const answer = await attach(body, `recruiter-switch:${args.introId}:${target.attempts}`);
    if ((answer.kind === "ok" && !answer.data.payment_url) || answer.kind === "replayed") {
      await ctx.runMutation(internal.recruiterOffer.switchAnswered, { introId: args.introId, outcome: "sent" });
      await syncAccount(ctx, target.companyId);
      return;
    }
    const problem = answer.kind === "ok" ? "Autumn asked for a payment page instead of scheduling the move." : answer.kind === "refused" || answer.kind === "unavailable" ? answer.message : "Autumn did not confirm the move.";
    await ctx.runMutation(internal.recruiterOffer.switchAnswered, { introId: args.introId, outcome: answer.kind === "refused" || answer.kind === "ok" ? "refused" : "unavailable", problem });
  },
});

export const switchAnswered = internalMutation({
  args: { introId: v.id("recruiterIntros"), outcome: v.union(v.literal("sent"), v.literal("refused"), v.literal("unavailable")), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.introId);
    if (!row || row.state !== "claimed") return;
    const now = Date.now();
    if (args.outcome === "sent") {
      await ctx.db.patch(row._id, { switchProblem: undefined, switchNextAt: now + SWITCH_VERIFY_MS, updatedAt: now });
      await recordEvent(ctx, { companyId: row.companyId, type: "billing.recruiter_intro_switch_requested", actor: { kind: "system" }, subject: { table: "companies", id: row.companyId } });
      return;
    }
    const attempts = (row.switchAttempts ?? 0) + (args.outcome === "refused" ? 1 : 0);
    await ctx.db.patch(row._id, { switchAttempts: attempts, switchProblem: (args.problem ?? "Autumn could not be reached.").slice(0, 300), switchNextAt: now + (args.outcome === "refused" ? (SWITCH_BACKOFF[attempts - 1] ?? 6 * HOUR) : HOUR), updatedAt: now });
    await recordEvent(ctx, { companyId: row.companyId, type: "billing.recruiter_intro_switch_failed", actor: { kind: "system" }, subject: { table: "companies", id: row.companyId }, data: { outcome: args.outcome, attempts } });
  },
});
