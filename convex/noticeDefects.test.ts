/**
 * @vitest-environment edge-runtime
 *
 * The defects the notification audit found, each reproduced from the same place a person would meet it, before it was
 * fixed (docs/notifications/03-test-report.md keeps the failing run). They stay as the guard against going back.
 *
 *  1. "Tell the office" decided whether the CUSTOMER was acknowledged, and told nobody in the office.
 *  2. Moving a visit from Jobs never offered to tell the client; moving the same visit from Calendar did.
 *  3. A cleaner taken off by a change to a Sales recurring plan was never told: they would have travelled.
 *  4. A second message about a booking closed the link in the first.
 *  5. A client moved back to a time they had once been told heard nothing about the last change.
 *  6. A cleaner was told an offer was withdrawn when the offer itself never reached them.
 *  7. A draft telling the client their cleaner is late stayed open after the cleaner arrived, or after they were replaced.
 *
 * And one the front-to-end run on a real backend found (tests/backend/notices):
 *
 *  8. A message in the company's public name opened a page headed with the account's legal name.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ALPHA, BOOKING_ENV, bookingCompany, editForm, giveDetails, records, saveRules, startBooking, toAccepted } from "../tests/bookingHarness";
import { accepted, dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { company, dispatchCleaner, dispatchJob, HOUR, JOB_START, NOW, readyMessaging, start, type T } from "../tests/harness";
import { CLIENT_EMAIL, look, visit } from "../tests/noticesHarness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { definitionValidator } from "./lib/booking/definition";
import { queueBookingMessage } from "./lib/booking/messages";
import { sessionForToken } from "./lib/booking/tokens";
import { mockEmailOutbox } from "./lib/email/provider";
import { mockEmails } from "./lib/messaging/email";
import { mockOutbox } from "./lib/messaging/provider";

vi.setConfig({ testTimeout: 30_000 });

/** Notices on for this company, as its Owner would turn them on once Selestial has released them. */
async function noticesOn(t: T, companyId: Id<"companies">, rules: Record<string, { enabled?: boolean; sms?: boolean; email?: boolean; minutes?: number }> = {}) {
  process.env.VISIT_NOTICES = "on";
  await t.run(async (ctx) => {
    const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
    await ctx.db.insert("noticeSettings", { companyId, state: "on", rules, revision: 1, updatedAt: Date.now(), updatedBy: member._id });
  });
}
afterEach(() => {
  delete process.env.VISIT_NOTICES;
});

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("1. The office switch on a booking form", () => {
  const before: Record<string, string | undefined> = {};
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2027, 2, 1, 15, 0));
    for (const [key, value] of Object.entries({ ...BOOKING_ENV, EMAIL_PROVIDER: "mock", MESSAGING_PROVIDER: "mock" })) {
      before[key] = process.env[key];
      process.env[key] = value;
    }
    mockEmails.length = 0;
    mockEmailOutbox.length = 0;
    mockOutbox.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  async function request(office: boolean, acknowledge: boolean) {
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    await editForm(c, (def) => {
      def.behavior.mode = "estimate_request";
      def.behavior.paymentPolicyId = null;
      def.behavior.notifyOfficeOnRequest = office;
      if ("acknowledgeCustomer" in definitionValidator.fields.behavior.fields) (def.behavior as { acknowledgeCustomer?: boolean }).acknowledgeCustomer = acknowledge;
    });
    await noticesOn(t, c.companyId);
    const token = await startBooking(t, c);
    await t.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: "Whitfield", email: "dana@example.com", phone: "(617) 555-0199", textOk: false });
    await t.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
    await t.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
    await giveDetails(t, token);
    await t.mutation(api.bookingSessions.sendRequest, { token });
    await settle(t);
    const all = await records(t, c.companyId);
    return {
      acknowledged: all.messages.filter((row) => row.purpose === "booking_request_received").length,
      officeTold: all.messages.filter((row) => row.purpose === "member_notice" && (row.notice?.event as string) === "booking_request").length,
      tasks: all.tasks.filter((row) => row.key?.startsWith("booking-request:")).length,
    };
  }

  it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])("office %s, customer acknowledged %s: each switch decides only its own message, and the to-do is always made", async (office, acknowledge) => {
    expect(await request(office, acknowledge)).toEqual({ acknowledged: acknowledge ? 1 : 0, officeTold: office ? 1 : 0, tasks: 1 });
  });
});

