/**
 * One busy week at a simulated company, with things going wrong in it (convex/companySimulations.test.ts). What must be true
 * at the end is checked against the stand-ins for Stripe, Autumn and the texting service, not against what the app says.
 */
import { appendFileSync } from "node:fs";

import { afterEach, beforeEach, expect, vi } from "vitest";

import { api } from "../convex/_generated/api";
import type { Doc } from "../convex/_generated/dataModel";
import { mockCareModel } from "../convex/lib/clientCare/model";
import { setStripeTransportForTests } from "../convex/lib/finance/stripe";
import { mockOutbox, resetMockProvider } from "../convex/lib/messaging/provider";
import { accept, BOOKING_ENV, giveDetails, see, startBooking } from "./bookingHarness";
import { fakeStripe } from "./fakeStripe";
import { drainScheduled, HOUR, NOW, startWithLimits, type T } from "./harness";
import { DAY, everyFewMinutes, fillWeek, MINUTE, open, pass, reconcile, soon, strays, underway, until, type Simulation, type Workload } from "./simulationHarness";

/** A fresh backend for each test, held to Convex's limits, with every outside service a stand-in. */
export function simulated(): { t: T; stripe: ReturnType<typeof fakeStripe> } {
  const world = {} as { t: T; stripe: ReturnType<typeof fakeStripe> };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries({ ...BOOKING_ENV, MESSAGING_PROVIDER: "mock", EMAIL_PROVIDER: "mock", CARE_MODEL: "mock" })) vi.stubEnv(name, value);
    resetMockProvider();
    mockCareModel.calls = 0;
    world.stripe = fakeStripe();
    setStripeTransportForTests(world.stripe.fetch);
    world.t = startWithLimits();
  });
  afterEach(async () => {
    vi.useRealTimers();
    await drainScheduled(world.t);
    setStripeTransportForTests(null);
    resetMockProvider();
    vi.unstubAllEnvs();
  });
  return world;
}

/** One line of what a simulated week came to, kept when SIM_REPORT names a file. */
export const report = (row: Record<string, unknown>) => {
  if (process.env.SIM_REPORT) appendFileSync(process.env.SIM_REPORT, `${JSON.stringify(row)}\n`);
};

/** People on the booking page who all want the same time, two more of them than there are cleaners for it. */
async function rush(s: Simulation) {
  const { t } = s;
  const people = [];
  for (let i = 0; i < s.load.cleaners + 2; i += 1) {
    const token = await startBooking(t, s.c, "02108", `rush-${s.load.handle}-${i}`);
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Rush", lastName: `Visitor ${i}`, email: `rush-${i}@example.com`, phone: `+1508555${String(3100 + i)}`, textOk: false });
    await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: s.c.serviceKey, addOns: [], answers: {} });
    people.push(token);
  }
  // A Sunday three weeks on, when nothing is booked yet: everyone is shown the same open time.
  const days = (await t.query(api.bookingSessions.days, { token: people[0]! }))!.days.filter((day) => day.available);
  const date = days.at(-1)!.date;
  const slot = (await t.query(api.bookingSessions.slots, { token: people[0]!, date }))!.find((row) => row.available)!;
  const answers = await Promise.all(people.map((token) => t.mutation(api.bookingSessions.chooseTime, { token, startsAt: slot.startsAt })));
  const won = people.filter((_, i) => "ok" in answers[i]! && (answers[i] as { ok: boolean }).ok);
  expect(won, "as many got the time as there are cleaners for it").toHaveLength(s.load.cleaners);
  for (const [i, token] of won.entries()) {
    await accept(t, token);
    await giveDetails(t, token, { line1: `${i + 1} Park St`, city: "Boston", region: "MA", postalCode: "02108" });
    expect(await t.mutation(api.bookingSessions.confirm, { token } as never)).toMatchObject({ ok: true });
  }
  await soon(t, 6);
  const made = (await s.visits()).filter((job) => job.startsAt === slot.startsAt && job.status !== "cancelled");
  for (const token of won) expect((await see(t, token)).status).toBe("confirmed");
  expect(made.length, "a visit for each of them, and no more").toBe(won.length);
}

