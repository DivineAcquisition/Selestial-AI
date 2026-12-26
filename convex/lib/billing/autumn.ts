/**
 * Autumn's REST API, called directly (API version 2.6.0, https://docs.useautumn.com/api-reference).
 *
 * Why not the autumn-js SDK (1.6.12): the SDK fails open by default. On a 5xx, a timeout or a network
 * error its `check` answers `{ allowed: true }`, and it hides the HTTP status, so Autumn's own
 * server-side fail-open (a 202 "access was allowed fail-open" on check and finalize) looks exactly like a
 * verified answer. Selestial must never start paid AI work on an unverified answer, so every call here
 * keeps the status and classifies it:
 *
 *   ok          200: a verified answer.
 *   degraded    202 on check or finalize: Autumn let it through without verifying. Never treated as ok.
 *   replayed    409: the same Idempotency-Key was already used within 24 hours.
 *   refused     other 4xx: a problem with the request, not an outage.
 *   unavailable 5xx, 429, timeout or network failure: try again later.
 *
 * The secret key never leaves the server. Its prefix decides the environment: am_sk_test_ is the sandbox,
 * am_sk_live_ is production, and any other value is treated as not configured.
 */
import { isNonProduction } from "../environment";
import { demoAutumnFetch } from "../presenter/demoAutumn";
import { blocksExternal, simulatesBilling } from "../presenter/identity";
import { AUTUMN } from "./catalog";
import { ORDER_METADATA_KEY } from "./checkout";

export type AutumnEnv = "sandbox" | "production";
const BASE = "https://api.useautumn.com";
const API_VERSION = "2.6.0";
const TIMEOUT_MS = 10_000;

export function autumnConfig(): { secretKey: string; env: AutumnEnv } | null {
  // The presenter demo bills nothing: it answers from convex/lib/presenter/demoAutumn.ts, whatever key is set.
  // The sandbox too, until a Founder turns Autumn on there (lib/presenter/sandboxIntegrations.ts).
  if (simulatesBilling()) return { secretKey: "am_sk_test_presenter_demo", env: "sandbox" };
  if (blocksExternal()) return null;
  const secretKey = process.env.AUTUMN_SECRET_KEY?.trim() ?? "";
  if (secretKey.startsWith("am_sk_test_")) return { secretKey, env: "sandbox" };
  // A backend that is not production never bills through Autumn's live environment.
  if (secretKey.startsWith("am_sk_live_")) return isNonProduction() ? null : { secretKey, env: "production" };
  return null;
}

/** Where requests go. Tests point this at a stand-in for Autumn; nothing else changes it. */
let transport: typeof fetch | null = null;
export function setAutumnTransportForTests(next: typeof fetch | null): void {
  transport = next;
}

export type Answer<T> =
  | { kind: "ok"; data: T }
  | { kind: "degraded" }
  | { kind: "replayed" }
  | { kind: "refused"; status: number; code: string | null; message: string }
  | { kind: "unavailable"; status: number | null; message: string };

async function call<T>(path: string, body: Record<string, unknown>, options: { idempotencyKey?: string; degradable?: boolean } = {}): Promise<Answer<T>> {
  const config = autumnConfig();
  if (!config) return { kind: "unavailable", status: null, message: "Billing isn’t available right now." };
  let response: Response;
  try {
    response = await (simulatesBilling() ? demoAutumnFetch : (transport ?? fetch))(`${BASE}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.secretKey}`,
        "Content-Type": "application/json",
        "x-api-version": API_VERSION,
        ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: "unavailable", status: null, message: "Autumn could not be reached." };
  }
  if (response.status === 202 && options.degradable) return { kind: "degraded" };
  if (response.status === 200 || response.status === 202) {
    try {
      return { kind: "ok", data: (await response.json()) as T };
    } catch {
      return { kind: "unavailable", status: response.status, message: "Autumn's answer could not be read." };
    }
  }
  if (response.status === 409) return { kind: "replayed" };
  let code: string | null = null;
  let message = `Autumn answered ${response.status}.`;
  try {
    const parsed = (await response.json()) as { code?: unknown; message?: unknown };
    if (typeof parsed.code === "string") code = parsed.code.slice(0, 80);
    if (typeof parsed.message === "string") message = parsed.message.slice(0, 300);
  } catch {
    // The error body is not documented; the status is enough.
  }
  if (response.status === 429 || response.status >= 500) return { kind: "unavailable", status: response.status, message };
  return { kind: "refused", status: response.status, code, message };
}