describe("2, 5 and 6. Moving one visit", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    // 8 AM in Chicago, inside the hours a customer may be texted.
    vi.setSystemTime(Date.now() + 2 * HOUR);
  });
  afterEach(() => undo());

  async function reachable() {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.patch(s.place.customerId, { phone: "+15125550188" }));
    await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel: "sms", category: "operational", status: "granted", source: "web_form", evidence: "Agreed on the booking form." });
    return s;
  }
  const toClient = () => mockOutbox.filter((row) => row.to === "+15125550188").map((row) => row.body);

  it("shows what the client would be told when a visit is moved from Jobs, as Calendar does", async () => {
    const s = await reachable();
    const a = await accepted(s);
    const to = { startsAt: JOB_START + 2 * HOUR, endsAt: JOB_START + 4 * HOUR };
    const calendar = await s.as.query(api.calendarMoves.previewVisit, { companyId: s.companyId, jobId: a.jobId, ...to });
    const jobs = (await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId: a.jobId, ...to })) as { customerNotice?: { ready: boolean; words: string } };
    expect(calendar.customerNotice.ready).toBe(true);
    expect(jobs.customerNotice).toEqual(calendar.customerNotice);
  });

  it("tells the client about every move, including back to a time they were once told", async () => {
    const s = await reachable();
    const a = await accepted(s);
    const at = (hours: number) => ({ startsAt: JOB_START + hours * HOUR, endsAt: JOB_START + (hours + 2) * HOUR });
    for (const hours of [2, 4, 2]) {
      const to = at(hours);
      const preview = await s.as.query(api.calendarMoves.previewVisit, { companyId: s.companyId, jobId: a.jobId, ...to });
      await s.as.mutation(api.calendarMoves.moveVisit, { companyId: s.companyId, jobId: a.jobId, ...to, version: preview.plan.version, notifyCustomer: true, quiet: [] });
      await flush(s.t);
    }
    expect(toClient()).toHaveLength(3);
    // The last word they have is the time the visit really has.
    expect(toClient().at(-1)).toMatch(/to Tuesday, March 2, at 12(?::00)? PM/);
  });

  it("does not tell a cleaner that an offer is withdrawn when the offer never reached them", async () => {
    const s = await setup(["Lena"], { Lena: null });
    await s.autonomous();
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await s.t.run(async (ctx) => {
      const cleaner = (await ctx.db.query("cleaners").collect())[0];
      // An offer is open, and its text was refused: she has never heard of this visit.
      const now = Date.now();
      const assignmentId = await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: cleaner._id, status: "offered", scope: "Standard clean", payCents: 8000, respondBy: now + 4 * HOUR, offeredAt: now, role: "lead", jobStartsAt: JOB_START });
      await ctx.db.insert("messages", { companyId: s.companyId, purpose: "offer", cleanerId: cleaner._id, jobId, assignmentId, body: "offer", dedupeKey: "refused-offer", status: "not_sent", problem: "This number replied STOP.", attempts: 0, queuedAt: now });
      await ctx.db.patch(cleaner._id, { phone: "+15550101010" });
    });
    const to = { startsAt: JOB_START + 2 * HOUR, endsAt: JOB_START + 4 * HOUR };
    const preview = await s.as.query(api.jobs.reschedulePreview, { companyId: s.companyId, jobId, ...to });
    await s.as.mutation(api.jobs.reschedule, { companyId: s.companyId, jobId, ...to, version: preview.version });
    await flush(s.t);
    const rows = await s.t.run((ctx) => ctx.db.query("messages").collect());
    expect(rows.filter((row) => row.purpose === "offer_withdrawn")).toEqual([]);
  });
});

