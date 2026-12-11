#!/usr/bin/env node
/**
 * End-to-end check of Selestial's billing against Stripe test mode and Autumn's sandbox (docs/billing/11-sandbox-e2e.md).
 *
 *   AUTUMN_SECRET_KEY=am_sk_test_… STRIPE_SECRET_KEY=sk_test_… node scripts/billing-sandbox-e2e.mjs
 *
 * It refuses live keys. It makes one throwaway customer (company_e2e…) and walks the paths the app uses, the way the
 * app calls them (convex/lib/billing/autumn.ts, convex/lib/finance/stripe.ts):
 *   1. Autumn creates the customer; a plan bought with no card asks for payment (Stripe Checkout).
 *   2. A card saved on Autumn's own Stripe customer (as the in-app card form does) becomes the default.
 *   3. Operate is previewed and bought; Autumn and Stripe both show it active and its invoice paid.
 *   4. An approved credit pack and messaging funds are bought; Autumn's balances grow by exactly that much.
 *   5. A purchase on a card whose bank asks for approval (3-D Secure) leaves an open invoice; paying that invoice
 *      as the billing workspace does settles it, and Autumn's balance follows once Stripe tells it.
 *   6. A card that always disputes: Stripe opens a dispute on the payment (the stripe-billing webhook then records it).
 *   7. The plan is cancelled immediately, so nothing renews.
 * Each step prints PASS or FAIL; the exit code is 1 if any failed. Keys are never printed.
 */
const autumnKey = process.env.AUTUMN_SECRET_KEY?.trim() ?? "";
const stripeKey = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
if (!autumnKey.startsWith("am_sk_test_")) {
  console.error("Refused: AUTUMN_SECRET_KEY must be an Autumn sandbox key (am_sk_test_…).");
  process.exit(2);
}
if (!/^(sk|rk)_test_/.test(stripeKey)) {
  console.error("Refused: STRIPE_SECRET_KEY must be a Stripe test-mode key (sk_test_… or rk_test_…).");
  process.exit(2);
}

const CREDITS = "selestial_credits";
const MESSAGING = "messaging_balance";
const PACK = { planId: "credit_pack_25", credits: 480, priceCents: 2_500 };
const SUCCESS = "https://example.com/selestial-e2e";
const results = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function autumn(path, body, idempotencyKey) {
  const response = await fetch(`https://api.useautumn.com${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${autumnKey}`, "Content-Type": "application/json", "x-api-version": "2.6.0", ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text.slice(0, 200) };
  }
  return { status: response.status, data };
}

function form(params, prefix = "") {
  const pairs = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) value.forEach((item, index) => (typeof item === "object" ? pairs.push(...form(item, `${name}[${index}]`)) : pairs.push(`${encodeURIComponent(`${name}[${index}]`)}=${encodeURIComponent(String(item))}`)));
    else if (typeof value === "object") pairs.push(...form(value, name));
    else pairs.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`);
  }
  return pairs;
}

async function stripe(method, path, params = {}) {
  const query = form(params).join("&");
  const response = await fetch(`https://api.stripe.com${path}${method === "GET" && query ? `?${query}` : ""}`, {
    method,
    headers: { Authorization: `Bearer ${stripeKey}`, ...(method === "GET" ? {} : { "Content-Type": "application/x-www-form-urlencoded" }) },
    body: method === "GET" ? undefined : query,
    signal: AbortSignal.timeout(30_000),
  });
  return { status: response.status, data: await response.json() };
}

