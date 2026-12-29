/**
 * @vitest-environment edge-runtime
 *
 * An unpaid Selestial plan (convex/billingLock.ts): warned after the first failed payment and after the
 * third, locked on day 7, its systems stopped 7 days later, never canceled by Selestial, and reopened the
 * moment it's paid. Stripe's events arrive signed at /webhooks/stripe-billing; Autumn is the stand-in from
 * tests/setupBilling.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, person, refusal, staffWith, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { billing } from "../tests/setupBilling";
import { WORKFLOW_POWERS } from "./lib/workflows/powers";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { LOCK_AFTER_FIRST_FAILURE_MS, parseInvoiceEvent, STOP_AFTER_LOCK_MS } from "./lib/billing/lock";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";
import { AGENTS } from "./lib/statuses";

const SECRET = "whsec_test_only_billing_secret";
const DAY = 86_400_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

let events = 0;
function invoiceEvent(type: string, companyId: Id<"companies"> | null, invoice: Record<string, unknown> = {}) {
  events += 1;
  return {
    id: `evt_${events}`,
    type,
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: "in_plan_1",
        customer: "cus_plan_1",
        subscription: "sub_plan_1",
        billing_reason: "subscription_cycle",
        attempt_count: 1,
        amount_due: 29900,
        amount_remaining: 29900,
        currency: "usd",
        hosted_invoice_url: "https://invoice.stripe.test/in_plan_1",
        next_payment_attempt: Math.floor((Date.now() + 3 * DAY) / 1000),
        ...(companyId ? { subscription_details: { metadata: { autumn_customer_id: `company_${companyId}` } } } : {}),
        ...invoice,
      },
    },
  };
}

async function deliver(t: T, event: Record<string, unknown>) {
  const body = JSON.stringify(event);
  const signature = await signForTests(SECRET, body, Math.floor(Date.now() / 1000));
  const response = await t.fetch("/webhooks/stripe-billing", { method: "POST", headers: { "stripe-signature": signature, "content-type": "application/json" }, body });
  await settle(t);
  return response.status;
}

async function setup() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  // Billing sync makes Selestial's own record of the Autumn customer, which is what an event is matched to.
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  return { t, ...owner };
}

const notices = (t: T, companyId: Id<"companies">) =>
  t.run(async (ctx) =>
    (await ctx.db.query("messages").collect())
      .filter((row) => row.companyId === companyId && row.notice?.event === "plan_access")
      .map((row) => row.notice?.facts?.kind),
  );
const companyRow = (t: T, companyId: Id<"companies">) => t.run((ctx) => ctx.db.get(companyId));

/** Moves the clock on and runs the hourly sweep, as the cron would. */
async function later(t: T, ms: number) {
  vi.setSystemTime(Date.now() + ms);
  await t.mutation(internal.billingLock.sweep, {});
  await settle(t);
}
/** Past the 7 days from the first failure: the account locks if still unpaid. */
const toLock = (t: T) => later(t, LOCK_AFTER_FIRST_FAILURE_MS + HOUR_MS);

