/**
 * Companies with an unusual offer, for the checks that one booking says the same thing on every screen
 * (convex/bookingOffers.test.ts and the ones beside it). The amounts are the audit's fixtures, never defaults.
 */
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { Spec } from "../convex/lib/services/spec";
import { instantBlocker } from "../convex/lib/booking/logic";
import { dayStartOf } from "../convex/lib/booking/capacity";
import type { PairOffer } from "../convex/lib/booking/pairs";
import { ALPHA, bookingCompany, cleanSpec, editForm, saveRules, see, startBooking, type BookingCompany } from "./bookingHarness";
import { dispatchPlace, start, type T } from "./harness";

export const HALF = { id: "half", label: "Deposit", kind: "deposit_percent" as const, percent: 50, balanceTerms: "Invoiced after the visit" };
export const RULES = { mode: "capacity" as const, noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 };

const base = cleanSpec();
/** $200 for the visit, two hours, one cleaner, and no question asked. */
export const flatSpec = (patch: Partial<Spec> = {}): Spec => cleanSpec({ name: "Flat clean", pricing: { method: "fixed", amountCents: 20000, laborMinutes: 120 }, addOns: [], ...patch });
/** The same, 10% dearer on a day that is at least 85% full. */
export const busySpec = (patch: Partial<Spec> = {}): Spec =>
  flatSpec({ name: "Busy clean", modifiers: { ...base.modifiers, demand: { enabled: true, peakDays: [], busyDay: { enabled: true, thresholdPercent: 85, percent: 10 }, capPercent: 10, endsOn: null } }, ...patch });
/** A price per calendar month. */
export const packageSpec = (pricing: Partial<Extract<Spec["pricing"], { method: "recurring_package" }>> = {}, patch: Partial<Spec> = {}): Spec =>
  cleanSpec({ name: "Monthly plan", pricing: { method: "recurring_package", monthlyCents: 30000, basis: "schedule", schedule: "every_14_days", includedVisits: 0, extraVisitCents: null, laborMinutesPerVisit: 120, ...pricing }, ...patch });

/** A company selling this. What can only be requested is offered beside the flat clean, because a form needs one service that books. */
export async function shopWith(spec: Spec, options: { cleaners?: number; everyDay?: boolean } = {}): Promise<{ t: T; c: BookingCompany }> {
  const t = start();
  const books = instantBlocker(spec, null) === null;
  const c = await bookingCompany(t, { ...ALPHA, spec: books ? spec : flatSpec(), cleaners: options.cleaners ?? 10, everyDay: options.everyDay ?? true });
  if (!books) c.serviceKey = await offerToo(c, spec);
  return { t, c };
}

/** Publishes another service and offers it on the same form. */
export async function offerToo(c: BookingCompany, spec: Spec): Promise<string> {
  const serviceKey = await alsoOffer(c, spec);
  await editForm(c, (def) => void def.services.offered.push({ ...def.services.offered[0]!, serviceKey }));
  return serviceKey;
}

/** Another published service. Answers with its key. */
export async function alsoOffer(c: BookingCompany, spec: Spec): Promise<string> {
  const notice = { required: false, note: "" };
  const { as, companyId } = c;
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec, origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  const change = await as.query(api.services.change, { companyId, changeId });
  await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  const catalog = await as.query(api.services.catalog, { companyId });
  return catalog.services.find((s: { id: Id<"services"> }) => s.id === serviceId)!.key as string;
}

/**
 * Fills part of a day: one visit across the cleaners' whole 7:00 to 20:00 day that needs `crew` of the ten, so the day
 * is `crew × 10` percent full and the rest are still free at every time.
 */
export async function fillDay(t: T, c: BookingCompany, date: string, crew: number, place?: { customerId: Id<"customers">; propertyId: Id<"properties"> }) {
  const { customerId, propertyId } = place ?? (await dispatchPlace(c.as, c.companyId));
  return t.run(async (ctx) => {
    const company = (await ctx.db.get(c.companyId))!;
    const midnight = dayStartOf(date, company.timezone)!;
    const startsAt = midnight + 7 * 60 * 60_000;
    return ctx.db.insert("jobs", { companyId: c.companyId, customerId, propertyId, serviceType: "Office", scope: "", requiredSkills: [], startsAt, endsAt: startsAt + 13 * 60 * 60_000, status: "scheduled", requiredCrew: crew, createdAt: Date.now() } as never);
  });
}

/** Contact, home and service: everything before the calendar. */
export async function toCalendar(t: T, c: BookingCompany, options: { email?: string; visitor?: string; serviceKey?: string; schedule?: string } = {}) {
  const token = await startBooking(t, c, "02108", options.visitor ?? "visitor-calendar");
  await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: options.email ?? "dana@example.com", phone: "(617) 555-0199", textOk: false });
  await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
  await t.mutation(api.bookingSessions.selectService, { token, serviceKey: options.serviceKey ?? c.serviceKey, addOns: [], answers: {}, ...(options.schedule ? { schedule: options.schedule } : {}) });
  return token;
}

