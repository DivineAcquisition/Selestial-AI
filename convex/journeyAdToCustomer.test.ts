/**
 * @vitest-environment edge-runtime
 *
 * One person from an ad to a paying company, with every callback delivered twice: Cal.com booking → reschedule → one
 * opportunity → attended → verified payment → one customer → onboarding and agent readiness. One conversion per
 * eligible event, and nothing sent to the person by Selestial along the way.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { NOW, person, start, TERMS, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import { signCalForTests } from "./lib/demo/booking";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";
import { setMetaTransportForTests } from "./lib/meta/capi";

vi.setConfig({ testTimeout: 30_000 });
const FORM = "test-form-secret";
const CAL = "cal-webhook-secret";
const STRIPE = "whsec_test_only_billing_secret";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ADS = {
  first: { source: "fb", medium: "paid_social", campaign: "launch", campaignId: "120200000000001", landing: "/ai-team", at: NOW - 3 * DAY },
  last: { source: "fb", medium: "paid_social", campaign: "launch", landing: "/ai-team", at: NOW - DAY },
  consent: { ads: true, at: NOW - DAY },
  fbp: "fb.1.1700000000000.1234567890",
};
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
let sent: string[] = [];
/** What Stripe answers when the invoice is read back. Everything else is an empty list. */
let invoice: Record<string, unknown> | null = null;
let seq = 0;

/** One delivery, posted twice byte for byte, as a provider does when an answer is slow. */
async function twice(t: T, path: string, body: string, headers: Record<string, string>) {
  // The second comes right after the first, with the same signature: what waits for hours in between is run, and the clock set back.
  const at = Date.now();
  for (let i = 0; i < 2; i += 1) {
    vi.setSystemTime(at);
    expect((await t.fetch(path, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body })).status).toBe(200);
    await settle(t);
  }
}
async function cal(t: T, triggerEvent: string, uid: string, days: number, extra: Record<string, unknown> = {}) {
  seq += 1;
  const start = NOW + days * DAY;
  const payload = { uid, title: "Selestial demo", startTime: new Date(start).toISOString(), endTime: new Date(start + HOUR / 2).toISOString(), organizer: { name: "Host", timeZone: "America/Chicago" }, attendees: [{ name: "Pat Reyes", email: "owner-j@example.com", timeZone: "America/New_York" }], metadata: { utm_source: "fb", utm_medium: "paid_social", utm_campaign: "launch" }, ...extra };
  const body = JSON.stringify({ triggerEvent, createdAt: new Date(Date.now() + seq).toISOString(), payload });
  await twice(t, "/webhooks/cal", body, { "x-cal-signature-256": await signCalForTests(CAL, body) });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  sent = [];
  invoice = null;
  setStripeTransportForTests((async (input: unknown) => new Response(JSON.stringify(invoice && String(input).includes(`/v1/invoices/${invoice.id}`) ? invoice : { data: [] }), { status: 200 })) as typeof fetch);
  for (const [name, value] of Object.entries({ PUBLIC_FORM_SECRET: FORM, CAL_WEBHOOK_SECRET: CAL, STRIPE_BILLING_WEBHOOK_SECRET: STRIPE, STRIPE_SECRET_KEY: "sk_test_only_platform_key", META_PIXEL_ID: "1234567890123", META_CONVERSIONS_API_ACCESS_TOKEN: "EAAtest_only_not_a_real_token_0123456789", META_CONVERSIONS_API_ENABLED: "1", META_TEST_EVENT_CODE: "TEST123", SITE_ORIGIN: "https://www.selestial.io" })) vi.stubEnv(name, value);
  setMetaTransportForTests((async (_url: unknown, init?: RequestInit) => {
    sent.push((JSON.parse(String(init?.body)) as { data: { event_name: string }[] }).data[0].event_name);
    return new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
  }) as typeof fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setMetaTransportForTests(null);
  setStripeTransportForTests(null);
});

