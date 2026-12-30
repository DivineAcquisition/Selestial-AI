/**
 * Contractor pay over Stripe Connect: the only place Selestial talks to the Stripe account that carries it.
 *
 * How the money flows (docs/finance/connect-pay.md): an Owner approves one pay run, that company's own bank is charged
 * for exactly that run, and once the charge has cleared and been held, each contractor is paid from it. Every transfer
 * names the charge it is paid from (source_transaction), so Stripe itself refuses to pay one company's contractors with
 * another company's money, or with more than was collected.
 *
 * The key is this feature's own (CONNECT_PAY_KEY), and never the one plans, bookings and partner payouts use. By the owner's
 * decision of December 30, 2026 it may belong to Selestial's main Stripe account, where contractors' money then waits beside
 * Selestial's own. What keeps the two apart there: no bank is charged unless that account's payouts are manual
 * (payoutsAreManual), partner payouts leave contractors' money alone, and staff see how much of the balance isn't Selestial's
 * (connectRuns.ts setAsideCents).
 */
import { environment, isNonProduction } from "../environment";
import { accountInStripeKey, formEncode } from "./stripe";
import { AchError } from "./stripeAch";

export const CONNECT_STRIPE_VERSION = "2026-12-16.endive";
const BASE = "https://api.stripe.com/v1/";

export type Mode = "test" | "live";
export type Platform = { mode: Mode; /** Which Stripe account the key belongs to, without "acct_". */ account: string; /** It is the account Selestial's own income is in, or can't be told apart from it. */ shared: boolean; deployment: string; maxRunCents: number };

export const PLATFORM_PROBLEMS = ["not_open", "not_configured", "bad_key", "shared_key", "wrong_deployment", "sending_off"] as const;
export type PlatformProblem = (typeof PLATFORM_PROBLEMS)[number];

const DEFAULT_MAX_RUN_CENTS = 1_000_000;

function platformKey(): { key: string; mode: Mode } | null {
  const key = process.env.CONNECT_PAY_KEY?.trim() ?? "";
  const mode = /^(?:sk|rk)_(test|live)_/.exec(key)?.[1] as Mode | undefined;
  return mode ? { key, mode } : null;
}

/**
 * Whether money in this account sits beside Selestial's own income: it is the billing key's account, or nothing says it isn't.
 * Asked of each run as well as of the setup, so pulling or changing CONNECT_PAY_* never makes contractors' money look free.
 */
export function besideBilling(where: { mode: Mode; account: string }): boolean {
  const billing = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (!billing) return false;
  const mode = /^(?:sk|rk)_(test|live)_/.exec(billing)?.[1];
  const account = accountInStripeKey(billing);
  return (!mode || mode === where.mode) && (!account || account === where.account);
}

/** The setup as it stands, or the first thing wrong with it. A code only: no value from the setup is ever returned. */
export function connectPlatform(): { ok: true; platform: Platform } | { ok: false; problem: PlatformProblem } {
  const no = (problem: PlatformProblem) => ({ ok: false as const, problem });
  const deployment = process.env.CONVEX_CLOUD_URL;
  if (!process.env.CONNECT_PAY_KEY?.trim() || !deployment) return no("not_configured");
  const found = platformKey();
  if (!found || (found.mode === "live" && isNonProduction())) return no("bad_key");
  const billing = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  const account = accountInStripeKey(found.key);
  // Its own key, whichever account it is in: one that can only do this, and can be taken away without stopping anything else.
  if (found.mode === "live" && found.key === billing) return no("shared_key");
  // A run is only ever followed up in the account it was charged in, so a key has to say which one that is.
  if (!account) return no("bad_key");
  // Test money never touches the backend that holds real pay records: a job "paid" with it could never be owed again.
  if (found.mode === "test" && environment() === "production") return no("wrong_deployment");
  // One deployment is named as the live one. Test money is refused there, and real money everywhere else.
  if ((found.mode === "live") !== (process.env.CONNECT_PAY_LIVE_URL === deployment)) return no("wrong_deployment");
  const limit = Number(process.env.CONNECT_PAY_MAX_RUN_CENTS ?? DEFAULT_MAX_RUN_CENTS);
  return { ok: true, platform: { mode: found.mode, account, shared: besideBilling({ mode: found.mode, account }), deployment, maxRunCents: Number.isSafeInteger(limit) && limit > 0 ? limit : DEFAULT_MAX_RUN_CENTS } };
}

