/**
 * @vitest-environment edge-runtime
 *
 * iClosed bookings from /ai-team end to end (convex/demoBookings.ts iclosedReceived, convex/http.ts): the shared
 * secret, duplicate deliveries, the stored fit score, cancellations, GHL answers after the cutover, and the
 * pre-call page's confirmed-booking conversion reference.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NOW, person, start, staffWith, type T } from "../tests/harness";
import { api } from "./_generated/api";

const FORM = "test-form-secret";
const SECRET = "iclosed-secret-0123456789abcdef";
const DAY = 86_400_000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function iclosed(t: T, body: Record<string, unknown>, key: string | null = SECRET) {
  const response = await t.fetch(`/webhooks/iclosed${key ? `?key=${key}` : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  await settle(t);
  return response.status;
}

const QUESTIONS = {
  "1_question": "What takes the most time away from running and growing your cleaning business?",
  "1_response": "I’m handling most of this myself",
  "2_question": "How many cleaners are currently working with you?",
  "2_response": "6–15 cleaners",
  "3_question": "How are you managing your cleaning business today?",
  "3_response": "Jobber",
};
const booked = (callId: string, extra: Record<string, unknown> = {}) => ({ hookType: "CALL_BOOKED", eventData: { uuid: callId, invitee_start_time: new Date(NOW + 2 * DAY).toISOString(), invitee: { fullName: "Pat Owner", email: "pat@example.com" }, ...QUESTIONS, ...extra } });
const rows = (t: T) => t.run(async (ctx) => ctx.db.query("demoBookings").collect());

describe("iClosed bookings", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.PUBLIC_FORM_SECRET = FORM;
    process.env.ICLOSED_WEBHOOK_SECRET = SECRET;
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const name of ["PUBLIC_FORM_SECRET", "ICLOSED_WEBHOOK_SECRET"]) delete process.env[name];
  });

  it("reads only deliveries carrying the secret", async () => {
    const t = start();
    expect(await iclosed(t, booked("call-forged"), null)).toBe(401);
    expect(await iclosed(t, booked("call-forged"), "wrong-secret-0123456789abcdef")).toBe(401);
    expect(await rows(t)).toHaveLength(0);
    delete process.env.ICLOSED_WEBHOOK_SECRET;
    expect(await iclosed(t, booked("call-unset"))).toBe(401);
  });

  it("stores one booking with its fit score, once, however often iClosed retries", async () => {
    const t = start();
    expect(await iclosed(t, booked("call-0001"))).toBe(200);
    expect(await iclosed(t, booked("call-0001"))).toBe(200);
    const [row] = await rows(t);
    expect(row).toMatchObject({ uid: "icl_call-0001", provider: "iclosed", status: "accepted", attendeeEmail: "pat@example.com" });
    expect(row.fit).toMatchObject({ complete: true, score: 100, tier: "strong", answers: { time_drain: "owner_does_all", team_size: "6_15", current_system: "jobber" }, version: "ai-team-fit.v1" });
    expect(row.events).toHaveLength(1);
  });

  it("keeps the score when a cancellation arrives without answers, and marks a booking without answers incomplete", async () => {
    const t = start();
    await iclosed(t, booked("call-0002"));
    await iclosed(t, { hookType: "CALL_CANCELLED", eventData: { uuid: "call-0002" } });
    const [row] = await rows(t);
    expect(row.status).toBe("cancelled");
    expect(row.fit?.score).toBe(100);
    await iclosed(t, { hookType: "CALL_BOOKED", eventData: { uuid: "call-0003" } });
    const other = (await rows(t)).find((r) => r.uid === "icl_call-0003")!;
    expect(other.fit).toMatchObject({ complete: false, missing: ["time_drain", "team_size", "current_system"] });
    expect(other.fit?.score).toBeUndefined();
  });

  it("gives the pre-call page a stable conversion reference only once the booking is confirmed", async () => {
    const t = start();
    const result = await t.mutation(api.demoBookings.confirm, { secret: FORM, uid: "icl_call-0004", visitorKey: "v" });
    if (result.status !== "ok") throw new Error(result.status);
    const before = await t.query(api.demoBookings.view, { key: result.key });
    expect(before.state).toBe("confirming");
    await iclosed(t, booked("call-0004"));
    const after = await t.query(api.demoBookings.view, { key: result.key });
    if (after.state !== "confirmed") throw new Error(after.state);
    expect(after.conversion).toMatchObject({ fresh: true, provider: "iclosed" });
    expect(after.conversion!.ref).toMatch(/^[0-9a-f]{24}$/);
    expect(JSON.stringify(after)).not.toContain("call-0004");
    expect(after.booking.links).toBeNull();
    vi.setSystemTime(NOW + 3 * DAY);
    const later = await t.query(api.demoBookings.view, { key: result.key });
    if (later.state !== "confirmed") throw new Error(later.state);
    expect(later.conversion).toMatchObject({ ref: after.conversion!.ref, fresh: false });
  });

  it("shows the fit to staff, never to the page", async () => {
    const t = start();
    await iclosed(t, booked("call-0005", { "1_response": "Recruiting and onboarding cleaners", "2_response": "31+ cleaners" }));
    await staffWith(t, { subject: "staff-fit", email: "staff-fit@example.com", name: "Ops" }, []);
    const list = await t.withIdentity(person("staff-fit")).query(api.demoBookings.staffList, {});
    expect(list.rows[0].fit).toMatchObject({ complete: true, score: 65, tier: "Potential full-platform fit", flags: ["Hiring-focused", "Implementation review"] });
  });
});
