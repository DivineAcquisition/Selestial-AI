/** @vitest-environment edge-runtime */
/**
 * Platform review (P4-050 to P4-055): texting, Gmail and Google. A carrier suspension stays until the carriers lift
 * it, mail waiting for Gmail goes when it recovers, a cancelled review reply can be approved again, cancelled visits
 * leave the calendar, removed Quo numbers are ignored, and Owner-only documents stay out of the shared Drive folder.
 * Each test failed before its repair. Every provider call goes to a fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeGoogle } from "../tests/fakeGoogle";
import { fakeQuo, QUO_NUMBER } from "../tests/fakeQuo";
import { company, drainScheduled, JOB_END, JOB_START, NOW, seedVisit, start, type T } from "../tests/harness";
import { confirmGmail, DAY, flush, HOUR, indeedApplication, later, recruiterTestEnv, setup, type Setup } from "../tests/recruiterHarness";
import { fakeTelnyx, KEY as TEXTING_KEY, prepare, submit } from "../tests/textingHarness";
import { ADMIN } from "../tests/trustHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { eventIdFor } from "./lib/google/calendar";
import { SCOPE } from "./lib/google/features";

// ── 1. Texting: "Run again" on a registration the carriers suspended ──────────────────────────────

describe("texting: a number whose campaign the carriers suspended", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.TELNYX_API_KEY = "KEY_test";
    process.env.MAILBOX_TOKEN_KEY = TEXTING_KEY;
    process.env.STAFF_BOOTSTRAP_EMAIL = ADMIN.email;
    process.env.TELNYX_WEBHOOK_URL = "https://deployment.convex.site.test";
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    for (const name of ["TELNYX_API_KEY", "MAILBOX_TOKEN_KEY", "STAFF_BOOTSTRAP_EMAIL", "TELNYX_WEBHOOK_URL"]) delete process.env[name];
  });

  it("staff pressing 'Run again from where it stopped' does not switch texting back on while the carriers still have the campaign suspended", async () => {
    vi.stubGlobal("fetch", fakeTelnyx().fetcher);
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const admin = t.withIdentity(ADMIN);
    await prepare(t, as, companyId, { activities: ["job_offers", "arrival_reminders"] });
    const { requestId } = await submit(as, companyId);
    await admin.mutation(api.texting.approve, { requestId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.run((ctx) => ctx.db.get(requestId)))?.status).toBe("active");

    // The carriers suspend the campaign. The daily check sees it and stops texts.
    const suspended = fakeTelnyx({ campaign: () => "TCR_SUSPENDED" });
    vi.stubGlobal("fetch", suspended.fetcher);
    await t.action(internal.texting.checkActive, { requestId });
    expect((await t.run((ctx) => ctx.db.get(requestId)))?.status).toBe("interrupted");
    expect((await as.query(api.compliance.profile, { companyId })).messaging.registration.status).toBe("suspended");

    // The staff console offers "Run again from where it stopped" on this "Suspended by carriers" row. The campaign
    // is still TCR_SUSPENDED at the carriers, so texting must stay off.
    await admin.mutation(api.texting.retry, { requestId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await as.query(api.compliance.profile, { companyId })).messaging.registration.status).toBe("suspended");
  });
});

// ── 2. Gmail: an inbox that stopped answering for a while and then came back ─────────────────────

const GMAIL_KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));
const GMAIL_ENV = { GOOGLE_CLIENT_ID: "client-id.apps.test", GOOGLE_CLIENT_SECRET: "client-secret-not-real", MAILBOX_TOKEN_KEY: GMAIL_KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test" };

describe("gmail: messages that waited for an inbox that was not answering", () => {
  let undo = () => {};
  let google: ReturnType<typeof fakeGoogle>;
  let gmailDown = false;
  beforeEach(() => {
    undo = recruiterTestEnv();
    for (const [name, value] of Object.entries(GMAIL_ENV)) vi.stubEnv(name, value);
    google = fakeGoogle();
    gmailDown = false;
    // Google's token endpoint keeps answering; the Gmail API itself has an outage while `gmailDown` is set.
    vi.stubGlobal("fetch", (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (gmailDown && url.hostname === "gmail.googleapis.com") return new Response(JSON.stringify({ error: { code: 503, message: "Backend Error" } }), { status: 503 });
      return google.fetch(input, init);
    }) as typeof fetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    undo();
  });

  async function connectShared(s: Setup, purposes: ("sales" | "hiring" | "care" | "operations")[]) {
    google.state.codes.add("good-code");
    const { url } = await s.as.mutation(api.inboxes.startConnect, { companyId: s.companyId, purposes, historyDays: 0, canSend: true });
    const state = new URL(url).searchParams.get("state")!;
    const response = await s.t.fetch(`/oauth/google/callback?state=${encodeURIComponent(state)}&code=good-code`, { method: "GET" });
    await flush(s.t);
    await confirmGmail(s, response);
    return (await s.t.run(async (ctx) => (await ctx.db.query("mailboxConnections").collect()).find((row) => row.provider === "gmail")!._id)) as Id<"mailboxConnections">;
  }
  const invitation = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.purpose === "application_invitation"));

  it("sends the applicant email that waited while Gmail was down, once the inbox reads again and shows Connected", async () => {
    const s = await setup();
    const connectionId = await connectShared(s, ["hiring"]);

    // Gmail stops answering for three reads in a row: the inbox shows "Not answering" and its mail waits.
    gmailDown = true;
    for (let i = 0; i < 3; i += 1) await s.t.action(internal.recruiterInbox.sync, { connectionId });
    expect(await s.t.run((ctx) => ctx.db.get(connectionId))).toMatchObject({ status: "error" });
    await s.receive(indeedApplication());
    await s.approveAll();
    expect((await invitation(s))[0]).toMatchObject({ status: "held", refusal: "inbox_disconnected" });
    expect(google.state.sent).toEqual([]);

    // Gmail answers again. The next timed read succeeds and the inbox is "Connected" again, with nothing for the
    // Owner to do (no reconnect is asked for). The applicant's invitation must go now.
    gmailDown = false;
    await s.t.action(internal.recruiterInbox.sync, { connectionId });
    await flush(s.t);
    expect(await s.t.run((ctx) => ctx.db.get(connectionId))).toMatchObject({ status: "connected" });
    expect((await s.as.query(api.inboxes.list, { companyId: s.companyId })).inboxes.find((row) => row.id === connectionId)).toMatchObject({ state: "Connected" });
    // A day of timers and sweeps later, it must have gone from the company's inbox.
    await later(s.t, DAY);
    expect((await invitation(s))[0]).toMatchObject({ status: "sent", provider: "gmail" });
  });
});

// ── 3. Google Business Profile: a reply whose publish job was cancelled ───────────────────────────

const GOOGLE_KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 7)));
const GOOGLE_ENV = { GOOGLE_CLIENT_ID: "client-id.apps.test", GOOGLE_CLIENT_SECRET: "client-secret-not-real", MAILBOX_TOKEN_KEY: GOOGLE_KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test" };
const b64url = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

describe("google business profile: approving a review reply", () => {
  let t: T;
  const calls: { url: string; method: string }[] = [];
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const [name, value] of Object.entries(GOOGLE_ENV)) vi.stubEnv(name, value);
    calls.length = 0;
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET" });
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "access-1", refresh_token: "refresh-1", scope: "openid email https://www.googleapis.com/auth/business.manage", expires_in: 3600, id_token: `${b64url({ alg: "none" })}.${b64url({ sub: "sub-1", email: "owner@alpha.test" })}.sig` });
      if (url.includes("oauth2.googleapis.com/revoke")) return json({});
      if (url.includes("/accounts/11/locations")) return json({ locations: [{ name: "locations/22" }] });
      return new Response(JSON.stringify({ error: "not faked" }), { status: 404 });
    }) as typeof fetch);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function connectBusiness(as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">) {
    const { url } = await as.mutation(api.google.startConnect, { companyId, feature: "business_profile" });
    const response = await t.fetch(`/oauth/google/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=c`, { method: "GET" });
    await as.mutation(api.google.confirmConnect, { companyId, token: new URL(response.headers.get("location")!).searchParams.get("pending")! });
    const resourceId = await as.mutation(api.google.addResource, { companyId, kind: "business_location", externalId: "locations/22", label: "Alpha Austin", detail: "accounts/11" });
    await drainScheduled(t);
    expect(await t.run((ctx) => ctx.db.get(resourceId))).toMatchObject({ access: "verified" });
  }

  it("a reply whose publishing was cancelled (Google disconnected before it went) is not locked as 'publishing' forever", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    await connectBusiness(as, companyId);
    await t.mutation(internal.googleBusiness.storeReviews, { companyId, location: "locations/22", reviews: [{ reviewName: "accounts/11/locations/22/reviews/r1", reviewer: "Pat Lee", stars: 2, comment: "The cleaner was late.", createdAt: 1 }] });
    const reviewId = (await t.run(async (ctx) => (await ctx.db.query("googleReviews").collect())[0]._id)) as Id<"googleReviews">;
    const reply = "We're sorry, Pat. Please call us so we can make it right.";
    await as.mutation(api.googleBusiness.approveReply, { companyId, reviewId, text: reply });

    // The Owner disconnects Business Profile before the worker ran: the publish job is cancelled, nothing went to Google.
    await as.mutation(api.google.disconnect, { companyId, feature: "business_profile" });
    const jobs = await t.run((ctx) => ctx.db.query("googleJobs").collect());
    expect(jobs.filter((job) => job.kind === "review_reply").map((job) => job.status)).toEqual(["cancelled"]);
    expect(calls.some((call) => call.url.includes("/reviews/r1/reply"))).toBe(false);

    // Reconnected, the Owner can edit it, and approve the same reply again. It must be accepted and queued for Google
    // (since P4-074 the approval really queues it, so the edit comes first: a reply on its way can't be edited).
    await connectBusiness(as, companyId);
    expect(await refusalOrNull(as.mutation(api.googleBusiness.draftReply, { companyId, reviewId, text: `${reply} Thank you.` }))).toBeNull();
    expect(await refusalOrNull(as.mutation(api.googleBusiness.approveReply, { companyId, reviewId, text: reply }))).toBeNull();
    const after = await t.run((ctx) => ctx.db.query("googleJobs").collect());
    expect(after.filter((job) => job.kind === "review_reply").map((job) => job.status)).toEqual(["queued"]);
  });
});

// ── 4. Google Calendar: a cancelled visit, for a company with many synced visits ─────────────────

const CAL = "work@alpha.test";

/** The words a refused call carries, or null when it was accepted. */
async function refusalOrNull(run: Promise<unknown>): Promise<string | null> {
  try {
    await run;
    return null;
  } catch (error) {
    const data = (error as { data?: { message?: unknown } }).data;
    return data && typeof data.message === "string" ? data.message : error instanceof Error ? error.message : String(error);
  }
}

