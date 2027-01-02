/**
 * Stripe's REST API, called directly for Finance (Stripe Connect, https://docs.stripe.com/connect/saas).
 *
 * How the money flows: each cleaning company has its own Stripe account, connected to Selestial's
 * platform. Customer payments are direct charges on the company's account (the Stripe-Account header),
 * so the money lands there, the company pays Stripe's fees and handles its own disputes, and Selestial
 * never holds funds or takes a fee. Accounts are created with the full Stripe Dashboard and Stripe as
 * the party responsible for fees and losses, and onboarded through Stripe-hosted onboarding links.
 *
 * Every call keeps the HTTP status and classifies it, like convex/lib/billing/autumn.ts:
 *   ok          2xx: Stripe answered.
 *   refused     4xx: Stripe said no, with its reason. Nothing happened.
 *   unavailable 5xx, 429, timeout or network failure. For a write this is UNCERTAIN: it may have
 *               happened. The caller marks the record "checking" and asks again with the SAME
 *               Idempotency-Key, which Stripe answers with the original result for 24 hours, or looks
 *               the object up. A write is never retried under a new key.
 *               `asked`: Stripe answered 409, or that the key was already used with other words (the customer's
 *               email or the company's name changed between two tries). It has this request from an earlier try,
 *               done or still being done, so it is never a refusal: the object is looked up by its own mark.
 *
 * Settings on the Convex deployment: STRIPE_SECRET_KEY (sk_test_… or sk_live_…, or a restricted rk_
 * key), STRIPE_PUBLISHABLE_KEY (pk_…, for the pay page) and STRIPE_CONNECT_WEBHOOK_SECRET (whsec_… of
 * the Connect webhook pointed at https://<deployment>.convex.site/webhooks/stripe). Unset: card
 * payments are unavailable and Finance says so; recording payments by hand keeps working.
 */
import { isNonProduction } from "../environment";

const BASE = "https://api.stripe.com";
const TIMEOUT_MS = 15_000;

export type StripeConfig = { secretKey: string; publishableKey: string | null; livemode: boolean };

export function stripeConfig(): StripeConfig | null {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  const test = /^(sk|rk)_test_/.test(secretKey);
  const live = /^(sk|rk)_live_/.test(secretKey);
  if (!test && !live) return null;
  // A backend that is not production never uses a live key, so nothing it does can charge a real card.
  if (live && isNonProduction()) return null;
  const publishable = process.env.STRIPE_PUBLISHABLE_KEY?.trim() ?? "";
  const pkOk = live ? publishable.startsWith("pk_live_") : publishable.startsWith("pk_test_");
  return { secretKey, publishableKey: pkOk ? publishable : null, livemode: live };
}

/**
 * The Stripe account a key was made in: current keys carry it after "5", as acct_ does. Null for an older key without it.
 * Two keys of one mode from two accounts look fine apart, and Stripe then refuses to draw the card form.
 */
export function accountInStripeKey(key: string): string | null {
  const found = /^(?:sk|rk|pk)_(?:test|live)_5([A-Za-z0-9]{16})[A-Za-z0-9]{20,}$/.exec(key.trim());
  return found ? found[1] : null;
}

let transport: typeof fetch | null = null;
/** Where requests go. Tests point this at a stand-in for Stripe; nothing else changes it. */
export function setStripeTransportForTests(next: typeof fetch | null): void {
  transport = next;
}

export type Answer<T> =
  | { kind: "ok"; data: T }
  | { kind: "refused"; status: number; code: string | null; message: string; /** On a declined card: the bank's reason, the network's advice, and the payment Stripe made for it. */ declineCode?: string; adviceCode?: string; intentId?: string }
  /** `asked`: Stripe has this request from an earlier try, so it is never a refusal. */
  | { kind: "unavailable"; status: number | null; message: string; asked?: true };

type Params = Record<string, unknown>;

