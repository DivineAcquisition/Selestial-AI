/**
 * Paying on a provider's own full page instead of in Selestial (docs/billing/16-hosted-checkout.md).
 *
 * Autumn stays the billing authority and makes every payable page. `billing.attach` with `redirect_mode: "always"`
 * answers with a page to send the Owner to: Stripe Checkout when the company has no payment method, Autumn's own
 * confirm-before-charge page ("Autumn Checkout") when it has one. Selestial creates no Checkout Session, PaymentIntent
 * or invoice of its own, so there is one order, one page and one charge.
 *
 * Two of Autumn's own sentences about "always" disagree ("review and confirm the charge" in its guide, "returns a URL
 * even if payment succeeds" in its reference), and Selestial pins an older API version than the docs describe. So a page
 * is never assumed: Autumn is asked, in a preview that charges nothing, whether it would redirect (`hostedOffered`),
 * and the answer to the attach is read for signs that money already moved (`readAnswer`) before anyone is sent on.
 *
 * Off unless the kind of purchase is named in BILLING_HOSTED_CHECKOUT. The flag decides new purchases only: a purchase
 * keeps the route it started with, so turning the flag off never strands one that is open.
 *
 * Pure functions only. convex/billing.ts and convex/billingHosted.ts call them.
 */
import type { AttachData, AutumnEnv, PreviewData } from "./autumn";
import { AUTUMN, earlyPlanOf, isNoChargeAutumnPlan, PLAN_IDS, type PlanId } from "./catalog";
import type { RawCheckoutSession } from "../finance/stripe";
import { isUpgrade } from "../subscriptions/plans";

export const HOSTED_FLAG = "BILLING_HOSTED_CHECKOUT";

/**
 * The kinds of purchase that can be switched on, each on its own.
 *   first_plan       no paid plan yet, or a free one, to a paid plan
 *   recruiter_start  a paid Recruiter start (its $1.00 check is strict: convex/billingCardCheck.ts coveredStart)
 *   upgrade          a paid plan to a larger one, on the same subscription
 *   credits          a pack of AI credits
 *   messaging        messaging funds
 */
export const HOSTED_KINDS = ["first_plan", "recruiter_start", "upgrade", "credits", "messaging"] as const;
export type HostedKind = (typeof HOSTED_KINDS)[number];

/** The kinds switched on here. Anything that isn't a known kind is ignored, so a typo turns nothing on. */
export function hostedKinds(env: Record<string, string | undefined> = process.env): ReadonlySet<HostedKind> {
  const named = (env[HOSTED_FLAG] ?? "").toLowerCase().split(",").map((value) => value.trim());
  return new Set(HOSTED_KINDS.filter((kind) => named.includes(kind)));
}

type Purchase = { kind: string; planId?: string; offer?: string; offerPlanId?: string; automatic?: boolean };

/** Autumn's own plan for a purchase: the app's plan, unless an offer has a plan of its own. */
export function targetPlanOf(intent: Purchase): string {
  switch (intent.offer) {
    case "early":
      return earlyPlanOf(intent);
    case "recruiter_intro":
      return AUTUMN.recruiterIntroPlan;
    case "recruiter_free":
      return AUTUMN.recruiterFreePlan;
    case "founding_partner":
      return AUTUMN.foundingPartnerPlan;
    default:
      return intent.planId ?? "";
  }
}

/**
 * Which hosted kind a purchase is, or null when it never goes to a hosted payment page: automatic top-ups (agreed to in
 * advance), free starts (nothing to pay), moves to a smaller plan at renewal and undoing one (nothing is paid now), and
 * everything that isn't a purchase.
 */
export function hostedKindOf(intent: Purchase, current: { plan: PlanId | null; autumnPlanId?: string | null }): HostedKind | null {
  if (intent.automatic) return null;
  if (intent.kind === "top_up") return "credits";
  if (intent.kind === "messaging_top_up") return "messaging";
  if (intent.kind !== "plan_change") return null;
  const target = targetPlanOf(intent);
  if (isNoChargeAutumnPlan(target)) return null;
  // A free or complimentary plan has no paid subscription to change: this is the company's first paid one.
  const paying = current.plan !== null && !isNoChargeAutumnPlan(current.autumnPlanId);
  if (paying && (PLAN_IDS as readonly string[]).includes(intent.planId ?? "")) {
    const to = intent.planId as PlanId;
    if (current.plan === to || !isUpgrade(current.plan!, to)) return null;
  }
  if (paying) return "upgrade";
  return intent.planId === "recruiter" ? "recruiter_start" : "first_plan";
}

