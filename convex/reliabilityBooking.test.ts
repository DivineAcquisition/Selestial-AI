/**
 * @vitest-environment edge-runtime
 *
 * Reliability pass, from the first inquiry to the booked visit. A crew is sold once whichever door the booking comes through,
 * and what one part of Sales promised is what the next part keeps. Each test failed before its repair. Stripe, Square, texts
 * and email are fakes: nothing leaves the machine.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, ADDRESS, ALPHA, BOOKING_ENV, bookingCompany, giveDetails, pickTime, records, see, startBooking, toAccepted, type BookingCompany } from "../tests/bookingHarness";
import { addMember, AREA, company, dispatchCleaner, NOW, readyMessaging, refusal, start, type T } from "../tests/harness";
import { agentSetup, flush, homeSpec, PROSPECT, publish, quoteLink, republish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmails } from "./lib/messaging/email";
import { localInstant } from "./lib/sales/cadence";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const TZ = "America/Chicago";
const HOUR = 60 * 60 * 1000;
const TUESDAY = "2027-03-02";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries(BOOKING_ENV)) process.env[name] = value;
});
afterEach(() => {
  vi.useRealTimers();
  for (const name of [...Object.keys(BOOKING_ENV), "EMAIL_PROVIDER", "MESSAGING_PROVIDER"]) delete process.env[name];
});

/** An office booking's draft for the company's own clean, on the seeded Tuesday unless told otherwise. */
async function officeDraft(c: BookingCompany, minute: number, body: Record<string, unknown> = {}, options: { date?: string; postalCode?: string } = {}) {
  const customerId = await c.as.mutation(api.customers.create, { companyId: c.companyId, name: "Office Client", kind: "home", email: "office-client@example.com" });
  const propertyId = await c.as.mutation(api.properties.create, { companyId: c.companyId, customerId, kind: "home", address: { ...ADDRESS, line1: "9 Park St", postalCode: options.postalCode ?? "02108" } });
  const draftId = await c.as.mutation(api.sales.startDraft, { companyId: c.companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
  const { revision } = await c.as.mutation(api.sales.saveDraft, { companyId: c.companyId, draftId, revision: 0, body: { service: { key: c.serviceKey, input: { bedrooms: 2, bathrooms: 1 } }, schedule: { date: options.date ?? TUESDAY, arrivalMinute: minute, windowMinutes: 60 }, payment: { policy: "after_service" }, ...body } });
  return { draftId, revision, propertyId, customerId };
}
const request = (c: BookingCompany, draft: { draftId: Id<"salesDrafts">; revision: number }) => c.as.mutation(api.bookings.request, { companyId: c.companyId, draftId: draft.draftId, revision: draft.revision, sendLinks: false });

/** A customer on the booking page who has chosen the clean and not yet a time. */
async function onThePage(t: T, c: BookingCompany, visitor: string) {
  const token = await startBooking(t, c, "02108", visitor);
  await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: `${visitor}@example.com`, phone: "(617) 555-0199", textOk: false });
  await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
  await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
  return token;
}
const open = async (t: T, token: string, date = TUESDAY) => (await t.query(api.bookingSessions.slots, { token, date }))!.filter((slot) => slot.available).map((slot) => slot.label);

