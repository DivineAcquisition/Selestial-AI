/**
 * @vitest-environment edge-runtime
 *
 * What the first operator to book online ran into, end to end against the backend's own functions: the service area,
 * what is due and who takes it, lost and late answers from the provider, what the customer is shown they bought, and
 * the names a customer reads. Two companies, one on Stripe and one on Square (tests/bookingHarness.ts). The providers
 * are stand-ins: these prove Selestial's handling, not that Stripe or Square accepted anything.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, ADDRESS, ALPHA, BETA, BOOKING_ENV, bookingCompany, cleanSpec, connectSquare, connectStripe, editForm, giveDetails, pickTime, publishForm, records, saveCoverage, saveRules, see, startBooking, TASKS, toAccepted, choosePolicy, type BookingCompany } from "../tests/bookingHarness";
import { fakeSquare } from "../tests/fakeSquare";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { bookingClaim } from "./lib/booking/messages";
import { invoiceForToken } from "./lib/finance/payLinks";
import { setSquareTransportForTests } from "./lib/finance/square";
import { setStripeTransportForTests } from "./lib/finance/stripe";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
/** Runs what is due now, without skipping ahead to jobs planned for later (a hold's end, a reminder in half an hour). */
const soon = async (t: T) => {
  for (let i = 0; i < 6; i += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
};
let stripe = fakeStripe();
let square = fakeSquare();
let keys = 0;
const clientKey = () => `client-key-${(keys += 1)}-0000`;
const QUARTER = { id: "quarter", label: "Deposit", kind: "deposit_percent" as const, percent: 25, balanceTerms: "Invoiced after the visit" };
const FORTY = { id: "forty", label: "Deposit", kind: "deposit_fixed" as const, cents: 4000, balanceTerms: "Invoiced after the visit" };

// The first test of a run also loads every server function, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  square = fakeSquare();
  setStripeTransportForTests(stripe.fetch);
  setSquareTransportForTests(square.fetch);
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setStripeTransportForTests(null);
  setSquareTransportForTests(null);
});

