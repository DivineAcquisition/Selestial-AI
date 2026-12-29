/**
 * A stand-in for the parts of Square's API Finance uses, for tests (docs/finance/square.md). It keeps
 * merchants, their OAuth tokens, locations, payment links and their orders, payments and refunds the way
 * Square's documentation describes: a link makes a DRAFT order that turns OPEN when paid, deleting a link
 * cancels its order, a refund is matched to its payment by id, and a request made again with the same
 * idempotency key is answered with the first answer. It can also lose an answer the ways a network can:
 * before Square acted, or after Square acted and before the answer arrived.
 */
import { SQUARE_CARD_SCOPES, SQUARE_SCOPES } from "../convex/lib/finance/square";

type Money = { amount: number; currency: string };
type Location = { id: string; name: string; status: "ACTIVE" | "INACTIVE"; currency: string; capabilities: string[] };
type Merchant = { id: string; business_name: string; country: string; locations: Location[]; revoked: boolean; refreshToken: string; accessTokens: Set<string> };
type Order = { id: string; location_id: string; reference_id: string; state: "DRAFT" | "OPEN" | "CANCELED"; line_items: { name: string; base_price_money: Money }[]; tenders: { id: string; payment_id: string }[]; total: number; merchant: string };
type Link = { id: string; version: number; order_id: string; url: string; description: string; merchant: string; redirect_url: string };
type Payment = { id: string; status: "COMPLETED" | "APPROVED" | "PENDING" | "FAILED" | "CANCELED"; order_id: string; location_id: string; amount: number; currency: string; fee: number | null; refunded: number; refund_ids: string[]; merchant: string; reference_id?: string; customer_id?: string; note?: string; until?: number; version?: number; approved?: number; label?: { card_brand: string; last_4: string } };
type Refund = { id: string; status: "PENDING" | "COMPLETED" | "REJECTED" | "FAILED"; payment_id: string; amount: number; merchant: string; reason: string };

export type Loss = { path: RegExp; when: "before" | "after"; times?: number };

