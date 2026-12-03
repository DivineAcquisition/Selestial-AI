/** @vitest-environment edge-runtime */
/**
 * Platform review (P4-071 to P4-077, P5-011): Google Ads leads and conversions, Google Business Profile replies, and
 * the sweeps behind them. An erased customer's click id and details never reach Google or the leads list, one click
 * is reported once, a report or job stopped by a disconnect goes again after reconnecting, and every company's ad
 * accounts are swept. Each test failed before its repair. Every provider call goes to a fake; nothing reaches the
 * network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, drainScheduled, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { SCOPE } from "./lib/google/features";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 7)));
const ENV = { GOOGLE_CLIENT_ID: "client-id.apps.test", GOOGLE_CLIENT_SECRET: "client-secret-not-real", MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test", GOOGLE_ADS_DEVELOPER_TOKEN: "dev-token-test" };

const b64url = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const idToken = (sub: string, email: string) => `${b64url({ alg: "none" })}.${b64url({ sub, email })}.sig`;

type Call = { url: string; method: string; body: string };
type Reply = { status?: number; body: unknown };
/** A fake Google: the first route whose test matches answers. Every call is recorded. */
function fakeGoogle(routes: [(call: Call) => boolean, (call: Call) => Reply][]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call: Call = { url: String(input), method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : "" };
      calls.push(call);
      const route = routes.find(([test]) => test(call));
      if (!route) return new Response(JSON.stringify({ error: { message: `not faked: ${call.url}` } }), { status: 404 });
      const reply = route[1](call);
      return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}

const tokenRoute = (scopes: string[]): [(call: Call) => boolean, (call: Call) => Reply] => [(call) => call.url.includes("oauth2.googleapis.com/token"), () => ({ body: { access_token: "access-1", scope: [SCOPE.openid, SCOPE.email, ...scopes].join(" "), expires_in: 3600 } })];

/** Connects one Google tool the way the Owner does: consent, then the signed-in confirmation. */
async function connect(t: T, as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">, feature: "ads" | "conversions" | "business_profile", grant: string[], refresh: string) {
  const { url } = await as.mutation(api.google.startConnect, { companyId, feature });
  const state = new URL(url).searchParams.get("state")!;
  fakeGoogle([
    [(c) => c.url.includes("oauth2.googleapis.com/token"), () => ({ body: { access_token: "a", refresh_token: refresh, scope: [SCOPE.openid, SCOPE.email, ...grant].join(" "), expires_in: 3600, id_token: idToken("google-sub-1", "owner@alpha.test") } })],
    [(c) => c.url.includes("oauth2.googleapis.com/revoke"), () => ({ body: {} })],
  ]);
  const response = await t.fetch(`/oauth/google/callback?state=${encodeURIComponent(state)}&code=auth-code`, { method: "GET" });
  const pending = new URL(response.headers.get("location") ?? "", "https://app.test").searchParams.get("pending");
  if (pending) await as.mutation(api.google.confirmConnect, { companyId, token: pending });
  const connection = (await t.run((ctx) => ctx.db.query("googleConnections").collect())).find((c) => c.companyId === companyId && c.feature === feature && c.status === "connected")!;
  return connection._id;
}

/** A conversion destination the Owner chose, as `google.addResource` stores it once Google accepted a report. */
async function destination(t: T, companyId: Id<"companies">, connectionId: Id<"googleConnections">) {
  return t.run(async (ctx) => {
    const connection = (await ctx.db.get(connectionId))!;
    return ctx.db.insert("googleResources", { companyId, connectionId, kind: "conversion_destination", externalId: "777", label: "Booked visit", detail: "1234567890", access: "verified", addedBy: connection.connectedBy, createdAt: Date.now() });
  });
}