async function alpha(patch: Partial<typeof ALPHA> = {}) {
  const t = start();
  return { t, c: await bookingCompany(t, { ...ALPHA, ...patch }) };
}
async function alphaOnStripe(policy: Parameters<typeof choosePolicy>[1] = QUARTER, patch: Partial<typeof ALPHA> = {}) {
  const s = await alpha(patch);
  const accountId = await connectStripe(s.c, stripe, () => settle(s.t));
  await choosePolicy(s.c, policy);
  return { ...s, accountId };
}
async function betaOnSquare(policy: Parameters<typeof choosePolicy>[1] = FORTY) {
  const t = start();
  const c = await bookingCompany(t, BETA);
  await connectSquare(t, c, square, () => settle(t));
  await choosePolicy(c, policy);
  return { t, c };
}
const pay = async (t: T, token: string, key = clientKey()) => {
  const result = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: key, returnTo: "https://link.selestial.test/b/beta-bright/home-cleaning" });
  if (!("paymentId" in result)) throw new Error(result.refused);
  await soon(t);
  return result.paymentId;
};
const payment = async (t: T, id: Id<"payments">) => (await t.run(async (ctx) => ctx.db.get(id)))!;
const intentOf = async (t: T, id: Id<"payments">) => (await payment(t, id)).stripe!.paymentIntentId!;
/** The card went through at the stand-in, and Selestial asked it. */
async function paid(t: T, id: Id<"payments">) {
  stripe.settle(await intentOf(t, id), "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId: id });
  await soon(t);
}

describe("the service area", () => {
  it("accepts a listed ZIP in every spelling, and stops an excluded or unlisted one before anything else", async () => {
    const { t, c } = await alpha();
    // Saved, read back, and still there after another part of the business settings is saved.
    expect(await c.as.query(api.coverage.view, { companyId: c.companyId })).toMatchObject({ serviceAreas: ["02108", "02109"], excludedAreas: ["02110"] });
    await c.as.mutation(api.configure.saveAvailability, { companyId: c.companyId, hours: [{ weekday: 2, startMinute: 480, endMinute: 1020 }] });
    expect(await c.as.query(api.coverage.view, { companyId: c.companyId })).toMatchObject({ serviceAreas: ["02108", "02109"], excludedAreas: ["02110"] });

    for (const [i, zip] of ["02108", "02108-1234", "021081234", " 02109 "].entries()) {
      const view = await see(t, await startBooking(t, c, zip, `ok-${i}`));
      expect(view).toMatchObject({ outOfArea: false, areaPending: false, postalCode: zip.trim().slice(0, 5) });
    }
    for (const [i, zip] of ["02110", "02111", "02110-0001"].entries()) {
      const token = await startBooking(t, c, zip, `no-${i}`);
      const view = await see(t, token);
      expect(view).toMatchObject({ outOfArea: true, outOfAreaPlace: "zip", steps: ["location"], offers: [], quote: null, summary: null });
      // The company's list is never in the answer.
      expect(JSON.stringify(view)).not.toMatch(/02109|serviceAreas|excludedAreas/);
      expect(await t.query(api.bookingSessions.days, { token })).toBeNull();
      const refused = [
        refusal(t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1 })),
        refusal(t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} })),
        refusal(t.mutation(api.bookingSessions.chooseTime, { token, startsAt: NOW + DAY })),
      ];
      for (const words of await Promise.all(refused)) expect(words).toContain(`We don't currently serve ${zip.slice(0, 5)}`);
      expect(await refusal(t.mutation(api.bookingSessions.startPayment, { token, clientKey: clientKey() }))).toMatch(/firm price|serve/);
    }
    for (const zip of ["2108", "0210", "021O8", "abcde", "02108-12", "021081"]) expect(await refusal(startBooking(t, c, zip, `bad-${zip}`)), zip).toContain("valid ZIP");
  });

  it("takes an out-of-area question only when the Owner allows it, and never as a booking", async () => {
    const { t, c } = await alpha();
    const contact = { firstName: "Lee", lastName: "Park", email: "lee@example.com", phone: "6175550123", textOk: false };
    const asks = await startBooking(t, c, "02111");
    await t.mutation(api.bookingSessions.setContact, { token: asks, ...contact });
    expect(await t.mutation(api.bookingSessions.sendRequest, { token: asks })).toMatchObject({ ok: true });
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(0);
    expect(got.invoices).toHaveLength(0);
    expect(got.holds).toHaveLength(0);
    expect(got.tasks[0]!.title).toContain("Out-of-area request");
    expect(await see(t, asks)).toMatchObject({ status: "requested", outOfArea: true });

    await editForm(c, (def) => void (def.behavior.outOfArea = "contact_only"));
    const closed = await startBooking(t, c, "02111", "closed");
    expect(await refusal(t.mutation(api.bookingSessions.setContact, { token: closed, ...contact }))).toContain("don't currently serve 02111");
    expect(await refusal(t.mutation(api.bookingSessions.sendRequest, { token: closed }))).toContain("don't currently serve 02111");
    expect((await records(t, c.companyId)).tasks).toHaveLength(1);
  });

  it("clears the time, address, signature, price and open checkout when the ZIP changes after them", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    const first = await pay(t, token);
    const intent = await intentOf(t, first);
    await t.mutation(api.bookingSessions.setLocation, { token, postalCode: "02111" });
    await soon(t);
    const view = await see(t, token);
    expect(view).toMatchObject({ outOfArea: true, schedule: null, address: null, accessSaved: false, accepted: null, quote: null, payment: { paymentId: null } });
    const after = await records(t, c.companyId);
    expect(after.holds.every((h) => h.status !== "held")).toBe(true);
    expect(after.sessions[0]!.propertyId).toBeUndefined();
    expect(after.invoices).toMatchObject([{ status: "void" }]);
    expect(stripe.state.intents.get(intent)!.status).toBe("canceled");
    // The old attempt can't be asked for, checked or paid from another tab.
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: first })).toMatchObject({ ok: false });
    expect(await refusal(pay(t, token))).toBeTruthy();

    // Back inside the area: a new time, address and acceptance are needed before anything is payable.
    await t.mutation(api.bookingSessions.setLocation, { token, postalCode: "02109" });
    expect(await see(t, token)).toMatchObject({ outOfArea: false, schedule: null, address: null });
    expect(await refusal(pay(t, token))).toBeTruthy();
    await pickTime(t, token);
    await accept(t, token);
    await giveDetails(t, token, { ...ADDRESS, postalCode: "02109" });
    const second = await pay(t, token);
    await paid(t, second);
    const done = await records(t, c.companyId);
    expect(done.jobs).toHaveLength(1);
    const property = done.properties.find((p) => p._id === done.jobs[0]!.propertyId)!;
    expect(property.address.postalCode).toBe("02109");
  });

  it("uses the coverage of this moment, not the answer from when the booking started", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c, "02109");
    await toAccepted(t, c, token);
    await giveDetails(t, token, { ...ADDRESS, postalCode: "02109" });
    const open = await pay(t, token);
    await saveCoverage(c, { serviceAreas: ["02108"], excludedAreas: ["02110"] });
    // The page asks again just before the card is charged.
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: open })).toMatchObject({ ok: false });
    await soon(t);
    expect(stripe.state.intents.get(await intentOf(t, open))!.status).toBe("canceled");
    expect(await see(t, token)).toMatchObject({ outOfArea: true, schedule: null, steps: ["location"] });
    expect((await records(t, c.companyId)).jobs).toHaveLength(0);
  });

  it("hands a paid booking to a person when its area stops being served, and drops none of the money", async () => {
    const { t, c } = await alphaOnStripe();
    await editForm(c, (def) => void (def.behavior.detailsTiming = "after_payment"));
    const token = await startBooking(t, c, "02109");
    await toAccepted(t, c, token);
    const id = await pay(t, token);
    await saveCoverage(c, { serviceAreas: ["02108"] });
    await paid(t, id);
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(0);
    expect(got.payments).toMatchObject([{ status: "succeeded", amountCents: 3500 }]);
    expect(got.invoices[0]!.status).not.toBe("void");
    expect(got.tasks.filter((x) => x.key?.startsWith("booking-recovery:"))).toHaveLength(1);
    const view = await see(t, token);
    expect(view).toMatchObject({ status: "needs_attention", payment: { state: "succeeded", paidCents: 3500 } });
    expect(view.steps).toContain("confirmation");
    // Asked again by a late webhook or the sweep: still one task.
    await t.mutation(internal.bookingOps.finalize, { sessionId: got.sessions[0]!._id });
    expect((await records(t, c.companyId)).tasks.filter((x) => x.key?.startsWith("booking-recovery:"))).toHaveLength(1);
  });

  it("waits for the address when only a distance is set, and never books or charges before it is known", async () => {
    const { t, c } = await alphaOnStripe();
    await saveCoverage(c, { radii: [{ id: "main-office", label: "Main office", lat: 42.3584, lng: -71.0636, miles: 5 }], excludedAreas: ["02110"] });
    const answers: { at?: { x: number; y: number }; down?: boolean; hold?: Promise<void> } = {};
    vi.stubGlobal("fetch", async () => {
      const now = { ...answers };
      await now.hold;
      if (now.down) throw new TypeError("network down");
      return new Response(JSON.stringify({ result: { addressMatches: now.at ? [{ matchedAddress: "X", coordinates: now.at }] : [] } }));
    });
    const token = await startBooking(t, c);
    expect(await see(t, token)).toMatchObject({ outOfArea: false, areaPending: true });
    await toAccepted(t, c, token);
    expect(await refusal(pay(t, token))).toContain("still checking that we serve this address");

    // Until the map answers, nothing is paid. It is down, and so is the ZIP code lookup: the customer can still pay.
    answers.down = true;
    await giveDetails(t, token);
    expect(await see(t, token)).toMatchObject({ areaLookup: { state: "pending" }, request: true, payment: { required: false } });
    expect(await refusal(pay(t, token))).toBeTruthy();
    await soon(t);
    expect(await see(t, token)).toMatchObject({ outOfArea: false, areaPending: false, addressUnplaced: true, request: false, payment: { required: true } });

    // A slow answer for the first address never decides the second one.
    let release = () => {};
    answers.down = false;
    answers.at = { x: -118.24, y: 34.05 };
    answers.hold = new Promise<void>((resolve) => (release = resolve));
    await giveDetails(t, token, { ...ADDRESS, line1: "1 Far Away Rd" });
    vi.advanceTimersByTime(5);
    answers.hold = undefined;
    answers.at = { x: -71.0637, y: 42.3585 };
    await giveDetails(t, token, { ...ADDRESS, line1: "24 Beacon St" });
    vi.advanceTimersByTime(5);
    release();
    await soon(t);
    expect(await see(t, token)).toMatchObject({ outOfArea: false, areaPending: false, request: false, address: { line1: "24 Beacon St", lat: 42.3585 } });
    const id = await pay(t, token);
    expect((await payment(t, id)).amountCents).toBe(3500);

    // A located address beyond the distance is refused as an address, not as a ZIP code, and closes the checkout.
    answers.at = { x: -118.24, y: 34.05 };
    await giveDetails(t, token, { ...ADDRESS, line1: "9 Beyond Ave" });
    await soon(t);
    expect(await see(t, token)).toMatchObject({ outOfArea: true, outOfAreaPlace: "address", schedule: null });
    expect((await records(t, c.companyId)).invoices.every((i) => i.status === "void")).toBe(true);
  });

  describe("an address the map doesn't know", () => {
    const OFFICE = { id: "main-office", label: "Main office", lat: 42.3584, lng: -71.0636, miles: 5 };
    /** No address is ever found; the ZIP code's middle is `zip`. */
    const map = (zip: { lat: string; lng: string } | "never answers") =>
      vi.stubGlobal("fetch", async (url: string) => {
        if (zip === "never answers") return new Promise<Response>(() => {});
        return new Response(JSON.stringify(String(url).includes("tigerweb") ? { features: [{ attributes: { INTPTLAT: zip.lat, INTPTLON: zip.lng } }] } : { result: { addressMatches: [] } }));
      });

    it("is paid for and booked by its ZIP code, with the office asked to check it and the invoice sent", async () => {
      const { t, c } = await alphaOnStripe();
      await saveCoverage(c, { radii: [OFFICE] });
      map({ lat: "+42.3570", lng: "-071.0640" });
      const token = await startBooking(t, c);
      await toAccepted(t, c, token);
      await giveDetails(t, token);
      await soon(t);
      const id = await pay(t, token);
      await paid(t, id);
      const got = await records(t, c.companyId);
      expect(got.jobs).toHaveLength(1);
      expect(got.jobs[0]!.instructions).toContain("confirm it with the customer before the visit");
      expect(got.payments).toMatchObject([{ status: "succeeded", amountCents: 3500 }]);
      expect(got.invoices).toMatchObject([{ status: "open", jobId: got.jobs[0]!._id, totals: { paidCents: 3500, balanceCents: 10500 } }]);
      const task = got.tasks.filter((x) => x.key?.startsWith("booking-address:"));
      expect(task).toHaveLength(1);
      expect(task[0]!.nextAction).toContain("cancel the visit and refund");
      const sent = await t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((m) => m.purpose === "booking_confirmation"));
      expect(sent!.body).toContain("Your invoice, with what is paid and what is left:\n{invoice}");
      // And the email that goes out carries a link that opens that very invoice, with the deposit on it.
      const claimed = await t.run(async (ctx) => bookingClaim(ctx, sent!));
      if ("problem" in claimed) throw new Error(claimed.problem);
      expect(claimed.body).not.toMatch(/\{\w+\}/);
      const link = claimed.body.match(/\/c\/pay\/(\S+)/)![1]!;
      expect((await t.run(async (ctx) => invoiceForToken(ctx, link)))?._id).toBe(got.invoices[0]!._id);
    });

    it("is refused, with nothing to pay, when its ZIP code is far beyond the distance", async () => {
      const { t, c } = await alphaOnStripe();
      await saveCoverage(c, { radii: [OFFICE] });
      map({ lat: "+34.0500", lng: "-118.2400" });
      const token = await startBooking(t, c);
      await toAccepted(t, c, token);
      await giveDetails(t, token);
      await soon(t);
      expect(await see(t, token)).toMatchObject({ outOfArea: true, schedule: null });
      expect(await refusal(pay(t, token))).toBeTruthy();
    });

    it("doesn't wait for a map service that never answers", async () => {
      const { t, c } = await alphaOnStripe();
      await saveCoverage(c, { radii: [OFFICE] });
      map("never answers");
      const token = await startBooking(t, c);
      await toAccepted(t, c, token);
      await giveDetails(t, token);
      vi.advanceTimersByTime(10_001);
      for (let i = 0; i < 500; i += 1) await Promise.resolve();
      expect(await see(t, token)).toMatchObject({ request: false, addressUnplaced: true, payment: { required: true } });
    });
  });

  it("records a payment whose notice from Stripe never came, though the customer closed the page", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    const id = await pay(t, token);
    stripe.settle(await intentOf(t, id), "succeeded");
    vi.advanceTimersByTime(21 * 60_000);
    await t.mutation(internal.financeStripe.reconcile, {});
    await soon(t);
    const got = await records(t, c.companyId);
    expect(got.payments).toMatchObject([{ status: "succeeded", amountCents: 3500 }]);
    expect(got.invoices).toMatchObject([{ totals: { paidCents: 3500, balanceCents: 10500 } }]);
    // Paid while their time was still theirs, or handed to a person: never lost.
    expect(["confirmed", "needs_attention"]).toContain(got.sessions[0]!.status);
  });

  it("never lets an empty or old list replace the saved ZIP codes", async () => {
    const { c } = await alpha();
    const hours = [{ weekday: 2, startMinute: 480, endMinute: 1020 }];
    const save = (args: object) => c.as.mutation(api.configure.saveAvailability, { companyId: c.companyId, hours, ...args });
    const listed = async () => (await c.as.query(api.coverage.view, { companyId: c.companyId })).serviceAreas;
    expect(await refusal(save({ serviceAreas: [] }))).toContain("were kept");
    expect(await refusal(save({ serviceAreas: ["02115"], areasWere: ["02108"] }))).toContain("changed somewhere else");
    expect(await refusal(save({ serviceAreas: ["2108"], areasWere: ["02108", "02109"] }))).toContain("type 02108");
    expect(await refusal(save({ serviceAreas: ["02110"], areasWere: ["02108", "02109"] }))).toContain("never serve");
    expect(await listed()).toEqual(["02108", "02109"]);
    await save({ serviceAreas: ["02108-1234", "02115"], areasWere: ["02109", "02108"] });
    expect(await listed()).toEqual(["02108", "02115"]);
    await save({ serviceAreas: [], areasWere: ["02108", "02115"], clearAreas: true });
    expect(await listed()).toEqual([]);
    expect((await c.as.query(api.bookingExperiences.rules, { companyId: c.companyId })).areaCounts).toEqual({ listed: 0, excluded: 1, radii: 0 });
  });
});

