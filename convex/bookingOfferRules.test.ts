/**
 * @vitest-environment edge-runtime
 *
 * What an Owner can set for each offer on one form (docs/booking/00-architecture.md, section 11): its own payment rule, a
 * focused clean priced by the spaces chosen, a same-day visit, and the ways in. The amounts are the brief's fixtures.
 * Stripe is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, BOOKING_ENV, choosePolicy, connectStripe, editForm, giveDetails, pickTime, PUBLIC_SECRET, publishForm, records, saveRules, see, startBooking } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, refusal, type T } from "../tests/harness";
import { flatSpec, HALF, offerToo, shopWith, toCalendar, ENDING } from "../tests/offerHarness";
import { PAY_LATER } from "../tests/payLater";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { dayStartOf } from "./lib/booking/capacity";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import type { Spec } from "./lib/services/spec";
import { atLocalMinute } from "./lib/time";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const soon = async (t: T) => {
  for (let i = 0; i < 6; i += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
};
let stripe = fakeStripe();
let keys = 0;
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries(BOOKING_ENV)) vi.stubEnv(name, value);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setStripeTransportForTests(null);
});

const FULL = { id: "full", label: "Paid when booking", kind: "full" as const, balanceTerms: "" };
async function shop(spec: Spec = flatSpec(), options: Parameters<typeof shopWith>[1] = {}) {
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  const { t, c } = await shopWith(spec, options);
  await connectStripe(c, stripe, () => settle(t));
  await saveRules(c, { paymentPolicies: [HALF, FULL, PAY_LATER] });
  await choosePolicy(c, HALF);
  return { t, c };
}
type Shop = Awaited<ReturnType<typeof shop>>;
async function startPay(t: T, token: string): Promise<Id<"payments">> {
  const result = await t.mutation(api.bookingSessions.startPayment, { token, clientKey: `client-key-${(keys += 1)}-0000` });
  if (!("paymentId" in result)) throw new Error(result.refused);
  await soon(t);
  return result.paymentId;
}
async function paid(t: T, paymentId: Id<"payments">) {
  const row = (await t.run((ctx) => ctx.db.get(paymentId)))!;
  stripe.settle(row.stripe!.paymentIntentId!, "succeeded");
  await t.action(internal.financeStripe.syncPayment, { paymentId });
  await soon(t);
}
const checklist = async ({ c }: Shop) => (await c.as.query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId })).items;

describe("each service's own payment rule", () => {
  /** A $240 whole home at the form's 50%, and a $95 focused clean paid in full, on one form. */
  async function two() {
    const s = await shop(flatSpec({ name: "Whole home", pricing: { method: "fixed", amountCents: 24000, laborMinutes: 180 } }));
    const focused = await offerToo(s.c, flatSpec({ name: "Kitchen only", pricing: { method: "fixed", amountCents: 9500, laborMinutes: 60 } }));
    const own = (id: string | undefined, publish = true) =>
      editForm(s.c, (def) => {
        const card = def.services.offered.find((o) => o.serviceKey === focused)!;
        if (id === undefined) delete card.paymentPolicyId;
        else card.paymentPolicyId = id;
      }, publish);
    return { ...s, focused, own };
  }

  it("asks $95 today for the focused clean and $120 for the whole home, on the card, the invoice and the charge", async () => {
    const { t, c, focused, own } = await two();
    await own("full");
    for (const [serviceKey, total, now, who] of [[focused, 9500, 9500, "focused"], [c.serviceKey, 24000, 12000, "whole"]] as const) {
      const token = await toCalendar(t, c, { serviceKey, visitor: who, email: `${who}@example.com` });
      const before = (await see(t, token)).offers;
      expect(before.find((o) => o.serviceKey === focused)!.outcomeFor).toMatchObject({ dueNowCents: 9500, laterCents: 0, badge: "Paid when booking" });
      expect(before.find((o) => o.serviceKey === c.serviceKey)!.outcomeFor).toMatchObject({ dueNowCents: 12000, laterCents: 12000 });
      await pickTime(t, token);
      await accept(t, token);
      await giveDetails(t, token);
      await paid(t, await startPay(t, token));
      expect(await see(t, token)).toMatchObject({ status: "confirmed", quote: { grandTotalCents: total, dueNowCents: now }, payment: { paidCents: now } });
    }
    expect((await records(t, c.companyId)).invoices.map((i) => [i.totals.totalCents, i.totals.paidCents]).sort()).toEqual([[24000, 12000], [9500, 9500]]);
  });

  it("lets one service be paid after the visit where the Owner allows it, and goes back to the form's deposit", async () => {
    const { t, c, focused, own } = await two();
    const due = async (visitor: string) => {
      const token = await toCalendar(t, c, { serviceKey: focused, visitor, email: `${visitor}@example.com` });
      await pickTime(t, token);
      return (await see(t, token)).outcome;
    };
    await own(PAY_LATER.id);
    expect(await due("nothing")).toMatchObject({ kind: "book", dueNowCents: 0 });
    expect(await checklist({ t, c })).toContainEqual(expect.objectContaining({ field: `service:${focused}`, message: 'Pay after the visit is on for "Kitchen only": customers book without paying anything.' }));
    await own(undefined);
    expect(await due("inherits")).toMatchObject({ kind: "book_and_pay", dueNowCents: 4750 });
  });

  it("stops publishing, booking and removing a rule that a service names, and says which card", async () => {
    const { t, c, focused, own } = await two();
    await own("full");
    expect(await refusal(saveRules(c, { paymentPolicies: [HALF, PAY_LATER] }))).toContain('Customers pay with "Paid when booking" on your published form');
    // Lost some other way: that service stops, and the other one keeps booking.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("bookingSettings").first())!;
      await ctx.db.patch(row._id, { paymentPolicies: [HALF] });
    });
    const token = await toCalendar(t, c);
    expect((await see(t, token)).offers.find((o) => o.serviceKey === focused)!.outcomeFor).toMatchObject({ kind: "unavailable", dueNowCents: 0 });
    expect(await refusal(t.mutation(api.bookingSessions.selectService, { token, serviceKey: focused, addOns: [], answers: {} }))).toContain("payment terms for this service are unavailable");
    await pickTime(t, token);
    expect((await see(t, token)).outcome).toMatchObject({ kind: "book_and_pay", dueNowCents: 12000 });
    expect((await checklist({ t, c })).filter((i) => i.severity === "blocker")).toMatchObject([{ field: `service:${focused}`, message: expect.stringContaining('"Kitchen only"') }]);
    expect(await refusal(publishForm(c))).toContain("Kitchen only");
  });

  it("needs card payments only for a rule somebody uses, and never lets a request take one", async () => {
    const { t, c } = await shopWith(flatSpec());
    await saveRules(c, { paymentPolicies: [FULL, PAY_LATER] });
    await editForm(c, (def) => { def.behavior.paymentPolicyId = PAY_LATER.id; def.services.offered[0]!.paymentPolicyId = "full"; }, false);
    expect(await refusal(publishForm(c))).toContain("aren't ready in Revenue");
    await editForm(c, (def) => { def.behavior.mode = "estimate_request"; def.behavior.paymentPolicyId = null; });
    const token = await toCalendar(t, c);
    expect((await see(t, token)).outcome).toMatchObject({ kind: "request", dueNowCents: 0 });
  });
});

