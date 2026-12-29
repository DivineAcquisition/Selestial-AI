/**
 * A cleaning company's own Stripe Global Payouts account: the only place Selestial talks to it.
 *
 * Provisioning is server-only (docs/finance/company-ach.md). Nothing here can reach Selestial's billing key, its Connect
 * platform or another company: every call uses the one restricted credential stored for this company, checked against this
 * deployment and mode. Destination IDs refer to bank methods contractors enrolled with the company's Stripe account, and
 * each is pinned to the pay preference that was verified when it was enrolled.
 *
 * Contracts used, from docs.stripe.com on December 28, 2026 (API version below): PayoutIntent create, retrieve, list and
 * cancel; FinancialAccount retrieve; PayoutMethod retrieve; Account retrieve with configuration.recipient.
 */
export const STRIPE_VERSION = "2026-12-16.endive";
const BASE = "https://api.stripe.com/v2/";

export type Destination = { recipient: string; bank: string; preference: string };
export type Mode = "test" | "live";
export type Sender = {
  company: string; deployment: string; account: string; mode: Mode;
  reserveCents: number; maxRunCents: number; destinations: Record<string, Destination>;
};
export type Transfer = { account: string; recipient: string; bank: string; mode: Mode; reserveCents: number; preference: string };
export type Instruction = Transfer & { amount: number; key: string };

// ── This company's sender ────────────────────────────────────────────────────────────────────────

export const CONFIG_PROBLEMS = ["not_configured", "unreadable", "wrong_company", "wrong_deployment", "bad_mode", "bad_account", "bad_limits", "bad_destinations", "no_credential"] as const;
export type ConfigProblem = (typeof CONFIG_PROBLEMS)[number];

/** The company's sender, or the first thing wrong with its setup. A code only: no value from the setup is ever returned. */
export function configured(company: string): { ok: true; sender: Sender } | { ok: false; problem: ConfigProblem } {
  const no = (problem: ConfigProblem) => ({ ok: false as const, problem });
  const raw = process.env["ACH_CONFIG_" + company];
  if (!raw || !process.env.CONVEX_CLOUD_URL) return no("not_configured");
  let s: Sender;
  try {
    s = JSON.parse(raw) as Sender;
  } catch {
    return no("unreadable");
  }
  if (!s || typeof s !== "object") return no("unreadable");
  if (s.company !== company) return no("wrong_company");
  if (s.deployment !== process.env.CONVEX_CLOUD_URL) return no("wrong_deployment");
  if (s.mode !== "test" && s.mode !== "live") return no("bad_mode");
  if (typeof s.account !== "string" || !/^fa_[a-zA-Z0-9_]+$/.test(s.account)) return no("bad_account");
  if (!Number.isSafeInteger(s.reserveCents) || s.reserveCents < 1 || !Number.isSafeInteger(s.maxRunCents) || s.maxRunCents < 1) return no("bad_limits");
  if (!s.destinations || typeof s.destinations !== "object") return no("bad_destinations");
  const used = new Set<string>();
  for (const d of Object.values(s.destinations)) {
    // One bank method belongs to one contractor: shared, it would send one person's pay to another.
    if (!d || !/^acct_[a-zA-Z0-9_]+$/.test(d.recipient) || !/^usba_[a-zA-Z0-9_]+$/.test(d.bank) || !d.preference || used.has(d.bank)) return no("bad_destinations");
    used.add(d.bank);
  }
  if (!credential(company, s.mode)) return no("no_credential");
  return { ok: true, sender: s };
}

export function sender(company: string): Sender | null {
  const found = configured(company);
  return found.ok ? found.sender : null;
}

/** Only a restricted key of the right mode. A secret key, or a live key in a test setup, is never used. */
function credential(company: string, mode: Mode): string | null {
  const key = process.env["ACH_KEY_" + company];
  return key?.startsWith(`rk_${mode}_`) ? key : null;
}

/**
 * Whether new transfers may be sent. ACH_SEND unset (the default) is the emergency stop for every company here. A live
 * sender needs this exact deployment named as the live one, and a sandbox sender is refused there, so test and real
 * ledgers never mix. Reading a payout's status never depends on this.
 */
export function enabled(s: Pick<Sender, "mode" | "deployment">): boolean {
  return process.env.ACH_SEND === s.mode && (s.mode === "test" ? process.env.ACH_LIVE_URL !== s.deployment : process.env.ACH_LIVE_URL === s.deployment);
}

