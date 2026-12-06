/**
 * Billing in the presenter demo (docs/presenter/00-architecture.md §7). The demo never reaches Autumn or Stripe:
 * every company on the demo backend reads as the Expand plan with its example monthly credits, AI work is
 * held and settled here, and anything that would buy, change or cancel a plan is refused with words that say so.
 *
 * It keeps no state between calls on purpose: a reset cannot leave a balance behind, and two presenters
 * cannot see each other's spend. The numbers it shows are example figures, labelled as such on screen.
 */
export const DEMO_PLAN = "expand";
/** Example included credits a month, shown as the demo's balance. */
export const DEMO_CREDITS = 2000;
/** Example messaging funds, in units of $0.0001 ($50.00). */
export const DEMO_MESSAGING = 500_000;
export const DEMO_BILLING_WORDS = "Billing is simulated in the presenter demo: no plan, card or payment can be changed here.";

const DAY = 86_400_000;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function customer(id: string) {
  const now = Date.now();
  const periodEnd = now + 20 * DAY;
  return {
    id,
    env: "sandbox",
    subscriptions: [{ plan_id: DEMO_PLAN, status: "active", past_due: false, canceled_at: null, expires_at: null, started_at: now - 40 * DAY, current_period_start: periodEnd - 30 * DAY, current_period_end: periodEnd }],
    balances: {
      selestial_credits: { feature_id: "selestial_credits", granted: DEMO_CREDITS, remaining: DEMO_CREDITS, usage: 0, unlimited: false, next_reset_at: periodEnd, breakdown: [{ plan_id: DEMO_PLAN, included_grant: DEMO_CREDITS, prepaid_grant: 0, remaining: DEMO_CREDITS, usage: 0, reset: { interval: "month", resets_at: periodEnd }, expires_at: null }] },
      messaging_balance: { feature_id: "messaging_balance", granted: DEMO_MESSAGING, remaining: DEMO_MESSAGING, usage: 0, unlimited: false, next_reset_at: null, breakdown: [{ plan_id: null, included_grant: DEMO_MESSAGING, prepaid_grant: 0, remaining: DEMO_MESSAGING, usage: 0, reset: { interval: "one_off", resets_at: null }, expires_at: null }] },
    },
    invoices: [],
  };
}

/** Answers the Autumn API calls Selestial makes, without a network. */
export const demoAutumnFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = new URL(String(input instanceof Request ? input.url : input)).pathname;
  const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
  const customerId = String(body.customer_id ?? "");
  switch (path) {
    case "/v1/customers.get_or_create":
    case "/v1/customers.get":
      return json(200, customer(customerId));
    case "/v1/balances.check": {
      const view = customer(customerId);
      return json(200, { allowed: true, customer_id: customerId, balance: body.feature_id === "messaging_balance" ? view.balances.messaging_balance : view.balances.selestial_credits });
    }
    case "/v1/balances.finalize":
      return json(200, { success: true });
    case "/v1/balances.track": {
      const view = customer(customerId);
      return json(200, { customer_id: customerId, balance: body.feature_id === "messaging_balance" ? view.balances.messaging_balance : view.balances.selestial_credits });
    }
    case "/v1/balances.list_ledger":
      return json(200, { list: [], has_more: false, next_cursor: null });
    default:
      // Buying, changing, cancelling, the customer portal, setting up a card: refused, never pretended.
      return json(400, { code: "presenter_demo", message: DEMO_BILLING_WORDS });
  }
}) as typeof fetch;