/** Whether this company may use it. Opened company by company: CONNECT_PAY_COMPANIES names them, and unset means nobody. */
export function connectOpenTo(company: string): boolean {
  return (process.env.CONNECT_PAY_COMPANIES ?? "").split(",").map((id) => id.trim()).includes(company);
}

/** Whether a new charge or transfer may be asked for. Unset (the default) stops every company at once; reading never depends on it. */
export const connectSending = (mode: Mode): boolean => process.env.CONNECT_PAY_SEND === mode;

/** What this company may do now: everything, or the first thing in the way. */
export function connectReady(company: string): { ok: true; platform: Platform } | { ok: false; problem: PlatformProblem } {
  if (!connectOpenTo(company)) return { ok: false, problem: "not_open" };
  const found = connectPlatform();
  if (!found.ok) return found;
  return connectSending(found.platform.mode) ? found : { ok: false, problem: "sending_off" };
}

// ── Calling Stripe ───────────────────────────────────────────────────────────────────────────────

const word = (value: unknown): string | null => (typeof value === "string" && /^[a-z0-9_]{1,64}$/.test(value) ? value : null);

/**
 * Keeps Stripe's answers, headers and authorization out of logs, events and scheduler arguments: only a code comes back.
 * refused means Stripe said no and made nothing. unknown means it may have been made, so it is looked for, never assumed.
 *
 * `via` is a cleaning company's own key, for pay from its own Stripe account (ownStripe.ts). Without it, Selestial's is used.
 */
async function call<R>(method: "GET" | "POST", path: string, params: Record<string, unknown> = {}, idempotencyKey?: string, via?: string): Promise<R> {
  const found = via ? null : connectPlatform();
  const key = via ?? platformKey()?.key;
  if (found?.ok === false || !key) throw new AchError("unverified", "Contractor pay isn't set up", found?.ok === false ? found.problem : "not_configured");
  const body = formEncode(params).join("&");
  let response: Response;
  try {
    response = await fetch(BASE + path + (method === "GET" && body ? `?${body}` : ""), {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(method === "POST" ? 30_000 : 15_000),
      headers: { Authorization: `Bearer ${key}`, "Stripe-Version": CONNECT_STRIPE_VERSION, ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) },
      ...(method === "POST" ? { body } : {}),
    });
  } catch {
    throw new AchError("unknown", "Stripe did not confirm the request");
  }
  if (!response.ok) {
    const answer: unknown = [400, 401, 402, 403, 404].includes(response.status) ? await response.json().catch(() => null) : null;
    const error = (answer as { error?: { code?: unknown; type?: unknown; decline_code?: unknown; message?: unknown } } | null)?.error;
    const code = (via && error ? setupCode(response.status, word(error.code), String(error.message ?? "")) : null) ?? word(error?.code) ?? word(error?.type);
    throw new AchError(code ? "refused" : "unknown", "Stripe did not confirm the request", code);
  }
  try {
    return (await response.json()) as R;
  } catch {
    throw new AchError("unknown", "Stripe did not confirm the request");
  }
}

/** What a company has to put right in its own Stripe account, told by the status or by the page Stripe points to. Its words go no further. */
function setupCode(status: number, code: string | null, message: string): string | null {
  // One contractor's account is gone or no longer theirs. Stripe answers that with a 403 too, and it says nothing about the key.
  if (code === "account_invalid" || code === "resource_missing") return code;
  if (/does not have access to account/i.test(message)) return "account_invalid";
  if (status === 401) return "key_refused";
  if (status === 403) return "key_permissions";
  if (/signed up for Connect/i.test(message)) return "connect_off";
  return /platform-profile|responsibilities of/i.test(message) ? "connect_profile" : null;
}