describe("an unpaid plan", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Billing tests must use mocked providers; live network is disabled."); }));
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.STRIPE_BILLING_WEBHOOK_SECRET = SECRET;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete process.env.STRIPE_BILLING_WEBHOOK_SECRET;
    delete process.env.STRIPE_SECRET_KEY;
    setStripeTransportForTests(null);
  });

  it("warns after the first and third failures, locks on day 7 with everything still running, stops it 7 days later, and reopens as the Owner left it once paid", async () => {
    const s = await setup();
    const manager = await addMember(s.t, s.as, s.companyId, "mgr", "manager");
    // The Owner had paused Recruiter themselves; that choice must survive the stop.
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["recruiter"] }));

    expect(await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 1 }))).toBe(200);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
    expect(await notices(s.t, s.companyId)).toEqual(["first_failure"]);
    const warned = await s.as.query(api.billingLock.status, { companyId: s.companyId });
    expect(warned).toMatchObject({ locked: false, warning: { amountCents: 29900, payUrl: "https://invoice.stripe.test/in_plan_1", lockAt: NOW + LOCK_AFTER_FIRST_FAILURE_MS } });

    // Stripe tries once a day: the second and third failures lock nothing; the third says when the lock comes.
    vi.setSystemTime(NOW + DAY);
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 2 }));
    vi.setSystemTime(NOW + 2 * DAY);
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 3, last_finalization_error: { message: "Your card was declined." } }));
    await s.t.mutation(internal.billingLock.sweep, {});
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
    expect(await notices(s.t, s.companyId)).toEqual(["first_failure", "lock_soon"]);
    // The workspace still opens.
    await s.as.query(api.companies.get, { companyId: s.companyId });

    // Day 7: locked. Nobody can open the workspace, but the agents keep running.
    vi.setSystemTime(NOW + LOCK_AFTER_FIRST_FAILURE_MS + HOUR_MS);
    await s.t.mutation(internal.billingLock.sweep, {});
    await settle(s.t);
    const locked = await companyRow(s.t, s.companyId);
    const lockedAt = locked!.billingLockedAt!;
    expect(lockedAt).toBeGreaterThanOrEqual(NOW + LOCK_AFTER_FIRST_FAILURE_MS);
    expect(locked?.billingStoppedAt).toBeUndefined();
    expect(locked?.pausedAgents).toEqual(["recruiter"]);
    expect(await notices(s.t, s.companyId)).toEqual(["first_failure", "lock_soon", "locked"]);
    expect(await s.as.query(api.companies.mine, {})).toEqual([{ companyId: s.companyId, name: "Alpha Cleaning", role: "owner", locked: true, workflowPowers: [...WORKFLOW_POWERS] }]);
    for (const who of [s.as, manager]) expect(await refusal(who.query(api.companies.get, { companyId: s.companyId }))).toMatch(/locked because the Selestial plan is unpaid/);
    const forOwner = await s.as.query(api.billingLock.status, { companyId: s.companyId });
    expect(forOwner).toMatchObject({ locked: true, stopped: false, owner: true, amountCents: 29900, attempts: 3, payUrl: "https://invoice.stripe.test/in_plan_1", failure: "Your card was declined.", stopAt: lockedAt + STOP_AFTER_LOCK_MS });
    const forManager = await manager.query(api.billingLock.status, { companyId: s.companyId });
    expect(forManager).toMatchObject({ locked: true, owner: false, payUrl: null, failure: null });
    expect(forManager.ownerName).toBeTruthy();

    // 7 days locked: the systems stop. Sweeping again changes nothing more.
    vi.setSystemTime(lockedAt + STOP_AFTER_LOCK_MS - HOUR_MS);
    await s.t.mutation(internal.billingLock.sweep, {});
    expect((await companyRow(s.t, s.companyId))?.billingStoppedAt).toBeUndefined();
    await later(s.t, 2 * HOUR_MS);
    await s.t.mutation(internal.billingLock.sweep, {});
    const stopped = await companyRow(s.t, s.companyId);
    expect(stopped?.billingStoppedAt).toEqual(expect.any(Number));
    expect([...(stopped?.pausedAgents ?? [])].sort()).toEqual([...AGENTS].sort());
    expect(await notices(s.t, s.companyId)).toEqual(["first_failure", "lock_soon", "locked", "stopped"]);
    expect(await s.as.query(api.billingLock.status, { companyId: s.companyId })).toMatchObject({ locked: true, stopped: true });
    // Selestial never cancels the plan by itself, however long it stays unpaid.
    await later(s.t, 60 * DAY);
    expect(billing.state.calls.some((call) => call.path === "/v1/billing.update")).toBe(false);

    // Paid: open again at once, with the Owner's own pause put back.
    await deliver(s.t, invoiceEvent("invoice.paid", s.companyId, { attempt_count: 3, amount_remaining: 0 }));
    const reopened = await companyRow(s.t, s.companyId);
    expect(reopened?.billingLockedAt).toBeUndefined();
    expect(reopened?.billingStoppedAt).toBeUndefined();
    expect(reopened?.pausedAgents).toEqual(["recruiter"]);
    expect(await notices(s.t, s.companyId)).toEqual(["first_failure", "lock_soon", "locked", "stopped", "reinstated"]);
    await s.as.query(api.companies.get, { companyId: s.companyId });
    expect(await s.as.query(api.billingLock.status, { companyId: s.companyId })).toMatchObject({ locked: false, stopped: false, warning: null });
    const types = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).map((event) => event.type));
    expect(types).toEqual(expect.arrayContaining(["billing.account_locked", "billing.systems_stopped", "billing.account_reinstated"]));
    expect(types).not.toContain("billing.plan_canceled_unpaid");
  });

  it("keeps the Owner's own pause choices for an account locked under the old rule, and puts them back once paid", async () => {
    const s = await setup();
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 1 }));
    // Locked two days ago under the old rule: every agent paused at the lock, the Owner's choice kept on the row.
    const lockedAt = Date.now() - 2 * DAY;
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("billingDunning").first())!;
      await ctx.db.patch(row._id, { lockedAt, priorPausedAgents: ["recruiter"] });
      await ctx.db.patch(s.companyId, { billingLockedAt: lockedAt, pausedAgents: [...AGENTS] });
    });
    await later(s.t, 60 * 60_000);
    // Marked stopped at once (integrations and the API stay off), without overwriting the Owner's choice or telling them again.
    expect(await s.t.run((ctx) => ctx.db.query("billingDunning").first())).toMatchObject({ stoppedAt: lockedAt, priorPausedAgents: ["recruiter"] });
    expect((await companyRow(s.t, s.companyId))?.billingStoppedAt).toBe(lockedAt);
    await later(s.t, 10 * DAY);
    expect(await s.t.run((ctx) => ctx.db.query("billingDunning").first())).toMatchObject({ priorPausedAgents: ["recruiter"] });
    expect(await notices(s.t, s.companyId)).not.toContain("stopped");
    // Paying puts back exactly what the Owner had paused.
    await deliver(s.t, invoiceEvent("invoice.paid", s.companyId, { attempt_count: 1, amount_remaining: 0 }));
    const reopened = await companyRow(s.t, s.companyId);
    expect(reopened).toMatchObject({ pausedAgents: ["recruiter"] });
    expect(reopened?.billingStoppedAt).toBeUndefined();
    expect(reopened?.billingLockedAt).toBeUndefined();
  });

  it("reopens a locked account whose systems were still running without touching the agents", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["recruiter"] }));
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 1 }));
    await toLock(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toEqual(expect.any(Number));
    // The Owner changes nothing while locked; Selestial changes nothing either.
    await deliver(s.t, invoiceEvent("invoice.paid", s.companyId, { attempt_count: 1, amount_remaining: 0 }));
    const reopened = await companyRow(s.t, s.companyId);
    expect(reopened).toMatchObject({ pausedAgents: ["recruiter"] });
    expect(reopened?.billingLockedAt).toBeUndefined();
    expect(await notices(s.t, s.companyId)).toEqual(["first_failure", "locked", "reinstated"]);
  });

  it("locks at once when a failure is first reported after the 7 days already ran out", async () => {
    const s = await setup();
    const failure = invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 3 });
    vi.setSystemTime(NOW + LOCK_AFTER_FIRST_FAILURE_MS + DAY);
    await deliver(s.t, failure);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toEqual(expect.any(Number));
    expect(await notices(s.t, s.companyId)).toEqual(["locked"]);
  });

  it("counts Stripe's attempts, however the events arrive, and applies each event once", async () => {
    const s = await setup();
    const third = invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 3 });
    await deliver(s.t, third);
    // The third attempt arrived first: it warns of the lock, and the late first one sends no "first failure" warning.
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 1 }));
    await deliver(s.t, third);
    expect(await notices(s.t, s.companyId)).toEqual(["lock_soon"]);
    const rows = await s.t.run((ctx) => ctx.db.query("billingDunning").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ attempts: 3 });
    expect(rows[0].lockedAt).toBeUndefined();
  });

  it("ignores one-off purchases, invoices it never saw fail, and forged deliveries", async () => {
    const s = await setup();
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { id: "in_topup", subscription: null, billing_reason: "manual", attempt_count: 2 }));
    await deliver(s.t, invoiceEvent("invoice.paid", s.companyId, { id: "in_other" }));
    const body = JSON.stringify(invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 3 }));
    const forged = await s.t.fetch("/webhooks/stripe-billing", { method: "POST", headers: { "stripe-signature": "t=1,v1=00" }, body });
    expect(forged.status).toBe(401);
    // The paid invoice is only remembered as settled; nothing is open, warned about or locked.
    expect(await s.t.run((ctx) => ctx.db.query("billingDunning").collect())).toEqual([expect.objectContaining({ invoiceId: "in_other", attempts: 0, resolution: "paid", resolvedAt: expect.any(Number) })]);
    expect(await notices(s.t, s.companyId)).toEqual([]);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
  });

  it("never locks a paid account when the failure arrives after the payment", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["recruiter"] }));
    // Stripe's events out of order: the invoice was paid on the retry, and its "paid" event got here first.
    await deliver(s.t, invoiceEvent("invoice.paid", s.companyId, { attempt_count: 2, amount_remaining: 0 }));
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 2 }));
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 1 }));
    const after = await companyRow(s.t, s.companyId);
    expect(after?.billingLockedAt).toBeUndefined();
    expect(after?.pausedAgents).toEqual(["recruiter"]);
    expect(await notices(s.t, s.companyId)).toEqual([]);
    expect(await s.as.query(api.billingLock.status, { companyId: s.companyId })).toMatchObject({ locked: false, warning: null });
    // Nothing is left to lock a week later.
    await toLock(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
    // The same holds for a voided invoice, and a different invoice still locks as usual.
    await deliver(s.t, invoiceEvent("invoice.voided", s.companyId, { id: "in_void" }));
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { id: "in_void", attempt_count: 3 }));
    await toLock(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { id: "in_next", attempt_count: 2 }));
    await toLock(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toEqual(expect.any(Number));
  });

  it("unlocks on “I’ve paid, check again” only when Stripe itself says the invoice is paid", async () => {
    const s = await setup();
    const stripe = fakeStripe();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    setStripeTransportForTests(stripe.fetch);
    stripe.state.invoices.set("in_plan_1", { id: "in_plan_1", status: "open", customer: "cus_plan_1" });
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 3 }));
    await toLock(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toEqual(expect.any(Number));

    // Still unpaid in Stripe: asking changes nothing, however often the Owner asks.
    await s.as.mutation(api.billing.refresh, { companyId: s.companyId });
    await settle(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toEqual(expect.any(Number));
    // Paid, but the invoice now belongs to another Stripe customer: not this company's payment.
    stripe.state.invoices.set("in_plan_1", { id: "in_plan_1", status: "paid", customer: "cus_someone_else" });
    await s.as.mutation(api.billing.refresh, { companyId: s.companyId });
    await settle(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toEqual(expect.any(Number));

    // Paid in Stripe, and the "paid" event never arrived: the Owner's check reads it and the lock lifts.
    stripe.state.invoices.set("in_plan_1", { id: "in_plan_1", status: "paid", customer: "cus_plan_1" });
    await s.as.mutation(api.billing.refresh, { companyId: s.companyId });
    await settle(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
    expect(await notices(s.t, s.companyId)).toEqual(["lock_soon", "locked", "reinstated"]);
    const [row] = await s.t.run((ctx) => ctx.db.query("billingDunning").collect());
    expect(row).toMatchObject({ resolution: "paid" });
    // A manager cannot ask on the Owner's behalf.
    const manager = await addMember(s.t, s.as, s.companyId, "mgr", "manager");
    await expect(manager.mutation(api.billing.refresh, { companyId: s.companyId })).rejects.toThrow();
  });

  it("does not keep an account locked for an invoice Stripe already shows as paid", async () => {
    const s = await setup();
    const stripe = fakeStripe();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    setStripeTransportForTests(stripe.fetch);
    stripe.state.invoices.set("in_plan_1", { id: "in_plan_1", status: "paid", customer: "cus_plan_1" });
    // Only the late failure arrives; the "paid" event was lost altogether. The lock reads Stripe and lifts.
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 2 }));
    await toLock(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
    expect((await s.t.run((ctx) => ctx.db.query("billingDunning").collect()))[0]).toMatchObject({ resolution: "paid" });
  });

  it("finds the company through the Stripe customer when the invoice doesn't name it, and keeps strangers for staff", async () => {
    const s = await setup();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    setStripeTransportForTests(async (input) => {
      const url = String(input);
      if (url.endsWith("/v1/customers/cus_plan_1")) return new Response(JSON.stringify({ id: "cus_plan_1", metadata: { autumn_id: `company_${s.companyId}` } }), { status: 200 });
      return new Response(JSON.stringify({ error: { message: "No such customer" } }), { status: 404 });
    });
    await deliver(s.t, invoiceEvent("invoice.payment_failed", null, { attempt_count: 2 }));
    expect(await s.t.run((ctx) => ctx.db.query("billingDunning").collect())).toEqual([expect.objectContaining({ companyId: s.companyId, attempts: 2 })]);
    expect(await notices(s.t, s.companyId)).toEqual(["first_failure"]);

    await deliver(s.t, invoiceEvent("invoice.payment_failed", null, { id: "in_stranger", customer: "cus_unknown", attempt_count: 2 }));
    const kept = await s.t.run((ctx) => ctx.db.query("billingWebhooks").collect());
    expect(kept.some((row) => row.type === "stripe.invoice.payment_failed.unmatched" && row.customerId === "cus_unknown")).toBe(true);
    expect(await s.t.run((ctx) => ctx.db.query("billingDunning").collect())).toHaveLength(1);
    // A failure with no Stripe customer at all is kept too, and a stranger's paid invoice is not.
    await deliver(s.t, invoiceEvent("invoice.payment_failed", null, { id: "in_nobody", customer: null, attempt_count: 1 }));
    await deliver(s.t, invoiceEvent("invoice.paid", null, { id: "in_stranger_paid", customer: "cus_unknown" }));
    expect((await s.t.run((ctx) => ctx.db.query("billingWebhooks").collect())).filter((row) => row.type.endsWith(".unmatched"))).toHaveLength(2);
    // Staff are told: nobody was warned and nothing locked, so a person has to find the company.
    await s.t.mutation(internal.operations.runCheck, { check: "ai_billing" });
    const incidents = await s.t.run((ctx) => ctx.db.query("incidents").collect());
    expect(incidents).toEqual([expect.objectContaining({ kind: "plan_invoice_unmatched", area: "billing", state: "needs_staff", resolvedAt: 0 })]);
    expect(incidents[0].impact).toContain("Nobody was warned");
    // It is shown for a few days, then closes by itself.
    vi.setSystemTime(NOW + 4 * DAY);
    await s.t.mutation(internal.operations.runCheck, { check: "ai_billing" });
    expect((await s.t.run((ctx) => ctx.db.query("incidents").collect()))[0].resolvedAt).toBeGreaterThan(0);
  });

  it("is canceled only when staff with billing adjustments decide, on the plan Autumn holds, and starts the deletion clock", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["retention"] }));
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 3 }));
    await toLock(s.t);
    await later(s.t, STOP_AFTER_LOCK_MS + HOUR_MS);
    const account = await s.t.run(async (ctx) => (await ctx.db.query("billingAccounts").withIndex("by_company_env", (q) => q.eq("companyId", s.companyId)).first())!);
    await s.t.run((ctx) => ctx.db.patch(account._id, { autumnPlanId: "operate_early" }));
    await staffWith(s.t, { subject: "staff-billing", email: "billing@selestial.test", name: "Billing" }, ["billing.adjust"]);
    await staffWith(s.t, { subject: "staff-plain", email: "plain@selestial.test", name: "Plain" }, []);
    const billingStaff = s.t.withIdentity(person("staff-billing", { email: "billing@selestial.test" }));
    const plainStaff = s.t.withIdentity(person("staff-plain", { email: "plain@selestial.test" }));
    const [row] = await billingStaff.query(api.billingLock.lockedAccounts, {});
    expect(row).toMatchObject({ stopped: true });
    await expect(plainStaff.mutation(api.billingLock.cancelForNonPayment, { id: row.id, note: "Company closed its business" })).rejects.toThrow();
    expect(await refusal(billingStaff.mutation(api.billingLock.cancelForNonPayment, { id: row.id, note: "gone" }))).toMatch(/Say why/);
    expect(billing.state.calls.some((call) => call.path === "/v1/billing.update")).toBe(false);

    await billingStaff.mutation(api.billingLock.cancelForNonPayment, { id: row.id, note: "Company closed its business in March" });
    await settle(s.t);
    const cancel = billing.state.calls.find((call) => call.path === "/v1/billing.update");
    expect(cancel?.body).toMatchObject({ customer_id: `company_${s.companyId}`, plan_id: "operate_early", cancel_action: "cancel_immediately" });
    const after = await companyRow(s.t, s.companyId);
    expect(after?.billingLockedAt).toBeUndefined();
    expect(after?.billingStoppedAt).toBeUndefined();
    expect(after?.pausedAgents).toEqual(["retention"]);
    expect(await notices(s.t, s.companyId)).toEqual(["lock_soon", "locked", "stopped", "canceled"]);
    const requests = await s.t.run((ctx) => ctx.db.query("trustRequests").withIndex("by_company_received", (q) => q.eq("companyId", s.companyId)).collect());
    expect(requests).toEqual([expect.objectContaining({ kind: "privacy", subtype: "deletion", status: "received" })]);
    expect((await companyRow(s.t, s.companyId))?.closingAt).toBeUndefined();
  });

  it("lets staff with billing adjustments lift a lock, with a reason, and nobody else", async () => {
    const s = await setup();
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 2 }));
    await toLock(s.t);
    await staffWith(s.t, { subject: "staff-billing", email: "billing@selestial.test", name: "Billing" }, ["billing.adjust"]);
    await staffWith(s.t, { subject: "staff-plain", email: "plain@selestial.test", name: "Plain" }, []);
    const billingStaff = s.t.withIdentity(person("staff-billing", { email: "billing@selestial.test" }));
    const plainStaff = s.t.withIdentity(person("staff-plain", { email: "plain@selestial.test" }));
    const [locked] = await billingStaff.query(api.billingLock.lockedAccounts, {});
    expect(locked).toMatchObject({ companyId: s.companyId, amountCents: 29900, stopAt: locked.lockedAt + STOP_AFTER_LOCK_MS, stopped: false });
    await expect(plainStaff.mutation(api.billingLock.lift, { id: locked.id, note: "Paid by bank transfer" })).rejects.toThrow();
    expect(await refusal(billingStaff.mutation(api.billingLock.lift, { id: locked.id, note: "ok" }))).toMatch(/Say why/);
    await billingStaff.mutation(api.billingLock.lift, { id: locked.id, note: "Paid by bank transfer on 3/2" });
    await settle(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
    expect(await s.as.query(api.companies.mine, {})).toEqual([expect.objectContaining({ locked: false })]);
  });
});