describe("a focused clean", () => {
  const TASKS = [["Kitchen", "Wipe counters"], ["Kitchen", "Clean the sink"], ["Bathrooms", "Scrub the shower"], ["Bedrooms", "Make beds"], ["Bedrooms", "Vacuum floors"], ["Everywhere", "Empty the trash"]] as const;
  const base = flatSpec();
  /** The brief's fixture: a $60 kitchen, $25 bedrooms, 20% more when it needs work, $140 at least. */
  const focusedSpec = (minimumCents: number | null): Spec =>
    flatSpec({
      name: "Focused clean",
      included: TASKS.map(([section, label], i) => ({ id: `f${i}`, label, section, requiresPhoto: false })),
      pricing: {
        method: "spaces",
        spaces: [
          { id: "kitchen", label: "Kitchen", unitCents: 6000, laborMinutes: 60, maxQuantity: 1, section: "Kitchen", conditionApplies: true },
          { id: "bathroom", label: "Bathroom", unitCents: 4000, laborMinutes: 40, maxQuantity: 4, section: "Bathrooms", conditionApplies: true },
          { id: "bedroom", label: "Bedroom", unitCents: 2500, laborMinutes: 30, maxQuantity: 6, section: "Bedrooms", conditionApplies: true },
        ],
      },
      modifiers: { ...base.modifiers, minimumCents, condition: { enabled: true, levels: [{ id: "kept", label: "Kept up", pricePercent: 0, timePercent: 0, requiresWalkthrough: false }, { id: "work", label: "Needs extra work", pricePercent: 20, timePercent: 50, requiresWalkthrough: false }] } },
    });
  const KITCHEN_TWO_BEDS = [{ id: "kitchen", quantity: 1 }, { id: "bedroom", quantity: 2 }];
  const pick = (t: T, token: string, serviceKey: string, patch: { spaces?: { id: string; quantity: number }[]; condition?: string } = {}) => t.mutation(api.bookingSessions.selectService, { token, serviceKey, addOns: [], answers: {}, ...patch });

  it("is $110 for a kitchen and two bedrooms, $132 when it needs work, and never less than the minimum", async () => {
    const { t, c } = await shop();
    const plain = await offerToo(c, focusedSpec(null));
    const floor = await offerToo(c, focusedSpec(14000));
    const token = await toCalendar(t, c);
    const price = async () => (await see(t, token)).quote!;
    await pick(t, token, plain, { spaces: KITCHEN_TWO_BEDS });
    expect(await price()).toMatchObject({ outcome: "firm", grandTotalCents: 11000, elapsedMinutes: 120, lines: [{ label: "Kitchen", detail: "1 × $60.00", amountCents: 6000 }, { label: "Bedroom", detail: "2 × $25.00", amountCents: 5000 }] });
    await pick(t, token, plain, { spaces: KITCHEN_TWO_BEDS, condition: "work" });
    expect(await price()).toMatchObject({ grandTotalCents: 13200, elapsedMinutes: 180 });
    await pick(t, token, floor, { spaces: KITCHEN_TWO_BEDS, condition: "work" });
    expect(await price()).toMatchObject({ grandTotalCents: 14000 });
    expect((await price()).lines.at(-1)).toMatchObject({ kind: "minimum", amountCents: 800 });
  });

  it("needs a space before it has a price, and refuses more than it sells", async () => {
    const { t, c } = await shop();
    const key = await offerToo(c, focusedSpec(null));
    const token = await toCalendar(t, c);
    expect(await pick(t, token, key)).toMatchObject({ outcome: "incomplete", needs: ["spaces"] });
    expect((await see(t, token)).offers.find((o) => o.serviceKey === key)).toMatchObject({ needs: ["spaces"], outcomeFor: { kind: "needs_info", dueNowCents: 0 }, spaces: [{ label: "Kitchen", priceCents: 6000, max: 1 }, { max: 4 }, { max: 6 }] });
    expect(await refusal(pick(t, token, key, { spaces: [{ id: "kitchen", quantity: 2 }] }))).toContain("Choose up to 1");
    expect(await refusal(pick(t, token, key, { spaces: [{ id: "garage", quantity: 1 }] }))).toContain("Choose from the spaces shown");
  });

  it("keeps the spaces when another service is looked at and never charges that one for them", async () => {
    const { t, c } = await shop();
    const key = await offerToo(c, focusedSpec(null));
    const token = await toCalendar(t, c);
    await pick(t, token, key, { spaces: KITCHEN_TWO_BEDS });
    await pick(t, token, c.serviceKey);
    expect(await see(t, token)).toMatchObject({ quote: { serviceKey: c.serviceKey, grandTotalCents: 20000 }, summary: { name: "Flat clean" } });
    await pick(t, token, key);
    expect(await see(t, token)).toMatchObject({ quote: { serviceKey: key, grandTotalCents: 11000 }, selection: { spaces: KITCHEN_TWO_BEDS } });
  });

  it("books only the rooms chosen: the same scope, quantities and time on the review, the invoice and the crew's visit", async () => {
    const { t, c } = await shop();
    const key = await offerToo(c, focusedSpec(null));
    const token = await toCalendar(t, c);
    await pick(t, token, key, { spaces: KITCHEN_TWO_BEDS, condition: "work" });
    await pickTime(t, token);
    await accept(t, token);
    await giveDetails(t, token);
    expect((await see(t, token)).summary).toMatchObject({ itemCount: 5, property: [{ label: "Spaces", value: "Kitchen, Bedroom × 2" }, { label: "Condition", value: "Needs extra work" }], sections: [{ title: "Kitchen" }, { title: "Bedrooms × 2" }, { title: "Everywhere" }] });
    await paid(t, await startPay(t, token));
    const got = await records(t, c.companyId);
    const job = got.jobs[0]!;
    expect(job).toMatchObject({ priceCents: 13200, endsAt: job.startsAt + 180 * 60_000 });
    expect(job.scope).toContain("Bedrooms × 2: Make beds");
    expect(job.scope).not.toContain("shower");
    expect(got.invoices[0]!.lines.map((l) => l.description)).toEqual(["Focused clean: Kitchen (1 × $60.00)", "Focused clean: Bedroom (2 × $25.00)", "Condition: Needs extra work"]);
    const items = await t.run(async (ctx) => (await ctx.db.query("checklistItems").collect()).filter((row) => row.jobId === job._id).map((row) => row.label));
    expect(items.length).toBeGreaterThan(0);
    expect(items).not.toContain("Scrub the shower");
  });

  it("can be booked for a home too large to price whole", async () => {
    const { t, c } = await shop(flatSpec({ name: "Whole home", pricing: { method: "size_bands", unit: "sq_ft", bands: [{ from: 0, to: 3000, amountCents: 20000, laborMinutes: 120 }] } }));
    const key = await offerToo(c, focusedSpec(null));
    const token = await toCalendar(t, c);
    await t.mutation(api.bookingSessions.setHome, { token, sizeKey: "area-3000-custom" });
    const offers = (await see(t, token)).offers;
    expect(offers.find((o) => o.serviceKey === c.serviceKey)!.outcomeFor).toMatchObject({ kind: "request", reason: "size" });
    await pick(t, token, key, { spaces: KITCHEN_TWO_BEDS });
    expect((await see(t, token)).outcome).toMatchObject({ kind: "book_and_pay", dueNowCents: 5500 });
  });
});