export function destination(s: Sender, cleaner: string, preference: string): Transfer | null {
  const d = s.destinations[cleaner];
  if (!d || d.preference !== preference) return null;
  return { account: s.account, mode: s.mode, reserveCents: s.reserveCents, recipient: d.recipient, bank: d.bank, preference };
}

export function binding(t: Transfer | null): string {
  return t ? [t.mode, t.account, t.recipient, t.bank, t.preference, t.reserveCents].join(":") : "";
}

/** What Stripe's answer about a contractor's bank is about. The company's own buffer and paying account don't change it. */
export const enrolledAs = (d: Destination, mode: Mode): string => [mode, d.recipient, d.bank, d.preference].join(":");

/** The last characters of a provider ID: enough to recognise it in Stripe, never the whole of it. */
export const suffix = (id: string) => `…${id.slice(-6)}`;

// ── Calling Stripe ───────────────────────────────────────────────────────────────────────────────

/**
 * refused: Stripe answered that it did not accept this request, so nothing was created by it. unknown: no answer, a
 * server error or an answer that can't be trusted, so what happened isn't known. Never carries Stripe's own text.
 */
export class AchError extends Error {
  constructor(readonly kind: "refused" | "unknown" | "unverified", message: string, readonly code: string | null = null) {
    super(message);
  }
}
const word = (value: unknown): string | null => (typeof value === "string" && /^[a-z0-9_]{1,64}$/.test(value) ? value : null);

/** Keeps provider responses, headers and authorization out of Convex logs, events and scheduler arguments. */
async function call(company: string, mode: Mode, path: string, post?: { key: string; body: unknown }) {
  const key = credential(company, mode);
  if (!key) throw new AchError("unverified", "Missing payout credential", "no_credential");
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method: post ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(post ? 30_000 : 15_000),
      headers: { Authorization: "Bearer " + key, "Stripe-Version": STRIPE_VERSION, ...(post ? { "Content-Type": "application/json", "Idempotency-Key": post.key } : {}) },
      ...(post ? { body: JSON.stringify(post.body) } : {}),
    });
  } catch {
    throw new AchError("unknown", "Provider did not confirm the request");
  }
  if (!response.ok) {
    // Only Stripe's own error object with a request-level status is a refusal. A conflict, a rate limit, a gateway or a
    // server error may hide a request that went through.
    const body: unknown = [400, 401, 402, 403, 404, 422].includes(response.status) ? await response.json().catch(() => null) : null;
    const error = (body as { error?: { code?: unknown; type?: unknown } } | null)?.error;
    const code = word(error?.code) ?? word(error?.type);
    throw new AchError(code ? "refused" : "unknown", "Provider did not confirm the request", code);
  }
  try {
    return await response.json();
  } catch {
    throw new AchError("unknown", "Provider did not confirm the request");
  }
}

// ── The funding account ──────────────────────────────────────────────────────────────────────────

/** Cleared USD the company can send now, and what is still on its way in or out when Stripe reports it. */
export type Balance = { availableCents: number; inboundPendingCents: number | null; outboundPendingCents: number | null };

const usdOf = (part: { usd?: { value?: unknown; currency?: unknown } } | undefined): number | null =>
  part?.usd?.currency === "usd" && Number.isSafeInteger(part.usd.value) ? (part.usd.value as number) : null;

/** Reads the company's own account, refusing one that isn't open, in the US, in this mode and marked as this company's. */
export async function balance(company: string, t: Pick<Sender, "mode" | "account">): Promise<Balance> {
  const fa = await call(company, t.mode, "money_management/financial_accounts/" + encodeURIComponent(t.account));
  const available = usdOf(fa.balance?.available);
  const code =
    fa.id !== t.account || fa.object !== "v2.money_management.financial_account" ? "account_mismatch"
    : fa.metadata?.selestial_company !== company ? "account_not_linked"
    : fa.livemode !== (t.mode === "live") ? "account_mode"
    : fa.country !== "US" ? "account_country"
    : fa.status !== "open" ? "account_not_open"
    : available === null ? "no_usd_balance"
    : null;
  if (code) throw new AchError("unverified", "Unverified company funding account", code);
  return { availableCents: available!, inboundPendingCents: usdOf(fa.balance?.inbound_pending), outboundPendingCents: usdOf(fa.balance?.outbound_pending) };
}

// ── A contractor's enrollment ────────────────────────────────────────────────────────────────────

export type Enrollment = { ok: true; last4: string } | { ok: false; code: string };