it("is one person, one opportunity, one Schedule, one Purchase and one onboarding", async () => {
  const t = start();
  await t.run((ctx) => ctx.db.insert("staff", { userId: "staff-j", email: "staff-j@example.com", name: "Ops", role: "admin", status: "active", addedAt: Date.now(), addedBy: "console", capabilities: [] }));
  const staff = t.withIdentity(person("staff-j"));
  const prospects = () => t.run((ctx) => ctx.db.query("prospects").collect());

  // The ad's landing page → Cal.com → the confirmation page (refreshed once) → a new time.
  await cal(t, "BOOKING_CREATED", "bk_journey_1", 2);
  for (let i = 0; i < 2; i += 1) {
    expect((await t.mutation(api.demoBookings.confirm, { secret: FORM, uid: "bk_journey_1", visitorKey: "visitor-j", journey: ADS as never })).status).toBe("ok");
    await settle(t);
  }
  await cal(t, "BOOKING_RESCHEDULED", "bk_journey_2", 4, { rescheduleUid: "bk_journey_1" });
  expect(await prospects()).toMatchObject([{ stage: "call_rescheduled", opportunityStatus: "open", first: { campaign: "launch", at: ADS.first.at } }]);

  // The host records that it happened (pressed twice), then sends the checkout.
  vi.setSystemTime(NOW + 5 * DAY);
  const booking = (await t.run((ctx) => ctx.db.query("demoBookings").collect())).find((row) => row.uid === "bk_journey_2")!;
  for (let i = 0; i < 2; i += 1) await staff.mutation(api.demoBookings.markAttended, { bookingId: booking._id, attended: true });
  const [lead] = await prospects();
  expect(lead.stage).toBe("decision_pending");
  await staff.mutation(api.acquisitionWorkspace.markCheckoutSent, { prospectId: lead._id, checkoutRef: "chk_1" });

  // They sign up with the same verified address and pay. Stripe's event is only a hint: the invoice is read back.
  const as = t.withIdentity(person("owner-j"));
  const companyId = await as.mutation(api.companies.create, { acceptTerms: TERMS, name: "Reyes Cleaning", timezone: "America/Chicago", journey: ADS as never });
  await settle(t);
  billing.seed(companyId, { plan: "recruiter_intro" as never, cardOnFile: true });
  await t.action(internal.billing.syncCompany, { companyId });
  const at = Math.floor(Date.now() / 1000);
  invoice = { id: "in_journey", status: "paid", customer: `cus_${companyId}`, billing_reason: "subscription_create", subscription: "sub_1", amount_paid: 2900, currency: "usd", created: at };
  const paid = JSON.stringify({ id: "evt_journey", type: "invoice.paid", created: at, data: { object: { ...invoice, attempt_count: 1, amount_due: 2900, amount_remaining: 0, subscription_details: { metadata: { autumn_customer_id: `company_${companyId}` } } } } });
  const signature = await signForTests(STRIPE, paid, at);
  await twice(t, "/webhooks/stripe-billing", paid, { "stripe-signature": signature });

  expect(await prospects()).toMatchObject([{ _id: lead._id, stage: "customer_paid", opportunityStatus: "won", accountCompanyId: companyId, associationMethod: "verified_email" }]);
  expect(await t.run((ctx) => ctx.db.query("revenueEvents").collect())).toMatchObject([{ kind: "first_payment", valueCents: 2900 }]);
  const meta = await t.run((ctx) => ctx.db.query("metaEvents").collect());
  for (const name of ["Schedule", "Purchase"]) {
    expect(meta.filter((row) => row.eventName === name), name).toHaveLength(1);
    expect(sent.filter((row) => row === name), name).toHaveLength(1);
  }

  // Onboarding starts once, from what is known, and waits for the Owner; readiness says what the first agent can do.
  expect(await t.run((ctx) => ctx.db.query("companyIntakes").collect())).toMatchObject([{ companyId, prospectId: lead._id, state: "to_review" }]);
  expect((await as.query(api.agentReadiness.forAgent, { companyId, agent: "recruiter" })).work.length).toBeGreaterThan(5);

  // A calendar callback that arrives after the sale changes nothing.
  await cal(t, "BOOKING_CANCELLED", "bk_journey_2", 4);
  expect(await prospects()).toMatchObject([{ stage: "customer_paid", opportunityStatus: "won" }]);

  // Selestial wrote to nobody about the call: Cal.com and GoHighLevel own those messages.
  const outgoing = await t.run(async (ctx) => [...(await ctx.db.query("growthMessages").collect()), ...(await ctx.db.query("prospectMessages").collect()).filter((row) => row.state === "sent"), ...(await ctx.db.query("demoSteps").collect())]);
  expect(outgoing).toEqual([]);
});
