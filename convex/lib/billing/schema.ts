/**
 * Billing records. None of them is a subscription engine or a credit wallet: Autumn holds plans and
 * balances. These keep the company-to-customer mapping, a read-only copy of what Autumn last said, one row
 * per piece of AI work with its charge and settlement, and references to Autumn's webhooks and to the
 * purchases people started, for reconciliation and retries.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { PLAN_IDS, STORED_AGENT_IDS } from "./catalog";
import { HOSTED_KINDS } from "./hosted";
import { TASK_IDS } from "./rateCards";
import { CHECKOUT_ORIGINS, RETURN_PAGE_KEYS } from "./returns";
import { addressValidator, detailsValidator, invoiceFields, methodValidator } from "./workspace";
import { CANCEL_REASONS, OFFER_IDS, STAY_NEEDS } from "./retention";

export const envValidator = v.union(v.literal("sandbox"), v.literal("production"));
export const planValidator = literals(PLAN_IDS);

/** Why something cannot run, kept apart so each can be explained and fixed in its own way. */
export const BLOCKS = ["not_connected", "not_approved", "not_released", "plan", "permission", "credits", "integration", "billing_unavailable", "budget", "needs_authorization", /** The company's AI work for the month is used, or stopped (lib/aiBudget). No credits are held. */ "ai_limit"] as const;
export type Block = (typeof BLOCKS)[number];
export const blockValidator = literals(BLOCKS);

export const EXECUTION_STATES = ["pending", "reserving", "reserved", "denied", "paused", "completed", "failed", "canceled", "expired"] as const;
export type ExecutionState = (typeof EXECUTION_STATES)[number];

export const SETTLEMENTS = ["none", "pending_confirm", "pending_release", "confirmed", "released", "unverified", "unbilled"] as const;
export type Settlement = (typeof SETTLEMENTS)[number];

export const spendingControlsValidator = v.object({
  /** Retired name of approvalThreshold, kept so older rows still read. */
  perRunLimit: v.optional(v.number()),
  /** Work estimated above this waits for the Owner (an alert to act, not a ceiling). Unset: none. */
  approvalThreshold: v.optional(v.number()),
  /** A hard ceiling: no single piece of work may hold more. Unset: none. */
  maxPerExecution: v.optional(v.number()),
  /** Monthly credit budget per agent, a hard limit. Missing agents: no budget. */
  agentBudgets: v.optional(v.record(v.string(), v.number())),
  /** Tell the Owner when available credits fall below this. Unset: no low-balance alert. */
  lowBalance: v.optional(v.number()),
  /** Credits that work no person asked for (inbox reading, scheduled work) may use in a billing period. Unset: no limit. */
  autonomousMonthly: v.optional(v.number()),
  /** Percentages of the included allowance at which the Owner is told. */
  alertPercents: v.array(v.number()),
  /**
   * Automatic AI credit top-ups (convex/lib/billing/autoTopUp.ts): off unless the Owner turns them on with the exact
   * wording shown, and then one approved pack of `credits` whenever available credits fall below `belowCredits`,
   * at most `maxPerMonth` times a calendar month.
   */
  autoTopUp: v.object({
    enabled: v.boolean(),
    credits: v.optional(v.number()),
    maxPerMonth: v.optional(v.number()),
    belowCredits: v.optional(v.number()),
    authorizedAt: v.optional(v.number()),
    authorizedBy: v.optional(v.id("members")),
    /** The authorization the Owner agreed to, word for word. */
    wording: v.optional(v.string()),
  }),
});

export const messagingControlsValidator = v.object({
  /** Outbound messaging may spend at most this much in a calendar month. Unset: no limit. */
  monthlyLimit: v.optional(v.number()),
  /** A single batch or campaign may spend at most this much. Unset: no limit. */
  batchLimit: v.optional(v.number()),
  /** Monthly outbound limit per agent. Missing agents: no limit. */
  agentLimits: v.optional(v.record(v.string(), v.number())),
  /** Tell the Owner when the balance falls below this. */
  lowBalance: v.number(),
  /** Automatic top-up, off unless the Owner authorized it with the exact wording shown. */
  autoTopUp: v.object({
    enabled: v.boolean(),
    threshold: v.number(),
    amount: v.number(),
    monthlyMax: v.number(),
    authorizedAt: v.optional(v.number()),
    authorizedBy: v.optional(v.id("members")),
    wording: v.optional(v.string()),
    /** The Owner turned it off and Autumn has not confirmed that yet. It stays shown as on until Autumn does. */
    turningOffAt: v.optional(v.number()),
    /** The Owner turned it on and Autumn has not answered yet. */
    turningOnAt: v.optional(v.number()),
  }),
});

export const storedCardValidator = v.object({ brand: v.string(), last4: v.string(), expMonth: v.number(), expYear: v.number(), checkedAt: v.number() });