/**
 * Whether Stripe says this contractor can be paid by ACH at this bank method now. The recipient carries the company's and
 * the contractor's own Selestial IDs, so a recipient set up for somebody else is refused. Stripe checks that the bank
 * method belongs to the recipient when a payout is created; the answer is verified again there.
 */
export async function enrollment(company: string, mode: Mode, cleaner: string, d: Pick<Destination, "recipient" | "bank">): Promise<Enrollment> {
  const live = mode === "live";
  const account = await call(company, mode, `core/accounts/${encodeURIComponent(d.recipient)}?include[0]=configuration.recipient`);
  if (account.id !== d.recipient || account.livemode !== live) return { ok: false, code: "recipient_mismatch" };
  if (account.closed === true) return { ok: false, code: "recipient_closed" };
  if (account.metadata?.selestial_company !== company || account.metadata?.selestial_cleaner !== cleaner) return { ok: false, code: "recipient_not_linked" };
  const status = account.configuration?.recipient?.capabilities?.bank_accounts?.ach?.status;
  if (status !== "active") return { ok: false, code: status === "pending" ? "ach_pending" : ["restricted", "rejected", "unsupported"].includes(status) ? `ach_${status}` : "ach_not_requested" };
  const method = await call(company, mode, "money_management/payout_methods/" + encodeURIComponent(d.bank));
  if (method.id !== d.bank || method.object !== "v2.money_management.payout_method" || method.livemode !== live || method.type !== "bank_account") return { ok: false, code: "bank_mismatch" };
  if (method.archived === true || method.restricted === true) return { ok: false, code: "bank_unusable" };
  if (method.bank_account?.country !== "US" || !Array.isArray(method.bank_account.supported_currencies) || !method.bank_account.supported_currencies.includes("usd")) return { ok: false, code: "bank_not_us" };
  if (method.usage_status?.payments !== "eligible") return { ok: false, code: method.usage_status?.payments === "requires_action" ? "bank_requires_action" : "bank_unusable" };
  if (!/^\d{4}$/.test(method.bank_account.last4)) return { ok: false, code: "bank_mismatch" };
  return { ok: true, last4: method.bank_account.last4 };
}

// ── A payout ─────────────────────────────────────────────────────────────────────────────────────

/**
 * 'posted' means the money left the account, never proof the bank credited it. 'review' is a payout Stripe stopped on
 * (failed, returned or waiting for a confirmation). It can still be retried in Stripe, so it is never treated as not paid
 * until Stripe says it is canceled.
 */
export type Result = { ref: string; state: "pending" | "posted" | "canceled" | "review"; reason?: string; estimatedFeeCents?: number; /** Stripe says it left the account at some point. */ left?: boolean };

const REF = /^poi_[a-zA-Z0-9_]+$/;
export const isRef = (value: string) => REF.test(value);

function verified(t: Instruction, intent: Record<string, never> & { [key: string]: never }, ref?: string): Result {
  const i = intent as unknown as {
    object?: unknown; id: string; livemode?: unknown; status?: unknown;
    amount?: { value?: unknown; currency?: unknown }; from?: { financial_account?: unknown };
    to?: { recipient?: unknown; payout_method?: unknown; currency?: unknown }; metadata?: { selestial_operation?: unknown };
    status_transitions?: { posted_at?: unknown } | null;
    next_action?: { type?: unknown; handle_failure?: { failure_reason?: unknown } }; estimated_fees?: { amount?: { value?: unknown; currency?: unknown } }[];
  };
  if (i?.object !== "v2.money_management.payout_intent" || i.livemode !== (t.mode === "live") || typeof i.id !== "string" || !REF.test(i.id) ||
      (ref !== undefined && i.id !== ref) || i.from?.financial_account !== t.account || i.to?.recipient !== t.recipient || i.to?.payout_method !== t.bank ||
      i.amount?.value !== t.amount || i.amount?.currency !== "usd" || i.to?.currency !== "usd" || i.metadata?.selestial_operation !== t.key)
    throw new AchError("unverified", "Unexpected payout intent", "intent_mismatch");
  const state = i.status === "posted" ? "posted" : i.status === "canceled" ? "canceled" : i.status === "processing" || i.status === "pending" ? "pending" : "review";
  const reason = state !== "review" ? null : i.next_action?.type === "confirm" ? "needs_confirmation" : word(i.next_action?.handle_failure?.failure_reason) ?? "unknown_failure";
  // Stripe's estimate, kept as an estimate. What it actually charged is on the company's own Stripe statement.
  const fees = Array.isArray(i.estimated_fees) && i.estimated_fees.length && i.estimated_fees.every((f) => f?.amount?.currency === "usd" && Number.isSafeInteger(f.amount.value)) ? i.estimated_fees.reduce((sum, f) => sum + (f.amount!.value as number), 0) : null;
  return { ref: i.id, state, ...(reason ? { reason } : {}), ...(fees !== null ? { estimatedFeeCents: fees } : {}), ...(state === "posted" || typeof i.status_transitions?.posted_at === "string" ? { left: true } : {}) };
}

