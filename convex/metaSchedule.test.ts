/**
 * @vitest-environment edge-runtime
 *
 * Meta's "Schedule" from the server (convex/lib/demo/schedule.ts), and the dataset switch (convex/metaConversions.ts):
 * Cal.com's signed webhook, the confirmation page's request (its cookie choice and campaign visits), reschedules,
 * cancellations, and a stand-in for Meta's Conversions API that records exactly what would leave Selestial.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOW, person, staffWith, type T, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { signCalForTests } from "./lib/demo/booking";
import { conversionRef } from "./lib/demo/chain";
import { CHECK_TEST_CODE, checkDataset, metaConfig, setMetaTransportForTests, sha256Hex } from "./lib/meta/capi";
import { datasetMismatch, DATASET_RECORDED_SINCE } from "./metaConversions";

const SECRET = "test-form-secret";
const CAL = "cal-webhook-secret";
const TOKEN = "EAAtest_only_not_a_real_token_0123456789";
const NEW_DATASET = "1177194188060448";
const OLD_DATASET = "350913587937360";
const DAY = 86_400_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

type MetaCall = { url: string; method: string; headers: Record<string, string>; body: { data: Record<string, unknown>[]; access_token?: string; test_event_code?: string } | null; raw: string };
let metaCalls: MetaCall[] = [];
let metaAnswer: { status: number; body: unknown } | null = null;
/** Meta's answer to reading the dataset (GET), when it differs from its answer to sending. */
let readAnswer: { status: number; body: unknown } | null = null;
function metaTransport(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const raw = String(init?.body ?? "");
  metaCalls.push({ url: String(input), method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string>, body: raw ? JSON.parse(raw) : null, raw });
  const answer = (init?.method === "GET" ? readAnswer : null) ?? metaAnswer ?? { status: 200, body: { events_received: 1, fbtrace_id: "trace_1" } };
  return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
}
const sends = () => metaCalls.filter((call) => call.method === "POST");

let deliveries = 0;
async function cal(t: T, triggerEvent: string, payload: Record<string, unknown>) {
  deliveries += 1;
  const body = JSON.stringify({ triggerEvent, createdAt: new Date(Date.now() + deliveries).toISOString(), payload });
  const response = await t.fetch("/webhooks/cal", { method: "POST", headers: { "x-cal-signature-256": await signCalForTests(CAL, body), "content-type": "application/json" }, body });
  await settle(t);
  return response.status;
}
/** The same delivery again, byte for byte (Cal.com retrying). */
async function calAgain(t: T, body: string) {
  await t.fetch("/webhooks/cal", { method: "POST", headers: { "x-cal-signature-256": await signCalForTests(CAL, body), "content-type": "application/json" }, body });
  await settle(t);
}

const booking = (uid: string, extra: Record<string, unknown> = {}) => ({
  uid,
  title: "Selestial demo",
  startTime: new Date(NOW + 3 * DAY).toISOString(),
  endTime: new Date(NOW + 3 * DAY + 30 * 60_000).toISOString(),
  organizer: { name: "Host", timeZone: "America/Chicago" },
  attendees: [{ name: "Lena Ortiz", email: "Lena@Example.com", timeZone: "America/New_York" }],
  location: "integrations:google:meet",
  ...extra,
});

/** What the confirmation page's request carried (src/lib/attribution/request.ts), as the web server passes it. */
const ADS = {
  first: { source: "fb", medium: "paid_social", campaign: "platform_calls", campaignId: "120200000000001", term: "120200000000002", content: "120200000000003", placement: "Instagram_Stories", fbclid: "IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX", landing: "/ai-team", at: NOW - DAY },
  last: { source: "fb", medium: "paid_social", campaign: "platform_calls", campaignId: "120200000000001", fbclid: "IwAR2F4-dbP0l7Mn1IawQQGCINEz7PYX", landing: "/ai-team", at: NOW - DAY },
  consent: { ads: true, at: NOW - DAY },
  fbp: "fb.1.1700000000000.1234567890",
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15",
};
const NO_ADS = { first: { ...ADS.first, fbclid: undefined }, consent: { ads: false, at: NOW - DAY }, userAgent: ADS.userAgent };

