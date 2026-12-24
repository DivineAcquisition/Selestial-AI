/**
 * What the Owner is told about a purchase, and which payment is whose, decided from evidence only
 * (convex/lib/billing/checkout.ts).
 */
import { describe, expect, it } from "vitest";

import { allocateGrants, checkoutState, matchInvoices, ORDER_METADATA_KEY, purchaseReference, UNRESOLVED_STATES, type InvoiceEvidence, type OpenPurchase } from "./checkout";

const T0 = Date.UTC(2026, 11, 14, 15, 0);
const pack = (id: string, extra: Partial<OpenPurchase> = {}): OpenPurchase => ({ id, kind: "top_up", planId: "credit_pack_50", quantity: 1000, createdAt: T0, chargedDirectly: true, stripeInvoiceId: null, confirmedCents: 5000, ...extra });
const invoice = (id: string, extra: Partial<InvoiceEvidence> = {}): InvoiceEvidence => ({ id, plan_ids: ["credit_pack_50"], status: "paid", total: 50, currency: "usd", created_at: T0 + 1000, hosted_invoice_url: null, ...extra });

describe("checkoutState: never a success it can't prove", () => {
  it("does not call a credit purchase done because the attach was accepted (premature success)", () => {
    // stage "done" only says Autumn took the request without a payment page.
    expect(checkoutState({ kind: "top_up", stage: "done" })).toBe("checking");
    expect(checkoutState({ kind: "messaging_top_up", stage: "done" })).toBe("checking");
    expect(checkoutState({ kind: "top_up", stage: "done", paidAt: T0 })).toBe("paid_pending");
    expect(checkoutState({ kind: "top_up", stage: "done", paidAt: T0, fulfilledAt: T0 })).toBe("fulfilled");
  });

  it("does not infer payment from a missing payment page", () => {
    expect(checkoutState({ kind: "top_up", stage: "payment_needed", url: null })).toBe("checking");
    expect(checkoutState({ kind: "top_up", stage: "payment_needed", url: "https://invoice.stripe.test/x" })).toBe("bank_action");
    expect(checkoutState({ kind: "top_up", stage: "payment_needed", payInvoice: true })).toBe("bank_action");
  });

  it("keeps an unknown outcome as checking, never failed, and never fulfilled while matching is ambiguous", () => {
    expect(checkoutState({ kind: "top_up", stage: "failed", unconfirmed: true })).toBe("checking");
    expect(checkoutState({ kind: "top_up", stage: "submitting", attempts: 1 })).toBe("checking");
    expect(checkoutState({ kind: "top_up", stage: "submitting" })).toBe("submitting");
    expect(checkoutState({ kind: "top_up", stage: "done", reconcile: "ambiguous" })).toBe("checking");
    expect(checkoutState({ kind: "top_up", stage: "failed" })).toBe("failed");
  });

  it("needs the plan on Autumn's record before a plan change is done", () => {
    expect(checkoutState({ kind: "plan_change", stage: "done" })).toBe("checking");
    expect(checkoutState({ kind: "plan_change", stage: "done", planObserved: true })).toBe("fulfilled");
    expect(checkoutState({ kind: "cancel", stage: "done" })).toBe("fulfilled");
  });

  it("shows a refund over everything else, and lists only moving states as unresolved", () => {
    expect(checkoutState({ kind: "messaging_top_up", stage: "done", paidAt: T0, fulfilledAt: T0, refunded: true })).toBe("refunded");
    expect([...UNRESOLVED_STATES].sort()).toEqual(["bank_action", "checking", "page_open", "paid_pending", "pay_form", "submitting"]);
    // Stripe's embedded form open for this purchase: paid in the form, not by a link, and never "paid" until proven.
    expect(checkoutState({ kind: "top_up", stage: "payment_needed", payForm: true })).toBe("pay_form");
    expect(checkoutState({ kind: "top_up", stage: "payment_needed", payForm: true, paidAt: T0 })).toBe("paid_pending");
    expect(checkoutState({ kind: "top_up", stage: "previewing" })).toBe("preparing");
    expect(checkoutState({ kind: "top_up", stage: "awaiting_confirmation" })).toBe("ready");
  });
});