const id = (value: unknown): string | null => (typeof value === "string" ? value : ((value as { id?: unknown } | null)?.id as string | undefined) ?? null);
const wrong = (code: string) => new AchError("unverified", "Unexpected answer from Stripe", code);
const live = (mode: Mode) => mode === "live";

/**
 * Whether this Stripe account keeps its balance until someone sends it on. With automatic payouts, contractors' money that is
 * waiting could go to Selestial's own bank before they are paid. Throws when Stripe doesn't say.
 */
export async function payoutsAreManual(): Promise<boolean> {
  const s = await call<{ object?: unknown; payments?: { payouts?: { schedule?: { interval?: unknown } | null } | null } | null }>("GET", "balance_settings");
  const every = word(s.payments?.payouts?.schedule?.interval);
  if (s.object !== "balance_settings" || !every) throw wrong("balance_settings_unexpected");
  return every === "manual";
}

// ── The company's bank ───────────────────────────────────────────────────────────────────────────

/** This company as a customer of the contractor pay account only. It shares nothing with its Selestial plan. */
export async function createCustomer(input: { company: string; name: string }): Promise<string> {
  const c = await call<{ id?: unknown }>("POST", "customers", { name: input.name.slice(0, 200), metadata: { selestial_company: input.company, purpose: "contractor_pay" } }, `cpay_customer_${input.company}`);
  if (typeof c.id !== "string") throw wrong("customer_mismatch");
  return c.id;
}

/** Stripe's own page, where the Owner signs in to the company's bank and authorizes the charges they approve. Selestial never sees the numbers. */
export async function openBankPage(input: { company: string; customer: string; attempt: number; back: string }): Promise<{ session: string; url: string; expiresAt: number }> {
  const s = await call<{ id?: unknown; url?: unknown; expires_at?: unknown }>("POST", "checkout/sessions", {
    mode: "setup", customer: input.customer, currency: "usd", allowed_payment_method_types: ["us_bank_account"],
    payment_method_options: { us_bank_account: { verification_method: "instant", financial_connections: { permissions: ["payment_method"] } } },
    metadata: { selestial_company: input.company }, success_url: `${input.back}&bank=returned`, cancel_url: `${input.back}&bank=canceled`,
  }, `cpay_bank_${input.company}_${input.attempt}`);
  if (typeof s.id !== "string" || typeof s.url !== "string" || !s.url.startsWith("https://checkout.stripe.com/")) throw wrong("session_mismatch");
  return { session: s.id, url: s.url, expiresAt: typeof s.expires_at === "number" ? s.expires_at * 1000 : Date.now() + 3_600_000 };
}

export type Bank = { bank: string; mandate: string; last4: string; name: string };
type RawBank = { id?: unknown; type?: unknown; us_bank_account?: { last4?: unknown; bank_name?: unknown; account_holder_type?: unknown } | null };