describe("one crew, sold through every door", () => {
  // Before the repair the two kinds of hold never saw each other: both bookings were confirmed for the one cleaner.
  it("does not let the office book the last crew while a customer holds it on the booking page", async () => {
    const t = start();
    const c = await bookingCompany(t, { ...ALPHA, cleaners: 1 });
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    expect((await see(t, token)).schedule!.startsAt).toBe(localInstant(TUESDAY, 8 * 60, TZ));
    const draft = await officeDraft(c, 8 * 60);
    const day = await c.as.query(api.salesTimes.day, { companyId: c.companyId, draftId: draft.draftId, date: TUESDAY });
    expect(day.ready && day.slots.find((slot) => slot.minute === 8 * 60)?.state).toBe("full");
    expect(await refusal(request(c, draft))).toMatch(/No cleaners are free/);
    await giveDetails(t, token);
    expect(await t.mutation(api.bookingSessions.confirm, { token })).toMatchObject({ ok: true });
    await settle(t);
    expect((await records(t, c.companyId)).jobs).toHaveLength(1);
  }, 60_000);

  it("does not sell a time on the booking page while an office booking holds it for its deposit, and sells it again once that ends", async () => {
    const t = start();
    const c = await bookingCompany(t, { ...ALPHA, cleaners: 1 });
    const { bookingId } = await request(c, await officeDraft(c, 9 * 60, { payment: { policy: "deposit", depositCents: 5000 } }));
    const token = await onThePage(t, c, "visitor-1");
    expect(await open(t, token)).not.toContain("9:00 AM");
    expect(await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: localInstant(TUESDAY, 9 * 60, TZ) })).toMatchObject({ ok: false, why: "That time was just taken. Please choose another." });
    await c.as.mutation(api.bookings.cancel, { companyId: c.companyId, bookingId, reason: "Changed their mind" });
    expect(await open(t, token)).toContain("9:00 AM");
  }, 60_000);

  // Before the repair the hold ended when the booking was confirmed and the visit was made a step later, so the time was sold in between.
  it("keeps a confirmed booking's crew until its visit is on the schedule", async () => {
    const t = start();
    const c = await bookingCompany(t, { ...ALPHA, cleaners: 1 });
    const { bookingId } = await request(c, await officeDraft(c, 9 * 60));
    const booking = await t.run((ctx) => ctx.db.get(bookingId));
    expect([booking?.status, booking?.handoff.state]).toEqual(["confirmed", "pending"]);
    expect(await refusal(request(c, await officeDraft(c, 9 * 60)))).toMatch(/No cleaners are free/);
    const token = await onThePage(t, c, "visitor-1");
    expect(await open(t, token)).not.toContain("9:00 AM");
    await settle(t);
    expect((await records(t, c.companyId)).jobs).toHaveLength(1);
    const holds = await t.run((ctx) => ctx.db.query("capacityHolds").collect());
    expect(holds.map((hold) => hold.status)).toEqual(["consumed"]);
  }, 60_000);

  // Before the repair the office's check read only holds filed under the new visit's own calendar day.
  it("counts a hold that began before midnight for a visit after it", async () => {
    const t = start();
    const c = await bookingCompany(t, { ...ALPHA, cleaners: 1 });
    const cleanerId = (await t.run((ctx) => ctx.db.query("cleaners").first()))!._id;
    await c.as.mutation(api.availability.setWeek, { companyId: c.companyId, cleanerId, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })) });
    const { bookingId } = await request(c, await officeDraft(c, 23 * 60, { payment: { policy: "deposit", depositCents: 5000 } }));
    const held = (await t.run((ctx) => ctx.db.get(bookingId)))!.slot;
    expect(held.endsAt).toBeGreaterThan(localInstant("2027-03-03", 30, TZ));
    expect(await refusal(request(c, await officeDraft(c, 0, {}, { date: "2027-03-03" })))).toMatch(/No cleaners are free/);
  }, 60_000);

  // Before the repair the first 300 visits of the day were read, whatever had become of them.
  it("counts a visit still waiting for its cleaner however many others that day were cancelled", async () => {
    const t = start();
    const c = await bookingCompany(t, { ...ALPHA, cleaners: 1 });
    const waiting = await officeDraft(c, 9 * 60);
    await t.run(async (ctx) => {
      const visit = { companyId: c.companyId, customerId: waiting.customerId, propertyId: waiting.propertyId, serviceType: "standard", scope: "Standard clean", requiredSkills: [], createdAt: NOW };
      for (let i = 0; i < 300; i += 1) await ctx.db.insert("jobs", { ...visit, startsAt: localInstant(TUESDAY, 0, TZ) + i * 60_000, endsAt: localInstant(TUESDAY, 60, TZ) + i * 60_000, status: "cancelled" });
      await ctx.db.insert("jobs", { ...visit, startsAt: localInstant(TUESDAY, 9 * 60, TZ), endsAt: localInstant(TUESDAY, 11 * 60, TZ), status: "scheduled" });
    });
    expect(await refusal(request(c, waiting))).toMatch(/No cleaners are free/);
  }, 60_000);

  it.each([2, 5, 20])("gives the last crew to one of %i people who ask at the same moment, on the page, in the office and by moving a booking", async (count) => {
    const t = start();
    const c = await bookingCompany(t, { ...ALPHA, cleaners: 1 });
    const at = localInstant(TUESDAY, 9 * 60, TZ);
    const asks: (() => Promise<unknown>)[] = [];
    for (let i = 0; i < count; i += 1) {
      if (i % 3 === 0) {
        const token = await onThePage(t, c, `visitor-${i}`);
        asks.push(async () => { const answer = await t.mutation(api.bookingSessions.chooseTime, { token, startsAt: at }); if (!("ok" in answer) || !answer.ok) throw new Error("taken"); });
      } else if (i % 3 === 1) {
        const draft = await officeDraft(c, 9 * 60, { payment: { policy: "deposit", depositCents: 5000 } });
        asks.push(() => request(c, draft));
      } else {
        // Booked as a proposed time, so it holds nothing until the office sets one.
        const { bookingId } = await request(c, await officeDraft(c, 13 * 60, { schedule: { date: TUESDAY, arrivalMinute: 13 * 60, windowMinutes: 60, proposed: true } }));
        asks.push(() => c.as.mutation(api.bookings.setTime, { companyId: c.companyId, bookingId, startsAt: at }));
      }
    }
    const answers = await Promise.allSettled(asks.map((ask) => ask()));
    expect(answers.filter((answer) => answer.status === "fulfilled")).toHaveLength(1);
    await settle(t);
    // Whoever has it, it is held or booked once.
    const crew = await t.run(async (ctx) => {
      const now = Date.now();
      const over = (row: { startsAt: number; endsAt: number }) => row.startsAt < at + 2 * HOUR && at < row.endsAt;
      const office = (await ctx.db.query("capacityHolds").collect()).filter((row) => row.status === "held" && row.expiresAt > now && over(row));
      const online = (await ctx.db.query("bookingHolds").collect()).filter((row) => row.status === "held" && row.expiresAt > now && over(row));
      const visits = (await ctx.db.query("jobs").collect()).filter((row) => row.status === "scheduled" && over(row));
      return [...office, ...online].reduce((sum, row) => sum + row.crew, 0) + visits.length;
    });
    expect(crew).toBeLessThanOrEqual(1);
  }, 120_000);
});