describe("what is due, and who takes it", () => {
  it("Stripe: 25% of $140 is $35 now and $105 later, on the company's own account, for one visit", async () => {
    const { t, c, accountId } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    expect(await see(t, token)).toMatchObject({ quote: { grandTotalCents: 14000, dueNowCents: 3500, balanceCents: 10500 }, payment: { provider: "stripe", required: true, belowMinimum: false } });
    const key = clientKey();
    const id = await pay(t, token, key);
    // Pressed twice: the same attempt.
    expect(await t.mutation(api.bookingSessions.startPayment, { token, clientKey: key })).toEqual({ paymentId: id });
    const intent = stripe.state.intents.get(await intentOf(t, id))!;
    expect(intent).toMatchObject({ account: accountId, amount: 3500 });
    expect(await t.query(api.bookingSessions.paymentAttempt, { token, paymentId: id })).toMatchObject({ accountId, amountCents: 3500, clientSecret: intent.client_secret, checkoutUrl: null });
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: id })).toEqual({ ok: true });
    await paid(t, id);
    // The webhook and the return page both report it again.
    await t.mutation(api.bookingSessions.paymentReturned, { token, paymentId: id });
    await soon(t);
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(1);
    expect(got.invoices).toMatchObject([{ jobId: got.jobs[0]!._id, totals: { totalCents: 14000, paidCents: 3500, balanceCents: 10500 } }]);
    expect(got.payments.filter((p) => p.status === "succeeded")).toHaveLength(1);
    expect(got.messages.filter((m) => m.purpose === "booking_confirmation")).toHaveLength(1);
    expect(got.messages.find((m) => m.purpose === "booking_confirmation")!.body).toContain("Paid: $35.00. Due later: $105.00.");
    expect(await see(t, token)).toMatchObject({ status: "confirmed", payment: { paidCents: 3500 } });
  });

  it("Square: a $40 deposit on the company's own location, a canceled return stays unpaid, a real payment books once", async () => {
    const { t, c } = await betaOnSquare();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    expect(await see(t, token)).toMatchObject({ quote: { dueNowCents: 4000, balanceCents: 10000 }, payment: { provider: "square" } });
    const id = await pay(t, token);
    const row = (await payment(t, id)).square!;
    expect(row).toMatchObject({ merchantId: "MERCHANT-BETA", locationId: "MERCHANT-BETA-LOC1" });
    expect(row.returnUrl).toBe(`https://link.selestial.test/b/beta-bright/home-cleaning?square=${id}`);
    expect(square.state.orders.get(row.orderId!)!.total).toBe(4000);
    expect((await t.query(api.bookingSessions.paymentAttempt, { token, paymentId: id }))!.checkoutUrl).toBe(row.checkoutUrl);
    // Back without paying: Square is asked, and nothing is recorded as paid.
    await t.mutation(api.bookingSessions.paymentReturned, { token, paymentId: id });
    await soon(t);
    expect(await see(t, token)).toMatchObject({ status: "active", payment: { state: "started", paidCents: 0 } });
    expect((await records(t, c.companyId)).jobs).toHaveLength(0);
    square.pay(row.orderId!);
    await t.mutation(api.bookingSessions.paymentReturned, { token, paymentId: id });
    await soon(t);
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(1);
    expect(got.invoices).toMatchObject([{ totals: { totalCents: 14000, paidCents: 4000, balanceCents: 10000 } }]);
    expect(stripe.state.intents.size).toBe(0);
    expect(await see(t, token)).toMatchObject({ status: "confirmed", payment: { state: "succeeded", paidCents: 4000 } });
  });

  it("Square: a mistyped email never stops the checkout, and a lost answer still finds the one it made", async () => {
    const { t, c } = await betaOnSquare();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token, { email: "dana@gmail.con" });
    await giveDetails(t, token);
    // Square refuses the email, then makes the checkout without it, and that answer is lost on the way back.
    let asked = 0;
    setSquareTransportForTests((async (input: string, init?: RequestInit) => {
      const answer = await square.fetch(input, init);
      if (init?.method === "POST" && input.endsWith("/payment-links") && (asked += 1) === 2) throw new TypeError("connection reset");
      return answer;
    }) as typeof fetch);
    const id = await pay(t, token);
    expect((await payment(t, id)).status).toBe("checking");
    expect(square.state.links.size).toBe(1);
    vi.advanceTimersByTime(31_000);
    await soon(t);
    const row = await payment(t, id);
    expect(row).toMatchObject({ status: "awaiting_customer", square: { linkId: [...square.state.links.keys()][0], checkoutUrl: expect.stringContaining("https://") } });
    expect(square.state.links.size).toBe(1);
    square.pay(row.square!.orderId!);
    await t.mutation(api.bookingSessions.paymentReturned, { token, paymentId: id });
    await soon(t);
    expect(await see(t, token)).toMatchObject({ payment: { paidCents: 4000 } });
  });

  it("asks for the new deposit when only it changed, and the old attempt can't be used for it", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    const old = await pay(t, token);
    const before = (await see(t, token)).quote!;
    await saveRules(c, { paymentPolicies: [{ ...QUARTER, percent: 50 }] });
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: old })).toMatchObject({ ok: false, why: expect.stringContaining("amount due today changed") });
    await soon(t);
    expect(stripe.state.intents.get(await intentOf(t, old))!.status).toBe("canceled");
    const view = await see(t, token);
    expect(view).toMatchObject({ states: { quote: "changed" }, quote: { grandTotalCents: 14000, dueNowCents: 7000 }, accepted: { dueNowCents: 3500 } });
    expect(await t.mutation(api.bookingSessions.startPayment, { token, clientKey: clientKey() })).toMatchObject({ refused: expect.stringContaining("accept") });
    // Accepting the terms of a page that still shows $35 is refused.
    expect(await t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: before.inputHash, grandTotalCents: 14000, dueNowCents: 3500 })).toMatchObject({ ok: false, why: expect.stringContaining("$70.00") });
    await accept(t, token);
    const next = await pay(t, token);
    expect(next).not.toBe(old);
    expect((await payment(t, next)).amountCents).toBe(7000);
    await paid(t, next);
    expect((await records(t, c.companyId)).invoices.filter((i) => i.status !== "void")).toMatchObject([{ totals: { paidCents: 7000, balanceCents: 7000 } }]);
  });

  it("keeps a paid booking as it was accepted when the deposit or the service changes afterwards", async () => {
    const { t, c } = await alphaOnStripe();
    await editForm(c, (def) => void (def.behavior.detailsTiming = "after_payment"));
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    const id = await pay(t, token);
    await paid(t, id);
    expect(await see(t, token)).toMatchObject({ status: "active", payment: { state: "succeeded", paidCents: 3500 }, states: { answers: "incomplete" } });
    await saveRules(c, { paymentPolicies: [{ ...QUARTER, percent: 90 }] });
    expect(await giveDetails(t, token)).toMatchObject({ complete: true });
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(1);
    expect(got.payments).toHaveLength(1);
    expect(await see(t, token)).toMatchObject({ status: "confirmed", quote: { dueNowCents: 3500, balanceCents: 10500 } });
  });

  it("full payment, invoice later and a request each say and do what they are", async () => {
    const { t, c } = await alphaOnStripe({ id: "full", label: "Full payment", kind: "full", balanceTerms: "" });
    const full = await startBooking(t, c, "02108", "full");
    await toAccepted(t, c, full, { email: "full@example.com" });
    await giveDetails(t, full);
    expect(await see(t, full)).toMatchObject({ quote: { dueNowCents: 14000, balanceCents: 0, policyWords: "Paid in full now" } });
    await paid(t, await pay(t, full));
    expect(await see(t, full)).toMatchObject({ status: "confirmed", payment: { paidCents: 14000 } });

    await choosePolicy(c, null);
    const later = await startBooking(t, c, "02108", "later");
    await toAccepted(t, c, later, { email: "later@example.com" });
    await giveDetails(t, later);
    expect(await see(t, later)).toMatchObject({ payment: { required: false }, quote: { dueNowCents: 0 } });
    expect(await refusal(pay(t, later))).toContain("Nothing needs to be paid now");
    expect(await t.mutation(api.bookingSessions.confirm, { token: later })).toMatchObject({ ok: true });

    await choosePolicy(c, QUARTER);
    await saveRules(c, { scheduling: { mode: "request", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 } });
    const asks = await startBooking(t, c, "02108", "asks");
    await toAccepted(t, c, asks, { email: "asks@example.com" });
    await giveDetails(t, asks);
    expect(await see(t, asks)).toMatchObject({ request: true, payment: { required: false }, requestWords: expect.stringContaining("preferred time") });
    expect(await refusal(pay(t, asks))).toContain("sent as a request");
    await t.mutation(api.bookingSessions.sendRequest, { token: asks });
    expect(await see(t, asks)).toMatchObject({ status: "requested" });
    expect((await records(t, c.companyId)).jobs).toHaveLength(2);
    const items = (await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId })).items.map((i) => i.message).join(" ");
    expect(items).toContain("Preferred times are requests and skip payment");
  });

  it("asks for the address before any money when the terms depend on the state, and takes none where no terms are approved", async () => {
    const { t, c } = await alphaOnStripe();
    await editForm(c, (def) => { def.behavior.detailsTiming = "after_payment"; });
    // Launch writes one agreement for each service and state. Here, New Hampshire has one and Massachusetts doesn't.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("bookingExperienceVersions").collect()) await ctx.db.patch(row._id, { definition: { ...row.definition, behavior: { ...row.definition.behavior, serviceAgreements: [{ serviceKey: c.serviceKey, state: "NH", agreementId: "terms-nh" }] } } });
    });
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    const before = await see(t, token);
    expect(before.steps.indexOf("details")).toBeLessThan(before.steps.indexOf("checkout"));
    expect(before.states.agreement).toBe("pending");
    expect(await refusal(pay(t, token))).toMatch(/sign the agreement/);
    await giveDetails(t, token);
    expect(await see(t, token)).toMatchObject({ request: true, requestWords: expect.stringMatching(/confirms the terms/), payment: { required: false } });
    expect(await refusal(pay(t, token))).toMatch(/request/);
    const got = await records(t, c.companyId);
    expect([got.invoices.length, got.payments.length, got.jobs.length]).toEqual([0, 0, 0]);
  });

  it("stops checkout, without switching provider or terms, when the provider or the policy is missing", async () => {
    const { t, c } = await betaOnSquare();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    // A live form's policy can't be removed from under it.
    expect(await refusal(saveRules(c, { paymentPolicies: [] }))).toContain('Customers pay with "Deposit" on your published form');
    // Square's access ends. Stripe is not offered instead.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("squareConnections").first())!;
      await ctx.db.patch(row._id, { status: "needs_reconnect" } as never);
    });
    expect(await see(t, token)).toMatchObject({ payment: { required: true, provider: "square", canPayByCard: false }, quote: { dueNowCents: 4000 } });
    expect(await refusal(pay(t, token))).toContain("can't take card payments right now");
    expect(await c.as.query(api.bookingExperiences.rules, { companyId: c.companyId })).toMatchObject({ paymentProvider: "square", paymentReady: false });
    expect(await refusal(publishForm(c))).toContain("Square aren't ready");
    // A policy lost some other way (an older record) stops the booking. It never becomes "invoice later".
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("bookingSettings").first())!;
      await ctx.db.patch(row._id, { paymentPolicies: [] });
    });
    expect(await see(t, token)).toMatchObject({ eligible: { ok: false, why: expect.stringContaining("payment terms") } });
    expect(await t.mutation(api.bookingSessions.confirm, { token }).catch(() => ({ ok: false }))).toMatchObject({ ok: false });
    expect((await records(t, c.companyId)).jobs).toHaveLength(0);
  });

  it("says what a policy in the draft, on the published form and in open bookings each is", async () => {
    const { t, c } = await alphaOnStripe();
    await startBooking(t, c);
    const HALF = { ...QUARTER, id: "half", label: "Half", percent: 50 };
    await saveRules(c, { paymentPolicies: [QUARTER, HALF] });
    await editForm(c, (def) => void (def.behavior.paymentPolicyId = "half"), false);
    const form = async () => (await c.as.query(api.bookingExperiences.rules, { companyId: c.companyId })).forms[0]!;
    expect(await form()).toMatchObject({ policyId: "half", livePolicyId: "quarter", draftDiffers: true, underWay: 1, onOlderVersions: 0 });
    await publishForm(c);
    expect(await form()).toMatchObject({ policyId: "half", livePolicyId: "half", draftDiffers: false, underWay: 1, onOlderVersions: 1 });
    expect(await c.as.query(api.bookingExperiences.rules, { companyId: c.companyId })).toMatchObject({ paymentProvider: "stripe", paymentReady: true, paymentTestMode: true, hasTimes: true });
  });

  it("refuses an amount below what the provider takes, before the customer tries, and caps a deposit at the total", async () => {
    const { t, c } = await betaOnSquare({ id: "one", label: "Tiny", kind: "deposit_percent", percent: 1, balanceTerms: "Later" });
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    expect(await see(t, token)).toMatchObject({ quote: { dueNowCents: 140 }, payment: { belowMinimum: false } });
    await saveRules(c, { paymentPolicies: [{ id: "one", label: "Tiny", kind: "deposit_fixed", cents: 60, balanceTerms: "Later" }] });
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: "dana@example.com", phone: "6175550199", textOk: false });
    await accept(t, token);
    expect(await see(t, token)).toMatchObject({ payment: { belowMinimum: true }, quote: { dueNowCents: 60 } });
    expect(await refusal(pay(t, token))).toContain("amount this small");
    await saveRules(c, { paymentPolicies: [{ id: "one", label: "Big", kind: "deposit_fixed", cents: 90000, balanceTerms: "Later" }] });
    await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2 });
    expect(await see(t, token)).toMatchObject({ quote: { dueNowCents: 14000, balanceCents: 0 } });
  });
});

