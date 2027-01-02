/**
 * Finance: the cleaning company's own money (docs/finance/00-plan.md). Not Selestial's subscription,
 * which is in convex/lib/billing and never mixes with these tables.
 *
 * Rules every table here keeps:
 *  - Money is whole cents in US dollars. No floats are stored.
 *  - Every row carries `companyId` and is read through an index that starts with it.
 *  - Nothing is deleted. A mistake is corrected by a new row or a recorded reversal with a reason, and
 *    each change writes an event (convex/lib/events.ts), so the history can always be read back.
 *  - A payment's state is what the money did, never what someone hoped: "processing" is not "received",
 *    and an approval or a sent link is not a payment.
 *  - Provider answers are reduced to plain words before they are stored. No raw payload is kept.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { literals } from "../statuses";
import { blockValidator, holdStateValidator, leadHoursValidator, refusalValidator } from "./holdRules";

// ── Lists ────────────────────────────────────────────────────────────────────────────────────────

/**
 * What the invoice is, as stored. Everything a person reads beside it (requested, partially paid,
 * overdue, processing) is worked out from the invoice, its payments and the clock by
 * convex/lib/finance/invoiceState.ts, so a stored word never disagrees with the money.
 */
export const INVOICE_STATUSES = ["draft", "open", "paid", "void"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const invoiceStatusValidator = literals(INVOICE_STATUSES);

export const LINE_KINDS = ["service", "item", "discount"] as const;
export const lineKindValidator = literals(LINE_KINDS);

/**
 * One payment's life. "awaiting_customer": a card payment was started on the pay page and the customer
 * has not finished it. "checking": Selestial asked the provider and did not get a clear answer, so it is
 * finding out before anything is tried again. "voided": a manually recorded payment that was entered by
 * mistake, kept with the reason.
 */
export const PAYMENT_STATUSES = ["awaiting_customer", "processing", "succeeded", "failed", "canceled", "checking", "voided"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const paymentStatusValidator = literals(PAYMENT_STATUSES);

/** How the money came in. Card and bank payments come through the connected Stripe account. */
export const PAYMENT_METHODS = ["card", "bank_debit", "cash", "check", "bank_transfer", "zelle", "venmo", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const paymentMethodValidator = literals(PAYMENT_METHODS);
export const MANUAL_METHODS: readonly PaymentMethod[] = ["cash", "check", "bank_transfer", "zelle", "venmo", "other"];

/**
 * One refund's life. "sending": Selestial is asking Stripe now. "pending": Stripe accepted it and the
 * bank has not finished. "recorded": the Owner returned money outside Stripe and recorded it.
 */
export const REFUND_STATUSES = ["sending", "pending", "succeeded", "failed", "canceled", "checking", "recorded"] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];
export const refundStatusValidator = literals(REFUND_STATUSES);

/** Where a prepared customer message is. After "approved" the outbox row says what happened. */
export const FINANCE_MESSAGE_STATUSES = ["draft", "approved", "skipped", "stale"] as const;
export type FinanceMessageStatus = (typeof FINANCE_MESSAGE_STATUSES)[number];
export const financeMessageStatusValidator = literals(FINANCE_MESSAGE_STATUSES);

/** The reminder schedule, plus a message a person asked for. */
export const FINANCE_MESSAGE_STAGES = ["invoice", "before_due", "overdue_1", "overdue_7", "overdue_14", "manual"] as const;
export type FinanceMessageStage = (typeof FINANCE_MESSAGE_STAGES)[number];
export const financeMessageStageValidator = literals(FINANCE_MESSAGE_STAGES);

/**
 * A cleaner's earnings for one job, kept apart at every step (owner's decision, phase 3):
 * calculated → needs_review → approved → payment_started → paid. Approval is never proof of payment;
 * "paid" needs an explicit confirmation from the Owner. "void" is a job whose assignment was undone.
 */
export const EARNING_STATUSES = ["calculated", "needs_review", "approved", "payment_started", "paid", "void"] as const;
export type EarningStatus = (typeof EARNING_STATUSES)[number];
export const earningStatusValidator = literals(EARNING_STATUSES);

export const TEAM_PAY_METHODS = ["zelle", "venmo", "cash", "check", "bank_transfer", "payroll", "other"] as const;
export type TeamPayMethod = (typeof TEAM_PAY_METHODS)[number];
export const teamPayMethodValidator = literals(TEAM_PAY_METHODS);

/**
 * An expense, as stored. "to_review" is a draft Selestial prepared (from a receipt, a statement row or an
 * unfinished manual entry) that waits for the Owner; "recorded" is in the books, put there by the Owner or
 * by one of the Owner's own rules; "void" was set aside with a reason. Nothing is deleted.
 */
export const EXPENSE_STATUSES = ["to_review", "recorded", "void"] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];
export const expenseStatusValidator = literals(EXPENSE_STATUSES);

/** Where an expense came from. */
export const EXPENSE_SOURCES = ["receipt", "manual", "statement", "gmail", "cleaner"] as const;
export const expenseSourceValidator = literals(EXPENSE_SOURCES);

/** What paid for it. "personal" means the Owner paid out of pocket and is owed it back. */
export const PAID_WITH = ["business_card", "bank", "cash", "personal", "other"] as const;
export type PaidWith = (typeof PAID_WITH)[number];
export const paidWithValidator = literals(PAID_WITH);

/** What an expense is for: one visit, one property, one service, or the business in general. */
export const expenseLinkValidator = v.union(
  v.object({ kind: v.literal("job"), jobId: v.id("jobs") }),
  v.object({ kind: v.literal("property"), propertyId: v.id("properties") }),
  v.object({ kind: v.literal("service"), serviceKey: v.string() }),
  v.object({ kind: v.literal("overhead") }),
);

/** A category the company files expenses under. Job costs can be linked to a visit; overhead can't. */
export const expenseCategoryValidator = v.object({
  id: v.string(),
  name: v.string(),
  kind: v.union(v.literal("job"), v.literal("overhead")),
  /** The Services estimate this compares to in Profitability. */
  costKey: v.optional(v.union(v.literal("supplies"), v.literal("travel"), v.literal("equipment"), v.literal("laundry"))),
  /** The QuickBooks account it goes to when that sync is built. */
  accountName: v.optional(v.string()),
  hidden: v.optional(v.boolean()),
});

/** One field read from a receipt: the value, and whether it could be read clearly. */
const readNumber = v.object({ value: v.union(v.number(), v.null()), clear: v.boolean() });
const readText = v.object({ value: v.union(v.string(), v.null()), clear: v.boolean() });

/** Which provider takes a company's new online payment requests. Existing payments keep theirs. */
export const PAYMENT_PROVIDERS = ["stripe", "square"] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];
export const paymentProviderValidator = literals(PAYMENT_PROVIDERS);

/**
 * A company's Square connection (docs/finance/square.md):
 *  needs_location   authorized and confirmed; no eligible location chosen yet, so no payments.
 *  ready            a location that can take online card payments is chosen.
 *  needs_reconnect  Square stopped accepting the authorization (revoked, or the refresh was refused).
 *  disconnected     ended from Selestial; the history stays.
 */
export const SQUARE_CONNECTION_STATUSES = ["needs_location", "ready", "needs_reconnect", "disconnected"] as const;
export type SquareConnectionStatus = (typeof SQUARE_CONNECTION_STATUSES)[number];
export const squareEnvironmentValidator = v.union(v.literal("sandbox"), v.literal("production"));

export const STRIPE_ACCOUNT_STATUSES = ["onboarding", "active", "restricted", "disconnected"] as const;
export type StripeAccountStatus = (typeof STRIPE_ACCOUNT_STATUSES)[number];
export const stripeAccountStatusValidator = literals(STRIPE_ACCOUNT_STATUSES);
/** What Stripe last said of a company's account, reduced to what Selestial uses (lib/finance/stripe.ts accountFacts and accountControl). */
export const stripeFactsValidator = v.object({
  chargesEnabled: v.boolean(),
  payoutsEnabled: v.boolean(),
  detailsSubmitted: v.boolean(),
  requirementsDue: v.number(),
  problem: v.optional(v.string()),
  businessName: v.optional(v.string()),
  controlled: v.optional(v.boolean()),
  status: v.union(v.literal("active"), v.literal("restricted"), v.literal("onboarding")),
});

// ── Shapes ───────────────────────────────────────────────────────────────────────────────────────

export const invoiceLineValidator = v.object({
  /** Chosen when the line is added, so an edit names the line it changes. */
  id: v.string(),
  kind: lineKindValidator,
  description: v.string(),
  /** Up to two decimals, for example 2.5 hours. */
  quantity: v.number(),
  /** Per unit. Negative only on a discount. */
  unitCents: v.number(),
  /** quantity × unit, rounded to the cent. Stored so a line never changes when it is read again. */
  amountCents: v.number(),
  taxable: v.boolean(),
  /** The service this line was made from, when it was. */
  serviceId: v.optional(v.string()),
});
export type InvoiceLine = typeof invoiceLineValidator.type;

/** What the invoice adds up to. Written by recompute (convex/lib/finance/ledger.ts) and nothing else. */
export const invoiceTotalsValidator = v.object({
  subtotalCents: v.number(),
  discountCents: v.number(),
  taxCents: v.number(),
  totalCents: v.number(),
  /** Payments that succeeded. Processing payments are not here. */
  paidCents: v.number(),
  refundedCents: v.number(),
  /** Credits: the amount the customer no longer owes, each with a reason. */
  creditedCents: v.number(),
  /** total − credits − paid + refunded. Below zero means the customer paid more than they owe. */
  balanceCents: v.number(),
  /** Payments still in flight. Never counted as paid. */
  processingCents: v.number(),
});
export type InvoiceTotals = typeof invoiceTotalsValidator.type;

