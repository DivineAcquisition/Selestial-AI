/**
 * Stripe Global Payouts, standing in at the network boundary: the same addresses, answers and refusals the adapter reads
 * (convex/lib/finance/stripeAch.ts), with a balance that really goes down. It proves what Selestial does with each answer.
 * It says nothing about whether Stripe would accept a company, a contractor or this setup.
 *
 * Money rules it keeps, so a double payment shows up as money gone: one idempotency key makes one payout however often it
 * is asked, a payout takes its amount and Stripe's fee from the cleared balance at once, and a returned one gives the
 * amount back but not the fee.
 */
import { vi } from "vitest";

type Intent = { id: string; object: string; livemode: boolean; status: string; amount: { value: number; currency: string }; from: Record<string, unknown>; to: Record<string, unknown>; metadata: Record<string, string>; created: string; next_action?: unknown; status_transitions: Record<string, string>; estimated_fees?: unknown; latest_payout?: unknown };
/**
 * ok: accepted, and stays processing. posted: accepted and already gone. lost: the payout is made but its answer never
 * comes. never: the request itself never arrives. refuse: Stripe says no and makes nothing. error: a server error that
 * made it anyway. wrong: an answer about somebody else.
 */
export type Behavior = "ok" | "posted" | "lost" | "never" | "refuse" | "error" | "wrong";

