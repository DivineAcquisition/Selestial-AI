/**
 * A stand-in for the parts of Stripe's API Finance uses, for tests. It keeps accounts, payment intents
 * and refunds the way Stripe's documentation describes, replays a request made again with the same
 * Idempotency-Key, and can lose an answer the ways a network can: before Stripe acted, or after Stripe
 * acted and before the answer arrived (the case that must never become a second charge).
 */
type Intent = {
  id: string;
  account: string;
  amount: number;
  status: "requires_payment_method" | "requires_action" | "requires_capture" | "processing" | "succeeded" | "canceled";
  /** A hold: reserved and not taken until it is captured, once. */
  manual?: boolean;
  received?: number;
  /** Seconds. Null: Stripe didn't say. */
  captureBefore?: number | null;
  currency?: string;
  livemode?: boolean;
  created?: number;
  client_secret: string;
  metadata: Record<string, string>;
  last_payment_error: { message: string } | null;
  fee: number | null;
  disputed: boolean;
  /** The customer and card, on a payment that saves one or charges a saved one. */
  customer?: string;
  payment_method?: string;
};
type Refund = { id: string; account: string; payment_intent: string; amount: number; status: "pending" | "succeeded" | "failed" | "canceled"; metadata: Record<string, string> };

/** A plan subscription on Selestial's own Stripe account, as the stand-in keeps it. Times in seconds, as Stripe sends them. */
export type PlatformSub = {
  id: string;
  customer: string;
  status: string;
  cents: number;
  product: string;
  interval: string;
  currentPeriodEnd: number;
  anchor: number;
  cancelAtPeriodEnd: boolean;
  schedule: string | null;
  /** A card set on the subscription itself (a payment method id), as Checkout can leave it. */
  defaultPaymentMethod?: string | null;
  trialEnd: number | null;
  discounts: { id: string; coupon: string }[];
  metadata: Record<string, string>;
};

export type Loss = { path: RegExp; when: "before" | "after"; times?: number };

/**
 * `cardForEveryCompany`: any company's Stripe customer, looked up by Autumn's id, already exists with a valid card that
 * takes a hold. For suites about something else that start a plan, the way production has a card-reading Stripe key
 * (a new Recruiter start is never attached without its card check: docs/recruiter/14-activation-repairs.md).
 */