describe("google calendar: removing a cancelled visit", () => {
  let t: T;
  let calls: { url: string; method: string }[] = [];
  function fakeCalendar() {
    calls = [];
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "access-1", refresh_token: "refresh-1", scope: [SCOPE.openid, SCOPE.email, SCOPE.calendarList, SCOPE.calendarEvents, SCOPE.calendarFreeBusy].join(" "), expires_in: 3600, id_token: `${b64url({ alg: "none" })}.${b64url({ sub: "sub-1", email: "owner@alpha.test" })}.sig` });
      if (url.includes("/events") && method === "GET") return json({ items: [], nextSyncToken: "token" });
      if (url.includes("/events")) return json({ id: JSON.parse(String(init?.body ?? "{}")).id ?? "x" });
      return new Response(JSON.stringify({ error: "not faked" }), { status: 404 });
    }) as typeof fetch);
  }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries(GOOGLE_ENV)) vi.stubEnv(name, value);
    fakeCalendar();
    t = start();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function connectCalendar(as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">) {
    const { url } = await as.mutation(api.google.startConnect, { companyId, feature: "calendar" });
    const response = await t.fetch(`/oauth/google/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=c`, { method: "GET" });
    await as.mutation(api.google.confirmConnect, { companyId, token: new URL(response.headers.get("location")!).searchParams.get("pending")! });
    return t.run(async (ctx) => {
      const connection = (await ctx.db.query("googleConnections").collect())[0];
      await ctx.db.insert("googleResources", { companyId, connectionId: connection._id, kind: "calendar_sync", externalId: CAL, label: "Work", access: "verified", addedBy: connection.connectedBy, createdAt: Date.now() });
      return connection._id;
    });
  }
  /** One calendar sync, the way the worker runs it. */
  async function sync(companyId: Id<"companies">, connectionId: Id<"googleConnections">) {
    const jobId = await t.run((ctx) => ctx.db.insert("googleJobs", { companyId, connectionId, kind: "calendar_sync", key: `sync:${Math.random()}`, status: "running", payload: "{}", attempts: 1, nextAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now() }));
    await t.action(internal.googleWork.run, { jobId });
    return t.run(async (ctx) => JSON.parse((await ctx.db.get(jobId))!.result ?? "{}") as { written: number; removed: number });
  }

  it("takes a cancelled visit off the Google calendar for a company that has synced 2,000 visits before", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    const connectionId = await connectCalendar(as, companyId);
    const { jobId, customerId, propertyId } = await seedVisit(as, companyId);
    // Ten visits a day for the last 200 days, each synced while it was upcoming and kept on the calendar as history
    // ("Past ones stay"). These are the links the sync itself wrote.
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...base } = (await ctx.db.get(jobId))!;
      void _id;
      void _creationTime;
      for (let i = 0; i < 2000; i += 1) {
        const startsAt = NOW - (2 + Math.floor(i / 10)) * DAY + (i % 10) * HOUR;
        const id = await ctx.db.insert("jobs", { ...base, status: "completed", startsAt, endsAt: startsAt + HOUR });
        await ctx.db.insert("googleCalendarLinks", { companyId, calendarId: CAL, subject: { table: "jobs", id }, subjectId: id, eventId: eventIdFor(companyId, CAL, id), writtenHash: "written", updatedAt: startsAt });
      }
    });
    // A new visit next week is booked and synced to the calendar.
    const visit = await as.mutation(api.jobs.create, { companyId, customerId, propertyId, serviceType: "standard", scope: "3 bed, 2 bath standard clean", startsAt: JOB_START + 7 * DAY, endsAt: JOB_END + 7 * DAY });
    fakeCalendar();
    await sync(companyId, connectionId);
    const eventId = eventIdFor(companyId, CAL, visit);
    expect(calls.some((call) => call.method === "PUT" || call.method === "POST" ? call.url.includes("/events") : false)).toBe(true);
    expect((await t.run((ctx) => ctx.db.query("googleCalendarLinks").withIndex("by_company_event", (q) => q.eq("companyId", companyId).eq("eventId", eventId)).collect())).length).toBe(1);

    // The customer cancels. The next sync must take the visit off the calendar, which others can see.
    await as.mutation(api.jobs.cancel, { companyId, jobId: visit, reason: "The customer cancelled." });
    fakeCalendar();
    await sync(companyId, connectionId);
    expect(calls.filter((call) => call.method === "DELETE").map((call) => call.url.includes(eventId))).toContain(true);
  });
});

