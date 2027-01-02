/**
 * @vitest-environment edge-runtime
 *
 * The notices around the visit itself (docs/notifications/01-matrix.md): a booking made or left, a time held for a deposit,
 * the office's own notices, a recurring plan, a cleaner's assignment and pay, asking how it went, and standing aside for a
 * workflow of the company's own. Each from the place it really starts, with the two switches that hold it back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ALPHA, BOOKING_ENV, bookingCompany, editForm, giveDetails, records, startBooking, toAccepted, type BookingCompany } from "../tests/bookingHarness";
import { addMember, company, dispatchCleaner, dispatchJob, HOUR, JOB_START, NOW, refusal, start, type T } from "../tests/harness";
import { chooseNotices, CLIENT_EMAIL, emailsTo, look, MINUTE, obligations, openTasks, pass, reachable, textsTo } from "../tests/noticesHarness";
import { CUSTOMER_PHONE, DAY, retentionSetup } from "../tests/retentionHarness";
import { homeSpec, publish } from "../tests/salesHarness";
import { studio } from "../tests/workflowHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmailOutbox } from "./lib/email/provider";
import { mockEmails, mockNotices } from "./lib/messaging/email";
import { mockOutbox, resetMockProvider } from "./lib/messaging/provider";
import { cleanerPayment } from "./lib/notices/crew";
import { tellPlanChanged, type PlanChange } from "./lib/notices/visitChange";
import { templateOf } from "./lib/workflows/custom/templates";
import type { Definition } from "./lib/workflows/custom/types";

vi.setConfig({ testTimeout: 40_000 });

const ENV = { ...BOOKING_ENV, EMAIL_PROVIDER: "mock", MESSAGING_PROVIDER: "mock" };
const kept: Record<string, string | undefined> = {};
beforeEach(() => {
  vi.useFakeTimers();
  // Monday, March 1, 2027, 10 AM in Boston and 9 AM in Chicago.
  vi.setSystemTime(Date.UTC(2027, 2, 1, 15, 0));
  for (const [key, value] of Object.entries(ENV)) {
    kept[key] = process.env[key];
    process.env[key] = value;
  }
  resetMockProvider();
  mockEmails.length = 0;
  mockNotices.length = 0;
  mockEmailOutbox.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.VISIT_NOTICES;
  for (const key of Object.keys(ENV)) {
    if (kept[key] === undefined) delete process.env[key];
    else process.env[key] = kept[key];
  }
});
/** What is due now, without running the clock forward. */
const now = async (t: T) => {
  for (let i = 0; i < 6; i += 1) {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  }
};

// ── Booking ──────────────────────────────────────────────────────────────────────────────────────

describe("An online booking", () => {
  async function confirmed(t: T, c: BookingCompany) {
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "12 Beacon St", city: "Boston", region: "MA", postalCode: "02108" }, answers: { pets: "No pets", access: "Key under the mat" } });
    await t.mutation(api.bookingSessions.confirm, { token });
    await now(t);
    return token;
  }

  it("tells the office once, adds nothing to the customer's email, and repeats neither when confirmed again", async () => {
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    await chooseNotices(t, c.companyId, { office_booking_confirmed: { enabled: true } });
    const token = await confirmed(t, c);
    await t.mutation(api.bookingSessions.confirm, { token }).catch(() => null);
    await now(t);
    const all = await records(t, c.companyId);
    expect(all.messages.filter((row) => (row.notice?.event as string) === "booking_confirmed_online")).toHaveLength(1);
    expect(all.messages.filter((row) => row.purpose === "booking_confirmation")).toHaveLength(1);
    const [mail] = mockEmails;
    expect(mail.subject).toMatch(/^Your \w+day cleaning is confirmed with Alpha Cleaning$/);
    // The account's own legal name is never what a customer sees.
    expect(mail.html + mail.text + mail.fromName).not.toContain("Holdings");
  });

  it("the page after booking says how to prepare", async () => {
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    const token = await confirmed(t, c);
    const view = await t.query(api.bookingSessions.view, { token } as never) as { prep?: string | null };
    expect(view.prep).toMatch(/\w+/);
  });

  async function left(t: T, c: BookingCompany, marketing: boolean) {
    const token = await startBooking(t, c);
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: CLIENT_EMAIL, phone: "(617) 555-0199", textOk: false });
    const customerId = await c.as.mutation(api.customers.create, { companyId: c.companyId, name: "Dana Whitfield", kind: "home", email: CLIENT_EMAIL });
    if (marketing) await c.as.mutation(api.consent.record, { companyId: c.companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category: "marketing", status: "granted", source: "web_form", evidence: "Ticked the box." });
    await now(t);
    return token;
  }

  it("an unfinished booking is reminded once, only with a yes to marketing, and never once finished", async () => {
    for (const marketing of [true, false]) {
      mockEmails.length = 0;
      const t = start();
      const c = await bookingCompany(t, ALPHA);
      await t.run(async (ctx) => {
        const settings = (await ctx.db.query("bookingSettings").withIndex("by_company", (q) => q.eq("companyId", c.companyId)).first())!;
        await ctx.db.patch(settings._id, { profile: { ...settings.profile, mailingAddress: "10 Main St, Boston, MA 02108" } });
      });
      await editForm(c, (def) => void (def.behavior.offerRecovery = true));
      await chooseNotices(t, c.companyId, { booking_recovery: { enabled: true, minutes: 240 } });
      await left(t, c, marketing);
      const sweep = async () => {
        await t.mutation(internal.notices.remindUnfinishedBookings, { now: Date.now() });
        await now(t);
      };
      vi.setSystemTime(Date.now() + 3 * HOUR);
      await sweep();
      expect(mockEmails).toHaveLength(0);
      vi.setSystemTime(Date.now() + 2 * HOUR);
      await sweep();
      await sweep();
      expect(mockEmails, `marketing ${marketing}`).toHaveLength(marketing ? 1 : 0);
      if (marketing) {
        expect(mockEmails[0].text).toContain("10 Main St");
        expect(mockEmails[0].headers?.["List-Unsubscribe"]).toBeTruthy();
      }
    }
  });
});