describe("a time is sold only when Dispatch could ask somebody for it", () => {
  const cleanerOf = async (t: T) => (await t.run((ctx) => ctx.db.query("cleaners").first()))!._id;

  // Before the repair both sold the morning, and Dispatch then found nobody: "Cleaner 1 is booked into a training on the Calendar then."
  it("offers nothing while the only cleaner is in a training session on the Calendar", async () => {
    const t = start();
    const c = await bookingCompany(t, { ...ALPHA, cleaners: 1 });
    const owner = (await t.run((ctx) => ctx.db.query("members").first()))!._id;
    await c.as.mutation(api.calendarEvents.create, { companyId: c.companyId, kind: "training", title: "Refresher", startsAt: localInstant(TUESDAY, 8 * 60, TZ), endsAt: localInstant(TUESDAY, 12 * 60, TZ), memberIds: [], leadMemberId: owner, cleanerIds: [await cleanerOf(t)] });
    expect(await open(t, await onThePage(t, c, "visitor-1"))).toEqual(["12:00 PM", "1:00 PM", "2:00 PM"]);
    expect(await refusal(request(c, await officeDraft(c, 9 * 60)))).toMatch(/No cleaners are free/);
    const { bookingId } = await request(c, await officeDraft(c, 13 * 60));
    expect((await t.run((ctx) => ctx.db.get(bookingId)))?.status).toBe("confirmed");
  }, 60_000);

  // docs/integrations/jobber/phase-3.md: a linked cleaner on a Jobber visit is never booked over it. Only Dispatch kept to that.
  it("offers nothing while the only cleaner is on a visit in Jobber", async () => {
    const t = start();
    const c = await bookingCompany(t, { ...ALPHA, cleaners: 1 });
    const cleanerId = await cleanerOf(t);
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").first())!;
      const connectionId = await ctx.db.insert("connectorConnections", { companyId: c.companyId, system: "jobber", status: "connected", connectedBy: member._id, connectedAt: NOW });
      const row = { companyId: c.companyId, connectionId, accountId: "acct-1", parent: {}, fetchedAt: NOW };
      await ctx.db.insert("jobberRecords", { ...row, kind: "user", jobberId: "U1", name: "Cleaner 1", cleanerId });
      await ctx.db.insert("jobberRecords", { ...row, kind: "visit", jobberId: "V1", startsAt: localInstant(TUESDAY, 8 * 60, TZ), endsAt: localInstant(TUESDAY, 12 * 60, TZ), assignedUserIds: ["U1"] });
    });
    expect(await open(t, await onThePage(t, c, "visitor-1"))).toEqual(["12:00 PM", "1:00 PM", "2:00 PM"]);
    expect(await refusal(request(c, await officeDraft(c, 9 * 60)))).toMatch(/No cleaners are free/);
  }, 60_000);

  // Before the repair the office was told one cleaner was free, and Dispatch then said they had "another job within 30 minutes of this one".
  // The time between visits is the company's own rule: somebody at the company may still book closer, and is told what it means first.
  it("tells the office when a time leaves less than the company keeps between visits, and still lets a person book it", async () => {
    const t = start();
    const c = await bookingCompany(t, { ...ALPHA, cleaners: 1 });
    await request(c, await officeDraft(c, 9 * 60));
    await settle(t);
    const [visit] = (await records(t, c.companyId)).jobs;
    const cleanerId = await cleanerOf(t);
    await t.run((ctx) => ctx.db.insert("assignments", { companyId: c.companyId, jobId: visit!._id, cleanerId, status: "accepted", scope: "Standard clean", payCents: 0, offeredAt: NOW, respondBy: NOW + HOUR, respondedAt: NOW, jobStartsAt: visit!.startsAt }));
    // The first visit ends at 10:45, and 30 minutes are kept between visits.
    const shown = async (draft: { draftId: Id<"salesDrafts"> }) => (await c.as.query(api.sales.price, { companyId: c.companyId, draftId: draft.draftId })).capacity;
    const after = await officeDraft(c, 11 * 60 + 15);
    const close = await officeDraft(c, 11 * 60);
    const over = await officeDraft(c, 10 * 60 + 30);
    expect(await shown(after)).toMatchObject({ state: "tight", why: "Exactly 1 cleaner free after other commitments; this visit needs 1." });
    expect(await shown(after)).not.toHaveProperty("close");
    expect(await shown(close)).toMatchObject({ state: "tight", close: true, why: "This leaves less than the 30 minutes you keep between visits. Dispatch won't ask a cleaner for it by itself, so offer it from the visit." });
    expect((await shown(over))?.state).toBe("full");
    // A customer is never given the close time; the office may still choose it, and never one where the visits overlap.
    expect(await open(t, await onThePage(t, c, "visitor-1"))).not.toContain("11:00 AM");
    expect(await refusal(request(c, over))).toMatch(/No cleaners are free/);
    const { bookingId } = await request(c, close);
    expect((await t.run((ctx) => ctx.db.get(bookingId)))?.status).toBe("confirmed");
  }, 60_000);

  // Before the repair the quote page counted every free cleaner in the company, and the booking for the time the customer chose was refused.
  it("offers a quote's customer only times a cleaner who works in their ZIP code can take", async () => {
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
    const s = await agentSetup({ autonomous: true, cleaners: 2 });
    const [lena, rosa] = await s.t.run((ctx) => ctx.db.query("cleaners").collect());
    await s.t.run((ctx) => ctx.db.patch(rosa!._id, { serviceAreas: ["78799"] }));
    await s.t.run((ctx) => ctx.db.insert("timeOff", { companyId: s.companyId, cleanerId: lena!._id, startsAt: localInstant("2027-03-09", 8 * 60, TZ), endsAt: localInstant("2027-03-09", 13 * 60, TZ), createdAt: NOW } as never));
    await s.text(PROSPECT.phone, `Hi, a house cleaning please: 3 bedrooms and 2 bathrooms, in ${AREA}.`);
    await flush(s.t);
    const token = quoteLink(PROSPECT.phone);
    const page = (await s.t.query(api.quotePage.view, { token }))!;
    const morning = localInstant("2027-03-09", 9 * 60, TZ);
    const afternoon = localInstant("2027-03-09", 13 * 60, TZ);
    expect(page.times.map((time) => time.startsAt)).toContain(afternoon);
    expect(page.times.map((time) => time.startsAt)).not.toContain(morning);
    const accepted = await s.t.mutation(api.quotePage.accept, { token, hash: page.quote.hash!, name: "Maria Lopez", startsAt: afternoon, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: AREA }, access: "Key under the mat." });
    expect(accepted).toEqual({ status: "accepted", time: "chosen" });
    await flush(s.t);
    expect((await s.opportunities())[0]).toMatchObject({ stage: "won" });
  }, 60_000);

  // Before the repair the customer was sent back, and reminded, to choose from a page with no times on it.
  it("asks a person, not the customer, to settle a time when none is open", async () => {
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, `Hi, a house cleaning please: 3 bedrooms and 2 bathrooms, in ${AREA}.`);
    await flush(s.t);
    const token = quoteLink(PROSPECT.phone);
    const lena = (await s.t.run((ctx) => ctx.db.query("cleaners").first()))!;
    await s.t.run((ctx) => ctx.db.insert("timeOff", { companyId: s.companyId, cleanerId: lena._id, startsAt: NOW, endsAt: NOW + 40 * 24 * HOUR, createdAt: NOW } as never));
    const page = (await s.t.query(api.quotePage.view, { token }))!;
    expect(page.times).toEqual([]);
    await s.t.mutation(api.quotePage.accept, { token, hash: page.quote.hash!, name: "Maria Lopez", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: AREA }, access: "Key under the mat." });
    const before = s.textsTo(PROSPECT.phone).length;
    await flush(s.t);
    expect((await s.opportunities())[0]).toMatchObject({ nextBy: "owner", nextAction: expect.stringContaining("No time in the next two weeks is open for this visit") });
    expect(s.textsTo(PROSPECT.phone).slice(before).join(" ")).not.toMatch(/choose a time/);
  }, 60_000);
});

