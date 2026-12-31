import { describe, expect, it } from "vitest";

import { attachBody } from "./autumn";
import { checkoutState, matchInvoices, type InvoiceEvidence, type OpenPurchase } from "./checkout";
import { hostedKindOf, hostedKinds, hostedOffered, hostedPage, planArrived, readAnswer, sessionOutcome, targetPlanOf, termsChanged } from "./hosted";
import { purchaseReturnUrl } from "./returns";

describe("which purchases go to a hosted page", () => {
  it("is off unless a kind is named, and a typo turns nothing on", () => {
    expect([...hostedKinds({})]).toEqual([]);
    expect([...hostedKinds({ BILLING_HOSTED_CHECKOUT: "on" })]).toEqual([]);
    expect([...hostedKinds({ BILLING_HOSTED_CHECKOUT: "all,true,upgrades" })]).toEqual([]);
    expect([...hostedKinds({ BILLING_HOSTED_CHECKOUT: " Credits , upgrade" })]).toEqual(["upgrade", "credits"]);
  });

  const none = { plan: null, autumnPlanId: null };
  const plan = (planId: string, offer?: string) => ({ kind: "plan_change", planId, offer });
  it("tells a first paid plan, a Recruiter start and an upgrade apart", () => {
    expect(hostedKindOf(plan("operate"), none)).toBe("first_plan");
    expect(hostedKindOf(plan("operate", "early"), none)).toBe("first_plan");
    expect(hostedKindOf(plan("recruiter"), none)).toBe("recruiter_start");
    expect(hostedKindOf(plan("recruiter", "recruiter_intro"), { plan: "recruiter", autumnPlanId: "recruiter_free" })).toBe("recruiter_start");
    expect(hostedKindOf(plan("operate"), { plan: "recruiter", autumnPlanId: "recruiter_free" })).toBe("first_plan");
    expect(hostedKindOf(plan("operate"), { plan: "recruiter", autumnPlanId: "recruiter" })).toBe("upgrade");
    expect(hostedKindOf(plan("operate"), { plan: "essentials", autumnPlanId: "essentials" })).toBe("upgrade");
    // A complimentary Founding Partner choosing to pay for Operate: their first paid plan.
    expect(hostedKindOf(plan("operate"), { plan: "operate", autumnPlanId: "operate_founding_partner" })).toBe("first_plan");
  });
  it("never sends free starts, moves down, kept plans, automatic top-ups or non-purchases to a page", () => {
    expect(hostedKindOf(plan("recruiter", "recruiter_free"), none)).toBeNull();
    expect(hostedKindOf(plan("operate", "founding_partner"), none)).toBeNull();
    expect(hostedKindOf(plan("operate"), { plan: "expand", autumnPlanId: "expand" })).toBeNull();
    expect(hostedKindOf(plan("operate"), { plan: "operate", autumnPlanId: "operate" })).toBeNull();
    expect(hostedKindOf({ kind: "top_up", planId: "credit_pack_50", automatic: true }, { plan: "operate", autumnPlanId: "operate" })).toBeNull();
    for (const kind of ["cancel", "uncancel", "portal", "payment_method"]) expect(hostedKindOf({ kind }, { plan: "operate", autumnPlanId: "operate" })).toBeNull();
  });
  it("buys an offer as Autumn's own plan for it", () => {
    expect(targetPlanOf(plan("operate", "early"))).toBe("operate_early");
    expect(targetPlanOf(plan("recruiter", "recruiter_intro"))).toBe("recruiter_intro");
    expect(targetPlanOf(plan("expand"))).toBe("expand");
  });
});

describe("the request", () => {
  const input = { customerId: "c", planId: "operate", successUrl: "https://app.selestial.io/a", orderId: "order1", trialDays: 14 };
  it("asks for a page, closes it, and never asks for a second subscription; the old request is unchanged", () => {
    const hosted = attachBody({ ...input, hosted: { expiresAt: 1_800_000_000_000, cancelUrl: "https://app.selestial.io/b" } });
    expect(hosted).toMatchObject({ redirect_mode: "always", checkout_session_params: { expires_at: 1_800_000_000, cancel_url: "https://app.selestial.io/b", metadata: { selestial_order: "order1" } }, free_trial: { duration_length: 14, card_required: true, on_end: "bill" } });
    // A link that makes a fresh Stripe page whenever it is opened would outlive the hour it is offered for.
    expect(hosted).not.toHaveProperty("long_lived_checkout");
    expect(hosted).not.toHaveProperty("new_billing_subscription");
    const direct = attachBody(input);
    expect(direct).toMatchObject({ redirect_mode: "if_required", long_lived_checkout: true });
    expect(direct).not.toHaveProperty("checkout_session_params");
  });
  it("returns only to Selestial's own pages", () => {
    expect(purchaseReturnUrl("https://app.selestial.io", "usage", "abc", undefined, "left")).toBe("https://app.selestial.io/app/settings/billing?tab=usage&billing=left&purchase=abc");
    expect(purchaseReturnUrl("https://evil.example/steal", "billing", "abc")).toBe("https://app.selestial.io/app/settings/billing?billing=returned&purchase=abc");
  });
});