// ── The customer, as Autumn reports it ───────────────────────────────────────────────────────────

type RawBreakdown = { plan_id: string | null; included_grant: number; prepaid_grant: number; remaining: number; usage: number; reset: { interval: string; resets_at: number | null } | null; expires_at: number | null };
type RawBalance = { feature_id: string; granted: number; remaining: number; usage: number; unlimited: boolean; next_reset_at: number | null; breakdown?: RawBreakdown[] };
type RawSubscription = { plan_id: string; status: "active" | "trialing" | "scheduled" | "past_due" | "expired"; trial_ends_at?: number | null; past_due: boolean; canceled_at: number | null; expires_at: number | null; started_at: number | null; current_period_start: number | null; current_period_end: number | null; add_on?: boolean };
export type RawCustomer = { id: string; env?: string; /** The Stripe customer Autumn charges for this company. */ stripe_id?: string | null; subscriptions?: RawSubscription[]; purchases?: { plan_id: string; expires_at: number | null; started_at: number | null; quantity?: number }[]; balances?: Record<string, RawBalance | null>; invoices?: RawInvoice[] };
/** `stripe_id` and `metadata` (the attach's own metadata, copied by Autumn) identify the purchase an invoice paid for. */
export type RawInvoice = { id: string; plan_ids: string[]; status: string; total: number; currency: string; created_at: number; hosted_invoice_url: string | null; stripe_id?: string | null; metadata?: Record<string, unknown> | null };

/**
 * The customer's record. Autumn includes the customer's invoices only when they are asked for (`expand`); without it
 * the record has none, and no purchase could ever be matched to the invoice that paid it.
 */
export function getOrCreateCustomer(customerId: string, name: string) {
  return call<RawCustomer>("/v1/customers.get_or_create", { customer_id: customerId, name: name.slice(0, 200), expand: ["invoices"] });
}

export function getCustomer(customerId: string, expand: string[] = []) {
  return call<RawCustomer>("/v1/customers.get", { customer_id: customerId, ...(expand.length ? { expand } : {}) });
}

// ── Credits: lock, then finalize ─────────────────────────────────────────────────────────────────

export type CheckData = { allowed: boolean; customer_id: string; balance: RawBalance | null };

/**
 * Atomically checks and holds `credits` for one execution. The lock always carries an expiry: Autumn
 * confirms an un-expiring lock after 24 hours, which would charge for abandoned work. Overage behaviour
 * is left unset, which is Autumn's "reject": no hold unless the whole amount is there.
 */
export function lockCredits(input: { customerId: string; lockId: string; credits: number; expiresAt: number; properties: Record<string, string | number> }) {
  return call<CheckData>(
    "/v1/balances.check",
    {
      customer_id: input.customerId,
      feature_id: AUTUMN.credits,
      required_balance: input.credits,
      send_event: true,
      properties: input.properties,
      lock: { enabled: true, lock_id: input.lockId, expires_at: input.expiresAt },
    },
    { idempotencyKey: `lock:${input.lockId}`, degradable: true },
  );
}

/** Confirms (optionally for less than was held) or releases a lock. Safe to repeat: a replay answers `replayed`. */
export function finalizeLock(input: { customerId: string; lockId: string; action: "confirm" | "release"; credits?: number }) {
  return call<{ success: boolean }>(
    "/v1/balances.finalize",
    { customer_id: input.customerId, lock_id: input.lockId, action: input.action, ...(input.action === "confirm" && input.credits !== undefined ? { override_value: input.credits } : {}) },
    { idempotencyKey: `${input.action}:${input.lockId}`, degradable: true },
  );
}

// ── The messaging balance: lock, finalize, track ──────────────────────────────────────────────────

/**
 * Holds `amount` units of the messaging balance for one message. Outbound sends use "reject": no hold unless
 * the whole estimate is there. Inbound uses "overflow", because an inbound text cannot be refused; Selestial
 * bounds that exposure itself before asking (see lib/messagingBilling/inbound).
 */
export function lockMessaging(input: { customerId: string; lockId: string; amount: number; expiresAt: number; overflow?: boolean; properties: Record<string, string | number> }) {
  return call<CheckData>(
    "/v1/balances.check",
    {
      customer_id: input.customerId,
      feature_id: AUTUMN.messaging,
      required_balance: input.amount,
      send_event: true,
      properties: input.properties,
      lock: { enabled: true, lock_id: input.lockId, expires_at: input.expiresAt, ...(input.overflow ? { overage_behavior: "overflow" } : {}) },
    },
    { idempotencyKey: `mlock:${input.lockId}`, degradable: true },
  );
}

