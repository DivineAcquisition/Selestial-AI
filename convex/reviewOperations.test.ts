/** @vitest-environment edge-runtime */
/**
 * Platform review, business operations (docs/platform-review/README.md, P3-002 to P3-008): recurring plans,
 * bookings and money. Each test failed before its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, NOW, readyCleaner, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { homeSpec as salesHomeSpec, publish as salesPublish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { localParts } from "./lib/availability";
import type { Definition } from "./lib/booking/definition";
import { setStripeTransportForTests, signForTests } from "./lib/finance/stripe";
import { blankSpec, defaultModifiers, type Spec } from "./lib/services/spec";

const TZ = "America/Chicago";
const notice = { required: false, note: "" };
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

// ── Service plans ───────────────────────────────────────────────────────────────────────────────

/** $120 for 1 bed 1 bath, +$20 a bedroom; 10% off weekly. `firstClean`: the first clean is 25% more and 50% longer. */
function homeSpec(firstClean = false): Spec {
  return {
    ...blankSpec("residential"),
    name: "Standard clean",
    summary: "A full clean.",
    included: [{ id: "counters", label: "Wipe kitchen counters", section: "Kitchen", requiresPhoto: false }],
    pricing: { method: "bed_bath", baseCents: 12000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 },
    modifiers: {
      ...defaultModifiers(),
      recurring: { enabled: true, options: [{ schedule: "every_7_days", discount: { kind: "percent", value: 10 } }] },
      ...(firstClean ? { firstClean: { enabled: true, price: { kind: "percent" as const, value: 25 }, timePercent: 50 } } : {}),
    },
  };
}

type As = Awaited<ReturnType<typeof company>>["as"];

async function publishService(as: As, companyId: Id<"companies">, spec: Spec) {
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec, origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  const change = await as.query(api.services.change, { companyId, changeId });
  await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  return serviceId;
}

/**
 * A weekly plan on Tuesdays at 10:00 from March 2, 2027 (NOW is Monday March 1). `beforePlan` runs after the
 * service and client exist and before the plan is set up (to give the property its own price, say).
 */