describe("7. A client's update about a late cleaner", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  async function late() {
    const s = await setup();
    const a = await accepted(s);
    await s.t.run((ctx) => ctx.db.patch(a.jobId, { arrivalWindowMinutes: 30 }));
    vi.setSystemTime(JOB_START + 5 * 60_000);
    await s.t.mutation(api.links.reportDelayJob, { token: a.jobToken, etaMinutes: 60, reason: "Traffic" });
    await flush(s.t);
    const open = async () => (await s.t.run((ctx) => ctx.db.query("tasks").collect())).filter((row) => row.key?.startsWith("customer_care.delay:") && row.status !== "done" && row.status !== "cancelled");
    expect(await open()).toHaveLength(1);
    return { ...s, ...a, open };
  }

  it("ends when the cleaner arrives: there is nothing left to warn the client about", async () => {
    const d = await late();
    await d.t.mutation(api.links.checkInJob, { token: d.jobToken });
    await flush(d.t);
    expect(await d.open()).toEqual([]);
  });

  it("stops offering the old arrival time when that cleaner can no longer come, and says to tell the client who does", async () => {
    const d = await late();
    await d.t.mutation(api.links.cannotAttendJob, { token: d.jobToken, reason: "The car broke down" });
    await flush(d.t);
    const [task, ...others] = await d.open();
    expect(others).toEqual([]);
    expect(task).toMatchObject({ title: "Tell Dana Whitfield their cleaner has changed", openQuestion: expect.stringContaining("don't send Dana Whitfield a time for them") });
    expect(task.openQuestion).not.toContain("Draft:");
  });
});