describe("what a card may claim", () => {
  const base = flatSpec();
  const promo = (approved: boolean): Spec => flatSpec({ modifiers: { ...base.modifiers, promotions: [{ id: "spring", label: "Spring offer", discount: { kind: "percent", value: 10 }, startsOn: null, endsOn: null, approved }] } });
  it("shows a saving only when an approved offer really took it off this price", async () => {
    const { t, c } = await shop(promo(true));
    await editForm(c, (def) => { def.behavior.promotionId = "spring"; });
    const token = await toCalendar(t, c);
    expect((await see(t, token)).offers[0]).toMatchObject({ grandTotalCents: 18000, savings: { cents: 2000, wasCents: 20000, label: "Spring offer" } });
    const without = await shop(promo(true));
    expect((await see(without.t, await toCalendar(without.t, without.c))).offers[0]).toMatchObject({ grandTotalCents: 20000, savings: null });
  });
});

describe("a visit for today", () => {
  const base = flatSpec();
  const rushSpec = (patch: Partial<Spec> = {}): Spec => flatSpec({ modifiers: { ...base.modifiers, rush: { enabled: true, adjustment: { kind: "fixed", value: 5000 } } }, ...patch });
  const TERMS = "Same-day visits cost $50 more. Call us if you need to change it.";
  /** Six in the morning on a Monday, on the company's clock. */
  const local = (hour: number, minute = 0, date = "2027-03-01") => atLocalMinute(dayStartOf(date, "America/Chicago")!, hour * 60 + minute, "America/Chicago");
  const TODAY = "2027-03-01";
  const schedule = (sameDay: object | null) => ({ mode: "capacity" as const, noticeHours: 24, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60, ...(sameDay ? { sameDay } : {}) });
  async function todayShop(rule: object = {}, options: Parameters<typeof shopWith>[1] = {}) {
    const s = await shop(rushSpec(), options);
    const sameDay = { serviceKeys: [s.c.serviceKey], cutoffMinute: 12 * 60, noticeHours: 2, terms: TERMS, termsVersion: 0, ...rule };
    await saveRules(s.c, { scheduling: schedule(sameDay) });
    return { ...s, sameDay };
  }
  const day = async (t: T, token: string) => (await t.query(api.bookingSessions.days, { token }))!.days.find((d) => d.date === TODAY);
  const times = async (t: T, token: string) => (await t.query(api.bookingSessions.slots, { token, date: TODAY }))!;
  const acceptToday = async (t: T, token: string, sameDayVersion?: number) => {
    const { quote, schedule: at } = await see(t, token);
    return t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: quote!.inputHash, grandTotalCents: quote!.grandTotalCents!, dueNowCents: quote!.dueNowCents, startsAt: at!.startsAt, ...(sameDayVersion ? { sameDayVersion } : {}) });
  };

  it("adds the service's rush charge once, asks for the terms, keeps which words were accepted, and drops both with the date", async () => {
    const { t, c } = await todayShop();
    vi.setSystemTime(local(6, 50));
    const token = await toCalendar(t, c);
    expect(await day(t, token)).toEqual({ date: TODAY, available: true, sameDay: true });
    const slot = (await times(t, token)).find((s) => s.available)!;
    // Two hours of notice from ten to seven in the morning.
    expect(slot.startsAt).toBe(local(9));
    expect(await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt })).toMatchObject({ ok: true, preferredOnly: false });
    const view = await see(t, token);
    expect(view.quote).toMatchObject({ grandTotalCents: 25000, dueNowCents: 12500 });
    expect(view.quote!.lines.filter((l) => l.key === "rush")).toMatchObject([{ amountCents: 5000 }]);
    expect(view).toMatchObject({ sameDay: { terms: TERMS, version: 1, accepted: false }, offers: [{ grandTotalCents: 25000 }] });
    expect(await acceptToday(t, token)).toMatchObject({ ok: false, why: expect.stringContaining("same-day visit") });
    expect(await acceptToday(t, token, 1)).toMatchObject({ ok: true });
    await giveDetails(t, token);
    expect((await records(t, c.companyId)).sessions[0]!.sameDayAccepted).toMatchObject({ version: 1, date: TODAY, at: expect.any(Number) });

    // Tomorrow has no charge and nothing to accept.
    await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: local(9, 0, "2027-03-03") });
    expect(await see(t, token)).toMatchObject({ sameDay: null, quote: { grandTotalCents: 20000 } });
    expect((await records(t, c.companyId)).sessions[0]!.sameDayAccepted).toBeUndefined();
    // Today again: accepted again, and paid with its charge.
    await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt });
    expect(await see(t, token)).toMatchObject({ sameDay: { accepted: false }, blockers: expect.arrayContaining(["The same-day terms haven't been accepted."]) });
    await acceptToday(t, token, 1);
    await paid(t, await startPay(t, token));
    expect((await records(t, c.companyId)).invoices.filter((i) => i.status !== "void")).toMatchObject([{ totals: { totalCents: 25000, paidCents: 12500 } }]);
  });

  it("closes today at the cutoff to the minute, on the company's clock", async () => {
    const { t, c } = await todayShop();
    const token = await toCalendar(t, c);
    const slot = local(16);
    vi.setSystemTime(local(11, 59));
    expect((await day(t, token))!.available).toBe(true);
    await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot });
    const other = await toCalendar(t, c, { visitor: "other", email: "other@example.com" });
    vi.setSystemTime(local(12));
    expect(await day(t, other)).toEqual({ date: TODAY, available: false });
    expect(await times(t, other)).toEqual([]);
    expect(await refusal(t.mutation(api.bookingSessions.chooseTime, { token: other, startsAt: slot }))).toContain("can't be booked");
    // Chosen before the cutoff, not accepted until after it.
    expect(await acceptToday(t, token, 1)).toMatchObject({ ok: false, why: expect.stringContaining("Today can't be booked any more") });
  });

  it("still takes the payment for a time that was accepted before the cutoff and is still held, and none once the rule is off", async () => {
    const { t, c } = await todayShop();
    const token = await toCalendar(t, c);
    vi.setSystemTime(local(11, 58));
    await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: local(16) });
    await acceptToday(t, token, 1);
    await giveDetails(t, token);
    vi.setSystemTime(local(12, 5));
    const open = await startPay(t, token);
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: open })).toEqual({ ok: true });
    await saveRules(c, { scheduling: schedule(null) });
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: open })).toMatchObject({ ok: false, why: expect.stringMatching(/nothing was charged/) });
  });

  it("asks again when the words change, and offers today only to the services chosen for it", async () => {
    const { t, c, sameDay } = await todayShop();
    const plain = await offerToo(c, flatSpec({ name: "Not today" }));
    const token = await toCalendar(t, c);
    await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: local(10) });
    await saveRules(c, { scheduling: schedule({ ...sameDay, terms: `${TERMS} Payment is due when you book.` }) });
    expect(await acceptToday(t, token, 1)).toMatchObject({ ok: false });
    expect((await see(t, token)).sameDay).toMatchObject({ version: 2 });
    expect(await acceptToday(t, token, 2)).toMatchObject({ ok: true });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: plain, addOns: [], answers: {} });
    expect(await see(t, token)).toMatchObject({ schedule: null, versionNotice: expect.stringContaining("can't be booked for today"), quote: { grandTotalCents: 20000 } });
    expect((await day(t, token))!.available).toBe(false);
  });

  it("is never sold as a request: with nobody to hold it for, today isn't offered and nothing is added", async () => {
    const { t, c } = await todayShop({}, { cleaners: 0 });
    // The opening hours can be booked without a team unless the Owner turned that off.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("bookingSettings").first())!;
      await ctx.db.patch(row._id, { scheduling: { ...row.scheduling, payForPreferred: false } });
    });
    const token = await toCalendar(t, c);
    expect((await day(t, token))!.available).toBe(false);
    expect(await times(t, token)).toEqual([]);
    expect(await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: local(10) })).toMatchObject({ ok: false });
    expect((await see(t, token)).quote).toMatchObject({ grandTotalCents: 20000, dueNowCents: 0 });
  });

  it("gives the last time today to one browser", async () => {
    const { t, c } = await todayShop({}, { cleaners: 1 });
    const tokens = [await toCalendar(t, c, { visitor: "a", email: "a@example.com" }), await toCalendar(t, c, { visitor: "b", email: "b@example.com" })];
    const results = await Promise.all(tokens.map((token) => t.mutation(api.bookingSessions.chooseTime, { token, startsAt: local(10) })));
    expect(results.filter((r) => "ok" in r && r.ok)).toHaveLength(1);
  });

  it("needs its own shorter notice to open today, and leaves today to the ordinary notice when it is off", async () => {
    const { t, c } = await todayShop({ noticeHours: undefined });
    const token = await toCalendar(t, c);
    expect((await day(t, token))?.available ?? false).toBe(false);
    await saveRules(c, { scheduling: { ...schedule(null), noticeHours: 1 } });
    expect(await day(t, token)).toEqual({ date: TODAY, available: true });
    await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: local(10) });
    expect(await see(t, token)).toMatchObject({ sameDay: null, quote: { grandTotalCents: 20000 } });
  });

  it("doesn't turn into a same-day visit because the clock passed midnight, or on a day the clocks change", async () => {
    const { t, c } = await todayShop({ cutoffMinute: 24 * 60 });
    await saveRules(c, { scheduling: { ...schedule({ serviceKeys: [c.serviceKey], cutoffMinute: 24 * 60, noticeHours: 1, terms: TERMS, termsVersion: 0 }), noticeHours: 1 } });
    const token = await toCalendar(t, c);
    vi.setSystemTime(local(23, 55));
    await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: local(9, 0, "2027-03-02") });
    vi.setSystemTime(local(0, 5, "2027-03-02"));
    await accept(t, token);
    expect(await see(t, token)).toMatchObject({ sameDay: null, quote: { grandTotalCents: 20000 } });
    // The clocks go forward at two on March 14th, a Sunday: nine is still nine, and noon is still the cutoff.
    await c.as.mutation(api.configure.saveAvailability, { companyId: c.companyId, hours: [{ weekday: 0, startMinute: 480, endMinute: 1080 }] });
    await saveRules(c, { scheduling: schedule({ serviceKeys: [c.serviceKey], cutoffMinute: 12 * 60, noticeHours: 1, terms: TERMS, termsVersion: 0 }) });
    vi.setSystemTime(local(7, 50, "2027-03-14"));
    const sunday = await toCalendar(t, c, { visitor: "dst", email: "dst@example.com" });
    const open = (await t.query(api.bookingSessions.slots, { token: sunday, date: "2027-03-14" }))!.filter((s) => s.available);
    expect(open[0]).toMatchObject({ startsAt: local(9, 0, "2027-03-14"), label: "9:00 AM" });
    vi.setSystemTime(local(12, 0, "2027-03-14"));
    expect(await t.query(api.bookingSessions.slots, { token: sunday, date: "2027-03-14" })).toEqual([]);
  });
});

