/**
 * @vitest-environment edge-runtime
 *
 * Selestial's own calls booked on Cal.com reach the acquisition pipeline: the signed webhook (/webhooks/cal) makes one
 * prospect with one open opportunity per person and one GoHighLevel record, however many times Cal.com delivers, in
 * whatever order, through reschedules and cancellations. What can't be matched to a person waits for one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { highLevelOn, person, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { signCalForTests } from "./lib/demo/booking";
import { GHL_CUSTOM_FIELDS } from "./lib/prospects/ghl";
import { STAGES } from "./lib/prospects/pipeline";

const NOW = Date.UTC(2026, 11, 21, 15);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const CAL = "cal-webhook-secret";
// The first test also loads the whole backend, which takes longer than the default on a busy machine.
vi.setConfig({ testTimeout: 30_000 });
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
let ghl: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
let clock = 0;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fakeFetch = (async (input: unknown, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = (init?.method ?? "GET").toUpperCase();
  if (url.host !== "services.leadconnectorhq.com") throw new Error(`unexpected ${url.host}`);
  ghl.push({ method, path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : null });
  if (url.pathname === "/opportunities/pipelines") return json({ pipelines: [{ id: "pipe1", name: "Selestial — User Acquisition", stages: STAGES.map((s) => ({ id: `st_${s.key}`, name: s.name })) }] });
  if (url.pathname.endsWith("/customFields")) return json({ customFields: GHL_CUSTOM_FIELDS.map((f) => ({ id: `f_${f.key}`, name: f.name, fieldKey: `contact.selestial_${f.key}` })) });
  if (url.pathname === "/contacts/upsert") return json({ contact: { id: "ghlc1" }, new: true });
  if (url.pathname === "/opportunities/search") return json({ opportunities: [] });
  if (url.pathname.startsWith("/opportunities/")) return json({ opportunity: { id: "opp1" } });
  return json({}, 404);
}) as typeof fetch;

/** One delivery, signed. `at` orders it as Cal.com would; the same body twice is Cal.com retrying. */
function delivery(triggerEvent: string, payload: Record<string, unknown>, at?: number) {
  clock += 1000;
  return JSON.stringify({ triggerEvent, createdAt: new Date(at ?? NOW + clock).toISOString(), payload });
}
async function send(t: T, body: string, secret = CAL) {
  const response = await t.fetch("/webhooks/cal", { method: "POST", headers: { "x-cal-signature-256": await signCalForTests(secret, body), "content-type": "application/json" }, body });
  await settle(t);
  return response.status;
}
const booking = (uid: string, extra: Record<string, unknown> = {}) => ({
  uid,
  title: "Selestial demo",
  startTime: new Date(NOW + 3 * DAY).toISOString(),
  endTime: new Date(NOW + 3 * DAY + HOUR / 2).toISOString(),
  organizer: { id: 7, name: "Malik", username: "malik", email: "host@selestial.example", timeZone: "America/Chicago" },
  eventTypeId: 42,
  attendees: [{ name: "Lena Ortiz", email: "Lena@Example.com", timeZone: "America/New_York" }],
  metadata: { utm_source: "facebook", utm_medium: "paid", utm_campaign: "launch", utm_id: "120210000000000001" },
  ...extra,
});

