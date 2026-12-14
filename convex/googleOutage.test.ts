/**
 * @vitest-environment edge-runtime
 *
 * A Google outage end to end, with the real worker (convex/googleWork.ts `run`) and the real calendar executor:
 * only Google itself is fake. It answers 503 to the calendar for a while, then comes back. The simulation in
 * convex/failureSimulation.test.ts drives the dispatcher with the worker's outcome given by hand; this one lets
 * the worker reach that outcome itself, through googleCall's own classification.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, JOB_START, NOW, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { SCOPE } from "./lib/google/features";
import { backoff, enqueue, MAX_ATTEMPTS } from "./lib/google/jobs";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 7)));
const ENV = { GOOGLE_CLIENT_ID: "client-id.apps.test", GOOGLE_CLIENT_SECRET: "client-secret-not-real", MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test" };
const b64url = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * A fake Google: sign-in always works; the calendar answers 503 to everything while `down`. Events are kept by
 * their id the way Calendar does: creating an id that exists answers 409, and PUT replaces.
 */
function fakeGoogle(state: { down: boolean; calendarCalls: number; events: Map<string, unknown>; creates: number }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
      if (url.includes("oauth2.googleapis.com/token")) {
        return json(200, { access_token: "access-1", refresh_token: "refresh-1", scope: [SCOPE.openid, SCOPE.email, SCOPE.calendarList, SCOPE.calendarEvents, SCOPE.calendarFreeBusy].join(" "), expires_in: 3600, id_token: `${b64url({ alg: "none" })}.${b64url({ sub: "sub-1", email: "owner@alpha.test" })}.sig` });
      }
      if (url.includes("/calendar/")) {
        state.calendarCalls += 1;
        if (state.down) return json(503, { error: { code: 503, message: "The service is currently unavailable.", status: "UNAVAILABLE" } });
        if (method === "GET") return json(200, { items: [...state.events.values()], nextSyncToken: `token-${state.calendarCalls}` });
        const body = JSON.parse(String(init?.body ?? "{}")) as { id?: string };
        const id = body.id ?? decodeURIComponent(new URL(url).pathname.split("/").pop()!);
        if (method === "POST") {
          if (state.events.has(id)) return json(409, { error: { code: 409, message: "The requested identifier already exists." } });
          state.creates += 1;
        }
        state.events.set(id, { ...body, id });
        return json(200, { ...body, id });
      }
      return json(404, { error: "not faked" });
    }),
  );
}

async function connectCalendar(t: T, companyId: Id<"companies">, as: ReturnType<T["withIdentity"]>, calendar: string) {
  const { url } = await as.mutation(api.google.startConnect, { companyId, feature: "calendar" });
  const response = await t.fetch(`/oauth/google/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=c`, { method: "GET" });
  const token = new URL(response.headers.get("location")!).searchParams.get("pending")!;
  await as.mutation(api.google.confirmConnect, { companyId, token });
  return t.run(async (ctx) => {
    const connection = (await ctx.db.query("googleConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!;
    await ctx.db.insert("googleResources", { companyId, connectionId: connection._id, kind: "calendar_sync", externalId: calendar, label: "Work", access: "verified", addedBy: connection.connectedBy, createdAt: Date.now() });
    return connection._id;
  });
}

const openIncidents = (t: T) => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => row.check === "google" && !row.resolvedAt));
const settle = (t: T) => t.finishAllScheduledFunctions(() => vi.runAllTimers());

describe("a Google outage through the real worker", { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("an unanswered calendar write waits as uncertain, backs off, stops after its tries, never makes an event twice, and recovers", async () => {
    const t = start();
    const google = { down: false, calendarCalls: 0, events: new Map<string, unknown>(), creates: 0 };
    fakeGoogle(google);
    const a = await company(t, "owner-a", "Alpha Cleaning");
    const b = await company(t, "owner-b", "Beta Cleaning");
    const connections = [await connectCalendar(t, a.companyId, a.as, "work@alpha.test"), await connectCalendar(t, b.companyId, b.as, "work@beta.test")];
    await settle(t);

    // Google goes down; each company then adds a meeting, which asks for a calendar sync at once.
    google.down = true;
    google.calendarCalls = 0;
    for (const { as, companyId } of [a, b]) {
      const ownerId = await t.run(async (ctx) => (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())!._id);
      await as.mutation(api.calendarEvents.create, { companyId, kind: "meeting", title: "Weekly ops", notes: "", location: "Office", startsAt: JOB_START, endsAt: JOB_START + HOUR, memberIds: [ownerId], cleanerIds: [] });
    }
    const jobs = await t.run(async (ctx) => (await ctx.db.query("googleJobs").collect()).filter((row) => row.kind === "calendar_sync" && row.status !== "done").map((row) => row._id));
    expect(jobs).toHaveLength(2);
    const rows = () => t.run(async (ctx) => Promise.all(jobs.map((id) => ctx.db.get(id))));

    // The dispatcher starts due work; the real worker writes to Google, gets no answer it can trust, and settles
    // the try as uncertain itself: it is tried again later, never written blind in a loop.
    const waits: number[] = [];
    const callsAfterTry: number[] = [];
    for (let round = 0; round < MAX_ATTEMPTS + 3; round += 1) {
      await t.mutation(internal.googleWork.tick, {});
      await settle(t);
      const first = (await rows())[0]!;
      if (first.status === "uncertain" && first.attempts === waits.length + 1) waits.push(first.nextAt - first.updatedAt);
      callsAfterTry.push(google.calendarCalls);
      vi.setSystemTime(Date.now() + 2 * HOUR + MINUTE);
    }

    expect(waits).toEqual([1, 2, 3, 4].map((attempt) => backoff(attempt)));
    for (const row of await rows()) {
      expect(row).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS });
      expect(row!.lastError).toMatch(new RegExp(`^Gave up after ${MAX_ATTEMPTS} attempts: `));
    }
    // Google was reached only while tries were left: nothing after the last one.
    expect(callsAfterTry.at(-1)).toBe(callsAfterTry[MAX_ATTEMPTS - 1]);
    expect(google.calendarCalls).toBeGreaterThan(0);

    await t.mutation(internal.operations.runCheck, { check: "google" });
    expect((await openIncidents(t)).map((row) => [row.kind, row.companyId]).sort()).toEqual(
      [
        ["google_job_failed", a.companyId],
        ["google_job_failed", b.companyId],
      ].sort(),
    );

    // Google is back: queuing the same work again reuses each job and the real worker finishes it once. Each
    // meeting is one event in Google, however many writes went unanswered, and the incidents close.
    google.down = false;
    for (const [index, row] of (await rows()).entries()) {
      expect(await t.run((ctx) => enqueue(ctx, { companyId: row!.companyId, connectionId: connections[index], kind: "calendar_sync", key: row!.key, payload: {}, again: true }))).toMatchObject({ repeated: false, status: "queued" });
    }
    await t.mutation(internal.googleWork.tick, {});
    await settle(t);
    expect((await rows()).map((row) => [row!.status, row!.attempts])).toEqual([
      ["done", 1],
      ["done", 1],
    ]);
    expect(google.events.size).toBe(2);
    expect(google.creates).toBe(2);
    await t.mutation(internal.operations.runCheck, { check: "google" });
    expect(await openIncidents(t)).toEqual([]);
  });
});