async function confirm(t: T, uid: string, journey?: Record<string, unknown>) {
  const result = await t.mutation(api.demoBookings.confirm, { secret: SECRET, uid, visitorKey: "visitor-1", ...(journey ? { journey: journey as never } : {}) });
  await settle(t);
  if (result.status !== "ok") throw new Error(result.status);
  return result.key;
}

const metaRows = (t: T) => t.run((ctx) => ctx.db.query("metaEvents").collect()) as Promise<Doc<"metaEvents">[]>;
const bookingRow = (t: T, uid: string) => t.run((ctx) => ctx.db.query("demoBookings").withIndex("by_uid", (q) => q.eq("uid", uid)).unique());

describe("Meta Schedule from the server", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.PUBLIC_FORM_SECRET = SECRET;
    process.env.CAL_WEBHOOK_SECRET = CAL;
    process.env.META_PIXEL_ID = NEW_DATASET;
    process.env.META_CONVERSIONS_API_ACCESS_TOKEN = TOKEN;
    process.env.META_CONVERSIONS_API_ENABLED = "1";
    // Tests run on no deployment, which is never production: events go only with a test code.
    process.env.META_TEST_EVENT_CODE = "TEST123";
    process.env.SITE_ORIGIN = "https://www.selestial.io";
    metaCalls = [];
    metaAnswer = null;
    readAnswer = null;
    setMetaTransportForTests(metaTransport as typeof fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const key of ["PUBLIC_FORM_SECRET", "CAL_WEBHOOK_SECRET", "META_PIXEL_ID", "META_CONVERSIONS_API_ACCESS_TOKEN", "META_CONVERSIONS_API_ENABLED", "META_TEST_EVENT_CODE", "SITE_ORIGIN"]) delete process.env[key];
    setMetaTransportForTests(null);
  });

  it("sends one Schedule for a webhook-confirmed booking, with the browser's event id and only what Meta may receive", async () => {
    const t = start();
    const key = await confirm(t, "bk_ads_1", ADS);
    expect(await metaRows(t)).toHaveLength(0); // the browser said it booked; nothing is confirmed yet
    await cal(t, "BOOKING_CREATED", booking("bk_ads_1"));
    const [row] = await metaRows(t);
    expect(row).toMatchObject({ eventName: "Schedule", eventId: `schedule_${conversionRef("bk_ads_1")}`, status: "accepted", datasetId: NEW_DATASET, sourcePath: "/demo/confirmed" });
    expect(row.companyId).toBeUndefined();
    // The page's Pixel uses the very same id, so Meta keeps one.
    const view = await t.query(api.demoBookings.view, { key });
    expect(view.state === "confirmed" && view.conversion).toMatchObject({ ref: conversionRef("bk_ads_1"), fresh: true });
    expect(`schedule_${view.state === "confirmed" ? view.conversion?.ref : ""}`).toBe(row.eventId);

    expect(sends()).toHaveLength(1);
    const call = sends()[0];
    expect(call.url).toBe(`https://graph.facebook.com/v27.0/${NEW_DATASET}/events`);
    const event = call.body!.data[0] as { event_name: string; event_id: string; event_source_url: string; user_data: Record<string, unknown>; custom_data: Record<string, unknown> };
    expect(event.event_name).toBe("Schedule");
    expect(event.event_id).toBe(row.eventId);
    expect(event.event_source_url).toBe("https://www.selestial.io/demo/confirmed");
    expect(event.user_data).toEqual({ em: [await sha256Hex("lena@example.com")], fbp: ADS.fbp, fbc: `fb.1.${ADS.last.at}.${ADS.last.fbclid}`, client_user_agent: ADS.userAgent });
    expect(event.custom_data).toEqual({ content_name: "selestial_call", content_category: "sales_call", content_ids: ["platform"], content_type: "product", booking_provider: "cal" });
    // Never the attendee's name, plain email, the booking id or the campaign.
    expect(call.raw).not.toMatch(/Lena|example\.com|bk_ads_1|platform_calls/i);
    expect(call.body!.test_event_code).toBe("TEST123");
    // Selestial keeps the full campaign record on the booking, Meta's ids and placement included.
    expect((await bookingRow(t, "bk_ads_1"))?.touches?.first).toMatchObject({ campaignId: "120200000000001", term: "120200000000002", content: "120200000000003", placement: "Instagram_Stories" });
  });

  it("counts the booking when the webhook comes first and the confirmation page second, and never twice", async () => {
    const t = start();
    deliveries += 1;
    const body = JSON.stringify({ triggerEvent: "BOOKING_CREATED", createdAt: new Date(Date.now() + deliveries).toISOString(), payload: booking("bk_order_1") });
    await calAgain(t, body);
    expect(await metaRows(t)).toHaveLength(0); // no choice known yet
    const key = await confirm(t, "bk_order_1", ADS);
    expect((await metaRows(t)).map((r) => r.status)).toEqual(["accepted"]);
    // Cal.com retries the same delivery, the visitor refreshes and opens the page again.
    await calAgain(t, body);
    await confirm(t, "bk_order_1", ADS);
    await t.query(api.demoBookings.view, { key });
    expect(await metaRows(t)).toHaveLength(1);
    expect(sends()).toHaveLength(1);
  });

  it("sends nothing without an advertising yes, and counts it once a yes is given on the page", async () => {
    const t = start();
    const key = await confirm(t, "bk_no_1", NO_ADS);
    await cal(t, "BOOKING_CREATED", booking("bk_no_1"));
    expect(await metaRows(t)).toHaveLength(0);
    expect((await bookingRow(t, "bk_no_1"))?.meta).toMatchObject({ adsAllowed: false });
    expect((await bookingRow(t, "bk_no_1"))?.touches?.first?.fbclid).toBeUndefined();
    // An older "yes" never replaces a newer "no".
    await t.mutation(api.demoBookings.noteConsent, { secret: SECRET, key, visitorKey: "visitor-1", journey: { ...ADS, consent: { ads: true, at: NOW - 2 * DAY } } as never });
    await settle(t);
    expect(await metaRows(t)).toHaveLength(0);
    // The visitor allows advertising on the confirmation page itself.
    vi.setSystemTime(NOW + 60_000);
    await t.mutation(api.demoBookings.noteConsent, { secret: SECRET, key, visitorKey: "visitor-1", journey: { ...ADS, consent: { ads: true, at: NOW + 30_000 } } as never });
    await settle(t);
    expect((await metaRows(t)).map((r) => [r.eventName, r.status])).toEqual([["Schedule", "accepted"]]);
  });

  it("never counts a booking the host hasn't accepted, or one that only the browser announced", async () => {
    const t = start();
    await confirm(t, "bk_req_1", ADS);
    await cal(t, "BOOKING_REQUESTED", booking("bk_req_1"));
    await confirm(t, "bk_pending_1", ADS);
    expect(await metaRows(t)).toHaveLength(0);
  });

  it("keeps a reschedule as the same appointment, with the first booking's campaign", async () => {
    const t = start();
    await confirm(t, "bk_first_1", ADS);
    await cal(t, "BOOKING_CREATED", booking("bk_first_1"));
    await cal(t, "BOOKING_RESCHEDULED", booking("bk_moved_1", { rescheduleUid: "bk_first_1", startTime: new Date(NOW + 5 * DAY).toISOString(), endTime: new Date(NOW + 5 * DAY + 30 * 60_000).toISOString() }));
    // Cal.com opens the confirmation page again for the new booking.
    const key = await confirm(t, "bk_moved_1", ADS);
    const rows = await metaRows(t);
    expect(rows.map((r) => r.eventId)).toEqual([`schedule_${conversionRef("bk_first_1")}`]);
    const view = await t.query(api.demoBookings.view, { key });
    expect(view.state === "confirmed" && view.conversion?.ref).toBe(conversionRef("bk_first_1"));
    expect((await bookingRow(t, "bk_moved_1"))?.touches?.first?.campaign).toBe("platform_calls");
  });

  it("withdraws a Schedule whose booking was cancelled before it went, and never resends it", async () => {
    const t = start();
    process.env.META_CONVERSIONS_API_ENABLED = "0"; // delivery off: the event waits
    await confirm(t, "bk_cancel_1", ADS);
    await cal(t, "BOOKING_CREATED", booking("bk_cancel_1"));
    expect((await metaRows(t)).map((r) => r.status)).toEqual(["held"]);
    await cal(t, "BOOKING_CANCELLED", booking("bk_cancel_1"));
    process.env.META_CONVERSIONS_API_ENABLED = "1";
    await t.mutation(internal.metaConversions.sweep, {});
    await settle(t);
    const [row] = await metaRows(t);
    expect(row.status).toBe("withdrawn");
    expect(row.lastError).toMatch(/cancelled/);
    expect(sends()).toHaveLength(0);
  });

  it("records nothing from a backend that isn't production without a test code", async () => {
    const t = start();
    delete process.env.META_TEST_EVENT_CODE;
    await confirm(t, "bk_dev_1", ADS);
    await cal(t, "BOOKING_CREATED", booking("bk_dev_1"));
    expect(await metaRows(t)).toHaveLength(0);
  });

  describe("switching datasets", () => {
    it("never sends an event queued for the old dataset to the new one", async () => {
      const t = start();
      process.env.META_PIXEL_ID = OLD_DATASET;
      process.env.META_CONVERSIONS_API_ENABLED = "0";
      await confirm(t, "bk_switch_1", ADS);
      await cal(t, "BOOKING_CREATED", booking("bk_switch_1"));
      expect((await metaRows(t)).map((r) => [r.status, r.datasetId])).toEqual([["held", OLD_DATASET]]);
      // The new dataset is configured and delivery turned on.
      process.env.META_PIXEL_ID = NEW_DATASET;
      process.env.META_CONVERSIONS_API_ENABLED = "1";
      await t.mutation(internal.metaConversions.sweep, {});
      await settle(t);
      const [row] = await metaRows(t);
      expect(row.status).toBe("withdrawn");
      expect(row.lastError).toContain(OLD_DATASET);
      expect(sends()).toHaveLength(0);
      // A booking made after the switch goes to the new dataset.
      await confirm(t, "bk_switch_2", ADS);
      await cal(t, "BOOKING_CREATED", booking("bk_switch_2"));
      expect(sends().map((c) => c.url)).toEqual([`https://graph.facebook.com/v27.0/${NEW_DATASET}/events`]);
    });

    it("withdraws a waiting row made before rows recorded their dataset, and leaves newer ones alone", () => {
      expect(datasetMismatch({ datasetId: undefined, createdAt: DATASET_RECORDED_SINCE - 1 }, NEW_DATASET)).toMatch(/before/);
      expect(datasetMismatch({ datasetId: undefined, createdAt: DATASET_RECORDED_SINCE + 1 }, NEW_DATASET)).toBeNull();
      expect(datasetMismatch({ datasetId: NEW_DATASET, createdAt: NOW }, NEW_DATASET)).toBeNull();
      expect(datasetMismatch({ datasetId: OLD_DATASET, createdAt: NOW }, NEW_DATASET)).toContain(NEW_DATASET);
      expect(datasetMismatch({ datasetId: OLD_DATASET, createdAt: NOW }, null)).toBeNull();
    });

    it("checks the token by sending one test event, never a conversion, and never puts the token in the address", async () => {
      readAnswer = { status: 200, body: { id: NEW_DATASET, name: "Selestial" } };
      expect(await checkDataset(metaConfig())).toEqual({ ok: true, datasetId: NEW_DATASET, name: "Selestial", readable: true, traceId: "trace_1" });
      expect(metaCalls.map((call) => [call.method, call.url])).toEqual([
        ["GET", `https://graph.facebook.com/v27.0/${NEW_DATASET}?fields=id,name`],
        ["POST", `https://graph.facebook.com/v27.0/${NEW_DATASET}/events`],
      ]);
      expect(metaCalls[0].url).not.toContain(TOKEN);
      expect(metaCalls[0].headers.Authorization).toBe(`Bearer ${TOKEN}`);
      const sent = metaCalls[1].body!;
      expect(sent.test_event_code).toBe("TEST123");
      expect(sent.data).toHaveLength(1);
      expect(sent.data[0]).toMatchObject({ event_name: "SelestialConnectionCheck", action_source: "system_generated" });
      expect(sent.data[0].custom_data).toBeUndefined();
    });

    it("passes a token that can send but not read, and explains a token that can't send", async () => {
      delete process.env.META_TEST_EVENT_CODE;
      readAnswer = { status: 403, body: { error: { message: "(#100) Missing Permission", code: 100 } } };
      expect(await checkDataset(metaConfig())).toMatchObject({ ok: true, readable: false, name: null });
      // Without a configured code the check still goes as a test event.
      expect(metaCalls[1].body!.test_event_code).toBe(CHECK_TEST_CODE);
      metaAnswer = { status: 403, body: { error: { message: `(#100) Missing Permission ${TOKEN}`, code: 100 } } };
      const refused = await checkDataset(metaConfig());
      expect(refused.ok).toBe(false);
      expect(!refused.ok && refused.message).toContain("Generate access token");
      expect(JSON.stringify(refused)).not.toContain(TOKEN);
      readAnswer = { status: 200, body: { id: OLD_DATASET } };
      metaAnswer = null;
      expect((await checkDataset(metaConfig())).ok).toBe(false);
    });

    it("keeps an event the token wasn't allowed to send, to try again once the token is fixed", async () => {
      const t = start();
      metaAnswer = { status: 403, body: { error: { message: "(#100) Missing Permission", code: 100 } } };
      await confirm(t, "bk_perm", ADS);
      await cal(t, "BOOKING_CREATED", booking("bk_perm"));
      const [row] = await metaRows(t);
      // Tried again on the retry schedule, never settled as a refused event: Staff can send it once the token is fixed.
      expect(row.attempts).toBeGreaterThan(1);
      expect(row.lastError).toMatch(/Token not allowed/);
      if (row.status === "failed") expect(row.lastError).toMatch(/^Gave up after/);
      else expect(row.status).toBe("retry");
    });

    it("lets an admin check the connection and shows the dataset id and the answer, never the token", async () => {
      const t = start();
      await staffWith(t, { subject: "staff-admin", email: "staff-admin@example.com", name: "Admin" }, []);
      const admin = t.withIdentity(person("staff-admin"));
      readAnswer = { status: 200, body: { id: NEW_DATASET, name: "Selestial" } };
      await admin.mutation(api.metaConversions.checkConnection, {});
      await settle(t);
      const health = await admin.query(api.metaConversions.health, {});
      expect(health.datasetId).toBe(NEW_DATASET);
      expect(health.lastCheck).toMatchObject({ ok: true, datasetId: NEW_DATASET, current: true });
      expect(JSON.stringify(health)).not.toContain(TOKEN);
    });
  });

  describe("HQ › Sales › Ad tracking campaign funnel", () => {
    it("counts appointments once per chain, attendance, qualified calls and costs from the entered spend", async () => {
      const t = start();
      await staffWith(t, { subject: "staff-admin", email: "staff-admin@example.com", name: "Admin" }, []);
      const admin = t.withIdentity(person("staff-admin"));
      await confirm(t, "bk_f_1", ADS);
      await cal(t, "BOOKING_CREATED", booking("bk_f_1"));
      await cal(t, "BOOKING_RESCHEDULED", booking("bk_f_1b", { rescheduleUid: "bk_f_1" }));
      await confirm(t, "bk_f_2", NO_ADS);
      await cal(t, "BOOKING_CREATED", booking("bk_f_2"));
      await confirm(t, "bk_f_3", ADS);
      await cal(t, "BOOKING_CREATED", booking("bk_f_3"));
      await cal(t, "BOOKING_CANCELLED", booking("bk_f_3"));
      const moved = (await bookingRow(t, "bk_f_1b"))!;
      await t.run((ctx) => ctx.db.patch(moved._id, { fit: { version: "1", complete: true, answers: {}, score: 9, tier: "strong", flags: [], at: NOW } }));
      await admin.mutation(api.demoBookings.markAttended, { bookingId: moved._id, attended: true });
      await admin.mutation(api.demoBookings.markAttended, { bookingId: (await bookingRow(t, "bk_f_2"))!._id, attended: false });
      const month = new Date(NOW).toISOString().slice(0, 7);
      await admin.mutation(api.acquisitionFunnel.setSpend, { month, amountCents: 40000 });
      const funnel = await admin.query(api.acquisitionFunnel.funnel, { month });
      expect(funnel.appointments).toMatchObject({ confirmed: 2, cancelled: 1, attended: 1, noShow: 1, unrecorded: 0, qualified: 1, withAdsChoice: 1 });
      expect(funnel.costs.perAppointment).toBe(20000);
      expect(funnel.costs.perRegistration).toBeNull();
      expect(funnel.byCampaign.find((row) => row.label === "fb / paid_social / platform_calls")).toMatchObject({ appointments: 2, attended: 1 });
      expect(funnel.delivery.scheduleQueued).toBe(2);
    });
  });
});