/** The bank the Owner chose on Stripe's page, or why it can't be used. Null while they haven't finished. */
export async function chosenBank(input: { company: string; customer: string; session: string; mode: Mode }): Promise<{ ok: true; value: Bank } | { ok: false; code: string } | null> {
  const s = await call<{ id?: unknown; livemode?: unknown; status?: unknown; customer?: unknown; metadata?: { selestial_company?: unknown }; setup_intent?: { status?: unknown; mandate?: unknown; payment_method?: RawBank } | null }>(
    "GET", `checkout/sessions/${encodeURIComponent(input.session)}`, { expand: ["setup_intent.payment_method"] });
  if (s.id !== input.session || s.livemode !== live(input.mode) || id(s.customer) !== input.customer || s.metadata?.selestial_company !== input.company) throw wrong("session_mismatch");
  if (s.status === "expired") return { ok: false, code: "bank_not_finished" };
  if (s.status !== "complete" || s.setup_intent?.status !== "succeeded") return null;
  const pm = s.setup_intent.payment_method;
  const mandate = id(s.setup_intent.mandate);
  if (typeof pm?.id !== "string" || pm.type !== "us_bank_account" || !mandate || !/^\d{4}$/.test(String(pm.us_bank_account?.last4))) throw wrong("bank_mismatch");
  // A personal account can take a charge back for 60 days; a business one has two bank days. Only the second can fund pay.
  if (pm.us_bank_account?.account_holder_type !== "company") return { ok: false, code: "bank_personal" };
  return { ok: true, value: { bank: pm.id, mandate, last4: String(pm.us_bank_account.last4), name: typeof pm.us_bank_account.bank_name === "string" ? pm.us_bank_account.bank_name.slice(0, 60) : "Your bank" } };
}

// ── A contractor's payout account ────────────────────────────────────────────────────────────────

/**
 * One Stripe account for one contractor at one company. Stripe collects who they are, their bank and their tax details.
 * Selestial answers for the account's fees and losses. Stripe says to set it up this way whenever the charge is made on the
 * platform and the money transferred on (docs.stripe.com/connect/integration-recommendations): anything else is ignored or
 * refused. Neither can be changed afterwards. Nothing is ever taken out of these accounts, which is what would make a loss.
 */
export async function createPayee(input: { company: string; cleaner: string; email?: string }, via?: string): Promise<string> {
  const a = await call<{ id?: unknown }>("POST", "accounts", {
    country: "US", email: input.email,
    controller: { stripe_dashboard: { type: "express" }, fees: { payer: "application" }, losses: { payments: "application" }, requirement_collection: "stripe" },
    capabilities: { transfers: { requested: true } },
    metadata: { selestial_company: input.company, selestial_cleaner: input.cleaner },
  }, `cpay_payee_${input.company}_${input.cleaner}`, via);
  if (typeof a.id !== "string" || !/^acct_[a-zA-Z0-9]+$/.test(a.id)) throw wrong("payee_mismatch");
  return a.id;
}

export async function openPayeePage(input: { account: string; back: string }, via?: string): Promise<{ url: string; expiresAt: number }> {
  const l = await call<{ url?: unknown; expires_at?: unknown }>("POST", "account_links", { account: input.account, refresh_url: `${input.back}?again=1`, return_url: input.back, type: "account_onboarding", collection_options: { fields: "eventually_due" } }, undefined, via);
  if (typeof l.url !== "string" || !l.url.startsWith("https://connect.stripe.com/")) throw wrong("payee_mismatch");
  return { url: l.url, expiresAt: typeof l.expires_at === "number" ? l.expires_at * 1000 : Date.now() + 5 * 60_000 };
}

/** Stripe's own page for an account already set up, where they see their payouts and change their bank. Opens once. */
export async function openPayeeAccount(account: string): Promise<{ url: string; expiresAt: number }> {
  const l = await call<{ url?: unknown }>("POST", `accounts/${encodeURIComponent(account)}/login_links`);
  if (typeof l.url !== "string" || !l.url.startsWith("https://connect.stripe.com/")) throw wrong("payee_mismatch");
  return { url: l.url, expiresAt: Date.now() + 5 * 60_000 };
}

export type Payee = { ok: true; last4: string } | { ok: false; code: string };

type RawPayee = { id?: unknown; metadata?: { selestial_company?: unknown; selestial_cleaner?: unknown }; details_submitted?: unknown; payouts_enabled?: unknown; capabilities?: { transfers?: unknown }; requirements?: { disabled_reason?: unknown } | null; external_accounts?: { data?: { object?: unknown; last4?: unknown; default_for_currency?: unknown }[] } };

