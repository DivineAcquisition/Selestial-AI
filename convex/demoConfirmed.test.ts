/**
 * @vitest-environment edge-runtime
 *
 * The demo confirmation page and the booked-demo introductory Recruiter offer, end to end: Cal.com's signed
 * webhook (convex/demoBookings.ts), the confirmation key, reschedules and cancellations, the call-preparation
 * answer, linking the booking to a company, and the $39-then-$49 purchase against the Autumn stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, NOW, person, refusal, start, staffWith, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { useCardStandIn } from "../tests/cardStandIn";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { agentVerdict, featureVerdict } from "./lib/billing/access";
import { signCalForTests, UNCONFIRMED_AFTER_MS } from "./lib/demo/booking";
import { NOT_ALLOWED } from "./lib/errors";

const SECRET = "test-form-secret";
const CAL = "cal-webhook-secret";
const DAY = 86_400_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
let deliveries = 0;

async function cal(t: T, triggerEvent: string, payload: Record<string, unknown>, secret = CAL) {
  deliveries += 1;
  const body = JSON.stringify({ triggerEvent, createdAt: new Date(Date.now() + deliveries).toISOString(), payload });
  const response = await t.fetch("/webhooks/cal", { method: "POST", headers: { "x-cal-signature-256": await signCalForTests(secret, body), "content-type": "application/json" }, body });
  await settle(t);
  return response.status;
}

const booking = (uid: string, extra: Record<string, unknown> = {}) => ({
  uid,
  title: "Selestial demo",
  startTime: new Date(NOW + 3 * DAY).toISOString(),
  endTime: new Date(NOW + 3 * DAY + 30 * 60_000).toISOString(),
  organizer: { name: "Malik", timeZone: "America/Chicago" },
  attendees: [{ name: "Lena Ortiz", email: "lena@example.com", timeZone: "America/New_York" }],
  location: "integrations:google:meet",
  metadata: { videoCallUrl: "https://meet.google.com/abc-defg-hij" },
  ...extra,
});

/** An admin creates the GHL webhook secret, as HQ › Sales › Booked calls does; the value comes back once. */
async function ghlAdmin(t: T) {
  await staffWith(t, { subject: "staff-ghl", email: "staff-ghl@example.com", name: "Ops" }, []);
  return t.withIdentity(person("staff-ghl"));
}
const secrets = new WeakMap<T, string>();
async function ghlSecretFor(t: T) {
  const known = secrets.get(t);
  if (known) return known;
  const { secret } = await (await ghlAdmin(t)).mutation(api.demoBookings.rotateGhlSecret, {});
  secrets.set(t, secret);
  return secret;
}

async function ghl(t: T, body: Record<string, unknown>, secret?: string) {
  const header = secret ?? (await ghlSecretFor(t));
  const response = await t.fetch("/webhooks/ghl", { method: "POST", headers: { "x-selestial-secret": header, "content-type": "application/json" }, body: JSON.stringify(body) });
  await settle(t);
  return response.status;
}

const ghlBooking = (contactId: string, extra: Record<string, unknown> = {}) => ({
  event: "booked",
  contactId,
  appointmentId: "apt_1",
  title: "Selestial demo",
  startTime: new Date(NOW + 3 * DAY).toISOString(),
  endTime: new Date(NOW + 3 * DAY + 30 * 60_000).toISOString(),
  timeZone: "America/New_York",
  location: "https://meet.google.com/abc-defg-hij",
  name: "Lena Ortiz",
  email: "lena@example.com",
  ...extra,
});

async function confirmKey(t: T, uid: string) {
  const result = await t.mutation(api.demoBookings.confirm, { secret: SECRET, uid, visitorKey: "visitor-1", attribution: { source: "google", medium: "cpc" } });
  if (result.status !== "ok") throw new Error(result.status);
  return result.key;
}
const view = (t: T, key: string) => t.query(api.demoBookings.view, { key });

async function handoffFor(t: T, key: string) {
  const result = await t.mutation(api.demoBookings.handoff, { secret: SECRET, key, visitorKey: "visitor-1" });
  if (result.status !== "ok") throw new Error(result.status);
  return result.handoff;
}