export const billingTables = {
  /** One of the 15 Recruiter Free places (lib/billing/freePlaces.ts): held while a free start is under way, then claimed for good. */
  recruiterFreePlaces: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    state: v.union(v.literal("reserved"), v.literal("claimed"), v.literal("released")),
    intentId: v.optional(v.id("billingIntents")),
    reservedAt: v.number(),
    reservedUntil: v.number(),
    claimedAt: v.optional(v.number()),
    releasedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_company_env", ["companyId", "env"])
    .index("by_env_state", ["env", "state"]),

  billingAccounts: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    /** Derived on the server from the company id; never taken from a request. */
    customerId: v.string(),
    /** The verified plan: an active Operate or Expand subscription in Autumn. Null: none. */
    plan: v.union(planValidator, v.null()),
    /** Autumn's own id for that plan: "operate_early_249" is the early-user price of Operate ("operate_early" before December 30, 2026). Missing on older rows. */
    autumnPlanId: v.optional(v.union(v.string(), v.null())),
    subscription: v.object({
      pastDue: v.boolean(),
      startedAt: v.union(v.number(), v.null()),
      periodEnd: v.union(v.number(), v.null()),
      /** Set when the subscription ends at the period end instead of renewing. */
      endsAt: v.union(v.number(), v.null()),
      scheduledPlan: v.union(planValidator, v.null()),
      scheduledAt: v.union(v.number(), v.null()),
      /** Autumn's own id for the scheduled plan, so the early-user move to "operate" is told apart. */
      scheduledAutumnPlanId: v.optional(v.union(v.string(), v.null())),
      /** When the plan's free trial ends (Autumn's trial_ends_at), while it is still running. Unset or null: no trial running. */
      trialEndsAt: v.optional(v.union(v.number(), v.null())),
    }),
    credits: v.union(
      v.object({
        remaining: v.number(),
        granted: v.number(),
        used: v.number(),
        included: v.object({ granted: v.number(), remaining: v.number() }),
        purchased: v.object({ granted: v.number(), remaining: v.number(), expiresAt: v.union(v.number(), v.null()) }),
        nextResetAt: v.union(v.number(), v.null()),
      }),
      v.null(),
    ),
    controls: spendingControlsValidator,
    /** The alert thresholds already sent for the current period. */
    alertsSent: v.object({ period: v.string(), percents: v.array(v.number()) }),
    notices: v.array(v.object({ kind: v.union(v.literal("zero_balance"), v.literal("usage_alert"), v.literal("billing_unavailable"), v.literal("past_due"), v.literal("low_balance"), v.literal("messaging_low"), v.literal("messaging_empty"), v.literal("messaging_overdraft"), v.literal("messaging_topup_failed"), v.literal("messaging_held"), v.literal("messaging_limit_held"), v.literal("price_change"), v.literal("card_check_declined"), v.literal("auto_top_up_failed")), at: v.number(), text: v.string() })),
    /** The messaging balance as Autumn last reported it, in units of $0.0001. Purchased and promotional funds are kept apart. */
    messaging: v.optional(
      v.object({
        remaining: v.number(),
        purchased: v.number(),
        promotional: v.object({ remaining: v.number(), expiresAt: v.union(v.number(), v.null()) }),
        at: v.number(),
      }),
    ),
    /** The Owner's messaging spending controls. Amounts in units of $0.0001. */
    messagingControls: v.optional(messagingControlsValidator),
    /** Balance changes other than usage, as Autumn's ledger lists them: monthly grants, top-ups, plan changes, adjustments. */
    ledger: v.optional(v.array(v.object({ id: v.string(), at: v.number(), kind: v.string(), label: v.string(), change: v.union(v.number(), v.null()), after: v.union(v.number(), v.null()) }))),
    /** Recent invoices as Autumn lists them. Amounts in cents. */
    invoices: v.array(v.object({ id: v.string(), status: v.string(), cents: v.number(), currency: v.string(), createdAt: v.number(), url: v.union(v.string(), v.null()), /** Autumn's plan ids on the invoice. Missing on rows stored before they were kept. */ planIds: v.optional(v.array(v.string())), /** Stripe's invoice id, which the invoice center opens by. */ stripeId: v.optional(v.string()) })),
    syncedAt: v.number(),
    /** When the read of Autumn's record kept here was started: a read started earlier that finishes later never replaces it. */
    readAt: v.optional(v.number()),
    /** Autumn is read again at this moment, because such a late read was put aside. */
    rereadAt: v.optional(v.number()),
    syncProblem: v.optional(v.string()),
    /** Stripe's customer under Autumn's, once the server found and checked it (convex/retention.ts). Never from a request. */
    stripeCustomerId: v.optional(v.string()),
    /**
     * The card on file, as Stripe last reported it during a billing sync (lib/billing/card.ts): only its brand,
     * last four digits and expiry. Null: Stripe was asked and there is none. Missing: never read.
     */
    card: v.optional(v.union(v.null(), storedCardValidator)),
  })
    .index("by_company_env", ["companyId", "env"])
    .index("by_env_customer", ["env", "customerId"])
    .index("by_env_autumn_plan", ["env", "autumnPlanId"])
    .index("by_turning_off", ["messagingControls.autoTopUp.turningOffAt"])
    .index("by_turning_on", ["messagingControls.autoTopUp.turningOnAt"]),

  /** One row per piece of AI work: what it was, what it was priced at, and how its charge was settled. */
  aiExecutions: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    /** One per piece of work, so asking twice opens one execution. */
    key: v.string(),
    /** The agent whose work it is; "chat" for Company Chat's answers, "studio" for Creative Studio, "services" for Services research, "knowledge" for the Company Knowledge Base. */
    agent: v.union(literals(STORED_AGENT_IDS), v.literal("chat"), v.literal("studio"), v.literal("services"), v.literal("knowledge")),
    /** A plan feature the work also needs, such as Creative Studio. */
    feature: v.optional(v.string()),
    task: literals(TASK_IDS),
    units: v.number(),
    rateCardVersion: v.string(),
    /** Credits per unit at the time it was priced. Never changed afterwards. */
    rate: v.number(),
    /** Credits held: rate × units. */
    credits: v.number(),
    /** Work no person asked for at that moment. */
    autonomous: v.boolean(),
    memberId: v.optional(v.id("members")),
    state: literals(EXECUTION_STATES),
    block: v.optional(blockValidator),
    message: v.optional(v.string()),
    lockId: v.optional(v.string()),
    lockAttempts: v.number(),
    lockExpiresAt: v.optional(v.number()),
    completedUnits: v.optional(v.number()),
    /** Credits charged when settled. */
    charged: v.optional(v.number()),
    settlement: literals(SETTLEMENTS),
    settleAttempts: v.number(),
    nextSettleAt: v.optional(v.number()),
    settleProblem: v.optional(v.string()),
    source: v.optional(v.object({ table: v.string(), id: v.string() })),
    /** How the work started: from Company Chat, by a person in the app, or by itself (inbox reading, schedules). */
    origin: v.optional(v.union(v.literal("chat"), v.literal("member"), v.literal("automatic"))),
    /** Where the work's output can be opened, subject to the viewer's permissions. */
    link: v.optional(v.object({ label: v.string(), path: v.string() })),
    /** The media setup it was priced for. */
    variant: v.optional(v.object({ size: v.optional(v.string()), fast: v.optional(v.boolean()), durationSeconds: v.optional(v.number()), ad: v.optional(v.object({ seconds: v.number(), shots: v.number(), newImages: v.number(), newClips: v.number(), clipSeconds: v.number(), narration: v.number(), ratios: v.array(v.string()) })) })),
    /** The approved quote this charge is one line of (convex/creativeSets.ts). */
    quoteId: v.optional(v.id("creativeQuotes")),
    /**
     * Work that a narrowly scoped, audited allowance paid for instead of the company's credits (lib/billing/allowance.ts).
     * No credits are held or charged for it; `credits` keeps what it would have cost, for the record.
     */
    allowance: v.optional(v.union(v.literal("recruiter_setup"), v.literal("prospector_wallet"))),
    /** Every step of its charge, in order: opened, held, confirmed, released, and why. */
    history: v.optional(v.array(v.object({ at: v.number(), kind: v.string(), credits: v.optional(v.number()), note: v.optional(v.string()) }))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_key", ["companyId", "key"])
    .index("by_company_created", ["companyId", "createdAt"])
    // Read in order by the Impact collector: a finished execution's updatedAt is at or after its completion.
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_settlement_next", ["settlement", "nextSettleAt"])
    .index("by_state_updated", ["state", "updatedAt"]),

  /** Each Autumn webhook once, by its delivery id. */
  /**
   * One unpaid Selestial plan invoice and what Selestial did about it (convex/billingLock.ts): each failed
   * attempt Stripe reported, the lock on day 7, the stop 7 days later, and how it ended.
   */
  billingDunning: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    /** Stripe's invoice id (in_…), as Stripe's signed event names it. */
    invoiceId: v.string(),
    stripeCustomerId: v.optional(v.string()),
    /** The highest attempt count Stripe has reported for this invoice. */
    attempts: v.number(),
    amountCents: v.number(),
    currency: v.string(),
    /** Stripe's hosted page where the invoice can be paid. */
    hostedUrl: v.union(v.string(), v.null()),
    firstFailedAt: v.number(),
    lastFailedAt: v.number(),
    /** When Stripe says it will try again, when it said so. */
    nextAttemptAt: v.union(v.number(), v.null()),
    /** Why the last attempt failed, in Stripe's words (a decline message), when given. */
    lastFailure: v.optional(v.string()),
    /** When the bank asked the cardholder to approve the payment (3-D Secure): the Owner approves it in Billing. */
    actionRequiredAt: v.optional(v.number()),
    lockedAt: v.optional(v.number()),
    /** When the company's systems stopped for this invoice (7 days after the lock, convex/lib/billing/lock.ts). */
    stoppedAt: v.optional(v.number()),
    /** The agents the Owner had paused before the stop (or, on older rows, the lock) paused all of them; restored when it ends. */
    priorPausedAgents: v.optional(v.array(v.string())),
    /** Older rows only: the reminder before an automatic cancellation, which no longer happens. */
    reminderSentAt: v.optional(v.number()),
    /** When staff last asked for the plan to be canceled for non-payment. Selestial never does it by itself. */
    cancelTriedAt: v.optional(v.number()),
    /** Why that cancellation didn't happen, for staff. Cleared when they ask again. */
    cancelProblem: v.optional(v.string()),
    /**
     * A payment for this invoice is processing (a bank debit Stripe is still settling). While it is, the lock is
     * lifted provisionally (the Owner's decision of December 12, 2026) and the countdowns wait. A failure ends it
     * and the lock comes back; the paid event resolves the row as usual.
     */
    processingSince: v.optional(v.number()),
    /** The PaymentIntent that is processing, as Stripe named it. */
    processingIntentId: v.optional(v.string()),
    /** When Stripe's record of a processing payment was last read (the hourly sweep asks again every few hours). */
    processingCheckedAt: v.optional(v.number()),
    /** When a processing payment was last seen to fail (the lock came back). */
    processingFailedAt: v.optional(v.number()),
    /** Set once: when the invoice stopped being unpaid, and why. */
    resolvedAt: v.optional(v.number()),
    resolution: v.optional(v.union(v.literal("paid"), v.literal("voided"), v.literal("canceled"), v.literal("lifted"))),
    /** Stripe event ids already applied, so a delivery that arrives twice changes nothing. */
    events: v.array(v.string()),
    updatedAt: v.number(),
  })
    .index("by_invoice", ["invoiceId"])
    .index("by_company_resolved", ["companyId", "resolvedAt"])
    .index("by_resolved_locked", ["resolvedAt", "lockedAt"]),

  /**
   * One row per company, environment and allowance: how much of a one-time, Selestial-paid allowance was used
   * (lib/billing/allowance.ts). Counted in the same mutation that opens the work, so two requests can never both
   * take the last free unit; given back when the work fails.
   */
  billingAllowances: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    kind: v.literal("recruiter_setup"),
    /** The allowance's terms version in force when it was first used. */
    version: v.string(),
    used: v.number(),
    cap: v.number(),
    firstUsedAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company_env_kind", ["companyId", "env", "kind"]),

  billingWebhooks: defineTable({
    env: envValidator,
    deliveryId: v.string(),
    type: v.string(),
    customerId: v.optional(v.string()),
    companyId: v.optional(v.id("companies")),
    receivedAt: v.number(),
  })
    .index("by_env_delivery", ["env", "deliveryId"])
    .index("by_type_received", ["type", "receivedAt"]),

  /**
   * A plan change, cancellation, top-up or billing-portal visit the Owner started. Its id is the
   * Idempotency-Key sent to Autumn, so a double click or a retried request is one purchase.
   */
  billingIntents: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    kind: v.union(v.literal("plan_change"), v.literal("top_up"), v.literal("messaging_top_up"), v.literal("cancel"), v.literal("uncancel"), v.literal("portal"), v.literal("payment_method")),
    planId: v.optional(v.string()),
    quantity: v.optional(v.number()),
    memberId: v.id("members"),
    /**
     * card_needed: confirmed, waiting for a card on file before the $1.00 check (convex/billingCardCheck.ts).
     * checking_card: the $1.00 hold is being placed and released; the plan is attached only once it passes.
     */
    stage: v.union(v.literal("previewing"), v.literal("awaiting_confirmation"), v.literal("card_needed"), v.literal("checking_card"), v.literal("submitting"), v.literal("done"), v.literal("payment_needed"), v.literal("failed")),
    /** The $1.00 card check this plan start waits on, or passed (convex/billingCardCheck.ts). */
    cardCheckId: v.optional(v.id("billingCardChecks")),
    /** What Autumn says the change costs and when it takes effect. Amounts in cents. */
    preview: v.optional(
      v.object({
        currency: v.string(),
        dueNowCents: v.number(),
        nextCycleCents: v.union(v.number(), v.null()),
        nextCycleAt: v.union(v.number(), v.null()),
        effectiveAt: v.union(v.number(), v.null()),
        activates: v.string(),
        lines: v.array(v.object({ label: v.string(), cents: v.number() })),
        lostAgents: v.array(v.string()),
        lostFeatures: v.array(v.string()),
        /** Before tax, in cents, when Autumn reported it. */
        subtotalCents: v.optional(v.number()),
        /** Tax in cents, only when Autumn's preview reported its tax calculation complete. Unset: not confirmed. */
        taxCents: v.optional(v.number()),
      }),
    ),
    /**
     * A move to a smaller plan at renewal (lib/billing/planMoves.ts). It is only ever sent as a scheduled change: if the
     * plan it was moving down from is gone by then, nothing is sent, so it can never become a purchase.
     */
    atRenewal: v.optional(v.boolean()),
    /** Where to send the Owner: Stripe Checkout, a payment page, or the billing portal. */
    url: v.optional(v.string()),
    problem: v.optional(v.string()),
    /** Times the purchase was sent again, with the same Idempotency-Key, because its outcome was not known. */
    attempts: v.optional(v.number()),
    /** The purchase was sent and billing never said whether it went through. It is closed if Autumn later shows it. */
    unconfirmed: v.optional(v.boolean()),
    /** Autumn's paid invoice that closed a purchase paid on the payment page, so one invoice closes one purchase. */
    invoiceId: v.optional(v.string()),
    /** Stripe's invoice for a purchase that still needs paying (a declined card, or the bank asking the Owner to approve), when Autumn named it. */
    stripeInvoiceId: v.optional(v.string()),
    /** Bought by the Owner's automatic top-up authorization, not by a click: confirmed without a dialog once its price checks out. */
    automatic: v.optional(v.boolean()),
    /** The Owner closed the dialog for it. It is no longer reopened; the purchase itself is unchanged. */
    dismissedAt: v.optional(v.number()),
    /**
     * A first Operate purchase at the early-user price (convex/earlyOffer.ts): previewed and attached as
     * Autumn's early-user plan (offerPlanId). Set when the preview is asked for; cleared if no place can be reserved
     * when the Owner confirms, and the purchase is previewed again at the full price.
     */
    offer: v.optional(v.union(v.literal("early"), v.literal("recruiter_intro"), v.literal("recruiter_free"), v.literal("founding_partner"))),
    /** The Autumn plan an early-user purchase was priced from (lib/billing/catalog.ts earlyPlanOf). Unset before December 30, 2026: the $199 plan. */
    offerPlanId: v.optional(v.string()),
    /** Days of the Operate trial sent with this purchase. The trial was retired on December 18, 2026: kept for older purchases. */
    trialDays: v.optional(v.number()),
    /** A promotion this purchase was made under, e.g. "holiday-2026" (lib/billing/catalog.ts HOLIDAY_OFFER). Unset: none. */
    promo: v.optional(v.string()),
    /** The cancellation flow a cancel or uncancel was asked from (convex/retention.ts), for the report. */
    flowId: v.optional(v.id("cancelFlows")),
    /** The Selestial page the Owner returns to from a payment page (lib/billing/returns.ts). Unset: Plan & usage. */
    returnTo: v.optional(literals(RETURN_PAGE_KEYS)),
    /** Where the Owner started this purchase, so the checkout returns them there (lib/billing/checkout.ts). */
    origin: v.optional(literals(CHECKOUT_ORIGINS)),
    /** Purchased credits Autumn showed granted when the Owner confirmed: the grant for this pack is counted from here. */
    grantBaseline: v.optional(v.number()),
    /** When Autumn's own paid invoice for this purchase was found (lib/billing/checkout.ts matchInvoices). */
    paidAt: v.optional(v.number()),
    /** An automatic top-up that couldn't be charged: when its invoice was first seen paid or voided (lib/billing/autoTopUp.ts). */
    settledAt: v.optional(v.number()),
    /** When the grant it bought was seen: purchased credits, the messaging funds ledger row, or the plan on Autumn's record. */
    fulfilledAt: v.optional(v.number()),
    /** Paid invoices exist that it or an identical purchase could own, and nothing says which: left for support, never guessed. */
    /**
     * "ambiguous": the paid invoices that exist could be this purchase's or an identical one's. "stuck": it was paid, or
     * its page completed, and Autumn's record hasn't followed (or the paid amount isn't what was bought). Both go to staff.
     */
    reconcile: v.optional(v.union(v.literal("ambiguous"), v.literal("stuck"))),
    /** The payment method shown when the Owner confirmed: brand and last four only. */
    confirmedMethod: v.optional(v.object({ brand: v.string(), last4: v.string() })),
    /** Checkout steps already counted (billing.checkout_* events), so a retry or a second tab never counts one twice. */
    funnel: v.optional(v.array(v.string())),
    /** The Owner chose to pay in Stripe's embedded form (no card on file): Autumn is asked for its Checkout Session, not a link. */
    payInForm: v.optional(v.boolean()),
    /**
     * The Checkout Session Autumn created for it (lib/billing/checkoutForm.ts). The client secret is handed only to
     * the Owner's checkout while the session is open, and is cleared once Stripe answers.
     */
    form: v.optional(v.object({ sessionId: v.string(), clientSecret: v.optional(v.string()), openedAt: v.number(), submittedAt: v.optional(v.number()), checks: v.optional(v.number()) })),
    /**
     * Paid on the provider's own page (lib/billing/hosted.ts). Set when the purchase starts, from the flag, and kept for
     * its whole life, so turning the flag off never changes one that is open. The page's address stays in `url` only
     * while it is offered; it is never recorded in events or logs.
     */
    hosted: v.optional(
      v.object({
        kind: literals(HOSTED_KINDS),
        /** Whose page Autumn said it would be when the total was shown. */
        offered: v.optional(v.union(v.literal("stripe_checkout"), v.literal("autumn_checkout"))),
        /** A free trial with nothing due today: reviewed here and started on the checked card, with no second page (lib/billing/hosted.ts trialStartsHere). */
        startsHere: v.optional(v.boolean()),
        /** When Autumn was first asked for the page. Its closing time counts from here, so a request sent again is identical. */
        sentAt: v.optional(v.number()),
        destination: v.optional(v.union(v.literal("stripe_checkout"), v.literal("stripe_invoice"), v.literal("autumn_checkout"))),
        host: v.optional(v.string()),
        /** Stripe's session id when the page is Stripe Checkout: read back, never written to. */
        sessionId: v.optional(v.string()),
        openedAt: v.optional(v.number()),
        /** Stripe said the page was completed. Not proof of a plan or credits. */
        completedAt: v.optional(v.number()),
        /** The page is no longer offered: Stripe closed it, Selestial's hour passed, or the Owner started over. A late payment is still matched. */
        closedAt: v.optional(v.number()),
        closed: v.optional(v.union(v.literal("expired"), v.literal("timed_out"), v.literal("started_over"))),
        /** Autumn answered as if the saved card was already charged, or tried, before the Owner saw the page. */
        early: v.optional(v.union(v.literal("maybe_charged"), v.literal("attempted"))),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_reconcile", ["reconcile", "updatedAt"])
    .index("by_env_stage", ["env", "stage", "updatedAt"]),

  /**
   * The Owner changing the card on file in Selestial's own page (convex/billingCardUpdate.ts): a SetupIntent on
   * Selestial's Stripe account, filled in by Stripe's Payment Element in the browser. The client secret is kept
   * only while the form is open; the card is made the default only after Stripe itself says it was saved.
   */
  /**
   * The $1.00 card check before a plan starts (convex/billingCardCheck.ts): one per plan purchase. A hold is placed on
   * the card on file and released at once; the plan is attached only once it passes. Rows from before December 18, 2026
   * were checks on Operate trials already running.
   */
  billingCardChecks: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    /** The plan purchase this check is for. */
    intentId: v.id("billingIntents"),
    stripeCustomerId: v.string(),
    status: v.union(
      v.literal("pending"), // waiting to place the hold (or to try again after Stripe was unreachable)
      v.literal("releasing"), // the hold was approved; releasing it
      v.literal("passed"), // approved and released
      v.literal("declined"), // the card was declined: the plan is not started
      v.literal("trial_ended"), // before December 18, 2026: declined, and Autumn ended the trial
      v.literal("needs_authentication"), // the bank wants the Owner present (3-D Secure)
      v.literal("skipped"), // the saved payment method can't take a hold (a bank account), or there is none
      v.literal("unverified"), // Stripe couldn't be reached after every try
      v.literal("authenticating"), // a new Recruiter start: the bank asked the Owner to approve the hold, on the page, now
    ),
    cents: v.number(),
    paymentIntentId: v.optional(v.string()),
    attempts: v.number(),
    problem: v.optional(v.string()),
    /**
     * A new Recruiter start (docs/recruiter/14-activation-repairs.md): the hold is placed with the Owner present, the bank
     * may ask them to approve it on the page, and only an approved hold starts the plan (no "the first payment asks the
     * bank" exception). Absent on older rows and on other plans.
     */
    strict: v.optional(v.boolean()),
    /** Made after a hosted payment left a different card on file than the one checked: it checks that card and decides nothing. */
    followUp: v.optional(v.boolean()),
    /** The saved payment method the hold was placed on (a Stripe id, never card data). */
    paymentMethodId: v.optional(v.string()),
    /** The card on file when the check opened ("visa 4242 08/30"): a different card later means a new check. */
    cardKey: v.optional(v.string()),
    /** While `authenticating`: Stripe's client secret for the bank's step, shown only to the Owner, cleared after. */
    clientSecret: v.optional(v.string()),
    /** While `authenticating`: when the wait for the bank's approval ends and the hold is cancelled. */
    authExpiresAt: v.optional(v.number()),
    /** What became of the hold after the check: released, already released, or not confirmed yet (tried again later). */
    releaseOutcome: v.optional(v.union(v.literal("released"), v.literal("already_released"), v.literal("unconfirmed"))),
    releaseAttempts: v.optional(v.number()),
    releasedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_intent", ["intentId"])
    .index("by_company_created", ["companyId", "createdAt"]),

  billingCardSetups: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    memberId: v.id("members"),
    status: v.union(v.literal("creating"), v.literal("ready"), v.literal("saving"), v.literal("saved"), v.literal("failed"), v.literal("fallback")),
    /** false: add the card without making it the default (when there is a default already). Unset: make it the default. */
    makeDefault: v.optional(v.boolean()),
    stripeCustomerId: v.optional(v.string()),
    setupIntentId: v.optional(v.string()),
    clientSecret: v.optional(v.string()),
    problem: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_status_updated", ["status", "updatedAt"]),

  /**
   * The billing workspace's copy of the company's Stripe customer on Selestial's own account (convex/billingWorkspace.ts):
   * the saved payment methods (brand, last four digits, expiry) and the billing details Stripe prints on invoices.
   * Read from Stripe on request; Stripe stays the record.
   */
  billingProfiles: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    stripeCustomerId: v.optional(v.string()),
    methods: v.array(methodValidator),
    details: v.optional(detailsValidator),
    /** Whether Stripe works out sales tax for this customer ("supported", "unrecognized_location", …), when Stripe says. */
    taxStatus: v.optional(v.string()),
    /** The last invoice of the pages read so far, to ask Stripe for the next page. */
    invoiceCursor: v.optional(v.string()),
    moreInvoices: v.optional(v.boolean()),
    fetchedAt: v.optional(v.number()),
    problem: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_company_env", ["companyId", "env"])
    .index("by_env_customer", ["env", "stripeCustomerId"]),

  /**
   * Chargebacks on payments to Selestial (plans, credit packs, messaging funds), as Stripe's signed events report
   * them and Stripe's own records confirm. Kept for staff, who answer them in Stripe, and for the finance workspace.
   * `companyId` is missing when no company could be matched: that is itself something staff must look at.
   */
  /**
   * One month of Selestial's own revenue as Stripe reports it, read by staff (convex/staffFinance.ts): cash by what it
   * paid for, refunds, disputes and fees, Stripe Tax's set-up, Autumn's catalog against the planned one, and paid
   * invoices whose purchase Selestial has no record of. Replaced whole each time it is read again.
   */
  financeSnapshots: defineTable({
    env: envValidator,
    /** YYYY-MM, UTC. */
    month: v.string(),
    takenAt: v.number(),
    currency: v.string(),
    invoices: v.number(),
    /** Gross paid on invoices, by what they paid for. */
    byCategory: v.object({ subscriptions: v.number(), credits: v.number(), messaging: v.number(), other: v.number() }),
    /** From Stripe's balance: charges, refunds, dispute withdrawals and reinstatements, Stripe's fees, and what was left. */
    balance: v.object({ charges: v.number(), refunds: v.number(), disputes: v.number(), fees: v.number(), net: v.number() }),
    /** True when there were more invoices or balance rows than one read takes: the totals are a floor. */
    partial: v.boolean(),
    tax: v.object({ status: v.string(), registrations: v.array(v.string()), missing: v.array(v.string()) }),
    catalog: v.object({ blocking: v.array(v.string()), warnings: v.array(v.string()), missing: v.array(v.string()), problem: v.optional(v.string()) }),
    /** Paid invoices Selestial could not tie to a company or to the purchase it paid for. */
    unreconciled: v.array(v.object({ invoiceId: v.string(), number: v.union(v.string(), v.null()), companyId: v.union(v.id("companies"), v.null()), cents: v.number(), category: v.string(), problem: v.string() })),
    problems: v.array(v.string()),
  }).index("by_env_month", ["env", "month"]),

  billingDisputes: defineTable({
    companyId: v.optional(v.id("companies")),
    env: envValidator,
    disputeId: v.string(),
    chargeId: v.string(),
    invoiceId: v.optional(v.string()),
    stripeCustomerId: v.optional(v.string()),
    amountCents: v.number(),
    currency: v.string(),
    reason: v.string(),
    /** Stripe's dispute status: warning_needs_response, needs_response, under_review, won, lost, … */
    status: v.string(),
    /** The last moment evidence can be sent to the bank. */
    evidenceDueBy: v.optional(v.number()),
    openedAt: v.number(),
    closedAt: v.optional(v.number()),
    /** Stripe event ids already applied, so a delivery seen twice changes nothing. */
    events: v.array(v.string()),
    updatedAt: v.number(),
  })
    .index("by_dispute", ["disputeId"])
    .index("by_company", ["companyId", "openedAt"])
    .index("by_env_status", ["env", "status"])
    .index("by_env_opened", ["env", "openedAt"]),

  /** The company's Selestial invoices, read from Stripe for the invoice center. Stripe's own PDF is the document. */
  billingInvoices: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    ...invoiceFields,
    updatedAt: v.number(),
  })
    .index("by_company_env_created", ["companyId", "env", "createdAt"])
    .index("by_invoice", ["invoiceId"]),

  /**
   * Something the Owner asked of the billing workspace: read Stripe again, make a method the default, remove one, save
   * billing details, or pay an open invoice. Each is checked against the company's own Stripe customer before it runs.
   */
  billingRequests: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    /** Who asked. Unset: Selestial itself read Stripe again (a webhook said something changed). */
    memberId: v.optional(v.id("members")),
    kind: v.union(v.literal("refresh"), v.literal("more_invoices"), v.literal("set_default"), v.literal("remove_method"), v.literal("save_details"), v.literal("pay_invoice")),
    /** The payment method or invoice it is about. */
    target: v.optional(v.string()),
    /** The card to pay with (pay_invoice); unset: the default. */
    methodId: v.optional(v.string()),
    details: v.optional(v.object({ name: v.string(), email: v.string(), address: addressValidator, language: v.optional(v.string()), reference: v.optional(v.string()), taxId: v.optional(v.object({ type: v.string(), value: v.string() })), removeTaxIds: v.array(v.string()) })),
    /**
     * pay_invoice only: "processing" means Stripe took the payment and is still settling it (a bank debit can take
     * days): it is not paid. "unconfirmed" means Stripe's answer was lost, so the outcome is not known yet. Neither
     * ever offers to pay again; both are checked with Stripe until they settle (reconcilePayments).
     */
    status: v.union(v.literal("pending"), v.literal("needs_action"), v.literal("processing"), v.literal("unconfirmed"), v.literal("done"), v.literal("failed")),
    /** Only while the bank asks the Owner to approve a payment (3-D Secure); cleared once it is settled. */
    clientSecret: v.optional(v.string()),
    problem: v.optional(v.string()),
    /** When Stripe was last asked how a processing or unconfirmed payment stands. */
    checkedAt: v.optional(v.number()),
    /** How many times a processing or unconfirmed payment has been checked with Stripe. */
    checks: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_status_updated", ["status", "updatedAt"]),

  /**
   * The early-user offer (convex/earlyOffer.ts): one row per company that ever held or reserved a place,
   * kept after cancellation so a company that held one never gets the price again. A place counts while
   * the row is reserved (and not past reservedUntil), claimed or ended. Released rows never paid and use no place.
   */
  earlyOffers: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    state: v.union(v.literal("reserved"), v.literal("claimed"), v.literal("ended"), v.literal("released")),
    /** The purchase that reserved it, if any. */
    intentId: v.optional(v.id("billingIntents")),
    reservedAt: v.number(),
    /** A reservation lasts as long as its payment page can still be paid. */
    reservedUntil: v.number(),
    /** When Autumn's record first showed the early-user plan active: the first plan payment succeeded. */
    claimedAt: v.optional(v.number()),
    /** The subscription's start, as Autumn reported it; the 12 months count from here. */
    startedAt: v.optional(v.number()),
    /** The end of the 12th month: the price is $349 from here. */
    offerEndsAt: v.optional(v.number()),
    /** The move to "operate" at the end of the 12th billing period: asked of Autumn, then seen on its record. */
    switchRequestedAt: v.optional(v.number()),
    switchConfirmedAt: v.optional(v.number()),
    switchAttempts: v.optional(v.number()),
    switchNextAt: v.optional(v.number()),
    switchProblem: v.optional(v.string()),
    /** The one email and in-app notice about 30 days before the price changes. */
    reminderSentAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    endReason: v.optional(v.union(v.literal("moved_to_full_price"), v.literal("cancelled"))),
    releasedAt: v.optional(v.number()),
    releaseReason: v.optional(v.string()),
    releasedBy: v.optional(v.union(v.id("staff"), v.literal("system"))),
    /** The Founding Access offer version (convex/lib/founding/offer.ts) in force when the place was reserved or claimed. */
    offerVersion: v.optional(v.string()),
    /**
     * The end of the free trial the place was bought with (the holiday offer). The place is held through the trial and
     * claimed at the first payment after it; the 12 months count from then.
     */
    trialEndsAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_company_env", ["companyId", "env"])
    .index("by_env_state", ["env", "state"]),

  /**
   * A company Selestial's own team sets up with the Owner (convex/teamSetup.ts): part of the holiday offer. Opened once
   * Autumn shows the holiday trial running; staff are emailed, and mark it done in Operations › Billing.
   */
  teamSetups: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    /** The promotion it came with, e.g. "holiday-2026". */
    promo: v.string(),
    intentId: v.optional(v.id("billingIntents")),
    state: v.union(v.literal("waiting"), v.literal("done"), v.literal("not_needed")),
    requestedAt: v.number(),
    /** When staff were emailed about it; 0 while that email is still to go. */
    staffToldAt: v.number(),
    doneAt: v.optional(v.number()),
    doneBy: v.optional(v.id("staff")),
    note: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_company_promo", ["companyId", "promo"])
    .index("by_env_state", ["env", "state", "requestedAt"]),
};