describe("reading Stripe's invoice events", () => {
  it("reads only the invoice events it handles, with Stripe's attempt count and Autumn's customer id", () => {
    const event = invoiceEvent("invoice.payment_failed", null, { attempt_count: 2, parent: { subscription_details: { subscription: "sub_1", metadata: { autumn_customer_id: "company_abcdefghij12" } } } });
    expect(parseInvoiceEvent(JSON.stringify(event))).toMatchObject({ type: "invoice.payment_failed", invoiceId: "in_plan_1", attempts: 2, amountCents: 29900, subscription: true, customerHint: "company_abcdefghij12" });
    expect(parseInvoiceEvent(JSON.stringify({ ...event, type: "charge.refunded" }))).toBeNull();
    expect(parseInvoiceEvent("not json")).toBeNull();
    // A hint that isn't a Selestial customer id is not a hint.
    expect(parseInvoiceEvent(JSON.stringify(invoiceEvent("invoice.paid", null, { metadata: { autumn_id: "cus_somebody" } })))?.customerHint).toBeNull();
  });
});

const HOUR_MS = 3_600_000;

/**
 * A bank payment that is processing while the plan is unpaid (the Owner's decision of December 12, 2026): the
 * account opens provisionally, nothing calls it paid, the countdowns wait, and a failure locks it again.
 */
