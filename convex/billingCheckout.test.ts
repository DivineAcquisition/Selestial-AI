/**
 * @vitest-environment edge-runtime
 *
 * The Buy AI credits checkout against the stand-in for Autumn (tests/fakeAutumn.ts): synthetic companies, the sandbox,
 * nothing reaches a network. What the Owner is told after "Pay" must come from evidence: Autumn's invoice for this
 * purchase and the credits on its balance.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { NOT_FOUND } from "./lib/errors";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");

async function setup() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await sync(t, owner.companyId);
  process.env.BILLING_TOP_UP_PACKS = "on";
  return { t, ...owner };
}
type S = Awaited<ReturnType<typeof setup>>;

const view = async (s: S, intentId: Id<"billingIntents">) => (await s.as.query(api.billing.intent, { companyId: s.companyId, intentId }))!;

/** Opens the checkout from Usage with the default pack and waits for Autumn's total. */
async function open(s: S, credits?: number) {
  const intentId = await s.as.mutation(api.billing.startTopUp, { companyId: s.companyId, origin: "usage", ...(credits ? { credits } : {}) });
  await settle(s.t);
  return intentId;
}

/** "Pay": exactly what the checkout sends, the total and the method the Owner was shown. */
async function pay(s: S, intentId: Id<"billingIntents">) {
  const shown = await view(s, intentId);
  await s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: shown.preview!.dueNowCents, expectedMethod: shown.checkout.methodKey });
}