/** Whether Stripe says this contractor can be paid now. The account carries both Selestial IDs, so another one is refused. */
export async function readPayee(input: { company: string; cleaner: string; account: string }, via?: string): Promise<Payee> {
  const a = await call<RawPayee>("GET", `accounts/${encodeURIComponent(input.account)}`, {}, undefined, via).catch((error: unknown) => {
    // Stripe says there is no such account, or it isn't one of ours. That is an answer, not a missing one.
    if (error instanceof AchError && error.kind === "refused" && (error.code === "resource_missing" || error.code === "account_invalid")) return null;
    throw error;
  });
  if (!a) return { ok: false, code: "payee_mismatch" };
  if (a.id !== input.account || a.metadata?.selestial_company !== input.company || a.metadata?.selestial_cleaner !== input.cleaner) return { ok: false, code: "payee_mismatch" };
  if (a.details_submitted !== true) return { ok: false, code: "payee_unfinished" };
  if (String(a.requirements?.disabled_reason ?? "").startsWith("rejected")) return { ok: false, code: "payee_rejected" };
  if (a.capabilities?.transfers !== "active" || a.payouts_enabled !== true) return { ok: false, code: "payee_restricted" };
  const accounts = a.external_accounts?.data ?? [];
  const last4 = String((accounts.find((x) => x.default_for_currency === true) ?? accounts[0])?.last4 ?? "");
  return /^\d{4}$/.test(last4) ? { ok: true, last4 } : { ok: false, code: "payee_restricted" };
}

// ── Collecting one run ───────────────────────────────────────────────────────────────────────────

export type Collect = { company: string; run: string; customer: string; bank: string; mandate: string; cents: number; mode: Mode };
export type Charge = {
  intent: string; charge: string | null;
  /** cleared: Stripe has the money. bounced: the bank refused it, or took it back later. */
  state: "processing" | "cleared" | "bounced";
  reason?: string; availableOn?: number; feeCents?: number;
};
type RawIntent = {
  id?: unknown; object?: unknown; livemode?: unknown; status?: unknown; amount?: unknown; currency?: unknown; customer?: unknown; payment_method?: unknown; metadata?: { selestial_run?: unknown; selestial_company?: unknown };
  last_payment_error?: { code?: unknown } | null;
  latest_charge?: { id?: unknown; status?: unknown; disputed?: unknown; failure_code?: unknown; balance_transaction?: { fee?: unknown; available_on?: unknown } | string | null } | string | null;
};

function verifiedCharge(t: Collect, i: RawIntent, ref?: string): Charge {
  if (i.object !== "payment_intent" || typeof i.id !== "string" || (ref !== undefined && i.id !== ref) || i.livemode !== live(t.mode) || i.amount !== t.cents || i.currency !== "usd" ||
      id(i.customer) !== t.customer || i.metadata?.selestial_run !== t.run || i.metadata?.selestial_company !== t.company) throw wrong("charge_mismatch");
  const c = typeof i.latest_charge === "object" ? i.latest_charge : null;
  const charge = id(i.latest_charge);
  const bt = typeof c?.balance_transaction === "object" ? c.balance_transaction : null;
  const known = { intent: i.id, charge, ...(typeof bt?.fee === "number" ? { feeCents: bt.fee } : {}), ...(typeof bt?.available_on === "number" ? { availableOn: bt.available_on * 1000 } : {}) };
  if (c?.disputed === true) return { ...known, state: "bounced", reason: "disputed" };
  if (i.status === "requires_payment_method" || i.status === "canceled" || c?.status === "failed") return { ...known, state: "bounced", reason: word(c?.failure_code) ?? word(i.last_payment_error?.code) ?? "bank_refused" };
  if (i.status === "succeeded" && c?.status === "succeeded" && charge) return { ...known, state: "cleared" };
  if (i.status === "processing") return { ...known, state: "processing" };
  // Anything else waits for a person at Stripe. It is not money, so it is never treated as cleared.
  throw wrong("charge_unexpected");
}
const WITH_CHARGE = { expand: ["latest_charge.balance_transaction"] };