const all = (t: T) =>
  t.run(async (ctx) => ({
    prospects: await ctx.db.query("prospects").collect(),
    appointments: await ctx.db.query("prospectAppointments").collect(),
    bookings: await ctx.db.query("demoBookings").collect(),
    inbox: await ctx.db.query("acquisitionInbox").collect(),
    jobs: await ctx.db.query("acquisitionSyncJobs").collect(),
  }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  ghl = [];
  clock = 0;
  vi.stubGlobal("fetch", fakeFetch);
  vi.stubEnv("CAL_WEBHOOK_SECRET", CAL);
  vi.stubEnv("GHL_PRIVATE_INTEGRATION_TOKEN", "pit-test-token-0123456789abcdef");
  vi.stubEnv("GHL_LOCATION_ID", "loc123456789");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("a Cal.com booking becomes one prospect", () => {
  it("sends nothing to GoHighLevel, which is no longer Selestial's CRM, not even a sync queued before that", async () => {
    const t = start();
    expect(await send(t, delivery("BOOKING_CREATED", booking("bk_noghl1")))).toBe(200);
    const { prospects, jobs } = await all(t);
    expect(prospects[0]).toMatchObject({ stage: "call_booked", schedulingProvider: "cal" });
    expect(jobs).toHaveLength(0);
    const jobId = await t.run((ctx) => ctx.db.insert("acquisitionSyncJobs", { prospectId: prospects[0]._id, state: "queued", attempts: 0, nextAttemptAt: NOW, requestedAt: NOW, updatedAt: NOW }));
    expect(await t.action(internal.prospectSync.run, { jobId })).toBe("not_due");
    expect(await t.run((ctx) => ctx.db.get(jobId))).toMatchObject({ state: "completed", attempts: 0 });
    expect(ghl).toHaveLength(0);
  });

  it("creates the prospect, its appointment, its attribution and one GoHighLevel opportunity", async () => {
    const t = await highLevelOn(start());
    expect(await send(t, delivery("BOOKING_CREATED", booking("bk_first1")))).toBe(200);
    const { prospects, appointments } = await all(t);
    expect(prospects).toHaveLength(1);
    expect(prospects[0]).toMatchObject({ email: "lena@example.com", name: "Lena Ortiz", stage: "call_booked", opportunityStatus: "open", schedulingStatus: "booked", schedulingProvider: "cal", timeZone: "America/New_York" });
    expect(prospects[0].first).toMatchObject({ source: "facebook", campaign: "launch", campaignId: "120210000000000001" });
    // A booking is not permission to market.
    expect(prospects[0].consent).toEqual({ email: "unknown", sms: "unknown" });
    expect(appointments).toHaveLength(1);
    expect(appointments[0]).toMatchObject({ provider: "cal", providerAppointmentId: "bk_first1", status: "scheduled", verifiedBy: "cal_webhook", startAt: NOW + 3 * DAY, hostName: "Malik" });
    expect(ghl.filter((r) => r.method === "POST" && r.path === "/opportunities/")).toHaveLength(1);
  });

  it("changes nothing when the same delivery comes twice, and refuses a wrong signature", async () => {
    const t = await highLevelOn(start());
    const body = delivery("BOOKING_CREATED", booking("bk_first1"));
    await send(t, body);
    const before = await all(t);
    const calls = ghl.length;
    expect(await send(t, body)).toBe(200);
    const after = await all(t);
    expect(after.prospects).toEqual(before.prospects);
    expect(after.appointments).toEqual(before.appointments);
    expect(ghl.length).toBe(calls);
    expect(await send(t, delivery("BOOKING_CREATED", booking("bk_forged1")), "wrong")).toBe(401);
    expect((await all(t)).bookings).toHaveLength(1);
  });

  it("keeps one prospect and one open opportunity through a reschedule, delivered twice", async () => {
    const t = await highLevelOn(start());
    await send(t, delivery("BOOKING_CREATED", booking("bk_first1")));
    const moved = delivery("BOOKING_RESCHEDULED", booking("bk_second", { rescheduleUid: "bk_first1", startTime: new Date(NOW + 5 * DAY).toISOString(), endTime: new Date(NOW + 5 * DAY + HOUR / 2).toISOString() }));
    await send(t, moved);
    await send(t, moved);
    const { prospects, appointments } = await all(t);
    expect(prospects).toHaveLength(1);
    expect(prospects[0]).toMatchObject({ stage: "call_rescheduled", schedulingStatus: "rescheduled", opportunityStatus: "open" });
    expect(appointments.map((a) => [a.providerAppointmentId, a.status]).sort()).toEqual([["bk_first1", "cancelled"], ["bk_second", "scheduled"]]);
    expect(appointments.find((a) => a._id === prospects[0].currentAppointmentId)?.providerAppointmentId).toBe("bk_second");
    // Attribution stays with the first booking.
    expect(prospects[0].first).toMatchObject({ source: "facebook", campaign: "launch" });
    expect(ghl.filter((r) => r.method === "POST" && r.path === "/opportunities/")).toHaveLength(1);
  });

  it("ends in the same place when the reschedule arrives before the booking it moved", async () => {
    const t = await highLevelOn(start());
    const first = delivery("BOOKING_CREATED", booking("bk_first1"));
    const moved = delivery("BOOKING_RESCHEDULED", booking("bk_second", { rescheduleUid: "bk_first1", startTime: new Date(NOW + 5 * DAY).toISOString() }));
    await send(t, moved);
    await send(t, first);
    const { prospects, appointments } = await all(t);
    expect(prospects).toHaveLength(1);
    expect(appointments.filter((a) => a.status === "scheduled").map((a) => a.providerAppointmentId)).toEqual(["bk_second"]);
    expect(prospects[0].currentAppointmentId).toBe(appointments.find((a) => a.providerAppointmentId === "bk_second")!._id);
  });

  it("moves the stage on a cancellation, and a late older delivery never undoes it", async () => {
    const t = await highLevelOn(start());
    const created = NOW + 1000;
    await send(t, delivery("BOOKING_CREATED", booking("bk_first1"), created));
    await send(t, delivery("BOOKING_CANCELLED", booking("bk_first1"), created + HOUR));
    expect((await all(t)).prospects[0]).toMatchObject({ stage: "call_cancelled", schedulingStatus: "cancelled" });
    await send(t, delivery("BOOKING_CREATED", booking("bk_first1"), created + 60_000));
    const { prospects, appointments } = await all(t);
    expect(prospects[0]).toMatchObject({ stage: "call_cancelled" });
    expect(appointments.map((a) => a.status)).toEqual(["cancelled"]);
  });

  it("joins a person already known from another calendar instead of making a second record", async () => {
    const t = await highLevelOn(start());
    await t.mutation(internal.prospects.iclosedContactSeen, { contact: { contactId: "c-lena", email: "lena@example.com", name: "Lena", phone: null, timeZone: null, status: null, updatedAt: null } });
    await send(t, delivery("BOOKING_CREATED", booking("bk_first1")));
    const { prospects } = await all(t);
    expect(prospects).toHaveLength(1);
    expect(prospects[0]).toMatchObject({ iclosedContactId: "c-lena", stage: "call_booked", schedulingProvider: "cal" });
  });

  it("never moves a paying customer back", async () => {
    const t = await highLevelOn(start());
    await t.mutation(internal.prospects.iclosedContactSeen, { contact: { contactId: "c-lena", email: "lena@example.com", name: "Lena", phone: null, timeZone: null, status: null, updatedAt: null } });
    await t.run(async (ctx) => {
      const p = (await ctx.db.query("prospects").first())!;
      await ctx.db.patch(p._id, { stage: "customer_paid", opportunityStatus: "won" });
    });
    await send(t, delivery("BOOKING_CREATED", booking("bk_first1")));
    expect((await all(t)).prospects[0]).toMatchObject({ stage: "customer_paid", opportunityStatus: "won" });
  });
});

describe("what can't be filed by itself waits for a person", () => {
  it("a booking without an email makes no prospect and is listed for review", async () => {
    const t = await highLevelOn(start());
    await send(t, delivery("BOOKING_CREATED", booking("bk_noemail", { attendees: [{ name: "Someone" }] })));
    const { prospects, inbox } = await all(t);
    expect(prospects).toEqual([]);
    expect(inbox).toEqual([expect.objectContaining({ provider: "cal", status: "failed", detail: expect.stringContaining("no email") })]);
    // Nothing about the person is repeated in the review list.
    expect(JSON.stringify(inbox)).not.toContain("Someone");
  });

  it("a moved booking that now names another known person stays with the first and asks", async () => {
    const t = await highLevelOn(start());
    await send(t, delivery("BOOKING_CREATED", booking("bk_first1")));
    await t.mutation(internal.prospects.iclosedContactSeen, { contact: { contactId: "c-omar", email: "omar@example.com", name: "Omar", phone: null, timeZone: null, status: null, updatedAt: null } });
    await send(t, delivery("BOOKING_RESCHEDULED", booking("bk_second", { rescheduleUid: "bk_first1", attendees: [{ name: "Omar", email: "omar@example.com", timeZone: "America/New_York" }] })));
    const { prospects, appointments, inbox } = await all(t);
    const lena = prospects.find((p) => p.email === "lena@example.com")!;
    expect(prospects).toHaveLength(2);
    expect(appointments.every((a) => a.prospectId === lena._id)).toBe(true);
    expect(inbox).toEqual([expect.objectContaining({ provider: "cal", status: "failed", detail: expect.stringContaining("different person") })]);
  });

  it("a request the host hasn't approved is not a booked call", async () => {
    const t = await highLevelOn(start());
    await send(t, delivery("BOOKING_REQUESTED", booking("bk_asked1")));
    expect((await all(t)).appointments).toEqual([]);
    await send(t, delivery("BOOKING_CREATED", booking("bk_asked1")));
    expect((await all(t)).prospects[0]).toMatchObject({ stage: "call_booked" });
  });

  it("an event type that isn't a sales call never reaches the pipeline", async () => {
    vi.stubEnv("DEMO_CAL_EVENT_TYPE_IDS", "42");
    vi.stubEnv("DEMO_CAL_ORGANIZERS", "malik");
    const t = await highLevelOn(start());
    await send(t, delivery("BOOKING_CREATED", booking("bk_support", { eventTypeId: 99 })));
    const { prospects, bookings } = await all(t);
    expect(bookings).toHaveLength(1);
    expect(prospects).toEqual([]);
  });
});

describe("the host's word on attendance", () => {
  it("recorded in Setup reaches the pipeline once; the clock alone never does", async () => {
    const t = await highLevelOn(start());
    await staffWith(t, { subject: "staff-a", email: "staff-a@example.com", name: "Ops" }, []);
    await send(t, delivery("BOOKING_CREATED", booking("bk_first1")));
    vi.setSystemTime(NOW + 4 * DAY);
    expect((await all(t)).prospects[0].stage).toBe("call_booked");
    const id = (await all(t)).bookings[0]._id;
    await t.withIdentity(person("staff-a")).mutation(api.demoBookings.markAttended, { bookingId: id, attended: true });
    const { prospects, appointments } = await all(t);
    expect(prospects[0]).toMatchObject({ stage: "decision_pending", schedulingStatus: "completed" });
    expect(appointments[0]).toMatchObject({ status: "completed", attendanceSource: "host" });
  });

  it("a host absence, or one nobody explained, never becomes the prospect's no-show", async () => {
    const t = await highLevelOn(start());
    await staffWith(t, { subject: "staff-a", email: "staff-a@example.com", name: "Ops" }, []);
    await send(t, delivery("BOOKING_CREATED", booking("bk_first1")));
    vi.setSystemTime(NOW + 4 * DAY);
    const id = (await all(t)).bookings[0]._id;
    const as = t.withIdentity(person("staff-a"));
    await as.mutation(api.demoBookings.markAttended, { bookingId: id, attended: false, absence: "host" });
    await as.mutation(api.demoBookings.markAttended, { bookingId: id, attended: false });
    expect((await all(t)).prospects[0].stage).toBe("call_booked");
    await as.mutation(api.demoBookings.markAttended, { bookingId: id, attended: false, absence: "attendee" });
    expect((await all(t)).prospects[0].stage).toBe("no_show_rebook");
  });
});

describe("reconciling what was missed", () => {
  /** A booking confirmed while the webhook wrote only the booking, as before this path existed. */
  async function missed(t: T, uid: string, extra: Record<string, unknown> = {}) {
    await t.run((ctx) => ctx.db.insert("demoBookings", { uid, status: "accepted", startTime: NOW - DAY, attendeeEmail: `${uid}@example.com`, attendeeName: uid, events: ["x"], firstSeenAt: NOW - 3 * DAY, verifiedAt: NOW - 3 * DAY, updatedAt: NOW, ...extra } as never));
  }
  const staff = async (t: T) => {
    await staffWith(t, { subject: "staff-a", email: "staff-a@example.com", name: "Ops" }, []);
    return t.withIdentity(person("staff-a"));
  };
  const window = { from: NOW - 10 * DAY, to: NOW + DAY };

  it("the preview explains every booking and writes nothing", async () => {
    const t = await highLevelOn(start());
    const as = await staff(t);
    await missed(t, "bk_missed1");
    await missed(t, "bk_missed2", { attendeeEmail: undefined });
    await send(t, delivery("BOOKING_CREATED", booking("bk_filed01")));
    const before = await all(t);
    const view = await as.query(api.growthReconcile.overview, window);
    expect(view).toMatchObject({ confirmed: 3, setup: 3, byCalendar: { cal: 3 }, pipeline: { ready: 1, no_email: 1, filed: 1 }, meta: { no_choice_recorded: 3 }, crm: { in_ghl: 1 } });
    expect(view.gaps.map((g) => [g.standing, g.canFile]).sort()).toEqual([["no_email", false], ["ready", true]]);
    expect(await all(t)).toEqual(before);
  });

  it("files only what was chosen, quietly, once", async () => {
    const t = await highLevelOn(start());
    const as = await staff(t);
    await missed(t, "bk_missed1");
    await missed(t, "bk_missed2");
    const chosen = (await all(t)).bookings[0]._id;
    expect(await as.mutation(api.growthReconcile.apply, { bookingIds: [chosen], confirm: "FILE" })).toEqual({ filed: 1, left: 0 });
    expect(await as.mutation(api.growthReconcile.apply, { bookingIds: [chosen], confirm: "FILE" })).toEqual({ filed: 0, left: 1 });
    await settle(t);
    const { prospects, jobs } = await all(t);
    expect(prospects).toEqual([expect.objectContaining({ email: "bk_missed1@example.com", stage: "call_booked" })]);
    expect(prospects[0].consent).toEqual({ email: "unknown", sms: "unknown" });
    // Nothing left the building: no GoHighLevel job, no call, no message.
    expect(jobs).toEqual([]);
    expect(ghl).toEqual([]);
  });

  it("never files someone who asked to be forgotten after booking; a booking they make later is a new one", async () => {
    const t = await highLevelOn(start());
    const as = await staff(t);
    await missed(t, "bk_missed1");
    const { keyHash, keyOf } = await import("./lib/growth/dataRights");
    const hash = await keyHash(keyOf("bk_missed1@example.com")!);
    await t.run(async (ctx) => ctx.db.insert("growthDataRights", { kind: "erasure", keyKind: "email", keyHash: hash, keyHint: "b", subjects: { prospects: [], contacts: [], partners: [] }, state: "completed", unit: 0, batchSize: 1, counts: {}, reason: "They asked us to.", staffId: (await ctx.db.query("staff").first())!._id, createdAt: NOW - DAY, updatedAt: NOW - DAY } as never));
    expect((await as.query(api.growthReconcile.overview, window)).gaps).toEqual([expect.objectContaining({ standing: "erased", canFile: false })]);
    expect(await as.mutation(api.growthReconcile.apply, { bookingIds: [(await all(t)).bookings[0]._id], confirm: "FILE" })).toEqual({ filed: 0, left: 1 });
    await send(t, delivery("BOOKING_CREATED", booking("bk_later01", { attendees: [{ name: "Back", email: "bk_missed1@example.com", timeZone: "America/New_York" }] })));
    expect((await all(t)).prospects).toHaveLength(1);
  });

  it("is refused to a signed-in person who isn't staff", async () => {
    const t = await highLevelOn(start());
    await expect(t.withIdentity(person("someone")).query(api.growthReconcile.overview, window)).rejects.toThrow();
  });
});

describe("attribution and one word on attendance", () => {
  const visit = (at: number, campaign: string) => ({ at, source: "facebook", campaign });
  it("the confirmation page's earlier visit becomes the first touch, whichever arrives first", async () => {
    const t = await highLevelOn(start());
    vi.stubEnv("PUBLIC_FORM_SECRET", "test-form-secret");
    await send(t, delivery("BOOKING_CREATED", booking("bk_first1")));
    const row = (await all(t)).bookings[0];
    await t.run(async (ctx) => {
      await ctx.db.patch(row._id, { touches: { first: visit(NOW - 5 * DAY, "awareness"), last: visit(NOW - HOUR, "launch") } });
      const { calTouches } = await import("./lib/prospects/cal");
      await calTouches(ctx as never, (await ctx.db.get(row._id))!);
    });
    expect((await all(t)).prospects[0].first).toMatchObject({ campaign: "awareness" });
  });

  it("attendance recorded in Growth is the same word in the Setup funnel", async () => {
    const t = await highLevelOn(start());
    await staffWith(t, { subject: "staff-a", email: "staff-a@example.com", name: "Ops" }, []);
    await send(t, delivery("BOOKING_CREATED", booking("bk_first1")));
    vi.setSystemTime(NOW + 4 * DAY);
    const { prospects } = await all(t);
    await t.withIdentity(person("staff-a")).mutation(api.acquisitionWorkspace.recordAttendance, { prospectId: prospects[0]._id, attended: true });
    const after = await all(t);
    expect(after.bookings[0]).toMatchObject({ attended: true });
    expect(after.prospects[0].stage).toBe("decision_pending");
  });
});