describe("The office's own notices", () => {
  async function request(rules: Parameters<typeof chooseNotices>[2], sameDay: boolean) {
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    await editForm(c, (def) => {
      def.behavior.mode = "estimate_request";
      def.behavior.paymentPolicyId = null;
      def.behavior.notifyOfficeOnRequest = true;
      def.behavior.acknowledgeCustomer = false;
    });
    const manager = await addMember(t, c.as, c.companyId, "manager-a", "manager");
    void manager;
    await chooseNotices(t, c.companyId, rules);
    const token = await startBooking(t, c);
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: CLIENT_EMAIL, phone: "(617) 555-0199", textOk: false });
    await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.sendRequest, { token });
    if (sameDay) await t.run(async (ctx) => {
      const session = (await ctx.db.query("bookingSessions").first())!;
      await ctx.db.patch(session._id, { schedule: { ...(session.schedule ?? { date: "2027-03-01", arrivalMinute: 900, windowMinutes: 60 }), date: "2027-03-01" } as never });
    });
    await now(t);
    return { t, c };
  }

  it("an ordinary request is one email to each person who takes them, with nothing the customer wrote", async () => {
    const { t, c } = await request({}, false);
    const mail = mockNotices.filter((row) => /request/i.test(row.subject));
    expect(mail.length).toBeGreaterThan(0);
    expect(new Set(mail.map((row) => row.to)).size).toBe(mail.length);
    expect(mail[0].html!).not.toMatch(/555-0199|Key under|dana@example/);
    expect(await openTasks(t, c.companyId, /request/i)).toHaveLength(1);
  });

  it("turned off for the company, nobody is told and the to-do is still made", async () => {
    const { t, c } = await request({ office_request: { enabled: false }, office_urgent_request: { enabled: false } }, false);
    expect(mockNotices.filter((row) => /request/i.test(row.subject))).toEqual([]);
    expect(await openTasks(t, c.companyId, /request/i)).toHaveLength(1);
  });

  it("an urgent one nobody picks up is raised once more, and not after somebody has", async () => {
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    await chooseNotices(t, c.companyId, { office_urgent_request: { enabled: true, minutes: 30 } });
    const token = await startBooking(t, c);
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: CLIENT_EMAIL, phone: "(617) 555-0199", textOk: false });
    const sessionId = (await records(t, c.companyId)).sessions[0]._id as Id<"bookingSessions">;
    await t.run(async (ctx) => {
      await ctx.db.patch(sessionId, { status: "requested" });
      await ctx.db.insert("tasks", { companyId: c.companyId, agent: "sales", title: "New booking request from Dana Whitfield", key: `booking-request:${sessionId}`, completionCondition: "Answered", status: "open", dueAt: Date.now() + HOUR, createdAt: Date.now() });
    });
    const notices = async () => (await records(t, c.companyId)).messages.filter((row) => (row.notice?.event as string) === "urgent_request").length;
    expect(await t.mutation(internal.notices.requestCheck, { sessionId })).toBe(true);
    await t.mutation(internal.notices.requestCheck, { sessionId });
    await now(t);
    expect(await notices()).toBe(1);
    await t.run(async (ctx) => {
      const task = (await ctx.db.query("tasks").collect()).find((row) => row.key === `booking-request:${sessionId}`)!;
      await ctx.db.patch(task._id, { withPersonSince: Date.now() });
    });
    expect(await t.mutation(internal.notices.requestCheck, { sessionId })).toBe(false);
  });
});