/** A visit for a customer, as a booking would create it. */
async function visit(t: T, companyId: Id<"companies">, customerId: Id<"customers">, input: { status: "scheduled" | "completed" | "cancelled"; createdAt: number; priceCents?: number }) {
  return t.run(async (ctx) => {
    const propertyId = (await ctx.db.query("properties").withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId)).first())?._id ?? (await ctx.db.insert("properties", { companyId, customerId, kind: "home", address: { line1: "1 Main", city: "Austin", region: "TX", postalCode: "78701" }, status: "active", createdAt: 0 }));
    return ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "3 bed", requiredSkills: [], startsAt: input.createdAt + 86_400_000, endsAt: input.createdAt + 90_000_000, status: input.status, priceCents: input.priceCents ?? 16000, createdAt: input.createdAt });
  });
}

async function conversionJobs(t: T, companyId: Id<"companies">) {
  return (await t.run((ctx) => ctx.db.query("googleJobs").collect())).filter((job) => job.companyId === companyId && job.kind === "conversion");
}

// ── Google Ads: leads and booked-visit conversions ───────────────────────────────────────────────

describe("Google Ads leads and conversions", () => {
  let t: T;
  beforeEach(() => {
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  // Before the repair: erasure (convex/lib/trust/erase.ts) never touches googleLeads, so the Google Ads leads page (and Chat's
  // list_google_leads) still shows the erased customer's name, email and phone number word for word.
  it("erasing a customer removes their name, email and phone from the Google Ads leads list", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    const lead = await t.mutation(internal.googleAds.ingestLead, { companyId, source: "lead_form", externalId: "L1", name: "Jamie Rivera", email: "jamie@example.test", phone: "+15125550100", postalCode: "78701", gclid: "gclid-jamie" });
    const customerId = lead.customerId!;
    await visit(t, companyId, customerId, { status: "completed", createdAt: Date.now() });
    await as.mutation(api.dataRights.eraseCustomer, { companyId, customerId, confirm: "ERASE" });
    expect(await t.run((ctx) => ctx.db.get(customerId))).toMatchObject({ name: "Erased customer", status: "archived" });

    const { leads } = await as.query(api.googleAds.leads, { companyId });
    const shown = JSON.stringify(leads);
    expect(shown).not.toContain("Jamie Rivera");
    expect(shown).not.toContain("jamie@example.test");
    expect(shown).not.toContain("+15125550100");
  });

  // Before the repair: sweepConversions (convex/googleAds.ts:476) and conversionPlan (:440) never look at the customer, so after the
  // customer was erased their visit is still reported to Google Ads with their Google click id.
  it("never reports a conversion with an erased customer's click id to Google Ads", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    const lead = await t.mutation(internal.googleAds.ingestLead, { companyId, source: "lead_form", externalId: "L1", name: "Jamie Rivera", email: "jamie@example.test", phone: "+15125550100", gclid: "gclid-jamie" });
    await visit(t, companyId, lead.customerId!, { status: "completed", createdAt: Date.now() });
    await as.mutation(api.dataRights.eraseCustomer, { companyId, customerId: lead.customerId!, confirm: "ERASE" });

    // Afterwards the Owner sets up booked-visit reporting.
    const connectionId = await connect(t, as, companyId, "conversions", [SCOPE.dataManager], "refresh-conv");
    await destination(t, companyId, connectionId);
    await as.mutation(api.googleAds.setConversionConsent, { companyId, adUserData: true, adPersonalization: false, basis: "Booking form consent checkbox" });
    await t.mutation(internal.googleAds.sweepConversions, {});

    const calls = fakeGoogle([tokenRoute([SCOPE.dataManager]), [(c) => c.url.endsWith("/events:ingest"), () => ({ body: { requestId: "req-1" } })]]);
    for (const job of await conversionJobs(t, companyId)) {
      await t.run((ctx) => ctx.db.patch(job._id, { status: "running", attempts: 1 }));
      await t.action(internal.googleWork.run, { jobId: job._id });
    }
    const sentToGoogle = calls.filter((c) => c.url.endsWith("/events:ingest")).map((c) => c.body);
    expect(sentToGoogle.join("\n")).not.toContain("gclid-jamie");
  });

  // Before the repair: the sweep reads only the first 20 visits of the customer (convex/googleAds.ts:477, oldest first), so a
  // returning client with 20 earlier visits who comes back through a Google ad and books is never reported.
  it("reports the visit a returning client booked from a Google ad, however many visits they had before", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Jamie Rivera", kind: "home", email: "jamie@example.test" });
    const longAgo = Date.now() - 200 * 86_400_000;
    for (let i = 0; i < 20; i += 1) await visit(t, companyId, customerId, { status: "completed", createdAt: longAgo + i * 86_400_000 });
    // The client clicks an ad, fills the lead form (matched to them by email) and books.
    const lead = await t.mutation(internal.googleAds.ingestLead, { companyId, source: "lead_form", externalId: "L1", name: "Jamie Rivera", email: "jamie@example.test", gclid: "gclid-jamie" });
    expect(lead.customerId).toBe(customerId);
    const booked = await visit(t, companyId, customerId, { status: "scheduled", createdAt: Date.now() + 1000 });

    const connectionId = await connect(t, as, companyId, "conversions", [SCOPE.dataManager], "refresh-conv");
    await destination(t, companyId, connectionId);
    await as.mutation(api.googleAds.setConversionConsent, { companyId, adUserData: true, adPersonalization: false, basis: "Booking form consent checkbox" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 5000);
    await t.mutation(internal.googleAds.sweepConversions, {});
    vi.useRealTimers();

    const reported = await t.run((ctx) => ctx.db.query("googleConversions").collect());
    expect(reported.map((row) => row.jobId)).toEqual([booked]);
  });

  // Before the repair: one conversion is kept per visit, not per lead. Once the first booked visit is reported and then
  // cancelled, the rebooked visit becomes "first" and the same lead's click is reported to Google again.
  it("reports one lead's ad click once, even when its first booked visit is cancelled and rebooked", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    const connectionId = await connect(t, as, companyId, "conversions", [SCOPE.dataManager], "refresh-conv");
    await destination(t, companyId, connectionId);
    await as.mutation(api.googleAds.setConversionConsent, { companyId, adUserData: true, adPersonalization: false, basis: "Booking form consent checkbox" });
    const lead = await t.mutation(internal.googleAds.ingestLead, { companyId, source: "lead_form", externalId: "L1", name: "Jamie Rivera", email: "jamie@example.test", gclid: "gclid-jamie" });
    const first = await visit(t, companyId, lead.customerId!, { status: "scheduled", createdAt: Date.now() + 1000 });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 5000);
    expect(await t.mutation(internal.googleAds.sweepConversions, {})).toBe(1);
    vi.useRealTimers();

    // Google accepted the report.
    const calls = fakeGoogle([tokenRoute([SCOPE.dataManager]), [(c) => c.url.endsWith("/events:ingest"), () => ({ body: { requestId: "req-1" } })]]);
    const [job] = await conversionJobs(t, companyId);
    await t.run((ctx) => ctx.db.patch(job._id, { status: "running", attempts: 1 }));
    await t.action(internal.googleWork.run, { jobId: job._id });
    expect(calls.filter((c) => c.url.endsWith("/events:ingest"))).toHaveLength(1);

    // The customer moves the cleaning: the first visit is cancelled and another one booked.
    await t.run((ctx) => ctx.db.patch(first, { status: "cancelled" }));
    await visit(t, companyId, lead.customerId!, { status: "scheduled", createdAt: Date.now() + 10_000 });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 20_000);
    await t.mutation(internal.googleAds.sweepConversions, {});
    vi.useRealTimers();
    for (const queued of (await conversionJobs(t, companyId)).filter((row) => row.status === "queued")) {
      await t.run((ctx) => ctx.db.patch(queued._id, { status: "running", attempts: 1 }));
      await t.action(internal.googleWork.run, { jobId: queued._id });
    }

    // Google counts each transaction id once; two ids for one click are two conversions.
    const uploads = calls.filter((c) => c.url.endsWith("/events:ingest")).map((c) => (JSON.parse(c.body) as { events: { transactionId: string; adIdentifiers: { gclid: string } }[] }).events[0]);
    expect(uploads.filter((event) => event.adIdentifiers.gclid === "gclid-jamie")).toHaveLength(1);
  });

  // Before the repair: disconnecting cancels the queued conversion job, but its googleConversions row stays "queued"; after the
  // Owner reconnects, the sweep sees that row and skips the visit (convex/googleAds.ts:480), so it is never reported.
  it("a booked visit whose report was stopped by a disconnect is reported once the Owner reconnects", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    let connectionId = await connect(t, as, companyId, "conversions", [SCOPE.dataManager], "refresh-conv");
    await destination(t, companyId, connectionId);
    await as.mutation(api.googleAds.setConversionConsent, { companyId, adUserData: true, adPersonalization: false, basis: "Booking form consent checkbox" });
    const lead = await t.mutation(internal.googleAds.ingestLead, { companyId, source: "lead_form", externalId: "L1", name: "Jamie Rivera", email: "jamie@example.test", gclid: "gclid-jamie" });
    await visit(t, companyId, lead.customerId!, { status: "scheduled", createdAt: Date.now() + 1000 });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 5000);
    expect(await t.mutation(internal.googleAds.sweepConversions, {})).toBe(1);
    vi.useRealTimers();

    // Before the worker ran, the Owner disconnects booked-visit reporting, then connects it again.
    await as.mutation(api.google.disconnect, { companyId, feature: "conversions" });
    expect((await conversionJobs(t, companyId)).map((job) => job.status)).toEqual(["cancelled"]);
    connectionId = await connect(t, as, companyId, "conversions", [SCOPE.dataManager], "refresh-conv");
    await destination(t, companyId, connectionId);
    await t.mutation(internal.googleAds.sweepConversions, {});

    const live = (await conversionJobs(t, companyId)).filter((job) => job.status === "queued");
    expect(live).toHaveLength(1);
    expect(live[0].connectionId).toBe(connectionId);
  });
});