/** Confirms (for the final amount, never above the hold) or releases a messaging hold. A replay answers `replayed`. */
export function finalizeMessaging(input: { customerId: string; lockId: string; action: "confirm" | "release"; amount?: number }) {
  return call<{ success: boolean }>(
    "/v1/balances.finalize",
    { customer_id: input.customerId, lock_id: input.lockId, action: input.action, ...(input.action === "confirm" && input.amount !== undefined ? { override_value: input.amount } : {}) },
    { idempotencyKey: `m${input.action}:${input.lockId}`, degradable: true },
  );
}

/** Records usage directly: a negative value credits the balance back (a refund). Keyed so it happens once. */
export function trackMessaging(input: { customerId: string; amount: number; key: string; properties: Record<string, string | number> }) {
  return call<{ customer_id: string; balance: RawBalance | null }>(
    "/v1/balances.track",
    { customer_id: input.customerId, feature_id: AUTUMN.messaging, value: input.amount, properties: input.properties, async: false },
    { idempotencyKey: `mtrack:${input.key}`, degradable: true },
  );
}

/**
 * Sets (or turns off) the automatic top-up of the messaging balance on Autumn's customer: when the balance
 * falls below `threshold` units, Autumn buys `quantity` units at the messaging top-up price and charges the
 * saved payment method, at most `perMonth` times a calendar month. Only called after the Owner authorized
 * exactly these amounts.
 */
export function setMessagingAutoTopUp(input: { customerId: string; enabled: boolean; threshold: number; quantity: number; perMonth: number }, idempotencyKey: string) {
  return call<{ id: string }>(
    "/v1/customers.update",
    {
      customer_id: input.customerId,
      billing_controls: {
        auto_topups: [
          {
            feature_id: AUTUMN.messaging,
            enabled: input.enabled,
            threshold: input.threshold,
            quantity: input.quantity,
            purchase_limit: { interval: "month", interval_count: 1, limit: Math.max(1, input.perMonth) },
          },
        ],
      },
    },
    { idempotencyKey },
  );
}

// ── Plans, top-ups and the billing portal ────────────────────────────────────────────────────────

export type AttachData = { customer_id: string; payment_url: string | null; /** Only with redirect_mode "elements": the Checkout Session Autumn created, for Stripe's embedded form. */ client_secret?: string | null; required_action?: { code: string; reason?: string }; invoice?: { status: string; total: number; currency: string; hosted_invoice_url: string | null; /** Stripe's invoice id, when Autumn names it. */ stripe_id?: string | null } };
export type PreviewData = {
  currency: string;
  total: number;
  subtotal: number;
  line_items: { display_name?: string; description?: string; total: number }[];
  next_cycle?: { starts_at: number; total: number } | null;
  plan_activates?: "now" | "on_finalize" | "on_payment";
  resets_usage?: boolean;
  incoming?: { plan_id: string; effective_at: number | null }[];
  outgoing?: { plan_id: string; effective_at: number | null }[];
  requires_payment_method?: boolean;
  /** Whether attach would send the customer to a page, asked with the same `redirect_mode`, and whose page it would be. */
  redirect_to_checkout?: boolean;
  checkout_type?: "stripe_checkout" | "autumn_checkout" | null;
  /** Only when Autumn calculated tax (a Stripe customer with a location): `status` "complete" makes `total` final. */
  tax?: { total?: number; status?: string } | null;
};

/**
 * The body for a plan change or a top-up. On every plan change, usage so far this cycle carries over to
 * the new plan's allowance, so switching plans can never hand out a fresh allowance.
 */