/** Stripe's form encoding: nested objects as a[b][c]=v, arrays as a[0]=v. */
export function formEncode(params: Params, prefix = ""): string[] {
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (item !== null && typeof item === "object") pairs.push(...formEncode(item as Params, `${name}[${index}]`));
        else pairs.push(`${encodeURIComponent(`${name}[${index}]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (typeof value === "object") {
      pairs.push(...formEncode(value as Params, name));
    } else {
      pairs.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`);
    }
  }
  return pairs;
}

async function call<T>(method: "GET" | "POST" | "DELETE", path: string, params: Params, options: { account?: string; idempotencyKey?: string } = {}): Promise<Answer<T>> {
  const config = stripeConfig();
  if (!config) return { kind: "unavailable", status: null, message: "Card payments aren’t set up for Selestial yet." };
  const body = formEncode(params).join("&");
  const url = method !== "POST" && body ? `${BASE}${path}?${body}` : `${BASE}${path}`;
  let response: Response;
  try {
    response = await (transport ?? fetch)(url, {
      method,
      headers: {
        Authorization: `Bearer ${config.secretKey}`,
        ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        ...(options.account ? { "Stripe-Account": options.account } : {}),
        ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
      },
      body: method === "POST" ? body : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: "unavailable", status: null, message: "Stripe could not be reached." };
  }
  if (response.status >= 200 && response.status < 300) {
    try {
      return { kind: "ok", data: (await response.json()) as T };
    } catch {
      return { kind: "unavailable", status: response.status, message: "Stripe’s answer could not be read." };
    }
  }
  if (response.status === 429 || response.status >= 500) return { kind: "unavailable", status: response.status, message: "Stripe is busy or having a problem." };
  let code: string | null = null;
  let message = "Stripe declined the request.";
  const more: { declineCode?: string; adviceCode?: string; intentId?: string } = {};
  let asked = response.status === 409;
  try {
    const parsed = (await response.json()) as { error?: { type?: unknown; code?: unknown; message?: unknown; decline_code?: unknown; advice_code?: unknown; payment_intent?: { id?: unknown } } };
    if (parsed.error?.type === "idempotency_error") asked = true;
    if (typeof parsed.error?.code === "string") code = parsed.error.code.slice(0, 80);
    if (typeof parsed.error?.message === "string") message = parsed.error.message.slice(0, 300);
    if (typeof parsed.error?.decline_code === "string") more.declineCode = parsed.error.decline_code.slice(0, 80);
    if (typeof parsed.error?.advice_code === "string") more.adviceCode = parsed.error.advice_code.slice(0, 80);
    if (typeof parsed.error?.payment_intent?.id === "string") more.intentId = parsed.error.payment_intent.id.slice(0, 100);
  } catch {
    // Keep the plain words.
  }
  if (asked) return { kind: "unavailable", status: response.status, message: "Stripe already has this request from an earlier try.", asked };
  return { kind: "refused", status: response.status, code, message, ...more };
}

/**
 * A customer on Selestial's own Stripe account (the one Autumn charges plans through), read to find which
 * company an unpaid plan invoice belongs to. Only its id and metadata are used.
 */
export function getPlatformCustomer(customerId: string) {
  return call<{ id: string; metadata?: Record<string, string> | null; deleted?: boolean }>("GET", `/v1/customers/${encodeURIComponent(customerId)}`, {});
}

/**
 * An invoice on Selestial's own Stripe account, read to learn whether an unpaid plan invoice has since been
 * paid or voided (convex/billingLock.ts). Only its id, status and customer are used.
 */
export function getPlatformInvoice(invoiceId: string) {
  return call<RawPlatformInvoice>("GET", `/v1/invoices/${encodeURIComponent(invoiceId)}`, {});
}

/**
 * The invoice fields read back from Stripe. Acquisition reporting (convex/acquisition.ts) uses the amount
 * actually paid, its currency, the tax on it and Stripe's reason for the invoice. Field names differ between
 * Stripe API versions (`tax` became `total_taxes`, `subscription` moved under `parent`), so both are optional.
 */
export type RawPlatformInvoice = {
  id: string;
  status?: string | null;
  customer?: string | { id?: string } | null;
  billing_reason?: string | null;
  subscription?: string | { id?: string } | null;
  parent?: { subscription_details?: { subscription?: string | null; metadata?: Record<string, string> | null } | null } | null;
  amount_paid?: number | null;
  currency?: string | null;
  tax?: number | null;
  total_taxes?: { amount?: number | null }[] | null;
  livemode?: boolean;
  created?: number;
  status_transitions?: { paid_at?: number | null } | null;
  metadata?: Record<string, string> | null;
  subscription_details?: { metadata?: Record<string, string> | null } | null;
  lines?: { data?: { metadata?: Record<string, string> | null }[] } | null;
};

// ── Selestial's own subscriptions: retention discounts (docs/billing/05-cancellation.md) ─────────────

/**
 * A plan subscription on Selestial's own Stripe account, as the retention rules read it. Field names differ
 * between Stripe API versions (the period end moved onto items, `discount` became `discounts`), so both
 * spellings are kept optional and read by `subscriptionFacts` in convex/retention.ts.
 */
export type RawPlatformSubscription = {
  id: string;
  status: string;
  customer: string | { id: string };
  livemode?: boolean;
  currency?: string;
  cancel_at_period_end?: boolean;
  current_period_end?: number;
  billing_cycle_anchor?: number;
  trial_end?: number | null;
  schedule?: string | { id: string } | null;
  default_payment_method?: string | { id: string } | null;
  discount?: { id: string; coupon?: { id: string } } | null;
  discounts?: (string | { id: string; coupon?: { id: string } | null; source?: { coupon?: string | { id: string } | null } | null })[];
  items?: {
    data: {
      id: string;
      quantity?: number;
      current_period_end?: number;
      price?: { id: string; unit_amount?: number | null; currency?: string; product?: string | { id: string }; recurring?: { interval?: string; interval_count?: number; usage_type?: string } | null } | null;
    }[];
  };
};

/** Customers whose metadata carries this Autumn customer id, under any key Autumn is known to use. */
export function searchPlatformCustomers(autumnCustomerId: string) {
  const id = autumnCustomerId.replace(/'/g, "");
  return call<{ data: { id: string; metadata?: Record<string, string> | null; deleted?: boolean }[] }>("GET", "/v1/customers/search", {
    query: `metadata['autumn_customer_id']:'${id}' OR metadata['autumn_id']:'${id}' OR metadata['customer_id']:'${id}'`,
    limit: 5,
  });
}

/**
 * A customer on Selestial's own Stripe account with its default payment method filled in, to show the card
 * plans and fees are charged to (lib/billing/card.ts). Only the metadata and the card's brand, last four
 * digits and expiry are ever read from it.
 */
export function getPlatformCustomerCard(customerId: string) {
  return call<{ id: string; metadata?: Record<string, string> | null; deleted?: boolean; invoice_settings?: { default_payment_method?: unknown } | null }>("GET", `/v1/customers/${encodeURIComponent(customerId)}`, { expand: ["invoice_settings.default_payment_method"] });
}

/**
 * The customer's saved payment methods of every type, newest first, for when no default is set. Every type, not only
 * `card`: Stripe Checkout (Autumn's hosted page) often saves a Stripe Link or bank payment method instead of a card.
 */
export function listPlatformCards(customerId: string) {
  return call<{ data: unknown[] }>("GET", `/v1/customers/${encodeURIComponent(customerId)}/payment_methods`, { limit: 10 });
}

/** The customer's subscriptions with their own default card filled in, for a card set on the subscription only. */
export function listPlatformSubscriptionCards(customerId: string) {
  return call<{ data: { id: string; status: string; default_payment_method?: unknown }[] }>("GET", "/v1/subscriptions", { customer: customerId, status: "all", limit: 10, expand: ["data.default_payment_method"] });
}

export type CardFacts = { brand: string; last4: string; expMonth: number; expYear: number };

/**
 * The four card facts from a payment method (or an older card source), and nothing else from it. Anything
 * that isn't a card, or doesn't look like one, is null.
 */
export function cardFactsOf(method: unknown): CardFacts | null {
  if (!method || typeof method !== "object") return null;
  const row = method as { type?: unknown; object?: unknown; card?: unknown };
  const card = (row.type === "card" ? row.card : row.object === "card" ? row : null) as { brand?: unknown; last4?: unknown; exp_month?: unknown; exp_year?: unknown } | null;
  if (!card || typeof card !== "object") return null;
  const brand = typeof card.brand === "string" ? card.brand.trim().toLowerCase().slice(0, 30) : "";
  const last4 = typeof card.last4 === "string" ? card.last4 : "";
  const expMonth = Number(card.exp_month);
  const expYear = Number(card.exp_year);
  if (!/^\d{4}$/.test(last4) || !Number.isInteger(expMonth) || expMonth < 1 || expMonth > 12 || !Number.isInteger(expYear) || expYear < 2000 || expYear > 2200) return null;
  return { brand: brand || "card", last4, expMonth, expYear };
}

/** Stripe Link and bank debits don't expire like a card; they are stored with this far-off expiry. */
export const NO_EXPIRY = { expMonth: 12, expYear: 2199 } as const;

/**
 * What can be shown of any payment method Stripe can charge for the plan: a card (above), a Stripe Link wallet, or a
 * US bank account. Still only a brand, last four digits (none for Link) and an expiry; nothing else is read.
 */
export function paymentMethodFactsOf(method: unknown): CardFacts | null {
  const card = cardFactsOf(method);
  if (card) return card;
  if (!method || typeof method !== "object") return null;
  const row = method as { type?: unknown; us_bank_account?: { last4?: unknown } | null; sepa_debit?: { last4?: unknown } | null };
  if (row.type === "link") return { brand: "link", last4: "", ...NO_EXPIRY };
  const bank = row.type === "us_bank_account" ? row.us_bank_account : row.type === "sepa_debit" ? row.sepa_debit : null;
  if (bank && typeof bank.last4 === "string" && /^\d{4}$/.test(bank.last4)) return { brand: "bank", last4: bank.last4, ...NO_EXPIRY };
  return null;
}

/** The first chargeable method in a list, preferring a card. */
export function bestPaymentMethodFacts(methods: unknown[]): CardFacts | null {
  return methods.map(cardFactsOf).find((row) => row) ?? methods.map(paymentMethodFactsOf).find((row) => row) ?? null;
}

// ── The card on file, changed in Selestial's own embedded form (convex/billingCardUpdate.ts) ───────

export type RawSetupIntent = {
  id: string;
  status: "requires_payment_method" | "requires_confirmation" | "requires_action" | "processing" | "canceled" | "succeeded";
  client_secret?: string | null;
  customer?: string | { id: string } | null;
  payment_method?: string | { id: string } | null;
  metadata?: Record<string, string> | null;
  last_setup_error?: { message?: string | null } | null;
};

/** The same on a company's account, with the card it saved filled in: only its brand and last four digits are read. */
export type RawConnectedSetup = Omit<RawSetupIntent, "payment_method"> & { livemode?: boolean; payment_method?: string | { id: string; card?: { brand?: string; last4?: string } | null } | null };

/**
 * A SetupIntent on Selestial's own account that saves a card to the company's Stripe customer for later
 * charges (plans, top-ups, texting fees). Its client secret goes to the Owner's browser, where Stripe's own
 * Payment Element collects the card with the publishable key: the card number never touches Selestial.
 */
export function createPlatformSetupIntent(input: { customerId: string; setupId: string; companyId: string }) {
  return call<RawSetupIntent>(
    "POST",
    "/v1/setup_intents",
    { customer: input.customerId, usage: "off_session", payment_method_types: ["card"], metadata: { selestial_card_setup: input.setupId, selestial_company: input.companyId } },
    { idempotencyKey: `card-setup:${input.setupId}` },
  );
}

/**
 * Stripe's customer billing portal for a customer on Selestial's own account: cards, billing details, invoices and
 * receipts, under Selestial's portal settings and branding in Stripe. `configuration` is a portal configuration made in
 * Stripe's dashboard; without one, Stripe's default for the mode is used.
 */
export function createPlatformPortalSession(input: { customerId: string; returnUrl: string; configuration?: string | null }) {
  return call<{ id: string; url: string; livemode?: boolean }>("POST", "/v1/billing_portal/sessions", { customer: input.customerId, return_url: input.returnUrl, ...(input.configuration ? { configuration: input.configuration } : {}) });
}

export type RawCheckoutSession = {
  id: string;
  livemode?: boolean;
  status?: "open" | "complete" | "expired" | null;
  payment_status?: "paid" | "unpaid" | "no_payment_required" | null;
  customer?: string | { id: string } | null;
  expires_at?: number | null;
  invoice?: string | { id: string } | null;
};

/**
 * A Checkout Session on Selestial's own account, read only. Autumn creates it for a credit pack paid in Stripe's
 * embedded form (lib/billing/checkoutForm.ts); Selestial reads whether it completed, and never creates one.
 */
export function getPlatformCheckoutSession(sessionId: string) {
  return call<RawCheckoutSession>("GET", `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {});
}

export function getPlatformSetupIntent(setupIntentId: string) {
  return call<RawSetupIntent>("GET", `/v1/setup_intents/${encodeURIComponent(setupIntentId)}`, {});
}

/** Makes a saved card the one the customer's invoices are charged to. */
export function setPlatformDefaultCard(customerId: string, paymentMethodId: string) {
  return call<{ id: string }>("POST", `/v1/customers/${encodeURIComponent(customerId)}`, { invoice_settings: { default_payment_method: paymentMethodId } });
}

/** A subscription that names its own card would keep charging that one: it is moved to the new card too. */
export function setPlatformSubscriptionCard(subscriptionId: string, paymentMethodId: string) {
  return call<{ id: string }>("POST", `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, { default_payment_method: paymentMethodId });
}

/** Pays an unpaid plan invoice with the card just saved. Keyed so a retry is one payment. */
export function payPlatformInvoice(invoiceId: string, paymentMethodId: string, idempotencyKey: string) {
  return call<RawPlatformInvoice>("POST", `/v1/invoices/${encodeURIComponent(invoiceId)}/pay`, { payment_method: paymentMethodId }, { idempotencyKey });
}

export function listPlatformSubscriptions(customerId: string) {
  return call<{ data: RawPlatformSubscription[] }>("GET", "/v1/subscriptions", { customer: customerId, status: "all", limit: 20, expand: ["data.discounts"] });
}

export function getPlatformSubscription(subscriptionId: string) {
  return call<RawPlatformSubscription>("GET", `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, { expand: ["discounts"] });
}

/**
 * The coupon for one accepted offer: a percentage off the subscription's own base product only, once (one
 * payment) or repeating for `months`, redeemable once. Keyed by the offer's record, so it is made once.
 */
export function createRetentionCoupon(input: { offerRowId: string; companyId: string; percent: number; months: number; productId: string }) {
  return call<{ id: string; percent_off?: number; duration?: string; duration_in_months?: number | null; applies_to?: { products?: string[] } }>(
    "POST",
    "/v1/coupons",
    {
      percent_off: input.percent,
      duration: input.months === 1 ? "once" : "repeating",
      ...(input.months === 1 ? {} : { duration_in_months: input.months }),
      applies_to: { products: [input.productId] },
      max_redemptions: 1,
      name: `Selestial retention ${input.percent}%`,
      metadata: { selestial_retention_offer: input.offerRowId, selestial_company: input.companyId },
    },
    { idempotencyKey: `retention-coupon:${input.offerRowId}` },
  );
}

/**
 * Puts the coupon on the subscription. Only ever sent when the subscription has no discount at all, so the
 * list it sends replaces nothing. No proration and no invoice now: the discount starts with the next renewal.
 */
export function applyRetentionCoupon(input: { offerRowId: string; subscriptionId: string; couponId: string }) {
  return call<RawPlatformSubscription>(
    "POST",
    `/v1/subscriptions/${encodeURIComponent(input.subscriptionId)}`,
    { discounts: [{ coupon: input.couponId }], proration_behavior: "none", expand: ["discounts"], metadata: { selestial_retention_offer: input.offerRowId } },
    { idempotencyKey: `retention-apply:${input.offerRowId}` },
  );
}

// ── The objects Selestial reads, reduced to the fields it uses ────────────────────────────────────

export type RawAccount = {
  id: string;
  charges_enabled?: boolean;
  payouts_enabled?: boolean;
  details_submitted?: boolean;
  business_profile?: { name?: string | null } | null;
  settings?: { dashboard?: { display_name?: string | null } } | null;
  requirements?: { currently_due?: string[] | null; past_due?: string[] | null; disabled_reason?: string | null } | null;
  country?: string | null;
  /** Who controls it: `application` is the platform that opened it, `account` is the business itself. */
  controller?: { type?: string | null; is_controller?: boolean | null } | null;
};

export type RawPaymentIntent = {
  customer?: string | { id: string } | null;
  payment_method?: string | { id: string } | null;
  id: string;
  status: "requires_payment_method" | "requires_confirmation" | "requires_action" | "processing" | "requires_capture" | "canceled" | "succeeded";
  amount: number;
  amount_received?: number;
  /** Seconds. */
  created?: number;
  /** On a manual capture: what can still be taken. */
  amount_capturable?: number;
  currency?: string;
  capture_method?: string;
  client_secret?: string | null;
  livemode?: boolean;
  metadata?: Record<string, string>;
  last_payment_error?: { message?: string | null; decline_code?: string | null; code?: string | null } | null;
  latest_charge?:
    | string
    | {
        id: string;
        balance_transaction?: string | { fee?: number } | null;
        payment_method_details?: { type?: string; card?: { brand?: string; last4?: string; /** Seconds. Until when a hold can be captured. */ capture_before?: number | null } | null; us_bank_account?: { bank_name?: string | null; last4?: string | null } | null } | null;
        disputed?: boolean;
        amount_refunded?: number | null;
      }
    | null;
};

export type RawRefund = { id: string; status: "pending" | "requires_action" | "succeeded" | "failed" | "canceled"; amount: number; failure_reason?: string | null; metadata?: Record<string, string> | null };

// ── Calls ──────────────────────────────────────────────────────────────────────────────────────────

export function createAccount(input: { companyId: string; email: string; businessName: string; attempt: number }) {
  return call<RawAccount>(
    "POST",
    "/v1/accounts",
    {
      country: "US",
      email: input.email || undefined,
      business_profile: { name: input.businessName, mcc: "7349", product_description: "Residential and commercial cleaning services" },
      controller: { stripe_dashboard: { type: "full" }, fees: { payer: "account" }, losses: { payments: "stripe" }, requirement_collection: "stripe" },
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      metadata: { selestial_company: input.companyId },
    },
    { idempotencyKey: `selestial-account-${input.companyId}-${input.attempt}` },
  );
}

export function createAccountLink(input: { accountId: string; refreshUrl: string; returnUrl: string }) {
  return call<{ url: string; expires_at: number }>("POST", "/v1/account_links", {
    account: input.accountId,
    refresh_url: input.refreshUrl,
    return_url: input.returnUrl,
    type: "account_onboarding",
    collection_options: { fields: "eventually_due" },
  });
}

// ── A company signing in with the Stripe account it already has (convex/stripeSignIn.ts) ──────────────

/** Where Stripe sends the Owner back. Registered with Stripe under Connect, Onboarding options, OAuth. */
export const STRIPE_CALLBACK_PATH = "/oauth/stripe/callback";
const SIGN_IN = "https://connect.stripe.com/oauth";

/** Selestial's Connect client ID in the key's own mode (STRIPE_CONNECT_CLIENT_ID). It is public. Null: signing in is off here. */
export function signInConfig(): (StripeConfig & { clientId: string; redirectUri: string }) | null {
  const config = stripeConfig();
  const clientId = process.env.STRIPE_CONNECT_CLIENT_ID?.trim() ?? "";
  const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "") ?? "";
  return config && /^ca_[A-Za-z0-9]{10,}$/.test(clientId) && /^https:\/\//.test(site) ? { ...config, clientId, redirectUri: `${site}${STRIPE_CALLBACK_PATH}` } : null;
}