// ── Google Ads: turning a campaign on after reconnecting ─────────────────────────────────────────

describe("Google Ads: turning a paused campaign on after reconnecting", () => {
  let t: T;
  beforeEach(() => {
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function useAccount(as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">) {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const resourceId = await as.mutation(api.google.addResource, { companyId, kind: "ads_account", externalId: "1234567890", label: "Alpha Ads" });
      await t.run((ctx) => ctx.db.patch(resourceId, { access: "verified" }));
    } finally {
      vi.useRealTimers();
    }
  }

  // Before the repair: `enqueue` with `again: true` re-queues the old cancelled job but keeps its old connectionId
  // (convex/lib/google/jobs.ts:25), so the worker sees a disconnected connection and cancels it again
  // ("Google is no longer connected."). Every later "Turn on" does the same: the campaign can never be turned on.
  it("a campaign whose turn-on was stopped by a disconnect turns on when the Owner reconnects and asks again", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    await connect(t, as, companyId, "ads", [SCOPE.ads], "refresh-ads");
    await useAccount(as, companyId);
    const { draftId } = await as.mutation(api.googleAds.draftCampaign, { companyId, accountId: "1234567890", name: "Spring", dailyBudgetCents: 2500, keywords: ["house cleaning", "maid service"], postalCodes: ["78701"], cities: ["Austin, TX"], headline: "Spotless homes", description: "Trusted cleaners near you.", headlines: ["Book in 60 seconds", "Insured local cleaners"], descriptions: ["Same team every visit."], finalUrl: "https://alpha.test/book" });
    await t.run((ctx) => ctx.db.patch(draftId, { state: "created_paused", googleCampaign: "customers/1234567890/campaigns/22", approvedBudgetCents: 2500 }));
    const first = await as.mutation(api.googleAds.activateCampaign, { companyId, draftId, confirmDailyBudgetCents: 2500 });

    // Before the worker ran, Google Ads is disconnected; the Owner reconnects and presses "Turn on" again.
    await as.mutation(api.google.disconnect, { companyId, feature: "ads" });
    expect((await t.run((ctx) => ctx.db.get(first.jobId)))!.status).toBe("cancelled");
    const connectionId = await connect(t, as, companyId, "ads", [SCOPE.ads], "refresh-ads-2");
    await useAccount(as, companyId);
    const again = await as.mutation(api.googleAds.activateCampaign, { companyId, draftId, confirmDailyBudgetCents: 2500 });

    const calls = fakeGoogle([
      tokenRoute([SCOPE.ads]),
      [(c) => c.url.endsWith("/googleAds:search") && c.body.includes("FROM campaign WHERE campaign.name"), () => ({ body: { results: [{ campaign: { resourceName: "customers/1234567890/campaigns/22", status: "PAUSED" } }] } })],
      [(c) => c.url.endsWith("/googleAds:search"), () => ({ body: { results: [{ any: 1 }] } })],
      [(c) => c.url.endsWith("/campaigns:mutate"), () => ({ body: { results: [{ resourceName: "customers/1234567890/campaigns/22" }] } })],
    ]);
    await t.run((ctx) => ctx.db.patch(again.jobId, { status: "running", attempts: 1 }));
    await t.action(internal.googleWork.run, { jobId: again.jobId });
    const job = (await t.run((ctx) => ctx.db.get(again.jobId)))!;
    expect({ status: job.status, lastError: job.lastError ?? null, connectionId: job.connectionId }).toEqual({ status: "done", lastError: null, connectionId });
    expect(calls.some((c) => c.url.endsWith("/campaigns:mutate"))).toBe(true);
  });
});

