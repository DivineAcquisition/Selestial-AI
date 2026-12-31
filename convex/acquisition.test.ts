/**
 * @vitest-environment edge-runtime
 *
 * Selestial's own acquisition measurement and its delivery to Meta (convex/acquisition.ts, convex/metaConversions.ts),
 * end to end through the real handlers: Stripe's signed events at /webhooks/stripe-billing, the invoice read back
 * from a stand-in for Stripe, Autumn's stand-in (tests/setupBilling.ts) for the plan, and a stand-in for Meta's
 * Conversions API that records exactly what would leave Selestial.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, loseJob, NOW, person, staffWith, start, type T, TERMS } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { recordRegistration } from "./acquisition";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { noteFirstGenuineApplicant } from "./lib/acquisition/applicants";
import { recordEvent } from "./lib/events";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";
import { setMetaTransportForTests, sha256Hex } from "./lib/meta/capi";

const SECRET = "whsec_test_only_billing_secret";
const TOKEN = "EAAtest_only_not_a_real_token_0123456789";
const DAY = 86_400_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

// ── Stand-ins ───────────────────────────────────────────────────────────────────────────────────

type Invoice = { id: string; status: string; customer: string; billing_reason: string; subscription: string | null; amount_paid: number; currency: string; tax?: number; created: number; status_transitions?: { paid_at: number } };
let invoices = new Map<string, Invoice>();
let stripeDown = false;
function stripeTransport(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(String(input));
  if (stripeDown) return Promise.resolve(new Response(JSON.stringify({ error: { message: "down" } }), { status: 503 }));
  const invoice = /^\/v1\/invoices\/([^/]+)$/.exec(url.pathname);
  if (invoice) {
    const row = invoices.get(decodeURIComponent(invoice[1]));
    return Promise.resolve(row ? new Response(JSON.stringify(row), { status: 200 }) : new Response(JSON.stringify({ error: { message: "No such invoice" } }), { status: 404 }));
  }
  // Newer API versions: a charge names only its payment intent; the invoice payment links it to the invoice.
  const charge = /^\/v1\/charges\/([^/]+)$/.exec(url.pathname);
  if (charge) return Promise.resolve(new Response(JSON.stringify({ id: decodeURIComponent(charge[1]), payment_intent: `pi_for_${decodeURIComponent(charge[1])}` }), { status: 200 }));
  if (url.pathname === "/v1/invoice_payments") {
    const intent = url.searchParams.get("payment[payment_intent]") ?? "";
    const invoice = chargeInvoices.get(intent);
    return Promise.resolve(new Response(JSON.stringify({ data: invoice ? [{ invoice }] : [] }), { status: 200 }));
  }
  return Promise.resolve(new Response(JSON.stringify({ error: { message: "unknown" } }), { status: 404 }));
}
/** Payment intent → invoice, for refund events shaped like newer API versions (no invoice on the charge). */
const chargeInvoices = new Map<string, string>();

type MetaCall = { url: string; body: { data: Record<string, unknown>[]; access_token?: string; test_event_code?: string }; raw: string };
let metaCalls: MetaCall[] = [];
let metaAnswers: { status: number; body: unknown }[] = [];
/** Answers by the event sent, for tests where several events are delivered in an order the scheduler picks. */
let metaAnswerFor: ((event: Record<string, unknown>) => { status: number; body: unknown }) | null = null;
function metaTransport(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const raw = String(init?.body ?? "");
  const body = JSON.parse(raw) as MetaCall["body"];
  metaCalls.push({ url: String(input), body, raw });
  const answer = metaAnswerFor?.(body.data[0] ?? {}) ?? metaAnswers.shift() ?? { status: 200, body: { events_received: 1, fbtrace_id: "trace_1" } };
  return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
}

let seq = 0;
function paidEvent(companyId: Id<"companies">, invoice: Partial<Invoice> & { id: string }, type = "invoice.paid") {
  seq += 1;
  const full: Invoice = { status: "paid", customer: `cus_${companyId}`, billing_reason: "subscription_create", subscription: "sub_1", amount_paid: 2900, currency: "usd", created: Math.floor(Date.now() / 1000), ...invoice };
  invoices.set(full.id, full);
  return { id: `evt_${seq}`, type, created: Math.floor(Date.now() / 1000), data: { object: { ...full, attempt_count: 1, amount_due: full.amount_paid, amount_remaining: 0, subscription_details: { metadata: { autumn_customer_id: `company_${companyId}` } } } } };
}

async function deliver(t: T, event: Record<string, unknown>) {
  const body = JSON.stringify(event);
  const signature = await signForTests(SECRET, body, Math.floor(Date.now() / 1000));
  const response = await t.fetch("/webhooks/stripe-billing", { method: "POST", headers: { "stripe-signature": signature, "content-type": "application/json" }, body });
  await settle(t);
  return response.status;
}

const ADS_JOURNEY = {
  first: { source: "fb", medium: "paid_social", campaign: "selestial_recruiter_39", campaignId: "120200000000001", term: "120200000000002", content: "120200000000003", placement: "Facebook_Mobile_Feed", fbclid: "IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX", landing: "/recruiter", at: NOW - 3 * DAY },
  last: { source: "fb", medium: "paid_social", campaign: "selestial_recruiter_39", fbclid: "IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX", landing: "/recruiter", at: NOW - 3 * DAY },
  consent: { ads: true, at: NOW - 3 * DAY },
  fbp: "fb.1.1700000000000.1234567890",
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15",
};