export const offerIdValidator = literals(OFFER_IDS);
const renewalValidator = v.object({ at: v.number(), baseCents: v.number(), discountCents: v.number(), totalCents: v.number() });

/**
 * Cancellation and retention offers (docs/billing/05-cancellation.md, convex/retention.ts).
 */
export const cancellationTables = {
  /**
   * One opening of "Cancel subscription" by the Owner: what they answered, which offers they saw, and how it
   * ended. Opening it, answering and seeing an offer change nothing in billing and use no eligibility.
   */
  cancelFlows: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    memberId: v.id("members"),
    policy: v.string(),
    /** Autumn's plan id when the flow started, and its monthly price in cents. */
    autumnPlanId: v.union(v.string(), v.null()),
    planCents: v.union(v.number(), v.null()),
    reason: v.optional(literals(CANCEL_REASONS)),
    reasonNote: v.optional(v.string()),
    /** The answer to the follow-up question for setup or reliability reasons (DETAIL_QUESTIONS). */
    reasonDetail: v.optional(v.string()),
    need: v.optional(literals(STAY_NEEDS)),
    needNote: v.optional(v.string()),
    /** Skipped the questions and went straight to cancelling. */
    skipped: v.optional(v.boolean()),
    /** Stripe's subscription as the server last read it for this flow. */
    facts: v.optional(v.any()),
    factsAskedAt: v.optional(v.number()),
    /** Whether any offer could be made when the flow first knew, and why not. */
    eligible: v.optional(v.boolean()),
    ineligible: v.optional(v.string()),
    offers: v.array(v.object({ offerId: offerIdValidator, at: v.number(), outcome: v.union(v.literal("viewed"), v.literal("declined"), v.literal("accepted")) })),
    outcome: v.optional(v.union(v.literal("kept"), v.literal("offer_accepted"), v.literal("cancel_requested"), v.literal("canceled"))),
    startedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_started", ["companyId", "startedAt"])
    .index("by_env_started", ["env", "startedAt"]),

  /**
   * An accepted retention offer and the billing change behind it. Its id is the Idempotency-Key for the Stripe
   * coupon and the subscription update, so a retry, a second click or a second tab is one discount.
   *
   *   pending      accepted; Stripe is being asked
   *   applied      Stripe's subscription, read back, carries this offer's coupon
   *   unconfirmed  Stripe didn't answer after the retries; the hourly sweep reads the subscription to settle it
   *   failed       nothing was applied (refused, or the terms changed and must be accepted again)
   */
  retentionOffers: defineTable({
    companyId: v.id("companies"),
    env: envValidator,
    flowId: v.id("cancelFlows"),
    memberId: v.id("members"),
    offerId: offerIdValidator,
    policy: v.string(),
    version: v.string(),
    percent: v.number(),
    autumnPlanId: v.string(),
    currency: v.string(),
    renewals: v.array(renewalValidator),
    resumesAt: v.number(),
    resumesCents: v.number(),
    state: v.union(v.literal("pending"), v.literal("applied"), v.literal("unconfirmed"), v.literal("failed")),
    stripeCustomerId: v.string(),
    stripeSubscriptionId: v.string(),
    stripeProductId: v.string(),
    stripeCouponId: v.optional(v.string()),
    stripeDiscountId: v.optional(v.string()),
    attempts: v.number(),
    nextTryAt: v.optional(v.number()),
    problem: v.optional(v.string()),
    /** Set when the terms changed between the preview and Stripe: shown again for fresh acceptance. */
    termsChanged: v.optional(v.boolean()),
    acceptedAt: v.number(),
    appliedAt: v.optional(v.number()),
    failedAt: v.optional(v.number()),
    /** Plan invoices Stripe reported after acceptance: what was discounted and what was actually collected. */
    invoices: v.array(
      v.object({
        invoiceId: v.string(),
        status: v.string(),
        subtotalCents: v.number(),
        discountCents: v.number(),
        paidCents: v.number(),
        refundedCents: v.number(),
        at: v.number(),
      }),
    ),
    /** Stripe event ids already applied to `invoices`. */
    events: v.array(v.string()),
    updatedAt: v.number(),
  })
    .index("by_company_accepted", ["companyId", "acceptedAt"])
    .index("by_state_next", ["state", "nextTryAt"])
    .index("by_subscription", ["stripeSubscriptionId"])
    .index("by_env_accepted", ["env", "acceptedAt"]),
};

/** Credit alert levels (the Owner's pricing brief, December 2026). Accounts still on the earlier default, never changed by an Owner, use these. */
export const DEFAULT_ALERT_PERCENTS = [70, 85, 95, 100];
export const EARLIER_DEFAULT_ALERT_PERCENTS = [50, 80, 100];
export const DEFAULT_CONTROLS = { alertPercents: DEFAULT_ALERT_PERCENTS, autoTopUp: { enabled: false } };