export function fakeStripeAch(input: { company: string; account?: string; availableCents?: number; feeCents?: number }) {
  const account = input.account ?? "fa_test_alpha";
  const world = {
    available: input.availableCents ?? 0,
    inbound: 0,
    fee: input.feeCents ?? 50,
    down: false,
    listDown: false,
    account: {} as Record<string, unknown>,
    recipients: new Map<string, { cleaner: string; company: string; ach: string; closed?: boolean }>(),
    banks: new Map<string, { last4: string; payments: string; restricted?: boolean; archived?: boolean }>(),
    intents: [] as Intent[],
    behavior: new Map<string, Behavior>(),
    /** Runs just before an answer to a request is worked out, to change the world between Selestial's own steps. */
    before: null as null | ((call: { method: string; path: string }) => void | Promise<void>),
    calls: [] as { method: string; path: string; key: string | null; auth: string | null; version: string | null; body: unknown }[],
  };

  const refuse = (status: number, code: string) => Response.json({ error: { code, message: "Stripe's own words, with routing 110000000 in them" } }, { status });

  const request = vi.fn<typeof fetch>(async (target, init) => {
    const url = new URL(String(target));
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const path = url.pathname.replace("/v2/", "");
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, never>) : null;
    await world.before?.({ method, path });
    world.calls.push({ method, path, key: headers.get("idempotency-key"), auth: headers.get("authorization"), version: headers.get("stripe-version"), body });
    if (world.down) throw new TypeError("fetch failed");

    if (path === `money_management/financial_accounts/${account}`)
      return Response.json({ object: "v2.money_management.financial_account", id: account, country: "US", status: "open", livemode: false, metadata: { selestial_company: input.company }, balance: { available: { usd: { value: world.available, currency: "usd" } }, inbound_pending: { usd: { value: world.inbound, currency: "usd" } }, outbound_pending: { usd: { value: 0, currency: "usd" } } }, ...world.account });

    const recipient = /^core\/accounts\/(.+)$/.exec(path)?.[1];
    if (recipient) {
      const row = world.recipients.get(recipient);
      if (!row) return refuse(404, "not_found");
      return Response.json({ id: recipient, object: "v2.core.account", livemode: false, closed: row.closed ?? false, metadata: { selestial_company: row.company, selestial_cleaner: row.cleaner }, configuration: { recipient: { capabilities: { bank_accounts: { ach: { status: row.ach } } } } } });
    }
    const bank = /^money_management\/payout_methods\/(.+)$/.exec(path)?.[1];
    if (bank) {
      const row = world.banks.get(bank);
      if (!row) return refuse(404, "not_found");
      return Response.json({ id: bank, object: "v2.money_management.payout_method", type: "bank_account", livemode: false, archived: row.archived ?? false, restricted: row.restricted ?? false, bank_account: { bank_name: "Test Bank", country: "US", last4: row.last4, routing_number: "110000000", supported_currencies: ["usd"] }, usage_status: { payments: row.payments, transfers: "eligible" } });
    }

    if (path === "money_management/payout_intents" && method === "GET") {
      if (world.listDown) return new Response("busy", { status: 503 });
      const page = Number(url.searchParams.get("page") ?? 0);
      const size = Math.min(Number(url.searchParams.get("limit") ?? 10), 100);
      const newest = [...world.intents].reverse();
      const more = (page + 1) * size < newest.length;
      return Response.json({ data: newest.slice(page * size, (page + 1) * size), next_page_url: more ? `/v2/money_management/payout_intents?limit=${size}&page=${page + 1}` : null });
    }

    if (path === "money_management/payout_intents" && method === "POST") {
      const asked = body as unknown as { amount: { value: number; currency: string }; from: Record<string, unknown>; to: { payout_method: string } & Record<string, unknown>; metadata: { selestial_operation: string } };
      const how = world.behavior.get(asked.to.payout_method) ?? "ok";
      if (how === "never") throw new TypeError("fetch failed");
      if (how === "refuse") return refuse(400, "payout_method_unsupported");
      const again = world.intents.find((row) => row.metadata.selestial_operation === asked.metadata.selestial_operation);
      if (again) return Response.json(again);
      const cost = asked.amount.value + world.fee;
      if (world.available < asked.amount.value) return refuse(400, "insufficient_funds");
      world.available -= cost;
      const at = new Date(Date.now()).toISOString();
      const made: Intent = { id: `poi_test_${world.intents.length + 1}`, object: "v2.money_management.payout_intent", livemode: false, status: how === "posted" ? "posted" : "processing", amount: asked.amount, from: { financial_account: asked.from.financial_account, currency: "usd" }, to: asked.to, metadata: asked.metadata, created: at, status_transitions: how === "posted" ? { processing_at: at, posted_at: at } : { processing_at: at }, estimated_fees: [{ type: "standard_payout_fee", amount: { value: world.fee, currency: "usd" } }] };
      world.intents.push(made);
      if (how === "lost") throw new TypeError("fetch failed");
      if (how === "error") return new Response("upstream error with secrets", { status: 502 });
      if (how === "wrong") return Response.json({ ...made, amount: { value: asked.amount.value + 1, currency: "usd" } });
      return Response.json(made);
    }

    const cancel = /^money_management\/payout_intents\/([^/]+)\/cancel$/.exec(path)?.[1];
    if (cancel && method === "POST") {
      const row = world.intents.find((i) => i.id === cancel);
      if (!row) return refuse(404, "not_found");
      if (!["requires_action", "pending"].includes(row.status)) return refuse(400, "payout_intent_not_cancelable");
      row.status = "canceled";
      row.next_action = undefined;
      return Response.json(row);
    }
    const one = /^money_management\/payout_intents\/([^/]+)$/.exec(path)?.[1];
    if (one) {
      const row = world.intents.find((i) => i.id === one);
      return row ? Response.json(row) : refuse(404, "not_found");
    }
    return refuse(404, "not_found");
  });

  const intentFor = (bank: string) => world.intents.find((i) => i.to.payout_method === bank)!;
  return {
    account,
    world,
    request,
    enroll(cleaner: string, name: string, options: { ach?: string; payments?: string; last4?: string; company?: string } = {}) {
      world.recipients.set(`acct_${name}`, { cleaner, company: options.company ?? input.company, ach: options.ach ?? "active" });
      world.banks.set(`usba_${name}`, { last4: options.last4 ?? "6789", payments: options.payments ?? "eligible" });
    },
    /** Every request to send money: what this must never have two of for one contractor. */
    posts: () => world.calls.filter((c) => c.method === "POST" && c.path === "money_management/payout_intents"),
    writes: () => world.calls.filter((c) => c.method === "POST"),
    /** The money reached the bank's network. */
    post(bank: string) {
      const row = intentFor(bank);
      row.status = "posted";
      row.status_transitions.posted_at = new Date(Date.now()).toISOString();
    },
    /** The bank sent it back, or it failed: Stripe stops on it and gives the amount back, not the fee. */
    comeBack(bank: string, reason = "payout_method_closed") {
      const row = intentFor(bank);
      row.status = "requires_action";
      row.next_action = { type: "handle_failure", handle_failure: { failure_reason: reason, failure_message: "Stripe's own words" } };
      world.available += row.amount.value;
    },
  };
}
export type FakeStripeAch = ReturnType<typeof fakeStripeAch>;