async function weeklyTuesdays(options: { firstClean?: boolean; beforePlan?: (s: { as: As; companyId: Id<"companies">; serviceId: Id<"services">; propertyId: Id<"properties"> }) => Promise<void> } = {}) {
  const t = start();
  const { as, companyId } = await company(t, "owner-plans", "Plans Cleaning");
  const serviceId = await publishService(as, companyId, homeSpec(options.firstClean));
  const made = await as.mutation(api.clients.create, { companyId, type: "person", name: "Dana Whitfield", kind: "home", contact: { name: "Dana Whitfield", phone: "512-555-0100" }, property: { address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" }, kind: "home" }, addAnyway: true });
  if (!made.created) throw new Error("not created");
  const customerId = made.customerId;
  const profile = await as.query(api.clients.profile, { companyId, customerId });
  const propertyId = profile.properties[0].id as Id<"properties">;
  if (options.beforePlan) await options.beforePlan({ as, companyId, serviceId, propertyId });
  const { planId } = await as.mutation(api.servicePlans.create, { companyId, customerId, propertyId, serviceId, kind: "recurring", cadence: "every_7_days", startsOn: "2027-03-02", startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: { bedrooms: 2, bathrooms: 1 }, start: true });
  const plan = async () => (await as.query(api.servicePlans.forClient, { companyId, customerId })).plans[0];
  const jobs = async () => (await t.run((ctx) => ctx.db.query("jobs").collect())).filter((j) => j.planId === planId).sort((a, b) => a.startsAt - b.startsAt);
  const scheduled = async () => (await jobs()).filter((j) => j.status === "scheduled");
  return { t, as, companyId, customerId, propertyId, serviceId, planId, plan, jobs, scheduled };
}

describe("recurring service plans (P3-004 to P3-008)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("changing the series' time from today keeps the client's weekday (Calendar's 'whole series' passes today)", async () => {
    const s = await weeklyTuesdays();
    expect((await s.scheduled()).map((j) => j.planDate)).toEqual(["2027-03-02", "2027-03-09", "2027-03-16", "2027-03-23"]);
    // Calendar's "all visits in the series" sends the company's today as the first day of the change (move-dialog.tsx: series.today).
    const job = (await s.scheduled())[0];
    const preview = await s.as.query(api.calendarMoves.previewVisit, { companyId: s.companyId, jobId: job._id, startsAt: job.startsAt + 4 * 3_600_000, endsAt: job.endsAt + 4 * 3_600_000 });
    expect(preview.series?.today).toBe("2027-03-01");
    const plan = await s.plan();
    const shown = await s.as.query(api.servicePlans.affected, { companyId: s.companyId, planId: s.planId, from: preview.series!.today });
    await s.as.mutation(api.servicePlans.changeSeries, { companyId: s.companyId, planId: s.planId, expectedRevision: plan.revision, from: preview.series!.today, shown: shown.visits.map((v) => v.id), startTime: "14:00" });
    const after = await s.scheduled();
    // Only the time was changed: the visits stay on Tuesdays (weekday 2), now at 14:00.
    expect(after.map((j) => localParts(j.startsAt, TZ).weekday)).toEqual([2, 2, 2, 2]);
    expect(after.map((j) => j.planDate)).toEqual(["2027-03-02", "2027-03-09", "2027-03-16", "2027-03-23"]);
  });

  it("a visit the client cancelled stays cancelled when the plan is paused and resumed", async () => {
    const s = await weeklyTuesdays();
    const third = (await s.scheduled()).find((j) => j.planDate === "2027-03-16")!;
    // The client calls to cancel the March 16 clean (Calendar / job detail "Cancel", or Care's cancel_visit).
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId: third._id, reason: "Client is away that week" });
    // Later the plan is paused from March 23 until resumed, and resumed the same day.
    let plan = await s.plan();
    const shown = await s.as.query(api.servicePlans.affected, { companyId: s.companyId, planId: s.planId, from: "2027-03-23" });
    await s.as.mutation(api.servicePlans.pause, { companyId: s.companyId, planId: s.planId, expectedRevision: plan.revision, from: "2027-03-23", shown: shown.visits.map((v) => v.id) });
    plan = await s.plan();
    await s.as.mutation(api.servicePlans.resume, { companyId: s.companyId, planId: s.planId, expectedRevision: plan.revision });
    // March 16 must not come back as a booked visit: a crew would be sent to a client who cancelled it.
    expect((await s.scheduled()).map((j) => j.planDate)).not.toContain("2027-03-16");
  });

  it("a series change made before the first visit keeps that visit's first-clean price and length", async () => {
    const s = await weeklyTuesdays({ firstClean: true });
    const first = (await s.scheduled())[0];
    const firstPrice = first.priceCents!;
    const firstLength = first.endsAt - first.startsAt;
    // 2 bed 1 bath = $140, 10% off weekly = $126; the first clean is priced and timed as a first clean.
    expect(firstPrice).toBeGreaterThan(12600);
    // Before the first visit happens, the Owner moves the series to 14:00 from that first day.
    const plan = await s.plan();
    const shown = await s.as.query(api.servicePlans.affected, { companyId: s.companyId, planId: s.planId, from: "2027-03-02" });
    await s.as.mutation(api.servicePlans.changeSeries, { companyId: s.companyId, planId: s.planId, expectedRevision: plan.revision, from: "2027-03-02", shown: shown.visits.map((v) => v.id), startTime: "14:00" });
    const rebooked = (await s.scheduled()).find((j) => j.planDate === "2027-03-02")!;
    // The client never had a first clean: it is still the first visit, at the first visit's price and length.
    expect(rebooked.priceCents).toBe(firstPrice);
    expect(rebooked.endsAt - rebooked.startsAt).toBe(firstLength);
  });

  it("a property's own price stops pricing the plan's visits after its end date", async () => {
    // A spring offer agreed with the client: $100 base until March 13, then the service's price again.
    const s = await weeklyTuesdays({
      beforePlan: async ({ as, companyId, serviceId, propertyId }) => {
        const { changeId } = await as.mutation(api.propertyPrices.propose, { companyId, serviceId, propertyId, baseCents: 10000, laborMinutes: null, until: { kind: "end", date: "2027-03-13" }, reason: "Spring offer agreed with the customer." });
        const change = await as.query(api.services.change, { companyId, changeId });
        await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
      },
    });
    const byDay = Object.fromEntries((await s.scheduled()).map((j) => [j.planDate, j.priceCents]));
    // While the offer runs: $100 less 10% weekly = $90.
    expect(byDay["2027-03-02"]).toBe(9000);
    // After March 13 the property pays the service's price again (2 bed 1 bath $140, 10% off weekly = $126).
    expect(byDay["2027-03-16"]).toBe(12600);
    expect(byDay["2027-03-23"]).toBe(12600);
  });

  it("keeps booking a plan's visits after it has run for three years", async () => {
    const s = await weeklyTuesdays();
    // Three years on: the daily booking still runs for this active plan.
    vi.setSystemTime(Date.UTC(2030, 2, 1, 12, 0));
    await s.t.mutation(internal.servicePlans.bookAll, {});
    const upcoming = (await s.scheduled()).filter((j) => (j.planDate ?? "") >= "2030-03-01");
    expect(upcoming.length).toBe(4);
  });
});

// ── Bookings ────────────────────────────────────────────────────────────────────────────────────