describe("where the Owner may be sent", () => {
  it("knows Stripe's and Autumn's pages apart", () => {
    expect(hostedPage("https://checkout.stripe.com/c/pay/cs_test_a1B2#frag", "sandbox")).toEqual({ destination: "stripe_checkout", host: "checkout.stripe.com", sessionId: "cs_test_a1B2" });
    expect(hostedPage("https://checkout.useautumn.com/c/co_1", "production")).toMatchObject({ destination: "autumn_checkout", sessionId: null });
    expect(hostedPage("https://invoice.stripe.com/i/acct/test", "sandbox")).toMatchObject({ destination: "stripe_invoice" });
  });
  it("refuses anything else, and a session of the other mode", () => {
    for (const url of ["http://checkout.stripe.com/c/pay/cs_test_a", "https://checkout.stripe.com.evil.example/c", "https://evil.example/?u=https://checkout.stripe.com", "https://user:pw@checkout.stripe.com/c", "https://checkout.stripe.com:8443/c", "https://notuseautumn.com/c", "javascript:alert(1)", "", null, 7]) expect(hostedPage(url, "sandbox"), String(url)).toBeNull();
    expect(hostedPage("https://checkout.stripe.com/c/pay/cs_live_a", "sandbox")).toBeNull();
    expect(hostedPage("https://checkout.stripe.com/c/pay/cs_test_a", "production")).toBeNull();
  });
  it("counts a page as promised only when Autumn says so in full", () => {
    expect(hostedOffered({ redirect_to_checkout: true, checkout_type: "autumn_checkout" })).toBe("autumn_checkout");
    expect(hostedOffered({ redirect_to_checkout: true })).toBeNull();
    expect(hostedOffered({ redirect_to_checkout: false, checkout_type: "stripe_checkout" })).toBeNull();
    expect(hostedOffered({})).toBeNull();
  });
  const url = "https://checkout.useautumn.com/c/co_1";
  it("never opens a page beside a payment that already went through, or treats no page as nothing charged", () => {
    expect(readAnswer({ customer_id: "c", payment_url: url }, "sandbox")).toMatchObject({ kind: "open", attempted: false });
    expect(readAnswer({ customer_id: "c", payment_url: null }, "sandbox")).toEqual({ kind: "maybe_charged" });
    expect(readAnswer({ customer_id: "c", payment_url: url, invoice: { status: "paid", total: 50, currency: "usd", hosted_invoice_url: null } }, "sandbox")).toEqual({ kind: "maybe_charged" });
    expect(readAnswer({ customer_id: "c", payment_url: "https://evil.example/pay?secret=1" }, "sandbox")).toEqual({ kind: "refused", host: "evil.example" });
    // A failed or challenged payment before the Owner confirmed is a payment that was tried.
    expect(readAnswer({ customer_id: "c", payment_url: "https://invoice.stripe.com/i/x", required_action: { code: "3ds_required" } }, "sandbox")).toMatchObject({ kind: "open", attempted: true });
    expect(readAnswer({ customer_id: "c", payment_url: url, required_action: { code: "payment_method_required" } }, "sandbox")).toMatchObject({ kind: "open", attempted: false });
  });
});

describe("terms that changed since the review", () => {
  const terms = { currency: "usd", dueNowCents: 10_000, nextCycleCents: 34_900, effectiveAt: null };
  it("lets proration tick by, and nothing more", () => {
    expect(termsChanged(terms, { ...terms, dueNowCents: 9_960 }, "plan_change")).toBe(false);
    expect(termsChanged(terms, { ...terms, dueNowCents: 9_899 }, "plan_change")).toBe(true);
    expect(termsChanged(terms, { ...terms, dueNowCents: 10_101 }, "plan_change")).toBe(true);
    expect(termsChanged(terms, { ...terms, nextCycleCents: 39_900 }, "plan_change")).toBe(true);
    expect(termsChanged(terms, { ...terms, currency: "eur" }, "plan_change")).toBe(true);
    expect(termsChanged(terms, { ...terms, effectiveAt: 5 }, "plan_change")).toBe(true);
    expect(termsChanged({ ...terms, dueNowCents: 0 }, { ...terms, dueNowCents: 50 }, "plan_change")).toBe(true);
  });
  it("holds a pack or funds to the cent, tax included", () => {
    expect(termsChanged(terms, { ...terms }, "top_up")).toBe(false);
    expect(termsChanged(terms, { ...terms, dueNowCents: 10_001 }, "top_up")).toBe(true);
    expect(termsChanged(terms, { ...terms, taxCents: 0 }, "messaging_top_up")).toBe(true);
  });
});