describe("the size of the home", () => {
  const rooms = flatSpec({ name: "Rooms", pricing: { method: "bed_bath", baseCents: 10000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 3000, perHalfBathCents: 1000, baseLaborMinutes: 90, perBedroomMinutes: 15, perBathroomMinutes: 15, perHalfBathMinutes: 10 } });
  it("prices a studio, a half bath and an exact larger count, and keeps every one of them", async () => {
    const { t, c } = await shop(rooms);
    const token = await toCalendar(t, c);
    const home = (facts: { bedrooms: number; bathrooms: number; halfBaths: number }) => t.mutation(api.bookingSessions.setHome, { token, ...facts });
    await home({ bedrooms: 0, bathrooms: 1, halfBaths: 0 });
    expect(await see(t, token)).toMatchObject({ home: { bedrooms: 0, bathrooms: 1, halfBaths: 0 }, quote: { outcome: "firm", grandTotalCents: 10000 }, summary: { property: [{ label: "Bedrooms", value: "0" }, { label: "Bathrooms", value: "1" }] } });
    await home({ bedrooms: 8, bathrooms: 6, halfBaths: 1 });
    // Seven more bedrooms, five more baths and a half: the number they typed, not "6+".
    expect(await see(t, token)).toMatchObject({ home: { bedrooms: 8, bathrooms: 6, halfBaths: 1 }, quote: { grandTotalCents: 10000 + 7 * 2000 + 5 * 3000 + 1000 } });
    expect(await refusal(home({ bedrooms: 21, bathrooms: 1, halfBaths: 0 }))).toContain("Bedrooms");
    expect(await refusal(home({ bedrooms: 2, bathrooms: 1.25, halfBaths: 0 }))).toContain("Bathrooms");
  });

  const banded = () => shop(flatSpec({ name: "Whole home", pricing: { method: "size_bands", unit: "sq_ft", bands: [{ from: 0, to: 3000, amountCents: 20000, laborMinutes: 120 }] } }));
  it("takes a short quote request for a home past the online prices, with no made-up time, once", async () => {
    const { t, c } = await banded();
    const token = await toCalendar(t, c);
    expect(await refusal(t.mutation(api.bookingSessions.askForQuote, { token, area: 2000 }))).toContain("priced online");
    expect(await t.mutation(api.bookingSessions.setHome, { token, sizeKey: "area-3000-custom" })).toMatchObject({ oversize: true });
    expect(await see(t, token)).toMatchObject({ oversize: true, request: true });
    await t.mutation(api.bookingSessions.askForQuote, { token, area: 5200, notes: "Two kitchens and a pool house." });
    await t.mutation(api.bookingSessions.askForQuote, { token }).catch(() => undefined);
    const got = await records(t, c.companyId);
    expect([got.jobs, got.invoices, got.payments, got.holds].map((r) => r.length)).toEqual([0, 0, 0, 0]);
    expect(got.tasks.filter((x) => x.key?.startsWith("booking-request:"))).toMatchObject([{ nextAction: expect.stringMatching(/about 5,200 sq ft.*Two kitchens and a pool house/) }]);
    expect(got.tasks[0]!.nextAction).not.toContain("Preferred time");
    expect(await see(t, token)).toMatchObject({ status: "requested", schedule: null });
    // The note is for the office: never in the funnel.
    expect(JSON.stringify(await t.run((ctx) => ctx.db.query("bookingEvents").collect()))).not.toContain("pool house");
  });
});