async function bookingSetup() {
  const t = start();
  const owner = await company(t, "owner-book", "Book Cleaning");
  const key = await salesPublish(owner.as, owner.companyId, salesHomeSpec());
  for (let i = 0; i < 2; i += 1) await readyCleaner(owner.as, owner.companyId, `Cleaner ${i + 1}`);
  return { t, ...owner, key };
}

async function bookingDraft(as: As, companyId: Id<"companies">, key: string, body: Record<string, unknown>) {
  const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
  const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
  const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
  const { revision } = await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: 0, body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, ...body } });
  return { draftId, revision };
}

describe("bookings follow the money (P3-003)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("does not confirm a booking whose deposit was refunded", async () => {
    const { t, as, companyId, key } = await bookingSetup();
    const { draftId, revision } = await bookingDraft(as, companyId, key, { schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60, proposed: true }, payment: { policy: "deposit", depositCents: 5000 } });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    const invoiceId = (await as.query(api.bookings.get, { companyId, bookingId })).booking.invoiceId!;
    const { paymentId } = await as.mutation(api.finance.recordPayment, { companyId, invoiceId, amountCents: 5000, method: "cash", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: "audit-dep-0001" });
    await settle(t);
    // The customer asks for the deposit back; the Owner returns all of it.
    const preview = await as.query(api.finance.refundPreview, { companyId, paymentId, amountCents: 5000, alsoCredit: false });
    await as.mutation(api.finance.requestRefund, { companyId, paymentId, amountCents: 5000, reason: "Customer asked for the deposit back", alsoCredit: false, bindsTo: preview.bindsTo, clientKey: "audit-ref-0001", confirmedReturned: true });
    await settle(t);
    // Then the proposed time is set: nothing has been kept up front, so the booking must not confirm.
    await as.mutation(api.bookings.setTime, { companyId, bookingId, startsAt: Date.UTC(2027, 2, 2, 15, 0) });
    await settle(t);
    const view = await as.query(api.bookings.get, { companyId, bookingId });
    expect(view.booking.status).not.toBe("confirmed");
    expect(view.booking.jobId).toBeUndefined();
  });

  it("confirms a pay-in-full booking once its invoice is paid, even when part of it was credited", async () => {
    const { t, as, companyId, key } = await bookingSetup();
    const { draftId, revision } = await bookingDraft(as, companyId, key, { payment: { policy: "full" } });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    const invoiceId = (await as.query(api.bookings.get, { companyId, bookingId })).booking.invoiceId!;
    // The Owner takes $20 off (a first-visit goodwill credit), and the customer pays the rest.
    const credit = await as.query(api.finance.creditPreview, { companyId, invoiceId, amountCents: 2000 });
    await as.mutation(api.finance.addCredit, { companyId, invoiceId, amountCents: 2000, reason: "First visit welcome credit", bindsTo: credit.bindsTo });
    const owed = (await as.query(api.finance.invoice, { companyId, invoiceId })).totals.balanceCents;
    await as.mutation(api.finance.recordPayment, { companyId, invoiceId, amountCents: owed, method: "cash", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: "audit-full-0001" });
    await settle(t);
    expect((await as.query(api.finance.invoice, { companyId, invoiceId })).state).toBe("paid");
    const view = await as.query(api.bookings.get, { companyId, bookingId });
    // Nothing is owed on the booking's invoice, so payment is no longer a blocker.
    expect(view.blockers.join(" ")).not.toMatch(/hasn't been received/);
    expect(view.booking.status).toBe("confirmed");
  });
});

// ── Public booking pages: a customer's own booking link ─────────────────────────────────────────