export function attachBody(input: { customerId: string; planId: string; successUrl: string; quantity?: number; featureId?: string; schedule?: "immediate" | "end_of_cycle"; trialDays?: number; orderId?: string; /** Pay on the provider's own page (lib/billing/hosted.ts). */ hosted?: { expiresAt: number; cancelUrl: string; /** Only if billing needs one: a card already on file is used without a page (lib/billing/hosted.ts trialStartsHere). */ onlyIfNeeded?: boolean } }) {
  return {
    // The purchase's own id, which Autumn copies onto the Stripe invoice it creates: the invoice is matched to
    // exactly this purchase (lib/billing/checkout.ts). Keys starting "autumn_" are Autumn's; this one isn't.
    ...(input.orderId ? { metadata: { [ORDER_METADATA_KEY]: input.orderId } } : {}),
    // A card-required trial: Autumn collects the card on its payment page and bills when the trial ends ("bill"),
    // unless the plan is cancelled first. `on_end` is always sent: left out it defaults silently.
    ...(input.trialDays ? { free_trial: { duration_length: input.trialDays, duration_type: "day", card_required: true, on_end: "bill" as const }, ...(input.hosted ? {} : { long_lived_checkout: true }) } : {}),
    customer_id: input.customerId,
    plan_id: input.planId,
    success_url: input.successUrl,
    redirect_mode: (input.hosted && !input.hosted.onlyIfNeeded ? "always" : "if_required") as "if_required" | "elements" | "always",
    // Passed on to the Stripe page Autumn makes (ignored when Autumn shows its own): it closes when Selestial stops
    // offering it, its Back link returns to Selestial, and it carries the order. The same purchase always sends the same values.
    ...(input.hosted ? { checkout_session_params: { expires_at: Math.floor(input.hosted.expiresAt / 1000), cancel_url: input.hosted.cancelUrl, ...(input.orderId ? { metadata: { [ORDER_METADATA_KEY]: input.orderId } } : {}) } } : {}),
    ...(input.quantity !== undefined ? { feature_quantities: [{ feature_id: input.featureId ?? AUTUMN.credits, quantity: input.quantity }] } : { carry_over_usages: { enabled: true, feature_ids: [AUTUMN.credits] } }),
    ...(input.schedule ? { plan_schedule: input.schedule } : {}),
  };
}

export function previewAttach(body: ReturnType<typeof attachBody>) {
  return call<PreviewData>("/v1/billing.preview_attach", body);
}

export function attach(body: ReturnType<typeof attachBody>, idempotencyKey: string) {
  return call<AttachData>("/v1/billing.attach", body, { idempotencyKey });
}

export function updateSubscription(input: { customerId: string; planId: string; cancelAction: "cancel_end_of_cycle" | "cancel_immediately" | "uncancel" }, idempotencyKey: string) {
  return call<AttachData>("/v1/billing.update", { customer_id: input.customerId, plan_id: input.planId, cancel_action: input.cancelAction }, { idempotencyKey });
}

export function openPortal(customerId: string, returnUrl: string, configurationId?: string | null) {
  return call<{ url: string }>("/v1/billing.open_customer_portal", { customer_id: customerId, return_url: returnUrl, ...(configurationId ? { configuration_id: configurationId } : {}) });
}

export function setupPayment(customerId: string, successUrl: string) {
  return call<{ url: string }>("/v1/billing.setup_payment", { customer_id: customerId, success_url: successUrl });
}

/**
 * The customer's latest invoices, newest first. Unlike the invoices on the customer record, these carry the attach
 * `metadata` (Selestial's order id), so a purchase is matched to its own invoice exactly.
 */
export function listInvoices(customerId: string) {
  return call<{ list: RawInvoice[]; next_cursor: string | null }>("/v1/invoices.list", { customer_id: customerId, limit: 24 });
}

export type RawLedgerEntry = { id: string; occurred_at: number; why: { type: string; action?: string; source?: string } | null; before: { remaining: number } | null; after: { remaining: number } | null };

/** Balance changes other than usage: monthly resets, top-ups, plan changes and adjustments. */
export function listLedger(customerId: string) {
  return call<{ list: RawLedgerEntry[] }>("/v1/balances.list_ledger", { customer_id: customerId, feature_id: AUTUMN.credits, types: ["top_ups", "resets", "plan_changes", "adjustments"], limit: 30 });
}

// ── The catalog, read for the staff finance workspace's drift check (convex/staffFinance.ts) ───────

export function listPlans() {
  return call<{ list?: unknown[]; data?: unknown[] }>("/v1/plans.list", { include_archived: true });
}

export function listFeatures() {
  return call<{ list?: unknown[]; data?: unknown[] }>("/v1/features.list", {});
}

// ── One company's Enterprise plan (convex/enterprise.ts), made by a staff admin's offer ─────────────

/** Creates the contract's own plan in Autumn. Idempotent by the contract: a retry after a lost answer reads as replayed. */
export function createPlan(body: Record<string, unknown>, idempotencyKey: string) {
  return call<{ id?: string; plan_id?: string }>("/v1/plans.create", body, { idempotencyKey });
}

/** Reads one plan, to confirm a plan made earlier exists before it is offered. */
export function getPlan(planId: string) {
  return call<{ id?: string; plan_id?: string }>("/v1/plans.get", { plan_id: planId });
}
