/**
 * Stripe Connect for contractor pay, standing in at the network boundary (convex/lib/finance/stripeConnectPay.ts), with a
 * ledger that really moves. It keeps the rules the real test mode was seen to keep on December 29, 2026: one idempotency
 * key makes one thing, a transfer can never exceed what is left of the charge it names, a refund lowers what is left, and
 * a transfer that names no charge is allowed, which is exactly why Selestial must always name one.
 */
import { vi } from "vitest";

/** ok. lost: made, but its answer never comes. never: the request never arrives. error: made, with a server error. refuse: Stripe says no and makes nothing. wrong: an answer about something else. */
export type Behavior = "ok" | "lost" | "never" | "error" | "refuse" | "wrong";
type Row = Record<string, unknown> & { id: string };
export type FakeCharge = Row & { cents: number; status: "processing" | "succeeded" | "failed"; disputed: boolean; failure: string | null; chargeId: string; metadata: Record<string, string>; customer: string; refunded: number; transferred: number };

/** Reads a[b][c]=v back into nested objects. */
function parse(body: string): Record<string, never> {
  const out: Record<string, unknown> = {};
  for (const [name, value] of new URLSearchParams(body)) {
    const path = name.split(/\[|\]\[|\]/).filter((p, i) => i === 0 || p !== "");
    let at = out;
    path.forEach((key, i) => { if (i === path.length - 1) at[key] = value; else at = (at[key] ??= {}) as Record<string, unknown>; });
  }
  return out as Record<string, never>;
}