/**
 * Whether a purchase could start without a page of its own: a free trial whose card goes through the $1.00 check first.
 * The card page is then the only page. A second one would only repeat a $0.00 total, and on December 26, 2026 Autumn's
 * was a full Stripe Checkout that asked for the card again although it was already on file. Used only when Autumn's
 * preview also says nothing is due today; anything due today is still confirmed on the provider's page.
 */
export function trialStartsHere(intent: { kind: string; trialDays?: number }, cardChecked: boolean): boolean {
  return intent.kind === "plan_change" && (intent.trialDays ?? 0) > 0 && cardChecked;
}

/** Autumn started it with no page to visit and no money taken. Anything else is read as a page (`readAnswer`). */
export function startedWithoutPage(data: AttachData): boolean {
  return !data.payment_url && !(data.invoice?.status === "paid" && data.invoice.total > 0);
}

// ── How long a page is offered ───────────────────────────────────────────────────────────────────────────────────

const MINUTE = 60_000;
/**
 * How long Selestial offers a payment page, and what Stripe is asked to close its page after. Stripe allows 30 minutes
 * to 24 hours; a purchase sent again after a lost answer goes up to 21 minutes later with the same body, so an hour
 * leaves Stripe more than its minimum.
 */
export const HOSTED_TTL_MS = 60 * MINUTE;
/** Reads after a page opens. Webhooks and the Owner coming back do the same sooner; these cover a browser that never returns. */
export const HOSTED_CHECKS_MS = [2, 5, 10, 20, 40, 62].map((minutes) => minutes * MINUTE);
/** Reads after Stripe says the page was paid, or the money is found, while Autumn's plan or credits haven't followed. */
export const SETTLE_CHECKS_MS = [1, 3, 10, 30, 60].map((minutes) => minutes * MINUTE);
/** Reads after Autumn says it already has the order but the answer with the page was lost: nobody was sent to pay. */
export const LOST_CHECKS_MS = [1, 3].map((minutes) => minutes * MINUTE);
/** A purchase that is still open holds back a second one of its kind for this long at most, whatever became of its page. */
export const HOSTED_OPEN_MS = 24 * 60 * MINUTE;

// ── Where a page may be ──────────────────────────────────────────────────────────────────────────────────────────

export type Destination = "stripe_checkout" | "stripe_invoice" | "autumn_checkout";
export type HostedPage = { destination: Destination; host: string; sessionId: string | null };

/**
 * What a provider's link is, or null when the Owner must not be sent there: not https, a login or port in the address, a
 * host that isn't Stripe's or Autumn's, or a Stripe session of the other mode. Autumn doesn't document the host of its
 * own page, so any useautumn.com address counts as Autumn's; the sandbox run records which one it is.
 */
export function hostedPage(url: unknown, env: AutumnEnv): HostedPage | null {
  if (typeof url !== "string") return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
  const host = parsed.hostname;
  if (host === "checkout.stripe.com") {
    const session = /\/(cs_(test|live)_[A-Za-z0-9]+)/.exec(parsed.pathname);
    if (session && (session[2] === "live") !== (env === "production")) return null;
    return { destination: "stripe_checkout", host, sessionId: session?.[1] ?? null };
  }
  if (host === "invoice.stripe.com") return { destination: "stripe_invoice", host, sessionId: null };
  if (host === "useautumn.com" || host.endsWith(".useautumn.com")) return { destination: "autumn_checkout", host, sessionId: null };
  return null;
}

/** The page Autumn says it would send the Owner to for this exact request, or null when it doesn't promise one. */
export function hostedOffered(preview: Pick<PreviewData, "redirect_to_checkout" | "checkout_type">): Extract<Destination, "stripe_checkout" | "autumn_checkout"> | null {
  if (preview.redirect_to_checkout !== true) return null;
  return preview.checkout_type === "stripe_checkout" || preview.checkout_type === "autumn_checkout" ? preview.checkout_type : null;
}