describe("lost, late and repeated answers", () => {
  it("asks again for a checkout that was never made, under the same request", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    const started = (await t.mutation(api.bookingSessions.startPayment, { token, clientKey: clientKey() })) as { paymentId: Id<"payments"> };
    // The job that asks Stripe is lost.
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) if (job.name.includes("createIntent") && job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    });
    await soon(t);
    expect(await t.query(api.bookingSessions.paymentAttempt, { token, paymentId: started.paymentId })).toMatchObject({ preparing: true });
    vi.setSystemTime(NOW + 20_000);
    await t.mutation(api.bookingSessions.paymentReturned, { token, paymentId: started.paymentId });
    await soon(t);
    expect(await t.query(api.bookingSessions.paymentAttempt, { token, paymentId: started.paymentId })).toMatchObject({ preparing: false, clientSecret: expect.any(String) });
    expect(stripe.state.intents.size).toBe(1);
  });

  it("keeps one payable checkout across two tabs, and closes the other when one is paid", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    const first = await pay(t, token);
    const second = await pay(t, token);
    expect(stripe.state.intents.get(await intentOf(t, first))!.status).toBe("canceled");
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: first })).toMatchObject({ ok: false });
    await paid(t, second);
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(1);
    expect(got.payments.filter((p) => p.status === "succeeded")).toHaveLength(1);
    expect(got.invoices.filter((i) => i.status !== "void")).toHaveLength(1);
    expect(await t.mutation(api.bookingSessions.startPayment, { token, clientKey: clientKey() }).catch(() => ({ refused: "closed" }))).toHaveProperty("refused");
  });

  it("when an old tab's card went through first, closes the newer checkout so the deposit is taken once", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    const first = await pay(t, token);
    // The bank accepted the first tab's card in the same moment the second tab started over.
    stripe.settle(await intentOf(t, first), "succeeded");
    const second = await pay(t, token);
    await soon(t);
    const got = await records(t, c.companyId);
    expect(got.payments.filter((p) => p.status === "succeeded").map((p) => p._id)).toEqual([first]);
    expect(stripe.state.intents.get(await intentOf(t, second))!.status).toBe("canceled");
    expect(got.jobs).toHaveLength(1);
    expect(got.invoices).toMatchObject([{ totals: { paidCents: 3500 } }]);
  });

  it("holds one time for a customer who changes their mind thirty times", async () => {
    const { t, c } = await alpha();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    const { schedule } = await see(t, token);
    const slots = (await t.query(api.bookingSessions.slots, { token, date: schedule!.date }))!.filter((s) => s.available).slice(0, 2);
    for (let i = 0; i < 30; i += 1) expect(await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slots[i % 2]!.startsAt }), `change ${i + 1}`).toMatchObject({ ok: true });
    expect((await t.run((ctx) => ctx.db.query("bookingHolds").collect())).filter((h) => h.status === "held")).toHaveLength(1);
  });

  it("keeps a time for someone on their way to pay, but not for as long as they keep asking", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    const id = await pay(t, token);
    const allowed = async () => {
      const answer = await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: id });
      return "ok" in answer && answer.ok;
    };
    let at = NOW;
    while (at < NOW + 4 * 60 * MINUTE && (await allowed())) vi.setSystemTime((at += 10 * MINUTE));
    expect(at - NOW).toBeGreaterThan(60 * MINUTE);
    expect(at - NOW).toBeLessThanOrEqual(130 * MINUTE);
  });

  it("closes a declined card's form when the booking changes, so it can't be paid for the old choice", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    const id = await pay(t, token);
    stripe.settle(await intentOf(t, id), "declined");
    await t.action(internal.financeStripe.syncPayment, { paymentId: id });
    await soon(t);
    expect((await see(t, token)).payment.state).toMatch(/failed|started/);
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [{ id: "oven", quantity: 2 }], answers: {} });
    await soon(t);
    expect(stripe.state.intents.get(await intentOf(t, id))!.status).toBe("canceled");
    expect((await records(t, c.companyId)).invoices).toMatchObject([{ status: "void" }]);
  });

  it("opens one recovery task when the money arrives after the time was taken, and books nothing", async () => {
    const { t, c } = await alphaOnStripe(QUARTER, { cleaners: 1 });
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    const id = await pay(t, token);
    const session = (await records(t, c.companyId)).sessions[0]!;
    // The hold ends, and somebody else takes the only cleaner for that time.
    await t.run(async (ctx) => ctx.db.patch(session.schedule!.holdId!, { status: "expired", expiresAt: NOW - 1 }));
    const other = await startBooking(t, c, "02108", "other");
    await choosePolicy(c, null);
    const rival = await startBooking(t, c, "02108", "rival");
    void other;
    await toAccepted(t, c, rival, { email: "rival@example.com" });
    await giveDetails(t, rival, { ...ADDRESS, line1: "99 Other St" });
    expect(await t.mutation(api.bookingSessions.confirm, { token: rival })).toMatchObject({ ok: true });
    await paid(t, id);
    await paid(t, id);
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(1);
    expect(got.payments.filter((p) => p.status === "succeeded")).toHaveLength(1);
    expect(got.tasks.filter((x) => x.key === `booking-recovery:${session._id}`)).toHaveLength(1);
    expect(await see(t, token)).toMatchObject({ status: "needs_attention" });
  });

  it("holds a paid customer's time while they add their details, and tells the office once if they don't", async () => {
    const { t, c } = await alphaOnStripe();
    await editForm(c, (def) => void (def.behavior.detailsTiming = "after_payment"));
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    expect((await see(t, token)).steps).toEqual(["location", "size", "service", "checkout", "details", "confirmation"]);
    const id = await pay(t, token);
    await paid(t, id);
    const session = (await records(t, c.companyId)).sessions[0]!;
    expect((await records(t, c.companyId)).jobs).toHaveLength(0);
    vi.setSystemTime(NOW + 3 * 60 * MINUTE);
    await t.mutation(internal.bookingOps.sweep, {});
    expect(await see(t, token)).toMatchObject({ states: { capacity: "held" } });
    await t.mutation(internal.bookingOps.paidWithoutDetails, { sessionId: session._id });
    await t.mutation(internal.bookingOps.paidWithoutDetails, { sessionId: session._id });
    const waiting = (await records(t, c.companyId)).tasks.filter((x) => x.key === `booking-details:${session._id}`);
    expect(waiting).toMatchObject([{ status: "open", title: expect.stringContaining("missing its details") }]);
    // Never asked to pay again.
    expect(await t.mutation(api.bookingSessions.startPayment, { token, clientKey: clientKey() })).toMatchObject({ refused: expect.stringContaining("received") });
    await giveDetails(t, token);
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(1);
    expect(got.tasks.find((x) => x.key === `booking-details:${session._id}`)!.status).toBe("done");
  });

  it("lets go of ended holds at every other company when one company's booking can't be worked out again", async () => {
    const t = start();
    const [a, b] = [await bookingCompany(t, ALPHA), await bookingCompany(t, BETA)];
    for (const c of [a, b]) await toAccepted(t, c, await startBooking(t, c), { email: `${c.handle}@example.com` });
    const holds = async (companyId: Id<"companies">) => (await t.run((ctx) => ctx.db.query("bookingHolds").collect())).filter((hold) => hold.companyId === companyId).map((hold) => hold.status);
    expect([await holds(a.companyId), await holds(b.companyId)]).toEqual([["held"], ["held"]]);
    await t.run((ctx) => ctx.db.delete(a.companyId));
    vi.setSystemTime(NOW + 3 * 60 * MINUTE);
    await t.mutation(internal.bookingOps.sweep, {});
    expect([await holds(a.companyId), await holds(b.companyId)]).toEqual([["held"], ["expired"]]);
  });

  it("never chases a customer who left without paying, and closes that invoice", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    const id = await pay(t, token);
    const invoice = (await records(t, c.companyId)).invoices[0]!;
    vi.setSystemTime(invoice.dueAt! + 2 * DAY);
    expect(await t.mutation(internal.financeMessages.sweep, {})).toMatchObject({ prepared: 0 });
    await t.action(internal.financeStripe.cancelStarted, { paymentId: id });
    await soon(t);
    await t.mutation(internal.bookingOps.sweep, {});
    vi.setSystemTime(Date.now() + 8 * DAY);
    await t.mutation(internal.bookingOps.sweep, {});
    const got = await records(t, c.companyId);
    expect(got.sessions[0]!.status).toMatch(/abandoned|expired/);
    expect(got.invoices).toMatchObject([{ status: "void", voided: { reason: expect.stringContaining("left before paying") } }]);
  });

  it("shows money that arrives for a booking already closed to a person", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    const id = await pay(t, token);
    const session = (await records(t, c.companyId)).sessions[0]!;
    await t.run(async (ctx) => ctx.db.patch(session._id, { status: "abandoned" }));
    await paid(t, id);
    const got = await records(t, c.companyId);
    expect(got.sessions[0]).toMatchObject({ status: "needs_attention", paymentState: "succeeded" });
    expect(got.tasks.filter((x) => x.key === `booking-recovery:${session._id}`)).toHaveLength(1);
  });
});

