/**
 * @vitest-environment edge-runtime
 *
 * Demo video watch progress copied onto an existing GoHighLevel contact (convex/demoVideo.ts).
 * A stand-in answers as GoHighLevel; nothing leaves the test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { DEMO_VIDEO_DURATION_SECONDS, maxPercent } from "./lib/demoVideo/intervals";
import { setGhlTrackingTransportForTests } from "./lib/ghlTracking/config";

const TOKEN = "pit-tracking-test-token-0123456789";
const LOCATION = "lD4QK8YDVqL9cLDI2xKI";
const SECRET = "test-public-form-secret";
const CID = "contact12";

type Call = { method: string; path: string; body: unknown };
let calls: Call[] = [];
let contact: { id: string; locationId: string; tags: string[]; customFields: { id: string; value: string }[] } | null = null;
let fieldsPresent = true;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function ghlTransport(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  const method = (init?.method ?? "GET").toUpperCase();
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  calls.push({ method, path: url.pathname, body });
  if (url.pathname === `/locations/${LOCATION}/customFields`) {
    return Promise.resolve(
      json({
        customFields: fieldsPresent
          ? [
              { id: "cf_seconds", name: "Demo Video Seconds Watched" },
              { id: "cf_percent", name: "Demo Video Max Percent" },
            ]
          : [{ id: "cf_source", name: "UTM Source" }],
      }),
    );
  }
  if (url.pathname === `/contacts/${CID}` && method === "GET") {
    return Promise.resolve(contact ? json({ contact }) : json({ message: "not found" }, 404));
  }
  if (url.pathname === `/contacts/${CID}` && method === "PUT") return Promise.resolve(json({ contact: { id: CID } }));
  if (url.pathname === `/contacts/${CID}/tags` && method === "POST") return Promise.resolve(json({ tags: body?.tags ?? [] }));
  if (url.pathname.includes("/opportunities") || url.pathname.includes("/upsert")) return Promise.resolve(json({ message: "must not create or change opportunities" }, 500));
  return Promise.resolve(json({ message: `unexpected ${method} ${url.pathname}` }, 500));
}

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function record(t: T, intervals: { start: number; end: number }[], cid = CID, visitorKey = "visitor-1") {
  return t.mutation(api.demoVideo.record, { cid, intervals, visitorKey, secret: SECRET });
}

describe("demo video watch progress", { timeout: 20_000 }, () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calls = [];
    fieldsPresent = true;
    contact = { id: CID, locationId: LOCATION, tags: ["demo-booked"], customFields: [] };
    process.env.PUBLIC_FORM_SECRET = SECRET;
    process.env.GHL_TRACKING_TOKEN = TOKEN;
    process.env.GHL_TRACKING_LOCATION_ID = LOCATION;
    setGhlTrackingTransportForTests(ghlTransport as typeof fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    setGhlTrackingTransportForTests(null);
    delete process.env.PUBLIC_FORM_SECRET;
    delete process.env.GHL_TRACKING_TOKEN;
    delete process.env.GHL_TRACKING_LOCATION_ID;
  });

  it("holds progress when tracking credentials are unset, and sends nothing", async () => {
    delete process.env.GHL_TRACKING_TOKEN;
    delete process.env.GHL_TRACKING_LOCATION_ID;
    const t = start();
    expect(await record(t, [{ start: 0, end: 60 }])).toEqual({ ok: true, recorded: true });
    await settle(t);
    const row = await t.run((ctx) => ctx.db.query("demoVideoProgress").first());
    expect(row).toMatchObject({ cid: CID, status: "held" });
    expect(calls).toEqual([]);
  });

  it("writes increasing fields and cumulative tags for a booked contact", async () => {
    const t = start();
    await record(t, [{ start: 0, end: 120 }]);
    await settle(t);
    expect(calls.find((call) => call.method === "PUT" && call.path === `/contacts/${CID}`)?.body).toEqual({
      customFields: [
        { id: "cf_seconds", field_value: "120", fieldValue: "120" },
        { id: "cf_percent", field_value: String(maxPercent(120)), fieldValue: String(maxPercent(120)) },
      ],
    });
    expect(calls.find((call) => call.path === `/contacts/${CID}/tags`)?.body).toEqual({ tags: ["demo-video-25"] });
    expect(calls.some((call) => call.path.includes("upsert") || call.path.includes("opportunities"))).toBe(false);
    const row = await t.run((ctx) => ctx.db.query("demoVideoProgress").first());
    expect(row?.status).toBe("completed");
    expect(row?.secondsWatched).toBe(120);
  });

  it("unions later visits, ignores a lower out-of-order update, and does not re-add tags", async () => {
    const t = start();
    await record(t, [{ start: 0, end: 60 }]);
    await settle(t);
    calls = [];
    contact = { id: CID, locationId: LOCATION, tags: ["demo-booked"], customFields: [{ id: "cf_seconds", value: "60" }, { id: "cf_percent", value: String(maxPercent(60)) }] };
    await record(t, [{ start: 50, end: 130 }]);
    await settle(t);
    const row = await t.run((ctx) => ctx.db.query("demoVideoProgress").first());
    expect(row?.secondsWatched).toBe(130);
    expect(calls.find((call) => call.path === `/contacts/${CID}/tags`)?.body).toEqual({ tags: ["demo-video-25"] });

    calls = [];
    const before = row!.secondsWatched;
    expect(await record(t, [{ start: 0, end: 10 }])).toEqual({ ok: true, recorded: false });
    await settle(t);
    const after = await t.run((ctx) => ctx.db.query("demoVideoProgress").first());
    expect(after?.secondsWatched).toBe(before);
    expect(calls).toEqual([]);
  });

  it("keeps trying the last part after many good sends, when GoHighLevel stops answering for a moment", async () => {
    const t = start();
    for (let part = 1; part <= 8; part += 1) {
      await record(t, [{ start: 0, end: part * 20 }]);
      await settle(t);
      vi.advanceTimersByTime(10_000);
    }
    let down = true;
    setGhlTrackingTransportForTests(((input: RequestInfo | URL, init?: RequestInit) => (down ? Promise.resolve(json({ message: "try later" }, 503)) : ghlTransport(input, init))) as typeof fetch);
    calls = [];
    await record(t, [{ start: 0, end: DEMO_VIDEO_DURATION_SECONDS }]);
    await t.finishInProgressScheduledFunctions();
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    expect(await t.run((ctx) => ctx.db.query("demoVideoProgress").first())).toMatchObject({ status: "retry", attempts: 1, secondsWatched: DEMO_VIDEO_DURATION_SECONDS });
    down = false;
    await settle(t);
    expect(await t.run((ctx) => ctx.db.query("demoVideoProgress").first())).toMatchObject({ status: "completed", attempts: 0, maxPercent: 100 });
    expect(calls.find((call) => call.path === `/contacts/${CID}/tags`)?.body).toMatchObject({ tags: expect.arrayContaining(["demo-video-100"]) });
  });

  it("never has two sends for one person at once, and sends what came in meanwhile", async () => {
    const t = start();
    await record(t, [{ start: 0, end: 60 }]);
    const id = (await t.run((ctx) => ctx.db.query("demoVideoProgress").first()))!._id;
    const first = (await t.mutation(internal.demoVideo.claim, { progressId: id }))!;
    vi.advanceTimersByTime(5);
    expect(await record(t, [{ start: 60, end: 130 }])).toEqual({ ok: true, recorded: true });
    expect(await t.mutation(internal.demoVideo.claim, { progressId: id })).toBeNull();
    await t.mutation(internal.demoVideo.settle, { progressId: id, claimedAt: first.claimedAt, outcome: { kind: "completed", tagsApplied: [] } });
    await settle(t);
    expect(calls.filter((call) => call.method === "PUT").map((call) => (call.body as { customFields: { field_value: string }[] }).customFields[0].field_value)).toEqual(["130"]);
    expect(await t.run((ctx) => ctx.db.query("demoVideoProgress").first())).toMatchObject({ status: "completed", secondsWatched: 130 });
  });

  it("skips a contact without a booking tag or fb-lead-form, and never creates one", async () => {
    contact = { id: CID, locationId: LOCATION, tags: ["selestial-saas"], customFields: [] };
    const t = start();
    await record(t, [{ start: 0, end: 80 }]);
    await settle(t);
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
    const row = await t.run((ctx) => ctx.db.query("demoVideoProgress").first());
    expect(row?.status).toBe("skipped");
  });

  it("writes progress for a Meta lead-form contact that has no booking tag", async () => {
    contact = { id: CID, locationId: LOCATION, tags: ["fb-lead-form"], customFields: [] };
    const t = start();
    await record(t, [{ start: 0, end: 80 }]);
    await settle(t);
    expect(calls.find((call) => call.method === "PUT" && call.path === `/contacts/${CID}`)?.body).toEqual({
      customFields: [
        { id: "cf_seconds", field_value: "80", fieldValue: "80" },
        { id: "cf_percent", field_value: String(maxPercent(80)), fieldValue: String(maxPercent(80)) },
      ],
    });
    expect(calls.find((call) => call.path === `/contacts/${CID}/tags`)?.body).toEqual({ tags: ["demo-video-25"] });
    expect(calls.some((call) => call.path.includes("upsert") || call.path.includes("opportunities"))).toBe(false);
    expect(await t.run((ctx) => ctx.db.query("demoVideoProgress").first())).toMatchObject({ status: "completed" });
  });

  it("still adds tags when the custom fields are missing", async () => {
    fieldsPresent = false;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const t = start();
    await record(t, [{ start: 0, end: DEMO_VIDEO_DURATION_SECONDS }]);
    await settle(t);
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
    expect(calls.find((call) => call.path === `/contacts/${CID}/tags`)?.body).toEqual({ tags: ["demo-video-25", "demo-video-50", "demo-video-75", "demo-video-100"] });
    warn.mockRestore();
  });

  it("refuses a bad id and a wrong secret, and rate-limits a contact", async () => {
    const t = start();
    expect(await record(t, [{ start: 0, end: 10 }], "{{contact.id}}")).toEqual({ ok: false, reason: "invalid" });
    await expect(t.mutation(api.demoVideo.record, { cid: CID, intervals: [{ start: 0, end: 10 }], visitorKey: "visitor-1", secret: "wrong" })).rejects.toThrow(/not found/i);
    for (let i = 0; i < 12; i += 1) expect((await record(t, [{ start: 0, end: 10 + i * 0.2 }])).ok).toBe(true);
    expect(await record(t, [{ start: 0, end: 20 }])).toEqual({ ok: false, reason: "limited" });
  });
});