describe("a booking link after its deposit was received (P3-002)", () => {
  const SECRET = "public-form-secret-for-tests-0123456789";
  const WEBHOOK_SECRET = "whsec_audit_tests";
  let stripe = fakeStripe();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stripe = fakeStripe();
    setStripeTransportForTests(stripe.fetch);
    process.env.PUBLIC_FORM_SECRET = SECRET;
    process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
    process.env.STRIPE_SECRET_KEY = "sk_test_fake";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_fake";
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.LINK_ORIGIN = "https://link.selestial.test";
  });
  afterEach(() => {
    vi.useRealTimers();
    setStripeTransportForTests(null);
    for (const name of ["PUBLIC_FORM_SECRET", "ACTION_LINK_SECRET", "STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_CONNECT_WEBHOOK_SECRET", "LINK_ORIGIN"]) delete process.env[name];
  });

  function spec(): Spec {
    return {
      ...blankSpec("residential"),
      name: "Standard clean",
      summary: "Kitchen, bathrooms and living areas.",
      included: [{ id: "counters", label: "Wipe counters", section: "Kitchen", requiresPhoto: false }],
      pricing: { method: "bed_bath", baseCents: 12000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 },
      team: { crewSize: 1, maxCrew: 3, maxVisitMinutes: 360, skills: [], arrivalWindowMinutes: 60 },
    };
  }

  it("does not start a second charge for a deposit Stripe already received", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-link", "Alpha Cleaning");
    await t.run(async (ctx) => ctx.db.patch(companyId, { plan: "operate" }));
    await publishService(as, companyId, spec());
    const serviceKey = (await as.query(api.services.catalog, { companyId })).services[0].key as string;
    await dispatchCleaner(as, companyId, "Cleaner 1");
    const rules = async (patch: Record<string, unknown>) => {
      const current = await as.query(api.bookingExperiences.rules, { companyId });
      await as.mutation(api.bookingExperiences.saveRules, {
        companyId,
        expectedRevision: current.revision,
        handle: "alpha-clean",
        profile: { displayName: "Alpha Cleaning", phone: "(512) 555-0100", email: "hello@alpha.example", website: "alpha.example", brandColor: "#1f6feb", accentColor: "#8e5bff" },
        scheduling: { mode: "capacity", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 },
        paymentPolicies: [],
        agreements: [],
        ...patch,
      } as never);
    };
    await rules({});
    const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name: "Home cleaning" });
    // Stripe connected, a 25% deposit, details taken after payment.
    await as.mutation(api.financeStripe.connect, { companyId });
    await settle(t);
    const accountId = [...stripe.state.accounts.keys()][0];
    stripe.activate(accountId);
    await as.mutation(api.financeStripe.refreshAccount, { companyId });
    await settle(t);
    await rules({ paymentPolicies: [{ id: "deposit", label: "25% deposit", kind: "deposit_percent", percent: 25, balanceTerms: "Invoiced after the visit." }] });
    const got = await as.query(api.bookingExperiences.get, { companyId, experienceId });
    const def = structuredClone(got.draft) as Definition;
    def.behavior.paymentPolicyId = "deposit";
    def.behavior.detailsTiming = "after_payment";
    await as.mutation(api.bookingExperiences.saveDraft, { companyId, experienceId, expectedRevision: got.experience.draftRevision, definition: def });
    const again = await as.query(api.bookingExperiences.get, { companyId, experienceId });
    await as.mutation(api.bookingExperiences.publish, { companyId, experienceId, expectedRevision: again.experience.draftRevision });

    // The customer books and pays the $35 deposit; Stripe says it was received.
    const started = await t.mutation(api.bookingPublic.start, { secret: SECRET, handle: "alpha-clean", slug: again.experience.slug, postalCode: "78701", attribution: { source: "google", medium: "cpc", campaign: "spring", referrer: "https://www.google.com/", landing: "/b/alpha-clean/home" }, visitorKey: "visitor-audit" });
    const token = started.token!;
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: "dana@example.com", phone: "(512) 555-0199", textOk: false });
    await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey, addOns: [], answers: {} });
    const slot = (await t.query(api.bookingSessions.slots, { token, date: "2027-03-02" }))!.find((x) => x.available)!;
    await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt });
    const v = await t.query(api.bookingSessions.view, { token });
    if (v.ended) throw new Error("ended");
    await t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: v.quote!.inputHash, grandTotalCents: v.quote!.grandTotalCents! });
    const first = (await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "client-key-first-00" })) as { paymentId: Id<"payments"> };
    await settle(t);
    const [intent] = stripe.intentsFor(first.paymentId);
    stripe.settle(intent.id, "succeeded");
    const body = JSON.stringify({ id: "evt_audit_paid", type: "payment_intent.succeeded", account: accountId, livemode: false, data: { object: { id: intent.id, object: "payment_intent" } } });
    await t.fetch("/webhooks/stripe", { method: "POST", headers: { "stripe-signature": await signForTests(WEBHOOK_SECRET, body, Math.floor(Date.now() / 1000)), "content-type": "application/json" }, body });
    await settle(t);
    const paid = await t.query(api.bookingSessions.view, { token });
    expect(paid).toMatchObject({ status: "active", states: { payment: "succeeded" } });

    // The link is opened again (a second tab, the back button) and "Pay" is pressed once more.
    try {
      await t.mutation(api.bookingSessions.startPayment, { token, clientKey: "client-key-second-0" });
    } catch {
      // A refusal is the right answer.
    }
    await settle(t);
    // The deposit was received once; nothing may ask the customer's card for it again.
    const payments = await t.run((ctx) => ctx.db.query("payments").collect());
    expect(payments.filter((p) => p.status !== "canceled").map((p) => p.status)).toEqual(["succeeded"]);
    expect(stripe.intentsFor(first.paymentId)).toHaveLength(1);
    expect([...stripe.state.intents.values()].filter((i) => i.status !== "canceled")).toHaveLength(1);
    expect(await t.query(api.bookingSessions.view, { token })).toMatchObject({ states: { payment: "succeeded" } });
  });
});
