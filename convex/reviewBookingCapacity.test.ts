/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-085, P2-086, P3-066, P3-067): online booking capacity and demo calls. A time another customer
 * holds, or a visit no cleaner has accepted yet, keeps the travel buffer after it free; a visit that ends (or starts)
 * just beside a requested time is still read when the time is taken; a busy company's calendar doesn't show a full
 * day as open; and a late "call booked" delivery doesn't reopen a cancelled demo call. Each test failed before its
 * repair. Stripe is faked; no real network calls.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, dispatchPlace, NOW, start, type T } from "../tests/harness";
import { fakeStripe } from "../tests/fakeStripe";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { dayStartOf, loadSupply, occupied, spareCrew } from "./lib/booking/capacity";
import { setStripeTransportForTests } from "./lib/finance/stripe";
import { blankSpec, type Spec } from "./lib/services/spec";
import { atLocalMinute } from "./lib/time";
import { choosePayLater, PAY_LATER } from "../tests/payLater";

const SECRET = "public-form-secret-for-tests-0123456789";
const ICLOSED_SECRET = "iclosed-secret-0123456789abcdef";
const notice = { required: false, note: "" };
const attribution = { source: "google", medium: "cpc", campaign: "spring", referrer: "https://www.google.com/", landing: "/b/alpha-clean/home" };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TZ = "America/Chicago";
const TUESDAY = "2027-03-02";
const NEXT_TUESDAY = "2027-03-09";
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

/** The instant the company's clock reads this time on this date. */
const local = (date: string, hour: number, minute = 0) => atLocalMinute(dayStartOf(date, TZ)!, hour * 60 + minute, TZ);

function homeSpec(): Spec {
  return {
    ...blankSpec("residential"),
    name: "Standard clean",
    summary: "Kitchen, bathrooms and living areas.",
    included: [{ id: "counters", label: "Wipe counters", section: "Kitchen", requiresPhoto: false }],
    excluded: [],
    pricing: { method: "bed_bath", baseCents: 12000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 },
    addOns: [],
    team: { crewSize: 1, maxCrew: 3, maxVisitMinutes: 600, skills: [], arrivalWindowMinutes: 60 },
  };
}

type As = Awaited<ReturnType<typeof company>>["as"];

async function publishService(as: As, companyId: Id<"companies">, spec: Spec): Promise<string> {
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec, origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  const change = await as.query(api.services.change, { companyId, changeId });
  await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  const catalog = await as.query(api.services.catalog, { companyId });
  return catalog.services.find((s: { id: Id<"services"> }) => s.id === serviceId)!.key as string;
}

/** A company booking by capacity, with one cleaner who works Tuesdays 8:00 to 17:00 and the default 30-minute travel buffer. */
async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  await t.run(async (ctx) => ctx.db.patch(companyId, { plan: "operate" }));
  const serviceKey = await publishService(as, companyId, homeSpec());
  const cleanerId = await dispatchCleaner(as, companyId, "Rosa");
  const current = await as.query(api.bookingExperiences.rules, { companyId });
  await as.mutation(api.bookingExperiences.saveRules, {
    companyId,
    expectedRevision: current.revision,
    handle: "alpha-clean",
    profile: { displayName: "Alpha Cleaning", phone: "(512) 555-0100", email: "hello@alpha.example", website: "alpha.example", brandColor: "#1f6feb", accentColor: "#8e5bff" },
    scheduling: { mode: "capacity", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 },
    paymentPolicies: [PAY_LATER],
    agreements: [],
  } as never);
  const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name: "Home cleaning" });
  await choosePayLater(t, experienceId);
  const got = await as.query(api.bookingExperiences.get, { companyId, experienceId });
  await as.mutation(api.bookingExperiences.publish, { companyId, experienceId, expectedRevision: got.experience.draftRevision });
  return { t, as, companyId, serviceKey, cleanerId, slug: got.experience.slug as string };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** A customer who has chosen the standard clean for a 3-bedroom home: three hours on site after a one-hour arrival window. */
async function customer(s: Setup, visitorKey: string, email: string) {
  const started = await s.t.mutation(api.bookingPublic.start, { secret: SECRET, handle: "alpha-clean", slug: s.slug, postalCode: "78701", attribution, visitorKey });
  if (!("token" in started) || !started.token) throw new Error("refused");
  const token = started.token;
  await s.t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email, phone: "(512) 555-0199", textOk: false });
  await s.t.mutation(api.bookingSessions.setHome, { token, bedrooms: 3, bathrooms: 1, halfBaths: 0 });
  await s.t.mutation(api.bookingSessions.selectService, { token, serviceKey: s.serviceKey, addOns: [], answers: {} });
  return token;
}

