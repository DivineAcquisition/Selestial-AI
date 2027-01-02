/**
 * What Square's Sandbox does with a delayed payment, asked directly. Selestial doesn't offer holds with Square yet
 * (docs/finance/payment-protection.md, "Square"): this shows what Square itself would do, on a made-up customer and Square's own
 * test card. It is not a check of Selestial's booking path, which has no Square holds to check. No real money.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SQUARE_VERSION } from "../../convex/lib/finance/square";
import { wayOut } from "./provider";

const HOST = "connect.squareupsandbox.com";
const TOKEN = process.env.SQUARE_SANDBOX_TOKEN ?? "added-by-the-proxy";
const out = wayOut(HOST, TOKEN);
type Payment = { id: string; status: string; amount_money: { amount: number }; approved_money?: { amount: number }; delay_action?: string; delay_duration?: string; delayed_until?: string; capabilities?: string[]; version_token?: string };
type Failure = { errors?: { code: string; category: string }[] };

let keys = 0;
let location = "";
let customerId = "";
let cardId = "";
const made: string[] = [];

async function square<R>(method: string, at: string, body?: object): Promise<{ status: number; body: R & Failure }> {
  const answer = await out.fetch(`https://${HOST}${at}`, { method, headers: { Authorization: `Bearer ${TOKEN}`, "Square-Version": SQUARE_VERSION, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: answer.status, body: (await answer.json()) as R & Failure };
}
async function hold(amount: number): Promise<Payment> {
  const answer = await square<{ payment: Payment }>("POST", "/v2/payments", { idempotency_key: `hold-${(keys += 1)}`, source_id: cardId, customer_id: customerId, location_id: location, amount_money: { amount, currency: "USD" }, autocomplete: false, delay_action: "CANCEL" });
  expect(answer.status, JSON.stringify(answer.body.errors)).toBe(200);
  made.push(answer.body.payment.id);
  return answer.body.payment;
}
const read = async (id: string) => (await square<{ payment: Payment }>("GET", `/v2/payments/${id}`)).body.payment;

beforeAll(async () => {
  const found = await square<{ locations?: { id: string; status: string; currency: string; capabilities?: string[] }[] }>("GET", "/v2/locations");
  location = found.body.locations?.find((l) => l.status === "ACTIVE" && l.currency === "USD" && l.capabilities?.includes("CREDIT_CARD_PROCESSING"))?.id ?? "";
  if (!location) throw new Error(`Square's Sandbox gave no location that takes cards (answer ${found.status}). Nothing was made.`);
  customerId = (await square<{ customer: { id: string } }>("POST", "/v2/customers", { idempotency_key: "customer", given_name: "Synthetic", reference_id: "selestial-hold-check" })).body.customer.id;
  const card = await square<{ card: { id: string } }>("POST", "/v2/cards", { idempotency_key: "card", source_id: "cnon:card-nonce-ok", card: { customer_id: customerId } });
  expect(card.status, JSON.stringify(card.body.errors)).toBe(200);
  cardId = card.body.card.id;
});
afterAll(async () => {
  // Nothing of this run stays held, and its customer and card are gone.
  for (const id of made) if ((await read(id)).status === "APPROVED") await square("POST", `/v2/payments/${id}/cancel`, {});
  const left = (await Promise.all(made.map(read))).filter((p) => p.status === "APPROVED");
  if (cardId) await square("POST", `/v2/cards/${cardId}/disable`, {});
  if (customerId) await square("DELETE", `/v2/customers/${customerId}`);
  console.log(`Square Sandbox: ${made.length} payments made, ${left.length} still held.`);
  expect(left).toEqual([]);
});

describe("a delayed payment on a saved test card", () => {
  it("is approved and not completed, says when it ends, and completes once", async () => {
    const p = await hold(22500);
    expect(p).toMatchObject({ status: "APPROVED", amount_money: { amount: 22500 }, delay_action: "CANCEL" });
    const lasts = (Date.parse((await read(p.id)).delayed_until!) - Date.now()) / 3_600_000;
    console.log(`Square Sandbox: approved, ends in ${lasts.toFixed(1)} hours, capabilities ${JSON.stringify(p.capabilities ?? [])}`);
    expect(lasts).toBeGreaterThan(48);
    expect((await square<{ payment: Payment }>("POST", `/v2/payments/${p.id}/complete`, {})).body.payment).toMatchObject({ status: "COMPLETED", amount_money: { amount: 22500 } });
    const again = await square("POST", `/v2/payments/${p.id}/complete`, {});
    console.log(`Square Sandbox: completing it again answers ${again.status} ${again.body.errors?.[0]?.code ?? "with the same payment"}`);
    expect(await read(p.id)).toMatchObject({ status: "COMPLETED", amount_money: { amount: 22500 } });
  });

  it("is lowered to $185 before it completes, where the card allows it", async () => {
    const p = await hold(22500);
    const lowered = await square<{ payment: Payment }>("PUT", `/v2/payments/${p.id}`, { idempotency_key: `lower-${(keys += 1)}`, payment: { amount_money: { amount: 18500, currency: "USD" }, version_token: p.version_token } });
    console.log(`Square Sandbox: lowering answers ${lowered.status}${lowered.body.errors ? ` ${lowered.body.errors[0]!.code}` : ""}`);
    expect(lowered.status).toBe(200);
    expect((await square<{ payment: Payment }>("POST", `/v2/payments/${p.id}/complete`, {})).body.payment).toMatchObject({ status: "COMPLETED", amount_money: { amount: 18500 } });
  });

  it("is cancelled, and can't be completed after that", async () => {
    const p = await hold(22500);
    expect((await square<{ payment: Payment }>("POST", `/v2/payments/${p.id}/cancel`, {})).body.payment.status).toBe("CANCELED");
    expect((await square("POST", `/v2/payments/${p.id}/complete`, {})).status).toBeGreaterThanOrEqual(400);
    expect((await read(p.id)).status).toBe("CANCELED");
  });
});