// ── Google Ads sweeps at scale ───────────────────────────────────────────────────────────────────

describe("Google Ads sweeps reach every company", () => {
  let t: T;
  beforeEach(() => {
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  /** An earlier company with 2,000 Drive files chosen, then Beta with a confirmed ad account and Google Ads on. */
  async function crowded() {
    const busy = await company(t, "busy-owner", "Busy Co");
    const beta = await company(t, "beta-owner", "Beta");
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === busy.companyId)!;
      const connectionId = await ctx.db.insert("googleConnections", { companyId: busy.companyId, feature: "drive", googleSub: "busy-sub", email: "busy@busy.test", status: "connected", grantedScopes: [], connectedBy: member._id, connectedAt: 0 });
      for (let i = 0; i < 2000; i += 1) await ctx.db.insert("googleResources", { companyId: busy.companyId, connectionId, kind: "drive_source", externalId: `file-${i}`, label: `File ${i}`, access: "verified", addedBy: member._id, createdAt: 0 });
    });
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === beta.companyId)!;
      const connectionId = await ctx.db.insert("googleConnections", { companyId: beta.companyId, feature: "ads", googleSub: "beta-sub", email: "owner@beta.test", status: "connected", grantedScopes: [SCOPE.ads], connectedBy: member._id, connectedAt: 0 });
      await ctx.db.insert("googleResources", { companyId: beta.companyId, connectionId, kind: "ads_account", externalId: "1234567890", label: "Beta Ads", access: "verified", addedBy: member._id, createdAt: 0 });
    });
    return beta.companyId;
  }

  // Before the repair: sweepLocalServices reads the first 2,000 resource rows of all companies (convex/googleAds.ts:495), the
  // same cap P4-008/P5-002 removed from Business Profile: Beta's Local Services leads are never polled.
  it("polls Local Services leads for a company whose ad account comes after 2,000 other Google resources", async () => {
    const beta = await crowded();
    await t.mutation(internal.googleAds.sweepLocalServices, {});
    const polls = (await t.run((ctx) => ctx.db.query("googleJobs").collect())).filter((job) => job.kind === "lsa_poll");
    expect(polls.map((job) => job.companyId)).toEqual([beta]);
  });

  // Before the repair: sweepResults has the same 2,000-row cap (convex/googleAds.ts:208): Beta's campaign results are never refreshed.
  it("refreshes campaign results for a company whose ad account comes after 2,000 other Google resources", async () => {
    const beta = await crowded();
    await t.mutation(internal.googleAds.sweepResults, {});
    const reads = (await t.run((ctx) => ctx.db.query("googleJobs").collect())).filter((job) => job.kind === "ads_snapshot");
    expect(reads.map((job) => job.companyId)).toEqual([beta]);
  });
});