describe("what the customer is told they are buying", () => {
  it("lists all fourteen tasks, two ovens and the exclusion the same way before paying, after, on the visit and the invoice", async () => {
    const { t, c } = await alphaOnStripe();
    const token = await startBooking(t, c);
    await toAccepted(t, c, token, { addOns: [{ id: "oven", quantity: 2 }] });
    await giveDetails(t, token);
    const before = await see(t, token);
    expect(before.summary).toMatchObject({
      name: "Standard clean",
      itemCount: 14,
      sections: [{ title: "Kitchen", items: expect.arrayContaining(["Empty the trash"]) }, { title: "Bathrooms" }, { title: "Bedrooms" }, { title: "Living areas", items: ["Dust shelves", "Mop hard floors"] }],
      excluded: ["Exterior windows"],
      extras: [{ label: "Inside the oven", quantity: 2, included: false }],
      frequency: null,
      property: [{ label: "Bedrooms", value: "2" }, { label: "Bathrooms", value: "1" }],
    });
    expect(before.quote).toMatchObject({ grandTotalCents: 19000, dueNowCents: 4750, balanceCents: 14250 });
    await paid(t, await pay(t, token));
    // Services publishes something else later. This booking doesn't change.
    await t.run(async (ctx) => {
      const service = (await ctx.db.query("services").collect()).find((s) => s.companyId === c.companyId)!;
      const old = (await ctx.db.query("serviceVersions").collect()).find((v) => v.serviceId === service._id)!;
      const { _id, _creationTime, ...rest } = old;
      void _creationTime;
      const next = await ctx.db.insert("serviceVersions", { ...rest, version: old.version + 1, spec: { ...cleanSpec({ name: "Quick tidy" }), included: [] } });
      const patch = Object.fromEntries(Object.entries(service).filter(([, value]) => value === _id).map(([field]) => [field, next]));
      await ctx.db.patch(service._id, { ...patch, publishedVersion: old.version + 1 } as never);
    });
    const after = await see(t, token);
    expect(after).toMatchObject({ status: "confirmed", summary: before.summary, quote: { grandTotalCents: 19000 } });
    const got = await records(t, c.companyId);
    for (const [section, label] of TASKS) expect(got.jobs[0]!.scope).toContain(`- ${section}: ${label}`);
    expect(got.jobs[0]!.scope).toContain("Extras booked: Inside the oven × 2.");
    expect(got.jobs[0]!.scope).toContain("Not included: Exterior windows.");
    expect(got.invoices[0]!.lines.map((l) => l.description).join(" | ")).toMatch(/Standard clean.*Inside the oven \(2 × \$25\.00 per oven\)/);
    expect(got.invoices[0]!.totals.totalCents).toBe(19000);
    // How to get in is for the crew: never on the customer's page, the invoice or the message.
    for (const shared of [after, got.invoices[0], got.messages]) expect(JSON.stringify(shared)).not.toContain("4471");
    expect(got.jobs[0]!.instructions).toContain("4471");
  });

  it("never cuts a long scope on the visit", async () => {
    const included = Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, label: `Clean and wipe down area number ${i + 1} carefully from top to bottom`, section: `Room ${1 + (i % 6)}`, requiresPhoto: false }));
    const { t, c } = await alpha({ spec: cleanSpec({ included }) } as never);
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.confirm, { token });
    const { jobs } = await records(t, c.companyId);
    for (const item of included) expect(jobs[0]!.scope).toContain(item.label);
  });

  it("keeps each company's pages, prices and answers to itself", async () => {
    const t = start();
    const a = await bookingCompany(t, ALPHA);
    const b = await bookingCompany(t, BETA);
    const page = async (c: BookingCompany) => JSON.stringify(await t.query(api.bookingPublic.page, { handle: c.handle, slug: c.slug }));
    expect(await page(a)).toContain("Alpha Cleaning");
    expect(await page(a)).not.toMatch(/Beta|Holdings/);
    expect(await page(b)).toContain("Beta Bright");
    expect(await page(b)).not.toMatch(/Alpha|Holdings/);
    // An attempt of one company's booking is nothing to the other's.
    const mine = await startBooking(t, a);
    const theirs = await startBooking(t, b);
    expect((await see(t, mine)).company.name).toBe("Alpha Cleaning");
    expect((await see(t, theirs)).company.name).toBe("Beta Bright");
    // Unpublishing closes the public page at once.
    await a.as.mutation(api.bookingExperiences.unpublish, { companyId: a.companyId, experienceId: a.experienceId });
    expect(await t.query(api.bookingPublic.page, { handle: a.handle, slug: a.slug })).toBeNull();
  });
});