describe("a plan payment that is processing", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Billing tests must use mocked providers; live network is disabled."); }));
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.STRIPE_BILLING_WEBHOOK_SECRET = SECRET;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete process.env.STRIPE_BILLING_WEBHOOK_SECRET;
    delete process.env.STRIPE_SECRET_KEY;
    setStripeTransportForTests(null);
  });

  async function lockedWithProcessingPayment() {
    const s = await setup();
    const stripe = fakeStripe();
    process.env.STRIPE_SECRET_KEY = "sk_test_only_key";
    setStripeTransportForTests(stripe.fetch);
    stripe.state.invoices.set("in_plan_1", { id: "in_plan_1", status: "open", customer: "cus_plan_1" });
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 3 }));
    await toLock(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toEqual(expect.any(Number));
    // The Owner pays by bank on Stripe's page: Stripe shows the payment as processing, the invoice still open.
    stripe.state.invoices.get("in_plan_1")!.pi = { id: "pi_bank_1", status: "processing", client_secret: "pi_secret_x" };
    await s.as.mutation(api.billing.refresh, { companyId: s.companyId });
    await settle(s.t);
    return { ...s, stripe };
  }

  it("opens the account provisionally, never calls it paid, and holds the stop while it processes", async () => {
    const s = await lockedWithProcessingPayment();
    const company = await companyRow(s.t, s.companyId);
    expect(company?.billingLockedAt).toBeUndefined();
    const [row] = await s.t.run((ctx) => ctx.db.query("billingDunning").collect());
    expect(row).toMatchObject({ processingSince: expect.any(Number), processingIntentId: "pi_bank_1" });
    expect(row.resolvedAt).toBeUndefined();
    // The workspace opens; the billing status says processing, not paid.
    await s.as.query(api.companies.get, { companyId: s.companyId });
    expect(await s.as.query(api.billingLock.status, { companyId: s.companyId })).toMatchObject({ locked: false, processing: { amountCents: 29900, provisional: true }, warning: null });
    const types = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).map((event) => event.type));
    expect(types).toEqual(expect.arrayContaining(["billing.plan_payment_processing", "billing.account_unlocked_provisionally"]));
    expect(types).not.toContain("billing.account_reinstated");
    // Long past the stop date: nothing stops while the bank settles it.
    await later(s.t, STOP_AFTER_LOCK_MS + DAY);
    expect((await companyRow(s.t, s.companyId))?.billingStoppedAt).toBeUndefined();
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
  });

  it("never cancels a plan whose bank payment is settling, and tells staff it is", async () => {
    const s = await lockedWithProcessingPayment();
    await staffWith(s.t, { subject: "staff-billing", email: "billing@selestial.test", name: "Billing" }, ["billing.adjust"]);
    const staff = s.t.withIdentity(person("staff-billing", { email: "billing@selestial.test" }));
    const [row] = await staff.query(api.billingLock.lockedAccounts, {});
    expect(row).toMatchObject({ processingSince: expect.any(Number) });
    expect(await refusal(staff.mutation(api.billingLock.cancelForNonPayment, { id: row.id, note: "They stopped answering us" }))).toMatch(/still settling/);
    await settle(s.t);
    expect(billing.state.calls.some((call) => call.path === "/v1/billing.update")).toBe(false);
  });

  it.each([
    { state: "paid", why: "whose payment Selestial was never told about" },
    { state: "processing", why: "that started settling after staff looked" },
  ])("asks Stripe before canceling, and keeps a plan that is $state ($why)", async ({ state }) => {
    const s = await lockedWithProcessingPayment();
    const invoice = s.stripe.state.invoices.get("in_plan_1")!;
    // The bank returned the first payment, so the account is locked again.
    vi.setSystemTime(Date.now() + DAY);
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 4 }));
    await staffWith(s.t, { subject: "staff-billing", email: "billing@selestial.test", name: "Billing" }, ["billing.adjust"]);
    const staff = s.t.withIdentity(person("staff-billing", { email: "billing@selestial.test" }));
    const [row] = await staff.query(api.billingLock.lockedAccounts, {});
    expect(row).toMatchObject({ processingSince: null });
    if (state === "paid") invoice.status = "paid";
    await staff.mutation(api.billingLock.cancelForNonPayment, { id: row.id, note: "They stopped answering us" });
    await settle(s.t);
    expect(billing.state.calls.some((call) => call.path === "/v1/billing.update")).toBe(false);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
    const [after] = await s.t.run((ctx) => ctx.db.query("billingDunning").collect());
    expect(after).toMatchObject(state === "paid" ? { resolution: "paid" } : { processingSince: expect.any(Number), cancelProblem: expect.stringMatching(/still settling/) });
  });

  it("shows staff a cancellation billing refused, and lets them ask again", async () => {
    const s = await lockedWithProcessingPayment();
    vi.setSystemTime(Date.now() + DAY);
    s.stripe.state.invoices.get("in_plan_1")!.pi!.status = "requires_payment_method";
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 4 }));
    await staffWith(s.t, { subject: "staff-billing", email: "billing@selestial.test", name: "Billing" }, ["billing.adjust"]);
    const staff = s.t.withIdentity(person("staff-billing", { email: "billing@selestial.test" }));
    await s.t.run(async (ctx) => {
      const account = (await ctx.db.query("billingAccounts").withIndex("by_company_env", (q) => q.eq("companyId", s.companyId)).first())!;
      await ctx.db.patch(account._id, { autumnPlanId: "operate_early" });
    });
    const ask = async () => {
      const [row] = await staff.query(api.billingLock.lockedAccounts, {});
      await staff.mutation(api.billingLock.cancelForNonPayment, { id: row.id, note: "They stopped answering us" });
      await settle(s.t);
      return staff.query(api.billingLock.lockedAccounts, {});
    };
    billing.state.refuseOnce.push("/v1/billing.update");
    expect(await ask()).toEqual([expect.objectContaining({ cancelProblem: expect.stringMatching(/wasn't canceled/) })]);
    expect(await ask()).toEqual([]);
  });

  it("reinstates the account once Stripe says it is paid", async () => {
    const s = await lockedWithProcessingPayment();
    await deliver(s.t, invoiceEvent("invoice.paid", s.companyId, { attempt_count: 3, amount_remaining: 0 }));
    const [row] = await s.t.run((ctx) => ctx.db.query("billingDunning").collect());
    expect(row).toMatchObject({ resolution: "paid" });
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
    expect(await notices(s.t, s.companyId)).toEqual(["lock_soon", "locked", "reinstated"]);
    const types = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).map((event) => event.type));
    expect(types).toContain("billing.account_reinstated");
  });

  it("locks again when the bank fails it, tells the Owner once, and gives a grace before the stop", async () => {
    const s = await lockedWithProcessingPayment();
    const [before] = await s.t.run((ctx) => ctx.db.query("billingDunning").collect());
    // A late copy of an older failure changes nothing.
    await deliver(s.t, { ...invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 3 }), created: Math.floor((before.processingSince! - DAY) / 1000) });
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toBeUndefined();
    // Eight days later, past the date the systems would have stopped, the bank returns it.
    vi.setSystemTime(Date.now() + 8 * DAY);
    await deliver(s.t, invoiceEvent("invoice.payment_failed", s.companyId, { attempt_count: 4 }));
    const relocked = await companyRow(s.t, s.companyId);
    expect(relocked?.billingLockedAt).toEqual(expect.any(Number));
    const [row] = await s.t.run((ctx) => ctx.db.query("billingDunning").collect());
    expect(row.processingSince).toBeUndefined();
    expect(row.processingFailedAt).toEqual(expect.any(Number));
    expect(await notices(s.t, s.companyId)).toEqual(["lock_soon", "locked", "payment_returned"]);
    expect(await s.as.query(api.billingLock.status, { companyId: s.companyId })).toMatchObject({ locked: true, processing: null });
    // The stop date was due during processing; the Owner still gets two days after being told.
    await later(s.t, HOUR_MS);
    expect((await companyRow(s.t, s.companyId))?.billingStoppedAt).toBeUndefined();
    await later(s.t, 2 * DAY);
    expect((await companyRow(s.t, s.companyId))?.billingStoppedAt).toEqual(expect.any(Number));
  });

  it("notices a failed bank payment from Stripe's record when the failure event is lost", async () => {
    const s = await lockedWithProcessingPayment();
    s.stripe.state.invoices.get("in_plan_1")!.pi!.status = "requires_payment_method";
    await s.as.mutation(api.billing.refresh, { companyId: s.companyId });
    await settle(s.t);
    expect((await companyRow(s.t, s.companyId))?.billingLockedAt).toEqual(expect.any(Number));
    expect(await notices(s.t, s.companyId)).toEqual(["lock_soon", "locked", "payment_returned"]);
  });
});