// ── 5. Quo: the Owner takes every number back from Selestial ──────────────────────────────────────

describe("quo: numbers the Owner removed from Selestial", () => {
  let quo: ReturnType<typeof fakeQuo>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("MAILBOX_TOKEN_KEY", GOOGLE_KEY);
    vi.stubEnv("CONVEX_SITE_URL", "https://deployment.convex.site.test");
    quo = fakeQuo();
    vi.stubGlobal("fetch", quo.fetcher);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("stops filing texts sent to a Quo number once the Owner has removed every number from Selestial", async () => {
    const t = start();
    const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await as.mutation(api.quo.connect, { companyId, apiKey: quo.state.key });
    await settle();
    await as.mutation(api.quo.selectNumbers, { companyId, numberIds: [QUO_NUMBER.id] });
    await settle();
    expect(quo.webhooks.map((hook) => hook.resourceIds)).toEqual([[QUO_NUMBER.id]]);

    // The Owner takes the main line back: Selestial may use none of the company's Quo numbers now.
    await as.mutation(api.quo.selectNumbers, { companyId, numberIds: [] });
    await settle();

    // Someone texts that line. It is no longer one Selestial may use, so nothing of it is kept or worked on.
    const event = await quo.event("message.received", quo.incoming(QUO_NUMBER.id, "+15125554444", "Hi, it's Sam. Running late tonight."));
    await t.fetch(event.path, event.init);
    await settle();
    const filed = await t.run(async (ctx) => (await ctx.db.query("smsInbound").collect()).filter((row) => row.companyId === companyId));
    expect(filed).toEqual([]);
  });
});