export type HostedAnswer =
  /** A page to pay on. `attempted`: Autumn already tried the saved card, which it should not have. */
  | { kind: "open"; page: HostedPage; url: string; attempted: boolean }
  /** No page, or a paid invoice beside it: money may already have moved. Never opened, never sent again, only checked. */
  | { kind: "maybe_charged" }
  /** A page somewhere Selestial doesn't know. The Owner is not sent there, so it can't be paid. */
  | { kind: "refused"; host: string };

/** What Autumn's answer to a hosted attach means, before the Owner is sent anywhere. */
export function readAnswer(data: AttachData, env: AutumnEnv): HostedAnswer {
  if (!data.payment_url || data.invoice?.status === "paid") return { kind: "maybe_charged" };
  const page = hostedPage(data.payment_url, env);
  if (!page) {
    let host = "unreadable";
    try {
      host = new URL(data.payment_url).hostname.slice(0, 100);
    } catch {
      // Kept as "unreadable": the address itself is never recorded.
    }
    return { kind: "refused", host };
  }
  const code = data.required_action?.code;
  return { kind: "open", page, url: data.payment_url, attempted: code === "payment_failed" || code === "3ds_required" || code === "payment_processing" || page.destination === "stripe_invoice" };
}

// ── What the Owner agreed to ─────────────────────────────────────────────────────────────────────────────────────

type Terms = { currency: string; dueNowCents: number; nextCycleCents: number | null; effectiveAt: number | null; taxCents?: number };

/** Proration runs by the second. A plan change's amount may move this much between the review and the page without a new review. */
export const PRORATION_DRIFT_CENTS = 100;

/**
 * Whether what is about to be bought differs from what the Owner reviewed. Credits and funds have fixed prices: any
 * difference counts. A plan change's prorated amount falls a little by the minute, so only a real change does.
 */
export function termsChanged(before: Terms, after: Terms, kind: string): boolean {
  if (before.currency !== after.currency) return true;
  if (kind !== "plan_change") return before.dueNowCents !== after.dueNowCents || (before.taxCents ?? null) !== (after.taxCents ?? null);
  if (before.nextCycleCents !== after.nextCycleCents) return true;
  if ((before.effectiveAt === null) !== (after.effectiveAt === null)) return true;
  if ((before.dueNowCents === 0) !== (after.dueNowCents === 0)) return true;
  return Math.abs(before.dueNowCents - after.dueNowCents) > PRORATION_DRIFT_CENTS;
}

// ── Evidence for a plan ──────────────────────────────────────────────────────────────────────────────────────────

/** Whether Autumn's record shows the exact plan bought: its own plan id, so a free or complimentary plan never reads as the paid one. */
export function planArrived(target: string, record: { autumnPlanId?: string | null; scheduledAutumnPlanId?: string | null }): boolean {
  return target !== "" && (record.autumnPlanId === target || record.scheduledAutumnPlanId === target);
}

// ── What Stripe says about its page ──────────────────────────────────────────────────────────────────────────────

export type SessionOutcome =
  /** Completed: paid, or nothing was due (a trial). The plan or credits still need Autumn's record. */
  | { kind: "complete"; stripeInvoiceId: string | null }
  /** Completed, with a payment that takes time to settle (a bank debit). Not paid yet. */
  | { kind: "processing" }
  | { kind: "open" }
  | { kind: "expired" }
  /** Another customer's, or the other mode's. Never used. */
  | { kind: "mismatch" };

export function sessionOutcome(session: RawCheckoutSession, expected: { sessionId: string; customerId: string | null; livemode: boolean }): SessionOutcome {
  if (session.id !== expected.sessionId) return { kind: "mismatch" };
  if (session.livemode !== undefined && session.livemode !== expected.livemode) return { kind: "mismatch" };
  const customer = typeof session.customer === "string" ? session.customer : (session.customer?.id ?? null);
  if (customer && expected.customerId && customer !== expected.customerId) return { kind: "mismatch" };
  if (session.status === "expired") return { kind: "expired" };
  if (session.status !== "complete") return { kind: "open" };
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") return { kind: "processing" };
  const invoice = typeof session.invoice === "string" ? session.invoice : (session.invoice?.id ?? null);
  return { kind: "complete", stripeInvoiceId: invoice && /^in_\w+$/.test(invoice) ? invoice : null };
}