/** The week itself: cleaners asked, a rush on one time, drop-outs, moves, a texting outage, complaints, declined cards and lost notices. */
export async function week({ t, stripe }: { t: T; stripe: ReturnType<typeof fakeStripe> }, load: Workload) {
  const began = performance.now();
  // The $500,000 company starts the week almost out of AI credits.
  const s = await open(t, stripe, load, 0, load.handle === "harbor-home" ? 12 : 1000);
  await fillWeek(s);
  const inWeek = (job: Doc<"jobs">) => job.startsAt < NOW + 7 * DAY;
  const total = load.recurring + load.oneTime + load.rentals + load.offices;
  expect((await s.visits()).filter(inWeek)).toHaveLength(total);

  // ── Monday: Dispatch asks the cleaners. One offer in nine is turned down and goes to someone else ───────────
  await s.staff((n) => n % 9 === 0);
  const covered = async () => {
    const taken = new Set((await s.accepted()).map((row) => row.jobId));
    return (await s.visits()).filter((job) => inWeek(job) && job.status === "scheduled" && taken.has(job._id)).length;
  };
  const coveredOnMonday = await covered();

  // ── A rush on the booking page for one time ─────────────────────────────────────────────────────
  await rush(s);

  // ── Monday evening: cleaners drop out, and the office moves visits, while texting is down ─────────────────
  await until(t, NOW + 11 * HOUR);
  s.outage(true);
  const jobs = new Map((await s.visits()).map((job) => [job._id, job]));
  const agreed = (await s.accepted()).filter((row) => inWeek(jobs.get(row.jobId)!));
  const dropping = agreed.filter((_, i) => i % 12 === 3 || (load.handle === "fresh-start" && i === 0));
  for (const row of dropping) await t.mutation(api.links.cannotAttendJob, { token: s.jobTokens.get(row._id)!, reason: "My car broke down" });
  const moving = agreed.filter((row, i) => i % 15 === 5 && !dropping.includes(row)).map((row) => jobs.get(row.jobId)!);
  for (const job of moving) {
    const to = { startsAt: job.startsAt + HOUR, endsAt: job.endsAt + HOUR };
    const seen = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: job._id, ...to });
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: job._id, ...to, version: seen.version, client: "notify" });
    // Pressed twice, or by a second person who still saw the old time: nothing moves again.
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId: job._id, ...to, version: seen.version } as never).catch(() => undefined);
  }
  await pass(t, 20 * MINUTE);
  s.outage(false);
  await pass(t, 40 * MINUTE, 10 * MINUTE, () => s.answerOffers());
  await s.staff();
  const coveredAfterChanges = await covered();

  // ── The visits, and the money ──────────────────────────────────────────────────────────────
  const complaints: string[] = [];
  let done = 0;
  let declined = 0;
  const going = new Map((await s.accepted()).map((row) => [row.jobId, row]));
  for (const job of (await s.visits()).filter(inWeek)) {
    const crew = going.get(job._id);
    if (!crew) continue;
    if (job.startsAt - 2 * HOUR > Date.now()) {
      await until(t, job.startsAt - 2 * HOUR);
      await everyFewMinutes(t);
    }
    await s.clean(crew, job, done % 14 === 6 ? { incomplete: "The client asked me to leave the office" } : {});
    vi.setSystemTime(Math.max(Date.now(), job.startsAt + 2 * HOUR));
    await s.close(job._id);
    await soon(t, 3);
    done += 1;
    const place = s.places.find((row) => row.customerId === job.customerId)!;
    // Every eleventh client complains by text, the same evening.
    if (done % 11 === 4) {
      complaints.push(job._id);
      await s.text(place.phone, "The bathroom was still dirty and the kitchen floor is sticky. I am not happy with this clean.");
      await soon(t, 4);
    }
    const invoiceId = await s.bill(job._id);
    if (done % 10 === 9) continue; // not paid this week
    if (done % 6 === 5) {
      const invoice = (await t.run((ctx) => ctx.db.get(invoiceId)))!;
      const check = { companyId: s.companyId, invoiceId, amountCents: invoice.totals.balanceCents, method: "check" as const, receivedOn: new Date(Date.now() - 6 * HOUR).toISOString().slice(0, 10), reference: null, note: null, confirmedReceived: true, clientKey: s.key("check") };
      await s.as.mutation(api.finance.recordPayment, check);
      expect(await s.as.mutation(api.finance.recordPayment, check)).toMatchObject({ repeated: true });
      continue;
    }
    let pay = await s.startPaying(invoiceId);
    if (done % 7 === 2) {
      declined += 1;
      stripe.settle(pay.intent!.id, "declined");
      await s.notice(pay.intent!.id, "payment_intent.payment_failed");
      expect((await t.run((ctx) => ctx.db.get(invoiceId)))!.totals.paidCents, "a declined card paid nothing").toBe(0);
      pay = await s.startPaying(invoiceId);
    }
    stripe.settle(pay.intent!.id, "succeeded");
    // Stripe's notice comes twice; for one payment in eight it is lost and nobody comes back to the page.
    if (done % 8 !== 3) await s.notice(pay.intent!.id, "payment_intent.succeeded", 2);
  }

  // ── Everyone writes at once ───────────────────────────────────────────────────────────────
  const asking = s.places.slice(0, Math.min(20, s.places.length));
  await Promise.all(asking.map((place, i) => s.text(place.phone, ["What time are you coming next week?", "Can we move my next visit to Thursday?", "Do you bring your own supplies?", "How much is my balance?"][i % 4]!)));
  const quiet = s.places.at(-1)!;
  const before = mockOutbox.length;
  await s.text(quiet.phone, "STOP");
  await pass(t, 90 * MINUTE, 30 * MINUTE);
  await pass(t, 2 * DAY, DAY);

  // ── What must be true ─────────────────────────────────────────────────────────────────────
  const books = await reconcile(s);
  expect(await underway(t), "work that says it is under way, two days after the last thing happened").toEqual([]);
  expect(await strays(t), "a row that points at another company").toEqual([]);

  // Every visit was either done, or is with the office to decide: none was quietly left.
  const tasks = await s.rows("tasks");
  const left = (await s.visits()).filter((job) => inWeek(job) && job.status === "scheduled");
  expect(done + left.length, "every visit in the week is accounted for").toBe(total);
  for (const job of left) expect(tasks.filter((row) => row.agent === "dispatch" && row.about?.id === job._id).map((row) => row.status), "an uncovered visit is with the office").toEqual(expect.arrayContaining([expect.stringMatching(/needs_decision|open/)]));

  // Everyone who wrote has one request a person or Care is answering, and each complaint has one case, on its own visit.
  const requests = await s.rows("careRequests");
  for (const place of asking) expect(requests.filter((row) => row.customerId === place.customerId).length, "a client who wrote has a request").toBeGreaterThan(0);
  const cases = (await s.rows("qualityCases")).filter((row) => row.origin === "sms");
  expect(cases.map((row) => row.jobId).sort(), "one case for each complaint, on the visit it is about").toEqual(complaints.sort());
  const aboutComplaints = requests.filter((row) => row.qualityCaseId);
  expect(aboutComplaints.map((row) => row.jobId).sort(), "Care has a request for each complaint").toEqual(complaints.sort());
  expect(aboutComplaints.filter((row) => row.status === "resolved"), "a complaint closed by itself").toEqual([]);

  // Nothing was sent to the client who wrote STOP, beyond the one answer that says so.
  const stopped = mockOutbox.slice(before).filter((row) => row.to === quiet.phone);
  expect(stopped.length, "texts after STOP").toBeLessThanOrEqual(1);

  const paid = books.payments.filter((row) => row.status === "succeeded").reduce((sum, row) => sum + row.amountCents, 0) / 100;
  report({ company: load.name, visits: total, coveredOnMonday, dropped: dropping.length, moved: moving.length, coveredAfterChanges, visitsDone: done, withTheOffice: left.length, declinedCards: declined, paid, complaints: complaints.length, messages: books.messages.length, creditsUsed: books.charged, aiReadings: mockCareModel.calls, seconds: Math.round((performance.now() - began) / 1000) });
}