/** No email is filled in: the one they use here may not be the one they use at Stripe, and a wrong one starts a second account. */
export function signInUrl(config: NonNullable<ReturnType<typeof signInConfig>>, input: { state: string; businessName: string }): string {
  const params = new URLSearchParams({ response_type: "code", client_id: config.clientId, scope: "read_write", redirect_uri: config.redirectUri, state: input.state, "stripe_user[country]": "US", "stripe_user[business_name]": input.businessName });
  return `${SIGN_IN}/authorize?${params.toString()}`;
}

/** Asks Stripe's sign-in service. Its answers hold tokens Selestial doesn't need, so only the fields named here ever leave this file. */
async function signIn(path: "token" | "deauthorize", params: Params, secretKey: string): Promise<Record<string, unknown> | null> {
  try {
    const response = await (transport ?? fetch)(`${SIGN_IN}/${path}`, { method: "POST", redirect: "error", headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/x-www-form-urlencoded" }, body: formEncode(params).join("&"), signal: AbortSignal.timeout(TIMEOUT_MS) });
    return response.ok ? ((await response.json()) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Turns the one-time code into the account that signed in. Asked once: Stripe ends the connection if a code is used twice. The
 * tokens in the answer are dropped, because every call names the account beside Selestial's own key.
 */
export async function signedInAccount(config: StripeConfig, code: string): Promise<string | null> {
  const answer = await signIn("token", { grant_type: "authorization_code", code }, config.secretKey);
  const id = answer?.stripe_user_id;
  return typeof id === "string" && /^acct_[A-Za-z0-9]+$/.test(id) && answer?.scope === "read_write" && answer.livemode === config.livemode ? id : null;
}

/** Ends Selestial's access to an account that signed in and isn't used. */
export async function endAccess(config: NonNullable<ReturnType<typeof signInConfig>>, accountId: string): Promise<boolean> {
  return (await signIn("deauthorize", { client_id: config.clientId, stripe_user_id: accountId }, config.secretKey)) !== null;
}

/**
 * A Selestial Partners payout account: Stripe Connect Express, US, transfers only. Stripe hosts identity, bank and
 * tax (W-9 / 1099) collection; Selestial stores only the account id and the readiness Stripe reports.
 */
export function createPartnerAccount(input: { partnerId: string; email: string; kind: "individual" | "business" }) {
  return call<RawAccount>(
    "POST",
    "/v1/accounts",
    {
      country: "US",
      email: input.email || undefined,
      business_type: input.kind === "business" ? "company" : "individual",
      controller: { stripe_dashboard: { type: "express" }, fees: { payer: "application" }, losses: { payments: "application" }, requirement_collection: "stripe" },
      capabilities: { transfers: { requested: true } },
      metadata: { selestial_partner: input.partnerId },
    },
    { idempotencyKey: `selestial-partner-account-${input.partnerId}` },
  );
}

/** One partner payout: a transfer from Selestial's balance to the partner's Express account, grouped by payout id. */
export function createTransfer(input: { payoutId: string; accountId: string; cents: number; idempotencyKey: string }) {
  return call<{ id: string; amount: number }>(
    "POST",
    "/v1/transfers",
    { amount: input.cents, currency: "usd", destination: input.accountId, transfer_group: input.payoutId, description: "Selestial Partners payout", metadata: { selestial_partner_payout: input.payoutId } },
    { idempotencyKey: input.idempotencyKey },
  );
}

/** Transfers already made for a payout: how a lost answer is reconciled before any retry. */
export function listTransfersByGroup(payoutId: string) {
  return call<{ data: { id: string; amount: number; reversed?: boolean }[] }>("GET", "/v1/transfers", { transfer_group: payoutId, limit: 3 });
}

const CHARGE_UNREAD = "Stripe could not say which invoice a charge paid.";

/**
 * The plan invoice a charge on Selestial's own account paid. Older API versions put it on the charge; newer ones
 * only link it through the invoice payment of the charge's payment intent. Null when neither names one. Stripe not
 * answering is thrown, never taken for "none": the webhook that asked then fails, and Stripe sends its event again.
 */
export async function invoiceOfCharge(chargeId: string, paymentIntentId?: string): Promise<string | null> {
  const charge = await call<{ id: string; invoice?: string | { id?: string } | null; payment_intent?: string | null }>("GET", `/v1/charges/${encodeURIComponent(chargeId)}`, {});
  if (charge.kind === "unavailable") throw new Error(CHARGE_UNREAD);
  if (charge.kind !== "ok") return null;
  const direct = typeof charge.data.invoice === "string" ? charge.data.invoice : (charge.data.invoice?.id ?? null);
  if (direct) return direct;
  const intent = paymentIntentId ?? charge.data.payment_intent ?? null;
  if (!intent) return null;
  const payments = await call<{ data: { invoice?: string | { id?: string } | null }[] }>("GET", "/v1/invoice_payments", { payment: { type: "payment_intent", payment_intent: intent }, limit: 1 });
  if (payments.kind === "unavailable") throw new Error(CHARGE_UNREAD);
  if (payments.kind !== "ok") return null;
  const row = payments.data.data[0]?.invoice;
  return typeof row === "string" ? row : (row?.id ?? null);
}

export function retrieveAccount(accountId: string) {
  return call<RawAccount>("GET", `/v1/accounts/${encodeURIComponent(accountId)}`, {});
}

export function createPaymentIntent(input: {
  accountId: string;
  paymentId: string;
  invoiceId: string;
  companyId: string;
  amountCents: number;
  description: string;
  receiptEmail?: string;
  /** The customer agreed to later charges: Stripe saves what they pay with to this customer on the company's account. */
  saveTo?: string;
}) {
  return call<RawPaymentIntent>(
    "POST",
    "/v1/payment_intents",
    {
      amount: input.amountCents,
      currency: "usd",
      // What is saved is held or charged later as a card, so only a card is taken then. A bank's loan or a wallet's balance can't be.
      ...(input.saveTo ? { payment_method_types: ["card"], customer: input.saveTo, setup_future_usage: "off_session" } : { automatic_payment_methods: { enabled: true } }),
      description: input.description,
      receipt_email: input.receiptEmail,
      metadata: { selestial_payment: input.paymentId, selestial_invoice: input.invoiceId, selestial_company: input.companyId },
    },
    // The same key on every try for this payment: Stripe answers a repeat with the first result.
    { account: input.accountId, idempotencyKey: `selestial-payment-${input.paymentId}` },
  );
}

/** A customer on the company's own Stripe account, to keep the card one customer agreed to have charged later. */
export function createConnectedCustomer(input: { accountId: string; authorizationId: string; companyId: string; name: string; email?: string }) {
  return call<{ id: string }>(
    "POST",
    "/v1/customers",
    { name: input.name, email: input.email, metadata: { selestial_authorization: input.authorizationId, selestial_company: input.companyId } },
    { account: input.accountId, idempotencyKey: `selestial-customer-${input.authorizationId}` },
  );
}

/**
 * Charges a saved card with nobody at the page (Stripe's off-session payment). A bank that wants the cardholder refuses
 * it instead of asking. The payment's own request key goes with every try, so a lost answer is never a second charge.
 */
export function chargeSavedCard(input: { accountId: string; paymentId: string; invoiceId: string; companyId: string; amountCents: number; description: string; receiptEmail?: string; customerId: string; paymentMethodId: string }) {
  return call<RawPaymentIntent>(
    "POST",
    "/v1/payment_intents",
    {
      amount: input.amountCents,
      currency: "usd",
      customer: input.customerId,
      payment_method: input.paymentMethodId,
      off_session: "true",
      confirm: "true",
      description: input.description,
      receipt_email: input.receiptEmail,
      metadata: { selestial_payment: input.paymentId, selestial_invoice: input.invoiceId, selestial_company: input.companyId, selestial_automatic: "true" },
      expand: ["latest_charge.balance_transaction"],
    },
    { account: input.accountId, idempotencyKey: `selestial-payment-${input.paymentId}` },
  );
}

export function retrievePaymentIntent(accountId: string, paymentIntentId: string) {
  return call<RawPaymentIntent>("GET", `/v1/payment_intents/${encodeURIComponent(paymentIntentId)}`, { expand: ["latest_charge.balance_transaction"] }, { account: accountId });
}

// ── Payment Protection: a hold on the customer's card (convex/lib/finance/holds.ts) ──────────────────────────────

/** What Selestial's own records are called on a hold at Stripe, so a lost answer can be found again. */
type HoldTags = { operationId: string; holdId: string; companyId: string; invoiceId: string };
const holdTags = (tags: HoldTags) => ({ selestial_hold_operation: tags.operationId, selestial_hold: tags.holdId, selestial_company: tags.companyId, selestial_invoice: tags.invoiceId });
const CHARGE_AND_FEE = ["latest_charge.balance_transaction"];

/**
 * Reserves an amount on a saved card without taking it (manual capture). Nobody is at the page unless `onSession`, where the
 * customer then confirms it themselves with the client secret, and may use another card. No `receipt_email`: Selestial sends
 * the one receipt when the money is collected.
 */
export function placeHold(input: { accountId: string; requestKey: string; amountCents: number; customerId: string; paymentMethodId?: string; description: string; tags: HoldTags; onSession?: boolean }) {
  return call<RawPaymentIntent>(
    "POST",
    "/v1/payment_intents",
    {
      amount: input.amountCents,
      currency: "usd",
      customer: input.customerId,
      payment_method_types: ["card"],
      capture_method: "manual",
      ...(input.onSession ? { setup_future_usage: "off_session" } : { payment_method: input.paymentMethodId, off_session: "true", confirm: "true" }),
      description: input.description,
      metadata: holdTags(input.tags),
      expand: CHARGE_AND_FEE,
    },
    { account: input.accountId, idempotencyKey: input.requestKey },
  );
}

/** Takes some or all of what is held, once. Stripe lets the rest go. */
export function captureHold(input: { accountId: string; intentId: string; amountCents: number; requestKey: string }) {
  return call<RawPaymentIntent>("POST", `/v1/payment_intents/${encodeURIComponent(input.intentId)}/capture`, { amount_to_capture: input.amountCents, expand: CHARGE_AND_FEE }, { account: input.accountId, idempotencyKey: input.requestKey });
}

export function releaseHold(input: { accountId: string; intentId: string; requestKey: string }) {
  return call<RawPaymentIntent>("POST", `/v1/payment_intents/${encodeURIComponent(input.intentId)}/cancel`, { cancellation_reason: "requested_by_customer", expand: CHARGE_AND_FEE }, { account: input.accountId, idempotencyKey: input.requestKey });
}

/**
 * The holds made for one saved customer, newest first, to find one whose creation answer was lost after Stripe stopped
 * replaying it. A list by customer is current at once; Stripe's search can lag.
 */
export function listHolds(accountId: string, customerId: string) {
  return call<{ data: RawPaymentIntent[] }>("GET", "/v1/payment_intents", { customer: customerId, limit: 100, expand: ["data.latest_charge"] }, { account: accountId });
}

/** A card form that saves a card for later holds, with nothing charged (Stripe's SetupIntent, on the company's account). */
export function createConnectedSetup(input: { accountId: string; formId: string; companyId: string; customerId: string }) {
  return call<RawSetupIntent>(
    "POST",
    "/v1/setup_intents",
    { customer: input.customerId, usage: "off_session", payment_method_types: ["card"], metadata: { selestial_card_form: input.formId, selestial_company: input.companyId } },
    { account: input.accountId, idempotencyKey: `selestial-card-form-${input.formId}` },
  );
}

export function retrieveConnectedSetup(accountId: string, setupIntentId: string) {
  return call<RawConnectedSetup>("GET", `/v1/setup_intents/${encodeURIComponent(setupIntentId)}`, { expand: ["payment_method"] }, { account: accountId });
}

export function cancelConnectedSetup(accountId: string, setupIntentId: string, formId: string) {
  return call<RawSetupIntent>("POST", `/v1/setup_intents/${encodeURIComponent(setupIntentId)}/cancel`, {}, { account: accountId, idempotencyKey: `selestial-card-form-cancel-${formId}` });
}

/** Stops a payment the customer never finished, so it cannot be completed later for an amount no longer owed. */
export function cancelPaymentIntent(accountId: string, paymentIntentId: string, paymentId: string) {
  return call<RawPaymentIntent>("POST", `/v1/payment_intents/${encodeURIComponent(paymentIntentId)}/cancel`, {}, { account: accountId, idempotencyKey: `selestial-cancel-${paymentId}` });
}

export function createRefund(input: { accountId: string; paymentIntentId: string; refundId: string; amountCents: number }) {
  return call<RawRefund>(
    "POST",
    "/v1/refunds",
    { payment_intent: input.paymentIntentId, amount: input.amountCents, metadata: { selestial_refund: input.refundId } },
    { account: input.accountId, idempotencyKey: `selestial-refund-${input.refundId}` },
  );
}

export function retrieveRefund(accountId: string, refundId: string) {
  return call<RawRefund>("GET", `/v1/refunds/${encodeURIComponent(refundId)}`, {}, { account: accountId });
}

/** The refunds on one payment, to find one whose creation answer was lost after Stripe stopped replaying it. */
export function listRefunds(accountId: string, paymentIntentId: string) {
  return call<{ data: RawRefund[] }>("GET", "/v1/refunds", { payment_intent: paymentIntentId, limit: 100 }, { account: accountId });
}

// ── Reading Stripe's objects into plain facts ────────────────────────────────────────────────────

const DISABLED_WORDS: Record<string, string> = {
  "requirements.past_due": "Stripe needs more information before payments can continue.",
  "requirements.pending_verification": "Stripe is checking the information you gave.",
  rejected: "Stripe closed this account.",
  under_review: "Stripe is reviewing this account.",
  listed: "Stripe is reviewing this account.",
  platform_paused: "Payments are paused for this account.",
};

export function accountFacts(account: RawAccount) {
  const due = new Set([...(account.requirements?.currently_due ?? []), ...(account.requirements?.past_due ?? [])]);
  const reason = account.requirements?.disabled_reason ?? null;
  const problem = reason ? (DISABLED_WORDS[reason] ?? (reason.startsWith("rejected") ? DISABLED_WORDS.rejected : "Stripe has paused payments on this account.")) : undefined;
  const chargesEnabled = account.charges_enabled === true;
  const detailsSubmitted = account.details_submitted === true;
  return {
    chargesEnabled,
    payoutsEnabled: account.payouts_enabled === true,
    detailsSubmitted,
    requirementsDue: due.size,
    problem,
    businessName: account.settings?.dashboard?.display_name ?? account.business_profile?.name ?? undefined,
    status: (chargesEnabled ? (due.size > 0 && reason ? "restricted" : "active") : detailsSubmitted ? "restricted" : "onboarding") as "active" | "restricted" | "onboarding",
  };
}

/**
 * Whether a platform controls this account, which is so for every account Selestial opened. Stripe lets such an account take
 * payments, and doesn't let it use Connect to pay other people. Absent when Stripe doesn't say.
 */
export function accountControl(account: RawAccount): { controlled?: boolean } {
  const type = account.controller?.type;
  return type === "application" || type === "account" ? { controlled: type === "application" } : {};
}

const BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay" };

export type PaymentFacts = {
  /** `reserved`: held on the card, not taken. Never money received, never a declined card. */
  status: "awaiting_customer" | "processing" | "succeeded" | "failed" | "canceled" | "reserved";
  receivedCents: number;
  feeCents?: number;
  methodLabel?: string;
  method: "card" | "bank_debit";
  problem?: string;
  disputed: boolean;
  /** What Stripe has given back on the charge so far, wherever the refund was made. */
  refundedCents?: number;
  /** What Stripe saved the card as, when the payment was made to save one. */
  savedAs?: { customerId: string; paymentMethodId: string };
};

const idIn = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : value?.id);

export function paymentFacts(intent: RawPaymentIntent): PaymentFacts {
  const charge = typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null;
  const details = charge?.payment_method_details ?? null;
  const fee = charge && typeof charge.balance_transaction === "object" && charge.balance_transaction ? charge.balance_transaction.fee : undefined;
  const method = details?.type === "us_bank_account" ? "bank_debit" : "card";
  const methodLabel = details?.card?.last4
    ? `${BRANDS[details.card.brand ?? ""] ?? "Card"} ending ${details.card.last4}`
    : details?.us_bank_account?.last4
      ? `${details.us_bank_account.bank_name ?? "Bank account"} ending ${details.us_bank_account.last4}`
      : undefined;
  const failure = intent.last_payment_error ? (intent.last_payment_error.message ?? "The payment was declined.").slice(0, 200) : undefined;
  let status: PaymentFacts["status"];
  switch (intent.status) {
    case "succeeded":
      status = "succeeded";
      break;
    case "processing":
      status = "processing";
      break;
    case "canceled":
      status = "canceled";
      break;
    case "requires_capture":
      status = "reserved";
      break;
    case "requires_payment_method":
      // Stripe sends a payment back here after a decline; with no error, the customer has not tried yet.
      status = failure ? "failed" : "awaiting_customer";
      break;
    default:
      status = "awaiting_customer";
  }
  return { status, receivedCents: intent.amount_received ?? 0, feeCents: typeof fee === "number" ? fee : undefined, methodLabel, method, problem: status === "failed" ? failure : undefined, disputed: charge?.disputed === true, ...(typeof charge?.amount_refunded === "number" && charge.amount_refunded > 0 ? { refundedCents: charge.amount_refunded } : {}), ...(status === "succeeded" && idIn(intent.customer) && idIn(intent.payment_method) ? { savedAs: { customerId: idIn(intent.customer)!, paymentMethodId: idIn(intent.payment_method)! } } : {}) };
}

/** What Stripe says about a hold, in Selestial's words. Everything a hold's record is decided from comes through here. */
export type HoldAnswer = {
  intentId: string;
  status: "held" | "captured" | "released" | "needs_customer" | "declined" | "processing";
  amountCents: number;
  capturableCents: number;
  receivedCents: number;
  currency: string;
  livemode: boolean;
  /** Milliseconds. Absent when Stripe didn't say. */
  captureBefore?: number;
  methodLabel?: string;
  feeCents?: number;
  /** The card used, when a customer approved it with another one. */
  customerId?: string;
  paymentMethodId?: string;
  operationId?: string;
  problem?: string;
  declineCode?: string;
};

export function holdFacts(intent: RawPaymentIntent): HoldAnswer {
  const charge = typeof intent.latest_charge === "object" && intent.latest_charge ? intent.latest_charge : null;
  const facts = paymentFacts(intent);
  const before = charge?.payment_method_details?.card?.capture_before;
  const status: HoldAnswer["status"] =
    intent.status === "requires_capture" ? "held" : intent.status === "succeeded" ? "captured" : intent.status === "canceled" ? "released" : intent.status === "processing" ? "processing" : intent.status === "requires_payment_method" && intent.last_payment_error ? "declined" : "needs_customer";
  return {
    intentId: intent.id,
    status,
    amountCents: intent.amount,
    capturableCents: intent.amount_capturable ?? 0,
    receivedCents: intent.amount_received ?? 0,
    currency: (intent.currency ?? "").toLowerCase(),
    livemode: intent.livemode === true,
    ...(typeof before === "number" && before > 0 ? { captureBefore: before * 1000 } : {}),
    ...(facts.methodLabel ? { methodLabel: facts.methodLabel } : {}),
    ...(facts.feeCents !== undefined ? { feeCents: facts.feeCents } : {}),
    ...(idIn(intent.customer) ? { customerId: idIn(intent.customer) } : {}),
    ...(idIn(intent.payment_method) ? { paymentMethodId: idIn(intent.payment_method) } : {}),
    ...(intent.metadata?.selestial_hold_operation ? { operationId: intent.metadata.selestial_hold_operation } : {}),
    ...(status === "declined" ? { problem: (intent.last_payment_error?.message ?? "The card was declined.").slice(0, 200), ...(intent.last_payment_error?.decline_code ? { declineCode: intent.last_payment_error.decline_code.slice(0, 80) } : {}) } : {}),
  };
}

export const cardLabel = (card: { brand?: string; last4?: string } | null | undefined) => (card?.last4 ? `${BRANDS[card.brand ?? ""] ?? "Card"} ending ${card.last4}` : undefined);

export function refundFacts(refund: RawRefund): { status: "pending" | "succeeded" | "failed" | "canceled"; problem?: string } {
  const status = refund.status === "requires_action" ? "pending" : refund.status;
  const problem = status === "failed" ? `Stripe could not return the money${refund.failure_reason ? ` (${refund.failure_reason.replace(/_/g, " ")})` : ""}.` : undefined;
  return { status, problem };
}

// ── Webhook signatures (https://docs.stripe.com/webhooks#verify-manually) ─────────────────────────

const TOLERANCE_S = 300;

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** True when the Stripe-Signature header was made with this endpoint's secret over this exact body, recently. */
export async function verifyStripeSignature(input: { secret: string; header: string | null; body: string; now: number }): Promise<boolean> {
  if (!input.header || !input.secret.startsWith("whsec_")) return false;
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of input.header.split(",")) {
    const [key, value] = part.split("=", 2).map((s) => s.trim());
    if (key === "t" && /^\d+$/.test(value ?? "")) timestamp = Number(value);
    if (key === "v1" && value) signatures.push(value);
  }
  if (timestamp === null || signatures.length === 0) return false;
  if (Math.abs(input.now / 1000 - timestamp) > TOLERANCE_S) return false;
  const expected = await hmacHex(input.secret, `${timestamp}.${input.body}`);
  return signatures.some((signature) => {
    if (signature.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
    return diff === 0;
  });
}

export async function signForTests(secret: string, body: string, timestampS: number): Promise<string> {
  return `t=${timestampS},v1=${await hmacHex(secret, `${timestampS}.${body}`)}`;
}

/** The parts of a webhook event Selestial uses. Everything else is read back from Stripe. */
export type StripeEvent = {
  id: string;
  type: string;
  account: string | null;
  livemode: boolean;
  objectId: string | null;
  objectType: string | null;
  paymentIntentId: string | null;
  /** On a dispute: Stripe's status word and the disputed amount. */
  disputeStatus: string | null;
  amount: number | null;
};

export function parseEvent(body: string): StripeEvent | null {
  try {
    const parsed = JSON.parse(body) as { id?: unknown; type?: unknown; account?: unknown; livemode?: unknown; data?: { object?: { id?: unknown; object?: unknown; payment_intent?: unknown; status?: unknown; amount?: unknown } } };
    if (typeof parsed.id !== "string" || typeof parsed.type !== "string") return null;
    const object = parsed.data?.object;
    const objectType = typeof object?.object === "string" ? object.object.slice(0, 50) : null;
    return {
      id: parsed.id.slice(0, 100),
      type: parsed.type.slice(0, 100),
      account: typeof parsed.account === "string" ? parsed.account.slice(0, 100) : null,
      livemode: parsed.livemode === true,
      objectId: typeof object?.id === "string" ? object.id.slice(0, 100) : null,
      objectType,
      paymentIntentId: typeof object?.payment_intent === "string" ? object.payment_intent.slice(0, 100) : null,
      disputeStatus: objectType === "dispute" && typeof object?.status === "string" ? object.status.slice(0, 40) : null,
      amount: objectType === "dispute" && typeof object?.amount === "number" && Number.isSafeInteger(object.amount) ? object.amount : null,
    };
  } catch {
    return null;
  }
}

/** Finds a payment whose creation answer was lost after Stripe stopped replaying the request (24 hours). */
export function searchPaymentIntents(accountId: string, paymentId: string) {
  return call<{ data: RawPaymentIntent[] }>("GET", "/v1/payment_intents/search", { query: `metadata['selestial_payment']:'${paymentId.replace(/[^\w]/g, "")}'`, limit: 5 }, { account: accountId });
}

// ── The $1.00 card check at the start of the Operate trial (convex/billingCardCheck.ts) ────────────

export type RawCardCheckIntent = {
  id: string;
  status: "requires_payment_method" | "requires_confirmation" | "requires_action" | "processing" | "requires_capture" | "canceled" | "succeeded";
  amount?: number;
  customer?: string | { id: string } | null;
  metadata?: Record<string, string> | null;
  /** For the Owner's browser only, while the bank's approval step is open: never logged or kept after it. */
  client_secret?: string | null;
  last_payment_error?: { code?: string | null; decline_code?: string | null; message?: string | null } | null;
};

/**
 * A hold on the trial's saved card, on Selestial's own account: authorized off-session and never captured, so the
 * Owner is never charged for it. Keyed by the check, so a retry after a lost answer is the same hold, not a second one.
 */
/**
 * The $1.00 hold (convex/billingCardCheck.ts): manual capture, confirmed at once. `onSession` is for a new Recruiter start,
 * where the Owner is on the page: the hold is not marked off-session, so when the bank asks the Owner to approve it,
 * Stripe answers `requires_action` and the Owner's browser can show the bank's step (`use_stripe_sdk`). Otherwise it is
 * an off-session hold that a bank's request for approval refuses.
 */
export function authorizePlatformCard(input: { customerId: string; paymentMethodId: string; methodType: string; checkId: string; companyId: string; cents: number; onSession?: boolean }) {
  return call<RawCardCheckIntent>(
    "POST",
    "/v1/payment_intents",
    {
      amount: input.cents,
      currency: "usd",
      customer: input.customerId,
      payment_method: input.paymentMethodId,
      payment_method_types: [input.methodType],
      capture_method: "manual",
      confirm: "true",
      ...(input.onSession ? { use_stripe_sdk: "true" } : { off_session: "true" }),
      description: "Selestial card check: a $1.00 hold, released right away. You are not charged.",
      metadata: { selestial_card_check: input.checkId, selestial_company: input.companyId },
    },
    { idempotencyKey: `card-check:${input.checkId}` },
  );
}

export function getPlatformPaymentIntent(paymentIntentId: string) {
  return call<RawCardCheckIntent>("GET", `/v1/payment_intents/${encodeURIComponent(paymentIntentId)}`, {});
}

/** Releases the card check's hold: an uncaptured payment that is cancelled never reaches the Owner's statement as a charge. */
export function releasePlatformHold(paymentIntentId: string, checkId: string) {
  return call<RawCardCheckIntent>("POST", `/v1/payment_intents/${encodeURIComponent(paymentIntentId)}/cancel`, { cancellation_reason: "abandoned" }, { idempotencyKey: `card-check-release:${checkId}` });
}

/** Gives the dollar back if a card check was ever captured. Keyed, so it is refunded once. */
export function refundPlatformCheck(paymentIntentId: string, checkId: string) {
  return call<{ id: string; status: string }>("POST", "/v1/refunds", { payment_intent: paymentIntentId, metadata: { selestial_card_check: checkId } }, { idempotencyKey: `card-check-refund:${checkId}` });
}

// ── The billing workspace (convex/billingWorkspace.ts): Selestial's own account, never a Connect account ────────────

/** Every saved payment method of the customer, all types, newest first. */
export function listPlatformPaymentMethods(customerId: string) {
  return call<{ data: unknown[]; has_more?: boolean }>("GET", `/v1/customers/${encodeURIComponent(customerId)}/payment_methods`, { limit: 20 });
}

/** One payment method, to check whose it is before anything is done with it. */
export function getPlatformPaymentMethod(paymentMethodId: string) {
  return call<{ id: string; customer?: string | { id: string } | null; type?: string }>("GET", `/v1/payment_methods/${encodeURIComponent(paymentMethodId)}`, {});
}

/** Removes a saved payment method from the customer. It can't be charged again afterwards. */
export function detachPlatformPaymentMethod(paymentMethodId: string) {
  return call<{ id: string }>("POST", `/v1/payment_methods/${encodeURIComponent(paymentMethodId)}/detach`, {});
}

export type RawBillingCustomer = {
  id: string;
  deleted?: boolean;
  metadata?: Record<string, string> | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: { line1?: string | null; line2?: string | null; city?: string | null; state?: string | null; postal_code?: string | null; country?: string | null } | null;
  invoice_settings?: { default_payment_method?: unknown; custom_fields?: { name: string; value: string }[] | null } | null;
  preferred_locales?: string[] | null;
  tax_ids?: { data?: { id: string; type: string; value: string }[] } | null;
  tax?: { automatic_tax?: string | null } | null;
};

/** The customer with its default payment method and tax IDs filled in: what the billing workspace shows. */
export function getPlatformBillingCustomer(customerId: string) {
  return call<RawBillingCustomer>("GET", `/v1/customers/${encodeURIComponent(customerId)}`, { expand: ["invoice_settings.default_payment_method", "tax_ids", "tax"] });
}

/** The business name, billing email and address on the customer: what Stripe prints on invoices and receipts. */
export function updatePlatformBillingCustomer(customerId: string, fields: { name: string; email: string; address: { line1: string; line2: string; city: string; state: string; postal_code: string; country: string }; language?: string; reference?: string }) {
  // An empty value clears a list on Stripe's side: no language preference, or no reference printed.
  return call<RawBillingCustomer>("POST", `/v1/customers/${encodeURIComponent(customerId)}`, {
    name: fields.name,
    email: fields.email,
    address: fields.address,
    ...(fields.language !== undefined ? { preferred_locales: fields.language ? [fields.language] : "" } : {}),
    ...(fields.reference !== undefined ? { invoice_settings: { custom_fields: fields.reference ? [{ name: "Reference", value: fields.reference }] : "" } } : {}),
  });
}

export function createPlatformTaxId(customerId: string, type: string, value: string) {
  return call<{ id: string; type: string; value: string }>("POST", `/v1/customers/${encodeURIComponent(customerId)}/tax_ids`, { type, value });
}

export function deletePlatformTaxId(customerId: string, taxId: string) {
  return call<{ id: string; deleted: boolean }>("DELETE", `/v1/customers/${encodeURIComponent(customerId)}/tax_ids/${encodeURIComponent(taxId)}`, {});
}

/** A page of the customer's invoices, newest first. `startingAfter` is the last invoice id of the page before. */
export function listPlatformInvoices(customerId: string, startingAfter: string | null, limit = 20) {
  return call<{ data: unknown[]; has_more?: boolean }>("GET", "/v1/invoices", { customer: customerId, limit, ...(startingAfter ? { starting_after: startingAfter } : {}) });
}

/**
 * One invoice with its payment filled in, to pay it from Selestial. Older API versions name the PaymentIntent on the
 * invoice (`payment_intent`); newer ones list it under `payments`. Both are asked for; the one the account's version
 * knows is returned.
 */
export function getPlatformInvoiceForPayment(invoiceId: string, newerApi: boolean) {
  return call<RawPlatformInvoice & { amount_remaining?: number; payment_intent?: unknown; payments?: { data?: { payment?: { payment_intent?: unknown } | null }[] } | null }>(
    "GET",
    `/v1/invoices/${encodeURIComponent(invoiceId)}`,
    { expand: [newerApi ? "payments.data.payment.payment_intent" : "payment_intent"] },
  );
}

/** A chargeback on Selestial's own Stripe account, read back by id so an event can't set its state by what it claims. */
export type RawPlatformDispute = {
  id: string;
  charge: string | { id?: string } | null;
  payment_intent?: string | { id?: string } | null;
  amount: number;
  currency: string;
  reason?: string | null;
  status: string;
  created: number;
  evidence_details?: { due_by?: number | null } | null;
};

export function getPlatformDispute(disputeId: string) {
  return call<RawPlatformDispute>("GET", `/v1/disputes/${encodeURIComponent(disputeId)}`, {});
}

/** A charge on Selestial's own Stripe account: only its customer is used, to find the company. */
export function getPlatformCharge(chargeId: string) {
  return call<{ id: string; customer?: string | { id?: string } | null }>("GET", `/v1/charges/${encodeURIComponent(chargeId)}`, {});
}

// ── Selestial's own revenue, read for the staff finance workspace (convex/staffFinance.ts) ─────────

/** Paid invoices on Selestial's own account created in [from, to), a page at a time, with each one's customer. */
export function listPlatformPaidInvoices(fromMs: number, toMs: number, startingAfter: string | null) {
  return call<{ data: unknown[]; has_more: boolean }>("GET", "/v1/invoices", {
    status: "paid",
    created: { gte: Math.floor(fromMs / 1000), lt: Math.floor(toMs / 1000) },
    limit: 100,
    expand: ["data.customer"],
    ...(startingAfter ? { starting_after: startingAfter } : {}),
  });
}

export type RawBalanceTransaction = { id: string; type: string; reporting_category?: string; amount: number; fee: number; net: number; currency: string; created: number; /** What moved the money: a charge, or a refund or dispute that names its charge. */ source?: { id?: string; object?: string; charge?: string | { id?: string } | null } | string | null };
/** The charge a balance movement belongs to, when Stripe says. */
export function chargeOfMovement({ source }: Pick<RawBalanceTransaction, "source">): string | null {
  if (!source) return null;
  // Only its ID, when Stripe wasn't asked for more: a charge's own is enough (py_ is one paid from a bank account).
  if (typeof source === "string") return /^(?:ch|py)_/.test(source) ? source : null;
  if (source.object === "charge") return source.id ?? null;
  return typeof source.charge === "string" ? source.charge : (source.charge?.id ?? null);
}

/** What Selestial can spend now, in US cents. */
export async function platformAvailableCents(): Promise<number | null> {
  const answer = await call<{ available?: { amount: number; currency: string }[] }>("GET", "/v1/balance", {});
  return answer.kind === "ok" ? (answer.data.available ?? []).filter((b) => b.currency === "usd").reduce((sum, b) => sum + b.amount, 0) : null;
}

/** Money movements on Selestial's own balance in [from, to): charges, refunds, dispute withdrawals and their fees. */
export function listPlatformBalanceTransactions(fromMs: number, toMs: number, startingAfter: string | null, /** Also what each was for, which needs the right to read it. */ sources = true) {
  return call<{ data: RawBalanceTransaction[]; has_more: boolean }>("GET", "/v1/balance_transactions", {
    created: { gte: Math.floor(fromMs / 1000), lt: Math.floor(toMs / 1000) },
    limit: 100,
    ...(sources ? { expand: ["data.source"] } : {}),
    ...(startingAfter ? { starting_after: startingAfter } : {}),
  });
}

/** Whether Stripe Tax is set up on Selestial's own account, and where its head office is. */
export function getPlatformTaxSettings() {
  return call<{ status?: string; status_details?: { pending?: { missing_fields?: string[] | null } | null } | null; head_office?: { address?: { state?: string | null; country?: string | null } | null } | null }>("GET", "/v1/tax/settings", {});
}

/** Stripe Tax registrations (the places Selestial collects tax), active ones only. */
export function listPlatformTaxRegistrations() {
  return call<{ data: { id: string; country: string; country_options?: Record<string, { state?: string; type?: string } | undefined>; status: string }[] }>("GET", "/v1/tax/registrations", { status: "active", limit: 50 });
}
