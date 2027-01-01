/**
 * A stand-in for Autumn's API (version 2.6.0), for tests. It keeps plans, balances and locks the way the
 * documentation describes them, and can be told to fail the ways Autumn can: unreachable, 5xx, a 202
 * "allowed fail-open", or an Idempotency-Key replay (409). Nothing reaches the network.
 */
import { CREDIT_PACKS } from "../convex/lib/billing/catalog";

/** Autumn's plan ids: operate_early_249 is the early-user price of Operate and operate_early the $199 one sold before it, each its own plan in the same group. */
type PlanId = "essentials" | "operate" | "expand" | "operate_early_249" | "operate_early" | "recruiter" | "recruiter_intro" | "recruiter_free" | "operate_founding_partner";
type Lock = { customerId: string; credits: number; expiresAt: number; finalized: "confirm" | "release" | null; properties: Record<string, unknown>; feature?: string };
type Customer = {
  id: string;
  plan: PlanId | null;
  pastDue: boolean;
  canceledAt: number | null;
  periodEnd: number;
  /** When the active subscription started (Autumn's `started_at`). */
  startedAt?: number;
  scheduled: PlanId | null;
  /** When a free trial of the active plan ends (Autumn's `trial_ends_at`): nothing is invoiced until then. */
  trialEndsAt?: number | null;
  /** Included credits this period. */
  grant: number;
  usage: number;
  purchased: number;
  purchasedUsed: number;
  cardOnFile: boolean;
  /** The Stripe customer Autumn charges (`stripe_id`), when one has been made. */
  stripeId?: string;
  /** The messaging balance, in units of $0.0001: purchased and promotional grants, and what was used (refunds lower it). */
  messaging: { purchased: number; promo: number; promoExpiresAt: number | null; used: number };
  invoices: { id: string; plan_ids: string[]; status: string; total: number; currency: string; created_at: number; hosted_invoice_url: string | null; stripe_id?: string; metadata?: Record<string, string> }[];
};

export type Outage = "none" | "network" | "server" | "degraded";

export const GRANTS: Record<PlanId, number> = { essentials: 400, operate: 1000, expand: 2000, operate_early_249: 1000, operate_early: 1000, recruiter: 300, recruiter_intro: 300, recruiter_free: 150, operate_founding_partner: 1000 };
export const PRICES: Record<PlanId, number> = { essentials: 149, operate: 349, expand: 699, operate_early_249: 249, operate_early: 199, recruiter: 69, recruiter_intro: 39, recruiter_free: 0, operate_founding_partner: 0 };