async function accept(s: Setup, token: string) {
  const v = await s.t.query(api.bookingSessions.view, { token });
  if (v.ended) throw new Error("ended");
  await s.t.mutation(api.bookingSessions.acceptQuote, { token, inputHash: v.quote!.inputHash, grandTotalCents: v.quote!.grandTotalCents! });
  await s.t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" }, answers: { pets: "No pets", access: "Key under the mat" } });
}

const choose = (s: Setup, token: string, startsAt: number) => s.t.mutation(api.bookingSessions.chooseTime, { token, startsAt });
const slotsOn = async (s: Setup, token: string, date: string) => (await s.t.query(api.bookingSessions.slots, { token, date }))!;

/** A visit the office booked, accepted by this cleaner (as Dispatch records it), or open when no cleaner is given. */
async function officeVisit(s: Setup, startsAt: number, endsAt: number, cleanerId: Id<"cleaners"> | null) {
  const place = await dispatchPlace(s.as, s.companyId);
  return s.t.run(async (ctx) => {
    const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, ...place, serviceType: "standard", scope: "3 bed, 1 bath standard clean", requiredSkills: [], startsAt, endsAt, status: "scheduled", createdAt: Date.now() });
    if (cleanerId) await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId, status: "accepted", scope: "3 bed, 1 bath standard clean", payCents: 0, offeredAt: Date.now(), respondBy: Date.now() + HOUR, respondedAt: Date.now(), jobStartsAt: startsAt });
    return jobId;
  });
}

let stripe = fakeStripe();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stripe = fakeStripe();
  setStripeTransportForTests(stripe.fetch);
  process.env.PUBLIC_FORM_SECRET = SECRET;
  process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
  process.env.LINK_ORIGIN = "https://link.selestial.test";
});
afterEach(() => {
  vi.useRealTimers();
  setStripeTransportForTests(null);
  for (const name of ["PUBLIC_FORM_SECRET", "ACTION_LINK_SECRET", "LINK_ORIGIN", "ICLOSED_WEBHOOK_SECRET"]) delete process.env[name];
});

describe("the travel buffer between online bookings", () => {
  // P2-085. Before the repair: another customer's held time (and any visit no cleaner had accepted yet) was compared without the travel buffer, so with one cleaner a second customer was offered, and held, the very time the first visit may end.
  it("keeps the buffer after another customer's held time free for the same cleaner", async () => {
    const s = await setup();
    const first = await customer(s, "visitor-1", "dana@example.com");
    expect(await choose(s, first, local(TUESDAY, 8))).toMatchObject({ ok: true });
    const held = (await s.t.run(async (ctx) => ctx.db.query("bookingHolds").collect()))[0]!;
    expect(held.endsAt).toBe(local(TUESDAY, 12));

    const second = await customer(s, "visitor-2", "lee@example.com");
    const slots = await slotsOn(s, second, TUESDAY);
    const at = (startsAt: number) => slots.find((x) => x.startsAt === startsAt)?.available;
    expect({ touching: at(local(TUESDAY, 12)), anHourLater: at(local(TUESDAY, 13)) }).toEqual({ touching: false, anHourLater: true });
    expect(await choose(s, second, local(TUESDAY, 12))).toMatchObject({ ok: false });
    expect(await choose(s, second, local(TUESDAY, 13))).toMatchObject({ ok: true });
  });

  // P2-086. Before the repair: taking a time read only visits whose end (arrival window left out) fell after a minute before it, and none starting after it ended, so a booked visit that may run until the requested time, or an office visit starting 15 minutes after it would end, was invisible and the same cleaner was booked with no travel time.
  it("keeps the buffer around a booked visit free, whether or not a cleaner has accepted it", async () => {
    const s = await setup();
    const first = await customer(s, "visitor-1", "dana@example.com");
    expect(await choose(s, first, local(TUESDAY, 8))).toMatchObject({ ok: true });
    await accept(s, first);
    expect(await s.t.mutation(api.bookingSessions.confirm, { token: first })).toMatchObject({ ok: true });
    const booked = await s.t.run(async (ctx) => ({ jobs: await ctx.db.query("jobs").collect(), holds: await ctx.db.query("bookingHolds").collect() }));
    expect(booked.holds.map((h) => h.status)).toEqual(["committed"]);
    const visit = booked.jobs[0]!;
    // Arrives 8:00 to 9:00, then three hours on site: the cleaner may be there until noon.
    expect(visit.endsAt + (visit.arrivalWindowMinutes ?? 0) * MINUTE).toBe(local(TUESDAY, 12));

    const second = await customer(s, "visitor-2", "lee@example.com");
    expect(await choose(s, second, local(TUESDAY, 12))).toMatchObject({ ok: false });
    await s.t.run(async (ctx) => {
      await ctx.db.insert("assignments", { companyId: s.companyId, jobId: visit._id, cleanerId: s.cleanerId, status: "accepted", scope: visit.scope, payCents: 0, offeredAt: Date.now(), respondBy: Date.now() + HOUR, respondedAt: Date.now(), jobStartsAt: visit.startsAt });
    });
    expect(await choose(s, second, local(TUESDAY, 12))).toMatchObject({ ok: false });
    expect(await choose(s, second, local(TUESDAY, 13))).toMatchObject({ ok: true });

    // The other side: the office gives the same cleaner a visit at 12:15, so 8:00 (which may run until noon) is too close.
    await officeVisit(s, local(NEXT_TUESDAY, 12, 15), local(NEXT_TUESDAY, 14), s.cleanerId);
    const third = await customer(s, "visitor-3", "kim@example.com");
    expect(await choose(s, third, local(NEXT_TUESDAY, 8))).toMatchObject({ ok: false });
  });
});