describe("Buy AI credits checkout", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Billing tests must use mocked providers; live network is disabled."); }));
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("opens with the middle pack on sale, the balance before and after, and the exact total", async () => {
    const s = await setup();
    const intentId = await open(s);
    const shown = await view(s, intentId);
    expect(shown).toMatchObject({ kind: "top_up", quantity: 1000, stage: "awaiting_confirmation", preview: { dueNowCents: 5000, currency: "usd", subtotalCents: 5000 } });
    expect(shown.checkout).toMatchObject({ state: "ready", origin: "usage", companyName: "Alpha Cleaning", env: "sandbox", taxConfirmed: false, credits: { available: 1000 } });
    expect(shown.checkout.packs.map((row) => row.credits)).toEqual([185, 480, 1000, 2090]);
    // Customers never see Autumn's plan ids.
    expect(JSON.stringify(shown)).not.toContain("credit_pack_");
  });

  it("is fulfilled only with Autumn's invoice for this order and the credits on the balance", async () => {
    const s = await setup();
    const intentId = await open(s);
    await pay(s, intentId);
    await settle(s.t);
    // The attach carries the order id, which Autumn copies onto its invoice: the stable way to know whose payment it is.
    expect(attaches()).toHaveLength(1);
    expect(attaches()[0].body).toMatchObject({ plan_id: "credit_pack_50", metadata: { selestial_order: intentId } });
    expect(attaches()[0].key).toBe(`intent:${intentId}`);
    const done = await view(s, intentId);
    expect(done.checkout).toMatchObject({ state: "fulfilled", credits: { available: 2000 }, invoice: { cents: 5000, status: "paid", stripeId: expect.stringMatching(/^in_/) } });
    expect(done.checkout.paidAt).not.toBeNull();
    expect(done.checkout.fulfilledAt).not.toBeNull();
    // Funnel steps, once each, without amounts or card details.
    const events = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.type.startsWith("billing.checkout_")));
    expect(events.map((row) => row.type).sort()).toEqual(["billing.checkout_fulfilled", "billing.checkout_payment_verified", "billing.checkout_preview_ready", "billing.checkout_submitted"]);
    for (const row of events) expect(JSON.stringify(row.data)).not.toMatch(/4242|5000|cents|card/);
    expect(events.every((row) => (row.data as { env: string }).env === "sandbox")).toBe(true);
    // Nothing is left open, and Autumn was charged once.
    expect(await s.as.query(api.billing.openPurchases, { companyId: s.companyId })).toEqual([]);
    expect(billing.customerFor(`company_${s.companyId}`).purchased).toBe(1000);
  });

  it("never says the credits were added because the purchase was accepted (premature success)", async () => {
    const s = await setup();
    const intentId = await open(s);
    // Autumn takes the purchase, and its invoice and credits are not on its record yet.
    billing.state.deferCredits = true;
    await pay(s, intentId);
    await settle(s.t);
    const waiting = await view(s, intentId);
    expect(waiting.stage).toBe("done");
    expect(waiting.checkout.state).toBe("checking");
    expect(waiting.checkout.fulfilledAt).toBeNull();
    // It stays listed, so closing the dialog never hides it.
    expect(await s.as.query(api.billing.openPurchases, { companyId: s.companyId })).toMatchObject([{ id: intentId, kind: "top_up", state: "checking", reference: expect.stringMatching(/^SEL-/) }]);
    // Read again before anything landed: still checking.
    await sync(s.t, s.companyId);
    expect((await view(s, intentId)).checkout.state).toBe("checking");
    billing.land();
    await sync(s.t, s.companyId);
    expect((await view(s, intentId)).checkout).toMatchObject({ state: "fulfilled", credits: { available: 2000 } });
  });

  it("charges nothing when the total or the payment method changed after the Owner saw them", async () => {
    const s = await setup();
    const intentId = await open(s);
    const shown = await view(s, intentId);
    expect(await refusal(s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: 4999, expectedMethod: shown.checkout.methodKey }))).toMatch(/total changed/);
    expect(await refusal(s.as.mutation(api.billing.confirmIntent, { companyId: s.companyId, intentId, expectedTotalCents: 5000, expectedMethod: "amex:0005" }))).toMatch(/payment method changed/);
    await settle(s.t);
    expect(attaches()).toHaveLength(0);
    expect((await view(s, intentId)).checkout.state).toBe("ready");
  });

  it("checks the total again at submission and asks again when tax changed it", async () => {
    const s = await setup();
    const intentId = await open(s);
    // Between "Pay" and the purchase, billing's tax calculation completes: $4.13 on top.
    await pay(s, intentId);
    billing.state.tax = { total: 4.13, status: "complete" };
    await settle(s.t);
    expect(attaches()).toHaveLength(0);
    const again = await view(s, intentId);
    expect(again).toMatchObject({ stage: "awaiting_confirmation", preview: { dueNowCents: 5413, taxCents: 413, subtotalCents: 5000 }, problem: expect.stringMatching(/Nothing was charged/) });
    expect(again.checkout.taxConfirmed).toBe(true);
    // Confirmed tax on top of the approved price is not an off-price pack: it can be paid at the new total.
    await pay(s, intentId);
    await settle(s.t);
    expect(attaches()).toHaveLength(1);
  });

  it("lets the pack change before paying, as a new purchase, and never after", async () => {
    const s = await setup();
    const first = await open(s);
    const second = await s.as.mutation(api.billing.switchTopUp, { companyId: s.companyId, intentId: first, credits: 480 });
    await settle(s.t);
    expect(await view(s, second)).toMatchObject({ quantity: 480, preview: { dueNowCents: 2500 }, checkout: { origin: "usage", state: "ready" } });
    await pay(s, second);
    await settle(s.t);
    expect(await refusal(s.as.mutation(api.billing.switchTopUp, { companyId: s.companyId, intentId: second, credits: 2090 }))).toMatch(/already sent/);
    expect(attaches().map((call) => call.body.plan_id)).toEqual(["credit_pack_25"]);
  });

  it("leaves two identical packs whose invoices can't be told apart for support, and grants nothing twice (ambiguous matching)", async () => {
    const s = await setup();
    // An Autumn that echoes neither the order id nor Stripe's invoice id, and two tabs buying the same pack.
    billing.state.untaggedInvoices = true;
    const a = await open(s, 1000);
    const b = await open(s, 1000);
    // Both purchases are taken before either invoice is on Autumn's record.
    billing.state.deferCredits = true;
    await pay(s, a);
    await pay(s, b);
    await settle(s.t);
    expect(attaches()).toHaveLength(2);
    billing.land();
    await sync(s.t, s.companyId);
    for (const id of [a, b]) expect((await view(s, id)).checkout).toMatchObject({ state: "checking", reconciling: true, invoice: null });
    const events = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).map((row) => row.type));
    expect(events.filter((type) => type === "billing.reconcile_ambiguous")).toHaveLength(2);
    // Staff are asked to match it by hand.
    await s.t.mutation(internal.operations.runCheck, { check: "plan_payments" });
    const incidents = await s.t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => !row.resolvedAt && row.kind === "purchase_reconcile_ambiguous"));
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ companyId: s.companyId, state: "needs_staff", severity: "high" });
  });

  it("matches each of two identical packs to its own invoice when Autumn echoes the order id", async () => {
    const s = await setup();
    const a = await open(s, 1000);
    const b = await open(s, 1000);
    // Both purchases are taken before either invoice is on Autumn's record.
    billing.state.deferCredits = true;
    await pay(s, a);
    await pay(s, b);
    await settle(s.t);
    billing.land();
    await sync(s.t, s.companyId);
    const [va, vb] = [await view(s, a), await view(s, b)];
    expect(va.checkout.state).toBe("fulfilled");
    expect(vb.checkout.state).toBe("fulfilled");
    expect(va.checkout.invoice!.stripeId).not.toBe(vb.checkout.invoice!.stripeId);
  });

  it("does not call messaging funds paid because Autumn asked for no payment page", async () => {
    const s = await setup();
    billing.state.deferCredits = true;
    const intentId = await s.as.mutation(api.messagingFunds.startTopUp, { companyId: s.companyId, cents: 2500 });
    await settle(s.t);
    await pay(s, intentId);
    await settle(s.t);
    const row = async () => s.t.run(async (ctx) => (await ctx.db.query("messagingTopUps").collect()).find((entry) => entry.intentId === intentId));
    expect((await row())?.status).toBe("confirming");
    expect((await view(s, intentId)).checkout.state).toBe("checking");
    billing.land();
    await sync(s.t, s.companyId);
    await settle(s.t);
    expect((await row())?.status).toBe("paid");
    expect((await view(s, intentId)).checkout.state).toBe("fulfilled");
  });

  it("never shows another company's purchase", async () => {
    const s = await setup();
    const intentId = await open(s);
    const other = await company(s.t, "owner-b", "Beta Cleaning");
    expect(await other.as.query(api.billing.intent, { companyId: other.companyId, intentId })).toBeNull();
    expect(await refusal(other.as.query(api.billing.intent, { companyId: s.companyId, intentId }))).toBe(NOT_FOUND);
    expect(await refusal(other.as.mutation(api.billing.confirmIntent, { companyId: other.companyId, intentId }))).toMatch(/not found/);
    expect(await refusal(other.as.mutation(api.billing.switchTopUp, { companyId: other.companyId, intentId, credits: 480 }))).toMatch(/not found/);
    expect(await other.as.query(api.billing.openPurchases, { companyId: other.companyId })).toEqual([]);
  });
});