async function newCompany(t: T, subject: string, journey?: Record<string, unknown>) {
  const as = t.withIdentity(person(subject));
  const companyId = await as.mutation(api.companies.create, { acceptTerms: TERMS, name: `${subject} Cleaning`, timezone: "America/Chicago", ...(journey ? { journey: journey as never } : {}) });
  await settle(t);
  return { as, companyId };
}

const rows = <K extends "metaEvents" | "revenueEvents" | "acquisitionJourneys">(t: T, table: K) => t.run((ctx) => ctx.db.query(table).collect()) as Promise<Doc<K>[]>;

async function onPlan(t: T, companyId: Id<"companies">, plan: "recruiter_intro" | "recruiter" | "operate" | null) {
  billing.seed(companyId, { plan: plan as never, cardOnFile: true });
  await t.action(internal.billing.syncCompany, { companyId });
}

describe("Selestial's acquisition tracking", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.STRIPE_BILLING_WEBHOOK_SECRET = SECRET;
    process.env.STRIPE_SECRET_KEY = "sk_test_only_platform_key";
    process.env.META_PIXEL_ID = "1234567890123";
    process.env.META_CONVERSIONS_API_ACCESS_TOKEN = TOKEN;
    process.env.META_CONVERSIONS_API_ENABLED = "1";
    // Tests run on no deployment, which is never production: events go only with a test code.
    process.env.META_TEST_EVENT_CODE = "TEST123";
    billing.state.defaultPlan = null;
    invoices = new Map();
    chargeInvoices.clear();
    stripeDown = false;
    metaCalls = [];
    metaAnswers = [];
    metaAnswerFor = null;
    setStripeTransportForTests(stripeTransport as typeof fetch);
    setMetaTransportForTests(metaTransport as typeof fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    for (const key of ["STRIPE_BILLING_WEBHOOK_SECRET", "STRIPE_SECRET_KEY", "META_PIXEL_ID", "META_CONVERSIONS_API_ACCESS_TOKEN", "META_CONVERSIONS_API_ENABLED", "META_TEST_EVENT_CODE"]) delete process.env[key];
    setStripeTransportForTests(null);
    setMetaTransportForTests(null);
  });

  describe("registration", () => {
    it("records one CompleteRegistration for a new Owner's first company, with what Meta may receive and nothing else", async () => {
      const t = start();
      const { companyId } = await newCompany(t, "owner-a", ADS_JOURNEY);
      const [journey] = await rows(t, "acquisitionJourneys");
      expect(journey).toMatchObject({ companyId, adsAllowed: true, fbp: ADS_JOURNEY.fbp, first: { campaign: "selestial_recruiter_39", placement: "Facebook_Mobile_Feed" } });
      // A real ad click id becomes fbc in Meta's server format; it is never invented without one.
      expect(journey.fbc).toBe(`fb.1.${NOW - 3 * DAY}.IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX`);
      const events = await rows(t, "metaEvents");
      expect(events.map((row) => [row.eventName, row.eventId, row.status])).toEqual([["CompleteRegistration", `registration_${companyId}`, "accepted"]]);
      expect(metaCalls).toHaveLength(1);
      const sent = metaCalls[0];
      // The token travels in the body, never the address. The test code is there because this isn't production.
      expect(sent.url).toBe("https://graph.facebook.com/v27.0/1234567890123/events");
      expect(sent.url).not.toContain(TOKEN);
      expect(sent.body.access_token).toBe(TOKEN);
      expect(sent.body.test_event_code).toBe("TEST123");
      const event = sent.body.data[0] as { event_name: string; event_id: string; action_source: string; event_source_url: string; user_data: Record<string, unknown> };
      expect(event).toMatchObject({ event_name: "CompleteRegistration", event_id: `registration_${companyId}`, action_source: "website" });
      expect(event.event_source_url).toMatch(/\/signup$/);
      expect((sent.body.data[0] as { custom_data?: unknown }).custom_data).toEqual({ content_name: "company_registration", content_category: "signup", status: "registered" });
      expect(event.user_data.em).toEqual([await sha256Hex("owner-a@example.com")]);
      expect(event.user_data.external_id).toEqual([await sha256Hex(`selestial:company:${companyId}`)]);
      expect(event.user_data).toMatchObject({ fbp: ADS_JOURNEY.fbp, client_user_agent: ADS_JOURNEY.userAgent });
      // Only the fields in the contract; no raw email anywhere in what was sent.
      expect(Object.keys(event.user_data).sort()).toEqual(["client_user_agent", "em", "external_id", "fbc", "fbp"]);
      expect(sent.raw).not.toContain("owner-a@example.com");
      expect(sent.raw).not.toContain("Cleaning");
    });

    it("sends nothing to Meta when advertising wasn't allowed, but keeps Selestial's own campaign record", async () => {
      const t = start();
      await newCompany(t, "owner-b", { ...ADS_JOURNEY, consent: { ads: false, at: NOW - DAY } });
      const [journey] = await rows(t, "acquisitionJourneys");
      expect(journey.adsAllowed).toBe(false);
      expect(journey.fbp).toBeUndefined();
      expect(journey.fbc).toBeUndefined();
      expect(journey.first?.fbclid).toBeUndefined();
      expect(journey.first?.campaign).toBe("selestial_recruiter_39");
      expect((await rows(t, "metaEvents")).map((row) => row.status)).toEqual(["suppressed_consent"]);
      expect(metaCalls).toHaveLength(0);
    });

    it("never counts a second company by the same person, or anyone joining by invitation, as a registration", async () => {
      const t = start();
      const first = await newCompany(t, "owner-c", ADS_JOURNEY);
      await first.as.mutation(api.companies.create, { acceptTerms: TERMS, name: "Second Co", timezone: "America/Chicago", journey: ADS_JOURNEY as never });
      await addMember(t, first.as, first.companyId, "employee-1", "manager");
      await settle(t);
      expect((await rows(t, "metaEvents")).filter((row) => row.eventName === "CompleteRegistration")).toHaveLength(1);
    });

    it("waits until the email is verified, then records one CompleteRegistration", async () => {
      const t = start();
      const unverified = t.withIdentity(person("owner-u", { emailVerified: false }));
      // Since December 12, 2026 a company can't be created before the email is confirmed (convex/companies.ts).
      await expect(unverified.mutation(api.companies.create, { acceptTerms: TERMS, name: "Unverified Cleaning", timezone: "America/Chicago", journey: ADS_JOURNEY as never })).rejects.toThrow(/Confirm your email/);
      expect(await rows(t, "acquisitionJourneys")).toHaveLength(0);
      // A company made before that rule, while its creator's email was still unconfirmed, waits for the confirmation.
      const companyId = await t.run(async (ctx) => {
        const id = await ctx.db.insert("companies", { name: "Unverified Cleaning", timezone: "America/Chicago", pausedAgents: [], createdBy: "owner-u", createdAt: Date.now() });
        const memberId = await ctx.db.insert("members", { companyId: id, userId: "owner-u", userIssuer: "https://clerk.selestial.test", email: "owner-u@example.com", name: "owner-u", role: "owner", status: "active", createdAt: Date.now() });
        await recordRegistration(ctx, { companyId: id, memberId, userId: "owner-u", journey: ADS_JOURNEY as never, now: Date.now(), emailVerified: false });
        return id;
      });
      await settle(t);
      expect(await rows(t, "metaEvents")).toHaveLength(0);
      expect((await rows(t, "acquisitionJourneys"))[0].registrationAwaitingVerification).toBe(true);
      await unverified.mutation(api.acquisition.confirmRegistration, {});
      await settle(t);
      expect(await rows(t, "metaEvents")).toHaveLength(0);
      await t.withIdentity(person("owner-u")).mutation(api.acquisition.confirmRegistration, {});
      await settle(t);
      expect((await rows(t, "metaEvents")).map((row) => [row.eventName, row.eventId, row.status])).toEqual([["CompleteRegistration", `registration_${companyId}`, "accepted"]]);
      await t.withIdentity(person("owner-u")).mutation(api.acquisition.confirmRegistration, {});
      await settle(t);
      expect(await rows(t, "metaEvents")).toHaveLength(1);
    });
  });

  describe("first subscription payment", () => {
    async function paying(subject = "owner-p", journey: Record<string, unknown> = ADS_JOURNEY) {
      const t = start();
      const { as, companyId } = await newCompany(t, subject, journey);
      metaCalls = [];
      return { t, as, companyId };
    }

    it("reports the actual $29 introductory payment once, as Purchase, from Stripe's verified invoice", async () => {
      const { t, companyId } = await paying();
      await onPlan(t, companyId, "recruiter_intro");
      expect(await deliver(t, paidEvent(companyId, { id: "in_first", amount_paid: 2900 }))).toBe(200);
      const revenue = await rows(t, "revenueEvents");
      expect(revenue).toMatchObject([{ kind: "first_payment", product: "recruiter", amountCents: 2900, valueCents: 2900, currency: "usd", first: { campaign: "selestial_recruiter_39" } }]);
      const purchase = (await rows(t, "metaEvents")).find((row) => row.eventName === "Purchase")!;
      const subscribe = (await rows(t, "metaEvents")).find((row) => row.eventName === "Subscribe")!;
      expect(purchase).toMatchObject({ eventId: `purchase_${revenue[0]._id}`, status: "accepted", valueCents: 2900, currency: "USD", product: "recruiter" });
      expect(subscribe).toMatchObject({ eventId: `subscribe_${revenue[0]._id}`, status: "accepted", valueCents: 2900, currency: "USD", product: "recruiter" });
      const sent = metaCalls.find((call) => (call.body.data[0] as { event_name: string }).event_name === "Purchase")!;
      expect(sent.body.data[0]).toMatchObject({ event_id: purchase.eventId, event_time: Math.floor(revenue[0].occurredAt / 1000), custom_data: { value: 29, currency: "USD", content_ids: ["recruiter"], content_type: "product", content_name: "recruiter_intro", content_category: "subscription", contents: [{ id: "recruiter", quantity: 1, item_price: 29 }], num_items: 1, order_id: revenue[0]._id, plan: "recruiter_intro" } });
      const sentSubscribe = metaCalls.find((call) => (call.body.data[0] as { event_name: string }).event_name === "Subscribe")!;
      expect(sentSubscribe.body.data[0]).toMatchObject({ custom_data: { value: 29, currency: "USD", content_name: "recruiter_intro", order_id: revenue[0]._id } });

      // Stripe delivers again, and sends a second event about the same invoice: nothing new.
      await deliver(t, paidEvent(companyId, { id: "in_first", amount_paid: 2900 }));
      await deliver(t, paidEvent(companyId, { id: "in_first", amount_paid: 2900 }));
      expect(await rows(t, "revenueEvents")).toHaveLength(1);
      expect((await rows(t, "metaEvents")).filter((row) => row.eventName === "Purchase")).toHaveLength(1);
      expect(metaCalls.filter((call) => (call.body.data[0] as { event_name: string }).event_name === "Purchase")).toHaveLength(1);
    });

    it("reports the $39 standard price and a full-platform price as what was paid, without tax", async () => {
      const a = await paying("owner-39");
      await onPlan(a.t, a.companyId, "recruiter");
      await deliver(a.t, paidEvent(a.companyId, { id: "in_39", amount_paid: 4212, tax: 312 }));
      expect(await rows(a.t, "revenueEvents")).toMatchObject([{ kind: "first_payment", product: "recruiter", amountCents: 4212, taxCents: 312, valueCents: 3900 }]);
      const b = await paying("owner-op");
      await onPlan(b.t, b.companyId, "operate");
      await deliver(b.t, paidEvent(b.companyId, { id: "in_op", amount_paid: 29900 }));
      expect(await rows(b.t, "revenueEvents")).toMatchObject([{ kind: "first_payment", product: "platform", valueCents: 29900 }]);
    });

    it("keeps renewals, the move to the full platform, and top-ups apart from new customers", async () => {
      const { t, companyId } = await paying();
      await onPlan(t, companyId, "recruiter_intro");
      await deliver(t, paidEvent(companyId, { id: "in_1", amount_paid: 2900 }));
      await onPlan(t, companyId, "recruiter");
      await deliver(t, paidEvent(companyId, { id: "in_2", amount_paid: 3900, billing_reason: "subscription_cycle" }));
      await onPlan(t, companyId, "operate");
      await deliver(t, paidEvent(companyId, { id: "in_3", amount_paid: 26000, billing_reason: "subscription_update" }));
      await t.run(async (ctx) => {
        const owner = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
        await ctx.db.insert("billingIntents", { companyId, env: "sandbox", kind: "top_up", quantity: 1000, memberId: owner._id, stage: "done", invoiceId: "in_topup", createdAt: Date.now(), updatedAt: Date.now() });
      });
      await deliver(t, paidEvent(companyId, { id: "in_topup", amount_paid: 1000, billing_reason: "manual", subscription: null }));
      expect((await rows(t, "revenueEvents")).map((row) => [row.kind, row.product])).toEqual([
        ["first_payment", "recruiter"],
        ["renewal", "recruiter"],
        ["upgrade", "platform"],
        ["credit_purchase", "credits"],
      ]);
      const sent = (await rows(t, "metaEvents")).map((row) => row.eventName);
      expect(sent.filter((name) => name === "Purchase")).toHaveLength(1);
      expect(sent.filter((name) => name === "Subscribe")).toHaveLength(1);
      expect(sent.filter((name) => name === "PlanUpgraded")).toEqual(["PlanUpgraded"]);
      expect((await rows(t, "metaEvents")).find((row) => row.eventName === "PlanUpgraded")).toMatchObject({ valueCents: 26000, currency: "USD", product: "platform", status: "accepted" });
    });

    it("never reports a payment that failed, wasn't paid, or charged nothing", async () => {
      const { t, companyId } = await paying();
      await onPlan(t, companyId, "recruiter");
      await deliver(t, paidEvent(companyId, { id: "in_failed", status: "open" }, "invoice.payment_failed"));
      // The event claims "paid"; Stripe's own record says it isn't. Stripe's record wins.
      const lying = paidEvent(companyId, { id: "in_lying" });
      invoices.set("in_lying", { ...invoices.get("in_lying")!, status: "open" });
      await deliver(t, lying);
      await deliver(t, paidEvent(companyId, { id: "in_free", amount_paid: 0 }));
      expect(await rows(t, "revenueEvents")).toHaveLength(0);
      expect((await rows(t, "metaEvents")).filter((row) => row.eventName === "Purchase")).toHaveLength(0);
    });

    it("refuses an unsigned or wrongly signed webhook outright", async () => {
      const { t, companyId } = await paying();
      await onPlan(t, companyId, "recruiter");
      const body = JSON.stringify(paidEvent(companyId, { id: "in_forged" }));
      const forged = await t.fetch("/webhooks/stripe-billing", { method: "POST", headers: { "stripe-signature": await signForTests("whsec_wrong", body, Math.floor(Date.now() / 1000)) }, body });
      await settle(t);
      expect(forged.status).toBeGreaterThanOrEqual(400);
      expect(await rows(t, "revenueEvents")).toHaveLength(0);
    });

    it("waits for Autumn when the plan isn't on its record yet (events out of order), then records it once", async () => {
      const { t, companyId } = await paying();
      await onPlan(t, companyId, null);
      billing.seed(companyId, { plan: null });
      const event = paidEvent(companyId, { id: "in_early" });
      const body = JSON.stringify(event);
      await t.fetch("/webhooks/stripe-billing", { method: "POST", headers: { "stripe-signature": await signForTests(SECRET, body, Math.floor(Date.now() / 1000)) }, body });
      // Autumn catches up before the recheck runs.
      billing.seed(companyId, { plan: "recruiter_intro" as never });
      await settle(t);
      expect(await rows(t, "revenueEvents")).toMatchObject([{ kind: "first_payment", product: "recruiter", ref: "in_early" }]);
    });

    it("treats a company that paid before these records existed as an existing customer", async () => {
      const { t, companyId } = await paying();
      billing.seed(companyId, { plan: "recruiter" as never, invoices: [{ id: "in_old", plan_ids: ["recruiter"], status: "paid", total: 39, currency: "usd", created_at: NOW - 40 * DAY, hosted_invoice_url: null }] });
      await t.action(internal.billing.syncCompany, { companyId });
      await deliver(t, paidEvent(companyId, { id: "in_now", amount_paid: 3900, billing_reason: "subscription_cycle" }));
      expect((await rows(t, "revenueEvents")).map((row) => row.kind)).toEqual(["renewal"]);
    });

    it("keeps refunds visible, once per amount, and never as a negative purchase", async () => {
      const { t, companyId } = await paying();
      await onPlan(t, companyId, "recruiter");
      await deliver(t, paidEvent(companyId, { id: "in_r", amount_paid: 3900 }));
      const refund = (cumulative: number, id: string) => ({ id, type: "charge.refunded", created: Math.floor(Date.now() / 1000), data: { object: { id: "ch_1", invoice: "in_r", amount_refunded: cumulative, currency: "usd" } } });
      await deliver(t, refund(1000, "evt_ref_1"));
      await deliver(t, refund(1000, "evt_ref_1"));
      await deliver(t, refund(3900, "evt_ref_2"));
      expect((await rows(t, "revenueEvents")).filter((row) => row.kind === "refund").map((row) => row.amountCents)).toEqual([1000, 2900]);
      expect((await rows(t, "metaEvents")).map((row) => row.eventName).filter((name) => name === "Purchase")).toHaveLength(1);
    });

    // Stripe says "paid" once. The job that read the invoice died, so nothing was recorded and a referring partner earned nothing.
    it("reads a paid invoice again when the job that read it died, and records it once", async () => {
      const { t, companyId } = await paying();
      await onPlan(t, companyId, "recruiter_intro");
      const event = paidEvent(companyId, { id: "in_lost", amount_paid: 2900 });
      const body = JSON.stringify(event);
      await t.fetch("/webhooks/stripe-billing", { method: "POST", headers: { "stripe-signature": await signForTests(SECRET, body, Math.floor(Date.now() / 1000)), "content-type": "application/json" }, body });
      await loseJob(t, "acquisition:invoicePaid");
      vi.advanceTimersByTime(60 * 60_000);
      await t.finishInProgressScheduledFunctions();
      expect(await rows(t, "revenueEvents")).toEqual([]);
      await settle(t);
      expect(await rows(t, "revenueEvents")).toMatchObject([{ kind: "first_payment", ref: "in_lost", amountCents: 2900 }]);
      // Once it is known, nothing goes on looking.
      expect(await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.state.kind === "pending").length)).toBe(0);
    });

    it("records a refund whose charge no longer names its invoice (Stripe API 2025-03-31 and later)", async () => {
      const { t, companyId } = await paying();
      await onPlan(t, companyId, "recruiter");
      await deliver(t, paidEvent(companyId, { id: "in_basil", amount_paid: 3900 }));
      chargeInvoices.set("pi_for_ch_basil", "in_basil");
      const refund = { id: "evt_ref_basil", type: "charge.refunded", created: Math.floor(Date.now() / 1000), data: { object: { id: "ch_basil", payment_intent: "pi_for_ch_basil", amount_refunded: 1500, currency: "usd" } } };
      expect(await deliver(t, refund)).toBe(200);
      expect((await rows(t, "revenueEvents")).filter((row) => row.kind === "refund").map((row) => row.amountCents)).toEqual([1500]);
      // A charge that paid no invoice (not a plan payment) is still ignored.
      expect(await deliver(t, { ...refund, id: "evt_ref_other", data: { object: { id: "ch_other", payment_intent: "pi_for_ch_other", amount_refunded: 500, currency: "usd" } } })).toBe(200);
      expect((await rows(t, "revenueEvents")).filter((row) => row.kind === "refund")).toHaveLength(1);
    });

    it("records a refund that arrives before the payment it refunds, once the payment is known", async () => {
      const { t, companyId } = await paying();
      await onPlan(t, companyId, "recruiter");
      const refund = { id: "evt_early", type: "charge.refunded", created: Math.floor(Date.now() / 1000), data: { object: { id: "ch_1", invoice: "in_late", amount_refunded: 3900, currency: "usd" } } };
      const body = JSON.stringify(refund);
      const signature = await signForTests(SECRET, body, Math.floor(Date.now() / 1000));
      expect((await t.fetch("/webhooks/stripe-billing", { method: "POST", headers: { "stripe-signature": signature, "content-type": "application/json" }, body })).status).toBe(200);
      await t.finishInProgressScheduledFunctions();
      expect(await rows(t, "revenueEvents")).toEqual([]);
      // Stripe doesn't send it again: it was answered 200.
      await deliver(t, paidEvent(companyId, { id: "in_late", amount_paid: 3900 }));
      expect((await rows(t, "revenueEvents")).map((row) => [row.kind, row.amountCents])).toEqual([["first_payment", 3900], ["refund", 3900]]);
    });

    it("asks Stripe to send a refund again when its invoice couldn't be read, instead of losing it", async () => {
      const { t, companyId } = await paying();
      await onPlan(t, companyId, "recruiter");
      await deliver(t, paidEvent(companyId, { id: "in_down", amount_paid: 3900 }));
      chargeInvoices.set("pi_for_ch_down", "in_down");
      const refund = { id: "evt_ref_down", type: "charge.refunded", created: Math.floor(Date.now() / 1000), data: { object: { id: "ch_down", payment_intent: "pi_for_ch_down", amount_refunded: 3900, currency: "usd" } } };
      stripeDown = true;
      expect(await deliver(t, refund)).toBe(500);
      stripeDown = false;
      expect(await deliver(t, refund)).toBe(200);
      expect((await rows(t, "revenueEvents")).filter((row) => row.kind === "refund").map((row) => row.amountCents)).toEqual([3900]);
    });

    it("counts the first payment after a free trial as the first payment, though its invoice was written an hour before it was charged", async () => {
      const { t, companyId } = await paying();
      const ends = NOW - 60 * 60_000;
      // Autumn has its own id for the invoice, and Stripe's beside it.
      billing.seed(companyId, { plan: "operate" as never, invoices: [{ id: "inv_autumn_1", stripe_id: "in_trial_end", plan_ids: ["operate"], status: "paid", total: 299, currency: "usd", created_at: ends, hosted_invoice_url: null }] });
      await t.action(internal.billing.syncCompany, { companyId });
      await deliver(t, paidEvent(companyId, { id: "in_trial_end", amount_paid: 29900, billing_reason: "subscription_cycle", created: ends / 1000, status_transitions: { paid_at: NOW / 1000 } }));
      expect((await rows(t, "revenueEvents")).map((row) => row.kind)).toEqual(["first_payment"]);
      expect((await rows(t, "metaEvents")).map((row) => row.eventName).filter((name) => name === "Purchase")).toHaveLength(1);
      // The next month is a renewal.
      await deliver(t, paidEvent(companyId, { id: "in_month_2", amount_paid: 29900, billing_reason: "subscription_cycle" }));
      expect((await rows(t, "revenueEvents")).map((row) => row.kind)).toEqual(["first_payment", "renewal"]);
    });

    it.each([["credits", "credit_pack_25", "credit_purchase"], ["messaging", "messaging_top_up", "messaging_purchase"]] as const)("knows a one-off %s payment by Stripe's invoice id, and its refund", async (product, planId, kind) => {
      const { t, companyId } = await paying();
      billing.seed(companyId, { plan: "operate" as never, invoices: [{ id: "inv_autumn_2", stripe_id: "in_one_off", plan_ids: [planId], status: "paid", total: 25, currency: "usd", created_at: NOW - 1_000, hosted_invoice_url: null }] });
      await t.action(internal.billing.syncCompany, { companyId });
      await deliver(t, paidEvent(companyId, { id: "in_one_off", amount_paid: 2500, billing_reason: "manual", subscription: null }));
      await deliver(t, { id: "evt_ref_one", type: "charge.refunded", created: Math.floor(Date.now() / 1000), data: { object: { id: "ch_one", invoice: "in_one_off", amount_refunded: 2500, currency: "usd" } } });
      expect((await rows(t, "revenueEvents")).map((row) => [row.kind, row.product])).toEqual([[kind, product], ["refund", product]]);
    });

    it("records a cancellation when Autumn shows the plan has ended", async () => {
      const { t, companyId } = await paying();
      await onPlan(t, companyId, "recruiter");
      billing.seed(companyId, { plan: null });
      await t.action(internal.billing.syncCompany, { companyId });
      expect((await rows(t, "revenueEvents")).map((row) => [row.kind, row.product])).toEqual([["cancellation", "recruiter"]]);
    });

    it("records InitiateCheckout once when a real payment page opens, and an abandoned checkout is never a purchase", async () => {
      // About the checkout event only: the $1.00 card check before a plan starts is billingCardCheck.test.ts's.
      vi.stubEnv("PLAN_CARD_CHECK", "off");
      const { t, as, companyId } = await paying("owner-co");
      billing.seed(companyId, { plan: null, cardOnFile: false });
      await t.action(internal.billing.syncCompany, { companyId });
      // Pressing the button only asks for a preview: no checkout yet.
      const intentId = await as.mutation(api.billing.startPlanChange, { companyId, plan: "operate" });
      await settle(t);
      expect((await rows(t, "metaEvents")).filter((row) => row.eventName === "InitiateCheckout")).toHaveLength(0);
      await as.mutation(api.billing.confirmIntent, { companyId, intentId });
      await settle(t);
      const checkouts = (await rows(t, "metaEvents")).filter((row) => row.eventName === "InitiateCheckout");
      expect(checkouts.map((row) => [row.eventId, row.product])).toEqual([[`checkout_${intentId}`, "platform"]]);
      expect(checkouts[0].details?.plan).toBe("operate");
      const sentCheckout = metaCalls.find((call) => (call.body.data[0] as { event_name: string }).event_name === "InitiateCheckout")!;
      // Only what Autumn quoted for the plan; the plan id names it.
      const checkoutData = (sentCheckout.body.data[0] as { custom_data: Record<string, unknown> }).custom_data;
      expect(checkoutData).toMatchObject({ content_ids: ["platform"], content_type: "product", content_name: "operate", content_category: "checkout", contents: [{ id: "platform", quantity: 1 }], num_items: 1, plan: "operate" });
      if (checkouts[0].valueCents !== undefined) expect(checkoutData).toMatchObject({ value: checkouts[0].valueCents / 100, currency: checkouts[0].currency });
      // The visitor closes the payment page. Time passes; nothing was paid, and a trial never started.
      vi.setSystemTime(NOW + 2 * DAY);
      await t.action(internal.billing.syncCompany, { companyId });
      await settle(t);
      expect(await rows(t, "revenueEvents")).toHaveLength(0);
      expect((await rows(t, "metaEvents")).filter((row) => row.eventName === "Purchase" || row.eventName === "Subscribe" || row.eventName === "StartTrial")).toHaveLength(0);
    });

    it("sends StartTrial only once Autumn shows the trial running, at a value of 0, and a $0 invoice is not a purchase", async () => {
      const { t, companyId } = await paying("owner-trial");
      billing.seed(companyId, { plan: "operate", trialEndsAt: NOW + 14 * DAY, cardOnFile: true });
      await t.action(internal.billing.syncCompany, { companyId });
      await settle(t);
      const trials = (await rows(t, "metaEvents")).filter((row) => row.eventName === "StartTrial");
      expect(trials).toMatchObject([{ eventId: `trial_${companyId}`, status: "accepted", product: "platform" }]);
      expect(trials[0]).toMatchObject({ valueCents: 0, currency: "USD", details: { plan: "operate", trialDays: 14 } });
      const sent = metaCalls.find((call) => (call.body.data[0] as { event_name: string }).event_name === "StartTrial")!;
      // A trial is worth nothing until Stripe is paid: never the plan's price.
      expect(sent.body.data[0]).toMatchObject({ event_id: `trial_${companyId}`, custom_data: { value: 0, currency: "USD", content_ids: ["platform"], content_type: "product", content_name: "operate", content_category: "trial", contents: [{ id: "platform", quantity: 1 }], num_items: 1, plan: "operate", trial_days: 14 } });
      await t.action(internal.billing.syncCompany, { companyId });
      await settle(t);
      expect((await rows(t, "metaEvents")).filter((row) => row.eventName === "StartTrial")).toHaveLength(1);
      await deliver(t, paidEvent(companyId, { id: "in_zero", amount_paid: 0 }));
      expect((await rows(t, "metaEvents")).filter((row) => row.eventName === "Purchase" || row.eventName === "Subscribe")).toHaveLength(0);
    });

    it("reports the purchase from the server even though no browser is open", async () => {
      // Nothing in this test is a browser: the only inputs are Stripe's signed event and Stripe's record.
      const { t, companyId } = await paying();
      await onPlan(t, companyId, "recruiter_intro");
      await deliver(t, paidEvent(companyId, { id: "in_closed_tab" }));
      expect((await rows(t, "metaEvents")).find((row) => row.eventName === "Purchase")?.status).toBe("accepted");
    });
  });

  describe("delivery to Meta", () => {
    it("retries a Meta outage with the same event id and the original time, without touching access or revenue", async () => {
      const t = start();
      const { companyId } = await newCompany(t, "owner-r", ADS_JOURNEY);
      await onPlan(t, companyId, "recruiter_intro");
      metaCalls = [];
      // Subscribe and Purchase are both sent. Each is refused once, then accepted, with its own id and time. The
      // answer goes by the event, not by arrival: the two are delivered in whatever order the scheduler runs them.
      const refused = new Set<string>();
      metaAnswerFor = (event) => {
        const id = String(event.event_id);
        if (refused.has(id)) return { status: 200, body: { events_received: 1, fbtrace_id: "x" } };
        refused.add(id);
        return { status: 503, body: { error: { message: "Service unavailable", code: 2, is_transient: true } } };
      };
      await deliver(t, paidEvent(companyId, { id: "in_out" }));
      // Revenue and the plan are recorded whatever Meta said.
      expect(await rows(t, "revenueEvents")).toHaveLength(1);
      expect((await t.run((ctx) => ctx.db.get(companyId)))?.plan).toBe("recruiter");
      const purchase = (await rows(t, "metaEvents")).find((row) => row.eventName === "Purchase")!;
      expect(purchase).toMatchObject({ status: "accepted", attempts: 2 });
      const sends = metaCalls.map((call) => call.body.data[0] as { event_name: string; event_id: string; event_time: number }).filter((event) => event.event_name === "Purchase");
      expect(sends).toHaveLength(2);
      expect(sends[0]).toEqual(sends[1]);
    });

    it("gives up on an event Meta refuses, without retrying it, and says why without the token", async () => {
      const t = start();
      metaAnswers = [{ status: 400, body: { error: { message: `Invalid parameter (token ${TOKEN})`, code: 100 } } }];
      await newCompany(t, "owner-x", ADS_JOURNEY);
      const [row] = await rows(t, "metaEvents");
      expect(row.status).toBe("failed");
      expect(row.attempts).toBe(1);
      expect(row.lastError).not.toContain(TOKEN);
      expect(metaCalls).toHaveLength(1);
    });

    it("holds events while delivery is off, and never sends one older than Meta's 7 days", async () => {
      process.env.META_CONVERSIONS_API_ENABLED = "0";
      const t = start();
      await newCompany(t, "owner-h", ADS_JOURNEY);
      expect((await rows(t, "metaEvents")).map((row) => row.status)).toEqual(["held"]);
      expect(metaCalls).toHaveLength(0);
      process.env.META_CONVERSIONS_API_ENABLED = "1";
      vi.setSystemTime(NOW + 8 * DAY);
      await t.mutation(internal.metaConversions.sweep, {});
      await settle(t);
      expect((await rows(t, "metaEvents")).map((row) => row.status)).toEqual(["failed"]);
      expect(metaCalls).toHaveLength(0);
    });

    it("re-checks the advertising choice when sending: a later 'no' wins", async () => {
      process.env.META_CONVERSIONS_API_ENABLED = "0";
      const t = start();
      const { as, companyId } = await newCompany(t, "owner-w", ADS_JOURNEY);
      await as.mutation(api.acquisition.noteJourney, { companyId, journey: { consent: { ads: false, at: NOW } } });
      process.env.META_CONVERSIONS_API_ENABLED = "1";
      await t.mutation(internal.metaConversions.sweep, {});
      await settle(t);
      expect((await rows(t, "metaEvents")).map((row) => row.status)).toEqual(["suppressed_consent"]);
      expect(metaCalls).toHaveLength(0);
      const [journey] = await rows(t, "acquisitionJourneys");
      expect(journey.fbp).toBeUndefined();
    });

    it("does not send Recruiter activation to Meta", async () => {
      const t = start();
      const { companyId } = await newCompany(t, "owner-act", ADS_JOURNEY);
      await onPlan(t, companyId, "recruiter");
      metaCalls = [];
      await t.run(async (ctx) => {
        await recordEvent(ctx, { companyId, type: "hiring_need.public_apply_on", actor: { kind: "system" }, subject: { table: "companies", id: companyId }, data: { slug: "cleaner" } });
      });
      await settle(t);
      const [journey] = await rows(t, "acquisitionJourneys");
      expect(journey.recruiterActivatedAt! - NOW).toBeLessThan(60_000);
      expect(metaCalls).toHaveLength(0);
    });
  });

  describe("the first genuine application", () => {
    async function apply(t: T, companyId: Id<"companies">, source: "website" | "indeed" | "manual" | "direct", extra: { email?: string; submitted?: boolean; intake?: "inquiry" } = {}) {
      await t.run(async (ctx) => {
        const applicantId = await ctx.db.insert("applicants", { companyId, ...(extra.email ? { email: extra.email } : {}), name: "Maria Lopez", createdAt: Date.now() });
        const applicationId = await ctx.db.insert("applications", {
          companyId,
          applicantId,
          source,
          ...(extra.intake ? { intake: extra.intake } : {}),
          appliedAt: Date.now(),
          stage: extra.submitted ? "application_submitted" : source === "website" ? "application_started" : "received",
          contact: { status: "direct", ...(extra.email ? { address: extra.email, evidence: [{ address: extra.email, kind: "direct" as const, where: "test" }] } : { evidence: [] }) },
          facts: [],
          followUpsSent: 0,
          ...(extra.submitted ? { submittedAt: Date.now() } : {}),
          createdAt: Date.now(),
        });
        await noteFirstGenuineApplicant(ctx, applicationId);
      });
    }

    it("counts a submitted public application and an inbound one, once, and ignores starts, inquiries, typed-in names and the owner's own email", async () => {
      const t = start();
      const { companyId } = await newCompany(t, "owner-app", ADS_JOURNEY);
      metaCalls = [];
      await apply(t, companyId, "website");
      await apply(t, companyId, "manual");
      await apply(t, companyId, "direct", { intake: "inquiry" });
      await apply(t, companyId, "website", { email: "owner-app@example.com", submitted: true });
      await settle(t);
      expect((await rows(t, "metaEvents")).filter((row) => row.eventName === "FirstApplicantReceived")).toHaveLength(0);

      await apply(t, companyId, "website", { email: "maria.lopez@example.test", submitted: true });
      await settle(t);
      const events = (await rows(t, "metaEvents")).filter((row) => row.eventName === "FirstApplicantReceived");
      expect(events).toMatchObject([{ eventId: `applicant_${companyId}`, status: "accepted", product: "recruiter" }]);
      expect(events[0].valueCents).toBeUndefined();
      const sent = metaCalls.find((call) => (call.body.data[0] as { event_name: string }).event_name === "FirstApplicantReceived")!;
      expect(sent.raw).not.toContain("maria.lopez@example.test");
      expect(sent.raw).not.toContain("Maria Lopez");
      expect(sent.body.data[0]).toMatchObject({ custom_data: { content_ids: ["recruiter"], content_type: "product", content_name: "first_applicant", content_category: "recruiting" } });

      await apply(t, companyId, "indeed", { email: "sam.rivera@example.test" });
      await settle(t);
      expect((await rows(t, "metaEvents")).filter((row) => row.eventName === "FirstApplicantReceived")).toHaveLength(1);
      expect((await rows(t, "acquisitionJourneys"))[0].firstApplicantAt).toEqual(expect.any(Number));
    });
  });

  describe("staff views", () => {
    it("shows health and acquisition numbers to Selestial admins only, never the token", async () => {
      const t = start();
      const { companyId } = await newCompany(t, "owner-s", ADS_JOURNEY);
      await onPlan(t, companyId, "recruiter_intro");
      await deliver(t, paidEvent(companyId, { id: "in_s", amount_paid: 2900 }));
      await staffWith(t, { subject: "staff-1", email: "staff-1@example.com", name: "Staff One" }, []);
      const admin = t.withIdentity(person("staff-1"));
      const health = await admin.query(api.metaConversions.health, {});
      expect(health).toMatchObject({ pixelConfigured: true, tokenConfigured: true, switchedOn: true, testMode: true, delivering: true });
      expect(JSON.stringify(health)).not.toContain(TOKEN);
      const report = await admin.query(api.acquisition.report, {});
      expect(report).toMatchObject({ newPayingCompanies: 1, recruiterFirstPurchases: 1, platformFirstPurchases: 0, unattributed: 0, firstPaymentRevenue: { usd: 2900 } });
      expect(report.byFirstTouch[0].label).toBe("fb / paid_social / selestial_recruiter_39");
      const owner = t.withIdentity(person("owner-s"));
      await expect(owner.query(api.metaConversions.health, {})).rejects.toThrow();
      await expect(owner.query(api.acquisition.report, {})).rejects.toThrow();
    });
  });
});