describe("a link to one offer", () => {
  /** A schedule can be named only where choosing it starts a plan online. */
  const recurring = async (plans = true) => {
    const base = flatSpec();
    const s = await shop({ ...base, modifiers: { ...base.modifiers, recurring: { enabled: true, options: [{ schedule: "every_14_days", discount: { kind: "percent", value: 10 } }] } } });
    if (plans) {
      await saveRules(s.c, { capabilities: { plans: true } });
      await editForm(s.c, (def) => void (def.services.offered[0]!.repeat = { collect: "link", cancellation: ENDING }));
    }
    return s;
  };
  const open = (t: T, c: { handle: string; slug: string }, wanted: Record<string, string>, postalCode = "02108", visitorKey = `link-${Math.random()}`) =>
    t.mutation(api.bookingPublic.start, { secret: PUBLIC_SECRET, handle: c.handle, slug: c.slug, postalCode, attribution: { source: "newsletter", medium: "email", campaign: "january", referrer: "", landing: "/b" }, visitorKey, wanted }).then((r) => (r as { token: string }).token);

  it("opens with the service and schedule it names, keeps the campaign, and still checks the ZIP code", async () => {
    const { t, c } = await recurring();
    const token = await open(t, c, { service: c.serviceKey, every: "every_14_days" });
    expect(await see(t, token)).toMatchObject({ postalCode: "02108", contact: null, selection: { serviceKey: c.serviceKey, schedule: "every_14_days" } });
    expect((await records(t, c.companyId)).sessions[0]!.attribution).toMatchObject({ source: "newsletter", campaign: "january" });
    expect(await see(t, await open(t, c, { service: c.serviceKey }, "02111"))).toMatchObject({ outOfArea: true, selection: null });
    const without = await recurring(false);
    expect((await see(without.t, await open(without.t, without.c, { service: without.c.serviceKey, every: "every_14_days" }))).selection).toEqual({ serviceKey: without.c.serviceKey, addOns: [], answers: {} });
  });

  it("leaves out what the page doesn't offer: a hidden service, another company's, a made-up size or schedule", async () => {
    const { t, c } = await recurring();
    const hidden = await offerToo(c, flatSpec({ name: "Staff only" }));
    await editForm(c, (def) => void (def.services.offered.find((o) => o.serviceKey === hidden)!.hidden = true));
    for (const wanted of [{ service: hidden }, { service: "svc-of-somebody-else" }, { size: "area-0-1" }] as Record<string, string>[]) expect((await see(t, await open(t, c, wanted))).selection, JSON.stringify(wanted)).toBeNull();
    const odd = await see(t, await open(t, c, { service: c.serviceKey, every: "every_3_days" }));
    expect(odd.selection).toMatchObject({ serviceKey: c.serviceKey });
    expect(odd.selection!.schedule).toBeUndefined();
    // Only these three words are taken from a link at all.
    expect(await refusal(open(t, c, { service: c.serviceKey, price: "100" } as never))).toBeTruthy();
  });
});