describe("a busy company's booking calendar", () => {
  // P3-066. Before the repair: the calendar read at most the first 1,000 visits of the horizon (cancelled and finished ones included), so after ~180 visits a day on the Wednesdays and Thursdays before it, a fully booked Tuesday three weeks out showed as open.
  it("doesn't show a fully booked day as open after a thousand earlier visits", async () => {
    const s = await setup();
    const place = await dispatchPlace(s.as, s.companyId);
    // 1,104 visits on days this cleaner doesn't work, so they take no one from a Tuesday.
    const busy = ["2027-03-03", "2027-03-04", "2027-03-10", "2027-03-11", "2027-03-17", "2027-03-18"];
    await s.t.run(async (ctx) => {
      for (const date of busy) {
        for (let n = 0; n < 184; n += 1) {
          const startsAt = local(date, 9) + n * MINUTE;
          await ctx.db.insert("jobs", { companyId: s.companyId, ...place, serviceType: "standard", scope: "Standard clean", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "scheduled", createdAt: Date.now() });
        }
      }
    });
    // Tuesday the 23rd: a visit no one has accepted yet takes the only cleaner all day.
    await officeVisit(s, local("2027-03-23", 8), local("2027-03-23", 17), null);

    const token = await customer(s, "visitor-1", "dana@example.com");
    const calendar = (await s.t.query(api.bookingSessions.days, { token }))!;
    const open = (date: string) => calendar.days.find((d) => d.date === date)?.available;
    expect({ capacity: calendar.capacity, "03-16": open("2027-03-16"), "03-23": open("2027-03-23"), "03-30": open("2027-03-30") }).toEqual({ capacity: true, "03-16": true, "03-23": false, "03-30": true });
  });

  // P3-066. Before the repair: past the read's limit, a time was judged as though nothing were booked there.
  it("offers nothing past what it could read, and judges the nearer days in full", async () => {
    const s = await setup();
    await officeVisit(s, local(TUESDAY, 14), local(TUESDAY, 15), null);
    await officeVisit(s, local(NEXT_TUESDAY, 14), local(NEXT_TUESDAY, 15), null);
    await officeVisit(s, local("2027-03-16", 14), local("2027-03-16", 15), null);
    const need = { crew: 1, skills: [], postalCode: "78701", elapsedMinutes: 180, windowMinutes: 60 };
    const spare = await s.t.run(async (ctx) => {
      const row = (await ctx.db.get(s.companyId))!;
      const supply = await loadSupply(ctx, row, local(TUESDAY, 0), local("2027-03-31", 0), { visits: 2 });
      return ["2027-03-02", "2027-03-16"].map((date) => spareCrew(supply, occupied(local(date, 8), need), need));
    });
    // The 2nd is read in full (the 14:00 visit is past the buffer); the 16th is past the two visits read.
    expect(spare).toEqual([1, 0]);
  });
});

describe("an iClosed demo call", () => {
  async function iclosed(t: T, body: Record<string, unknown>) {
    const response = await t.fetch(`/webhooks/iclosed?key=${ICLOSED_SECRET}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    await settle(t);
    return response.status;
  }

  // P3-067. Before the repair: a "call booked" delivery arriving after the cancellation (iClosed retrying one Selestial didn't take in time, or the two crossing) turned the cancelled call back into a confirmed one.
  it("stays cancelled when a late 'call booked' delivery arrives after the cancellation", async () => {
    process.env.ICLOSED_WEBHOOK_SECRET = ICLOSED_SECRET;
    const t = start();
    const call = { uuid: "call_late0001", invitee_start_time: new Date(NOW + 2 * DAY).toISOString(), invitee: { fullName: "Pat Owner" } };
    expect(await iclosed(t, { hookType: "CALL_CANCELLED", eventData: call })).toBe(200);
    expect(await iclosed(t, { hookType: "CALL_BOOKED", eventData: call })).toBe(200);
    const row = (await t.run(async (ctx) => ctx.db.query("demoBookings").collect()))[0]!;
    expect({ status: row.status, verifiedAt: row.verifiedAt, seen: row.events.length, startTime: row.startTime }).toEqual({ status: "cancelled", verifiedAt: undefined, seen: 2, startTime: NOW + 2 * DAY });
  });
});