export function fakeSquare() {
  const state = {
    merchants: new Map<string, Merchant>(),
    /** One-time OAuth codes and the merchant each authorizes. */
    codes: new Map<string, string>(),
    links: new Map<string, Link>(),
    orders: new Map<string, Order>(),
    payments: new Map<string, Payment>(),
    refunds: new Map<string, Refund>(),
    replies: new Map<string, { status: number; body: unknown; asked: string }>(),
    calls: [] as { method: string; path: string; key: string | null; token: string | null }[],
    losses: [] as Loss[],
    /** What a connection may do. A company that connected before cards were kept has no customer permissions. */
    scopes: [...SQUARE_SCOPES, ...SQUARE_CARD_SCOPES] as string[],
    customers: new Map<string, { id: string; merchant: string; reference_id: string }>(),
    /** Kept cards. `answers`: what the bank says to the next payments with one, in order; after them it is approved. */
    cards: new Map<string, { id: string; merchant: string; customer_id: string; card_brand: string; last_4: string; enabled: boolean }>(),
    usedSources: new Set<string>(),
    holds: { answers: [] as string[], hours: 168, refuseLower: false, refuseComplete: null as string | null },
    /** New refunds start in this state. */
    refundStatus: "COMPLETED" as Refund["status"],
    /** Access tokens expire this long after they are issued. */
    tokenLife: 30 * 24 * 3_600_000,
    seq: 0,
  };
  const next = (prefix: string) => `${prefix}${(++state.seq).toString().padStart(6, "0")}`;
  const iso = (ms: number) => new Date(ms).toISOString();

  function merchantFor(token: string | null): Merchant | null {
    if (!token) return null;
    for (const merchant of state.merchants.values()) if (!merchant.revoked && merchant.accessTokens.has(token)) return merchant;
    return null;
  }

  const unauthorized = { status: 401, body: { errors: [{ category: "AUTHENTICATION_ERROR", code: "UNAUTHORIZED", detail: "This request could not be authorized." }] } };
  const notFound = { status: 404, body: { errors: [{ category: "INVALID_REQUEST_ERROR", code: "NOT_FOUND", detail: "Not found." }] } };

  function paymentBody(p: Payment) {
    return {
      id: p.id,
      status: p.status,
      order_id: p.order_id,
      location_id: p.location_id,
      amount_money: { amount: p.amount, currency: p.currency },
      total_money: { amount: p.amount, currency: p.currency },
      ...(p.refunded ? { refunded_money: { amount: p.refunded, currency: p.currency } } : {}),
      ...(p.fee !== null ? { processing_fee: [{ type: "INITIAL", amount_money: { amount: p.fee, currency: p.currency } }] } : {}),
      receipt_url: `https://squareup.com/receipt/preview/${p.id}`,
      source_type: "CARD",
      card_details: { status: p.status === "FAILED" ? "FAILED" : p.status === "APPROVED" ? "AUTHORIZED" : "CAPTURED", card: p.label ?? { card_brand: "VISA", last_4: "1111" } },
      ...(p.reference_id ? { reference_id: p.reference_id } : {}),
      ...(p.customer_id ? { customer_id: p.customer_id } : {}),
      ...(p.until !== undefined ? { delayed_until: iso(p.until), delay_action: "CANCEL", approved_money: { amount: p.approved ?? p.amount, currency: p.currency }, capabilities: state.holds.refuseLower ? [] : ["EDIT_AMOUNT_UP", "EDIT_AMOUNT_DOWN"], version_token: `v${p.version ?? 1}-${p.id}` } : {}),
      refund_ids: p.refund_ids,
    };
  }
  const refundBody = (r: Refund) => ({ id: r.id, status: r.status, payment_id: r.payment_id, amount_money: { amount: r.amount, currency: "USD" }, reason: r.reason });
  const linkBody = (l: Link) => ({ id: l.id, version: l.version, order_id: l.order_id, url: l.url, long_url: `${l.url}?long=1`, description: l.description });

  /** Square cancels an approved payment nobody completed in time. */
  function expireHolds() {
    for (const p of state.payments.values()) if (p.status === "APPROVED" && p.until !== undefined && p.until <= Date.now()) p.status = "CANCELED";
  }

  function handle(method: string, path: string, body: Record<string, unknown> | null, token: string | null, client: string | null): { status: number; body: unknown } {
    let match: RegExpMatchArray | null;
    if (method === "POST" && path === "/oauth2/token") {
      if (!body?.client_secret) return { status: 401, body: { message: "Client secret missing.", type: "unauthorized" } };
      if (body.grant_type === "authorization_code") {
        const merchantId = state.codes.get(String(body.code));
        if (!merchantId) return { status: 401, body: { message: "Authorization code is invalid or expired.", type: "unauthorized" } };
        state.codes.delete(String(body.code));
        const merchant = state.merchants.get(merchantId)!;
        merchant.revoked = false;
        const access = next("EAAAtok");
        merchant.accessTokens.add(access);
        return { status: 200, body: { access_token: access, token_type: "bearer", expires_at: iso(Date.now() + state.tokenLife), merchant_id: merchant.id, refresh_token: merchant.refreshToken } };
      }
      if (body.grant_type === "refresh_token") {
        const merchant = [...state.merchants.values()].find((m) => m.refreshToken === body.refresh_token);
        if (!merchant || merchant.revoked) return { status: 401, body: { message: "The refresh token is invalid.", type: "unauthorized" } };
        const access = next("EAAAtok");
        merchant.accessTokens.add(access);
        return { status: 200, body: { access_token: access, token_type: "bearer", expires_at: iso(Date.now() + state.tokenLife), merchant_id: merchant.id, refresh_token: merchant.refreshToken } };
      }
      return { status: 400, body: { message: "Unsupported grant.", type: "bad_request" } };
    }
    if (method === "POST" && path === "/oauth2/revoke") {
      if (!client) return unauthorized;
      const merchant = state.merchants.get(String(body?.merchant_id));
      if (merchant) {
        merchant.revoked = true;
        merchant.accessTokens.clear();
      }
      return { status: 200, body: { success: true } };
    }
    const merchant = merchantFor(token);
    if (!merchant) return unauthorized;
    if (method === "POST" && path === "/oauth2/token/status") return { status: 200, body: { scopes: state.scopes, merchant_id: merchant.id, client_id: "sandbox-sq0idb-fake" } };
    const allowed = (scope: string) => state.scopes.includes(scope);
    const noScope = { status: 403, body: { errors: [{ category: "AUTHENTICATION_ERROR", code: "INSUFFICIENT_SCOPES", detail: "The merchant has not given your application sufficient permissions to do that." }] } };
    const declined = (code: string) => ({ status: 400, body: { errors: [{ category: "PAYMENT_METHOD_ERROR", code, detail: `Authorization error: '${code}'` }] } });
    expireHolds();
    if (method === "POST" && path === "/v2/customers") {
      if (!allowed("CUSTOMERS_WRITE")) return noScope;
      if (String(body!.email_address ?? "").endsWith(".con")) return { status: 400, body: { errors: [{ code: "INVALID_EMAIL_ADDRESS", detail: "Invalid email address." }] } };
      const row = { id: next("CUS"), merchant: merchant.id, reference_id: String(body!.reference_id ?? "") };
      state.customers.set(row.id, row);
      return { status: 200, body: { customer: row } };
    }
    if (method === "POST" && path === "/v2/cards") {
      if (!allowed("CUSTOMERS_WRITE")) return noScope;
      const wanted = body!.card as { customer_id: string };
      const source = String(body!.source_id);
      const paid = state.payments.get(source);
      if (!state.customers.has(wanted.customer_id)) return { status: 404, body: { errors: [{ code: "CUSTOMER_NOT_FOUND", detail: "No such customer." }] } };
      if (paid ? paid.merchant !== merchant.id || paid.status !== "COMPLETED" : !source.startsWith("cnon:") || state.usedSources.has(source)) return { status: 400, body: { errors: [{ code: paid ? "SOURCE_EXPIRED" : "CARD_TOKEN_USED", detail: "The source can't be used." }] } };
      if (/declined/.test(source)) return declined("GENERIC_DECLINE");
      if (!paid) state.usedSources.add(source);
      const card = { id: next("ccof"), merchant: merchant.id, customer_id: wanted.customer_id, card_brand: "VISA", last_4: paid?.label?.last_4 ?? /(\d{4})$/.exec(source)?.[1] ?? "1111", enabled: true };
      state.cards.set(card.id, card);
      return { status: 200, body: { card } };
    }
    if (method === "POST" && (match = path.match(/^\/v2\/cards\/([^/]+)\/disable$/))) {
      const card = state.cards.get(match[1]);
      if (!card || card.merchant !== merchant.id) return notFound;
      card.enabled = false;
      return { status: 200, body: { card } };
    }
    if (method === "POST" && path === "/v2/payments") {
      const amount = body!.amount_money as Money;
      const source = String(body!.source_id);
      const card = state.cards.get(source);
      const location = merchant.locations.find((l) => l.id === body!.location_id);
      if (!location || location.status !== "ACTIVE") return { status: 400, body: { errors: [{ code: "INVALID_LOCATION", detail: "The location can't take payments." }] } };
      if (card ? !card.enabled || card.merchant !== merchant.id || card.customer_id !== body!.customer_id : !source.startsWith("cnon:") || state.usedSources.has(source)) return { status: 404, body: { errors: [{ code: card ? "CARD_NOT_FOUND" : "CARD_TOKEN_USED", detail: "The source can't be used." }] } };
      const hold = body!.autocomplete === false;
      const no = card ? state.holds.answers.shift() : /declined/.test(source) ? "GENERIC_DECLINE" : undefined;
      const order = next("ORD");
      const row: Payment = { id: next("PAY"), status: no && no !== "APPROVE" ? "FAILED" : hold ? "APPROVED" : "COMPLETED", order_id: order, location_id: location.id, amount: amount.amount, currency: amount.currency, fee: hold ? null : Math.round(amount.amount * 0.029) + 30, refunded: 0, merchant: merchant.id, refund_ids: [], reference_id: String(body!.reference_id ?? ""), customer_id: String(body!.customer_id ?? ""), ...(hold ? { until: Date.now() + state.holds.hours * 3_600_000, version: 1 } : {}), label: { card_brand: "VISA", last_4: card?.last_4 ?? /(\d{4})$/.exec(source)?.[1] ?? "1111" } };
      state.orders.set(order, { id: order, location_id: location.id, reference_id: "", state: "OPEN", line_items: [], tenders: [{ id: row.id, payment_id: row.id }], total: amount.amount, merchant: merchant.id });
      state.payments.set(row.id, row);
      if (row.status === "FAILED") return declined(no!);
      if (!card) state.usedSources.add(source);
      return { status: 200, body: { payment: paymentBody(row) } };
    }
    if (method === "GET" && path === "/v2/payments") return { status: 200, body: { payments: [...state.payments.values()].filter((p) => p.merchant === merchant.id).map(paymentBody) } };
    if ((match = path.match(/^\/v2\/payments\/([^/]+?)(\/complete|\/cancel)?$/)) && method !== "GET") {
      const p = state.payments.get(match[1]);
      if (!p || p.merchant !== merchant.id) return notFound;
      const wrong = (code: string, detail: string) => ({ status: 400, body: { errors: [{ code, detail }] } });
      const version = match[2] ? body?.version_token : (body!.payment as { version_token?: string }).version_token;
      if (version && version !== `v${p.version ?? 1}-${p.id}`) return wrong("VERSION_MISMATCH", "The payment changed.");
      // As its Sandbox answers: completing one that is completed answers with the same payment.
      if (match[2] === "/complete" && p.status === "COMPLETED") return { status: 200, body: { payment: paymentBody(p) } };
      if (p.status !== "APPROVED") return wrong("BAD_REQUEST", `The payment is ${p.status}.`);
      if (match[2] === "/cancel") p.status = "CANCELED";
      else if (match[2] === "/complete") {
        if (state.holds.refuseComplete) return wrong("GENERIC_DECLINE", state.holds.refuseComplete);
        Object.assign(p, { status: "COMPLETED", fee: Math.round(p.amount * 0.029) + 30 });
      } else {
        if (state.holds.refuseLower) return wrong("AMOUNT_TOO_LOW", "This payment's amount can't be changed.");
        const wanted = ((body!.payment as { amount_money: Money }).amount_money).amount;
        Object.assign(p, { amount: wanted, approved: wanted });
      }
      p.version = (p.version ?? 1) + 1;
      return { status: 200, body: { payment: paymentBody(p) } };
    }
    if (method === "GET" && path === "/v2/merchants/me") return { status: 200, body: { merchant: { id: merchant.id, business_name: merchant.business_name, country: merchant.country, currency: "USD", status: "ACTIVE" } } };
    if (method === "GET" && path === "/v2/locations") return { status: 200, body: { locations: merchant.locations.map((l) => ({ ...l, merchant_id: merchant.id })) } };
    if (method === "POST" && path === "/v2/online-checkout/payment-links") {
      const order = body!.order as { location_id: string; reference_id: string; line_items: { name: string; base_price_money: Money }[] };
      const location = merchant.locations.find((l) => l.id === order.location_id);
      if (!location || location.status !== "ACTIVE") return { status: 400, body: { errors: [{ category: "INVALID_REQUEST_ERROR", code: "INVALID_LOCATION", detail: "The location can't take payments." }] } };
      // Square refuses the whole checkout over an email it doesn't accept (its Sandbox: "dana@gmail.con").
      const buyer = (body!.pre_populated_data as { buyer_email?: string } | undefined)?.buyer_email;
      if (buyer?.endsWith(".con")) return { status: 400, body: { errors: [{ category: "INVALID_REQUEST_ERROR", code: "INVALID_EMAIL_ADDRESS", detail: "Invalid email address.", field: "pre_populated_data.buyer_email" }] } };
      const orderId = next("ORD");
      const total = order.line_items.reduce((s, li) => s + li.base_price_money.amount, 0);
      state.orders.set(orderId, { id: orderId, location_id: order.location_id, reference_id: order.reference_id, state: "DRAFT", line_items: order.line_items, tenders: [], total, merchant: merchant.id });
      const id = next("LNK");
      const link: Link = { id, version: 1, order_id: orderId, url: `https://square.link/u/${id}`, description: String(body!.description ?? ""), merchant: merchant.id, redirect_url: String((body!.checkout_options as { redirect_url?: string } | undefined)?.redirect_url ?? "") };
      state.links.set(id, link);
      return { status: 200, body: { payment_link: linkBody(link), related_resources: { orders: [{ id: orderId }] } } };
    }
    if (method === "GET" && path.startsWith("/v2/online-checkout/payment-links")) {
      return { status: 200, body: { payment_links: [...state.links.values()].filter((l) => l.merchant === merchant.id).map(linkBody) } };
    }
    if (method === "DELETE" && (match = path.match(/^\/v2\/online-checkout\/payment-links\/([^/]+)$/))) {
      const link = state.links.get(match[1]);
      if (!link || link.merchant !== merchant.id) return notFound;
      state.links.delete(link.id);
      const order = state.orders.get(link.order_id)!;
      if (order.state === "DRAFT") order.state = "CANCELED";
      return { status: 200, body: { id: link.id, cancelled_order_id: order.id } };
    }
    if (method === "GET" && (match = path.match(/^\/v2\/orders\/([^/]+)$/))) {
      const order = state.orders.get(match[1]);
      if (!order || order.merchant !== merchant.id) return notFound;
      return { status: 200, body: { order: { id: order.id, location_id: order.location_id, reference_id: order.reference_id, state: order.state, tenders: order.tenders.map((t) => ({ id: t.id, payment_id: t.payment_id, type: "CARD" })), total_money: { amount: order.total, currency: "USD" } } } };
    }
    if (method === "GET" && (match = path.match(/^\/v2\/payments\/([^/]+)$/))) {
      const payment = state.payments.get(match[1]);
      if (!payment || payment.merchant !== merchant.id) return notFound;
      return { status: 200, body: { payment: paymentBody(payment) } };
    }
    if (method === "POST" && path === "/v2/refunds") {
      const payment = state.payments.get(String(body!.payment_id));
      const amount = (body!.amount_money as Money).amount;
      if (!payment || payment.merchant !== merchant.id) return notFound;
      if (payment.status !== "COMPLETED") return { status: 400, body: { errors: [{ code: "PAYMENT_NOT_REFUNDABLE", detail: "Only completed payments can be refunded." }] } };
      if (amount > payment.amount - payment.refunded) return { status: 400, body: { errors: [{ code: "REFUND_AMOUNT_INVALID", detail: "The refund is more than what's left on the payment." }] } };
      const refund: Refund = { id: next("RFD"), status: state.refundStatus, payment_id: payment.id, amount, merchant: merchant.id, reason: String(body!.reason ?? "") };
      state.refunds.set(refund.id, refund);
      payment.refund_ids.push(refund.id);
      if (refund.status === "COMPLETED") payment.refunded += amount;
      return { status: 200, body: { refund: refundBody(refund) } };
    }
    if (method === "GET" && (match = path.match(/^\/v2\/refunds\/([^/]+)$/))) {
      const refund = state.refunds.get(match[1]);
      if (!refund || refund.merchant !== merchant.id) return notFound;
      return { status: 200, body: { refund: refundBody(refund) } };
    }
    return { status: 404, body: { errors: [{ code: "NOT_FOUND", detail: `No fake for ${method} ${path}` }] } };
  }

  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const auth = headers.get("Authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
    const client = auth.startsWith("Client ") ? auth.slice(7) : null;
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    const key = typeof body?.idempotency_key === "string" ? body.idempotency_key : null;
    const path = url.pathname;
    state.calls.push({ method, path, key, token });
    const loss = state.losses.find((l) => l.path.test(`${method} ${path}`) && (l.times ?? 1) > 0);
    if (loss?.when === "before") {
      loss.times = (loss.times ?? 1) - 1;
      throw new TypeError("network down");
    }
    const replayKey = key ? `${method} ${path} ${key}` : null;
    const asked = String(init?.body ?? "");
    const before = replayKey ? state.replies.get(replayKey) : undefined;
    // As Square's Sandbox answered on December 28, 2026: a refusal leaves the key unused, and a key used for one request
    // is refused for a different one.
    const reused = { status: 400, body: { errors: [{ category: "INVALID_REQUEST_ERROR", code: "IDEMPOTENCY_KEY_REUSED", detail: "The idempotency key can only be retried with the same request data." }] } };
    const reply: { status: number; body: unknown } = before ? (before.asked === asked ? before : reused) : handle(method, path, body, token, client);
    if (replayKey && !before && reply.status < 300) state.replies.set(replayKey, { ...reply, asked });
    if (loss?.when === "after") {
      loss.times = (loss.times ?? 1) - 1;
      throw new TypeError("connection reset after the request was sent");
    }
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;

  return {
    state,
    fetch,
    /** A Square seller with one eligible location and one that can't take card payments. */
    addMerchant(id: string, name: string, locations?: Location[]) {
      state.merchants.set(id, {
        id,
        business_name: name,
        country: "US",
        locations: locations ?? [
          { id: `${id}-LOC1`, name: `${name} Main`, status: "ACTIVE", currency: "USD", capabilities: ["CREDIT_CARD_PROCESSING", "AUTOMATIC_TRANSFERS"] },
          { id: `${id}-LOC2`, name: `${name} Warehouse`, status: "ACTIVE", currency: "USD", capabilities: [] },
        ],
        revoked: false,
        refreshToken: `rt-${id}`,
        accessTokens: new Set(),
      });
    },
    /** The seller agreed on Square's page: the one-time code Square would send back. */
    authorize(merchantId: string) {
      const code = next("sq0cgb-");
      state.codes.set(code, merchantId);
      return code;
    },
    /** The seller ends Selestial's access from their Square account. */
    revoke(merchantId: string) {
      const merchant = state.merchants.get(merchantId)!;
      merchant.revoked = true;
      merchant.accessTokens.clear();
    },
    linkFor(orderId: string) {
      return [...state.links.values()].find((l) => l.order_id === orderId) ?? null;
    },
    /** A buyer pays an order on its checkout. A canceled order can't be paid. */
    pay(orderId: string, options: { status?: Payment["status"]; amount?: number; fee?: number | null } = {}) {
      const order = state.orders.get(orderId)!;
      if (order.state === "CANCELED") throw new Error("A canceled order can't be paid.");
      const payment: Payment = { id: next("PAY"), status: options.status ?? "COMPLETED", order_id: orderId, location_id: order.location_id, amount: options.amount ?? order.total, currency: "USD", fee: options.fee === undefined ? Math.round((options.amount ?? order.total) * 0.029) + 30 : options.fee, refunded: 0, refund_ids: [], merchant: order.merchant };
      state.payments.set(payment.id, payment);
      order.tenders.push({ id: payment.id, payment_id: payment.id });
      if (payment.status === "COMPLETED" || payment.status === "APPROVED") order.state = "OPEN";
      return payment;
    },
    /** A refund made in the Square Dashboard, without Selestial. */
    dashboardRefund(paymentId: string, amount: number) {
      const payment = state.payments.get(paymentId)!;
      const refund: Refund = { id: next("RFD"), status: "COMPLETED", payment_id: paymentId, amount, merchant: payment.merchant, reason: "Refunded at the counter" };
      state.refunds.set(refund.id, refund);
      payment.refund_ids.push(refund.id);
      payment.refunded += amount;
      return refund;
    },
    /** What the seller's account really shows for payments that waited: reserved now, taken, and let go. */
    holdBooks(merchantId?: string) {
      expireHolds();
      const all = [...state.payments.values()].filter((p) => p.until !== undefined && (!merchantId || p.merchant === merchantId));
      return { reserved: all.filter((p) => p.status === "APPROVED").map((p) => p.amount), taken: all.filter((p) => p.status === "COMPLETED").map((p) => p.amount), released: all.filter((p) => p.status === "CANCELED").length };
    },
    lose(loss: Loss) {
      state.losses.push({ times: 1, ...loss });
    },
    callsTo(pattern: RegExp) {
      return state.calls.filter((c) => pattern.test(`${c.method} ${c.path}`));
    },
  };
}