export function fakeStripe(options: { cardForEveryCompany?: boolean } = {}) {
  const state = {
    accounts: new Map<string, { id: string; charges_enabled: boolean; payouts_enabled: boolean; details_submitted: boolean; currently_due: string[]; disabled_reason: string | null; name: string; /** Who controls it, as Stripe says, and where it is. */ controller?: "application" | "account"; country?: string }>(),
    /** Signing in with an account a business already has (OAuth): codes Stripe gave, accounts Selestial can no longer reach, and how many times each code was used. */
    oauth: { codes: new Map<string, { account: string; uses: number; livemode: boolean; scope: string }>(), revoked: new Set<string>() },
    intents: new Map<string, Intent>(),
    refunds: new Map<string, Refund>(),
    /** Invoices on the platform's own account (the Selestial plan), by id: what `GET /v1/invoices/:id` answers. */
    invoices: new Map<string, { id: string; status: "draft" | "open" | "paid" | "void" | "uncollectible"; customer: string; created?: number; total?: number; amount_remaining?: number; number?: string; lines?: { data: { description: string; amount: number; quantity?: number }[] }; invoice_pdf?: string; hosted_invoice_url?: string; billing_reason?: string; post_payment_credit_notes_amount?: number; total_discount_amounts?: { amount: number }[]; tax?: number; subtotal?: number; amount_paid?: number; paidWith?: string; payBehavior?: "decline" | "requires_action" | "processing" | "lost_answer"; pi?: { id: string; status: string; client_secret: string } }>(),
    replies: new Map<string, { status: number; body: unknown; asked: string }>(),
    /** Requests Stripe is still working on, by their Idempotency-Key: a second one with the key is answered 409 until it is done. */
    working: new Set<string>(),
    /** Stripe has no default customer portal configuration in this mode, so a portal session without one is refused. */
    portalUnconfigured: false,
    calls: [] as { method: string; path: string; key: string | null; account: string | null }[],
    losses: [] as Loss[],
    /**
     * Selestial's own account (the one Autumn charges plans through): customers with Autumn's id in their
     * metadata, their plan subscriptions, and the coupons put on them (convex/cancellation.ts).
     */
    platform: {
      customers: new Map<string, { id: string; metadata: Record<string, string>; defaultPaymentMethod?: string | null; name?: string | null; email?: string | null; address?: Record<string, string> | null; taxIds?: { id: string; type: string; value: string }[]; preferredLocales?: string[]; customFields?: { name: string; value: string }[] }>(),
      /** Saved cards (payment methods), newest last, as `GET /v1/payment_methods` lists them. */
      cards: new Map<string, { id: string; customer: string; card: { brand: string; last4: string; exp_month: number; exp_year: number; fingerprint: string }; kind?: string; extra?: Record<string, unknown> }>(),
      subscriptions: new Map<string, PlatformSub>(),
      /** SetupIntents for changing the card on file (convex/billingCardUpdate.ts). */
      setupIntents: new Map<string, { id: string; customer: string; status: "requires_payment_method" | "succeeded"; client_secret: string; payment_method: string | null; metadata: Record<string, string> }>(),
      /** Customer billing portal sessions Selestial opened (convex/billing.ts runIntent, "portal"). */
      portalSessions: [] as { id: string; customer: string; returnUrl: string | null; configuration: string | null }[],
      /** Checkout Sessions Autumn made for Stripe's embedded form (lib/billing/checkoutForm.ts), read only by Selestial. */
      checkoutSessions: new Map<string, { id: string; customer: string; status: "open" | "complete" | "expired"; payment_status: "paid" | "unpaid"; livemode: boolean; expires_at: number; invoice: string | null }>(),
      /** Card-check holds on Selestial's own account (convex/billingCardCheck.ts): manual-capture payment intents. */
      holds: new Map<string, { id: string; customer: string; payment_method: string; amount: number; status: "requires_capture" | "canceled" | "requires_action" | "requires_payment_method"; metadata: Record<string, string>; client_secret?: string }>(),
      /** How the bank answers a hold on a payment method: approved unless set here. */
      cardAnswers: new Map<string, "insufficient_funds" | "authentication_required">(),
      coupons: new Map<string, { id: string; percent_off: number; duration: string; duration_in_months: number | null; applies_to: { products: string[] }; max_redemptions: number; metadata: Record<string, string> }>(),
      /** Charges that paid an invoice, and chargebacks on them (convex/billingDisputes.ts). */
      charges: new Map<string, { id: string; customer: string; invoice: string | null }>(),
      disputes: new Map<string, { id: string; charge: string; amount: number; currency: string; reason: string; status: string; created: number; evidence_details: { due_by: number | null } }>(),
      /** Balance transactions, Stripe Tax's status and registrations (convex/staffFinance.ts). */
      balance: [] as { id: string; type: string; reporting_category: string; amount: number; fee: number; net: number; currency: string; created: number }[],
      taxStatus: "pending",
      taxRegistrations: [] as { id: string; country: string; country_options: Record<string, { state?: string }>; status: string }[],
    },
    /** Customers made on companies' own accounts, and how the bank answers their saved cards when nobody is at the page. */
    connected: { customers: new Map<string, { id: string; account: string; metadata: Record<string, string> }>(), cards: new Map<string, { customer: string; account: string }>(), answer: "succeeded" as "succeeded" | "declined" | "authentication_required" | "processing" },
    /**
     * Holds on companies' own accounts (Payment Protection). `answers`: how the bank answers the next holds, first one first,
     * then `held`. `windowHours`: how long a hold lasts, as `capture_before` says; null when Stripe doesn't say.
     */
    holds: {
      answers: [] as ("held" | "authentication_required" | "partial" | "wrong_currency" | { decline: string; advice?: string })[],
      windowHours: 114 as number | null,
      captureRefused: null as string | null,
      setups: new Map<string, { id: string; account: string; customer: string; status: "requires_payment_method" | "succeeded" | "canceled"; client_secret: string; payment_method: string | null; metadata: Record<string, string>; last_setup_error: { message: string } | null }>(),
      labels: new Map<string, { brand: string; last4: string }>(),
    },
    /** New refunds start in this state. */
    refundStatus: "succeeded" as Refund["status"],
    seq: 0,
  };
  const next = (prefix: string) => `${prefix}_${(++state.seq).toString().padStart(6, "0")}`;

  function piBody(pi: Intent) {
    return {
      id: pi.id,
      object: "payment_intent",
      amount: pi.amount,
      amount_received: pi.status === "succeeded" ? (pi.received ?? pi.amount) : 0,
      amount_capturable: pi.status === "requires_capture" ? (pi.received ?? pi.amount) : 0,
      currency: pi.currency ?? "usd",
      capture_method: pi.manual ? "manual" : "automatic",
      created: pi.created,
      status: pi.status,
      client_secret: pi.client_secret,
      livemode: pi.livemode ?? false,
      metadata: pi.metadata,
      last_payment_error: pi.last_payment_error,
      customer: pi.customer ?? null,
      payment_method: pi.payment_method ?? null,
      latest_charge:
        pi.status === "succeeded" || pi.status === "processing" || pi.status === "requires_capture" || (pi.manual && pi.captureBefore !== undefined)
          ? { id: `ch_${pi.id}`, amount_refunded: [...state.refunds.values()].filter((r) => r.payment_intent === pi.id && r.status !== "failed" && r.status !== "canceled").reduce((total, r) => total + r.amount, 0), disputed: pi.disputed, balance_transaction: pi.fee === null ? null : { fee: pi.fee }, payment_method_details: { type: "card", card: { ...(state.holds.labels.get(pi.payment_method ?? "") ?? { brand: "visa", last4: "4242" }), ...(pi.manual ? { capture_before: pi.captureBefore ?? null } : {}) } } }
          : null,
    };
  }

  function subBody(sub: PlatformSub, expandCard = false) {
    return {
      id: sub.id,
      object: "subscription",
      customer: sub.customer,
      status: sub.status,
      livemode: false,
      currency: "usd",
      cancel_at_period_end: sub.cancelAtPeriodEnd,
      billing_cycle_anchor: sub.anchor,
      trial_end: sub.trialEnd,
      schedule: sub.schedule,
      metadata: sub.metadata,
      default_payment_method: sub.defaultPaymentMethod ? (expandCard && state.platform.cards.get(sub.defaultPaymentMethod) ? cardBody(state.platform.cards.get(sub.defaultPaymentMethod)!) : sub.defaultPaymentMethod) : null,
      // Newer API versions keep the period on the item; the code reads either.
      items: { data: [{ id: `si_${sub.id}`, quantity: 1, current_period_end: sub.currentPeriodEnd, price: { id: `price_${sub.product}`, unit_amount: sub.cents, currency: "usd", product: sub.product, recurring: { interval: sub.interval, interval_count: 1, usage_type: "licensed" } } }] },
      discounts: sub.discounts.map((row) => ({ id: row.id, object: "discount", coupon: { id: row.coupon }, source: { coupon: row.coupon } })),
    };
  }

  function cardBody(pm: { id: string; customer: string; card: Record<string, unknown>; kind?: string; extra?: Record<string, unknown> }) {
    if (pm.kind) return { id: pm.id, object: "payment_method", type: pm.kind, customer: pm.customer, billing_details: { name: "Pat Owner", email: "pat@alpha.example" }, [pm.kind]: pm.extra ?? {} };
    return { id: pm.id, object: "payment_method", type: "card", customer: pm.customer, billing_details: { name: "Pat Owner", email: "pat@alpha.example" }, card: pm.card };
  }

  function invoiceBody(row: typeof state.invoices extends Map<string, infer R> ? R : never, expands: string[]) {
    const { paidWith, payBehavior, pi, ...rest } = row;
    void [paidWith, payBehavior];
    return { ...rest, object: "invoice", ...(expands.includes("payment_intent") ? { payment_intent: pi ?? null } : {}) };
  }

  function handlePlatform(method: string, path: string, form: URLSearchParams): { status: number; body: unknown } | null {
    let match: RegExpMatchArray | null;
    const p = state.platform;
    if (method === "GET" && (match = path.match(/^\/v1\/checkout\/sessions\/([^/]+)$/))) {
      const session = p.checkoutSessions.get(match[1]);
      return session ? { status: 200, body: { object: "checkout.session", ...session } } : { status: 404, body: { error: { code: "resource_missing", message: "No such checkout session" } } };
    }
    if (method === "GET" && path === "/v1/customers/search") {
      const wanted = /'([^']+)'$/.exec(form.get("query") ?? "")?.[1];
      const found = [...p.customers.values()].filter((c) => Object.values(c.metadata).includes(wanted ?? "-"));
      if (!found.length && options.cardForEveryCompany && wanted?.startsWith("company_")) {
        const customerId = next("cus");
        p.customers.set(customerId, { id: customerId, metadata: { autumn_id: wanted } });
        const pm = next("pm");
        p.cards.set(pm, { id: pm, customer: customerId, card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2034, fingerprint: "fp_secret" } });
        p.customers.get(customerId)!.defaultPaymentMethod = pm;
        found.push(p.customers.get(customerId)!);
      }
      return { status: 200, body: { data: found } };
    }
    if (method === "GET" && (match = path.match(/^\/v1\/charges\/(ch_\w+)$/)) && p.charges.has(match[1])) {
      const charge = p.charges.get(match[1])!;
      return { status: 200, body: { object: "charge", ...charge } };
    }
    if (method === "GET" && path === "/v1/balance_transactions") return { status: 200, body: { object: "list", data: p.balance, has_more: false } };
    if (method === "GET" && path === "/v1/tax/settings") return { status: 200, body: { object: "tax.settings", status: p.taxStatus, head_office: { address: { country: "US", state: "MD" } } } };
    if (method === "GET" && path === "/v1/tax/registrations") return { status: 200, body: { object: "list", data: p.taxRegistrations, has_more: false } };
    if (method === "GET" && (match = path.match(/^\/v1\/disputes\/(du_\w+)$/))) {
      const dispute = p.disputes.get(match[1]);
      return dispute ? { status: 200, body: { object: "dispute", ...dispute } } : { status: 404, body: { error: { message: "No such dispute" } } };
    }
    if (method === "GET" && (match = path.match(/^\/v1\/customers\/(cus_\w+)$/))) {
      const customer = p.customers.get(match[1]);
      if (!customer) return { status: 404, body: { error: { code: "resource_missing", message: "No such customer" } } };
      const { defaultPaymentMethod, taxIds, preferredLocales, customFields, ...rest } = customer;
      const pm = defaultPaymentMethod ? p.cards.get(defaultPaymentMethod) : undefined;
      const expands = [...form.entries()].filter(([key]) => key.startsWith("expand")).map(([, value]) => value);
      return { status: 200, body: { ...rest, object: "customer", preferred_locales: preferredLocales ?? [], invoice_settings: { custom_fields: customFields?.length ? customFields : null, default_payment_method: pm ? (expands.includes("invoice_settings.default_payment_method") ? cardBody(pm) : pm.id) : null }, ...(expands.includes("tax_ids") ? { tax_ids: { data: taxIds ?? [] } } : {}), ...(expands.includes("tax") ? { tax: { automatic_tax: customer.address?.postal_code ? "supported" : "unrecognized_location" } } : {}) } };
    }
    if ((match = path.match(/^\/v1\/customers\/(cus_\w+)\/tax_ids(?:\/(txi_\w+))?$/))) {
      const customer = p.customers.get(match[1]);
      if (!customer) return { status: 404, body: { error: { code: "resource_missing", message: "No such customer" } } };
      customer.taxIds ??= [];
      if (method === "POST") {
        const value = form.get("value") ?? "";
        if (!/^\d{2}-?\d{7}$/.test(value) && form.get("type") === "us_ein") return { status: 400, body: { error: { code: "tax_id_invalid", message: "Invalid value for us_ein." } } };
        const row = { id: next("txi"), type: form.get("type") ?? "", value };
        customer.taxIds.push(row);
        return { status: 200, body: { ...row, object: "tax_id" } };
      }
      if (method === "DELETE" && match[2]) {
        customer.taxIds = customer.taxIds.filter((row) => row.id !== match![2]);
        return { status: 200, body: { id: match[2], deleted: true } };
      }
    }
    if ((match = path.match(/^\/v1\/payment_methods\/(pm_\w+)(\/detach)?$/))) {
      const pm = p.cards.get(match[1]);
      if (!pm) return { status: 404, body: { error: { code: "resource_missing", message: "No such PaymentMethod" } } };
      if (method === "POST" && match[2]) {
        p.cards.delete(pm.id);
        for (const customer of p.customers.values()) if (customer.defaultPaymentMethod === pm.id) customer.defaultPaymentMethod = null;
        return { status: 200, body: { ...cardBody(pm), customer: null } };
      }
      return { status: 200, body: cardBody(pm) };
    }
    if (method === "GET" && path === "/v1/invoices") {
      const customer = form.get("customer");
      const status = form.get("status");
      const gte = Number(form.get("created[gte]") ?? 0);
      const lt = Number(form.get("created[lt]") ?? Number.MAX_SAFE_INTEGER);
      const all = [...state.invoices.values()]
        .filter((row) => (customer ? row.customer === customer : true) && (status ? row.status === status : true) && (row.created ?? 0) >= gte && (row.created ?? 0) < lt)
        .sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
      if ([...form.entries()].some(([key, value]) => key.startsWith("expand[") && value === "data.customer")) {
        return { status: 200, body: { object: "list", data: all.slice(0, Number(form.get("limit") ?? 10)).map((row) => ({ ...invoiceBody(row, []), customer: p.customers.get(row.customer as string) ?? row.customer })), has_more: false } };
      }
      const after = form.get("starting_after");
      const start = after ? all.findIndex((row) => row.id === after) + 1 : 0;
      const limit = Number(form.get("limit") ?? 10);
      const page = all.slice(start, start + limit);
      return { status: 200, body: { object: "list", data: page.map((row) => invoiceBody(row, [])), has_more: start + limit < all.length } };
    }
    if (method === "GET" && (match = path.match(/^\/v1\/customers\/(cus_\w+)\/payment_methods$/))) {
      const customer = match[1];
      const limit = Number(form.get("limit") ?? 10);
      const rows = [...p.cards.values()].filter((row) => row.customer === customer && (!form.get("type") || form.get("type") === (row.kind ?? "card"))).reverse().slice(0, limit);
      return { status: 200, body: { object: "list", data: rows.map(cardBody) } };
    }
    if (method === "GET" && path === "/v1/payment_methods") {
      const customer = form.get("customer");
      const limit = Number(form.get("limit") ?? 10);
      const rows = [...p.cards.values()].filter((row) => row.customer === customer && form.get("type") === (row.kind ?? "card")).reverse().slice(0, limit);
      return { status: 200, body: { object: "list", data: rows.map(cardBody) } };
    }
    if (method === "GET" && path === "/v1/subscriptions") {
      const expandCard = [...form.entries()].some(([key, value]) => key.startsWith("expand") && value === "data.default_payment_method");
      return { status: 200, body: { data: [...p.subscriptions.values()].filter((sub) => sub.customer === form.get("customer")).map((sub) => subBody(sub, expandCard)) } };
    }
    if ((match = path.match(/^\/v1\/subscriptions\/(sub_\w+)$/))) {
      const sub = p.subscriptions.get(match[1]);
      if (!sub) return { status: 404, body: { error: { code: "resource_missing", message: "No such subscription" } } };
      if (method === "POST") {
        const coupon = form.get("discounts[0][coupon]");
        if (coupon) {
          const known = p.coupons.get(coupon);
          if (!known) return { status: 400, body: { error: { code: "resource_missing", message: "No such coupon" } } };
          // A populated list replaces the subscription's discounts (Stripe's documented behavior).
          sub.discounts = [{ id: next("di"), coupon }];
        }
        for (const [key, value] of form) if (key.startsWith("metadata[")) sub.metadata[key.slice(9, -1)] = value;
        const card = form.get("default_payment_method");
        if (card) sub.defaultPaymentMethod = card;
      }
      return { status: 200, body: subBody(sub) };
    }
    if (method === "POST" && (match = path.match(/^\/v1\/customers\/(cus_\w+)$/))) {
      const customer = p.customers.get(match[1]);
      if (!customer) return { status: 404, body: { error: { code: "resource_missing", message: "No such customer" } } };
      if (form.has("name")) customer.name = form.get("name");
      if (form.has("email")) customer.email = form.get("email");
      if (form.has("address[line1]")) customer.address = Object.fromEntries([...form.entries()].filter(([key]) => key.startsWith("address[")).map(([key, value]) => [key.slice(8, -1), value]));
      if (form.has("preferred_locales")) customer.preferredLocales = [];
      if (form.has("preferred_locales[0]")) customer.preferredLocales = [form.get("preferred_locales[0]")!];
      if (form.has("invoice_settings[custom_fields]")) customer.customFields = [];
      if (form.has("invoice_settings[custom_fields][0][name]")) customer.customFields = [{ name: form.get("invoice_settings[custom_fields][0][name]")!, value: form.get("invoice_settings[custom_fields][0][value]") ?? "" }];
      const card = form.get("invoice_settings[default_payment_method]");
      if (card) {
        if (p.cards.get(card)?.customer !== customer.id) return { status: 400, body: { error: { code: "resource_missing", message: "No such PaymentMethod" } } };
        customer.defaultPaymentMethod = card;
      }
      return { status: 200, body: { id: customer.id, object: "customer" } };
    }
    if (method === "POST" && path === "/v1/billing_portal/sessions") {
      const customer = form.get("customer") ?? "";
      if (!p.customers.has(customer)) return { status: 400, body: { error: { code: "resource_missing", message: "No such customer" } } };
      if (state.portalUnconfigured) return { status: 400, body: { error: { code: "invalid_request_error", message: "No configuration provided and your live mode default configuration has not been created." } } };
      const id = next("bps");
      p.portalSessions.push({ id, customer, returnUrl: form.get("return_url") ?? null, configuration: form.get("configuration") ?? null });
      return { status: 200, body: { id, object: "billing_portal.session", customer, url: `https://billing.stripe.com/p/session/test_${id}` } };
    }
    if (method === "POST" && path === "/v1/setup_intents") {
      const customer = form.get("customer") ?? "";
      if (!p.customers.has(customer)) return { status: 400, body: { error: { code: "resource_missing", message: "No such customer" } } };
      const id = next("seti");
      const metadata: Record<string, string> = {};
      for (const [key, value] of form) if (key.startsWith("metadata[")) metadata[key.slice(9, -1)] = value;
      const row = { id, customer, status: "requires_payment_method" as const, client_secret: `${id}_secret_x`, payment_method: null, metadata };
      p.setupIntents.set(id, row);
      return { status: 200, body: { ...row, object: "setup_intent" } };
    }
    if (method === "GET" && (match = path.match(/^\/v1\/setup_intents\/(seti_\w+)$/))) {
      const row = p.setupIntents.get(match[1]);
      return row ? { status: 200, body: { ...row, object: "setup_intent" } } : { status: 404, body: { error: { code: "resource_missing", message: "No such setupintent" } } };
    }
    if (method === "POST" && (match = path.match(/^\/v1\/invoices\/(in_\w+)\/pay$/))) {
      const invoice = state.invoices.get(match[1]);
      if (!invoice) return { status: 404, body: { error: { code: "resource_missing", message: "No such invoice" } } };
      const pmId = form.get("payment_method");
      if (pmId && p.cards.get(pmId)?.customer !== invoice.customer) return { status: 400, body: { error: { code: "resource_missing", message: "No such PaymentMethod" } } };
      if (invoice.status === "open" && invoice.payBehavior === "decline") return { status: 402, body: { error: { code: "card_declined", message: "Your card was declined." } } };
      if (invoice.status === "open" && invoice.payBehavior === "requires_action") {
        invoice.pi = { id: next("pi"), status: "requires_action", client_secret: "pi_secret_for_bank" };
        return { status: 402, body: { error: { code: "invoice_payment_intent_requires_action", message: "This payment requires additional user action before it can be completed successfully." } } };
      }
      // A bank debit: Stripe takes it and settles it over days. The invoice stays open while it processes.
      if (invoice.status === "open" && invoice.payBehavior === "processing") {
        if (!invoice.pi || invoice.pi.status !== "processing") invoice.pi = { id: next("pi"), status: "processing", client_secret: "pi_secret_processing" };
        invoice.paidWith = pmId ?? undefined;
        return { status: 200, body: invoiceBody(invoice, []) };
      }
      if (invoice.status === "open") Object.assign(invoice, { status: "paid", amount_paid: invoice.total ?? 0, amount_remaining: 0, paidWith: pmId ?? undefined });
      // Stripe took the payment, but its answer never arrives.
      if (invoice.payBehavior === "lost_answer") {
        invoice.payBehavior = undefined;
        return { status: 503, body: { error: { message: "Service unavailable" } } };
      }
      return { status: 200, body: invoiceBody(invoice, []) };
    }
    if (method === "POST" && path === "/v1/coupons") {
      const id = next("coupon");
      const metadata: Record<string, string> = {};
      for (const [key, value] of form) if (key.startsWith("metadata[")) metadata[key.slice(9, -1)] = value;
      const coupon = { id, percent_off: Number(form.get("percent_off")), duration: form.get("duration") ?? "", duration_in_months: form.get("duration_in_months") ? Number(form.get("duration_in_months")) : null, applies_to: { products: form.getAll("applies_to[products][0]") }, max_redemptions: Number(form.get("max_redemptions")), metadata };
      p.coupons.set(id, coupon);
      return { status: 200, body: { ...coupon, object: "coupon" } };
    }
    if (method === "POST" && path === "/v1/payment_intents" && form.get("capture_method") === "manual") {
      const pmId = form.get("payment_method") ?? "";
      const pm = p.cards.get(pmId);
      if (!pm || pm.customer !== form.get("customer")) return { status: 400, body: { error: { code: "resource_missing", message: "No such PaymentMethod" } } };
      const answer = p.cardAnswers.get(pmId);
      const id = next("pi");
      const metadata: Record<string, string> = {};
      for (const [key, value] of form) if (key.startsWith("metadata[")) metadata[key.slice(9, -1)] = value;
      if (answer === "insufficient_funds") return { status: 402, body: { error: { type: "card_error", code: "card_declined", decline_code: "insufficient_funds", message: "Your card has insufficient funds.", payment_intent: { id, status: "requires_payment_method" } } } };
      // Off-session, a bank that wants the cardholder refuses; with the cardholder present (use_stripe_sdk) it asks them.
      if (answer === "authentication_required" && form.get("off_session") === "true") return { status: 402, body: { error: { type: "card_error", code: "authentication_required", message: "Your card was declined. This transaction requires authentication." } } };
      if (answer === "authentication_required") {
        const asking = { id, customer: pm.customer, payment_method: pmId, amount: Number(form.get("amount")), status: "requires_action" as const, metadata, client_secret: `${id}_secret_test` };
        p.holds.set(id, asking);
        return { status: 200, body: { ...asking, object: "payment_intent" } };
      }
      const hold = { id, customer: pm.customer, payment_method: pmId, amount: Number(form.get("amount")), status: "requires_capture" as const, metadata };
      p.holds.set(id, hold);
      return { status: 200, body: { ...hold, object: "payment_intent" } };
    }
    if ((match = path.match(/^\/v1\/payment_intents\/(pi_\w+)(\/cancel)?$/)) && p.holds.has(match[1])) {
      const hold = p.holds.get(match[1])!;
      if (method === "POST" && match[2]) {
        if (hold.status === "canceled") return { status: 400, body: { error: { code: "payment_intent_unexpected_state", message: "This PaymentIntent was already canceled." } } };
        hold.status = "canceled";
      }
      return { status: 200, body: { ...hold, object: "payment_intent" } };
    }
    return null;
  }

  function handle(method: string, path: string, form: URLSearchParams, account: string | null): { status: number; body: unknown } {
    let match: RegExpMatchArray | null;
    if (method === "POST" && path === "/oauth/token") {
      const code = state.oauth.codes.get(form.get("code") ?? "");
      if (!code || form.get("grant_type") !== "authorization_code") return { status: 400, body: { error: "invalid_grant", error_description: "Authorization code does not exist" } };
      code.uses += 1;
      // As Stripe does: a code used twice ends the connection it made.
      if (code.uses > 1) {
        state.oauth.revoked.add(code.account);
        return { status: 400, body: { error: "invalid_grant", error_description: "Authorization code already used" } };
      }
      state.oauth.revoked.delete(code.account);
      return { status: 200, body: { access_token: "sk_test_never_kept", refresh_token: "rt_never_kept", token_type: "bearer", stripe_publishable_key: "pk_test_never_kept", stripe_user_id: code.account, scope: code.scope, livemode: code.livemode } };
    }
    if (method === "POST" && path === "/oauth/deauthorize") {
      const id = form.get("stripe_user_id") ?? "";
      if (!state.accounts.has(id) || state.oauth.revoked.has(id)) return { status: 401, body: { error: "invalid_client", error_description: "This application is not connected to that account" } };
      state.oauth.revoked.add(id);
      return { status: 200, body: { stripe_user_id: id } };
    }
    if (!account) {
      const platform = handlePlatform(method, path, form);
      if (platform) return platform;
    }
    if (method === "POST" && path === "/v1/accounts") {
      const id = next("acct");
      state.accounts.set(id, { id, charges_enabled: false, payouts_enabled: false, details_submitted: false, currently_due: ["external_account"], disabled_reason: null, name: form.get("business_profile[name]") ?? "", controller: "application" });
      return { status: 200, body: accountBody(id) };
    }
    if (method === "POST" && path === "/v1/customers" && account) {
      const id = next("cus");
      state.connected.customers.set(id, { id, account, metadata: { selestial_authorization: form.get("metadata[selestial_authorization]") ?? "" } });
      return { status: 200, body: { id, object: "customer" } };
    }
    if (method === "POST" && path === "/v1/account_links") return { status: 200, body: { url: `https://connect.stripe.com/setup/s/${next("link")}`, expires_at: Math.floor(Date.now() / 1000) + 300 } };
    if (method === "GET" && (match = path.match(/^\/v1\/accounts\/(acct_\w+)$/))) {
      return state.accounts.has(match[1]) && !state.oauth.revoked.has(match[1]) ? { status: 200, body: accountBody(match[1]) } : { status: 403, body: { error: { message: "No access" } } };
    }
    if (method === "GET" && (match = path.match(/^\/v1\/invoices\/(in_\w+)$/))) {
      const invoice = state.invoices.get(match[1]);
      const expands = [...form.entries()].filter(([key]) => key.startsWith("expand")).map(([, value]) => value);
      return invoice ? { status: 200, body: invoiceBody(invoice, expands) } : { status: 404, body: { error: { code: "resource_missing", message: "No such invoice" } } };
    }
    if (method === "POST" && path === "/v1/payment_intents") {
      const id = next("pi");
      const metadata: Record<string, string> = {};
      for (const [key, value] of form) if (key.startsWith("metadata[")) metadata[key.slice(9, -1)] = value;
      const pi: Intent = { id, account: account ?? "", amount: Number(form.get("amount")), status: "requires_payment_method", client_secret: `${id}_secret_test`, metadata, last_payment_error: null, fee: null, disputed: false };
      const customer = form.get("customer");
      if (customer && state.connected.customers.get(customer)?.account !== account) return { status: 400, body: { error: { code: "resource_missing", message: "No such customer" } } };
      if (customer) pi.customer = customer;
      pi.created = Math.floor(Date.now() / 1000);
      if (form.get("capture_method") === "manual") {
        pi.manual = true;
        state.intents.set(id, pi);
        if (form.get("off_session") !== "true") return { status: 200, body: piBody(pi) };
        const card = state.connected.cards.get(form.get("payment_method") ?? "");
        if (!card || card.customer !== customer || card.account !== account) return { status: 400, body: { error: { code: "resource_missing", message: "No such PaymentMethod" } } };
        pi.payment_method = form.get("payment_method")!;
        const answer = state.holds.answers.shift() ?? "held";
        if (answer === "authentication_required" || typeof answer === "object") {
          const code = answer === "authentication_required" ? answer : answer.decline;
          pi.last_payment_error = { message: code === "authentication_required" ? "This transaction requires authentication." : "Your card was declined." };
          return { status: 402, body: { error: { type: "card_error", code: code === "authentication_required" ? code : code === "expired_card" ? code : "card_declined", decline_code: code, ...(typeof answer === "object" && answer.advice ? { advice_code: answer.advice } : {}), message: pi.last_payment_error.message, payment_intent: piBody(pi) } } };
        }
        reserve(pi);
        if (answer === "partial") pi.received = Math.floor(pi.amount * 0.7);
        if (answer === "wrong_currency") pi.currency = "cad";
        return { status: 200, body: piBody(pi) };
      }
      if (form.get("off_session") === "true") {
        const card = state.connected.cards.get(form.get("payment_method") ?? "");
        if (!card || card.customer !== customer || card.account !== account) return { status: 400, body: { error: { code: "resource_missing", message: "No such PaymentMethod" } } };
        pi.payment_method = form.get("payment_method")!;
        const answer = state.connected.answer;
        if (answer === "declined" || answer === "authentication_required") {
          pi.last_payment_error = { message: answer === "declined" ? "Your card was declined." : "This transaction requires authentication." };
          state.intents.set(id, pi);
          return { status: 402, body: { error: { type: "card_error", code: answer === "declined" ? "card_declined" : "authentication_required", message: pi.last_payment_error.message, payment_intent: piBody(pi) } } };
        }
        pi.status = answer;
        if (answer === "succeeded") pi.fee = Math.round(pi.amount * 0.029) + 30;
      }
      state.intents.set(id, pi);
      return { status: 200, body: piBody(pi) };
    }
    if (method === "GET" && path === "/v1/payment_intents/search") {
      const query = form.get("query") ?? "";
      const wanted = /'([^']+)'$/.exec(query)?.[1];
      return { status: 200, body: { data: [...state.intents.values()].filter((pi) => pi.account === account && pi.metadata.selestial_payment === wanted && !state.working.has(`selestial-payment-${wanted}`)).map(piBody) } };
    }
    if (method === "GET" && path === "/v1/payment_intents") {
      expireHolds();
      return { status: 200, body: { data: [...state.intents.values()].filter((pi) => pi.account === account && pi.customer === form.get("customer")).reverse().map(piBody) } };
    }
    if (account && method === "POST" && path === "/v1/setup_intents") {
      const id = next("seti");
      const customer = form.get("customer") ?? "";
      if (state.connected.customers.get(customer)?.account !== account) return { status: 400, body: { error: { code: "resource_missing", message: "No such customer" } } };
      const metadata: Record<string, string> = {};
      for (const [key, value] of form) if (key.startsWith("metadata[")) metadata[key.slice(9, -1)] = value;
      const row = { id, account, customer, status: "requires_payment_method" as const, client_secret: `${id}_secret_x`, payment_method: null, metadata, last_setup_error: null };
      state.holds.setups.set(id, row);
      return { status: 200, body: { ...row, object: "setup_intent", livemode: false } };
    }
    if (account && (match = path.match(/^\/v1\/setup_intents\/(seti_\w+)(\/cancel)?$/))) {
      const row = state.holds.setups.get(match[1]);
      if (!row || row.account !== account) return { status: 404, body: { error: { code: "resource_missing", message: "No such setupintent" } } };
      if (method === "POST" && match[2]) {
        if (row.status === "succeeded") return { status: 400, body: { error: { code: "setup_intent_unexpected_state", message: "Cannot cancel" } } };
        row.status = "canceled";
      }
      return { status: 200, body: { ...row, object: "setup_intent", livemode: false, payment_method: row.payment_method ? { id: row.payment_method, card: state.holds.labels.get(row.payment_method) ?? { brand: "visa", last4: "4242" } } : null } };
    }
    if (method === "POST" && (match = path.match(/^\/v1\/payment_intents\/(pi_\w+)\/capture$/))) {
      expireHolds();
      const pi = state.intents.get(match[1]);
      if (!pi || pi.account !== account) return { status: 404, body: { error: { message: "No such payment_intent" } } };
      if (state.holds.captureRefused) return { status: 400, body: { error: { code: "charge_exceeds_transaction_limit", message: state.holds.captureRefused } } };
      const amount = Number(form.get("amount_to_capture") ?? pi.received ?? pi.amount);
      if (pi.status !== "requires_capture") return { status: 400, body: { error: { code: "payment_intent_unexpected_state", message: `This PaymentIntent could not be captured because it has a status of ${pi.status}.` } } };
      if (amount > (pi.received ?? pi.amount)) return { status: 400, body: { error: { code: "amount_too_large", message: "The amount is more than was authorized." } } };
      Object.assign(pi, { status: "succeeded", received: amount, fee: Math.round(amount * 0.029) + 30 });
      return { status: 200, body: piBody(pi) };
    }
    if ((match = path.match(/^\/v1\/payment_intents\/(pi_\w+)(\/cancel)?$/))) {
      expireHolds();
      const pi = state.intents.get(match[1]);
      if (!pi || pi.account !== account) return { status: 404, body: { error: { message: "No such payment_intent" } } };
      if (method === "POST" && match[2]) {
        if (!["requires_payment_method", "requires_action", "requires_capture"].includes(pi.status)) return { status: 400, body: { error: { code: "payment_intent_unexpected_state", message: "Cannot cancel" } } };
        pi.status = "canceled";
      }
      return { status: 200, body: piBody(pi) };
    }
    if (method === "POST" && path === "/v1/refunds") {
      const pi = state.intents.get(form.get("payment_intent") ?? "");
      if (!pi || pi.account !== account || pi.status !== "succeeded") return { status: 400, body: { error: { code: "charge_not_refundable", message: "This payment can't be refunded." } } };
      const id = next("re");
      const refund: Refund = { id, account: account ?? "", payment_intent: pi.id, amount: Number(form.get("amount")), status: state.refundStatus, metadata: { selestial_refund: form.get("metadata[selestial_refund]") ?? "" } };
      state.refunds.set(id, refund);
      return { status: 200, body: { ...refund, object: "refund" } };
    }
    if (method === "GET" && path === "/v1/refunds") {
      return { status: 200, body: { data: [...state.refunds.values()].filter((r) => r.account === account && r.payment_intent === form.get("payment_intent")) } };
    }
    if (method === "GET" && (match = path.match(/^\/v1\/refunds\/(re_\w+)$/))) {
      const refund = state.refunds.get(match[1]);
      return refund && refund.account === account ? { status: 200, body: { ...refund, object: "refund" } } : { status: 404, body: { error: { message: "No such refund" } } };
    }
    return { status: 404, body: { error: { message: `Unknown route ${method} ${path}` } } };
  }

  /** The bank set the money aside, for as long as this card's network keeps it. */
  function reserve(pi: Intent) {
    pi.status = "requires_capture";
    pi.last_payment_error = null;
    pi.captureBefore = state.holds.windowHours === null ? null : Math.floor(Date.now() / 1000) + state.holds.windowHours * 3600;
  }
  /** What the network does at the deadline: the hold is let go and the payment is canceled. */
  function expireHolds() {
    for (const pi of state.intents.values()) if (pi.status === "requires_capture" && pi.captureBefore && pi.captureBefore * 1000 <= Date.now()) pi.status = "canceled";
  }

  function accountBody(id: string) {
    const a = state.accounts.get(id)!;
    return { id, object: "account", charges_enabled: a.charges_enabled, payouts_enabled: a.payouts_enabled, details_submitted: a.details_submitted, ...(a.controller ? { controller: a.controller === "application" ? { type: "application", is_controller: true } : { type: "account" } } : {}), country: a.country ?? "US", business_profile: { name: a.name }, requirements: { currently_due: a.currently_due, past_due: [], disabled_reason: a.disabled_reason } };
  }

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const key = headers.get("Idempotency-Key");
    const account = headers.get("Stripe-Account");
    const form = new URLSearchParams(method === "GET" ? url.search : String(init?.body ?? ""));
    state.calls.push({ method, path: url.pathname, key, account });
    const loss = state.losses.find((l) => l.path.test(`${method} ${url.pathname}`));
    if (loss) {
      loss.times = (loss.times ?? 1) - 1;
      if (loss.times <= 0) state.losses.splice(state.losses.indexOf(loss), 1);
      if (loss.when === "before") throw new TypeError("network error");
    }
    let reply: { status: number; body: unknown };
    const asked = `${method} ${url.pathname} ${[...form.entries()].map(([name, value]) => `${name}=${value}`).sort().join("&")}`;
    const before = key ? state.replies.get(key) : undefined;
    if (key && state.working.has(key)) reply = { status: 409, body: { error: { type: "idempotency_error", code: "idempotency_key_in_use", message: "There is currently another in-progress request using this Idempotent Key." } } };
    // Stripe replays its first answer only to the very same request: the same key with other words is refused.
    else if (before && before.asked !== asked) reply = { status: 400, body: { error: { type: "idempotency_error", message: "Keys for idempotent requests can only be used with the same parameters they were first used with." } } };
    else if (before) reply = before;
    else {
      reply = handle(method, url.pathname, form, account);
      if (key && reply.status < 500) state.replies.set(key, { ...reply, asked });
    }
    if (loss?.when === "after") throw new TypeError("connection reset after the request was sent");
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } });
  };

  return {
    state,
    fetch,
    /** The customer finished the form that saves a card on the company's account, with this card. */
    saveCard(setupIntentId: string, card: { brand?: string; last4?: string } = {}) {
      const row = state.holds.setups.get(setupIntentId)!;
      const id = next("pm");
      state.connected.cards.set(id, { customer: row.customer, account: row.account });
      state.holds.labels.set(id, { brand: card.brand ?? "visa", last4: card.last4 ?? "4242" });
      Object.assign(row, { status: "succeeded", payment_method: id });
      return id;
    },
    /** The customer approved a hold on their own page, with a card of their choice; or their bank said no there too. */
    approveHold(intentId: string, ok = true, card: { brand?: string; last4?: string } = {}) {
      const pi = state.intents.get(intentId)!;
      if (!ok) {
        pi.last_payment_error = { message: "Your card was declined." };
        return;
      }
      const id = next("pm");
      state.connected.cards.set(id, { customer: pi.customer!, account: pi.account });
      state.holds.labels.set(id, { brand: card.brand ?? "visa", last4: card.last4 ?? "4242" });
      pi.payment_method = id;
      reserve(pi);
    },
    /** What the company's account really shows for holds: reserved now, taken, and let go. The provider's own books. */
    holdBooks(account?: string) {
      expireHolds();
      const all = [...state.intents.values()].filter((pi) => pi.manual && (!account || pi.account === account));
      return { reserved: all.filter((pi) => pi.status === "requires_capture").map((pi) => pi.received ?? pi.amount), taken: all.filter((pi) => pi.status === "succeeded").map((pi) => pi.received!), released: all.filter((pi) => pi.status === "canceled" && pi.captureBefore !== undefined).length };
    },
    /** The cardholder finished (or failed) the bank's approval step for a hold, as Stripe.js would leave it. */
    authenticateHold(intentId: string, approved: boolean) {
      const hold = state.platform.holds.get(intentId)!;
      hold.status = approved ? "requires_capture" : "requires_payment_method";
    },
    /** Stripe finished onboarding the account. */
    activate(accountId: string) {
      const a = state.accounts.get(accountId)!;
      Object.assign(a, { charges_enabled: true, payouts_enabled: true, details_submitted: true, currently_due: [] });
    },
    /** The customer paid in Stripe's form: the payment intent moves on, as Stripe would move it. */
    settle(intentId: string, status: "processing" | "succeeded" | "declined", fee = 501) {
      const pi = state.intents.get(intentId)!;
      if (status === "declined") {
        pi.status = "requires_payment_method";
        pi.last_payment_error = { message: "Your card was declined." };
      } else {
        pi.status = status;
        pi.last_payment_error = null;
        pi.fee = status === "succeeded" ? fee : null;
        // A payment made for a customer keeps what it was paid with, as `setup_future_usage` asks.
        if (status === "succeeded" && pi.customer && !pi.payment_method) {
          pi.payment_method = `pm_${pi.id}`;
          state.connected.cards.set(pi.payment_method, { customer: pi.customer, account: pi.account });
        }
      }
    },
    /**
     * A plan subscription for a company on Selestial's own account, the way Autumn makes it: a Stripe customer
     * whose metadata names Autumn's customer id, and one monthly base price.
     */
    planSubscription(companyId: string, fields: { cents: number; periodEnd: number; product?: string; status?: string; interval?: string; discounts?: { id: string; coupon: string }[]; schedule?: string | null; cancelAtPeriodEnd?: boolean; trialEnd?: number | null; anchor?: number }) {
      const customerId = next("cus");
      state.platform.customers.set(customerId, { id: customerId, metadata: { autumn_id: `company_${companyId}` } });
      const id = next("sub");
      const sub: PlatformSub = { id, customer: customerId, status: fields.status ?? "active", cents: fields.cents, product: fields.product ?? `prod_${fields.cents}`, interval: fields.interval ?? "month", currentPeriodEnd: Math.floor(fields.periodEnd / 1000), anchor: Math.floor((fields.anchor ?? fields.periodEnd) / 1000), cancelAtPeriodEnd: fields.cancelAtPeriodEnd ?? false, schedule: fields.schedule ?? null, trialEnd: fields.trialEnd ?? null, discounts: fields.discounts ?? [], metadata: {} };
      state.platform.subscriptions.set(id, sub);
      return sub;
    },
    /** A chargeback on a payment to Selestial: the charge that paid `invoiceId`, disputed by the cardholder's bank. */
    platformDispute(customerId: string, invoiceId: string | null, fields: { cents: number; status?: string; reason?: string; dueBy?: number }) {
      const chargeId = next("ch");
      state.platform.charges.set(chargeId, { id: chargeId, customer: customerId, invoice: invoiceId });
      const id = next("du");
      state.platform.disputes.set(id, { id, charge: chargeId, amount: fields.cents, currency: "usd", reason: fields.reason ?? "fraudulent", status: fields.status ?? "needs_response", created: Math.floor(Date.now() / 1000), evidence_details: { due_by: fields.dueBy ? Math.floor(fields.dueBy / 1000) : null } });
      return id;
    },
    /** The bank moved a dispute on (under_review, won, lost). */
    disputeStatus(disputeId: string, status: string) {
      state.platform.disputes.get(disputeId)!.status = status;
    },
    /** A Stripe customer for a company on Selestial's own account, the way Autumn makes it, with no card yet. */
    platformCustomer(companyId: string) {
      const customerId = next("cus");
      state.platform.customers.set(customerId, { id: customerId, metadata: { autumn_id: `company_${companyId}` } });
      return customerId;
    },
    /** A saved card on that customer; `asDefault` also makes it the default payment method for invoices. */
    addCard(customerId: string, card: { brand?: string; last4: string; expMonth: number; expYear: number }, asDefault = true) {
      const id = next("pm");
      state.platform.cards.set(id, { id, customer: customerId, card: { brand: card.brand ?? "visa", last4: card.last4, exp_month: card.expMonth, exp_year: card.expYear, fingerprint: "fp_secret" } });
      if (asDefault) state.platform.customers.get(customerId)!.defaultPaymentMethod = id;
      return id;
    },
    /** A saved payment method that isn't a card (Stripe Link, a bank account), the way Checkout can save one. */
    addPaymentMethod(customerId: string, kind: "link" | "us_bank_account", extra: Record<string, unknown> = {}, asDefault = false) {
      const id = next("pm");
      state.platform.cards.set(id, { id, customer: customerId, card: { brand: "", last4: "", exp_month: 0, exp_year: 0, fingerprint: "" }, kind, extra });
      if (asDefault) state.platform.customers.get(customerId)!.defaultPaymentMethod = id;
      return id;
    },
    /** The Owner filled in Stripe's card form and Stripe accepted it: the card is attached, the SetupIntent succeeded. */
    completeSetup(setupIntentId: string, card: { brand?: string; last4: string; expMonth: number; expYear: number }) {
      const row = state.platform.setupIntents.get(setupIntentId)!;
      const id = next("pm");
      state.platform.cards.set(id, { id, customer: row.customer, card: { brand: card.brand ?? "visa", last4: card.last4, exp_month: card.expMonth, exp_year: card.expYear, fingerprint: "fp_secret" } });
      Object.assign(row, { status: "succeeded", payment_method: id });
      return id;
    },
    /** The Checkout Session behind a client secret Autumn handed out, open and unpaid, for `customerId`. */
    checkoutSession(clientSecret: string, customerId: string, fields: { livemode?: boolean } = {}) {
      const id = clientSecret.split("_secret_")[0];
      state.platform.checkoutSessions.set(id, { id, customer: customerId, status: "open", payment_status: "unpaid", livemode: fields.livemode ?? false, expires_at: Math.floor(Date.now() / 1000) + 86_400, invoice: null });
      return id;
    },
    /** The Owner paid in the form: Stripe completes the session, paid, with the invoice Autumn's purchase made. */
    completeCheckoutSession(sessionId: string, invoiceId: string | null = null) {
      Object.assign(state.platform.checkoutSessions.get(sessionId)!, { status: "complete", payment_status: "paid", invoice: invoiceId });
    },
    /** Nobody paid: Stripe expires the session. */
    expireCheckoutSession(sessionId: string) {
      Object.assign(state.platform.checkoutSessions.get(sessionId)!, { status: "expired" });
    },
    /** A Selestial invoice on the platform account, as Autumn would have made it. Times in milliseconds. */
    platformInvoice(customerId: string, fields: { status?: "open" | "paid" | "void" | "draft"; cents: number; createdAt: number; label?: string; payBehavior?: "decline" | "requires_action" | "processing" | "lost_answer"; reason?: string; id?: string }) {
      const id = fields.id ?? next("in");
      const open = (fields.status ?? "open") === "open";
      state.invoices.set(id, {
        id,
        customer: customerId,
        status: fields.status ?? "open",
        created: Math.floor(fields.createdAt / 1000),
        number: `SEL-${id.slice(-4)}`,
        subtotal: fields.cents,
        total: fields.cents,
        tax: 0,
        amount_paid: open ? 0 : fields.cents,
        amount_remaining: open ? fields.cents : 0,
        billing_reason: fields.reason ?? "manual",
        lines: { data: [{ description: fields.label ?? "Operate plan", amount: fields.cents, quantity: 1 }] },
        invoice_pdf: `https://pay.stripe.com/invoice/${id}/pdf`,
        hosted_invoice_url: `https://invoice.stripe.com/i/${id}`,
        payBehavior: fields.payBehavior,
      });
      return id;
    },
    /** The Owner approved the payment with their bank (3-D Secure): Stripe settles the invoice. */
    approveInvoice(invoiceId: string) {
      const invoice = state.invoices.get(invoiceId)!;
      Object.assign(invoice, { status: "paid", amount_paid: invoice.total ?? 0, amount_remaining: 0, payBehavior: undefined });
      if (invoice.pi) invoice.pi.status = "succeeded";
    },
    /** A processing bank debit settles: Stripe marks the invoice paid, or the bank fails it and the invoice is open again. */
    settleProcessing(invoiceId: string, outcome: "succeeded" | "failed") {
      const invoice = state.invoices.get(invoiceId)!;
      if (outcome === "succeeded") {
        Object.assign(invoice, { status: "paid", amount_paid: invoice.total ?? 0, amount_remaining: 0, payBehavior: undefined });
        if (invoice.pi) invoice.pi.status = "succeeded";
      } else {
        invoice.payBehavior = undefined;
        if (invoice.pi) invoice.pi.status = "requires_payment_method";
      }
    },
    /** The company refunded a payment in its own Stripe Dashboard: a refund without Selestial's mark. */
    refundInDashboard(intentId: string, amount: number, status: Refund["status"] = "succeeded") {
      const pi = state.intents.get(intentId)!;
      const id = next("re");
      state.refunds.set(id, { id, account: pi.account, payment_intent: pi.id, amount, status, metadata: {} });
      return id;
    },
    intentsFor(paymentId: string) {
      return [...state.intents.values()].filter((pi) => pi.metadata.selestial_payment === paymentId);
    },
  };
}