// ── A time held for a deposit ────────────────────────────────────────────────────────────────────

describe("A time held for a deposit", () => {
  async function held() {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const key = await publish(as, companyId, homeSpec());
    await dispatchCleaner(as, companyId, "Cleaner 1");
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: CLIENT_EMAIL });
    await as.mutation(api.consent.record, { companyId, recipient: { kind: "customer", id: customerId }, channel: "email", category: "operational", status: "granted", source: "web_form", evidence: "Booking form." });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
    const { revision } = await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: 0, body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-09", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "deposit", depositCents: 5000 } } });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    const hold = async () => (await t.run((ctx) => ctx.db.query("capacityHolds").collect())).find((row) => row.bookingId === bookingId)!;
    await now(t);
    mockEmails.length = 0;
    return { t, as, companyId, bookingId, customerId, hold };
  }

  it("says when it ends, once, from the hold's own time, and that it ended only when it has", async () => {
    const s = await held();
    const hold = await s.hold();
    expect(hold.status).toBe("held");
    await chooseNotices(s.t, s.companyId, { hold_expiring: { enabled: true, sms: false, minutes: 60 }, hold_released: { enabled: true, sms: false } });
    // Long enough a hold for its reminder to be worth sending.
    const ends = Date.UTC(2027, 2, 2, 20, 0);
    await s.t.run((ctx) => ctx.db.patch(hold._id, { expiresAt: ends }));
    vi.setSystemTime(ends - 50 * MINUTE);
    for (let i = 0; i < 3; i += 1) await s.t.mutation(internal.bookings.sweep, {});
    await now(s.t);
    expect(emailsTo()).toHaveLength(1);
    expect(emailsTo()[0].subject).toBe("Alpha Cleaning is holding your time until 2 PM on Tuesday, March 2");
    expect(emailsTo()[0].html).toMatch(/Pay the deposit/);
    // Nothing about the hold changed because of it.
    expect((await s.hold()).expiresAt).toBe(ends);
    vi.setSystemTime(ends + MINUTE);
    for (let i = 0; i < 3; i += 1) await s.t.mutation(internal.bookings.sweep, {});
    await now(s.t);
    expect((await s.hold()).status).not.toBe("held");
    expect(emailsTo()).toHaveLength(2);
    expect(emailsTo()[1].text).toContain("is no longer holding Tuesday, March 9");
  });

  it("says nothing once the deposit is paid", async () => {
    const s = await held();
    const hold = await s.hold();
    await chooseNotices(s.t, s.companyId, { hold_expiring: { enabled: true, sms: false, minutes: 60 }, hold_released: { enabled: true, sms: false } });
    const ends = Date.UTC(2027, 2, 2, 20, 0);
    await s.t.run((ctx) => ctx.db.patch(hold._id, { expiresAt: ends }));
    const invoiceId = (await s.as.query(api.bookings.get, { companyId: s.companyId, bookingId: s.bookingId })).booking.invoiceId!;
    await s.as.mutation(api.finance.recordPayment, { companyId: s.companyId, invoiceId, amountCents: 5000, method: "cash", receivedOn: "2027-03-01", reference: null, note: null, confirmedReceived: true, clientKey: "deposit-0001" });
    await now(s.t);
    mockEmails.length = 0;
    vi.setSystemTime(ends - 50 * MINUTE);
    await s.t.mutation(internal.bookings.sweep, {});
    vi.setSystemTime(ends + MINUTE);
    await s.t.mutation(internal.bookings.sweep, {});
    await now(s.t);
    expect(emailsTo().filter((row) => /holding/.test(row.subject))).toEqual([]);
  });
});

// ── A recurring plan ─────────────────────────────────────────────────────────────────────────────