export function fakeAutumn() {
  // Per fake: a company's own Enterprise plan made with plans.create (convex/enterprise.ts) adds its price and grant here.
  const prices: Record<string, number> = { ...PRICES };
  const grants: Record<string, number> = { ...GRANTS };
  const state = {
    /** Autumn's live catalog, as plans.list and features.list answer (convex/staffFinance.ts). */
    livePlans: [] as { id: string; price?: { amount?: number } | null; archived?: boolean }[],
    /** Plans made with plans.create, as sent. */
    createdPlans: [] as Record<string, unknown>[],
    liveFeatures: [] as { id: string; archived?: boolean }[],
    /** A customer seen for the first time starts on this plan, with a card on file. */
    defaultPlan: "expand" as PlanId | null,
    defaultGrant: 1_000_000,
    customers: new Map<string, Customer>(),
    locks: new Map<string, Lock>(),
    keys: new Set<string>(),
    outage: "none" as Outage,
    /** Only these operations fail while `outage` is set. Empty: all of them. */
    outageOps: [] as string[],
    /** Operations whose next answer is lost after Autumn acted (a timeout on the way back). One loss per entry. */
    loseAnswer: [] as string[],
    /** Operations that answer 503 once, before Autumn does anything. One failure per entry. */
    failOnce: [] as string[],
    /** Operations that answer 400 once (a refusal, for example a declined card), before Autumn does anything. */
    refuseOnce: [] as string[],
    /** Purchases sent to the payment page and not paid yet, by customer. */
    checkouts: new Map<string, Record<string, unknown>>(),
    /** Client secrets of Checkout Sessions made for Stripe's embedded form (attach with redirect_mode "elements"). */
    formSecrets: [] as string[],
    /**
     * Pages made for attach with redirect_mode "always", as Autumn's payment-flow guide describes: Stripe Checkout for a
     * customer with no payment method, Autumn's own confirm page for one with it. Nothing takes effect until payPage().
     */
    pages: [] as { customerId: string; body: Record<string, unknown>; url: string; sessionId: string | null; paid: boolean }[],
    /**
     * How "always" behaves. "page": as the guide says. "charges": the other reading of the reference ("returns a URL even
     * if payment succeeds"), the saved card is charged at once and a page comes back beside the paid invoice.
     * "silent": charged at once with no page. "unknown": an API version without it, whose preview promises no page.
     */
    always: "page" as "page" | "charges" | "silent" | "unknown",
    /** Stripe Checkout is answered even for "if_required" with a card on file, as "always" was in production on December 26, 2026. */
    ignoresSavedCard: false,
    /** Subscriptions started. An upgrade changes the one there is, so a company that upgraded still has made one. */
    subscriptionsMade: 0,
    /** The address "always" answers with, when a test needs one that isn't the provider's. */
    pageUrl: null as string | null,
    calls: [] as { path: string; body: Record<string, unknown>; key: string | null }[],
    /** Balance history entries; null answers 404, as for a customer without history yet. */
    ledger: null as unknown[] | null,
    topUpPrice: 0.01,
    /** Dollars added to an approved pack's price, to stand for a catalog that drifted from the approved one. */
    packPriceDrift: 0,
    /** Tax Autumn adds to a credit-pack preview and charge, in dollars, and whether its calculation is complete. */
    tax: null as { total: number; status: "complete" | "incomplete" } | null,
    /** Autumn accepts a credit or messaging purchase but its invoice and balance appear only on `land()` (Stripe's webhooks lag). */
    deferCredits: false,
    deferred: [] as (() => void)[],
    /** Autumn's invoice list can't be read (an older API): the invoices on the customer record are all there is. */
    invoiceListMissing: false,
    /** Leave the attach metadata off invoices, as Autumn did before it echoed it (the heuristic match is tested this way). */
    untaggedInvoices: false,
    /** Billing controls set per customer (automatic top-ups). */
    billingControls: new Map<string, unknown>(),
  };
  const grantOf = (customer: Customer) => (customer.plan ? customer.grant : 0);
  const held = (customerId: string, feature = "selestial_credits") => [...state.locks.values()].filter((lock) => lock.customerId === customerId && (lock.feature ?? "selestial_credits") === feature && lock.finalized === null && lock.expiresAt > Date.now()).reduce((sum, lock) => sum + lock.credits, 0);
  /** What can still be spent from the messaging balance: grants, less use, less open holds. It can be negative after an overflow. */
  const messagingLeft = (customer: Customer) => customer.messaging.purchased + customer.messaging.promo - customer.messaging.used - held(customer.id, "messaging_balance");
  const messagingBalance = (customer: Customer) => ({
    feature_id: "messaging_balance",
    granted: customer.messaging.purchased + customer.messaging.promo,
    remaining: messagingLeft(customer),
    usage: customer.messaging.used,
    unlimited: false,
    next_reset_at: null,
    breakdown: [
      // Promotional funds are spent first (they can expire), then purchased funds.
      ...(customer.messaging.promo ? [{ plan_id: null, included_grant: customer.messaging.promo, prepaid_grant: 0, remaining: Math.max(0, customer.messaging.promo - customer.messaging.used), usage: Math.min(customer.messaging.used, customer.messaging.promo), reset: { interval: "one_off", resets_at: null }, expires_at: customer.messaging.promoExpiresAt }] : []),
      ...(customer.messaging.purchased ? [{ plan_id: "messaging_top_up", included_grant: 0, prepaid_grant: customer.messaging.purchased, remaining: messagingLeft(customer) - Math.max(0, customer.messaging.promo - customer.messaging.used), usage: Math.max(0, customer.messaging.used - customer.messaging.promo), reset: { interval: "one_off", resets_at: null }, expires_at: null }] : []),
    ],
  });
  const remaining = (customer: Customer) => grantOf(customer) + customer.purchased - customer.usage - customer.purchasedUsed - held(customer.id);
  const customerFor = (id: string): Customer => {
    let customer = state.customers.get(id);
    if (!customer) {
      customer = { id, plan: state.defaultPlan, pastDue: false, canceledAt: null, periodEnd: Date.now() + 20 * 86_400_000, scheduled: null, grant: state.defaultGrant, usage: 0, purchased: 0, purchasedUsed: 0, cardOnFile: true, invoices: [], messaging: { purchased: 0, promo: 0, promoExpiresAt: null, used: 0 } };
      state.customers.set(id, customer);
    }
    return customer;
  };
  /** Sets up a customer for a company before it is first seen. */
  const seed = (companyId: string, fields: Partial<Customer>) => {
    const id = `company_${companyId}`;
    const customer = { ...customerFor(id), ...fields };
    state.customers.set(id, customer);
    return customer;
  };
  const balance = (customer: Customer) => {
    const grant = grantOf(customer);
    const included = Math.max(0, grant - customer.usage);
    return {
      feature_id: "selestial_credits",
      granted: grant + customer.purchased,
      remaining: remaining(customer),
      usage: customer.usage + customer.purchasedUsed,
      unlimited: false,
      next_reset_at: customer.periodEnd,
      breakdown: [
        ...(customer.plan ? [{ plan_id: customer.plan, included_grant: grant, prepaid_grant: 0, remaining: included, usage: customer.usage, reset: { interval: "month", resets_at: customer.periodEnd }, expires_at: null }] : []),
        ...(customer.purchased ? [{ plan_id: "credit_top_up", included_grant: 0, prepaid_grant: customer.purchased, remaining: customer.purchased - customer.purchasedUsed, usage: customer.purchasedUsed, reset: { interval: "one_off", resets_at: null }, expires_at: null }] : []),
      ],
    };
  };
  /** Autumn's record. Its invoices only when asked for (`expand`), and without the attach metadata, which only the invoice list carries. */
  const view = (customer: Customer, expand: readonly unknown[] = []) => ({
    id: customer.id,
    env: "sandbox",
    stripe_id: customer.stripeId ?? null,
    subscriptions: [
      ...(customer.plan ? [{ plan_id: customer.plan, status: customer.trialEndsAt && customer.trialEndsAt > Date.now() ? "trialing" : "active", trial_ends_at: customer.trialEndsAt ?? null, past_due: customer.pastDue, canceled_at: customer.canceledAt, expires_at: customer.canceledAt ? customer.periodEnd : null, started_at: customer.startedAt ?? 1, current_period_start: customer.periodEnd - 30 * 86_400_000, current_period_end: customer.periodEnd }] : []),
      ...(customer.scheduled ? [{ plan_id: customer.scheduled, status: "scheduled", past_due: false, canceled_at: null, expires_at: null, started_at: customer.periodEnd, current_period_start: null, current_period_end: null }] : []),
    ],
    balances: { selestial_credits: customer.plan || customer.purchased ? balance(customer) : null, messaging_balance: messagingBalance(customer) },
    ...(expand.includes("invoices") ? { invoices: customer.invoices.map((row) => ({ ...row, metadata: undefined })) } : {}),
  });
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  /** Spends credits: included first, then purchased (Autumn's documented order). */
  const spend = (customer: Customer, credits: number) => {
    const included = Math.max(0, grantOf(customer) - customer.usage);
    const fromIncluded = Math.min(included, credits);
    customer.usage += fromIncluded;
    customer.purchasedUsed += credits - fromIncluded;
  };

  /** What Autumn charges for credits: an approved pack's price per whole pack (one billing unit), or the test price. */
  const creditPrice = (plan: string, quantity: number) => {
    const pack = CREDIT_PACKS.find((row) => row.planId === plan);
    return pack ? Math.round((quantity / pack.credits) * pack.priceCents) / 100 + state.packPriceDrift : quantity * state.topUpPrice;
  };

  let stripeInvoices = 0;
  /** The attach metadata Autumn copies onto the invoice, and the Stripe invoice id it names. */
  const tags = (body: Record<string, unknown>): { stripe_id?: string; metadata?: Record<string, string> } => {
    stripeInvoices += 1;
    const stripe_id = `in_fake${stripeInvoices}`;
    const metadata = body.metadata as Record<string, string> | undefined;
    // Untagged: as an older Autumn answered, with neither the attach metadata nor Stripe's invoice id to match on.
    return state.untaggedInvoices ? {} : { stripe_id, ...(metadata ? { metadata } : {}) };
  };

  /** What a plan costs now: its price, or on an immediate upgrade the difference for the part of the period that is left. */
  const dueNow = (customer: Customer, target: PlanId) => {
    const left = Math.min(1, Math.max(0, (customer.periodEnd - Date.now()) / (30 * 86_400_000)));
    return customer.plan ? Math.round((prices[target] - prices[customer.plan]) * left * 100) / 100 : prices[target];
  };

  /** A purchase takes effect: the plan or funds, and its paid invoice. */
  const purchase = (customer: Customer, body: Record<string, unknown>) => {
    const plan = body.plan_id as string;
    if (plan === "credit_top_up" || plan.startsWith("credit_pack_")) {
      const quantity = Number((body.feature_quantities as { quantity: number }[])[0].quantity);
      const tagged = tags(body);
      const settle = () => {
        customer.purchased += quantity;
        customer.invoices.push({ id: `in_credits_${customer.invoices.length + 1}`, plan_ids: [plan], status: "paid", total: creditPrice(plan, quantity), currency: "usd", created_at: Date.now(), hosted_invoice_url: "https://invoice.stripe.test/credits", ...tagged });
      };
      if (state.deferCredits) state.deferred.push(settle);
      else settle();
      return { customer_id: customer.id, payment_url: null, invoice: { stripe_id: tagged.stripe_id, status: "paid", total: creditPrice(plan, quantity), currency: "usd", hosted_invoice_url: "https://invoice.stripe.test/credits" } };
    }
    if (plan === "messaging_top_up") {
      const quantity = Number((body.feature_quantities as { quantity: number }[])[0].quantity);
      const tagged = tags(body);
      const settle = () => {
        customer.messaging.purchased += quantity;
        customer.invoices.push({ id: `in_msg_${customer.invoices.length + 1}`, plan_ids: [plan], status: "paid", total: quantity / 10_000, currency: "usd", created_at: Date.now(), hosted_invoice_url: "https://invoice.stripe.test/msg", ...tagged });
      };
      if (state.deferCredits) state.deferred.push(settle);
      else settle();
      return { customer_id: customer.id, payment_url: null, invoice: { stripe_id: tagged.stripe_id, status: "paid", total: quantity / 10_000, currency: "usd", hosted_invoice_url: "https://invoice.stripe.test/msg" } };
    }
    const target = plan as PlanId;
    const due = dueNow(customer, target);
    if (body.plan_schedule === "end_of_cycle") customer.scheduled = target;
    else {
      // carry_over_usages keeps what was used this cycle; without it the new plan would start from zero.
      const carry = (body.carry_over_usages as { enabled: boolean } | undefined)?.enabled === true;
      if (!customer.plan) state.subscriptionsMade += 1;
      if (!customer.plan) {
        // A first subscription: its billing period starts now, a month long.
        customer.startedAt = Date.now();
        customer.periodEnd = Date.now() + 30 * 86_400_000;
        customer.canceledAt = null;
      }
      customer.plan = target;
      customer.grant = grants[target];
      if (!carry) customer.usage = 0;
      // A free trial (`free_trial`): the plan now, its first invoice when the trial ends. A free plan is never invoiced.
      const trial = body.free_trial as { duration_length: number } | undefined;
      customer.trialEndsAt = trial ? Date.now() + trial.duration_length * 86_400_000 : null;
      // Paid on a hosted page: the invoice carries the order, and an upgrade's is the prorated amount.
      const hosted = body.redirect_mode === "always";
      const paidNow = hosted ? due : prices[target];
      if (!trial && paidNow > 0) customer.invoices.push({ ...(hosted ? tags(body) : {}), id: `inv_${customer.invoices.length + 1}`, plan_ids: [target], status: "paid", total: paidNow, currency: "usd", created_at: Date.now(), hosted_invoice_url: "https://invoice.stripe.test/1" });
    }
    return { customer_id: customer.id, payment_url: null };
  };
  /** The Owner paid on the payment page: the purchase that was waiting takes effect, as Autumn applies it. */
  const payCheckout = (companyId: string) => {
    const customer = customerFor(`company_${companyId}`);
    const body = state.checkouts.get(customer.id);
    if (!body) throw new Error("No purchase is waiting on the payment page");
    state.checkouts.delete(customer.id);
    customer.cardOnFile = true;
    purchase(customer, body);
  };

  /** What preview_attach says about a page, for a request that asks for one. */
  const offer = (customer: Customer, body: Record<string, unknown>) => (body.redirect_mode === "always" && state.always !== "unknown" ? { redirect_to_checkout: true, checkout_type: customer.cardOnFile ? "autumn_checkout" : "stripe_checkout" } : {});

  /** The Owner finished the newest unpaid page (or the one at `url`): what it sells takes effect. */
  const payPage = (companyId: string, url?: string) => {
    const page = [...state.pages].reverse().find((row) => row.customerId === `company_${companyId}` && !row.paid && (!url || row.url === url));
    if (!page) throw new Error("No payment page is open");
    page.paid = true;
    const customer = customerFor(page.customerId);
    customer.cardOnFile = true;
    purchase(customer, page.body);
    return page;
  };

  const fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const path = new URL(String(input instanceof Request ? input.url : input)).pathname;
    const response = await respond(input, init);
    const lost = state.loseAnswer.indexOf(path);
    if (lost >= 0 && response.status === 200) {
      state.loseAnswer.splice(lost, 1);
      throw new TypeError("the answer was lost on the way back");
    }
    return response;
  }) as typeof globalThis.fetch;

  const respond = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const path = url.pathname;
    const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
    const headers = new Headers(init.headers);
    const key = headers.get("Idempotency-Key");
    state.calls.push({ path, body, key });
    if (!headers.get("Authorization")?.startsWith("Bearer am_sk_test_") || headers.get("x-api-version") !== "2.6.0") return json(401, { code: "unauthorized", message: "Bad key" });
    const failing = state.outage !== "none" && (state.outageOps.length === 0 || state.outageOps.includes(path));
    if (failing && state.outage === "network") throw new TypeError("fetch failed");
    if (failing && state.outage === "server") return json(503, { code: "service_unavailable", message: "Down" });
    if (state.failOnce.includes(path)) {
      state.failOnce.splice(state.failOnce.indexOf(path), 1);
      return json(503, { code: "service_unavailable", message: "Down" });
    }
    if (state.refuseOnce.includes(path)) {
      state.refuseOnce.splice(state.refuseOnce.indexOf(path), 1);
      return json(400, { code: "card_declined", message: "The card was declined." });
    }
    if (key) {
      if (state.keys.has(key)) return json(409, { code: "duplicate_request", message: "Duplicate" });
      state.keys.add(key);
    }
    const customerId = String(body.customer_id ?? "");
    switch (path) {
      case "/v1/customers.get_or_create":
      case "/v1/customers.get":
        return json(200, view(customerFor(customerId), Array.isArray(body.expand) ? body.expand : []));
      case "/v1/invoices.list": {
        if (state.invoiceListMissing) return json(404, { code: "not_found", message: "Not found" });
        const limit = Number(body.limit ?? 50);
        return json(200, { list: [...customerFor(customerId).invoices].reverse().slice(0, limit), next_cursor: null });
      }
      case "/v1/balances.check": {
        const customer = customerFor(customerId);
        if (body.feature_id === "messaging_balance") {
          const want = Number(body.required_balance ?? 1);
          const lock = body.lock as { lock_id: string; expires_at: number; overage_behavior?: string } | undefined;
          if (failing && state.outage === "degraded") return json(202, { allowed: true, customer_id: customerId, balance: null });
          const allowed = lock?.overage_behavior === "overflow" || messagingLeft(customer) >= want;
          if (allowed && lock) state.locks.set(lock.lock_id, { customerId, credits: want, expiresAt: lock.expires_at, finalized: null, properties: (body.properties as Record<string, unknown>) ?? {}, feature: "messaging_balance" });
          return json(200, { allowed, customer_id: customerId, balance: messagingBalance(customer) });
        }
        const want = Number(body.required_balance ?? 1);
        const lock = body.lock as { lock_id: string; expires_at: number } | undefined;
        if (failing && state.outage === "degraded") return json(202, { allowed: true, customer_id: customerId, balance: null });
        const allowed = customer.plan !== null && remaining(customer) >= want;
        if (allowed && lock) state.locks.set(lock.lock_id, { customerId, credits: want, expiresAt: lock.expires_at, finalized: null, properties: (body.properties as Record<string, unknown>) ?? {} });
        return json(200, { allowed, customer_id: customerId, balance: balance(customer) });
      }
      case "/v1/balances.finalize": {
        if (failing && state.outage === "degraded") return json(202, { success: true });
        const lock = state.locks.get(String(body.lock_id));
        if (!lock || lock.customerId !== customerId || lock.finalized !== null || lock.expiresAt <= Date.now()) return json(404, { code: "lock_not_found", message: "No such lock" });
        lock.finalized = body.action === "confirm" ? "confirm" : "release";
        if (lock.finalized === "confirm" && lock.feature === "messaging_balance") customerFor(customerId).messaging.used += body.override_value === undefined ? lock.credits : Number(body.override_value);
        else if (lock.finalized === "confirm") spend(customerFor(customerId), body.override_value === undefined ? lock.credits : Number(body.override_value));
        return json(200, { success: true });
      }
      case "/v1/balances.track": {
        if (failing && state.outage === "degraded") return json(202, { customer_id: customerId, balance: null });
        const customer = customerFor(customerId);
        if (body.feature_id === "messaging_balance") customer.messaging.used += Number(body.value);
        else spend(customer, Number(body.value));
        return json(200, { customer_id: customerId, balance: body.feature_id === "messaging_balance" ? messagingBalance(customer) : balance(customer) });
      }
      case "/v1/billing.preview_attach": {
        const customer = customerFor(customerId);
        const plan = body.plan_id as string;
        if (plan === "messaging_top_up") {
          // $1 per 10,000 units, exactly.
          const quantity = Number((body.feature_quantities as { quantity: number }[])[0].quantity);
          const total = quantity / 10_000;
          return json(200, { currency: "usd", total, subtotal: total, ...offer(customer, body), line_items: [{ display_name: "Messaging funds", total }], plan_activates: "on_payment", incoming: [{ plan_id: plan, effective_at: null }] });
        }
        if (plan === "credit_top_up" || plan.startsWith("credit_pack_")) {
          const quantity = Number((body.feature_quantities as { quantity: number }[])[0].quantity);
          const subtotal = creditPrice(plan, quantity);
          const total = subtotal + (state.tax?.status === "complete" ? state.tax.total : 0);
          return json(200, { currency: "usd", total, subtotal, ...offer(customer, body), line_items: [{ display_name: "Credit top-up", total: subtotal }], plan_activates: "on_payment", incoming: [{ plan_id: plan, effective_at: null }], ...(state.tax ? { tax: state.tax } : {}) });
        }
        const target = plan as PlanId;
        const downgrade = body.plan_schedule === "end_of_cycle";
        // An immediate upgrade is prorated the way Stripe does by default: the price difference for the part of
        // the 30-day period that is left, to the cent. Never a flat difference of the two monthly prices.
        const due = downgrade || body.free_trial ? 0 : dueNow(customer, target);
        return json(200, { currency: "usd", total: due, subtotal: due, ...offer(customer, body), line_items: [{ display_name: `${target} plan`, total: due }], next_cycle: { starts_at: customer.periodEnd, total: prices[target] }, plan_activates: downgrade ? "on_finalize" : "on_payment", resets_usage: false, incoming: [{ plan_id: target, effective_at: downgrade ? customer.periodEnd : null }] });
      }
      case "/v1/billing.attach": {
        const customer = customerFor(customerId);
        if ((body.redirect_mode === "always" && state.always !== "unknown") || state.ignoresSavedCard) {
          if (state.always !== "page" && customer.cardOnFile) {
            const charged = purchase(customer, body) as Record<string, unknown>;
            const last = customer.invoices[customer.invoices.length - 1];
            return json(200, { ...charged, payment_url: state.always === "charges" ? "https://checkout.useautumn.com/c/receipt" : null, invoice: { status: "paid", total: last?.total ?? 0, currency: "usd", hosted_invoice_url: null, stripe_id: last?.stripe_id ?? null } });
          }
          const number = state.pages.length + 1;
          const sessionId = customer.cardOnFile && !state.ignoresSavedCard ? null : `cs_test_page${number}`;
          const url = state.pageUrl ?? (sessionId ? `https://checkout.stripe.com/c/pay/${sessionId}#fidkdWxOYHwnPyd1` : `https://checkout.useautumn.com/c/co_${number}`);
          state.pages.push({ customerId, body, url, sessionId, paid: false });
          return json(200, { customer_id: customerId, payment_url: url, ...(sessionId ? { required_action: { code: "payment_method_required", reason: "Add a card." } } : {}) });
        }
        // A free plan needs no card; a card-required trial does, like any paid plan.
        if (!customer.cardOnFile && prices[(body.plan_id as PlanId)] !== 0) {
          state.checkouts.set(customerId, body);
          // redirect_mode "elements": Autumn makes the Checkout Session for Stripe's embedded form and returns its client secret.
          if (body.redirect_mode === "elements") {
            const secret = `cs_test_fakeform${state.formSecrets.length + 1}_secret_abc123`;
            state.formSecrets.push(secret);
            return json(200, { customer_id: customerId, payment_url: null, client_secret: secret });
          }
          return json(200, { customer_id: customerId, payment_url: "https://checkout.stripe.test/session", required_action: { code: "payment_method_required", reason: "Add a card." } });
        }
        return json(200, purchase(customer, body));
      }
      case "/v1/billing.update": {
        const customer = customerFor(customerId);
        // Autumn's own answer, seen in production on December 9, 2026.
        if (body.cancel_action === "cancel_end_of_cycle" && customer.plan && prices[customer.plan] === 0) return json(400, { code: "invalid_request", message: "Free products do not have billing cycles; use cancel: 'immediately' instead." });
        if (body.cancel_action === "cancel_end_of_cycle") customer.canceledAt = Date.now();
        if (body.cancel_action === "cancel_immediately") {
          customer.plan = null;
          customer.pastDue = false;
          customer.scheduled = null;
        }
        if (body.cancel_action === "uncancel") {
          customer.canceledAt = null;
          customer.scheduled = null;
        }
        return json(200, { customer_id: customerId, payment_url: null });
      }
      case "/v1/customers.update":
        state.billingControls.set(customerId, body.billing_controls);
        return json(200, { id: customerId });
      case "/v1/billing.open_customer_portal":
        return json(200, { customer_id: customerId, url: "https://billing.stripe.test/portal" });
      case "/v1/balances.list_ledger":
        return state.ledger ? json(200, { list: state.ledger, has_more: false, next_cursor: null }) : json(404, { code: "not_found", message: "No history" });
      case "/v1/billing.setup_payment":
        return json(200, { customer_id: customerId, url: "https://checkout.stripe.test/setup" });
      case "/v1/plans.create": {
        const id = String(body.plan_id);
        if (id in prices) return json(409, { code: "duplicate", message: "Plan already exists" });
        const items = (body.items ?? []) as { feature_id: string; included?: number }[];
        prices[id] = Number((body.price as { amount: number } | undefined)?.amount ?? 0);
        grants[id] = Number(items.find((item) => item.feature_id === "selestial_credits")?.included ?? 0);
        state.createdPlans.push(body);
        return json(200, { id, plan_id: id });
      }
      case "/v1/plans.get": {
        const id = String(body.plan_id);
        return id in prices ? json(200, { id, plan_id: id }) : json(404, { code: "not_found", message: "No such plan" });
      }
      case "/v1/plans.list":
        return json(200, { list: state.livePlans });
      case "/v1/features.list":
        return json(200, { list: state.liveFeatures });
      default:
        return json(404, { code: "not_found", message: path });
    }
  };

  /**
   * The billing period ends: a cancellation takes effect, a scheduled plan replaces the active one, and the
   * next period is invoiced at the price of the plan it is on.
   */
  const renew = (companyId: string, periodMs = 30 * 86_400_000) => {
    const customer = customerFor(`company_${companyId}`);
    if (customer.canceledAt) {
      customer.plan = null;
      customer.canceledAt = null;
      customer.scheduled = null;
      return customer;
    }
    if (customer.scheduled) {
      customer.plan = customer.scheduled;
      customer.grant = grants[customer.scheduled];
      customer.scheduled = null;
    }
    customer.usage = 0;
    customer.periodEnd += periodMs;
    if (customer.plan) customer.invoices.push({ id: `inv_${customer.invoices.length + 1}`, plan_ids: [customer.plan], status: "paid", total: prices[customer.plan], currency: "usd", created_at: Date.now(), hosted_invoice_url: "https://invoice.stripe.test/renewal" });
    return customer;
  };

  /** Deferred credit purchases land: their paid invoices and credits appear on Autumn's record. */
  const land = () => {
    for (const settle of state.deferred.splice(0)) settle();
  };
  return { state, fetch, seed, customerFor, remaining, held, messagingLeft, payCheckout, payPage, renew, land };
}
