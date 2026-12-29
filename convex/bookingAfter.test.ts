/**
 * @vitest-environment edge-runtime
 *
 * What a customer does once they have booked, and where the crew is sent: a new way in reaches every visit still to come, a
 * second message to the office is never lost, and another apartment in the same building is another place.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, ADDRESS, ALPHA, BOOKING_ENV, bookingCompany, choosePolicy, connectStripe, giveDetails, records, see, startBooking, toAccepted } from "../tests/bookingHarness";
import { fakeStripe } from "../tests/fakeStripe";
import { NOW, start, type T } from "../tests/harness";
import { acceptPair, chooseOn, chooseSecond, openDay, pairShop, planShop, repeatSpec, secondDaysOpen, toCalendar, toPair } from "../tests/offerHarness";
import { api } from "./_generated/api";
import { unitOf } from "./lib/booking/handoff";
import { setStripeTransportForTests } from "./lib/finance/stripe";

vi.setConfig({ testTimeout: 30_000 });
const soon = async (t: T) => {
  for (let i = 0; i < 8; i += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
};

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

const OLD = "Key under the mat, code 4471";
const NEW = "The lock was changed. New code 9920.";

async function booked(t: T, c: Awaited<ReturnType<typeof bookingCompany>>, line2?: string) {
  const token = await startBooking(t, c);
  await toAccepted(t, c, token);
  await giveDetails(t, token, { ...ADDRESS, ...(line2 ? { line2 } : {}) } as typeof ADDRESS);
  expect(await t.mutation(api.bookingSessions.confirm, { token })).toMatchObject({ ok: true });
  await soon(t);
  return token;
}

describe("a new way in", () => {
  it("reaches both of two visits sold together, and the property this booking made", async () => {
    const { t, c } = await pairShop();
    await choosePolicy(c, null);
    const token = await toPair(t, c);
    await chooseOn(t, token, await openDay(t, token, 2));
    await chooseSecond(t, token, (await secondDaysOpen(t, token))[1]!);
    await acceptPair(t, token);
    await giveDetails(t, token);
    expect(await t.mutation(api.bookingSessions.confirm, { token })).toMatchObject({ ok: true });
    await t.mutation(api.bookingSessions.updateAccess, { token, notes: "Ring the bell." });
    await t.mutation(api.bookingSessions.updateAccess, { token, notes: NEW });
    const got = await records(t, c.companyId);
    expect(got.jobs).toHaveLength(2);
    for (const job of got.jobs) {
      expect(job.instructions).toContain(NEW);
      expect(job.instructions).not.toContain("Ring the bell.");
    }
    expect(got.properties.map((p) => p.accessInstructions)).toEqual([NEW]);
  });

  it("reaches a plan's visits already booked and the ones it books later", async () => {
    const stripe = fakeStripe();
    setStripeTransportForTests(stripe.fetch);
    const { t, c } = await planShop(repeatSpec(), { collect: "link" });
    await connectStripe(c, stripe, () => t.finishAllScheduledFunctions(vi.runAllTimers));
    await choosePolicy(c, null);
    const token = await toCalendar(t, c, { schedule: "every_14_days" });
    await chooseOn(t, token, await openDay(t, token, 1));
    await accept(t, token);
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.allowAutopay, { token, allow: true, hash: (await see(t, token)).autopay!.hash });
    expect(await t.mutation(api.bookingSessions.confirm, { token })).toMatchObject({ ok: true });
    await soon(t);
    const before = await records(t, c.companyId);
    expect(before.jobs.length).toBeGreaterThan(1);
    const [old] = await t.run((ctx) => ctx.db.query("servicePlans").collect());
    await t.mutation(api.bookingSessions.updateAccess, { token, notes: NEW });
    for (const job of (await records(t, c.companyId)).jobs) expect(job.instructions).toContain(NEW);
    const [plan] = await t.run((ctx) => ctx.db.query("servicePlans").collect());
    expect(plan!.scopeNote).toContain(NEW);
    expect(plan!.scopeNote.length).toBeLessThanOrEqual(1000);
    // Somebody with the plan open looks again before saving the old note over it.
    expect(plan!.revision).toBe(old!.revision + 1);
  });

  it("changes nothing the company wrote itself, and says so when there is no visit left to change", async () => {
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    const token = await booked(t, c);
    const [property] = (await records(t, c.companyId)).properties;
    expect(property!.accessInstructions).toContain(OLD);
    await t.run((ctx) => ctx.db.patch(property!._id, { accessInstructions: "Ask the doorman for Dana." }));
    await t.mutation(api.bookingSessions.updateAccess, { token, notes: NEW });
    const got = await records(t, c.companyId);
    expect(got.jobs[0]!.instructions).toContain(NEW);
    expect(got.properties[0]!.accessInstructions).toBe("Ask the doorman for Dana.");
    await t.run((ctx) => ctx.db.patch(got.jobs[0]!._id, { status: "cancelled" }));
    await expect(t.mutation(api.bookingSessions.updateAccess, { token, notes: "Another code." })).rejects.toThrow(/contact the company/);
    expect((await records(t, c.companyId)).sessions[0]!.accessNotes).toBe(NEW);
  });
});

describe("asking for a change", () => {
  it("tells the office every message once, in full", async () => {
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    const token = await booked(t, c);
    const ask = (message: string) => t.mutation(api.bookingSessions.requestChange, { token, kind: "other", message });
    const asked = async () => (await records(t, c.companyId)).tasks.filter((task) => task.key?.startsWith("booking-change:")).map((task) => task.nextAction);
    const long = `Could we move it to the afternoon? ${"We have a delivery. ".repeat(20)}`.trim();
    await ask(long);
    await ask(long);
    expect(await asked()).toEqual([long]);
    await ask("Please cancel it instead.");
    expect(await asked()).toEqual([long, "Please cancel it instead."]);
    // Longer than a task can say is refused, not cut off while the page says it was sent.
    await expect(ask("x".repeat(501))).rejects.toThrow(/at most 500/);
    for (const more of ["one", "two", "three"]) await ask(more);
    await expect(ask("four")).rejects.toThrow(/contact the company directly/);
    expect(await asked()).toHaveLength(5);
  });
});

describe("another apartment in the same building", () => {
  it("is a place of its own, and the same one written another way isn't", async () => {
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    await booked(t, c, "Apt 2A");
    await booked(t, c, "Apt 2B");
    await booked(t, c, "#2b");
    const { jobs, properties } = await records(t, c.companyId);
    expect(properties.map((p) => p.address.line2)).toEqual(["Apt 2A", "Apt 2B"]);
    expect(jobs.map((job) => job.propertyId)).toEqual([properties[0]!._id, properties[1]!._id, properties[1]!._id]);
    for (const job of jobs) expect(job.instructions).not.toContain("check before the visit");
  });

  it("is the same home when only one of them names it, and the crew is told", async () => {
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    await booked(t, c);
    await booked(t, c, "Apt 7");
    const { jobs, properties } = await records(t, c.companyId);
    expect(properties).toHaveLength(1);
    expect(jobs[0]!.instructions).not.toContain("check before the visit");
    expect(jobs[1]!.instructions).toContain("They gave the address as 12 Beacon St, Apt 7, Boston, MA 02108. The property on file says no apartment or unit: check before the visit.");
  });

  it("reads a unit however it is typed", () => {
    for (const same of ["Apt 4B", "apt. 4b", "Apartment 4B", "Unit 4b", "#4B", "# 4-B", "4B", "apt4b", "Suite 4B", "No. 4B"]) expect(unitOf(same), same).toBe("4b");
    expect([unitOf(undefined), unitOf("  ")]).toEqual(["", ""]);
    expect(unitOf("Apt 14B")).not.toBe(unitOf("Apt 4B"));
  });
});