/** Charges the company's bank for one approved run. One key for one run: asked twice, Stripe makes one charge. */
export async function collect(t: Collect): Promise<Charge> {
  if (!Number.isSafeInteger(t.cents) || t.cents <= 0) throw wrong("charge_mismatch");
  return verifiedCharge(t, await call<RawIntent>("POST", "payment_intents", {
    amount: t.cents, currency: "usd", customer: t.customer, payment_method: t.bank, allowed_payment_method_types: ["us_bank_account"], mandate: t.mandate, off_session: true, confirm: true,
    description: "Contractor pay", transfer_group: t.run, metadata: { selestial_run: t.run, selestial_company: t.company }, ...WITH_CHARGE,
  }, `cpay_collect_${t.run}`));
}
export async function readCollect(t: Collect, intent: string): Promise<Charge> {
  return verifiedCharge(t, await call<RawIntent>("GET", `payment_intents/${encodeURIComponent(intent)}`, WITH_CHARGE), intent);
}

type List<R> = { data?: R[]; has_more?: unknown };
/** Every row that could be the one asked for, or a refusal to say: "not found" is never claimed from a partial look. */
async function every<R extends { id?: unknown }>(path: string, params: Record<string, unknown>, via?: string): Promise<R[]> {
  const out: R[] = [];
  let after: string | undefined;
  for (let page = 0; page < 5; page += 1) {
    const list = await call<List<R>>("GET", path, { ...params, limit: 100, starting_after: after }, undefined, via);
    if (!Array.isArray(list.data)) throw wrong("list_unexpected");
    out.push(...list.data);
    if (list.has_more !== true) return out;
    after = id(list.data.at(-1)) ?? undefined;
  }
  throw new AchError("unknown", "Too many records to check them all");
}
const only = <R,>(rows: R[]): R | null => { if (rows.length > 1) throw wrong("duplicate_operation"); return rows[0] ?? null; };

/** Looks for a run's charge whose answer was lost, by the run written on it. */
export async function findCollect(t: Collect, askedAt: number): Promise<Charge | null> {
  const row = only((await every<RawIntent>("payment_intents", { customer: t.customer, created: { gte: Math.floor(askedAt / 1000) - 86_400 } })).filter((i) => i.metadata?.selestial_run === t.run));
  return row ? readCollect(t, row.id as string) : null;
}

// ── Paying one contractor from that run ──────────────────────────────────────────────────────────

/** `charge` is the company's own charge this comes out of. Null: it comes from the balance of the company's own Stripe account. */
export type Pay = { company: string; run: string; key: string; account: string; charge: string | null; cents: number; mode: Mode };
export type Paid = { ref: string; reversedCents: number };
type RawTransfer = { id?: unknown; object?: unknown; livemode?: unknown; amount?: unknown; currency?: unknown; destination?: unknown; source_transaction?: unknown; transfer_group?: unknown; amount_reversed?: unknown; metadata?: { selestial_operation?: unknown } };

function verifiedTransfer(t: Pay, r: RawTransfer): Paid {
  if (r.object !== "transfer" || typeof r.id !== "string" || !/^tr_[a-zA-Z0-9]+$/.test(r.id) || r.livemode !== live(t.mode) || r.amount !== t.cents || r.currency !== "usd" || id(r.destination) !== t.account ||
      id(r.source_transaction) !== t.charge || r.transfer_group !== t.run || r.metadata?.selestial_operation !== t.key) throw wrong("transfer_mismatch");
  return { ref: r.id, reversedCents: typeof r.amount_reversed === "number" ? r.amount_reversed : 0 };
}

/**
 * Pays one contractor out of their company's own charge, or with the company's own key, out of its own balance. From
 * Selestial's account there is never a transfer without that charge: Stripe would allow one.
 */