// ── Google Business Profile replies ──────────────────────────────────────────────────────────────

describe("Google Business Profile: approving a reply again", () => {
  let t: T;
  const calls: { url: string; method: string }[] = [];
  beforeEach(() => {
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    calls.length = 0;
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET" });
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "access-1", refresh_token: "refresh-1", scope: `openid email ${SCOPE.business}`, expires_in: 3600, id_token: idToken("sub-1", "owner@alpha.test") });
      if (url.includes("oauth2.googleapis.com/revoke")) return json({});
      if (url.includes("/accounts/11/locations")) return json({ locations: [{ name: "locations/22" }] });
      if (url.includes("/reviews/r1/reply") && init?.method === "PUT") return json({ comment: "ok" });
      if (url.includes("/reviews/r1")) return json({ name: "accounts/11/locations/22/reviews/r1" });
      return new Response(JSON.stringify({ error: "not faked" }), { status: 404 });
    }) as typeof fetch);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function connectBusiness(as: ReturnType<T["withIdentity"]>, companyId: Id<"companies">) {
    const { url } = await as.mutation(api.google.startConnect, { companyId, feature: "business_profile" });
    const response = await t.fetch(`/oauth/google/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=c`, { method: "GET" });
    await as.mutation(api.google.confirmConnect, { companyId, token: new URL(response.headers.get("location")!).searchParams.get("pending")! });
    const resourceId = await as.mutation(api.google.addResource, { companyId, kind: "business_location", externalId: "locations/22", label: "Alpha Austin", detail: "accounts/11" });
    await drainScheduled(t);
    expect(await t.run((ctx) => ctx.db.get(resourceId))).toMatchObject({ access: "verified" });
  }

  // Before the repair: the reply's job key is the review plus the text (convex/googleBusiness.ts:77) and `enqueue` is called
  // without `again`, so approving the same words again finds the cancelled job and queues nothing. The review says
  // "publishing", nothing goes to Google, and the hourly sweep flips it back to "Approve the reply again".
  it("approving the same reply again after its publishing was stopped publishes it", async () => {
    const { as, companyId } = await company(t, "owner", "Alpha");
    await connectBusiness(as, companyId);
    await t.mutation(internal.googleBusiness.storeReviews, { companyId, location: "locations/22", reviews: [{ reviewName: "accounts/11/locations/22/reviews/r1", reviewer: "Pat Lee", stars: 2, comment: "The cleaner was late.", createdAt: 1 }] });
    const reviewId = (await t.run(async (ctx) => (await ctx.db.query("googleReviews").collect())[0]._id)) as Id<"googleReviews">;
    const reply = "We're sorry, Pat. Please call us so we can make it right.";
    await as.mutation(api.googleBusiness.approveReply, { companyId, reviewId, text: reply });
    await as.mutation(api.google.disconnect, { companyId, feature: "business_profile" });

    // The sweep tells the Owner: "Publishing was stopped before it reached Google. Approve the reply again to publish it."
    await t.mutation(internal.googleBusiness.sweep, {});
    expect(await t.run((ctx) => ctx.db.get(reviewId))).toMatchObject({ state: "failed", problem: expect.stringMatching(/Approve the reply again/) });

    // Reconnected, the Owner does exactly that.
    await connectBusiness(as, companyId);
    await as.mutation(api.googleBusiness.approveReply, { companyId, reviewId, text: reply });
    const live = (await t.run((ctx) => ctx.db.query("googleJobs").collect())).filter((job) => job.kind === "review_reply" && (job.status === "queued" || job.status === "running"));
    expect(live).toHaveLength(1);
  });
});