/** The nth open day of the calendar, from 0. */
export async function openDay(t: T, token: string, n = 0): Promise<string> {
  const days = await t.query(api.bookingSessions.days, { token });
  return days!.days.filter((d) => d.available)[n]!.date;
}

export async function chooseOn(t: T, token: string, date: string, at = 0) {
  const slots = (await t.query(api.bookingSessions.slots, { token, date }))!.filter((s) => s.available);
  const slot = slots[at]!;
  return { slot, result: await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt }) };
}


// ── Two visits sold as one purchase ─────────────────────────────────────────────────────────────────

const visitSpec = (name: string, amountCents: number, laborMinutes: number, patch: Partial<Spec> = {}): Spec =>
  flatSpec({ name, pricing: { method: "fixed", amountCents, laborMinutes }, modifiers: { ...base.modifiers, discounts: { ...base.modifiers.discounts, maxTotalPercent: 100 } }, ...patch });

export const DEEP = (patch: Partial<Spec> = {}) => visitSpec("Deep clean", 24000, 240, patch);
export const STANDARD = (patch: Partial<Spec> = {}) => visitSpec("Standard clean", 16000, 120, patch);

/** The brief's fixture: $240, then $160 at half price, 1 to 14 days later. Only a fixture, never a default. */
export const FRESH_START = { id: "fresh", name: "Fresh start", blurb: "A deep clean, then a standard clean once it has settled.", badge: "", hidden: false, minDays: 1, maxDays: 14 };

/** A company that sells the pair beside the deep clean. The second service is published and not sold on its own. */
export async function pairShop(options: { deep?: Partial<Spec>; standard?: Partial<Spec>; cleaners?: number; pair?: Partial<PairOffer> } = {}): Promise<{ t: T; c: BookingCompany; second: string }> {
  const { t, c } = await shopWith(DEEP(options.deep), { cleaners: options.cleaners ?? 10 });
  const second = await alsoOffer(c, STANDARD(options.standard));
  await saveRules(c, { capabilities: { pairs: true } });
  await editForm(c, (def) => {
    def.services.pairs = [{ ...FRESH_START, first: { serviceKey: c.serviceKey }, second: { serviceKey: second, off: { kind: "percent", value: 50 } }, ...options.pair }];
  });
  return { t, c, second };
}

/** Contact, home and the pair: everything before the two calendars. */
export async function toPair(t: T, c: BookingCompany, options: { visitor?: string; email?: string } = {}) {
  const token = await toCalendar(t, c, options);
  await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, pairId: FRESH_START.id, addOns: [], answers: {} });
  return token;
}

export async function secondDaysOpen(t: T, token: string): Promise<string[]> {
  return (await t.query(api.bookingSessions.days, { token, visit: 2 }))!.days.filter((d) => d.available).map((d) => d.date);
}

export async function chooseSecond(t: T, token: string, date: string, at = 0) {
  const slot = (await t.query(api.bookingSessions.slots, { token, date, visit: 2 }))!.filter((s) => s.available)[at]!;
  return { slot, result: await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt, visit: 2 }) };
}

/** Accepts exactly what the page shows, both times included. */
export async function acceptPair(t: T, token: string) {
  const { quote, schedule, followUp } = await see(t, token);
  return t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: quote!.inputHash, termsHash: quote!.termsHash ?? undefined, grandTotalCents: quote!.grandTotalCents!, dueNowCents: quote!.dueNowCents, startsAt: schedule?.startsAt, followUpStartsAt: followUp?.startsAt });
}

// ── Plans started from the booking page ─────────────────────────────────────────────────────────────

/** $120 a visit, $100 when it repeats every 14 days, and a first visit 50% dearer. */
export const repeatSpec = (patch: Partial<Spec> = {}): Spec =>
  flatSpec({ name: "Home clean", pricing: { method: "fixed", amountCents: 12000, laborMinutes: 120 }, modifiers: { ...base.modifiers, recurring: { enabled: true, options: [{ schedule: "every_14_days", discount: { kind: "fixed", value: 2000 } }, { schedule: "every_7_days", discount: { kind: "percent", value: 25 } }] }, discounts: { ...base.modifiers.discounts, maxTotalPercent: 50 } }, ...patch });

export const ENDING = "Give two days' notice before a visit, by phone or email.";

/** Turns plans on for the company's service, paid the way given. */
export async function planShop(spec: Spec, repeat: { collect: "card" | "link"; firstKey?: string } = { collect: "card" }, cleaners = 10): Promise<{ t: T; c: BookingCompany }> {
  const { t, c } = await shopWith(spec, { cleaners });
  await saveRules(c, { capabilities: { plans: true } });
  await editForm(c, (def) => void (def.services.offered.find((o) => o.serviceKey === c.serviceKey)!.repeat = { cancellation: ENDING, ...repeat }));
  return { t, c };
}