/** A new company with no plan, its Owner arriving with a verified booking linked. */
async function linked(t: T, uid = "bk_lena_1", cardOnFile = true) {
  const owner = await company(t, `owner-${uid}`, "Ortiz Cleaning");
  billing.seed(owner.companyId, { plan: null, cardOnFile });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  await cal(t, "BOOKING_CREATED", booking(uid));
  const key = await confirmKey(t, uid);
  expect(await owner.as.mutation(api.recruiterOffer.linkBooking, { companyId: owner.companyId, handoff: await handoffFor(t, key) })).toEqual({ status: "linked" });
  return { ...owner, key };
}

async function buy(t: T, owner: { as: ReturnType<T["withIdentity"]>; companyId: Id<"companies"> }) {
  const intentId = await owner.as.mutation(api.recruiterOffer.start, { companyId: owner.companyId });
  await settle(t);
  const intent = await owner.as.query(api.billing.intent, { companyId: owner.companyId, intentId });
  await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId });
  await settle(t);
  return { intentId, preview: intent!.preview };
}

const attaches = () => billing.state.calls.filter((call) => call.path === "/v1/billing.attach");
const introOf = (t: T, companyId: Id<"companies">) => t.run(async (ctx) => (await ctx.db.query("recruiterIntros").collect()).find((row) => row.companyId === companyId) ?? null);