async function step(name, work) {
  try {
    const detail = await work();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}${detail ? ` (${detail})` : ""}`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function must(condition, words) {
  if (!condition) throw new Error(words);
}

const attachBody = (customerId, planId, extra = {}) => ({ customer_id: customerId, plan_id: planId, success_url: SUCCESS, redirect_mode: "if_required", ...extra });
const balanceOf = async (customerId, feature) => (await autumn("/v1/customers.get", { customer_id: customerId })).data?.balances?.[feature]?.remaining ?? 0;
async function until(check, seconds = 60) {
  for (let i = 0; i < seconds / 3; i++) {
    if (await check()) return true;
    await sleep(3_000);
  }
  return false;
}

const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.replace(/[^a-z0-9]/g, "");
const customerId = `company_e2e${suffix}`;
let stripeCustomerId = null;
console.log(`Sandbox customer ${customerId}\n`);

await step("Autumn creates the customer, and a plan bought with no card asks for payment", async () => {
  const created = await autumn("/v1/customers.get_or_create", { customer_id: customerId, name: "Selestial e2e" });
  must(created.status === 200, `customers.get_or_create answered ${created.status}`);
  const attached = await autumn("/v1/billing.attach", attachBody(customerId, "operate", { carry_over_usages: { enabled: true, feature_ids: [CREDITS] } }), `e2e:${suffix}:nocard`);
  must(attached.status === 200 && attached.data?.payment_url, "Autumn did not ask for payment on a customer with no card");
  const fetched = await autumn("/v1/customers.get", { customer_id: customerId });
  stripeCustomerId = fetched.data?.stripe_id ?? null;
  must(stripeCustomerId, "Autumn has no Stripe customer for it yet");
  return `Stripe customer ${stripeCustomerId}`;
});

async function saveCard(token) {
  const attached = await stripe("POST", `/v1/payment_methods/${token}/attach`, { customer: stripeCustomerId });
  must(attached.status === 200, `attaching ${token} answered ${attached.status}`);
  const set = await stripe("POST", `/v1/customers/${stripeCustomerId}`, { invoice_settings: { default_payment_method: attached.data.id } });
  must(set.status === 200, "setting the default card failed");
  return attached.data.id;
}

await step("A card saved by SetupIntent on Autumn's Stripe customer becomes the default", async () => {
  must(stripeCustomerId, "no Stripe customer");
  const intent = await stripe("POST", "/v1/setup_intents", { customer: stripeCustomerId, payment_method: "pm_card_visa", confirm: true, usage: "off_session", automatic_payment_methods: { enabled: true, allow_redirects: "never" } });
  must(intent.status === 200 && intent.data.status === "succeeded", `SetupIntent ended ${intent.data?.status ?? intent.status}`);
  const set = await stripe("POST", `/v1/customers/${stripeCustomerId}`, { invoice_settings: { default_payment_method: intent.data.payment_method } });
  must(set.status === 200, "setting the default card failed");
});

await step("Operate is previewed and bought; Autumn and Stripe both show it active and paid", async () => {
  const body = attachBody(customerId, "operate", { carry_over_usages: { enabled: true, feature_ids: [CREDITS] } });
  const preview = await autumn("/v1/billing.preview_attach", body);
  must(preview.status === 200 && typeof preview.data?.total === "number", "preview_attach gave no total");
  const bought = await autumn("/v1/billing.attach", body, `e2e:${suffix}:operate`);
  must(bought.status === 200 && !bought.data?.payment_url, "attach asked for payment with a card on file");
  const active = await until(async () => (await autumn("/v1/customers.get", { customer_id: customerId })).data?.subscriptions?.some((row) => row.plan_id === "operate" && row.status === "active"));
  must(active, "Autumn never showed Operate active");
  const subs = await stripe("GET", "/v1/subscriptions", { customer: stripeCustomerId, status: "active" });
  must(subs.data?.data?.length === 1, "Stripe has no active subscription");
  const invoices = await stripe("GET", "/v1/invoices", { customer: stripeCustomerId, status: "paid", limit: 5 });
  must(invoices.data?.data?.some((row) => Math.round(row.amount_paid) === Math.round(preview.data.total * 100)), "no paid Stripe invoice for the previewed total");
  return `$${preview.data.total}`;
});

await step("An approved credit pack adds exactly its credits", async () => {
  const before = await balanceOf(customerId, CREDITS);
  const body = attachBody(customerId, PACK.planId, { feature_quantities: [{ feature_id: CREDITS, quantity: PACK.credits }] });
  const preview = await autumn("/v1/billing.preview_attach", body);
  must(Math.round(Number(preview.data?.total) * 100) === PACK.priceCents, `the pack costs ${preview.data?.total} in Autumn, not $${PACK.priceCents / 100}`);
  const bought = await autumn("/v1/billing.attach", body, `e2e:${suffix}:pack`);
  must(bought.status === 200 && !bought.data?.payment_url, "the pack asked for payment with a card on file");
  must(await until(async () => (await balanceOf(customerId, CREDITS)) === before + PACK.credits), "credits did not grow by the pack");
});

await step("Messaging funds add exactly what was paid", async () => {
  const before = await balanceOf(customerId, MESSAGING);
  const bought = await autumn("/v1/billing.attach", attachBody(customerId, "messaging_top_up", { feature_quantities: [{ feature_id: MESSAGING, quantity: 100_000 }] }), `e2e:${suffix}:messaging`);
  must(bought.status === 200 && !bought.data?.payment_url, "messaging funds asked for payment with a card on file");
  must(await until(async () => (await balanceOf(customerId, MESSAGING)) === before + 100_000), "the messaging balance did not grow by $10.00");
});

await step("A bank that asks for approval leaves an open invoice; paying it as the workspace does settles it", async () => {
  await saveCard("pm_card_authenticationRequired");
  const before = await balanceOf(customerId, CREDITS);
  const bought = await autumn("/v1/billing.attach", attachBody(customerId, PACK.planId, { feature_quantities: [{ feature_id: CREDITS, quantity: PACK.credits }] }), `e2e:${suffix}:3ds`);
  must(bought.status === 200, `attach answered ${bought.status}`);
  const invoiceId = bought.data?.invoice?.stripe_id;
  must(invoiceId || bought.data?.payment_url, "Autumn neither named the invoice nor asked for payment");
  const open = invoiceId ? (await stripe("GET", `/v1/invoices/${invoiceId}`)).data : (await stripe("GET", "/v1/invoices", { customer: stripeCustomerId, status: "open", limit: 1 })).data?.data?.[0];
  must(open?.status === "open", "no open invoice waiting for approval");
  // The Owner approves with their bank in the browser; in test mode, a card that needs no approval stands in for it.
  const visa = await saveCard("pm_card_visa");
  const paid = await stripe("POST", `/v1/invoices/${open.id}/pay`, { payment_method: visa });
  must(paid.data?.status === "paid", `paying the invoice ended ${paid.data?.status ?? paid.status}`);
  must(await until(async () => (await balanceOf(customerId, CREDITS)) === before + PACK.credits, 90), "Autumn's balance did not follow the paid invoice (check the sandbox's Stripe webhook to Autumn)");
});

await step("A disputed payment opens a dispute in Stripe", async () => {
  await saveCard("pm_card_createDispute");
  const bought = await autumn("/v1/billing.attach", attachBody(customerId, "messaging_top_up", { feature_quantities: [{ feature_id: MESSAGING, quantity: 10_000 }] }), `e2e:${suffix}:dispute`);
  must(bought.status === 200, `attach answered ${bought.status}`);
  const found = await until(async () => ((await stripe("GET", "/v1/disputes", { limit: 10 })).data?.data ?? []).some((row) => row.created * 1000 > Date.now() - 10 * 60_000), 90);
  must(found, "Stripe opened no dispute");
  return "check Staff › Finance and Operations on the sandbox deployment for the incident";
});

await step("The plan is cancelled at once, so nothing renews", async () => {
  await saveCard("pm_card_visa");
  const cancelled = await autumn("/v1/billing.update", { customer_id: customerId, plan_id: "operate", cancel_action: "cancel_immediately" }, `e2e:${suffix}:cancel`);
  must(cancelled.status === 200, `billing.update answered ${cancelled.status}`);
  must(await until(async () => ((await stripe("GET", "/v1/subscriptions", { customer: stripeCustomerId, status: "active" })).data?.data ?? []).length === 0), "Stripe still has an active subscription");
});

const failed = results.filter((row) => !row.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed. Customer ${customerId} is left in the sandbox for inspection.`);
process.exit(failed ? 1 : 0);