export function fakeStripeConnect() {
  let made = 0;
  const id = (prefix: string) => `${prefix}_T${String((made += 1)).padStart(5, "0")}`;
  const world = {
    /** Money sitting in Selestial's contractor pay account. It must never be negative because of a normal run. */
    balance: 0,
    down: false,
    /** When this account's balance leaves for the bank. Null: Stripe doesn't say. */
    payouts: "manual" as "manual" | "daily" | null,
    settle: "manual" as "manual" | "cleared",
    /** Something this whole account can't do yet: Stripe answers these requests ("POST accounts", or "*") with it. */
    unready: null as null | { on: string; status: number; message: string; code?: string },
    customers: new Map<string, Row>(), sessions: new Map<string, Row>(), accounts: new Map<string, Row>(),
    charges: new Map<string, FakeCharge>(), transfers: new Map<string, Row & { cents: number }>(), refunds: new Map<string, Row & { cents: number }>(),
    keys: new Map<string, Row>(),
    /** What happens to the next requests of a kind, in order: "payment_intents", "transfers", "refunds", "accounts"… */
    next: new Map<string, Behavior[]>(),
    before: null as null | ((call: { method: string; path: string }) => void | Promise<void>),
    calls: [] as { method: string; path: string; key: string | null; auth: string | null; version: string | null; body: Record<string, never> }[],
  };
  const no = (status: number, code: string) => Response.json({ error: { code, type: "invalid_request_error", message: "Stripe's own words, with routing 110000000 in them" } }, { status });
  const chargeView = (c: FakeCharge) => ({
    object: "payment_intent", id: c.id, livemode: false, amount: c.cents, currency: "usd", customer: c.customer, metadata: c.metadata,
    status: c.status === "processing" ? "processing" : c.status === "failed" ? "requires_payment_method" : "succeeded",
    latest_charge: { id: c.chargeId, status: c.status === "processing" ? "pending" : c.status, disputed: c.disputed, failure_code: c.failure, balance_transaction: c.status === "succeeded" ? { fee: 500, available_on: 0 } : null },
  });
  const page = (rows: unknown[]) => Response.json({ object: "list", data: rows, has_more: false });

  const make: Record<string, (b: Record<string, never>) => { row: Row; view: () => unknown } | Response> = {
    customers: (b) => { const row = { id: id("cus"), metadata: b.metadata }; world.customers.set(row.id, row); return { row, view: () => row }; },
    "checkout/sessions": (b) => {
      const sid = id("cs");
      const row = { id: sid, livemode: false, customer: b.customer as string, metadata: b.metadata, status: "open", url: `https://checkout.stripe.com/c/pay/${sid}`, expires_at: Math.floor(Date.now() / 1000) + 86_400, setup_intent: null };
      world.sessions.set(sid, row); return { row, view: () => row };
    },
    accounts: (b) => {
      const aid = id("acct").replace("_", "_x");
      const row = { id: aid, metadata: b.metadata, details_submitted: false, payouts_enabled: false, capabilities: { transfers: "inactive" }, requirements: { disabled_reason: null }, external_accounts: { data: [] } };
      world.accounts.set(aid, row); return { row, view: () => row };
    },
    account_links: (b) => ({ row: { id: id("link") }, view: () => ({ url: `https://connect.stripe.com/setup/e/${b.account}/${made}`, expires_at: Math.floor(Date.now() / 1000) + 300 }) }),
    payment_intents: (b) => {
      const { customer, payment_method: bank, mandate, metadata } = b as unknown as { customer: string; payment_method: string; mandate: string; metadata: Record<string, string> };
      if (!world.customers.has(customer) || !bank || !mandate) return no(400, "resource_missing");
      const c: FakeCharge = { id: id("pi"), cents: Number(b.amount), status: "processing", disputed: false, failure: null, chargeId: id("py"), metadata, customer, refunded: 0, transferred: 0, bank };
      world.charges.set(c.id, c);
      if (world.settle === "cleared") clear(c.id);
      return { row: c, view: () => chargeView(c) };
    },
    transfers: (b) => {
      const { amount, destination, source_transaction: source, metadata, transfer_group } = b as unknown as { amount: string; destination: string; source_transaction?: string; metadata: Record<string, string>; transfer_group: string };
      const cents = Number(amount);
      const account = world.accounts.get(destination) as { capabilities?: { transfers?: string } } | undefined;
      if (!account || account.capabilities?.transfers !== "active") return no(400, "insufficient_capabilities_for_transfer");
      const c = [...world.charges.values()].find((x) => x.chargeId === source);
      if (!source && cents > world.balance) return no(400, "balance_insufficient");
      if (source && (!c || c.status !== "succeeded" || c.transferred + cents > c.cents - c.refunded)) return no(400, "balance_insufficient");
      const row = { id: id("tr").replace("_", "_x"), object: "transfer", livemode: false, amount: cents, cents, currency: "usd", destination, source_transaction: source ?? null, transfer_group, metadata, amount_reversed: 0 };
      if (c) c.transferred += cents;
      world.balance -= cents;
      world.transfers.set(row.id, row);
      return { row, view: () => row };
    },
    refunds: (b) => {
      const { amount, payment_intent: intent, metadata } = b as unknown as { amount: string; payment_intent: string; metadata: Record<string, string> };
      const c = world.charges.get(intent);
      const cents = Number(amount);
      if (!c || c.status !== "succeeded" || c.disputed || c.refunded + cents > c.cents) return no(400, "charge_not_refundable");
      c.refunded += cents;
      world.balance -= cents;
      const row = { id: id("re"), object: "refund", amount: cents, cents, currency: "usd", payment_intent: intent, metadata, status: "pending" };
      world.refunds.set(row.id, row);
      return { row, view: () => row };
    },
  };

  const request = vi.fn<typeof fetch>(async (target, init) => {
    const url = new URL(String(target));
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const path = url.pathname.replace("/v1/", "");
    const body = parse(method === "POST" ? String(init?.body ?? "") : url.search.slice(1));
    if (url.origin !== "https://api.stripe.com" || !url.pathname.startsWith("/v1/")) throw new Error(`Unexpected request to ${url.origin}${url.pathname}`);
    await world.before?.({ method, path });
    const key = headers.get("idempotency-key");
    world.calls.push({ method, path, key, auth: headers.get("authorization"), version: headers.get("stripe-version"), body });
    if (world.down) throw new TypeError("fetch failed");
    if (world.unready && (world.unready.on === "*" || world.unready.on === `${method} ${path}`)) return Response.json({ error: { type: "invalid_request_error", message: world.unready.message, ...(world.unready.code ? { code: world.unready.code } : {}) } }, { status: world.unready.status });
    if (method === "POST") {
      // Stripe stopped taking the older name in this API version (seen in its test mode on December 29, 2026).
      if ("payment_method_types" in body) return no(400, "parameter_unknown");
      const behavior = world.next.get(path)?.shift() ?? "ok";
      if (behavior === "never") throw new TypeError("fetch failed");
      if (behavior === "refuse") return no(400, "parameter_invalid");
      const again = key ? world.keys.get(`${path} ${key}`) : undefined;
      let view: () => unknown;
      if (again) view = (again as unknown as { view: () => unknown }).view;
      else {
        const login = /^accounts\/(.+)\/login_links$/.exec(path)?.[1];
        const result = login ? { row: { id: id("login") }, view: () => ({ url: `https://connect.stripe.com/express/${login}/${made}` }) } : make[path]?.(body) ?? no(404, "resource_missing");
        if (result instanceof Response) return result;
        view = result.view;
        if (key) world.keys.set(`${path} ${key}`, { ...result.row, view });
      }
      if (behavior === "lost") throw new TypeError("socket hang up");
      if (behavior === "error") return Response.json({ error: { type: "api_error" } }, { status: 500 });
      if (behavior === "wrong") return Response.json({ ...(view() as object), amount: 1, metadata: {} });
      return Response.json(view());
    }
    const [kind, one] = [path.startsWith("checkout/sessions") ? "checkout/sessions" : path.split("/")[0], path.replace("checkout/sessions", "sessions").split("/")[1]];
    if (one) {
      const row = kind === "payment_intents" ? world.charges.get(one) : kind === "accounts" ? world.accounts.get(one) : world.sessions.get(one);
      return row ? Response.json(kind === "payment_intents" ? chargeView(row as FakeCharge) : row) : no(404, "resource_missing");
    }
    if (path === "balance") return Response.json({ object: "balance", available: [{ amount: world.balance, currency: "usd" }, { amount: 999_999, currency: "cad" }], pending: [{ amount: 5000, currency: "usd" }] });
    if (path === "accounts") return page([...world.accounts.values()].slice(0, 1));
    if (path === "balance_settings") return world.payouts === null ? Response.json({ error: { type: "api_error" } }, { status: 500 }) : Response.json({ object: "balance_settings", payments: { payouts: { schedule: { interval: world.payouts }, status: "enabled" } } });
    if (kind === "payment_intents") return page([...world.charges.values()].filter((c) => c.customer === body.customer).map(chargeView));
    if (kind === "transfers") return page([...world.transfers.values()].filter((t) => t.transfer_group === body.transfer_group));
    if (kind === "refunds") return page([...world.refunds.values()].filter((r) => r.payment_intent === body.payment_intent));
    return no(404, "resource_missing");
  });

  const chargeOf = (ref?: string) => (ref ? world.charges.get(ref) : [...world.charges.values()].at(-1))!;
  function clear(ref?: string) { const c = chargeOf(ref); if (c.status === "processing") { c.status = "succeeded"; world.balance += c.cents; } }
  /** The bank refuses the charge before it ever cleared. */
  const refuse = (failure = "insufficient_funds", ref?: string) => { const c = chargeOf(ref); c.status = "failed"; c.failure = failure; };
  /** The bank takes a cleared charge back: the whole amount leaves Selestial's account, whatever was already paid from it. */
  const dispute = (ref?: string) => { const c = chargeOf(ref); c.disputed = true; world.balance -= c.cents; };
  const finishBank = (over: { holder?: string; last4?: string } = {}) => {
    const s = [...world.sessions.values()].at(-1)!;
    s.status = "complete";
    s.setup_intent = { status: "succeeded", mandate: id("mandate"), payment_method: { id: id("pm"), type: "us_bank_account", us_bank_account: { last4: over.last4 ?? "6789", bank_name: "CHASE", account_holder_type: over.holder ?? "company" } } };
  };
  const finishPayee = (account: string, over: Partial<Record<"payouts_enabled" | "details_submitted", boolean>> & { transfers?: string; last4?: string; reason?: string } = {}) => {
    const a = world.accounts.get(account)!;
    Object.assign(a, { details_submitted: over.details_submitted ?? true, payouts_enabled: over.payouts_enabled ?? true, capabilities: { transfers: over.transfers ?? "active" }, requirements: { disabled_reason: over.reason ?? null }, external_accounts: { data: [{ object: "bank_account", last4: over.last4 ?? "1111", default_for_currency: true }] } });
  };
  const posts = (path: string) => world.calls.filter((c) => c.method === "POST" && c.path === path);
  return { world, request, clear, refuse, dispute, finishBank, finishPayee, posts, chargeOf };
}
export type FakeStripeConnect = ReturnType<typeof fakeStripeConnect>;