/**
 * Where a provider payout stands. reserved: approved and held for it, not sent. submitted: the provider took it.
 * uncertain: the answer was lost; it is looked up before anything is sent again. not_found: looked up and the
 * provider has no record, so it may be released or sent again with the same key. arrived: the provider says it
 * reached the bank (the Owner still confirms receipt). failed and returned: not paid; the jobs are owed again.
 */
export const PAYOUT_STATES = ["reserved", "submitted", "uncertain", "not_found", "arrived", "failed", "returned", "canceled"] as const;
export type PayoutState = (typeof PAYOUT_STATES)[number];
export const payoutStateValidator = v.union(...PAYOUT_STATES.map((s) => v.literal(s)));

/**
 * One pay run's money over Stripe Connect. ready: approved, the bank not asked yet. asked: asked, no answer yet.
 * processing: on its way from the bank. held: cleared, waiting out the bank's time to take it back. paying: contractors
 * are being paid from it. returning: what wasn't used is going back to the company. done, or failed: nobody was paid.
 */
export const COLLECTION_STATES = ["ready", "asked", "processing", "held", "paying", "returning", "done", "failed"] as const;
export const connectCollectionValidator = v.object({
  /** Where this run was approved, and the Stripe account its money is in. With any other set up, it waits. */
  mode: v.union(v.literal("test"), v.literal("live")), deployment: v.string(), stripeAccount: v.string(), customer: v.optional(v.string()), bank: v.optional(v.string()), mandate: v.optional(v.string()), last4: v.string(), bankName: v.string(),
  /** Paid from the balance of the company's own Stripe account, with its own key: no bank is charged, nothing is held and nothing goes back. */
  own: v.optional(v.literal(true)),
  /** What the bank is charged: the contractors' pay and `fee`. For an own account, exactly the pay. */
  cents: v.number(),
  /** On top of the pay (connectFees.ts): the transfer fee, what Stripe charges to pay these contractors, and what earlier runs left. Selestial's, once the charge clears. */
  fee: v.object({ cents: v.number(), payoutCents: v.number(), dueCents: v.number() }),
  state: literals(COLLECTION_STATES),
  askedAt: v.optional(v.number()), intent: v.optional(v.string()), charge: v.optional(v.string()), clearedAt: v.optional(v.number()),
  /** Contractors are paid from here on, never before. */
  payFrom: v.optional(v.number()),
  /** What Stripe took for the charge. */
  feeCents: v.optional(v.number()),
  /** The bank refused the charge, or took it back. `paidOutCents` is what contractors had already been paid: it stays theirs. */
  bounced: v.optional(v.object({ at: v.number(), reason: v.string(), paidOutCents: v.number() })),
  returned: v.optional(v.object({ /** Which return this is: a later one, after a payment was reversed at Stripe, has its own key. */ n: v.number(), cents: v.number(), at: v.number(), /** When Stripe was first asked. Absent: it never was, so asking is safe however long ago it was decided. */ askedAt: v.optional(v.number()), ref: v.optional(v.string()), state: v.union(v.literal("asked"), v.literal("pending"), v.literal("succeeded"), v.literal("failed")) })),
  /** What earlier returns of this run already sent back. */
  returnedBefore: v.optional(v.number()),
  /** One worker at a time: a later token makes an earlier worker's answer worthless. */
  token: v.number(), leaseUntil: v.number(), nextAt: v.number(), checkedAt: v.optional(v.number()),
  /** Since when Stripe has said that account pays out by itself while this run's money waits in it. Staff are told. */
  payoutsAutoAt: v.optional(v.number()),
});