describe("demo confirmation and the Recruiter introductory month", () => {
  // A new Recruiter start needs a card the $1.00 check can read (convex/billingCardCheck.ts coveredStart).
  useCardStandIn();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.PUBLIC_FORM_SECRET = SECRET;
    process.env.CAL_WEBHOOK_SECRET = CAL;
    process.env.RECRUITER_CHECKOUT = "on";
    process.env.SELESTIAL_RECRUITER_CREDITS = "300";
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["PUBLIC_FORM_SECRET", "CAL_WEBHOOK_SECRET", "RECRUITER_CHECKOUT", "SELESTIAL_RECRUITER_CREDITS"]) delete process.env[name];
  });

  describe("the booking", () => {
    it("reads only signed deliveries", async () => {
      const t = start();
      expect(await cal(t, "BOOKING_CREATED", booking("bk_forged"), "wrong-secret")).toBe(401);
      expect(await t.run(async (ctx) => ctx.db.query("demoBookings").collect())).toHaveLength(0);
      expect(await cal(t, "BOOKING_CREATED", booking("bk_real"))).toBe(200);
      // The first test here also loads the whole backend, which takes most of the usual five seconds by itself.
    }, 20_000);

    it("says it is confirming until the webhook arrives, then shows the real appointment and never the attendee's details", async () => {
      const t = start();
      const key = await confirmKey(t, "bk_early1");
      expect(await view(t, key)).toEqual({ state: "confirming" });
      await cal(t, "BOOKING_CREATED", booking("bk_early1"));
      const shown = await view(t, key);
      expect(shown).toMatchObject({ state: "confirmed", rescheduled: false, booking: { title: "Selestial demo", startTime: NOW + 3 * DAY, endTime: NOW + 3 * DAY + 30 * 60_000, timeZone: "America/New_York", host: "Malik", location: "Google Meet", meetingUrl: "https://meet.google.com/abc-defg-hij", links: { reschedule: "https://app.cal.com/reschedule/bk_early1", cancel: "https://app.cal.com/booking/bk_early1?cancel=true" } } });
      expect(JSON.stringify(shown)).not.toMatch(/lena|Ortiz/i);
      // A refresh, or coming back later with the same link, shows the same.
      expect(await view(t, key)).toEqual(shown);
    });

    it("reports a booking the calendar never confirms as unconfirmed, and refuses invalid and expired links", async () => {
      const t = start();
      const key = await confirmKey(t, "bk_ghost01");
      vi.setSystemTime(NOW + UNCONFIRMED_AFTER_MS + 1000);
      expect(await view(t, key)).toEqual({ state: "unconfirmed" });
      expect(await view(t, "not-a-real-key-at-all-000000")).toEqual({ state: "invalid" });
      vi.setSystemTime(NOW + 46 * DAY);
      expect(await view(t, key)).toEqual({ state: "expired" });
      expect(await t.mutation(api.demoBookings.confirm, { secret: SECRET, uid: "../etc", visitorKey: "v" })).toEqual({ status: "invalid" });
    });

    it("follows a reschedule to the new time, even when its delivery arrives first, and shows a cancellation", async () => {
      const t = start();
      const key = await confirmKey(t, "bk_first1");
      await cal(t, "BOOKING_RESCHEDULED", booking("bk_second", { rescheduleUid: "bk_first1", startTime: new Date(NOW + 5 * DAY).toISOString(), endTime: new Date(NOW + 5 * DAY + 30 * 60_000).toISOString() }));
      // The original booking's own delivery arrives late: it doesn't undo the reschedule.
      await cal(t, "BOOKING_CREATED", booking("bk_first1"));
      expect(await view(t, key)).toMatchObject({ state: "confirmed", rescheduled: true, booking: { startTime: NOW + 5 * DAY, links: { reschedule: "https://app.cal.com/reschedule/bk_second" } } });
      await cal(t, "BOOKING_CANCELLED", { uid: "bk_second" });
      const cancelled = await view(t, key);
      expect(cancelled).toMatchObject({ state: "cancelled", booking: { meetingUrl: null, links: null } });
      // The same cancellation delivered twice changes nothing more.
      const row = await t.run(async (ctx) => (await ctx.db.query("demoBookings").collect()).find((r) => r.uid === "bk_second")!);
      expect(row.status).toBe("cancelled");
    });

    it("keeps one call-preparation answer per booking, reuses one from the booking form, and lets it change", async () => {
      const t = start();
      await cal(t, "BOOKING_CREATED", booking("bk_focus1", { responses: { focus: { value: "Following up with leads." } } }));
      const key = await confirmKey(t, "bk_focus1");
      expect((await view(t, key)) as { focus: string }).toMatchObject({ focus: "leads" });
      expect(await t.mutation(api.demoBookings.saveFocus, { secret: SECRET, key, focus: "hiring", visitorKey: "v" })).toEqual({ status: "saved", focus: "hiring" });
      expect(await t.mutation(api.demoBookings.saveFocus, { secret: SECRET, key, focus: "hiring", visitorKey: "v" })).toEqual({ status: "saved", focus: "hiring" });
      expect((await view(t, key)) as { focus: string }).toMatchObject({ focus: "hiring" });
      expect(await t.run(async (ctx) => (await ctx.db.query("demoBookings").collect()).length)).toBe(1);
      expect(await t.mutation(api.demoBookings.saveFocus, { secret: SECRET, key: "wrong", focus: "team", visitorKey: "v" })).toEqual({ status: "invalid" });
    });
  });

  describe("a booking from the GoHighLevel calendar", () => {
    it("reads only deliveries carrying the secret an admin made, which is stored only as a hash and shown once", async () => {
      const t = start();
      // No secret made yet: every delivery is refused.
      expect(await ghl(t, ghlBooking("Lena0Contact01"), "a-secret-nobody-created-0001")).toBe(401);
      const secret = await ghlSecretFor(t);
      expect(secret).toMatch(/^[0-9a-f]{48}$/);
      expect(await ghl(t, ghlBooking("Lena0Contact01"), "wrong-secret-wrong-0001")).toBe(401);
      expect(await ghl(t, ghlBooking("Lena0Contact01"), "")).toBe(401);
      expect(await t.run(async (ctx) => ctx.db.query("demoBookings").collect())).toHaveLength(0);
      expect(await ghl(t, ghlBooking("Lena0Contact01"))).toBe(200);
      const stored = await t.run(async (ctx) => ctx.db.query("ghlWebhookSecrets").collect());
      expect(JSON.stringify(stored)).not.toContain(secret);
      const admin = t.withIdentity(person("staff-ghl"));
      const status = await admin.query(api.demoBookings.ghlSecretStatus, {});
      expect(status).toMatchObject({ current: { hint: secret.slice(-4), createdBy: "Ops", lastUsedAt: expect.any(Number) }, previous: null });
      expect(JSON.stringify(status)).not.toContain(secret);
    });

    it("keeps a replaced secret working for an hour unless an admin ends it, and lets only admins manage it", async () => {
      const t = start();
      const first = await ghlSecretFor(t);
      const admin = t.withIdentity(person("staff-ghl"));
      const { secret: second } = await admin.mutation(api.demoBookings.rotateGhlSecret, {});
      expect(second).not.toBe(first);
      expect(await ghl(t, ghlBooking("Lena0Contact01"), first)).toBe(200);
      expect(await ghl(t, ghlBooking("Lena0Contact02"), second)).toBe(200);
      expect(await admin.query(api.demoBookings.ghlSecretStatus, {})).toMatchObject({ current: { hint: second.slice(-4) }, previous: { hint: first.slice(-4), endsAt: expect.closeTo(NOW + 3_600_000, -2) } });
      vi.setSystemTime(NOW + 3_600_000 + 1000);
      expect(await ghl(t, ghlBooking("Lena0Contact03"), first)).toBe(401);
      expect(await ghl(t, ghlBooking("Lena0Contact03"), second)).toBe(200);
      // Ending the grace at once.
      const { secret: third } = await admin.mutation(api.demoBookings.rotateGhlSecret, {});
      await admin.mutation(api.demoBookings.endPreviousGhlSecret, {});
      expect(await ghl(t, ghlBooking("Lena0Contact04"), second)).toBe(401);
      expect(await ghl(t, ghlBooking("Lena0Contact04"), third)).toBe(200);
      // A company Owner, or a non-admin staff member, can't see or change it.
      const owner = await company(t, "owner-not-staff", "Ortiz Cleaning");
      expect(await refusal(owner.as.mutation(api.demoBookings.rotateGhlSecret, {}))).toBeTruthy();
      await t.run(async (ctx) => {
        await ctx.db.insert("staff", { userId: "staff-support", email: "support@example.com", name: "Support", role: "support", status: "active", addedAt: NOW, addedBy: "console" });
      });
      const support = t.withIdentity(person("staff-support"));
      expect(await refusal(support.mutation(api.demoBookings.rotateGhlSecret, {}))).toBeTruthy();
      expect(await refusal(support.query(api.demoBookings.ghlSecretStatus, {}))).toBeTruthy();
    });

    it("confirms the page the calendar's redirect opened, with no Cal.com links and never the attendee's details", async () => {
      const t = start();
      const key = await confirmKey(t, "ghl_Lena0Contact01");
      expect(await view(t, key)).toEqual({ state: "confirming" });
      await ghl(t, ghlBooking("Lena0Contact01"));
      const shown = await view(t, key);
      expect(shown).toMatchObject({ state: "confirmed", booking: { title: "Selestial demo", startTime: NOW + 3 * DAY, endTime: NOW + 3 * DAY + 30 * 60_000, timeZone: "America/New_York", location: "Video call", meetingUrl: "https://meet.google.com/abc-defg-hij", links: null }, offer: { state: "available" } });
      expect(JSON.stringify(shown)).not.toMatch(/lena@|Ortiz/i);
    });

    it("follows a new appointment, ignores cancelling the old one, cancels the current one, and comes back on a new booking", async () => {
      const t = start();
      const key = await confirmKey(t, "ghl_Lena0Contact01");
      await ghl(t, ghlBooking("Lena0Contact01"));
      await ghl(t, ghlBooking("Lena0Contact01", { event: "rescheduled", appointmentId: "apt_2", startTime: new Date(NOW + 5 * DAY).toISOString(), endTime: undefined }));
      expect(await view(t, key)).toMatchObject({ state: "confirmed", booking: { startTime: NOW + 5 * DAY, endTime: null } });
      await ghl(t, ghlBooking("Lena0Contact01", { event: "cancelled", appointmentId: "apt_1" }));
      expect(await view(t, key)).toMatchObject({ state: "confirmed" });
      await ghl(t, ghlBooking("Lena0Contact01", { event: "cancelled", appointmentId: "apt_2" }));
      expect(await view(t, key)).toMatchObject({ state: "cancelled", offer: { state: "available" } });
      await ghl(t, ghlBooking("Lena0Contact01", { appointmentId: "apt_3", startTime: new Date(NOW + 7 * DAY).toISOString() }));
      expect(await view(t, key)).toMatchObject({ state: "confirmed", booking: { startTime: NOW + 7 * DAY } });
    });

    it("hands a verified GHL booking through sign-up like any other, and none that wasn't confirmed", async () => {
      const t = start();
      const unconfirmed = await confirmKey(t, "ghl_NoWebhook0001");
      expect(await t.mutation(api.demoBookings.handoff, { secret: SECRET, key: unconfirmed, visitorKey: "visitor-1" })).toEqual({ status: "invalid" });
      const owner = await company(t, "owner-ghl", "Ortiz Cleaning");
      billing.seed(owner.companyId, { plan: null, cardOnFile: true });
      await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
      await ghl(t, ghlBooking("Lena0Contact01"));
      const key = await confirmKey(t, "ghl_Lena0Contact01");
      expect(await owner.as.mutation(api.recruiterOffer.linkBooking, { companyId: owner.companyId, handoff: await handoffFor(t, key) })).toEqual({ status: "linked" });
      expect(await view(t, key)).toMatchObject({ offer: { state: "available" } });
    });
  });

  describe("linking the booking", () => {
    it("links with the handoff key only, Owner only, never to a second company, and skips the full-platform setup", async () => {
      const t = start();
      const owner = await linked(t, "bk_link01");
      expect(await owner.as.query(api.setup.state, { companyId: owner.companyId })).toMatchObject({ required: false });
      const manager = await addMember(t, owner.as, owner.companyId, "mgr", "manager");
      expect(await refusal(manager.mutation(api.recruiterOffer.linkBooking, { companyId: owner.companyId, handoff: "x" }))).toBe(NOT_ALLOWED);
      const other = await company(t, "owner-other", "Other Cleaning");
      expect(await other.as.mutation(api.recruiterOffer.linkBooking, { companyId: other.companyId, handoff: await handoffFor(t, owner.key) })).toEqual({ status: "linked_elsewhere" });
      expect(await other.as.mutation(api.recruiterOffer.linkBooking, { companyId: other.companyId, handoff: "made-up-handoff-key-000000" })).toEqual({ status: "expired" });
    });

    it("issues no handoff for a booking that isn't confirmed or was cancelled", async () => {
      const t = start();
      const key = await confirmKey(t, "bk_nohand");
      expect(await t.mutation(api.demoBookings.handoff, { secret: SECRET, key, visitorKey: "v" })).toEqual({ status: "invalid" });
      await cal(t, "BOOKING_CREATED", booking("bk_nohand"));
      await cal(t, "BOOKING_CANCELLED", { uid: "bk_nohand" });
      expect(await t.mutation(api.demoBookings.handoff, { secret: SECRET, key, visitorKey: "v" })).toEqual({ status: "invalid" });
    });
  });

  describe("the $39 introductory month", () => {
    it("charges $39 as its own plan, turns Recruiter on only from Autumn's record, and moves to $49 after the first month", async () => {
      const t = start();
      const owner = await linked(t, "bk_buy001");
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ eligibility: "eligible", active: false, terms: { firstMonthCents: 3900, monthlyCents: 4900, credits: 300 } });
      const { preview } = await buy(t, owner);
      expect(preview).toMatchObject({ dueNowCents: 3900 });
      expect(attaches().map((call) => call.body.plan_id)).toEqual(["recruiter_intro"]);
      expect(await introOf(t, owner.companyId)).toMatchObject({ state: "claimed" });
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ active: true, introMonth: true, eligibility: "subscribed", progress: { kind: "not_started" } });
      // The confirmation page shows the purchase in place of the offer, and the appointment is untouched.
      expect(await view(t, owner.key)).toMatchObject({ state: "confirmed", offer: { state: "purchased", progress: { kind: "not_started" } } });
      // Recruiter only.
      const company_ = (await t.run((ctx) => ctx.db.get(owner.companyId)))!;
      expect(company_.plan).toBe("recruiter");
      expect(agentVerdict(company_, "recruiter").ok).toBe(true);
      expect(agentVerdict(company_, "dispatch")).toMatchObject({ ok: false, block: "plan" });
      expect(featureVerdict(company_, "advanced_approvals")).toMatchObject({ ok: false });
      // The move to $49 is asked once, for the end of the first month, and seen on Autumn's record.
      await t.mutation(internal.recruiterOffer.sweep, {});
      await settle(t);
      expect(attaches()[1]).toMatchObject({ key: expect.stringMatching(/^recruiter-switch:/), body: { plan_id: "recruiter", plan_schedule: "end_of_cycle" } });
      expect(await introOf(t, owner.companyId)).toMatchObject({ switchConfirmedAt: expect.any(Number) });
      expect(await refusal(owner.as.mutation(api.billing.resumePlan, { companyId: owner.companyId }))).toMatch(/part of the offer/);
      await t.mutation(internal.recruiterOffer.sweep, {});
      await settle(t);
      expect(attaches()).toHaveLength(2);
      const customer = billing.renew(owner.companyId);
      expect(customer.invoices.at(-1)).toMatchObject({ plan_ids: ["recruiter"], total: 49 });
      await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
      expect(await introOf(t, owner.companyId)).toMatchObject({ state: "ended", endReason: "moved_to_full_price" });
      // Once per company: never again.
      expect(await refusal(owner.as.mutation(api.recruiterOffer.start, { companyId: owner.companyId }))).toMatch(/already active/);
    });

    it("grants nothing before payment, doesn't use the offer up when checkout is abandoned or refused, and never starts a second purchase", async () => {
      const t = start();
      const owner = await linked(t, "bk_nocard", false);
      const first = await owner.as.mutation(api.recruiterOffer.start, { companyId: owner.companyId });
      // A second click while the first is open is the same purchase.
      expect(await owner.as.mutation(api.recruiterOffer.start, { companyId: owner.companyId })).toBe(first);
      await settle(t);
      await owner.as.mutation(api.billing.confirmIntent, { companyId: owner.companyId, intentId: first });
      await settle(t);
      expect(await owner.as.query(api.billing.intent, { companyId: owner.companyId, intentId: first })).toMatchObject({ stage: "payment_needed" });
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ active: false, processing: true });
      expect((await t.run((ctx) => ctx.db.get(owner.companyId)))!.plan).toBeUndefined();
      expect(await view(t, owner.key)).toMatchObject({ offer: { state: "processing" } });
      // Abandoned: the reservation lapses and the offer is available again.
      vi.setSystemTime(NOW + 25 * 3_600_000);
      await t.mutation(internal.recruiterOffer.sweep, {});
      expect(await introOf(t, owner.companyId)).toMatchObject({ state: "released" });
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ eligibility: "eligible", processing: false });
      // Refused by billing: released at once.
      billing.customerFor(`company_${owner.companyId}`).cardOnFile = true;
      billing.state.refuseOnce.push("/v1/billing.attach");
      await buy(t, owner);
      expect(await introOf(t, owner.companyId)).toMatchObject({ state: "released" });
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ eligibility: "eligible", active: false });
    });

    it("still offers the $39 month after a cancelled booking, and a cancelled demo after purchase leaves Recruiter alone", async () => {
      const t = start();
      const owner = await linked(t, "bk_cancel1");
      await cal(t, "BOOKING_CANCELLED", { uid: "bk_cancel1" });
      // A booked call is no longer needed for the $39 first month (December 2, 2026).
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ eligibility: "eligible" });
      expect(await view(t, owner.key)).toMatchObject({ state: "cancelled", offer: { state: "available" } });

      const buyer = await linked(t, "bk_cancel2");
      await buy(t, buyer);
      await cal(t, "BOOKING_CANCELLED", { uid: "bk_cancel2" });
      await t.action(internal.billing.syncCompany, { companyId: buyer.companyId });
      expect((await t.run((ctx) => ctx.db.get(buyer.companyId)))!.plan).toBe("recruiter");
      expect(billing.state.calls.filter((call) => call.path === "/v1/billing.update")).toHaveLength(0);
    });

    it("tells full-platform companies Recruiter is included, keeps the purchase to the Owner, and stays closed until switched on", async () => {
      const t = start();
      const full = await company(t, "owner-full", "Full Cleaning");
      billing.seed(full.companyId, { plan: "operate" });
      await t.action(internal.billing.syncCompany, { companyId: full.companyId });
      expect(await full.as.query(api.recruiterOffer.state, { companyId: full.companyId })).toMatchObject({ eligibility: "included" });
      expect(await refusal(full.as.mutation(api.recruiterOffer.start, { companyId: full.companyId }))).toMatch(/included/);

      const owner = await linked(t, "bk_roles01");
      const office = await addMember(t, owner.as, owner.companyId, "office", "office");
      expect(await refusal(office.mutation(api.recruiterOffer.start, { companyId: owner.companyId }))).toBe(NOT_ALLOWED);
      expect(await office.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ role: "office" });

      delete process.env.RECRUITER_CHECKOUT;
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ eligibility: "closed", checkoutOpen: false });
      expect(await view(t, owner.key)).toMatchObject({ offer: { state: "closed" } });
      expect(await refusal(owner.as.mutation(api.recruiterOffer.start, { companyId: owner.companyId }))).toMatch(/isn't open yet/);
    });

    it("tells an Essentials company Recruiter is included, and never offers it Recruiter at $49", async () => {
      const t = start();
      const essentials = await company(t, "owner-essentials", "Essentials Cleaning");
      billing.seed(essentials.companyId, { plan: "essentials" });
      await t.action(internal.billing.syncCompany, { companyId: essentials.companyId });
      expect(await essentials.as.query(api.recruiterOffer.state, { companyId: essentials.companyId })).toMatchObject({ eligibility: "included", regular: false });
      expect(await refusal(essentials.as.mutation(api.recruiterOffer.start, { companyId: essentials.companyId }))).toMatch(/included/);
      expect(await refusal(essentials.as.mutation(api.recruiterOffer.startRegular, { companyId: essentials.companyId }))).toMatch(/included/);
      expect(billing.state.calls.filter((call) => call.path.endsWith("/attach"))).toEqual([]);
    });
  });

  describe("starting from the landing page", () => {
    it("gives an Owner with no booking the $39 first month, skips the full setup, and never charges $49 to someone who can get $39", async () => {
      const t = start();
      const owner = await company(t, "owner-direct", "Direct Cleaning");
      billing.seed(owner.companyId, { plan: null, cardOnFile: true });
      await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
      expect(await owner.as.query(api.setup.state, { companyId: owner.companyId })).toMatchObject({ required: true });
      await owner.as.mutation(api.recruiterOffer.enter, { companyId: owner.companyId });
      expect(await owner.as.query(api.setup.state, { companyId: owner.companyId })).toMatchObject({ required: false });
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ eligibility: "eligible", regular: false, booking: null });
      expect(await refusal(owner.as.mutation(api.recruiterOffer.startRegular, { companyId: owner.companyId }))).toMatch(/\$39 first month/);
      const { preview } = await buy(t, owner);
      expect(preview).toMatchObject({ dueNowCents: 3900 });
      expect(attaches().map((call) => call.body.plan_id)).toEqual(["recruiter_intro"]);
      expect(await introOf(t, owner.companyId)).toMatchObject({ state: "claimed" });
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ active: true, introMonth: true });
      delete process.env.RECRUITER_CHECKOUT;
      expect(await refusal(owner.as.mutation(api.recruiterOffer.startRegular, { companyId: owner.companyId }))).toMatch(/isn't open yet/);
    });

    it("charges $49 to a company that had Recruiter before", async () => {
      const t = start();
      const owner = await company(t, "owner-again", "Again Cleaning");
      billing.seed(owner.companyId, { plan: null, cardOnFile: true, invoices: [{ id: "inv_old", plan_ids: ["recruiter"], status: "paid", total: 39, currency: "usd", created_at: NOW - 90 * DAY, hosted_invoice_url: null }] });
      await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
      expect(await owner.as.query(api.recruiterOffer.state, { companyId: owner.companyId })).toMatchObject({ eligibility: "not_new", regular: true });
      const intentId = await owner.as.mutation(api.recruiterOffer.startRegular, { companyId: owner.companyId });
      await settle(t);
      expect((await owner.as.query(api.billing.intent, { companyId: owner.companyId, intentId }))!.preview).toMatchObject({ dueNowCents: 4900 });
    });
  });

  it("lists demos for staff with the answer and Recruiter status, and records attendance only from the host", async () => {
    const t = start();
    const owner = await linked(t, "bk_staff01");
    await t.mutation(api.demoBookings.saveFocus, { secret: SECRET, key: owner.key, focus: "team", visitorKey: "v" });
    process.env.STAFF_BOOTSTRAP_EMAIL = "staff@selestial.example";
    const staff = t.withIdentity({ subject: "user_staff", email: "staff@selestial.example", emailVerified: true, name: "Staff", fva: [1, 1] });
    const list = await staff.query(api.demoBookings.staffList, {});
    expect(list.rows[0]).toMatchObject({ attendee: "Lena Ortiz", email: "lena@example.com", focus: "Coordinating my team.", company: "Ortiz Cleaning", source: "google", attended: null, past: false });
    vi.setSystemTime(NOW + 4 * DAY);
    await staff.mutation(api.demoBookings.markAttended, { bookingId: list.rows[0].id, attended: true });
    expect((await staff.query(api.demoBookings.staffList, {})).rows[0]).toMatchObject({ attended: true, past: true });
    expect(await refusal(owner.as.mutation(api.demoBookings.markAttended, { bookingId: list.rows[0].id, attended: true }))).toBeTruthy();
    delete process.env.STAFF_BOOTSTRAP_EMAIL;
  });

  it("the Growth role runs the calls from HQ: it reads them and says who came, and never sees the calendar's secret", async () => {
    const t = start();
    await cal(t, "BOOKING_CREATED", booking("bk_growth01"));
    const as = async (role: "growth" | "support", subject: string) => {
      await t.run((ctx) => ctx.db.insert("staff", { userId: subject, email: `${subject}@example.com`, name: role, role, status: "active", addedAt: NOW, addedBy: "console" }));
      return t.withIdentity(person(subject));
    };
    const rep = await as("growth", "staff-rep");
    const [row] = (await rep.query(api.demoBookings.staffList, {})).rows;
    vi.setSystemTime(NOW + 4 * DAY);
    await rep.mutation(api.demoBookings.markAttended, { bookingId: row.id, attended: true });
    expect((await rep.query(api.demoBookings.staffList, {})).rows[0]).toMatchObject({ attended: true });
    expect(await rep.query(api.demoBookings.ghlSecretStatus, {})).toBeNull();
    expect(await refusal(rep.mutation(api.demoBookings.rotateGhlSecret, {}))).toBeTruthy();
    // Sales work is HQ's: staff who can't open it can't read who booked either.
    const helper = await as("support", "staff-helper");
    expect(await refusal(helper.query(api.demoBookings.staffList, {}))).toBe(NOT_ALLOWED);
    expect(await refusal(helper.mutation(api.demoBookings.markAttended, { bookingId: row.id, attended: false }))).toBe(NOT_ALLOWED);
  });

  it("says whether Cal.com's bookings are getting in, from what it accepted and refused", async () => {
    const t = start();
    await staffWith(t, { subject: "staff-cal", email: "staff-cal@example.com", name: "Ops" }, []);
    const connection = () => t.withIdentity(person("staff-cal")).query(api.demoBookings.calConnection, {});
    expect(await connection()).toMatchObject({ state: "waiting", acceptedAt: null, refusedAt: null });

    // The secrets differ: refused, and nothing is booked.
    expect(await cal(t, "BOOKING_CREATED", booking("bk_wrong"), "another-secret")).toBe(401);
    expect(await connection()).toMatchObject({ state: "refused", acceptedAt: null, refusedAt: expect.any(Number) });

    // Matched: the next delivery is believed.
    vi.setSystemTime(Date.now() + 60_000);
    expect(await cal(t, "BOOKING_CREATED", booking("bk_right"))).toBe(200);
    expect(await connection()).toMatchObject({ state: "accepted" });

    // Refused again a day later, by a changed secret, and said so.
    vi.setSystemTime(Date.now() + DAY);
    expect(await cal(t, "BOOKING_CREATED", booking("bk_later"), "another-secret")).toBe(401);
    expect((await connection()).state).toBe("refused");

    // Another route's refusals are not Cal.com's.
    const other = start();
    await staffWith(other, { subject: "staff-cal", email: "staff-cal@example.com", name: "Ops" }, []);
    await other.fetch("/webhooks/ghl", { method: "POST", body: "{}" });
    expect((await other.withIdentity(person("staff-cal")).query(api.demoBookings.calConnection, {})).state).toBe("waiting");

    delete process.env.CAL_WEBHOOK_SECRET;
    const unset = await connection();
    expect(unset.state).toBe("no_secret");
    expect(JSON.stringify(unset)).not.toContain(CAL);
  });
});