export async function payFrom(t: Pay, via?: string): Promise<Paid> {
  if (!Number.isSafeInteger(t.cents) || t.cents <= 0 || (via ? t.charge !== null : !/^(?:py|ch)_[a-zA-Z0-9]+$/.test(t.charge ?? ""))) throw wrong("transfer_mismatch");
  return verifiedTransfer(t, await call<RawTransfer>("POST", "transfers", {
    amount: t.cents, currency: "usd", destination: t.account, source_transaction: t.charge, transfer_group: t.run, description: "Contractor pay", metadata: { selestial_operation: t.key, selestial_company: t.company },
  }, t.key, via));
}
/** What Stripe has for these payments, by the key written on each. A payment that isn't there was never made. */
export async function findPaid(run: string, payments: readonly Pay[], via?: string): Promise<Map<string, Paid>> {
  const rows = await every<RawTransfer>("transfers", { transfer_group: run }, via);
  const out = new Map<string, Paid>();
  for (const t of payments) {
    const row = only(rows.filter((r) => r.metadata?.selestial_operation === t.key));
    if (row) out.set(t.key, verifiedTransfer(t, row));
  }
  return out;
}

// ── A company's own account ──────────────────────────────────────────────────────────────────────

/** What a company can pay out of its own Stripe balance now, in US cents. Money still clearing isn't in it. */
export async function ownAvailable(via: string): Promise<number> {
  const b = await call<{ object?: unknown; available?: { amount?: unknown; currency?: unknown }[] }>("GET", "balance", {}, undefined, via);
  if (b.object !== "balance" || !Array.isArray(b.available)) throw wrong("balance_unexpected");
  const usd = b.available.filter((x) => x.currency === "usd");
  if (usd.some((x) => !Number.isSafeInteger(x.amount))) throw wrong("balance_unexpected");
  return usd.reduce((sum, x) => sum + (x.amount as number), 0);
}
/** Whether the key may read the two other things a run needs. Throws with what is wrong. Makes nothing. */
export async function ownMayRead(via: string): Promise<void> {
  await Promise.all([call("GET", "accounts", { limit: 1 }, undefined, via), call("GET", "transfers", { limit: 1 }, undefined, via)]);
}
/** Stripe's own sign-in for contractors already set up, where they see their payouts and change their bank. */
export const EXPRESS_LOGIN = "https://connect.stripe.com/express_login";

// ── Giving back what wasn't used ─────────────────────────────────────────────────────────────────

export type Return = { run: string; n: number; intent: string; cents: number };
export type Returned = { ref: string; state: "pending" | "succeeded" | "failed" };
type RawRefund = { id?: unknown; object?: unknown; amount?: unknown; currency?: unknown; payment_intent?: unknown; status?: unknown; metadata?: { selestial_run?: unknown; selestial_return?: unknown } };

function verifiedReturn(t: Return, r: RawRefund): Returned {
  if (r.object !== "refund" || typeof r.id !== "string" || r.amount !== t.cents || r.currency !== "usd" || id(r.payment_intent) !== t.intent || r.metadata?.selestial_run !== t.run || r.metadata?.selestial_return !== String(t.n)) throw wrong("return_mismatch");
  return { ref: r.id, state: r.status === "succeeded" ? "succeeded" : r.status === "failed" || r.status === "canceled" ? "failed" : "pending" };
}
/** Sends what a run collected and didn't pay out back to the company's bank. */
export async function giveBack(t: Return): Promise<Returned> {
  return verifiedReturn(t, await call<RawRefund>("POST", "refunds", { payment_intent: t.intent, amount: t.cents, metadata: { selestial_run: t.run, selestial_return: String(t.n) } }, `cpay_return_${t.run}_${t.n}`));
}
export async function findReturn(t: Return): Promise<Returned | null> {
  const row = only((await every<RawRefund>("refunds", { payment_intent: t.intent })).filter((r) => r.metadata?.selestial_run === t.run && r.metadata?.selestial_return === String(t.n)));
  return row ? verifiedReturn(t, row) : null;
}