describe("matchInvoices: stable ids first, no guessing", () => {
  it("matches by the order id Selestial tagged the attach with, even when another purchase is older", () => {
    const a = pack("a", { createdAt: T0 });
    const b = pack("b", { createdAt: T0 + 10 });
    const result = matchInvoices([a, b], [invoice("inv_1", { metadata: { [ORDER_METADATA_KEY]: "b" } }), invoice("inv_2", { metadata: { [ORDER_METADATA_KEY]: "a" } })], new Set());
    expect(result.matches.get("a")?.id).toBe("inv_2");
    expect(result.matches.get("b")?.id).toBe("inv_1");
    expect(result.how.get("a")).toBe("order");
    expect(result.ambiguous.size).toBe(0);
  });

  it("matches by Stripe's invoice id from the attach answer", () => {
    const result = matchInvoices([pack("a", { stripeInvoiceId: "in_abc" })], [invoice("inv_1", { stripe_id: "in_other" }), invoice("inv_2", { stripe_id: "in_abc" })], new Set());
    expect(result.matches.get("a")?.id).toBe("inv_2");
    expect(result.how.get("a")).toBe("stripe_id");
  });

  it("never hands an invoice tagged for another order to a purchase that merely looks like it", () => {
    const result = matchInvoices([pack("a")], [invoice("inv_1", { metadata: { [ORDER_METADATA_KEY]: "someone_else" } })], new Set());
    expect(result.matches.size).toBe(0);
    expect(result.ambiguous.size).toBe(0);
  });

  it("matches one untagged invoice to the one purchase that could own it", () => {
    const result = matchInvoices([pack("a")], [invoice("inv_1")], new Set());
    expect(result.matches.get("a")?.id).toBe("inv_1");
    expect(result.how.get("a")).toBe("unique");
  });

  it("leaves two concurrent identical packs unmatched instead of guessing (ambiguous invoice matching)", () => {
    const a = pack("a", { createdAt: T0 });
    const b = pack("b", { createdAt: T0 + 10 });
    const result = matchInvoices([a, b], [invoice("inv_1", { created_at: T0 + 100 }), invoice("inv_2", { created_at: T0 + 200 })], new Set());
    expect(result.matches.size).toBe(0);
    expect([...result.ambiguous].sort()).toEqual(["a", "b"]);
    // Only one invoice visible for two identical packs: still nobody's.
    const one = matchInvoices([a, b], [invoice("inv_1", { created_at: T0 + 100 })], new Set());
    expect(one.matches.size).toBe(0);
    expect([...one.ambiguous].sort()).toEqual(["a", "b"]);
  });

  it("does not reuse an invoice another purchase already claimed, nor one older than the purchase, nor a cheaper one", () => {
    expect(matchInvoices([pack("a")], [invoice("inv_1")], new Set(["inv_1"])).matches.size).toBe(0);
    expect(matchInvoices([pack("a")], [invoice("inv_1", { created_at: T0 - 1 })], new Set()).matches.size).toBe(0);
    expect(matchInvoices([pack("a")], [invoice("inv_1", { total: 49 })], new Set()).matches.size).toBe(0);
    expect(matchInvoices([pack("a")], [invoice("inv_1", { status: "open" })], new Set()).matches.size).toBe(0);
  });

  it("separates two untagged candidates for one purchase by the confirmed amount, or calls it ambiguous", () => {
    const byAmount = matchInvoices([pack("a")], [invoice("inv_1", { total: 52.5 }), invoice("inv_2", { total: 50 })], new Set());
    expect(byAmount.matches.get("a")?.id).toBe("inv_2");
    expect(byAmount.how.get("a")).toBe("amount");
    const same = matchInvoices([pack("a")], [invoice("inv_1"), invoice("inv_2")], new Set());
    expect(same.matches.size).toBe(0);
    expect(same.ambiguous.has("a")).toBe(true);
  });
});

describe("allocateGrants: one grant is never counted for two packs", () => {
  it("marks a paid pack granted once the purchased balance grew by its size since it was confirmed", () => {
    expect(allocateGrants([{ id: "a", quantity: 1000, createdAt: T0, baseline: 0, fulfilled: false, paid: true }], 999).has("a")).toBe(false);
    expect(allocateGrants([{ id: "a", quantity: 1000, createdAt: T0, baseline: 0, fulfilled: false, paid: true }], 1000).has("a")).toBe(true);
    // Not paid yet: credits seen are someone else's.
    expect(allocateGrants([{ id: "a", quantity: 1000, createdAt: T0, baseline: 0, fulfilled: false, paid: false }], 5000).has("a")).toBe(false);
  });

  it("shows one of two identical packs granted when only one grant has landed", () => {
    const claims = [
      { id: "a", quantity: 1000, createdAt: T0, baseline: 0, fulfilled: false, paid: true },
      { id: "b", quantity: 1000, createdAt: T0 + 1, baseline: 0, fulfilled: false, paid: true },
    ];
    expect([...allocateGrants(claims, 1000)]).toEqual(["a"]);
    expect([...allocateGrants(claims, 2000)].sort()).toEqual(["a", "b"]);
  });

  it("does not count a grant that landed before the purchase was confirmed", () => {
    expect(allocateGrants([{ id: "a", quantity: 480, createdAt: T0, baseline: 1000, fulfilled: false, paid: true }], 1000).has("a")).toBe(false);
    expect(allocateGrants([{ id: "a", quantity: 480, createdAt: T0, baseline: 1000, fulfilled: false, paid: true }], 1480).has("a")).toBe(true);
  });
});

it("gives a short support reference that names only the purchase", () => {
  expect(purchaseReference("k57abcdefgh12345678")).toBe("SEL-12345678");
});