const SALES_WEEKLY = (key: string) => ({ service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" }, recurring: { cadence: { kind: "weekly", weekdays: [2] }, billing: "per_visit" } }) as const;

describe("A recurring plan", () => {
  async function plan() {
    const s = await reachable();
    await publish(s.as, s.companyId, homeSpec());
    const serviceId = await s.t.run(async (ctx) => (await ctx.db.query("services").first())!._id);
    return { ...s, serviceId };
  }

  it("previews exactly what pausing it would send, and sends that one message for all its visits", async () => {
    const s = await plan();
    const { planId } = (await s.as.mutation(api.servicePlans.create, { companyId: s.companyId, customerId: s.customerId, propertyId: s.place.propertyId, serviceId: s.serviceId, kind: "recurring", quoteInput: { bedrooms: 3, bathrooms: 2 }, cadence: "every_7_days", startsOn: "2027-03-02", startTime: "10:00", arrivalWindowMinutes: 60, start: true }));
    await now(s.t);
    const data = await s.as.query(api.servicePlans.affected, { companyId: s.companyId, planId, from: "2027-03-08", until: "2027-03-20" });
    expect(data.visits).toHaveLength(2);
    const told = await s.as.query(api.servicePlans.changeNotice, { companyId: s.companyId, planId, kind: "pause", from: "2027-03-08", until: "2027-03-20" });
    expect(told.client.ready).toBe(true);
    mockOutbox.length = 0;
    const result = await s.as.mutation(api.servicePlans.pause, { companyId: s.companyId, planId, expectedRevision: data.revision, from: "2027-03-08", until: "2027-03-20", shown: data.visits.map((row) => row.id), client: "notify" });
    expect(result.customerNotice?.status).toBe("queued");
    await now(s.t);
    expect(textsTo()).toEqual([told.client.message!.body]);
    expect(textsTo()[0]).toBe("Hi Dana, Alpha Cleaning here. Your service is paused from Monday, March 8, and starts again on Saturday, March 20. These visits won't happen: Mar 9 and Mar 16. Reply here with any questions. Reply STOP to opt out.");
  });

  /** A weekly plan with visits on Mar 2, 9, 16 and 23, its client's messages held until sending hours. */
  async function early() {
    const s = await plan();
    const { planId } = (await s.as.mutation(api.servicePlans.create, { companyId: s.companyId, customerId: s.customerId, propertyId: s.place.propertyId, serviceId: s.serviceId, kind: "recurring", quoteInput: { bedrooms: 3, bathrooms: 2 }, cadence: "every_7_days", startsOn: "2027-03-02", startTime: "10:00", arrivalWindowMinutes: 60, start: true }));
    await now(s.t);
    // 5 AM in Chicago, the next day: too early to text anyone.
    vi.setSystemTime(NOW - HOUR + 24 * HOUR);
    mockOutbox.length = 0;
    const revision = async () => (await s.t.run((ctx) => ctx.db.get(planId)))!.revision;
    const shown = async (from: string, until?: string) => (await s.as.query(api.servicePlans.affected, { companyId: s.companyId, planId, from, ...(until ? { until } : {}) })).visits.map((row) => row.id);
    const base = async () => ({ companyId: s.companyId, planId, expectedRevision: await revision(), client: "notify" as const });
    const morning = async () => {
      await pass(s.t, 4 * HOUR);
      return textsTo();
    };
    return {
      ...s, planId, morning,
      pause: async (from: string, until?: string) => s.as.mutation(api.servicePlans.pause, { ...(await base()), from, ...(until ? { until } : {}), shown: await shown(from, until) }),
      resume: async () => s.as.mutation(api.servicePlans.resume, await base()),
      end: async (from: string) => s.as.mutation(api.servicePlans.end, { ...(await base()), from, shown: await shown(from), reason: "They moved" }),
      retime: async (from: string, startTime: string) => s.as.mutation(api.servicePlans.changeSeries, { ...(await base()), from, startTime, shown: await shown(from) }),
      skip: async (day: string) => {
        const job = await s.t.run(async (ctx) => (await ctx.db.query("jobs").collect()).find((row) => row.planId === planId && row.planDate === day && row.status === "scheduled")!);
        return s.as.mutation(api.servicePlans.skipVisit, { ...(await base()), jobId: job._id });
      },
    };
  }
  const from = "Hi Dana, Alpha Cleaning here. ";
  // The first text to this customer, so it also says how to stop.
  const ask = " Reply here with any questions. Reply STOP to opt out.";

  it("paused and resumed before they heard: one text, about the visits that are really gone", async () => {
    const s = await early();
    expect((await s.pause("2027-03-08", "2027-03-20")).customerNotice?.status).toBe("held");
    await s.resume();
    // The days a pause took stay off after it is resumed, so there is something to say, and it isn't "paused".
    expect(await s.morning()).toEqual([`${from}These visits won't happen: Mar 9 and Mar 16. The rest of your visits stay as they are.${ask}`]);
  });

  it("paused, then ended, before they heard: only the end, with every visit it leaves out", async () => {
    const s = await early();
    await s.pause("2027-03-08", "2027-03-12");
    await s.end("2027-03-15");
    expect(await s.morning()).toEqual([`${from}Your recurring service is ending. These visits won't happen: Mar 9, Mar 16 and Mar 23.${ask}`]);
  });

  it("given another time twice before they heard: the last one, and only visits they knew of", async () => {
    const s = await early();
    await s.retime("2027-03-08", "13:00");
    await s.retime("2027-03-08", "15:00");
    const [text, ...more] = await s.morning();
    expect(more).toEqual([]);
    expect(text).toContain("between 3 and 4 PM");
    expect(text).not.toContain("1 and 2 PM");
    expect(text).toContain("This replaces the visits booked for Mar 9, Mar 16 and Mar 23.");
  });

  it("a skipped visit is still said beside newer news", async () => {
    const s = await early();
    await s.skip("2027-03-09");
    await s.retime("2027-03-15", "13:00");
    const [text, ...more] = await s.morning();
    expect(more).toEqual([]);
    expect(text).toContain("between 1 and 2 PM");
    expect(text).toContain("Your visit on Tuesday, March 9 won't happen.");
    expect(text).not.toContain("stay as they are");
  });

  it("heard that it paused, they hear that it starts again, in the words shown first", async () => {
    const s = await early();
    await s.pause("2027-03-08", "2027-03-20");
    expect(await s.morning()).toHaveLength(1);
    const shown = await s.as.query(api.servicePlans.changeNotice, { companyId: s.companyId, planId: s.planId, kind: "resume", from: "2027-03-02" });
    await s.resume();
    await now(s.t);
    expect(textsTo()).toEqual([textsTo()[0], shown.client.message!.body]);
    expect(textsTo()[1]).toContain("Your service starts again from Tuesday, March 2.");
  });

  it("shows, before the second change is made, the one message that will go", async () => {
    const s = await early();
    await s.pause("2027-03-08", "2027-03-20");
    const shown = await s.as.query(api.servicePlans.changeNotice, { companyId: s.companyId, planId: s.planId, kind: "end", from: "2027-03-22" });
    await s.end("2027-03-22");
    expect(await s.morning()).toEqual([shown.client.message!.body]);
    expect(shown.client.message!.body).toContain("Mar 9, Mar 16 and Mar 23");
  });

  /** A change made by nobody who was shown a message: an approval, or an agent. */
  const quietly = (s: Awaited<ReturnType<typeof early>>, change: PlanChange, revision: string, answered?: { name: string }) =>
    s.t.run(async (ctx) => {
      const own = (await ctx.db.get(s.companyId))!;
      return tellPlanChanged(ctx, own, { customerId: s.customerId, service: "Standard clean", change, timezone: own.timezone, planRef: `servicePlans:${s.planId}`, revision }, { actor: { kind: "system" } }, answered);
    });
  const skipped: PlanChange = { kind: "skip", date: Date.UTC(2027, 2, 30, 15) };

  it("a message somebody chose to send, stopped by a change nobody was asked about, becomes somebody's to do with the words", async () => {
    const s = await early();
    await s.pause("2027-03-08", "2027-03-20");
    // This company's notices don't go by themselves.
    await chooseNotices(s.t, s.companyId, {}, "off");
    for (let twice = 0; twice < 2; twice += 1) await quietly(s, skipped, "v2");
    expect(await s.morning()).toEqual([]);
    const tasks = await openTasks(s.t, s.companyId, /change to their service/);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].openQuestion).toContain("Mar 9 and Mar 16");
    expect(tasks[0].openQuestion).toContain("Tuesday, March 30");
  });

  it("Care's answer about one thing doesn't lose another they hadn't heard", async () => {
    const s = await early();
    await s.pause("2027-03-08", "2027-03-20");
    await quietly(s, skipped, "v2", { name: "Care" });
    const [text, ...more] = await s.morning();
    expect(more).toEqual([]);
    expect(text).toContain("Mar 9 and Mar 16");
    // With nothing older waiting, Care's answer is the whole of it.
    await quietly(s, { ...skipped, date: skipped.kind === "skip" ? skipped.date + 7 * DAY : 0 }, "v3", { name: "Care" });
    await now(s.t);
    expect(textsTo()).toHaveLength(1);
  });

  it("a Sales plan paused and resumed before they heard: its visits are back, so nothing is sent and nobody is asked", async () => {
    const s = await reachable({ email: CLIENT_EMAIL });
    const key = await publish(s.as, s.companyId, homeSpec());
    const { customerId } = s;
    const draftId = await s.as.mutation(api.sales.startDraft, { companyId: s.companyId, mode: "booking", customerId, propertyId: s.place.propertyId, bookingKind: "recurring" });
    const { revision } = await s.as.mutation(api.sales.saveDraft, { companyId: s.companyId, draftId, revision: 0, body: SALES_WEEKLY(key) });
    const { bookingId } = await s.as.mutation(api.bookings.request, { companyId: s.companyId, draftId, revision, sendLinks: false });
    await s.as.mutation(api.bookings.confirmNow, { companyId: s.companyId, bookingId });
    await now(s.t);
    const planId = (await s.as.query(api.bookings.get, { companyId: s.companyId, bookingId })).booking.planId!;
    vi.setSystemTime(NOW - HOUR + 24 * HOUR);
    const [texts, mails] = [mockOutbox.length, mockEmails.length];
    const paused = await s.as.mutation(api.plans.pause, { companyId: s.companyId, planId, from: "2027-03-08", until: "2027-03-20", reason: "Away", client: "notify" });
    expect(paused.cancelled).toBeGreaterThan(0);
    const shown = await s.as.query(api.plans.changeNotice, { companyId: s.companyId, planId, kind: "resume", from: "2027-03-03" });
    expect(shown.client).toMatchObject({ nothing: true, ready: false });
    await s.as.mutation(api.plans.resume, { companyId: s.companyId, planId, from: "2027-03-03", client: "notify" });
    await pass(s.t, 4 * HOUR);
    const heard = [...mockOutbox.slice(texts), ...mockEmails.slice(mails)].filter((row) => /paused|starts again|won't happen/.test("body" in row ? row.body : row.text));
    expect(heard).toEqual([]);
    expect((await obligations(s.t, s.companyId, "plan_changed")).map((row) => row.state).sort()).toEqual(["met", "superseded"]);
    expect(await openTasks(s.t, s.companyId, /change to their service/)).toEqual([]);
  });
});

// ── Cleaners ─────────────────────────────────────────────────────────────────────────────────────

describe("Cleaners", () => {
  it("an accepted assignment is emailed once, to that cleaner, with no pay and no access code", async () => {
    vi.setSystemTime(NOW + 2 * HOUR);
    const s = await reachable({ rules: { assignment_email: { enabled: true } } });
    await s.as.mutation(api.cleaners.update, { companyId: s.companyId, cleanerId: s.cleaners.Lena, email: "lena@example.com" });
    await s.t.run((ctx) => ctx.db.patch(s.place.propertyId, { accessInstructions: "Gate code 4471" }));
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await now(s.t);
    await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "cleaner", id: s.cleaners.Lena }, channel: "email", category: "operational", status: "granted", source: "staff", evidence: "Agreed when they joined." }).catch(() => null);
    const assignmentId = await s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId, cleanerId: s.cleaners.Lena, payCents: 9100, respondBy: Date.now() + 4 * HOUR });
    await s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId: (assignmentId as unknown as { assignmentId?: Id<"assignments"> }).assignmentId ?? (assignmentId as unknown as Id<"assignments">), answer: "accepted" });
    await now(s.t);
    const mail = emailsTo("lena@example.com");
    expect(mail).toHaveLength(1);
    expect(mail[0].subject).toBe("You're confirmed: Tuesday, March 2, at 10 AM");
    expect(mail[0].text + mail[0].html).not.toMatch(/4471|\$91|9100|Dana/);
    expect(mail[0].text).toContain("sent via Selestial");
    expect(mail[0].text).not.toContain("Powered by Selestial");
  });

  it("pay is told only from the Owner's confirmation, never from the test payouts, and names no amount", async () => {
    vi.setSystemTime(NOW + 2 * HOUR);
    const s = await reachable({ rules: { pay_sent: { enabled: true }, pay_problem: { enabled: true } } });
    const pay = (fields: Record<string, unknown>) =>
      s.t.run(async (ctx) => {
        const member = (await ctx.db.query("members").first())!;
        const id = await ctx.db.insert("teamPayments", { companyId: s.companyId, cleanerId: s.cleaners.Lena, parts: [], amountCents: 12345, method: "zelle", status: "paid", startedAt: Date.now(), paidOn: "2027-03-01", recordedBy: member._id, clientKey: `k-${Math.random()}`, createdAt: Date.now(), updatedAt: Date.now(), ...fields } as never);
        for (let i = 0; i < 2; i += 1) await cleanerPayment(ctx, id as Id<"teamPayments">, "pay_sent", { kind: "system" });
      });
    await pay({});
    await pay({ provider: { adapter: "test", operationKey: "op-1", state: "submitted", history: [] } });
    await now(s.t);
    expect(textsTo(s.phone.Lena)).toEqual(["Hi Lena, Alpha Cleaning here. We recorded your payment as paid on Monday, March 1. Ask us for your statement if you want the details."]);
    // Nothing tells Selestial that a payment of theirs failed, so that notice can't be turned on.
    expect(await refusal(s.as.mutation(api.notices.saveRule, { companyId: s.companyId, rule: "pay_problem", choice: { enabled: true }, expectedRevision: 1 }))).toContain("No payout provider");
  });

  it("a failed payment is told only when real money had left, once, and only where payouts are connected", async () => {
    vi.setSystemTime(NOW + 2 * HOUR);
    const s = await reachable({ rules: { pay_problem: { enabled: true } } });
    vi.stubEnv("CONVEX_CLOUD_URL", "https://made-up.convex.test");
    vi.stubEnv(`ACH_CONFIG_${s.companyId}`, JSON.stringify({ company: s.companyId, deployment: "https://made-up.convex.test", mode: "live", account: "fa_madeup", reserveCents: 1, maxRunCents: 1000, destinations: {} }));
    vi.stubEnv(`ACH_KEY_${s.companyId}`, "rk_live_madeup");
    try {
      const shown = async () => (await s.as.query(api.notices.overview, { companyId: s.companyId })).rules.find((row) => row.key === "pay_problem")!.state;
      expect(await shown()).toBe("ready");
      const provider = { adapter: "stripe_ach", operationKey: "op-1", history: [], ach: { mode: "live", account: "fa_madeup", recipient: "acct_madeup", bank: "usba_madeup", preference: "p", reserveCents: 1 } };
      const fails = (fields: Record<string, unknown>) =>
        s.t.run(async (ctx) => {
          const member = (await ctx.db.query("members").first())!;
          const id = await ctx.db.insert("teamPayments", { companyId: s.companyId, cleanerId: s.cleaners.Lena, parts: [], amountCents: 12345, method: "bank_transfer", status: "canceled", startedAt: Date.now(), recordedBy: member._id, clientKey: `k-${Math.random()}`, createdAt: Date.now(), updatedAt: Date.now(), ...fields } as never);
          for (let i = 0; i < 2; i += 1) await cleanerPayment(ctx, id as Id<"teamPayments">, "pay_problem", { kind: "system" });
        });
      // Stopped before it left: they were never told it was coming. Test money: nothing really happened.
      await fails({ provider: { ...provider, state: "failed", failure: "Not sent." } });
      await fails({ provider: { ...provider, state: "returned", ref: "obt_1", ach: { ...provider.ach, mode: "test" } } });
      await now(s.t);
      expect(textsTo(s.phone.Lena)).toEqual([]);
      await fails({ provider: { ...provider, state: "returned", ref: "obt_2" } });
      await now(s.t);
      expect(textsTo(s.phone.Lena)).toEqual(["Hi Lena, Alpha Cleaning here. A payment to you didn't go through. We're looking into it and will be in touch."]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// ── A workflow of the company's own ──────────────────────────────────────────────────────────────

describe("One owner for a client's reminders", () => {
  it("a visit a published workflow reminds is left to it, by name, and shown before a second one is turned on", async () => {
    vi.setSystemTime(NOW + 2 * HOUR);
    const s = await reachable({ rules: { reminder_day_before: { enabled: true } } });
    const w = studio(s as never);
    await w.enable();
    await w.live("Our own reminders", (templateOf("remind_visit") as { definition: Definition }).definition);
    const overview = await s.as.query(api.notices.overview, { companyId: s.companyId });
    expect(overview.rules.find((row) => row.key === "reminder_day_before")!.overlap.map((row) => row.name)).toEqual(["Our own reminders"]);
    expect(overview.rules.find((row) => row.key === "visit_moved")!.overlap).toEqual([]);
    const startsAt = JOB_START + 7 * DAY;
    const jobId = await dispatchJob(s.as, s.companyId, s.place, { startsAt, endsAt: startsAt + 2 * HOUR });
    await now(s.t);
    await look(s, jobId, startsAt - 24 * HOUR);
    const mine = await obligations(s.t, s.companyId, "reminder_day_before");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ state: "met", owner: { kind: "workflow", name: "Our own reminders" } });
    expect((await s.t.run((ctx) => ctx.db.query("messages").collect())).filter((row) => row.obligationId)).toEqual([]);
  });
});

// ── How it went ──────────────────────────────────────────────────────────────────────────────────

describe("Asking how a later visit went", () => {
  async function customer(later: "none" | "service_change" | "periodic" | "every", everyDays = 90) {
    vi.setSystemTime(NOW + 2 * HOUR);
    const s = await retentionSetup();
    await s.trust(["retention.request_feedback"]);
    process.env.VISIT_NOTICES = "on";
    await s.as.mutation(api.retentionAgent.saveSettings, { companyId: s.companyId, settings: { feedbackAfterFirstService: false, feedbackLater: later, feedbackEveryDays: everyDays, linkDays: 3 } });
    const asked = () => textsTo(CUSTOMER_PHONE).filter((body) => body.includes("how did your recent"));
    return { ...s, asked };
  }
  const week = (n: number) => JOB_START + n * 7 * DAY;

  it("is off unless the Owner chose it, and needs the release", async () => {
    const s = await customer("none");
    for (const n of [0, 1]) await s.completed({ startsAt: week(n) });
    expect(s.asked()).toEqual([]);
    const other = await customer("every");
    delete process.env.VISIT_NOTICES;
    for (const n of [0, 1]) await other.completed({ startsAt: week(n) });
    expect(other.asked()).toEqual([]);
  });

  it("after every visit, one at a time, and stops after three with no answer", async () => {
    const s = await customer("every");
    for (let n = 0; n < 7; n += 1) {
      await s.completed({ startsAt: week(n) });
      await pass(s.t, 5 * DAY);
      await s.reconcile();
    }
    expect(s.asked()).toHaveLength(3);
    expect(s.asked()[0]).toContain("how did your recent standard with");
  });

  it("once in a while: not again inside the days the Owner set", async () => {
    const s = await customer("periodic", 30);
    // The first visit is the first-visit rule's, which is off. Asked on March 9, and not again before April 8.
    for (let n = 0; n < 7; n += 1) {
      await s.completed({ startsAt: week(n) });
      expect(s.asked(), `week ${n}`).toHaveLength(n === 0 ? 0 : n < 6 ? 1 : 2);
      await pass(s.t, 5 * DAY);
      await s.reconcile();
    }
  });

  it("never while they have a concern open", async () => {
    const s = await customer("every");
    await s.completed({ startsAt: week(0) });
    const second = await s.completed({ startsAt: week(1) });
    mockOutbox.length = 0;
    await s.as.mutation(api.retentionAgent.openCase, { companyId: s.companyId, customerId: s.place.customerId, jobId: second, description: "The oven was left dirty.", origin: "conversation" });
    await s.completed({ startsAt: week(2) });
    expect(s.asked()).toEqual([]);
  });
});

// ── Booking forms from before the switch was split ───────────────────────────────────────────────

describe("The booking form migration", () => {
  it("keeps what each form's customers get, changes nothing on a dry run, and nothing more on a second run", async () => {
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    await editForm(c, (def) => void (def.behavior.notifyOfficeOnRequest = false), false);
    await t.run(async (ctx) => {
      for (const form of await ctx.db.query("bookingExperiences").collect()) {
        const { acknowledgeCustomer: _gone, ...behavior } = form.draft.behavior;
        void _gone;
        await ctx.db.patch(form._id, { draft: { ...form.draft, behavior } });
      }
    });
    const form = () => t.run(async (ctx) => (await ctx.db.query("bookingExperiences").first())!.draft.behavior);
    const dry = await t.mutation(internal.notices.migrateForms, { dryRun: true });
    expect(dry).toMatchObject({ changed: 1 });
    expect((await form()).acknowledgeCustomer).toBeUndefined();
    expect(await t.mutation(internal.notices.migrateForms, { dryRun: false })).toMatchObject({ changed: 1 });
    expect(await form()).toMatchObject({ notifyOfficeOnRequest: false, acknowledgeCustomer: false });
    expect(await t.mutation(internal.notices.migrateForms, { dryRun: false })).toMatchObject({ changed: 0 });
  });
});
