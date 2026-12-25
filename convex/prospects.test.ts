/**
 * @vitest-environment edge-runtime
 *
 * Selestial's own acquisition pipeline end to end: iClosed's unsigned webhooks verified by reading back from its API,
 * duplicates and out-of-order deliveries, reschedules, cancellations and rebooking, reconciliation of missed events,
 * GHL calendar deliveries after the switch, the GoHighLevel outbox (failure and recovery), and paid customers
 * protected from stale scheduling events.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { highLevelOn, start, type T } from "../tests/harness";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { STAGES } from "./lib/prospects/pipeline";
import { GHL_CUSTOM_FIELDS } from "./lib/prospects/ghl";
import { scoreFit } from "./lib/demo/fit";

const NOW = Date.UTC(2026, 11, 3, 15);
const HOUR = 3_600_000;
const TOKEN = "test-iclosed-webhook-token-0123456789abcdef";
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

type Call = Record<string, unknown>;
let calls: Call[] = [];
let ghlDown = false;
let ghlRequests: { method: string; path: string; body: unknown }[] = [];
let iclosedReads = 0;

const answers = [
  { statement: "What takes the most time away from running and growing your cleaning business?", answer: "Scheduling cleaners and finding coverage" },
  { statement: "How many cleaners are currently working with you?", answer: "6–15 cleaners" },
  { statement: "How are you managing your cleaning business today?", answer: "Jobber" },
];

function call(id: string, extra: Record<string, unknown> = {}): Call {
  return {
    id,
    contactId: "c-lena",
    inviteeEmail: "lena@example.com",
    inviteeName: "Lena Ortiz",
    dateTimeUTC: new Date(NOW + 48 * HOUR).toISOString(),
    createdAt: new Date(NOW - HOUR).toISOString(),
    updatedAt: new Date(NOW - HOUR).toISOString(),
    questions: answers,
    utm: [
      { utmKey: "utm_source", utmValue: "facebook" },
      { utmKey: "utm_campaign", utmValue: "launch" },
    ],
    task: [],
    ...extra,
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const fakeFetch = (async (input: unknown, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = (init?.method ?? "GET").toUpperCase();
  if (url.host === "public.api.iclosed.io") {
    iclosedReads += 1;
    if (url.pathname === "/v1/eventCalls") {
      const email = url.searchParams.get("inviteeEmails");
      const rows = calls.filter((row) => !email || row.inviteeEmail === email);
      return json({ data: { eventCalls: rows, count: rows.length } });
    }
    if (url.pathname === "/v1/contacts") return json({ data: { contacts: [], count: 0 } });
    return json({}, 404);
  }
  if (url.host === "services.leadconnectorhq.com") {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    ghlRequests.push({ method, path: url.pathname, body });
    if (ghlDown) return json({ message: "down" }, 503);
    if (url.pathname === "/opportunities/pipelines") return json({ pipelines: [{ id: "pipe1", name: "Selestial — User Acquisition", stages: STAGES.map((s) => ({ id: `st_${s.key}`, name: s.name })) }] });
    if (url.pathname.endsWith("/customFields")) return json({ customFields: GHL_CUSTOM_FIELDS.map((f) => ({ id: `f_${f.key}`, name: f.name, fieldKey: `contact.selestial_${f.key}` })) });
    if (url.pathname === "/contacts/upsert") return json({ contact: { id: "ghlc1" }, new: true });
    if (url.pathname === "/opportunities/search") return json({ opportunities: [] });
    if (url.pathname === "/opportunities/" && method === "POST") return json({ opportunity: { id: "opp1" } });
    if (url.pathname.startsWith("/opportunities/") && method === "PUT") return json({ opportunity: { id: "opp1" } });
    return json({}, 404);
  }
  throw new Error(`unexpected ${url}`);
}) as typeof fetch;

async function hook(t: T, body: Record<string, unknown>, token = TOKEN) {
  const response = await t.fetch(`/webhooks/iclosed?key=${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  await settle(t);
  return response.status;
}

let previews = 0;
const booked = (extra: Record<string, unknown> = {}) => ({ hookType: "Call booked", previewId: `prev-${String(++previews).padStart(4, "0")}`, invitee: { email: "lena@example.com" }, startTime: new Date(NOW + 48 * HOUR).toISOString(), ...extra });

async function theProspect(t: T) {
  return t.run(async (ctx) => {
    const p = await ctx.db
      .query("prospects")
      .withIndex("by_email", (q) => q.eq("email", "lena@example.com"))
      .unique();
    const appts = p
      ? await ctx.db
          .query("prospectAppointments")
          .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
          .collect()
      : [];
    return { p: p!, appts };
  });
}

describe("acquisition pipeline", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    calls = [call("101")];
    ghlDown = false;
    ghlRequests = [];
    iclosedReads = 0;
    process.env.ICLOSED_API_KEY = "iclosed_testkey123456";
    process.env.ICLOSED_WEBHOOK_SECRET = TOKEN;
    process.env.GHL_PRIVATE_INTEGRATION_TOKEN = "pit-test-token-0123456789abcdef";
    process.env.GHL_LOCATION_ID = "loc123456789";
    vi.stubGlobal("fetch", fakeFetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    for (const key of ["ICLOSED_API_KEY", "ICLOSED_WEBHOOK_SECRET", "GHL_PRIVATE_INTEGRATION_TOKEN", "GHL_LOCATION_ID"]) delete process.env[key];
  });

  it("refuses a delivery without our token and never trusts the body", async () => {
    const t = await highLevelOn(start());
    expect(await hook(t, booked(), "wrong-token-wrong-token-wrong-token-0000")).toBe(401);
    // A body naming someone iClosed has no call for creates nothing.
    calls = [];
    expect(await hook(t, booked())).toBe(200);
    expect((await theProspect(t)).p).toBeNull();
  });

  it("verifies a booking with the API, scores it, and syncs one GHL opportunity", async () => {
    const t = await highLevelOn(start());
    expect(await hook(t, booked())).toBe(200);
    const { p, appts } = await theProspect(t);
    expect(p).toMatchObject({ stage: "call_booked", opportunityStatus: "open", schedulingStatus: "booked", iclosedContactId: "c-lena", ghlContactId: "ghlc1", ghlOpportunityId: "opp1", syncState: "completed" });
    expect(p.qualification).toMatchObject({ status: "complete", score: 95, category: "strong" });
    expect(p.recommendedAgents?.[0]).toBe("dispatch");
    expect(p.first).toMatchObject({ source: "facebook", campaign: "launch" });
    expect(appts).toHaveLength(1);
    expect(appts[0]).toMatchObject({ provider: "iclosed", providerAppointmentId: "101", status: "scheduled", verifiedBy: "iclosed_api" });
    const posts = ghlRequests.filter((r) => r.path === "/opportunities/" && r.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toMatchObject({ pipelineId: "pipe1", pipelineStageId: "st_call_booked", status: "open" });
    // Empty values are never sent: there's no checkout yet.
    const upsert = ghlRequests.find((r) => r.path === "/contacts/upsert")!.body as { customFields: { id: string }[] };
    expect(upsert.customFields.some((f) => f.id === "f_checkout_reference")).toBe(false);
    expect(upsert.customFields.some((f) => f.id === "f_qualification_score")).toBe(true);
  });

  it("treats a repeated delivery as one and never creates a second opportunity", async () => {
    const t = await highLevelOn(start());
    const same = booked();
    await hook(t, same);
    const reads = iclosedReads;
    await hook(t, same);
    expect(iclosedReads).toBe(reads);
    await t.action(internal.iclosedSync.reconcile, {});
    await settle(t);
    expect(ghlRequests.filter((r) => r.path === "/opportunities/" && r.method === "POST")).toHaveLength(1);
    expect((await theProspect(t)).appts).toHaveLength(1);
  });

  it("follows a reschedule, a cancellation and a rebooking", async () => {
    const t = await highLevelOn(start());
    await hook(t, booked());
    // Rescheduled in place: the same call moves.
    calls = [call("101", { dateTimeUTC: new Date(NOW + 72 * HOUR).toISOString(), updatedAt: new Date(NOW).toISOString(), rescheduleReason: "conflict" })];
    await hook(t, { hookType: "Call rescheduled", previewId: "prev-r001", invitee: { email: "lena@example.com" }, startTime: new Date(NOW + 72 * HOUR).toISOString() });
    expect((await theProspect(t)).p).toMatchObject({ stage: "call_rescheduled", schedulingStatus: "rescheduled" });
    // Cancelled with no replacement.
    vi.setSystemTime(NOW + HOUR);
    calls = [call("101", { dateTimeUTC: new Date(NOW + 72 * HOUR).toISOString(), updatedAt: new Date(NOW + HOUR).toISOString(), cancelledBy: "invitee", cancelReason: "busy" })];
    await hook(t, { hookType: "Call cancelled", previewId: "prev-c001", invitee: { email: "lena@example.com" }, canceled: true });
    const cancelled = (await theProspect(t)).p;
    expect(cancelled).toMatchObject({ stage: "call_cancelled", schedulingStatus: "cancelled" });
    expect(cancelled.currentAppointmentId).toBeUndefined();
    // Booked again: a new call.
    vi.setSystemTime(NOW + 2 * HOUR);
    calls = [...calls, call("102", { createdAt: new Date(NOW + 2 * HOUR).toISOString(), updatedAt: new Date(NOW + 2 * HOUR).toISOString(), dateTimeUTC: new Date(NOW + 96 * HOUR).toISOString() })];
    await hook(t, booked({ startTime: new Date(NOW + 96 * HOUR).toISOString() }));
    const { p, appts } = await theProspect(t);
    expect(p).toMatchObject({ stage: "call_booked", schedulingStatus: "booked" });
    expect(appts.map((a) => a.status).sort()).toEqual(["cancelled", "scheduled"]);
    // The opportunity was updated in place throughout.
    expect(ghlRequests.filter((r) => r.path === "/opportunities/" && r.method === "POST")).toHaveLength(1);
  });

  it("ignores an older read that arrives after a newer one", async () => {
    const t = await highLevelOn(start());
    await t.mutation(internal.prospects.iclosedSynced, { calls: [{ ...parsed("101"), cancelled: true, cancelReason: "busy", updatedAt: NOW }] });
    await t.mutation(internal.prospects.iclosedSynced, { calls: [{ ...parsed("101"), updatedAt: NOW - HOUR }] });
    await settle(t);
    const { p, appts } = await theProspect(t);
    expect(appts[0].status).toBe("cancelled");
    expect(p.stage).not.toBe("call_booked");
  });

  it("recovers a missed booking through reconciliation", async () => {
    const t = await highLevelOn(start());
    await t.action(internal.iclosedSync.reconcile, {});
    await settle(t);
    expect((await theProspect(t)).p.stage).toBe("call_booked");
    const cursor = await t.run(async (ctx) => (await ctx.db.query("acquisitionSettings").first())?.iclosedCursor);
    expect(cursor).toBe(NOW - HOUR);
  });

  it("takes a no-show only from the host's recorded outcome, never from the clock", async () => {
    const t = await highLevelOn(start());
    await hook(t, booked());
    vi.setSystemTime(NOW + 100 * HOUR);
    await t.mutation(internal.prospects.bookingIncompleteSweep, {});
    await t.action(internal.iclosedSync.reconcile, {});
    await settle(t);
    expect((await theProspect(t)).p.stage).toBe("call_booked");
    calls = [call("101", { updatedAt: new Date(NOW + 100 * HOUR).toISOString(), task: [{ outcome: "NO_SALE", noSaleReason: "NO_SHOW" }] })];
    await t.action(internal.iclosedSync.reconcile, {});
    await settle(t);
    expect((await theProspect(t)).p).toMatchObject({ stage: "no_show_rebook", schedulingStatus: "no_show" });
  });

  it("protects a paying customer from a late cancellation", async () => {
    const t = await highLevelOn(start());
    await hook(t, booked());
    const { p } = await theProspect(t);
    const companyId = await t.run(async (ctx) => ctx.db.insert("companies", { name: "Lena Cleaning", timezone: "America/Chicago", pausedAgents: [], createdBy: "u", createdAt: 0 } as never));
    await t.run(async (ctx) => ctx.db.patch(p._id, { accountCompanyId: companyId as Id<"companies"> }));
    await t.run(async (ctx) => {
      const { onFirstPayment } = await import("./prospects");
      await onFirstPayment(ctx, companyId as Id<"companies">, NOW);
    });
    await settle(t);
    expect((await theProspect(t)).p).toMatchObject({ stage: "customer_paid", opportunityStatus: "won", subscriptionStatus: "active" });
    vi.setSystemTime(NOW + HOUR);
    calls = [call("101", { updatedAt: new Date(NOW + HOUR).toISOString(), cancelledBy: "invitee" })];
    await hook(t, { hookType: "Call cancelled", previewId: "prev-c002", invitee: { email: "lena@example.com" }, canceled: true });
    const after = await theProspect(t);
    expect(after.p).toMatchObject({ stage: "customer_paid", opportunityStatus: "won", schedulingStatus: "cancelled" });
    const intake = await t.run(async (ctx) => ctx.db.query("companyIntakes").first());
    expect(intake).toMatchObject({ state: "to_review", constraint: "scheduling", cleaners: "6_15", platform: "jobber" });
    const lastPut = ghlRequests.filter((r) => r.method === "PUT").at(-1)!;
    expect(lastPut.body).toMatchObject({ status: "won", pipelineStageId: "st_customer_paid" });
  });

  it("marks a failed GHL sync, then recovers it on a later run", async () => {
    const t = await highLevelOn(start());
    ghlDown = true;
    await hook(t, booked());
    const failed = await theProspect(t);
    expect(failed.p.syncState).toBe("failed");
    const job = await t.run(async (ctx) => ctx.db.query("acquisitionSyncJobs").first());
    expect(job).toMatchObject({ state: "failed" });
    expect(job!.lastError).toMatch(/Gave up after/);
    ghlDown = false;
    await t.run(async (ctx) => {
      const { queueSync } = await import("./lib/prospects/records");
      await queueSync(ctx, failed.p._id);
    });
    await settle(t);
    expect((await theProspect(t)).p).toMatchObject({ syncState: "completed", ghlOpportunityId: "opp1" });
  });

  it("reports missing GHL configuration as needing attention without retrying", async () => {
    delete process.env.GHL_PRIVATE_INTEGRATION_TOKEN;
    const t = await highLevelOn(start());
    await hook(t, booked());
    const { p } = await theProspect(t);
    expect(p.syncState).toBe("needs_attention");
    expect(p.syncError).toMatch(/GHL_PRIVATE_INTEGRATION_TOKEN/);
    expect(p.stage).toBe("call_booked");
  });

  it("files GHL calendar bookings after the switch on the same prospect", async () => {
    const t = await highLevelOn(start());
    await hook(t, booked());
    await t.run(async (ctx) => {
      const { ghlAppointment } = await import("./prospects");
      await ghlAppointment(ctx, { key: "k1", uid: "ghl_ghlc1", status: "accepted", appointmentId: "ga1", title: null, startTime: NOW + 200 * HOUR, endTime: null, timeZone: "America/Chicago", location: null, meetingUrl: null, attendeeName: "Lena Ortiz", attendeeEmail: "lena@example.com", focus: null, fit: scoreFit({ time_drain: "recruiting", team_size: "31_plus" }) });
    });
    await settle(t);
    const { p, appts } = await theProspect(t);
    expect(appts.map((a) => a.provider).sort()).toEqual(["ghl", "iclosed"]);
    // The iClosed appointment is still kept; the later GHL one is now current.
    expect(p.currentAppointmentId).toBe(appts.find((a) => a.provider === "ghl")!._id);
    // Answers from the GHL calendar merge over the earlier ones and never erase the one it didn't send.
    expect(p.qualification?.answers).toMatchObject({ time_drain: { value: "recruiting" }, team_size: { value: "31_plus" }, current_system: { value: "jobber" } });
    expect(p.qualification?.flags).toEqual({ hiringFocused: true, largeTeam: true });
    const count = await t.run(async (ctx) => (await ctx.db.query("prospects").collect()).length);
    expect(count).toBe(1);
  });
});

function parsed(id: string) {
  return {
    callId: id,
    contactId: "c-lena",
    inviteeEmail: "lena@example.com",
    inviteeName: "Lena Ortiz",
    startAt: NOW + 48 * HOUR,
    endAt: null,
    timeZone: null,
    hostName: null,
    hostEmail: null,
    cancelled: false,
    cancelReason: null,
    rescheduled: false,
    outcome: null,
    noSaleReason: null,
    objection: null,
    answers: {},
    utm: {},
    createdAt: NOW - HOUR,
    updatedAt: NOW,
  };
}