describe("evidence", () => {
  it("reads a plan only by its own id", () => {
    expect(planArrived("recruiter", { autumnPlanId: "recruiter_free" })).toBe(false);
    expect(planArrived("operate", { autumnPlanId: "operate_founding_partner" })).toBe(false);
    expect(planArrived("operate_early", { autumnPlanId: "operate_early" })).toBe(true);
    expect(planArrived("operate", { autumnPlanId: "expand", scheduledAutumnPlanId: "operate" })).toBe(true);
    expect(planArrived("", { autumnPlanId: "" })).toBe(false);
  });
  const plan = (input: Partial<Parameters<typeof checkoutState>[0]>, due = true) => checkoutState({ kind: "plan_change", stage: "done", hostedPlan: { due }, ...input });
  it("needs the paid invoice and the plan, or the plan alone when nothing was due", () => {
    expect(plan({ planObserved: true, paidAt: 1 })).toBe("fulfilled");
    expect(plan({ planObserved: false, paidAt: 1 })).toBe("paid_pending");
    expect(plan({ planObserved: true })).toBe("checking");
    expect(plan({ planObserved: true }, false)).toBe("fulfilled");
    expect(plan({})).toBe("checking");
    // Finished, then the company moved to another plan: still finished. Closed unpaid, then the plan came another way: still closed.
    expect(plan({ fulfilledAt: 2, paidAt: 1, planObserved: false })).toBe("fulfilled");
    expect(plan({ stage: "failed", planObserved: true })).toBe("failed");
    expect(plan({ stage: "payment_needed", pageOpen: true })).toBe("page_open");
    expect(plan({ stage: "payment_needed" })).toBe("checking");
    expect(checkoutState({ kind: "top_up", stage: "done", reconcile: "stuck" })).toBe("checking");
  });
  const session = { id: "cs_test_1", livemode: false, customer: "cus_1", status: "complete" as const, payment_status: "paid" as const, invoice: "in_1" };
  const expected = { sessionId: "cs_test_1", customerId: "cus_1", livemode: false };
  it("reads Stripe's page, and never another customer's", () => {
    expect(sessionOutcome(session, expected)).toEqual({ kind: "complete", stripeInvoiceId: "in_1" });
    expect(sessionOutcome({ ...session, payment_status: "no_payment_required", invoice: null }, expected)).toEqual({ kind: "complete", stripeInvoiceId: null });
    expect(sessionOutcome({ ...session, payment_status: "unpaid" }, expected)).toEqual({ kind: "processing" });
    expect(sessionOutcome({ ...session, status: "open", payment_status: "unpaid" }, expected)).toEqual({ kind: "open" });
    expect(sessionOutcome({ ...session, status: "expired" }, expected)).toEqual({ kind: "expired" });
    expect(sessionOutcome({ ...session, customer: "cus_other" }, expected)).toEqual({ kind: "mismatch" });
    expect(sessionOutcome({ ...session, livemode: true }, expected)).toEqual({ kind: "mismatch" });
  });

  const purchase = (id: string, over: Partial<OpenPurchase> = {}): OpenPurchase => ({ id, kind: "top_up", planId: "credit_pack_50", quantity: 1000, createdAt: 0, chargedDirectly: false, stripeInvoiceId: null, confirmedCents: 5000, ...over });
  const invoice = (id: string, over: Partial<InvoiceEvidence> = {}): InvoiceEvidence => ({ id, plan_ids: ["credit_pack_50"], status: "paid", total: 50, currency: "usd", created_at: 10, hosted_invoice_url: null, ...over });
  it("gives an untagged payment to the page that is open before one that was closed, and two payments to neither", () => {
    const one = matchInvoices([purchase("closed", { closed: true }), purchase("open")], [invoice("a")], new Set());
    expect([...one.matches.keys()]).toEqual(["open"]);
    const two = matchInvoices([purchase("closed", { closed: true }), purchase("open")], [invoice("a"), invoice("b")], new Set());
    expect(two.matches.size).toBe(0);
    // Named by its order, a late payment on a closed page is still its own.
    const late = matchInvoices([purchase("closed", { closed: true }), purchase("open")], [invoice("a", { metadata: { selestial_order: "closed" } })], new Set());
    expect([...late.matches.keys()]).toEqual(["closed"]);
  });
});