describe("3. A crew on a Sales recurring plan", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
    process.env.MESSAGING_PROVIDER = "mock";
    mockOutbox.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.ACTION_LINK_SECRET;
    delete process.env.MESSAGING_PROVIDER;
  });

  async function crewedPlan() {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await readyMessaging(t, companyId, "Alpha Cleaning");
    const key = await publish(as, companyId, homeSpec());
    const cleanerId = await dispatchCleaner(as, companyId, "Ana");
    await as.mutation(api.cleaners.update, { companyId, cleanerId, phone: "+15550101010" });
    for (const action of ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.run_backup_coverage"]) await as.mutation(api.permissions.set, { companyId, action, level: "execute" });
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const draftId = await as.mutation(api.sales.startDraft, { companyId, mode: "booking", customerId, propertyId, bookingKind: "recurring" });
    const { revision } = await as.mutation(api.sales.saveDraft, { companyId, draftId, revision: 0, body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" }, recurring: { cadence: { kind: "weekly", weekdays: [2] }, billing: "per_visit" } } });
    const { bookingId } = await as.mutation(api.bookings.request, { companyId, draftId, revision, sendLinks: false });
    await as.mutation(api.bookings.confirmNow, { companyId, bookingId });
    await flush(t);
    const planId = (await as.query(api.bookings.get, { companyId, bookingId })).booking.planId!;
    // Ana accepts the visits of March 9 and 16.
    const jobs = await t.run(async (ctx) => (await ctx.db.query("planVisits").withIndex("by_plan_date", (q) => q.eq("planId", planId)).collect()).filter((row) => row.date === "2027-03-09" || row.date === "2027-03-16").map((row) => row.jobId!));
    await t.run(async (ctx) => {
      for (const jobId of jobs) {
        const job = (await ctx.db.get(jobId))!;
        for (const row of await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", jobId)).collect()) await ctx.db.delete(row._id);
        await ctx.db.insert("assignments", { companyId, jobId, cleanerId, status: "accepted", scope: "Standard clean", payCents: 8000, respondBy: Date.now(), offeredAt: Date.now(), respondedAt: Date.now(), role: "lead", jobStartsAt: job.startsAt });
      }
    });
    mockOutbox.length = 0;
    return { t, as, companyId, planId, cleanerId };
  }
  const told = () => mockOutbox.filter((row) => row.to === "+15550101010" && /no longer assigned|don't travel|do not travel/i.test(row.body)).map((row) => row.body).join("\n");

  it.each(["pause", "change", "end", "skip"] as const)("tells the cleaner who had accepted when the plan is changed by: %s", async (how) => {
    const s = await crewedPlan();
    const base = { companyId: s.companyId, planId: s.planId };
    if (how === "pause") await s.as.mutation(api.plans.pause, { ...base, from: "2027-03-08", until: "2027-03-20", reason: "Away" });
    if (how === "change") await s.as.mutation(api.plans.changeFuture, { ...base, effectiveFrom: "2027-03-08", arrivalMinute: 13 * 60, reason: "Afternoons" });
    if (how === "end") await s.as.mutation(api.plans.end, { ...base, lastDate: "2027-03-07", reason: "Moving away" });
    if (how === "skip") {
      const visits = await s.t.run(async (ctx) => (await ctx.db.query("planVisits").withIndex("by_plan_date", (q) => q.eq("planId", s.planId)).collect()).filter((row) => row.date === "2027-03-09" || row.date === "2027-03-16"));
      for (const visit of visits) await s.as.mutation(api.plans.skipVisit, { companyId: s.companyId, visitId: visit._id, reason: "Away" });
    }
    await flush(s.t);
    expect(told()).toContain("Mar 9");
    expect(told()).toContain("Mar 16");
  });
});

describe("4. The private link in a booking's messages", () => {
  const before: Record<string, string | undefined> = {};
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2027, 2, 1, 15, 0));
    for (const [key, value] of Object.entries({ ...BOOKING_ENV, EMAIL_PROVIDER: "mock", MESSAGING_PROVIDER: "mock" })) {
      before[key] = process.env[key];
      process.env[key] = value;
    }
    mockEmails.length = 0;
    mockEmailOutbox.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("keeps the first link working when a second message goes", async () => {
    const t = start();
    const c = await bookingCompany(t, ALPHA);
    const token = await startBooking(t, c);
    await toAccepted(t, c, token);
    await t.mutation(api.bookingSessions.setDetails, { token, address: { line1: "12 Beacon St", city: "Boston", region: "MA", postalCode: "02108" }, answers: { pets: "No pets", access: "Key under the mat" } });
    await t.mutation(api.bookingSessions.confirm, { token });
    await settle(t);
    const sessionId = (await records(t, c.companyId)).sessions[0]._id as Id<"bookingSessions">;
    await t.run((ctx) => queueBookingMessage(ctx, { sessionId, purpose: "booking_confirmation", dedupeKey: `booking:${sessionId}:again` }));
    await settle(t);
    const links = [...mockEmails, ...mockEmailOutbox].flatMap((row) => [...((row as { text: string }).text ?? "").matchAll(/\/b\/resume#(bk_[A-Za-z0-9_-]+)/g)].map((match) => match[1]));
    expect(new Set(links).size).toBe(2);
    for (const link of links) expect((await t.run((ctx) => sessionForToken(ctx, link)))?.open).toBe(true);
  });
});

describe("8. The page a message opens", () => {
  let restore: () => void;
  beforeEach(() => {
    restore = dispatchTestEnv();
    process.env.EMAIL_PROVIDER = "mock";
    process.env.LINK_ORIGIN = "https://link.selestial.test";
    mockEmails.length = 0;
  });
  afterEach(() => {
    restore();
    delete process.env.EMAIL_PROVIDER;
    delete process.env.LINK_ORIGIN;
  });

  it("is from the same business as the message, not from the account's legal name", async () => {
    const s = await visit({ phone: null, email: CLIENT_EMAIL, rules: { reminder_day_before: { enabled: true } } });
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { name: "Alpha Holdings LLC" }));
    await saveRules(s, { handle: "alpha-home", profile: { displayName: "Alpha Home Cleaning", phone: "(512) 555-0100", email: "hello@alpha.example", brandColor: "#1f5fbf", accentColor: "#1f5fbf" } });
    await look(s, s.jobId, s.startsAt - 24 * HOUR);
    const sent = mockEmails.filter((row) => row.to === CLIENT_EMAIL);
    expect(sent).toHaveLength(1);
    expect(`${sent[0].subject} ${sent[0].text}`).toContain("Alpha Home Cleaning");
    const token = /\/c\/care\/([\w.-]+)/.exec(`${sent[0].text} ${sent[0].html}`)![1];
    const page = (await s.t.query(api.retentionCare.view, { token }))!;
    expect(page.company.name).toBe("Alpha Home Cleaning");
    expect(JSON.stringify(page)).not.toContain("Alpha Holdings LLC");
  });
});
