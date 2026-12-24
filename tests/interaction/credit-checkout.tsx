/**
 * The Buy AI credits checkout over made-up answers: a synthetic company, the test card Visa 4242 and the $50 pack, as a
 * fixture only. Checked by ./run.mjs: what Pay sends, and that no card is saved as the default without agreement.
 */
import { CreditCheckout } from "@/components/app/billing/checkout/credit-checkout";

const preview = { currency: "usd", dueNowCents: 5_000, nextCycleCents: null, nextCycleAt: null, effectiveAt: null, activates: "on_payment", lines: [{ label: "1,000 Selestial Credits", cents: 5_000 }], lostAgents: [], lostFeatures: [], subtotalCents: 5_000, taxCents: 0 };

export const checkoutAnswers = {
  "billing:intent": {
    id: "intent_topup",
    kind: "top_up",
    planId: null,
    quantity: 1000,
    stage: "awaiting_confirmation",
    preview,
    url: null,
    problem: null,
    offer: null,
    trialDays: null,
    promo: null,
    terms: null,
    change: null,
    card: { status: "valid", details: { brand: "visa", last4: "4242", expMonth: 8, expYear: 2029 } },
    payInvoiceId: null,
    form: null,
    checkout: {
      state: "ready",
      origin: "usage",
      companyName: "Alpha Cleaning",
      env: "sandbox",
      reference: "SEL-TESTONLY",
      createdAt: 0,
      sinceMs: 0,
      paidAt: null,
      fulfilledAt: null,
      automatic: false,
      reconciling: false,
      paidWith: null,
      methodKey: "visa:4242",
      taxConfirmed: true,
      formAvailable: false,
      invoice: null,
      credits: { available: 240, included: 240, purchased: 0, purchasedExpiresAt: null, syncedAt: 0 },
      messagingRemaining: null,
      packs: [
        { credits: 185, priceCents: 1_000, bonusPercent: 10 },
        { credits: 480, priceCents: 2_500, bonusPercent: 15 },
        { credits: 1_000, priceCents: 5_000, bonusPercent: 20 },
        { credits: 2_090, priceCents: 10_000, bonusPercent: 25 },
      ],
      autoReload: { enabled: false, credits: null, belowCredits: null },
    },
  },
};

/** No card on file, with Stripe's embedded form for Autumn's Checkout Session available (sandbox only). */
export const noCardFormAnswers = {
  "billing:intent": {
    ...checkoutAnswers["billing:intent"],
    card: { status: "none", details: null },
    checkout: { ...checkoutAnswers["billing:intent"].checkout, methodKey: "none", formAvailable: true },
  },
};

export function CreditCheckoutDemo() {
  return <CreditCheckout intentId={"intent_topup" as never} onClose={() => document.body.setAttribute("data-closed", "1")} />;
}