describe("policies and the waitlist", () => {
  const POLICY = { id: "cancel", label: "Cancellation policy", url: "https://alpha.example/cancellation", acknowledge: true };
  it("asks for the policies that need it before money, and keeps which ones and when", async () => {
    const { t, c } = await shop();
    await editForm(c, (def) => void (def.content.policies = [POLICY, { id: "promise", label: "Our promise", url: "https://alpha.example/promise", acknowledge: false }]));
    const token = await toCalendar(t, c);
    await pickTime(t, token);
    await accept(t, token);
    await giveDetails(t, token);
    expect(await see(t, token)).toMatchObject({ policies: [{ id: "cancel", accepted: false }, { id: "promise", accepted: false }], blockers: expect.arrayContaining(["The company's policies haven't been acknowledged."]) });
    expect(await refusal(startPay(t, token))).toContain("acknowledge the policies");
    await t.mutation(api.bookingSessions.acknowledgePolicies, { token, ids: ["cancel"] });
    expect((await records(t, c.companyId)).sessions[0]!.policiesAccepted).toMatchObject([{ id: "cancel", label: "Cancellation policy", url: POLICY.url, at: expect.any(Number) }]);
    const open = await startPay(t, token);
    // Unticked in another tab before the card is charged.
    await t.mutation(api.bookingSessions.acknowledgePolicies, { token, ids: [] });
    expect(await t.mutation(api.bookingSessions.checkPayment, { token, paymentId: open })).toMatchObject({ ok: false });
  });

  it("publishes only https policy pages, and never one with a script or a sign-in", async () => {
    const { c } = await shop();
    for (const url of ["http://alpha.example/x", "javascript:alert(1)", "https://user:pass@alpha.example/x"]) expect(await refusal(editForm(c, (def) => void (def.content.policies = [{ ...POLICY, url }]))), url).toMatch(/link/);
  });

  it("keeps a waitlist apart from a question: one row, no customer, no task", async () => {
    const { t, c } = await shop();
    const token = await startBooking(t, c, "02111");
    expect(await see(t, token)).toMatchObject({ outOfArea: true, waitlist: false });
    expect(await refusal(t.mutation(api.bookingSessions.joinWaitlist, { token, email: "lee@example.com" }))).toContain("doesn't keep a waitlist");
    await editForm(c, (def) => void (def.behavior.waitlist = true));
    const next = await startBooking(t, c, "02111", "next");
    expect((await see(t, next)).waitlist).toBe(true);
    for (const email of ["lee@example.com", " Lee@Example.com "]) await t.mutation(api.bookingSessions.joinWaitlist, { token: next, email });
    const rows = await t.run((ctx) => ctx.db.query("bookingWaitlist").collect());
    expect(rows).toMatchObject([{ postalCode: "02111", email: "lee@example.com", disclosure: expect.stringContaining("if it starts serving 02111, and for nothing else") }]);
    const got = await records(t, c.companyId);
    expect(got.tasks).toHaveLength(0);
    expect(await t.run(async (ctx) => (await ctx.db.query("customers").collect()).length)).toBe(0);
    expect(await c.as.query(api.bookingExperiences.waitlist, { companyId: c.companyId })).toMatchObject({ total: 1, areas: [{ postalCode: "02111", count: 1 }] });
    const inside = await startBooking(t, c, "02108", "inside");
    expect(await refusal(t.mutation(api.bookingSessions.joinWaitlist, { token: inside, email: "lee@example.com" }))).toContain("you can book now");
  });
});