export const financeTables = {
  /** The company's invoice settings. One row per company; absent means the defaults in code. */
  financeSettings: defineTable({
    companyId: v.id("companies"),
    /** Sales tax in basis points (825 is 8.25%). Absent means the company has not set one. */
    taxRateBps: v.optional(v.number()),
    taxLabel: v.optional(v.string()),
    /** Services whose lines are taxed by default. A line can still be changed on a draft. */
    taxableServiceIds: v.array(v.string()),
    /** Days from sending until a request is due. */
    paymentTermsDays: v.number(),
    /** Customers may choose to pay part of what is requested on the pay page. */
    allowPartialPayments: v.boolean(),
    /** A short note printed on every invoice, for example how to pay by check. */
    invoiceNote: v.optional(v.string()),
    /** Selestial prepares reminder drafts on the schedule (3 days before, then 1, 7 and 14 days after). Absent means on. */
    remindersOn: v.optional(v.boolean()),
    /** Closing a visit asks for what is left after its deposit (lib/finance/savedCard.ts askForRest). Absent means on. */
    requestBalance: v.optional(v.boolean()),
    /** Where customers' replies to invoice and reminder emails go. Absent means the Owner's email. */
    replyTo: v.optional(v.string()),
    /** Customers may add a tip on the pay page, all of it for the job's cleaners. Absent means on. */
    tipsOn: v.optional(v.boolean()),
    /** Which provider takes new online payment requests. Absent means Stripe, as before Square was built. */
    paymentProvider: v.optional(paymentProviderValidator),
    /** The categories expenses are filed under. Absent means the cleaning-business set in code. */
    expenseCategories: v.optional(v.array(expenseCategoryValidator)),
    /** The next number to give an invoice when it is issued. Drafts have no number. */
    nextInvoiceNumber: v.number(),
    invoicePrefix: v.string(),
    revision: v.number(),
    /** Absent when the row was first made by an online booking taking the next invoice number. */
    updatedBy: v.optional(v.id("members")),
    updatedAt: v.number(),
  }).index("by_company", ["companyId"]),

  /**
   * The company's own Stripe account, connected through Stripe Connect. The money goes to that account;
   * Selestial never holds it. One live row per company; a disconnected row is kept for the history.
   */
  stripeAccounts: defineTable({
    companyId: v.id("companies"),
    /** Stripe's account id. Set once Stripe has made the account. */
    accountId: v.optional(v.string()),
    livemode: v.boolean(),
    status: stripeAccountStatusValidator,
    chargesEnabled: v.boolean(),
    payoutsEnabled: v.boolean(),
    detailsSubmitted: v.boolean(),
    /** How many things Stripe still needs from the company, from its last answer. */
    requirementsDue: v.number(),
    /** Why Stripe has paused the account, in words. */
    problem: v.optional(v.string()),
    businessName: v.optional(v.string()),
    /**
     * Whether Selestial's platform controls it, as Stripe says: true for one Selestial opened, which can take payments and can't
     * pay contractors. False for the company's own, that it signed in with. Absent: not read since this was kept.
     */
    controlled: v.optional(v.boolean()),
    /** The Owner moved new payments to another account. What was paid here is still followed and refunded here. */
    replacedAt: v.optional(v.number()),
    /** Counts account-creation attempts, so a retried creation reuses the same request key. */
    createAttempt: v.number(),
    /** The latest onboarding link Stripe gave, for the Owner who asked. Single use and short lived. */
    onboarding: v.optional(
      v.object({
        state: v.union(v.literal("working"), v.literal("ready"), v.literal("failed")),
        requestedBy: v.id("members"),
        requestedAt: v.number(),
        url: v.optional(v.string()),
        expiresAt: v.optional(v.number()),
        problem: v.optional(v.string()),
      }),
    ),
    connectedBy: v.id("members"),
    createdAt: v.number(),
    /** When Selestial last read the account from Stripe. */
    checkedAt: v.optional(v.number()),
    disconnectedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId", "createdAt"])
    .index("by_account", ["accountId"]),

  /**
   * An Owner signing in with the Stripe account their company already has (convex/stripeSignIn.ts). The state in the address is
   * kept only as its hash. What Stripe answered waits in `pending` until the Owner who started confirms the business. No token
   * is ever kept. The row is deleted within the hour, or once Selestial's access to an account nobody kept is ended (two days at most).
   */
  stripeSignIns: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    livemode: v.boolean(),
    stateHash: v.string(),
    returnOrigin: v.optional(v.string()),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    pending: v.optional(v.object({ accountId: v.string(), country: v.optional(v.string()), /** What Stripe said of it as the Owner came back. */ facts: stripeFactsValidator, confirmHash: v.string(), until: v.number() })),
    /** Thrown away, and Selestial's access to the account still to be ended at Stripe: kept until it is, and asked again when a try is lost. */
    ending: v.optional(v.object({ accountId: v.string(), tries: v.number() })),
  })
    .index("by_company", ["companyId"])
    .index("by_hash", ["stateHash"])
    .index("by_waiting", ["pending.accountId"])
    .index("by_confirm", ["pending.confirmHash"]),

  /**
   * The company's own Square account, authorized through Square OAuth by the Owner (docs/finance/square.md).
   * Tokens are sealed (AES-GCM, bound to this row) and never leave the backend. One live row per company
   * and environment; a disconnected row is kept for the history. A Square account is never live on two
   * companies at once.
   */
  squareConnections: defineTable({
    companyId: v.id("companies"),
    environment: squareEnvironmentValidator,
    status: literals(SQUARE_CONNECTION_STATUSES),
    merchantId: v.string(),
    businessName: v.optional(v.string()),
    country: v.optional(v.string()),
    sealedAccessToken: v.string(),
    sealedRefreshToken: v.string(),
    accessExpiresAt: v.number(),
    /** Counts token changes, so a refresh that finishes after a newer one can't put older tokens back. */
    tokenVersion: v.number(),
    /** A refresh in progress, so two can't run at once. */
    refreshingUntil: v.optional(v.number()),
    refreshedAt: v.optional(v.number()),
    scopes: v.array(v.string()),
    /** The business's locations as Square last listed them, with whether each can take online card payments and why not. */
    locations: v.optional(v.array(v.object({ id: v.string(), name: v.string(), currency: v.union(v.string(), v.null()), eligible: v.boolean(), why: v.union(v.string(), v.null()) }))),
    /** The location new payments are taken at. Set only when Square said it can take online card payments. */
    location: v.optional(v.object({ id: v.string(), name: v.string(), currency: v.string() })),
    /** Why there is no usable location, or why the chosen one stopped working, in words. */
    locationProblem: v.optional(v.string()),
    /** What needs the Owner, in words. */
    problem: v.optional(v.string()),
    connectedBy: v.id("members"),
    confirmedAt: v.number(),
    checkedAt: v.optional(v.number()),
    disconnectedAt: v.optional(v.number()),
    disconnectedBy: v.optional(v.id("members")),
    /** Square checkout links still open when access ended, which Selestial could no longer close. */
    openLinksAtLoss: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId", "createdAt"])
    .index("by_merchant", ["environment", "merchantId"])
    .index("by_status_expires", ["status", "accessExpiresAt"]),

  /**
   * One Square authorization the Owner started. The state is stored only as its hash, used once, and
   * expires. When Square sends the browser back, the tokens are sealed to this row and wait (pending) for
   * the signed-in member who started to confirm the business; unconfirmed, they are discarded.
   */
  squareOAuthStates: defineTable({
    companyId: v.id("companies"),
    memberId: v.id("members"),
    environment: squareEnvironmentValidator,
    stateHash: v.string(),
    returnOrigin: v.optional(v.string()),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    pending: v.optional(
      v.object({
        merchantId: v.string(),
        businessName: v.optional(v.string()),
        country: v.optional(v.string()),
        sealedAccessToken: v.string(),
        sealedRefreshToken: v.string(),
        accessExpiresAt: v.number(),
        confirmHash: v.string(),
        until: v.number(),
      }),
    ),
  })
    .index("by_hash", ["stateHash"])
    .index("by_confirm", ["pending.confirmHash"])
    .index("by_expires", ["expiresAt"]),

  /**
   * A bill to a customer. A draft can change freely and has no number. Issuing it gives it a number and
   * a pay link, and freezes its lines: a change after that is a credit or a void, each with a reason.
   *
   * A deposit is part of the same invoice: while less than the deposit has been paid and the balance has
   * not been requested, the pay page asks for the deposit only.
   */
  invoices: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    propertyId: v.optional(v.id("properties")),
    /** The visit this invoice is for. A job has at most one invoice that is not void. */
    jobId: v.optional(v.id("jobs")),
    number: v.optional(v.string()),
    status: invoiceStatusValidator,
    lines: v.array(invoiceLineValidator),
    /** The tax rate this invoice was made with. Later changes to the settings never reach it. */
    taxRateBps: v.number(),
    taxLabel: v.optional(v.string()),
    totals: invoiceTotalsValidator,
    /** Asked for before the service. Absent means no deposit. */
    depositCents: v.optional(v.number()),
    /** When the rest was asked for. Until then, an invoice with a deposit asks for the deposit only. */
    balanceRequestedAt: v.optional(v.number()),
    /** When the current request is due. */
    dueAt: v.optional(v.number()),
    /** What the customer reads on the invoice. */
    memo: v.optional(v.string()),
    /** Counts saves of a draft, so an older browser tab cannot overwrite a newer save. */
    revision: v.number(),
    /** 128 random bits, given when the invoice is issued. With the deployment's secret it makes the pay link. */
    publicId: v.optional(v.string()),
    issuedAt: v.optional(v.number()),
    issuedBy: v.optional(v.id("members")),
    /** How the customer was given the link. Selestial does not email or text customers yet. */
    shared: v.optional(v.object({ how: v.union(v.literal("link_copied"), v.literal("marked_sent")), at: v.number(), by: v.id("members") })),
    /** `by` is absent when Selestial voided it itself (a booking whose price changed before it was paid). */
    voided: v.optional(v.object({ at: v.number(), by: v.optional(v.id("members")), reason: v.string() })),
    paidAt: v.optional(v.number()),
    /** The member who made it. Absent on an invoice a customer's online booking made (`bookingSessionId`). */
    createdBy: v.optional(v.id("members")),
    /** The online booking this invoice collects for (convex/lib/booking/payments.ts). */
    bookingSessionId: v.optional(v.id("bookingSessions")),
    /**
     * A hold on the customer's card owns what is left to pay (convex/lib/finance/holds.ts). While this is here nothing else asks
     * for the money: `amountRequested` is zero. scheduled: placed later. held: reserved. settling: the bank's answer is awaited.
     */
    protection: v.optional(v.object({ holdId: v.id("paymentHolds"), stage: v.union(v.literal("scheduled"), v.literal("held"), v.literal("settling")) })),
    /** A monthly invoice for a recurring plan: the visits it bills, so none of them is invoiced a second time on its own. */
    coveredJobIds: v.optional(v.array(v.id("jobs"))),
    /** Which line bills which covered visit, so a line taken off a draft frees its visit to be invoiced on its own. */
    coveredLines: v.optional(v.array(v.object({ lineId: v.string(), jobId: v.id("jobs") }))),
    /** A service plan's later visit, or one of its months: which days it pays for (convex/servicePlans.ts billMonths). It lists no visits. */
    servicePlan: v.optional(v.object({ planId: v.id("servicePlans"), month: v.optional(v.object({ from: v.string(), through: v.string() })) })),
    /** The plan and calendar month (YYYY-MM) a monthly invoice was drafted for. */
    monthly: v.optional(v.object({ planId: v.id("recurringPlans"), month: v.string() })),
    /** The recurring plan it is for, of either kind, so Recurring reads its own invoices without reading every one (lib/recurring/project.ts). */
    recurring: v.optional(v.object({ on: v.literal(true), ref: v.string() })),
    /** A fixed monthly fee: the contract and calendar month it bills (convex/lib/commercial/feeDrafts.ts). It lists no visits. */
    contractFee: v.optional(v.object({ contractId: v.id("serviceContracts"), period: v.string(), feeVersion: v.number(), /** Which site each line bills, and the amount the fee came to when it was drafted. */ lines: v.array(v.object({ lineId: v.string(), siteKey: v.optional(v.string()), cents: v.number() })) })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_status", ["companyId", "status", "createdAt"])
    .index("by_company_customer", ["companyId", "customerId", "createdAt"])
    .index("by_company_job", ["companyId", "jobId"])
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_company_issued", ["companyId", "issuedAt"])
    // Every payment, refund and credit changes its invoice (ledger.ts recompute), so this finds whatever moved.
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_company_due", ["companyId", "status", "dueAt"])
    .index("by_status_due", ["status", "dueAt"])
    .index("by_publicId", ["publicId"])
    .index("by_company_service_plan", ["companyId", "servicePlan.planId", "createdAt"])
    .index("by_company_recurring_status", ["companyId", "recurring.on", "status", "createdAt"]),

  /**
   * Money a customer paid, or started to pay. A card payment is created when the customer starts paying
   * on the pay page and follows Stripe's answer; a manual payment is recorded by the Owner, who confirms
   * they received it.
   */
  payments: defineTable({
    companyId: v.id("companies"),
    invoiceId: v.id("invoices"),
    customerId: v.id("customers"),
    amountCents: v.number(),
    method: paymentMethodValidator,
    source: v.union(v.literal("stripe"), v.literal("square"), v.literal("manual")),
    status: paymentStatusValidator,
    /** Chosen by the browser for one attempt, so a double click or a retried request makes one payment. */
    clientKey: v.string(),
    stripe: v.optional(
      v.object({
        accountId: v.string(),
        livemode: v.boolean(),
        paymentIntentId: v.optional(v.string()),
        /** Only while the customer is paying. Cleared as soon as the payment settles either way. */
        clientSecret: v.optional(v.string()),
        /** Stripe's processing fee, once Stripe reports it. */
        feeCents: v.optional(v.number()),
        /** "Visa ending 4242", when Stripe says. */
        methodLabel: v.optional(v.string()),
        /** How many times Selestial asked Stripe to create this payment, with the same request key each time. */
        createTries: v.number(),
      }),
    ),
    /**
     * A payment through the company's Square account: one hosted checkout link and its order, made for this
     * attempt only. The link and order ids map the attempt to Square; the Square payment id is set once a
     * buyer paid (or is paying) through it.
     */
    square: v.optional(
      v.object({
        connectionId: v.id("squareConnections"),
        environment: squareEnvironmentValidator,
        merchantId: v.string(),
        locationId: v.string(),
        linkId: v.optional(v.string()),
        orderId: v.optional(v.string()),
        /** Where Square sends the customer back: their own pay page (or booking page), which then reads the payment from Square. */
        returnUrl: v.string(),
        /** Square's hosted checkout address. Cleared once the attempt settles either way. */
        checkoutUrl: v.optional(v.string()),
        paymentId: v.optional(v.string()),
        receiptUrl: v.optional(v.string()),
        /** Square's processing fee once Square reports it. Absent is unknown, never zero. */
        feeCents: v.optional(v.number()),
        methodLabel: v.optional(v.string()),
        createTries: v.number(),
        /**
         * Paid on the booking page with Square's own card form instead of a link, because the card is also saved for a hold. The
         * form's one-time token is here from the press until Square has answered for it; `tries` numbers the cards tried.
         */
        card: v.optional(v.object({ source: v.optional(v.string()), /** When this card was typed. */ at: v.optional(v.number()), tries: v.number(), asks: v.number(), customerId: v.optional(v.string()) })),
        /** Selestial closed the link (another payment settled the invoice, or it was replaced). */
        linkClosed: v.optional(v.boolean()),
        /** Other Square payments found on the same order, which need checking in Square. */
        extraPaymentIds: v.optional(v.array(v.string())),
      }),
    ),
    manual: v.optional(
      v.object({
        /** The day the Owner says the money arrived, on the company's clock ("2026-11-17"). */
        receivedOn: v.string(),
        reference: v.optional(v.string()),
        note: v.optional(v.string()),
        recordedBy: v.id("members"),
      }),
    ),
    /**
     * The customer's own permission this payment uses (paymentAuthorizations). On a payment they make themselves it saves
     * the card for later; with `automatic`, Selestial charges the saved card and no customer is at the page.
     */
    authorizationId: v.optional(v.id("paymentAuthorizations")),
    automatic: v.optional(v.boolean()),
    /** This payment is the capture of a hold (convex/lib/finance/holds.ts), which is the only thing that settles it. */
    holdId: v.optional(v.id("paymentHolds")),
    /** Why it failed or could not be confirmed, in words for a person. */
    problem: v.optional(v.string()),
    /** Refunds that went through, so the payment shows what is left to refund. */
    refundedCents: v.number(),
    /** A tip paid with this payment, on top of `amountCents`. It is the cleaners', never the invoice's. */
    tipCents: v.optional(v.number()),
    dispute: v.optional(v.object({ status: v.string(), amountCents: v.number(), at: v.number() })),
    voided: v.optional(v.object({ at: v.number(), by: v.id("members"), reason: v.string() })),
    succeededAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    /** When Selestial last asked Stripe about it. */
    checkedAt: v.optional(v.number()),
  })
    .index("by_company_invoice", ["companyId", "invoiceId", "createdAt"])
    .index("by_company_customer", ["companyId", "customerId", "createdAt"])
    .index("by_company_status", ["companyId", "status", "updatedAt"])
    .index("by_company_succeeded", ["companyId", "succeededAt"])
    .index("by_company_clientKey", ["companyId", "clientKey"])
    .index("by_intent", ["stripe.paymentIntentId"])
    /** A payment written down by hand under the bank's own id for it, after a restore (convex/recurringRecovery.ts). */
    .index("by_company_reference", ["companyId", "manual.reference"])
    .index("by_square_order", ["square.orderId"])
    .index("by_square_payment", ["square.paymentId"])
    .index("by_status_updated", ["status", "updatedAt"])
    // Each provider's sweep reads only its own attempts (platform review: 50 stuck Square checkouts at the head of
    // the shared index kept the Stripe sweep from closing any abandoned card payment).
    .index("by_source_status_updated", ["source", "status", "updatedAt"])
    // Payments that were ever disputed, read directly: a company's deletion check found an open dispute only among its
    // first 2,000 payments (platform review P5-012).
    .index("by_company_dispute", ["companyId", "dispute.status"]),

  /**
   * Credit a company owes a customer, to use on a booking (lib/booking/credit.ts). What is left is its amount less its uses;
   * no total is stored, so none can drift.
   */
  customerCredits: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    cents: v.number(),
    reason: v.string(),
    source: v.union(v.object({ kind: v.literal("member"), memberId: v.id("members") }), v.object({ kind: v.literal("referral"), referralId: v.id("referrals") })),
    expiresAt: v.optional(v.number()),
    /** Taken back by the Owner. What was already used stays used. */
    withdrawn: v.optional(v.object({ at: v.number(), by: v.id("members") })),
    createdAt: v.number(),
  }).index("by_company_customer", ["companyId", "customerId"]),

  /** Some of one credit, kept for one booking, then applied to its invoice or given back. */
  creditUses: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    creditId: v.id("customerCredits"),
    sessionId: v.id("bookingSessions"),
    invoiceId: v.optional(v.id("invoices")),
    cents: v.number(),
    status: v.union(v.literal("reserved"), v.literal("applied"), v.literal("released")),
    reservedUntil: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_customer", ["companyId", "customerId"])
    .index("by_company_session", ["companyId", "sessionId"])
    .index("by_company_invoice", ["companyId", "invoiceId"])
    .index("by_status_until", ["status", "reservedUntil"]),

  /**
   * A customer's permission to charge the card they paid with again, for one booking's balance or one plan
   * (autopay.ts). Paying a deposit is never this by itself: it is its own box, ticked beside these exact words. Holds
   * Stripe's ids for the customer and the card on the company's own account, never a card number.
   */
  paymentAuthorizations: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    /** What it covers. Nothing else is ever charged with it. */
    scope: v.union(v.object({ kind: v.literal("booking"), sessionId: v.id("bookingSessions") }), v.object({ kind: v.literal("plan"), sessionId: v.id("bookingSessions"), planId: v.optional(v.id("servicePlans")) }), /** A visit the office booked: agreed to on a private page (convex/protect.ts). */ v.object({ kind: v.literal("invoice"), invoiceId: v.id("invoices"), sessionId: v.optional(v.id("bookingSessions")) })),
    /**
     * They agreed to a temporary hold before the visit, in these words. Absent on a permission that only covers a charge after
     * it, which is never read as this. `termsHash` covers the words and everything they are for: the company, customer, quote,
     * currency, payment account and version of the company's rules.
     */
    hold: v.optional(v.object({ leadHours: leadHoursValidator, termsHash: v.string(), policyVersion: v.number(), currency: v.literal("usd"), quoteHash: v.optional(v.string()), companyName: v.string(), customerName: v.string() })),
    /** The words the customer ticked, and their hash. */
    words: v.string(),
    wordsHash: v.string(),
    /** The most one charge may be. More than this is asked for with a pay link instead. */
    maxCents: v.number(),
    /** A plan's first invoice, when what is left of it is another amount. */
    firstMaxCents: v.optional(v.number()),
    /** pending: the payment that saves the card hasn't arrived. unavailable: Stripe didn't save the card. */
    status: v.union(v.literal("pending"), v.literal("active"), v.literal("stopped"), v.literal("unavailable")),
    /** The card, at the provider that keeps it: one of these two. */
    stripe: v.optional(v.object({ accountId: v.string(), livemode: v.boolean(), customerId: v.optional(v.string()), paymentMethodId: v.optional(v.string()), methodLabel: v.optional(v.string()) })),
    /** Only ever for a hold (lib/finance/holdAccount.ts). */
    square: v.optional(v.object({ connectionId: v.id("squareConnections"), merchantId: v.string(), locationId: v.string(), livemode: v.boolean(), customerId: v.optional(v.string()), cardId: v.optional(v.string()), methodLabel: v.optional(v.string()) })),
    grantedAt: v.number(),
    /** When its next charge should be looked at. Set by a completed visit or a plan's date, cleared once it is settled. */
    collectAt: v.optional(v.number()),
    /** The invoice that look is for. */
    collectInvoiceId: v.optional(v.id("invoices")),
    stopped: v.optional(v.object({ at: v.number(), by: v.union(v.literal("customer"), v.id("members")) })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_customer", ["companyId", "customerId"])
    .index("by_company_session", ["companyId", "scope.sessionId"])
    .index("by_company_plan", ["companyId", "scope.planId"])
    .index("by_company_scope_invoice", ["companyId", "scope.invoiceId"])
    .index("by_collect", ["collectAt"]),

  /**
   * Money a customer agreed to have reserved before a visit (docs/finance/payment-protection.md): one row for one visit and the
   * invoice that bills it. It never counts as received. Written only by convex/lib/finance/holds.ts.
   */
  paymentHolds: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    /** The visit. Its times below are the ones this revision was planned for. */
    jobId: v.id("jobs"),
    /** The invoice it is collected on. A later visit of a plan gets one when its hold is due. */
    invoiceId: v.optional(v.id("invoices")),
    /** The permission in use. A customer who agrees again replaces it. */
    authorizationId: v.id("paymentAuthorizations"),
    state: holdStateValidator,
    /** Goes up when the visit moves or a new hold is wanted for it. Work planned for an older one does nothing. */
    revision: v.number(),
    leadHours: leadHoursValidator,
    visitStartsAt: v.number(),
    visitEndsAt: v.number(),
    /** When the first try is due. */
    dueAt: v.number(),
    currency: v.literal("usd"),
    provider: v.union(v.literal("stripe"), v.literal("square")),
    /** Stripe's account, or Square's merchant. */
    accountId: v.string(),
    livemode: v.boolean(),
    square: v.optional(v.object({ connectionId: v.id("squareConnections"), locationId: v.string() })),
    /** The provider's reservation, and what it said about it last. */
    intentId: v.optional(v.string()),
    authorizedCents: v.optional(v.number()),
    capturableCents: v.optional(v.number()),
    capturedCents: v.optional(v.number()),
    captureBefore: v.optional(v.number()),
    methodLabel: v.optional(v.string()),
    /** When the provider last confirmed what is written here. */
    checkedAt: v.optional(v.number()),
    /** Tries to place it, for this revision. */
    attempts: v.number(),
    firstTryAt: v.optional(v.number()),
    lastTryAt: v.optional(v.number()),
    refusal: v.optional(refusalValidator),
    problem: v.optional(v.string()),
    /** Why it may not be collected now, beside its state. */
    block: v.optional(v.object({ reason: blockValidator, at: v.number() })),
    /** The one request to the provider in flight. While it is here nothing else starts. */
    operationId: v.optional(v.id("holdOperations")),
    /** A person chose to let it go, and why. It is not placed again by itself. */
    letGo: v.optional(v.object({ at: v.number(), by: v.optional(v.id("members")), reason: v.string(), thenAsk: v.boolean() })),
    /** Somebody with the authority said the visit goes ahead without protection. It moves no money. */
    goAhead: v.optional(v.object({ at: v.number(), by: v.id("members"), reason: v.string(), risk: v.string() })),
    /** The payment that is its capture. */
    paymentId: v.optional(v.id("payments")),
    /** When it has to be looked at next. Every row that still needs something has one. */
    nextActionAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_invoice", ["companyId", "invoiceId"])
    .index("by_company_job", ["companyId", "jobId"])
    .index("by_company_customer", ["companyId", "customerId"])
    .index("by_company_state", ["companyId", "state", "visitStartsAt"])
    .index("by_authorization", ["authorizationId"])
    .index("by_intent", ["intentId"])
    .index("by_next", ["nextActionAt"]),

  /** One request to the provider about a hold: written before it is asked, under one key for every try, and kept. */
  holdOperations: defineTable({
    companyId: v.id("companies"),
    holdId: v.id("paymentHolds"),
    kind: v.union(v.literal("authorize"), v.literal("capture"), v.literal("release")),
    /** The hold's revision it was for. */
    revision: v.number(),
    amountCents: v.number(),
    /** pending: to be asked. unknown: asked, and the answer was lost. done, refused: the provider answered. */
    status: v.union(v.literal("pending"), v.literal("unknown"), v.literal("done"), v.literal("refused")),
    /** The customer approves this one themselves, on their page. */
    onSession: v.optional(v.boolean()),
    requestKey: v.string(),
    accountId: v.string(),
    livemode: v.boolean(),
    intentId: v.optional(v.string()),
    /** Who may answer for it now: a worker that lost its turn is ignored. */
    lease: v.number(),
    leaseUntil: v.number(),
    tries: v.number(),
    problem: v.optional(v.string()),
    /** The Owner or member who asked, when it wasn't the system. */
    by: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_hold", ["companyId", "holdId", "createdAt"])
    .index("by_status_lease", ["status", "leaseUntil"]),

  /**
   * One card form a customer opened: to save a card with nothing due today, to change the one a hold uses, or to approve a hold
   * their bank asked about. Stripe draws the form; Selestial keeps Stripe's ids and never a card number.
   */
  cardForms: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    /** What the card is for: a booking still being made, or a hold that exists. */
    sessionId: v.optional(v.id("bookingSessions")),
    holdId: v.optional(v.id("paymentHolds")),
    authorizationId: v.id("paymentAuthorizations"),
    kind: v.union(v.literal("save"), v.literal("approve")),
    /** For `approve`: the request to the provider this form finishes. */
    operationId: v.optional(v.id("holdOperations")),
    clientKey: v.string(),
    status: v.union(v.literal("open"), v.literal("done"), v.literal("failed"), v.literal("closed")),
    accountId: v.string(),
    livemode: v.boolean(),
    /**
     * Square's form gives the page a one-time token, which only this business can use and only once. It is here from the press
     * until Square has answered for it, and `tries` numbers the cards tried, each asked for under its own key.
     */
    square: v.optional(v.object({ connectionId: v.id("squareConnections"), locationId: v.string(), customerId: v.optional(v.string()), source: v.optional(v.string()), tries: v.number(), asks: v.number() })),
    stripeCustomerId: v.optional(v.string()),
    /** Stripe's SetupIntent, or the hold's PaymentIntent. */
    intentId: v.optional(v.string()),
    /** Only while the form is open. */
    clientSecret: v.optional(v.string()),
    createTries: v.number(),
    problem: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_clientKey", ["companyId", "clientKey"])
    .index("by_company_session", ["companyId", "sessionId", "createdAt"])
    .index("by_hold", ["holdId", "createdAt"])
    .index("by_intent", ["intentId"])
    .index("by_status_updated", ["status", "updatedAt"]),

  /** A private page for one customer and one visit's payment (convex/protect.ts). It ends by itself and can be taken back. */
  protectionLinks: defineTable({
    companyId: v.id("companies"),
    customerId: v.id("customers"),
    invoiceId: v.id("invoices"),
    /** 128 random bits. With the deployment's secret it makes the link, which is never stored. */
    publicId: v.string(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    createdBy: v.optional(v.id("members")),
    createdAt: v.number(),
  })
    .index("by_publicId", ["publicId"])
    .index("by_company_invoice", ["companyId", "invoiceId", "createdAt"]),

  /** Money given back on one payment. A Stripe refund follows Stripe's answer; a manual one is recorded. */
  refunds: defineTable({
    companyId: v.id("companies"),
    paymentId: v.id("payments"),
    invoiceId: v.id("invoices"),
    customerId: v.id("customers"),
    amountCents: v.number(),
    reason: v.string(),
    status: refundStatusValidator,
    /** Whether the customer also owes less by the same amount. Recorded as a credit with the same reason. */
    alsoCredit: v.boolean(),
    stripeRefundId: v.optional(v.string()),
    squareRefundId: v.optional(v.string()),
    tries: v.number(),
    problem: v.optional(v.string()),
    /** Absent on a refund the Owner made in their Stripe Dashboard (`origin`), which no member asked Selestial for. */
    requestedBy: v.optional(v.id("members")),
    /** Made in the provider's own dashboard, not in Selestial, and recorded here from the provider's own record of it. */
    origin: v.optional(v.union(v.literal("stripe_dashboard"), v.literal("square_dashboard"))),
    clientKey: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    settledAt: v.optional(v.number()),
  })
    .index("by_company_payment", ["companyId", "paymentId"])
    .index("by_company_invoice", ["companyId", "invoiceId"])
    .index("by_company_clientKey", ["companyId", "clientKey"])
    .index("by_company_settled", ["companyId", "settledAt"])
    .index("by_stripe_refund", ["stripeRefundId"])
    .index("by_square_refund", ["squareRefundId"])
    .index("by_status_updated", ["status", "updatedAt"]),

  /**
   * A message to a customer about an invoice that Selestial prepared (or the Owner started) and a person
   * approves before it goes. Approving hands it to the shared outbox as a `messages` row, where the
   * sending policy decides; what happened after that is read from that row, never copied here.
   */
  financeMessages: defineTable({
    companyId: v.id("companies"),
    invoiceId: v.id("invoices"),
    customerId: v.id("customers"),
    kind: v.union(v.literal("invoice"), v.literal("reminder")),
    /** Which step of the schedule this is, so the same step is never prepared twice for one invoice. */
    stage: financeMessageStageValidator,
    channel: v.union(v.literal("email"), v.literal("sms")),
    subject: v.optional(v.string()),
    /** With "{link}" where the pay link goes. The link is made when the message is sent. */
    body: v.string(),
    status: financeMessageStatusValidator,
    /** Why it was set aside: skipped by the Owner, or no longer needed, in words. */
    closedReason: v.optional(v.string()),
    /** The Owner changed the text Selestial wrote. A change in what is owed then waits for them, not for Selestial. */
    edited: v.boolean(),
    /** What the invoice said when the text was written. A different answer later means the text may be wrong. */
    basis: v.object({ requestedCents: v.number(), dueAt: v.union(v.number(), v.null()), state: v.string() }),
    preparedBy: v.union(v.object({ kind: v.literal("selestial") }), v.object({ kind: v.literal("member"), memberId: v.id("members") })),
    approvedBy: v.optional(v.id("members")),
    approvedAt: v.optional(v.number()),
    messageId: v.optional(v.id("messages")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_status", ["companyId", "status", "createdAt"])
    .index("by_company_invoice", ["companyId", "invoiceId", "createdAt"])
    .index("by_status_updated", ["status", "updatedAt"]),

  /**
   * One cleaner's earnings for one job. Worked out by code from the cleaner's pay method, the job's price
   * and the hours they worked (check-in to submitting the job complete). The Owner's corrections and
   * adjustments are kept with their reasons. After approval, a change that would alter the total sends
   * it back to review; once a payment is started nothing here changes.
   */
  earnings: defineTable({
    companyId: v.id("companies"),
    cleanerId: v.id("cleaners"),
    jobId: v.id("jobs"),
    assignmentId: v.id("assignments"),
    status: earningStatusValidator,
    method: v.union(v.literal("share"), v.literal("tier"), v.literal("fixed"), v.literal("hourly"), v.literal("none")),
    /**
     * The pay method as it was when this job was first worked out, kept so a later change to the
     * cleaner's rate or to a tier's share never rewrites past pay. Absent until a method applied.
     */
    payUsed: v.optional(
      v.union(
        v.object({ kind: v.literal("share"), shareBps: v.number(), tierName: v.optional(v.string()) }),
        v.object({ kind: v.literal("hourly"), hourlyCents: v.number() }),
        v.object({ kind: v.literal("fixed"), perJobCents: v.number() }),
      ),
    ),
    /** How the pay was worked out, in words: "Proven tier, 40% of the $240.00 job price". */
    basis: v.string(),
    facts: v.object({
      priceCents: v.union(v.number(), v.null()),
      crewSize: v.number(),
      lead: v.boolean(),
      scheduledMinutes: v.number(),
      /** From check-in to submitting the job complete. Null when either is missing. */
      workedMinutes: v.union(v.number(), v.null()),
      /** The minutes the pay used, and where they came from. */
      paidMinutes: v.number(),
      minutesSource: v.union(v.literal("worked"), v.literal("scheduled"), v.literal("corrected")),
      /** What the cleaner was told when they took the job. */
      offeredCents: v.number(),
      checkInAt: v.union(v.number(), v.null()),
      completedAt: v.union(v.number(), v.null()),
    }),
    /** Null when it can't be worked out (no pay method, no job price). Never a guessed zero. */
    baseCents: v.union(v.number(), v.null()),
    hoursCorrection: v.optional(v.object({ minutes: v.number(), reason: v.string(), by: v.id("members"), at: v.number() })),
    adjustments: v.array(v.object({ id: v.string(), cents: v.number(), reason: v.string(), by: v.id("members"), at: v.number(), reversed: v.optional(v.object({ at: v.number(), by: v.id("members"), reason: v.string() })) })),
    /** Tips allocated to this cleaner for this job, from tips that were received. */
    tipCents: v.number(),
    /** The tips covered by payments already recorded. A tip that arrives later is owed on its own. */
    tipsPaidCents: v.optional(v.number()),
    totalCents: v.union(v.number(), v.null()),
    /** Why it needs the Owner's review, in words. Empty means it can be approved as calculated. */
    flags: v.array(v.string()),
    approved: v.optional(v.object({ by: v.id("members"), at: v.number(), totalCents: v.number() })),
    paymentId: v.optional(v.id("teamPayments")),
    voidReason: v.optional(v.string()),
    jobStartsAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_status", ["companyId", "status", "jobStartsAt"])
    .index("by_company_cleaner", ["companyId", "cleanerId", "jobStartsAt"])
    .index("by_company_job", ["companyId", "jobId"])
    .index("by_company_assignment", ["companyId", "assignmentId"]),

  /**
   * A payment to a cleaner, for one or more approved earnings. Recorded by the Owner: "started" when the
   * money is on its way (a transfer sent, a check handed over, payroll run), "paid" only when they
   * confirm it arrived. An approved ACH run uses the company’s Stripe account.
   */
  teamPayments: defineTable({
    companyId: v.id("companies"),
    cleanerId: v.id("cleaners"),
    /** What this payment covers: each earning's job pay and tips, so canceling it puts each back exactly. */
    parts: v.array(v.object({ earningId: v.id("earnings"), jobCents: v.number(), tipCents: v.number() })),
    amountCents: v.number(),
    method: teamPayMethodValidator,
    status: v.union(v.literal("started"), v.literal("paid"), v.literal("canceled")),
    reference: v.optional(v.string()),
    note: v.optional(v.string()),
    startedAt: v.number(),
    /** The day the Owner says it was paid, on the company's clock. */
    paidOn: v.optional(v.string()),
    paidAt: v.optional(v.number()),
    canceled: v.optional(v.object({ at: v.number(), by: v.id("members"), reason: v.string() })),
    recordedBy: v.id("members"),
    clientKey: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    /** The release batch this payment was reviewed in (convex/payRelease.ts). Absent for a payment recorded on its own. */
    batchId: v.optional(v.id("payReleaseBatches")),
    /**
     * Sent through a payout provider rather than paid outside Selestial. Only opaque provider IDs are stored.
     * `operationKey` is fixed before any call and used for every try, so a retry can never pay twice.
     */
    provider: v.optional(
      v.object({
        adapter: v.union(v.literal("test"), v.literal("stripe_ach"), v.literal("stripe_connect")),
        /** For stripe_connect: the contractor's own Stripe account, as it was when the Owner approved. */
        connect: v.optional(v.object({ mode: v.union(v.literal("test"), v.literal("live")), account: v.string(), last4: v.string() })),
        ach: v.optional(v.object({
          mode: v.union(v.literal("test"), v.literal("live")), account: v.string(),
          recipient: v.string(), bank: v.string(), preference: v.string(), reserveCents: v.number(),
          /** The bank account the Owner saw when approving. A different one behind the same method stops the transfer. */
          last4: v.optional(v.string()),
        })),
        achStatus: v.optional(v.string()),
        /** What Stripe last said, checked against this payment: only "posted" has left the company's account. */
        achState: v.optional(v.union(v.literal("pending"), v.literal("posted"), v.literal("review"), v.literal("canceled"))),
        /** It left the account at some point, so a later cancellation is a return, not a payment never sent. */
        posted: v.optional(v.boolean()),
        /** Why it stopped, as a code (lib/finance/achWords.ts). Never Stripe's own text. */
        failureCode: v.optional(v.string()),
        /** Stripe's estimate when it accepted the payout. The actual charge comes from the company's Stripe statement. */
        estimatedFeeCents: v.optional(v.number()),
        /** When Stripe's list was last searched for a lost answer, and whether every payout on it could be read. */
        searched: v.optional(v.object({ at: v.number(), complete: v.boolean() })),
        attempts: v.optional(v.number()),
        leaseUntil: v.optional(v.number()),
        operationKey: v.string(),
        state: payoutStateValidator,
        ref: v.optional(v.string()),
        failure: v.optional(v.string()),
        submittedAt: v.optional(v.number()),
        lastCheckedAt: v.optional(v.number()),
        arrivedAt: v.optional(v.number()),
        history: v.array(v.object({ at: v.number(), state: payoutStateValidator, words: v.string() })),
      }),
    ),
  })
    .index("by_company_status", ["companyId", "status", "createdAt"])
    /** What was paid in a month, whenever it was started. */
    .index("by_company_status_paid", ["companyId", "status", "paidAt"])
    .index("by_company_cleaner", ["companyId", "cleanerId", "createdAt"])
    .index("by_company_clientKey", ["companyId", "clientKey"])
    .index("by_company_payout", ["companyId", "provider.state"])
    .index("by_operation", ["provider.operationKey"]),

  /**
   * A pause on paying a contractor: everything owed to them, or named jobs (a disputed amount always names its
   * jobs, so the rest stays payable). The amount stays owed. Only a person creates one, with a reason, who
   * reviews it and when. Releasing it never selects anything for payment: the Owner chooses again.
   */
  payHolds: defineTable({
    companyId: v.id("companies"),
    cleanerId: v.id("cleaners"),
    earningIds: v.array(v.id("earnings")),
    /** returned_payment is made by Selestial when a bank transfer comes back: owed again, but never sent again until reviewed. */
    category: v.union(v.literal("disputed_amount"), v.literal("verification"), v.literal("other"), v.literal("returned_payment")),
    reason: v.string(),
    reviewerId: v.id("members"),
    /** The day it must be looked at again, on the company's clock. */
    reviewOn: v.string(),
    status: v.union(v.literal("active"), v.literal("released")),
    createdBy: v.id("members"),
    createdAt: v.number(),
    released: v.optional(v.object({ at: v.number(), by: v.id("members"), note: v.string() })),
  })
    .index("by_company_status", ["companyId", "status"])
    .index("by_company_cleaner", ["companyId", "cleanerId"]),

  /** One reviewed release: the recipients and amounts exactly as the Owner approved them, and how they are paid. */
  payReleaseBatches: defineTable({
    companyId: v.id("companies"),
    route: v.union(v.literal("outside"), v.literal("test_provider"), v.literal("live_provider"), v.literal("connect")),
    reserveCents: v.optional(v.number()),
    /** For a run paid over Stripe Connect: the one charge to the company's bank, and where its money is (convex/connectPay.ts). */
    collection: v.optional(connectCollectionValidator),
    period: v.object({ from: v.string(), to: v.string() }),
    recipients: v.array(v.object({ cleanerId: v.id("cleaners"), paymentId: v.id("teamPayments"), amountCents: v.number(), operationKey: v.string() })),
    totalCents: v.number(),
    feesCents: v.optional(v.number()),
    currency: v.literal("usd"),
    /** When it is to be submitted (not when money arrives). */
    scheduledFor: v.number(),
    approvedBy: v.id("members"),
    approvedAt: v.number(),
    bindsTo: v.string(),
    clientKey: v.string(),
    status: v.union(v.literal("scheduled"), v.literal("submitted"), v.literal("canceled")),
    canceled: v.optional(v.object({ at: v.number(), by: v.id("members"), reason: v.string() })),
    /** What was asked for under this clientKey, so the key can never be reused for a different run. */
    request: v.optional(v.string()),
    /** For company-funded ACH: the account and deployment the run was approved against. */
    source: v.optional(v.object({ mode: v.union(v.literal("test"), v.literal("live")), account: v.string(), deployment: v.string() })),
    /** When the funding check passed and sending began, and the cleared balance it saw. */
    startedAt: v.optional(v.number()),
    availableCents: v.optional(v.number()),
    /** How many times the funding check was started. A worker that died before sending anything is safe to repeat. */
    checks: v.optional(v.number()),
    /** Selestial stopped the whole run before any transfer was requested. */
    stopped: v.optional(v.object({ code: v.string(), at: v.number(), shortfallCents: v.optional(v.number()) })),
    /**
     * Ended before all of it was sent: nothing in it can be requested from the moment this is written. Each unsent
     * payment is then put back as this says, a few at a time, so a large run never outgrows one transaction.
     */
    undo: v.optional(v.object({ state: v.union(v.literal("canceled"), v.literal("failed")), reason: v.string(), code: v.optional(v.string()), by: v.optional(v.id("members")), at: v.number() })),
    /** Opened by recurring autopay under this exact authorization, for this payday. Absent: an Owner released it. */
    autopay: v.optional(v.object({ autopayId: v.id("payAutopays"), authorizationId: v.id("payAutopayAuthorizations"), revision: v.number(), dueOn: v.string() })),
    /** What Stripe actually charged for this run, entered from the company's Stripe statement. Absent: not known. */
    actualFees: v.optional(v.object({ cents: v.number(), reference: v.string(), by: v.id("members"), at: v.number() })),
  })
    .index("by_company_clientKey", ["companyId", "clientKey"])
    .index("by_company_status", ["companyId", "status", "scheduledFor"])
    .index("by_company_approved", ["companyId", "approvedAt"])
    .index("by_collection", ["collection.state", "collection.nextAt"])
    .index("by_charge", ["collection.charge"]),

  /**
   * Recurring autopay, one per company: where it stands and the next payday. `nextAt` is indexed, so a payday is found
   * however long the plan has run. What was agreed to is in payAutopayAuthorizations, never here.
   */
  payAutopays: defineTable({
    companyId: v.id("companies"),
    status: v.union(v.literal("active"), v.literal("paused"), v.literal("canceled"), v.literal("ended")),
    authorizationId: v.id("payAutopayAuthorizations"),
    revision: v.number(),
    /** The next payday on the company's calendar, and its moment. Absent unless active. */
    nextOn: v.optional(v.string()),
    nextAt: v.optional(v.number()),
    /** The payday the Owner asked to skip. */
    skipOn: v.optional(v.string()),
    /** Why it is paused, as a code, and who paused it when a person did. */
    paused: v.optional(v.object({ code: v.string(), at: v.number(), by: v.optional(v.id("members")) })),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId"])
    .index("by_status_next", ["status", "nextAt"]),

  /**
   * What an Owner agreed to, word for word. Written once and never changed: an edit or a resume is a new revision. Only
   * these contractors, at these banks, up to these amounts, from this account.
   */
  payAutopayAuthorizations: defineTable({
    companyId: v.id("companies"),
    revision: v.number(),
    cadence: v.union(v.literal("weekly"), v.literal("biweekly"), v.literal("monthly")),
    firstOn: v.string(),
    time: v.string(),
    timezone: v.string(),
    endOn: v.optional(v.string()),
    /** Work through the end of the day before each payday, approved by its moment. */
    cutoff: v.literal("prior_day"),
    contractors: v.array(v.object({ cleanerId: v.id("cleaners"), capCents: v.number(), binding: v.string(), last4: v.string() })),
    /** The most one run may need, buffers included. */
    runLimitCents: v.number(),
    reserveCents: v.number(),
    currency: v.literal("usd"),
    source: v.object({ mode: v.union(v.literal("test"), v.literal("live")), account: v.string(), deployment: v.string() }),
    words: v.array(v.string()),
    approvedBy: v.id("members"),
    approvedAt: v.number(),
    bindsTo: v.string(),
    clientKey: v.string(),
  })
    .index("by_company_revision", ["companyId", "revision"])
    .index("by_company_clientKey", ["companyId", "clientKey"]),

  /** What happened on each payday, once. A payday is its moment: one with a row is never worked again. */
  payAutopayRuns: defineTable({
    companyId: v.id("companies"),
    autopayId: v.id("payAutopays"),
    authorizationId: v.id("payAutopayAuthorizations"),
    revision: v.number(),
    dueOn: v.string(),
    dueAt: v.number(),
    outcome: v.union(v.literal("released"), v.literal("empty"), v.literal("skipped"), v.literal("blocked"), v.literal("missed")),
    code: v.optional(v.string()),
    /** For a payday over a limit: what it would have needed, and the limit. */
    neededCents: v.optional(v.number()),
    limitCents: v.optional(v.number()),
    /** Authorized contractors who were owed something this payday didn't pay, and why. */
    leftOut: v.array(v.object({ cleanerId: v.id("cleaners"), code: v.string(), cents: v.number() })),
    batchId: v.optional(v.id("payReleaseBatches")),
    totalCents: v.optional(v.number()),
    at: v.number(),
  })
    .index("by_autopay_due", ["autopayId", "dueAt"])
    .index("by_company_due", ["companyId", "dueOn"]),

  /**
   * Company-funded ACH, one row per company: which funding check or transfer is happening now. One at a time, so two
   * runs can never spend the same balance and every balance is read after the transfer before it was answered. A
   * worker that dies loses the lane when `until` passes; `token` stops it acting if it comes back late.
   */
  achLanes: defineTable({
    companyId: v.id("companies"),
    work: v.union(v.string(), v.null()),
    token: v.number(),
    until: v.number(),
  }).index("by_company", ["companyId"]),

  /** The last answer about the company's own Stripe balance. "unavailable" keeps no figure: a balance is never guessed. */
  achBalances: defineTable({
    companyId: v.id("companies"),
    mode: v.union(v.literal("test"), v.literal("live")),
    account: v.string(),
    status: v.union(v.literal("ok"), v.literal("unavailable")),
    availableCents: v.optional(v.number()),
    inboundPendingCents: v.optional(v.number()),
    outboundPendingCents: v.optional(v.number()),
    problem: v.optional(v.string()),
    checkedAt: v.number(),
  }).index("by_company", ["companyId"]),

  /**
   * What Stripe says about paying each contractor by ACH, for the exact recipient, bank method and pay preference it was
   * asked about. A different one of any of these needs a new answer. Only the bank account's last four digits are kept.
   */
  achEnrollments: defineTable({
    companyId: v.id("companies"),
    cleanerId: v.id("cleaners"),
    binding: v.string(),
    status: v.union(v.literal("verified"), v.literal("blocked"), v.literal("unavailable")),
    code: v.optional(v.string()),
    last4: v.optional(v.string()),
    checkedAt: v.number(),
  }).index("by_company_cleaner", ["companyId", "cleanerId"]),

  /**
   * The company bank contractor pay is charged to, authorized by an Owner on Stripe's own page (convex/connectPay.ts).
   * Opaque Stripe IDs, the bank's name and its last four digits. Never an account or routing number.
   */
  connectBanks: defineTable({
    companyId: v.id("companies"),
    mode: v.union(v.literal("test"), v.literal("live")),
    customer: v.optional(v.string()),
    /** choosing: Stripe's page was opened. ready: can be charged for a run an Owner approves. stopped: it can't, and `problem` says why. */
    status: v.union(v.literal("choosing"), v.literal("ready"), v.literal("stopped")),
    problem: v.optional(v.string()),
    /** Contractors were paid from a charge the bank later took back. Nothing new runs until an operator records it settled. */
    owedCents: v.optional(v.number()),
    /** What Stripe charged for this company's refused charges, and for a month no run had paid for, added to its next run. Set aside while a run carries it. */
    feesDueCents: v.optional(v.number()),
    bank: v.optional(v.object({ id: v.string(), mandate: v.string(), last4: v.string(), name: v.string(), addedBy: v.id("members"), addedAt: v.number() })),
    page: v.optional(v.object({ session: v.optional(v.string()), url: v.optional(v.string()), expiresAt: v.optional(v.number()), openedBy: v.id("members") })),
    attempt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId"])
    .index("by_owed", ["owedCents"]),

  /**
   * A company's own Stripe account, that its contractors are paid from (convex/ownStripe.ts). One row per company. The
   * restricted key is sealed the moment it arrives and bound to this company and account; only a server action opens it.
   */
  companyStripes: defineTable({
    companyId: v.id("companies"),
    mode: v.union(v.literal("test"), v.literal("live")),
    /** Which Stripe account the key belongs to, without "acct_". */
    account: v.string(),
    sealedKey: v.string(),
    /** The key's last four characters, to tell it apart in Stripe. */
    hint: v.string(),
    /** checking: Stripe is being asked. ready: it can be used. stopped: it can't, and `problem` says why. */
    status: v.union(v.literal("checking"), v.literal("ready"), v.literal("stopped")),
    problem: v.optional(v.string()),
    /** What could be paid out when Stripe was last asked. */
    availableCents: v.optional(v.number()),
    checkedAt: v.optional(v.number()),
    /** A later key or check makes an earlier check's answer worthless. */
    attempt: v.number(),
    connectedBy: v.id("members"),
    connectedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company", ["companyId"])
    .index("by_account", ["account"])
    .index("by_status_updated", ["status", "updatedAt"]),

  /** A contractor's own Stripe payout account for one company. Stripe holds who they are, their bank and their tax details. */
  connectPayees: defineTable({
    companyId: v.id("companies"),
    cleanerId: v.id("cleaners"),
    mode: v.union(v.literal("test"), v.literal("live")),
    /** The company's own Stripe account it was made in. Absent: Selestial's. It can be paid only from there. */
    home: v.optional(v.string()),
    account: v.optional(v.string()),
    status: v.union(v.literal("started"), v.literal("ready"), v.literal("blocked")),
    code: v.optional(v.string()),
    last4: v.optional(v.string()),
    page: v.optional(v.object({ url: v.string(), expiresAt: v.number() })),
    /** The months ("2027-03") whose $2 this company has been charged for them, by which run, and whether they were really paid in it. */
    months: v.optional(v.array(v.object({ month: v.string(), batchId: v.id("payReleaseBatches"), paid: v.boolean() }))),
    askedAt: v.number(),
    checkedAt: v.optional(v.number()),
  })
    .index("by_company_cleaner", ["companyId", "cleanerId"])
    .index("by_account", ["account"]),

  /** When the Owner wants to be reminded to review and pay the team. A reminder never submits anything. */
  payReleaseSettings: defineTable({
    companyId: v.id("companies"),
    cadence: v.union(v.literal("manual"), v.literal("once"), v.literal("weekly"), v.literal("biweekly")),
    /** For once: the day. For weekly and biweekly: the first review day, which fixes the weekday and the fortnight. */
    startOn: v.optional(v.string()),
    /** Local time of day, "HH:MM". */
    time: v.string(),
    /** The last review day a reminder was opened for, so it is opened once. */
    remindedFor: v.optional(v.string()),
    updatedBy: v.id("members"),
    updatedAt: v.number(),
  }).index("by_company", ["companyId"]),

  /** A reminder to review team pay, shown in Team Pay until the Owner reviews or dismisses it. */
  payReleaseReminders: defineTable({
    companyId: v.id("companies"),
    reviewOn: v.string(),
    period: v.object({ from: v.string(), to: v.string() }),
    status: v.union(v.literal("open"), v.literal("done")),
    createdAt: v.number(),
    doneAt: v.optional(v.number()),
  }).index("by_company_status", ["companyId", "status"]),

  /** Provider notifications already applied, by their own id, so a repeated one changes nothing. */
  payProviderEvents: defineTable({
    companyId: v.id("companies"),
    eventId: v.string(),
    operationKey: v.string(),
    type: v.string(),
    receivedAt: v.number(),
  })
    .index("by_event", ["eventId"])
    .index("by_company", ["companyId"]),

  /**
   * The deterministic test payout provider: what it was asked to send, keyed by the operation key (its
   * idempotency key, kept forever, so a lookup after any delay finds it), and per-recipient scenarios for tests.
   * No money exists here.
   */
  testPayouts: defineTable({
    companyId: v.id("companies"),
    operationKey: v.string(),
    cleanerId: v.id("cleaners"),
    amountCents: v.number(),
    ref: v.string(),
    state: payoutStateValidator,
    createdAt: v.number(),
  })
    .index("by_key", ["operationKey"])
    .index("by_company", ["companyId"]),
  testPayoutScenarios: defineTable({
    companyId: v.id("companies"),
    cleanerId: v.id("cleaners"),
    scenario: v.union(v.literal("succeed"), v.literal("reject"), v.literal("timeout"), v.literal("lost")),
  }).index("by_company_cleaner", ["companyId", "cleanerId"]),

  /**
   * A tip for a job's cleaners: added by the customer on the pay page (counted once the card payment is
   * received) or recorded by the Owner. All of it is the cleaners', split evenly across the crew.
   */
  tips: defineTable({
    companyId: v.id("companies"),
    jobId: v.id("jobs"),
    invoiceId: v.optional(v.id("invoices")),
    paymentId: v.optional(v.id("payments")),
    amountCents: v.number(),
    source: v.union(v.literal("pay_page"), v.literal("recorded")),
    status: v.union(v.literal("pending"), v.literal("received"), v.literal("refunded")),
    allocations: v.array(v.object({ cleanerId: v.id("cleaners"), cents: v.number() })),
    note: v.optional(v.string()),
    recordedBy: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_job", ["companyId", "jobId"])
    .index("by_company_payment", ["companyId", "paymentId"]),

  /**
   * A cleaner's private link to their own earnings statement. The token is the public id plus a
   * signature; it is never stored. Issuing a new link revokes the old one.
   */
  statementLinks: defineTable({
    companyId: v.id("companies"),
    cleanerId: v.id("cleaners"),
    publicId: v.string(),
    issuedBy: v.id("members"),
    issuedAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_publicId", ["publicId"])
    .index("by_company_cleaner", ["companyId", "cleanerId", "issuedAt"]),

  /**
   * An amount the customer no longer owes on an issued invoice, with the reason. No money moves. A
   * credit given by mistake is reversed with a reason, never removed.
   */
  /**
   * The company's expenses. Amounts are what was paid, tax included, in whole cents. A field Selestial read
   * from a receipt is only a suggestion until the Owner records the expense or one of their rules files it.
   */
  expenses: defineTable({
    companyId: v.id("companies"),
    status: expenseStatusValidator,
    source: expenseSourceValidator,
    vendor: v.optional(v.string()),
    /** The vendor in a form that matches across spellings ("home depot"), for rules, history and duplicates. */
    vendorKey: v.optional(v.string()),
    /** The calendar day it was paid, on the company's clock. Absent until known. */
    spentOn: v.optional(v.string()),
    /** What was paid, tax included. Absent until known; never guessed as zero. */
    amountCents: v.optional(v.number()),
    /** Sales tax shown on the receipt, when there is one. */
    taxCents: v.optional(v.number()),
    description: v.optional(v.string()),
    categoryId: v.optional(v.string()),
    /** Who chose the category: a person, or one of the Owner's rules. */
    categoryBy: v.optional(v.union(v.literal("person"), v.literal("rule"))),
    /** Selestial's suggestion, kept apart until a person accepts it or a rule covers it. */
    suggestion: v.optional(v.object({ categoryId: v.string(), why: v.string(), from: v.union(v.literal("history"), v.literal("receipt")) })),
    link: v.optional(expenseLinkValidator),
    /** The linked visit, kept beside `link` so a visit's costs can be found by index. */
    jobId: v.optional(v.id("jobs")),
    jobSuggestion: v.optional(v.object({ jobId: v.id("jobs"), why: v.string() })),
    paidWith: v.optional(paidWithValidator),
    /** "Card ending 4242", "Chase checking". Plain words only. */
    paidWithNote: v.optional(v.string()),
    /** For an expense paid personally: when the business paid the Owner back. */
    repaid: v.optional(v.object({ on: v.string(), at: v.number(), by: v.id("members") })),
    receiptId: v.optional(v.id("expenseReceipts")),
    importId: v.optional(v.id("expenseImports")),
    /** One statement row's identity, so importing the same file twice adds nothing twice. */
    importKey: v.optional(v.string()),
    /** The statement row this expense was matched to, as the bank wrote it. */
    statementLine: v.optional(v.object({ description: v.string(), amountCents: v.number(), on: v.string(), importId: v.id("expenseImports") })),
    /** Fields from the receipt that couldn't be read clearly. The Owner checks these before recording. */
    unclear: v.optional(v.array(v.string())),
    /** A recorded expense this one may repeat, and whether the Owner said it isn't a repeat. */
    duplicateOf: v.optional(v.id("expenses")),
    duplicateCleared: v.optional(v.boolean()),
    /** The Owner's rule that filed it, when one did. */
    ruleId: v.optional(v.id("expenseRules")),
    recordedAt: v.optional(v.number()),
    recordedBy: v.optional(v.union(v.object({ kind: v.literal("member"), memberId: v.id("members") }), v.object({ kind: v.literal("rule"), ruleId: v.id("expenseRules") }))),
    voided: v.optional(v.object({ at: v.number(), by: v.id("members"), reason: v.string() })),
    /** A browser's key for one "add", so a repeated click adds once. */
    clientKey: v.optional(v.string()),
    revision: v.number(),
    createdBy: v.optional(v.id("members")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_status_spent", ["companyId", "status", "spentOn"])
    .index("by_company_spent", ["companyId", "spentOn"])
    .index("by_company_amount", ["companyId", "amountCents"])
    .index("by_company_vendor", ["companyId", "vendorKey"])
    .index("by_company_job", ["companyId", "jobId"])
    .index("by_company_import_key", ["companyId", "importKey"])
    .index("by_company_receipt", ["companyId", "receiptId"])
    .index("by_company_clientKey", ["companyId", "clientKey"]),

  /**
   * A receipt file: a photo or PDF the Owner uploaded. Selestial reads it once and keeps what it read
   * beside the file; the expense holds what the Owner accepted. The file is never changed.
   */
  expenseReceipts: defineTable({
    companyId: v.id("companies"),
    storageId: v.id("_storage"),
    name: v.string(),
    contentType: v.string(),
    size: v.number(),
    /** The file's fingerprint, so the same receipt uploaded twice is noticed. */
    sha256: v.optional(v.string()),
    source: v.union(v.literal("upload"), v.literal("gmail"), v.literal("cleaner")),
    uploadedBy: v.optional(v.id("members")),
    reading: v.object({
      state: v.union(v.literal("pending"), v.literal("read"), v.literal("failed"), v.literal("not_available"), v.literal("not_a_receipt")),
      note: v.optional(v.string()),
      at: v.optional(v.number()),
      fields: v.optional(
        v.object({
          vendor: readText,
          date: readText,
          totalCents: readNumber,
          taxCents: readNumber,
          paidWith: readText,
          items: v.optional(v.string()),
          categoryName: v.optional(v.string()),
          categoryWhy: v.optional(v.string()),
        }),
      ),
    }),
    expenseId: v.optional(v.id("expenses")),
    createdAt: v.number(),
  })
    .index("by_company_sha", ["companyId", "sha256"])
    .index("by_reading", ["reading.state", "createdAt"])
    .index("by_storage", ["storageId"]),

  /**
   * The Owner's own filing rules: "anything from Home Depot is Supplies". A rule that auto-files records a
   * matching expense only when its vendor, date and amount were read clearly and it isn't a possible repeat;
   * otherwise the rule's category is shown as a suggestion.
   */
  expenseRules: defineTable({
    companyId: v.id("companies"),
    /** Matched against the vendor's normalized name: "home depot" matches "The Home Depot #4521". */
    vendorContains: v.string(),
    categoryId: v.string(),
    paidWith: v.optional(paidWithValidator),
    autoFile: v.boolean(),
    active: v.boolean(),
    matches: v.number(),
    lastMatchedAt: v.optional(v.number()),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_company", ["companyId"]),

  /** One bank or card statement brought in from a CSV file. The rows become expenses or match existing ones. */
  expenseImports: defineTable({
    companyId: v.id("companies"),
    name: v.string(),
    paidWith: paidWithValidator,
    paidWithNote: v.optional(v.string()),
    rows: v.number(),
    added: v.number(),
    matched: v.number(),
    skipped: v.number(),
    clientKey: v.string(),
    createdBy: v.id("members"),
    createdAt: v.number(),
  })
    .index("by_company_created", ["companyId", "createdAt"])
    .index("by_company_clientKey", ["companyId", "clientKey"]),

  invoiceCredits: defineTable({
    companyId: v.id("companies"),
    invoiceId: v.id("invoices"),
    customerId: v.id("customers"),
    amountCents: v.number(),
    reason: v.string(),
    /** The refund this credit came with, when it did. */
    refundId: v.optional(v.id("refunds")),
    /** The customer's own credit, used on an online booking. No member added it. */
    customerCredit: v.optional(v.boolean()),
    by: v.optional(v.id("members")),
    at: v.number(),
    reversed: v.optional(v.object({ at: v.number(), by: v.id("members"), reason: v.string() })),
  })
    .index("by_company_invoice", ["companyId", "invoiceId"])
    .index("by_company_customer", ["companyId", "customerId", "at"]),
};
