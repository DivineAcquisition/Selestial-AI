/**
 * @vitest-environment edge-runtime
 *
 * The card on file (convex/lib/billing/card.ts): read from Selestial's own Stripe account during the billing
 * sync, shown to the Owner, and required before anything that authorizes future charges is turned on: a texting
 * registration while messaging is billed, and automatic top-up. Autumn and Stripe are stand-ins
 * (tests/fakeAutumn.ts, tests/fakeStripe.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, refusal, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { ADMIN } from "../tests/trustHarness";
import { fakeTelnyx, KEY, prepare, submit } from "../tests/textingHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { cardExpired, cardStatus } from "./lib/billing/card";
import { cardFactsOf, setStripeTransportForTests } from "./lib/finance/stripe";
import { autoTopUpWording } from "./messagingFunds";

let stripe = fakeStripe();
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const sync = (t: T, companyId: Id<"companies">) => t.action(internal.billing.syncCompany, { companyId });
const account = (t: T) => t.run(async (ctx) => (await ctx.db.query("billingAccounts").first())!);

describe("the card on file", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stripe = fakeStripe();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    setStripeTransportForTests(stripe.fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setStripeTransportForTests(null);
    for (const name of ["STRIPE_SECRET_KEY", "TELNYX_API_KEY", "MAILBOX_TOKEN_KEY", "STAFF_BOOTSTRAP_EMAIL", "TELNYX_WEBHOOK_URL", "MESSAGING_BILLING"]) delete process.env[name];
  });

  describe("reading it during the billing sync", () => {
    it("stores the default card's brand, last four digits and expiry, and nothing else", async () => {
      const t = start();
      const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
      const customerId = stripe.platformCustomer(companyId);
      stripe.addCard(customerId, { brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 });
      await sync(t, companyId);
      const row = await account(t);
      expect(row.card).toEqual({ brand: "visa", last4: "4242", expMonth: 8, expYear: 2028, checkedAt: NOW });
      expect(row.stripeCustomerId).toBe(customerId);
      // The default payment method was asked for expanded, so no list was needed.
      expect(stripe.state.calls.some((call) => call.path === "/v1/payment_methods")).toBe(false);
      expect(JSON.stringify(row)).not.toMatch(/fp_secret|Pat Owner|pat@alpha/);
      // Only reads: the sync never writes to Stripe.
      expect(stripe.state.calls.every((call) => call.method === "GET")).toBe(true);

      // The next sync goes straight to the customer it found, without searching again.
      stripe.state.calls = [];
      await sync(t, companyId);
      expect(stripe.state.calls.map((call) => call.path)).toEqual([`/v1/customers/${customerId}`]);
    });

    it("falls back to the newest saved card when no default is set", async () => {
      const t = start();
      const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
      const customerId = stripe.platformCustomer(companyId);
      stripe.addCard(customerId, { brand: "mastercard", last4: "5555", expMonth: 1, expYear: 2029 }, false);
      await sync(t, companyId);
      expect((await account(t)).card).toMatchObject({ brand: "mastercard", last4: "5555", expMonth: 1, expYear: 2029 });
    });

    it("stores that there is none when the customer has no card, or there is no Stripe customer at all", async () => {
      const t = start();
      const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
      await sync(t, companyId);
      expect((await account(t)).card).toBeNull();
      stripe.platformCustomer(companyId);
      await sync(t, companyId);
      const row = await account(t);
      expect(row.card).toBeNull();
      expect(row.stripeCustomerId).toMatch(/^cus_/);
    });

    it("keeps the card it had when Stripe can't answer or isn't set up, and the sync still counts", async () => {
      const t = start();
      const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
      const customerId = stripe.platformCustomer(companyId);
      stripe.addCard(customerId, { last4: "4242", expMonth: 8, expYear: 2028 });
      await sync(t, companyId);
      const before = (await account(t)).card;
      expect(before).toMatchObject({ last4: "4242" });

      // Stripe down: the card stays, and Autumn's part of the sync is stored as usual.
      vi.setSystemTime(NOW + 60_000);
      stripe.state.losses.push({ path: /^GET /, when: "before", times: 10 });
      await sync(t, companyId);
      let row = await account(t);
      expect(row.card).toEqual(before);
      expect(row.syncedAt).toBe(NOW + 60_000);
      expect(row.syncProblem).toBeUndefined();

      // Stripe not set up, or set up for live while Autumn is the sandbox: nothing is asked and nothing changes.
      stripe.state.losses = [];
      stripe.state.calls = [];
      delete process.env.STRIPE_SECRET_KEY;
      await sync(t, companyId);
      process.env.STRIPE_SECRET_KEY = "sk_live_only_key";
      await sync(t, companyId);
      row = await account(t);
      expect(row.card).toEqual(before);
      expect(stripe.state.calls).toHaveLength(0);
    });

    it("never takes a customer whose metadata names another company", async () => {
      const t = start();
      const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
      const other = stripe.platformCustomer("someone_else");
      stripe.addCard(other, { last4: "0005", expMonth: 8, expYear: 2028 });
      await sync(t, companyId);
      // A stored pointer to a customer that isn't this company's is not followed; the search finds none of its own.
      await t.run(async (ctx) => {
        const row = (await ctx.db.query("billingAccounts").first())!;
        await ctx.db.patch(row._id, { stripeCustomerId: other });
      });
      await sync(t, companyId);
      expect((await account(t)).card).toBeNull();
    });

    it("reads only the four card facts, and expiry counts through the end of the month", () => {
      expect(cardFactsOf({ type: "card", card: { brand: "Visa", last4: "4242", exp_month: 8, exp_year: 2028, fingerprint: "x", country: "US" } })).toEqual({ brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 });
      expect(cardFactsOf({ type: "us_bank_account", us_bank_account: { last4: "6789" } })).toBeNull();
      expect(cardFactsOf({ type: "card", card: { brand: "visa", last4: "42", exp_month: 8, exp_year: 2028 } })).toBeNull();
      expect(cardExpired({ expMonth: 2, expYear: 2027 }, Date.UTC(2027, 1, 28, 23, 59))).toBe(false);
      expect(cardExpired({ expMonth: 2, expYear: 2027 }, Date.UTC(2027, 2, 1))).toBe(true);
      expect(cardStatus(undefined, NOW)).toBe("unknown");
      expect(cardStatus(null, NOW)).toBe("none");
    });
  });

  describe("on Plan & Usage", () => {
    it("shows the Owner the card, and nobody else", async () => {
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      const customerId = stripe.platformCustomer(companyId);
      stripe.addCard(customerId, { brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 });
      await sync(t, companyId);
      const data = await as.query(api.billing.planAndUsage, { companyId });
      expect(data.connected && data.account!.card).toEqual({ status: "valid", details: { brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 } });
      const manager = await addMember(t, as, companyId, "manager-1", "manager");
      expect(await refusal(manager.query(api.billing.planAndUsage, { companyId }))).toBeTruthy();
    });

    it("flags an expired card", async () => {
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      stripe.addCard(stripe.platformCustomer(companyId), { last4: "4242", expMonth: 2, expYear: 2027 });
      await sync(t, companyId);
      const data = await as.query(api.billing.planAndUsage, { companyId });
      expect(data.connected && data.account!.card.status).toBe("expired");
    });
  });

  describe("before charges are authorized", () => {
    function texting() {
      process.env.TELNYX_API_KEY = "KEY_test";
      process.env.MAILBOX_TOKEN_KEY = KEY;
      process.env.STAFF_BOOTSTRAP_EMAIL = ADMIN.email;
      process.env.TELNYX_WEBHOOK_URL = "https://deployment.convex.site.test";
      vi.stubGlobal("fetch", fakeTelnyx().fetcher);
    }

    it("refuses a texting registration without a card while messaging is billed, and takes it with one", async () => {
      texting();
      process.env.MESSAGING_BILLING = "on";
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      await sync(t, companyId);
      await prepare(t, as, companyId);
      let view = (await as.query(api.textingSetup.view, { companyId }))!;
      expect(view.card).toEqual({ required: true, onFile: false, checking: false, problem: "Add a card in Plan & Usage › Billing first: texting fees are charged to your account." });
      expect(await refusal(submit(as, companyId))).toBe("Add a card in Plan & Usage › Billing first: texting fees are charged to your account.");

      stripe.addCard(stripe.platformCustomer(companyId), { last4: "4242", expMonth: 8, expYear: 2028 });
      await sync(t, companyId);
      view = (await as.query(api.textingSetup.view, { companyId }))!;
      expect(view.card).toEqual({ required: true, onFile: true, checking: false, problem: null });
      const { requestId } = await submit(as, companyId);
      expect(requestId).toBeTruthy();
    });

    it("refuses an expired card, in words that say so", async () => {
      texting();
      process.env.MESSAGING_BILLING = "on";
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      stripe.addCard(stripe.platformCustomer(companyId), { last4: "4242", expMonth: 3, expYear: 2025 });
      await sync(t, companyId);
      await prepare(t, as, companyId);
      expect(await refusal(submit(as, companyId))).toBe("Your card on file expired 03/25. Update it in Plan & Usage › Billing first: texting fees are charged to your account.");
    });

    it("asks to try again while a card that was never read is checked, and asks for the check itself", async () => {
      texting();
      process.env.MESSAGING_BILLING = "on";
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      // Synced before Stripe was set up: the card was never read.
      const key = process.env.STRIPE_SECRET_KEY;
      delete process.env.STRIPE_SECRET_KEY;
      await sync(t, companyId);
      process.env.STRIPE_SECRET_KEY = key;
      await prepare(t, as, companyId);
      const view = (await as.query(api.textingSetup.view, { companyId }))!;
      expect(view.card).toMatchObject({ required: true, checking: true, problem: "We're checking your card on file; try again in a moment." });
      expect(await refusal(submit(as, companyId))).toBe("We're checking your card on file; try again in a moment.");

      stripe.addCard(stripe.platformCustomer(companyId), { last4: "4242", expMonth: 8, expYear: 2028 });
      await as.mutation(api.billing.checkCard, { companyId });
      await settle(t);
      expect((await account(t)).card).toMatchObject({ last4: "4242" });
      expect(await submit(as, companyId)).toMatchObject({ requestId: expect.any(String) });
    });

    it("doesn't block a registration where the card can never be read, or while messaging isn't billed", async () => {
      texting();
      delete process.env.STRIPE_SECRET_KEY;
      process.env.MESSAGING_BILLING = "on";
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      await sync(t, companyId);
      await prepare(t, as, companyId);
      expect((await as.query(api.textingSetup.view, { companyId }))!.card).toEqual({ required: true, onFile: false, checking: false, problem: null });
      expect(await submit(as, companyId)).toMatchObject({ requestId: expect.any(String) });
    });

    it("doesn't ask for a card while messaging isn't billed", async () => {
      texting();
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      await sync(t, companyId);
      expect((await account(t)).card).toBeNull();
      await prepare(t, as, companyId);
      expect((await as.query(api.textingSetup.view, { companyId }))!.card).toMatchObject({ required: false, problem: null });
      expect(await submit(as, companyId)).toMatchObject({ requestId: expect.any(String) });
    });

    it("turns automatic top-up on only with a current card on file; turning it off never needs one", async () => {
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      await sync(t, companyId);
      const amounts = { thresholdCents: 500, amountCents: 2_500, monthlyMaxCents: 10_000 };
      const wording = autoTopUpWording({ threshold: 50_000, amount: 250_000, monthlyMax: 1_000_000 });
      expect(await refusal(as.mutation(api.messagingFunds.setAutoTopUp, { companyId, enabled: true, ...amounts, wording }))).toBe("Add a card in Plan & Usage › Billing first: automatic top-ups are charged to it.");
      expect((await account(t)).messagingControls?.autoTopUp.enabled ?? false).toBe(false);

      const customerId = stripe.platformCustomer(companyId);
      stripe.addCard(customerId, { last4: "4242", expMonth: 1, expYear: 2027 });
      await sync(t, companyId);
      expect(await refusal(as.mutation(api.messagingFunds.setAutoTopUp, { companyId, enabled: true, ...amounts, wording }))).toBe("Your card on file expired 01/27. Update it in Plan & Usage › Billing first: automatic top-ups are charged to it.");

      stripe.addCard(customerId, { last4: "1881", expMonth: 8, expYear: 2028 });
      await sync(t, companyId);
      await as.mutation(api.messagingFunds.setAutoTopUp, { companyId, enabled: true, ...amounts, wording });
      await settle(t);
      expect((await account(t)).messagingControls!.autoTopUp).toMatchObject({ enabled: true });
      // The card then expires; turning it off still works.
      await t.run(async (ctx) => {
        const row = (await ctx.db.query("billingAccounts").first())!;
        await ctx.db.patch(row._id, { card: null });
      });
      await as.mutation(api.messagingFunds.setAutoTopUp, { companyId, enabled: false, ...amounts });
    });
  });
});
