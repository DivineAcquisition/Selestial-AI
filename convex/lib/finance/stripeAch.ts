/** Company-owned Stripe Global Payouts. No access to Selestial's billing or Connect keys.
 * Provisioning is server-only. Destination IDs refer to contractor bank methods enrolled
 * with the company's Stripe account, and are pinned to a specific verified preference. */
export type Destination = { recipient: string; bank: string; preference: string };
export type Sender = {
  company: string; deployment: string; account: string; mode: "test" | "live";
  reserveCents: number; maxRunCents: number; destinations: Record<string, Destination>;
};
export type Transfer = { account: string; recipient: string; bank: string; mode: Sender["mode"]; reserveCents: number; preference: string };
export type Instruction = Transfer & { amount: number; key: string };

export function sender(company: string): Sender | null {
  try {
    const raw = process.env["ACH_CONFIG_" + company];
    if (!raw || !process.env.CONVEX_CLOUD_URL) return null;
    const s: Sender = JSON.parse(raw);
    if (s.company !== company || s.deployment !== process.env.CONVEX_CLOUD_URL ||
        (s.mode !== "test" && s.mode !== "live") || !/^fa_[a-zA-Z0-9_]+$/.test(s.account) ||
        !Number.isSafeInteger(s.reserveCents) || s.reserveCents < 1 ||
        !Number.isSafeInteger(s.maxRunCents) || s.maxRunCents < 1 ||
        !s.destinations || typeof s.destinations !== "object" || !credential(company, s.mode)) return null;
    const used = new Set<string>();
    for (const d of Object.values(s.destinations)) {
      if (!d || !/^acct_[a-zA-Z0-9_]+$/.test(d.recipient) || !/^usba_[a-zA-Z0-9_]+$/.test(d.bank) ||
          !d.preference || used.has(d.bank)) return null;
      used.add(d.bank);
    }
    return s;
  } catch { return null; }
}

function credential(company: string, mode: Sender["mode"]) {
  const key = process.env["ACH_KEY_" + company];
  return key?.startsWith("rk_" + mode + "_") ? key : null;
}

export function enabled(s: Sender) {
  return process.env.ACH_SEND === s.mode && (s.mode === "test" ? process.env.ACH_LIVE_URL !== s.deployment : process.env.ACH_LIVE_URL === s.deployment);
}

export function destination(s: Sender, cleaner: string, preference: string): Transfer | null {
  const d = s.destinations[cleaner];
  if (!d || d.preference !== preference) return null;
  return { account: s.account, mode: s.mode, reserveCents: s.reserveCents,
    recipient: d.recipient, bank: d.bank, preference };
}

export function binding(t: Transfer | null) {
  return t ? [t.mode, t.account, t.recipient, t.bank, t.preference, t.reserveCents].join(":") : "";
}

export type Result = { ref: string; state: "pending" | "posted" | "canceled" | "review" };

/** Keep provider responses, headers and authorization out of Convex logs and scheduler arguments. */
async function call(company: string, mode: Sender["mode"], path: string, post?: { key: string; body: unknown }) {
  const key = credential(company, mode);
  if (!key) throw new Error("Missing payout credential");
  const response = await fetch("https://api.stripe.com/v2/money_management/" + path, {
    method: post ? "POST" : "GET", redirect: "error",
    headers: { Authorization: "Bearer " + key, "Stripe-Version": "2026-12-16.endive",
      ...(post ? { "Content-Type": "application/json", "Idempotency-Key": post.key } : {}) },
    ...(post ? { body: JSON.stringify(post.body) } : {}),
  });
  if (!response.ok) throw new Error("Provider did not confirm the request");
  return response.json();
}

export async function funded(company: string, t: Pick<Instruction, "mode" | "account" | "amount" | "reserveCents">) {
  const fa = await call(company, t.mode, "financial_accounts/" + encodeURIComponent(t.account));
  const usd = fa.balance?.available?.usd;
  if (fa.id !== t.account || fa.object !== "v2.money_management.financial_account" ||
      fa.metadata?.selestial_company !== company || fa.livemode !== (t.mode === "live") ||
      fa.country !== "US" || fa.status !== "open" || usd?.currency !== "usd" ||
      !Number.isSafeInteger(usd.value)) throw new Error("Unverified company funding account");
  return Number.isSafeInteger(t.amount + t.reserveCents) && t.reserveCents > 0 && t.amount > 0 && usd.value >= t.amount + t.reserveCents;
}

export async function payout(company: string, t: Instruction, ref?: string): Promise<Result> {
  if (!Number.isSafeInteger(t.amount) || t.amount <= 0 || (ref !== undefined && !/^poi_[a-zA-Z0-9_]+$/.test(ref))) throw new Error("Invalid transfer");
  const intent = ref
    ? await call(company, t.mode, "payout_intents/" + encodeURIComponent(ref))
    : await call(company, t.mode, "payout_intents", { key: t.key, body: {
        confirmation_method: "automatic",
        amount: { currency: "usd", value: t.amount },
        from: { financial_account: t.account, currency: "usd" },
        to: { recipient: t.recipient, payout_method: t.bank, currency: "usd",
          payout_method_options: { bank_account: { preferred_networks: ["ach"] } } },
        metadata: { selestial_operation: t.key },
      } });
  if (intent.object !== "v2.money_management.payout_intent" ||
      (intent.livemode !== undefined && intent.livemode !== (t.mode === "live")) || !/^poi_[a-zA-Z0-9_]+$/.test(intent.id) ||
      (ref && intent.id !== ref) || intent.from?.financial_account !== t.account ||
      intent.to?.recipient !== t.recipient || intent.to?.payout_method !== t.bank ||
      intent.amount?.value !== t.amount || intent.amount.currency !== "usd" || intent.to.currency !== "usd" ||
      intent.metadata?.selestial_operation !== t.key) throw new Error("Unexpected payout intent");
  // 'posted' means sent, never proof of bank receipt. A failed/returned intent can
  // still be manually retried in Stripe. Keep it reserved until conclusively canceled.
  const state = intent.status === "posted" ? "posted" : intent.status === "canceled" ? "canceled" :
    ["processing", "pending"].includes(intent.status) ? "pending" : "review";
  return { ref: intent.id as string, state };
}