// ── 6. Google Drive: the automatic copy of a signed restricted agreement ─────────────────────────

describe("google drive: a signed agreement only the Owner may read", () => {
  let t: T;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    for (const [name, value] of Object.entries(GOOGLE_ENV)) vi.stubEnv(name, value);
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "access-1", refresh_token: "refresh-1", scope: `openid email ${SCOPE.driveFile}`, expires_in: 3600, id_token: `${b64url({ alg: "none" })}.${b64url({ sub: "sub-1", email: "owner@alpha.test" })}.sig` });
      return new Response(JSON.stringify({ error: "not faked" }), { status: 404 });
    }) as typeof fetch);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("does not copy a signed employment agreement (restricted: Owner only) into the team's general Drive folder", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    const { url } = await as.mutation(api.google.startConnect, { companyId, feature: "drive" });
    const response = await t.fetch(`/oauth/google/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=c`, { method: "GET" });
    await as.mutation(api.google.confirmConnect, { companyId, token: new URL(response.headers.get("location")!).searchParams.get("pending")! });
    const { requestId, storageId } = await t.run(async (ctx) => {
      const connection = (await ctx.db.query("googleConnections").collect())[0];
      // One general folder (no purpose): where visit photos and schedule reports are saved for the team.
      await ctx.db.insert("googleResources", { companyId, connectionId: connection._id, kind: "drive_output", externalId: "folder-team", label: "Alpha team folder", access: "verified", addedBy: connection.connectedBy, createdAt: Date.now() });
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === companyId)!;
      // An employment agreement: the "restricted" class, which Managers and Office may not read (docs/agreements/00-architecture.md).
      const agreementId = await ctx.db.insert("agreements", { companyId, title: "Employment agreement — Rosa", docType: "employment_agreement", category: "workforce", access: "restricted", workflow: "sent", lifecycle: {}, currentVersion: 1, terms: {}, skipped: [], assumptions: [], sources: {}, parties: [], kit: { clauses: [] }, origin: "manual", provenance: "unsigned", searchText: "employment", createdBy: member._id, createdAt: Date.now(), updatedAt: Date.now() });
      const requestId = await ctx.db.insert("agreementSignatureRequests", { companyId, agreementId, version: 1, hash: "h", provider: "test", status: "completed", signers: [], expiresAt: Date.now() + 86_400_000, sentBy: member._id, createdAt: Date.now(), reminders: 0 });
      return { requestId, storageId: await ctx.storage.store(new Blob(["%PDF-1.4"], { type: "application/pdf" })) };
    });
    // The signing provider hands back the completed document.
    await t.mutation(internal.agreementSigning.saveSigned, { requestId, storageId, hash: "x" });
    const uploads = await t.run(async (ctx) => (await ctx.db.query("googleJobs").collect()).filter((job) => job.kind === "drive_upload").map((job) => ({ key: job.key, name: JSON.parse(job.payload).name as string })));
    expect(uploads).toEqual([]);
  });
});
