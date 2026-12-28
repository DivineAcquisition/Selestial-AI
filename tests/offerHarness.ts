/**
 * Companies with an unusual offer, for the checks that one booking says the same thing on every screen
 * (convex/bookingOffers.test.ts and the ones beside it). The amounts are the audit's fixtures, never defaults.
 */
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { Spec } from "../convex/lib/services/spec";
import { instantBlocker } from "../convex/lib/booking/logic";
import { dayStartOf } from "../convex/lib/booking/capacity";
import { ALPHA, bookingCompany, cleanSpec, editForm, startBooking, type BookingCompany } from "./bookingHarness";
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