describe("Sales stops chasing a customer who has booked", () => {
  /** Dana asked Sales by email and was asked for details; a reminder is planned. */
  async function asked() {
    process.env.EMAIL_PROVIDER = "mock";
    process.env.MESSAGING_PROVIDER = "mock";
    vi.setSystemTime(NOW + 4 * HOUR);
    mockEmails.length = 0;
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    await readyMessaging(t, c.companyId, "Alpha Cleaning");
    await t.run(async (ctx) => {
      const profile = (await ctx.db.query("complianceProfiles").first())!;
      await ctx.db.patch(profile._id, { messaging: { ...profile.messaging, emailFromAddress: "hello@alpha.example" } });
      const row = (await ctx.db.get(c.companyId))!;
      await ctx.db.patch(c.companyId, { sales: { ...row.sales, firstBatchDecidedAt: Date.now() } });
    });
    for (const action of ["sales.reply_and_quote", "sales.follow_up", "sales.confirm_booking"]) await c.as.mutation(api.permissions.set, { companyId: c.companyId, action, level: "execute" });
    const { opportunityId } = await c.as.mutation(api.salesInquiries.create, { companyId: c.companyId, name: "Dana Whitfield", email: "dana@example.com", phone: "(617) 555-0199", kind: "residential", serviceKey: c.serviceKey, inquiry: "House cleaning quote please", channel: "email", consent: { source: "verbal", note: "Asked for a quote by email." }, clientKey: "inquiry-0001" });
    await flush(t);
    const deal = async () => (await t.run((ctx) => ctx.db.get(opportunityId)))!;
    const reminders = () => t.run((ctx) => ctx.db.query("salesFollowUps").collect());
    expect((await reminders()).map((row) => [row.purpose, row.status])).toEqual([["missing_info", "scheduled"]]);
    const chased = () => mockEmails.filter((mail) => mail.to === "dana@example.com" && /request with/.test(mail.subject)).length;
    expect(chased()).toBe(1);
    /** A working week goes by, with Sales looking again each day. */
    const week = async () => {
      for (let day = 0; day < 6; day += 1) {
        vi.setSystemTime(Date.now() + 24 * HOUR);
        await t.mutation(internal.salesAgent.sweep, {});
        await flush(t);
      }
    };
    return { t, c, deal, reminders, chased, week, customerId: (await deal()).customerId! };
  }

  // Before the repair Dana was emailed twice more for the details of a clean she had already booked, and Sales told the Owner she never answered.
  it.each([["with the same email", "dana@example.com"], ["with another email and the same phone and name", "dana.w@example.com"]])("when they book on the booking page %s", async (_how, email) => {
    const s = await asked();
    const token = await startBooking(s.t, s.c);
    await toAccepted(s.t, s.c, token, { email });
    await giveDetails(s.t, token);
    expect(await s.t.mutation(api.bookingSessions.confirm, { token })).toMatchObject({ ok: true });
    await flush(s.t);
    expect((await s.reminders()).map((row) => row.status)).toEqual(["stopped"]);
    // The request isn't closed for them: whether the visit covers it is a person's to say.
    expect(await s.deal()).toMatchObject({ stage: "qualifying", nextBy: "owner", nextAction: expect.stringMatching(/^Dana Whitfield booked a visit for Tue, Mar 2 at 8:00 AM on the booking page\. If that is what they asked for here, close this request\./) });
    await s.week();
    expect(s.chased()).toBe(1);
  }, 60_000);

  it("when the office books the visit itself", async () => {
    const s = await asked();
    const propertyId = await s.c.as.mutation(api.properties.create, { companyId: s.c.companyId, customerId: s.customerId, kind: "home", address: ADDRESS });
    await s.c.as.mutation(api.jobs.create, { companyId: s.c.companyId, customerId: s.customerId, propertyId, serviceType: "standard", scope: "Standard clean", priceCents: 14000, startsAt: localInstant("2027-03-09", 9 * 60, TZ), endsAt: localInstant("2027-03-09", 11 * 60, TZ) });
    expect((await s.reminders()).map((row) => row.status)).toEqual(["stopped"]);
    await s.week();
    expect(s.chased()).toBe(1);
  }, 60_000);

  it("when the office books them through a booking of its own", async () => {
    const s = await asked();
    const propertyId = await s.c.as.mutation(api.properties.create, { companyId: s.c.companyId, customerId: s.customerId, kind: "home", address: ADDRESS });
    const draftId = await s.c.as.mutation(api.sales.startDraft, { companyId: s.c.companyId, mode: "booking", customerId: s.customerId, propertyId, bookingKind: "one_time" });
    const { revision } = await s.c.as.mutation(api.sales.saveDraft, { companyId: s.c.companyId, draftId, revision: 0, body: { service: { key: s.c.serviceKey, input: { bedrooms: 2, bathrooms: 1 } }, schedule: { date: "2027-03-09", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" } } });
    await request(s.c, { draftId, revision });
    await flush(s.t);
    expect((await s.reminders()).map((row) => row.status)).toEqual(["stopped"]);
    await s.week();
    expect(s.chased()).toBe(1);
  }, 60_000);

  it("and keeps reminding somebody else", async () => {
    const s = await asked();
    const token = await startBooking(s.t, s.c);
    await s.t.mutation(api.bookingSessions.setContact, { token, firstName: "Sam", lastName: "Okafor", email: "sam@example.com", phone: "(617) 555-0142", textOk: false });
    await s.t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
    await s.t.mutation(api.bookingSessions.selectService, { token, serviceKey: s.c.serviceKey, addOns: [], answers: {} });
    await pickTime(s.t, token);
    await accept(s.t, token);
    await giveDetails(s.t, token);
    expect(await s.t.mutation(api.bookingSessions.confirm, { token })).toMatchObject({ ok: true });
    expect((await s.reminders()).map((row) => row.status)).toEqual(["scheduled"]);
  }, 60_000);
});

describe("a Sales plan comes when, and at the price, the client was told", () => {
  const spec = (patch = {}) => homeSpec({ modifiers: { ...homeSpec().modifiers, recurring: { enabled: true, options: [{ schedule: "every_14_days", discount: { kind: "percent", value: 10 } }] } }, ...patch });
  const wall = (at: number) => { const part = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(at)).map((row) => [row.type, row.value])); return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`; };

  /** A recurring booking the office took, confirmed, and paid for when it asks for payment up front. */
  async function plan(body: Record<string, unknown>, firstDeep = false) {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(as, companyId, spec());
    const deep = firstDeep ? await publish(as, companyId, spec({ name: "Deep clean", pricing: { ...homeSpec().pricing, baseCents: 30000 } })) : null;
    for (const name of ["Ana", "Bo"]) {
      const cleanerId = await dispatchCleaner(as, companyId, name, { shareBps: null });
      await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })) });
    }
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: AREA } });
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "recurring" });
    const { revision } = await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: 0, body: { service: { key, input: { bedrooms: 1, bathrooms: 1 } }, ...(deep ? { firstVisit: { mode: "different", service: { key: deep, input: { bedrooms: 1, bathrooms: 1 } } } } : {}), payment: { policy: "after_service" }, ...body } });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    const invoiceId = (await as.query(api.bookings.get, { companyId, bookingId })).booking.invoiceId;
    if (invoiceId) {
      const { totals } = (await t.run((ctx) => ctx.db.get(invoiceId)))!;
      await as.mutation(api.finance.recordPayment, { companyId, invoiceId, amountCents: totals.balanceCents, method: "cash", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: "paid-0001-0000" });
    }
    await settle(t);
    const planId = (await as.query(api.bookings.get, { companyId, bookingId })).booking.planId!;
    /** Every visit still to come, as the client would be told it. */
    const visits = () => t.run(async (ctx) => {
      const rows = await ctx.db.query("planVisits").withIndex("by_plan_date", (q) => q.eq("planId", planId)).collect();
      const jobs = await Promise.all(rows.map((row) => (row.jobId ? ctx.db.get(row.jobId) : null)));
      return jobs.filter((job) => job?.status === "scheduled").map((job) => ({ at: wall(job!.startsAt), cents: job!.priceCents, service: job!.serviceType, id: job!._id })).sort((a, b) => a.at.localeCompare(b.at));
    });
    return { t, as, companyId, key, planId, bookingId, invoiceId, visits };
  }
  const every = (kind: string, weekday: number) => ({ cadence: kind === "weekly" ? { kind, weekdays: [weekday] } : { kind, weekday }, billing: "per_visit" });

  // Before the repair a plan that began on the day the clocks change kept the minutes since midnight: every visit was made for 9:00.
  it.each([["2027-03-14", "forward"], ["2027-11-07", "back"]])("keeps 10:00 for a plan that begins on %s, the day the clocks go %s", async (date) => {
    if (date > "2027-04") vi.setSystemTime(Date.UTC(2027, 10, 1, 12));
    const p = await plan({ schedule: { date, arrivalMinute: 10 * 60, windowMinutes: 60 }, recurring: every("weekly", 0) });
    const made = await p.visits();
    expect(made[0]!.at).toBe(`${date} 10:00`);
    expect(new Set(made.map((visit) => visit.at.slice(11)))).toEqual(new Set(["10:00"]));
  }, 60_000);

  // Before the repair 11 PM on the night the clocks go forward was midnight of the next day.
  it("puts a late visit at its own hour on the night the clocks change", () => {
    for (const [date, minute, said] of [["2027-03-14", 23 * 60, "2027-03-14 23:00"], ["2027-03-14", 23 * 60 + 45, "2027-03-14 23:45"], ["2027-11-07", 23 * 60 + 30, "2027-11-07 23:30"], ["2027-07-04", 23 * 60, "2027-07-04 23:00"]] as const) expect(wall(localInstant(date, minute, TZ))).toBe(said);
  });

  // Before the repair the weeks were counted again from the day of the change, so the crew came on the weeks between. Calendar's
  // "Every upcoming visit" sends exactly this, with today's date.
  it.each([["every_2_weeks", ["2027-03-16", "2027-03-30", "2027-04-13", "2027-04-27"]], ["every_4_weeks", ["2027-03-30", "2027-04-27"]]])("keeps the weeks of a plan that comes %s when only its time of day changes", async (kind, days) => {
    const p = await plan({ schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, recurring: every(kind, 2) });
    vi.setSystemTime(Date.UTC(2027, 2, 8, 15));
    await p.as.mutation(api.plans.changeFuture, { companyId: p.companyId, planId: p.planId, effectiveFrom: "2027-03-08", arrivalMinute: 11 * 60, reason: "Moved in Calendar." });
    // Twice, as people do.
    await p.as.mutation(api.plans.changeFuture, { companyId: p.companyId, planId: p.planId, effectiveFrom: "2027-03-10", arrivalMinute: 12 * 60, reason: "Moved in Calendar." });
    expect((await p.visits()).map((visit) => visit.at).filter((at) => at > "2027-03-03")).toEqual(days.map((day) => `${day} 12:00`));
  }, 60_000);

  // Before the repair moving a series in Calendar priced it again from the catalog: an Owner raised a client's price without seeing it,
  // and a Manager's move waited on an approval while the screen said it was done.
  it("keeps the agreed price when only the time of day changes, whatever Services charges now", async () => {
    const p = await plan({ schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, recurring: every("weekly", 2) });
    await republish(p.as, p.companyId, p.key, spec({ pricing: { ...homeSpec().pricing, baseCents: 20000 } }));
    const manager = await addMember(p.t, p.as, p.companyId, "manager-1", "manager");
    expect(await manager.query(api.plans.changePreview, { companyId: p.companyId, planId: p.planId, effectiveFrom: "2027-03-09" })).toMatchObject({ currentPriceCents: 12000, newPriceCents: 12000, priceChanges: false, needsApproval: false });
    expect(await manager.mutation(api.plans.changeFuture, { companyId: p.companyId, planId: p.planId, effectiveFrom: "2027-03-09", arrivalMinute: 11 * 60, reason: "Moved in Calendar." })).toMatchObject({ applied: true, waitingForApproval: false });
    const made = await p.visits();
    expect(made.map((visit) => visit.at).slice(0, 3)).toEqual(["2027-03-02 09:00", "2027-03-09 11:00", "2027-03-16 11:00"]);
    expect(new Set(made.map((visit) => visit.cents))).toEqual(new Set([12000]));
    // A change to the work itself is priced from Services, as before.
    await p.as.mutation(api.plans.changeFuture, { companyId: p.companyId, planId: p.planId, effectiveFrom: "2027-03-16", quoteInput: { bedrooms: 2, bathrooms: 1 }, reason: "Added a bedroom" });
    expect((await p.visits()).map((visit) => visit.cents).slice(0, 3)).toEqual([12000, 12000, 22000]);
  }, 60_000);

  // Before the repair a change dated before the plan's first day sent a crew that week, and the deep clean the client had paid for was
  // cancelled and made again as an ordinary visit with no invoice.
  it("brings nothing forward and keeps the first visit the client paid for", async () => {
    const p = await plan({ schedule: { date: "2027-03-09", arrivalMinute: 9 * 60, windowMinutes: 60 }, recurring: every("weekly", 2), payment: { policy: "full" } }, true);
    const [paid] = await p.visits();
    expect(paid).toMatchObject({ at: "2027-03-09 09:00", cents: 30000, service: "Deep clean" });
    const change = (args: Record<string, unknown>) => p.as.mutation(api.plans.changeFuture, { companyId: p.companyId, planId: p.planId, effectiveFrom: "2027-03-02", reason: "Asked", ...args } as never);
    await change({ arrivalMinute: 11 * 60 });
    let made = await p.visits();
    expect(made.slice(0, 2)).toMatchObject([{ id: paid!.id, at: "2027-03-09 11:00", cents: 30000, service: "Deep clean" }, { at: "2027-03-16 11:00", cents: 12000, service: "Standard clean" }]);
    expect(await p.t.run((ctx) => ctx.db.get(p.invoiceId!))).toMatchObject({ jobId: paid!.id, status: "paid" });
    // On other days it goes with the series; a new price leaves it alone.
    await change({ cadence: { kind: "weekly", weekdays: [4] } });
    await change({ quoteInput: { bedrooms: 2, bathrooms: 1 } });
    made = await p.visits();
    expect(made.slice(0, 2)).toMatchObject([{ id: paid!.id, at: "2027-03-11 11:00", cents: 30000 }, { at: "2027-03-18 11:00", cents: 14000 }]);
    // One the office moved by itself stays where it was put.
    const job = (await p.t.run((ctx) => ctx.db.get(paid!.id)))!;
    await p.t.run((ctx) => ctx.db.patch(job._id, { startsAt: job.startsAt + 24 * HOUR, endsAt: job.endsAt + 24 * HOUR }));
    await change({ quoteInput: { bedrooms: 3, bathrooms: 1 } });
    expect((await p.visits())[0]).toMatchObject({ id: paid!.id, at: "2027-03-12 11:00" });
  }, 60_000);

  // Before the repair the Owner was told "The new price applies from 2027-03-16", and every visit kept the old one.
  it("does not say an approved price applies when the plan was changed after it was asked for", async () => {
    const p = await plan({ schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, recurring: every("weekly", 2) });
    const manager = await addMember(p.t, p.as, p.companyId, "manager-1", "manager");
    expect(await manager.mutation(api.plans.changeFuture, { companyId: p.companyId, planId: p.planId, effectiveFrom: "2027-03-16", quoteInput: { bedrooms: 2, bathrooms: 1 }, reason: "Added a bedroom" })).toMatchObject({ waitingForApproval: true });
    await p.as.mutation(api.plans.changeFuture, { companyId: p.companyId, planId: p.planId, effectiveFrom: "2027-03-09", arrivalMinute: 11 * 60, reason: "Later in the day" });
    const approval = (await p.t.run((ctx) => ctx.db.query("approvals").collect())).find((row) => row.proposal?.kind === "plan_change")!;
    const decided = await p.as.mutation(api.approvals.decide, { companyId: p.companyId, approvalId: approval._id, decision: "approved" });
    expect(decided).toMatchObject({ carriedOut: { ok: false, detail: expect.stringMatching(/changed after this was asked, so the new price wasn't applied/) } });
    expect(new Set((await p.visits()).map((visit) => visit.cents))).toEqual(new Set([12000]));
  }, 60_000);
});