describe("a test booking from the builder", () => {
  it("shows the payment step, makes no invoice, visit or message, and moves no money", async () => {
    const { t, c } = await alphaOnStripe();
    const { token } = await c.as.mutation(api.bookingExperiences.startTest, { companyId: c.companyId, experienceId: c.experienceId });
    await t.mutation(api.bookingSessions.setLocation, { token, postalCode: "02111" });
    expect(await see(t, token)).toMatchObject({ outOfArea: true, test: true });
    await t.mutation(api.bookingSessions.setLocation, { token, postalCode: "02108" });
    await toAccepted(t, c, token);
    await giveDetails(t, token);
    expect(await refusal(t.mutation(api.bookingSessions.startPayment, { token, clientKey: clientKey() }))).toContain("never takes a real payment");
    expect(await t.mutation(api.bookingSessions.simulatePayment, { token })).toMatchObject({ ok: true });
    expect(await see(t, token)).toMatchObject({ status: "confirmed", payment: { state: "simulated" } });
    const got = await records(t, c.companyId);
    expect([got.jobs, got.invoices, got.payments, got.messages.filter((m) => m.bookingSessionId || m.customerId), got.tasks].map((rows) => rows.length)).toEqual([0, 0, 0, 0, 0]);
    expect(stripe.state.intents.size).toBe(0);
  });
});

describe("before publishing", () => {
  it("warns about ZIP codes and skills no cleaner covers, where every day would look full", async () => {
    const { t, c } = await alpha({ areas: ["02108"] });
    const messages = async () => (await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId })).items.map((i) => i.message).join(" ");
    expect(await messages()).toContain("No ready cleaner with working hours covers 02109");
    void t;
  });
});