function checkInstruction(t: Instruction, ref?: string) {
  if (!Number.isSafeInteger(t.amount) || t.amount <= 0 || (ref !== undefined && !REF.test(ref))) throw new AchError("unverified", "Invalid transfer");
}

/** With `ref`, reads that payout and nothing else. Without, asks Stripe once to send it, under its one durable key. */
export async function payout(company: string, t: Instruction, ref?: string): Promise<Result> {
  checkInstruction(t, ref);
  const intent = ref
    ? await call(company, t.mode, "money_management/payout_intents/" + encodeURIComponent(ref))
    : await call(company, t.mode, "money_management/payout_intents", {
        key: t.key,
        body: {
          confirmation_method: "automatic",
          amount: { currency: "usd", value: t.amount },
          from: { financial_account: t.account, currency: "usd" },
          to: { recipient: t.recipient, payout_method: t.bank, currency: "usd", payout_method_options: { bank_account: { preferred_networks: ["ach"] } } },
          metadata: { selestial_operation: t.key },
        },
      });
  return verified(t, intent, ref);
}

/**
 * Cancels a payout Stripe stopped on, so it can never be retried there. Read first: only the exact payout recorded, and
 * only while it is stopped. Moves no money.
 */
export async function cancelStopped(company: string, t: Instruction, ref: string): Promise<Result> {
  const now = await payout(company, t, ref);
  if (now.state !== "review") return now;
  return verified(t, await call(company, t.mode, `money_management/payout_intents/${encodeURIComponent(ref)}/cancel`, { key: `${t.key}_cancel`, body: {} }), ref);
}

const PAGES = 10;

/** Clocks may differ, and a request may take a while: payouts this much older than the request can't be it. */
const BEFORE = 24 * 60 * 60_000;

/**
 * Looks for a payout whose answer was lost, by the operation key written on it. Reads only. `complete` is true only when
 * every payout that could be it was read and could be compared, so "not found" is never claimed from a partial look: the
 * whole list, or a list seen to run newest to oldest down to well before `askedAt`. A list in any other order is read whole.
 */
export async function find(company: string, t: Instruction, askedAt: number): Promise<{ complete: boolean; found: Result | null }> {
  checkInstruction(t);
  let page: string | null = null;
  let complete = true;
  let last = Number.POSITIVE_INFINITY;
  let newestFirst = true;
  const hits: string[] = [];
  for (let i = 0; i < PAGES; i += 1) {
    const list = (await call(company, t.mode, `money_management/payout_intents?limit=100${page ? `&page=${encodeURIComponent(page)}` : ""}`)) as { data?: unknown; next_page_url?: unknown };
    if (!Array.isArray(list.data)) throw new AchError("unverified", "Unexpected payout list");
    for (const row of list.data as { id?: unknown; created?: unknown; metadata?: { selestial_operation?: unknown } | null }[]) {
      const created = typeof row?.created === "string" ? Date.parse(row.created) : Number.NaN;
      newestFirst = newestFirst && created <= last;
      last = created;
      if (row?.metadata === undefined) complete = false;
      else if (row.metadata?.selestial_operation === t.key && typeof row.id === "string") hits.push(row.id);
    }
    if (!list.next_page_url || (newestFirst && last < askedAt - BEFORE)) {
      page = null;
      break;
    }
    page = typeof list.next_page_url === "string" ? new URL(list.next_page_url, BASE).searchParams.get("page") : null;
    if (!page) {
      complete = false;
      break;
    }
  }
  if (page) complete = false;
  // Two payouts under one key should be impossible. If it ever happens, a person looks: neither is linked.
  if (hits.length > 1) throw new AchError("unverified", "More than one payout carries this operation", "duplicate_operation");
  return { complete, found: hits.length ? await payout(company, t, hits[0]) : null };
}
