/**
 * Marketing's reported results (docs/marketing/00-architecture.md, Phase 4): days typed in, results files imported,
 * and read-only reads from Google Ads and Meta for the campaigns an Owner said they launched. Every provider is a
 * fake: nothing reaches Google, Meta or the network, no campaign is launched and nothing is spent. These are mocked
 * API tests, not live provider verification.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, drainScheduled, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { SCOPE } from "./lib/google/features";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 3)));
const GOOGLE_ENV = { GOOGLE_CLIENT_ID: "client-id.apps.test", GOOGLE_CLIENT_SECRET: "client-secret-not-real", GOOGLE_ADS_DEVELOPER_TOKEN: "dev-token-test" };
const BASE_ENV = { MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test", MARKETING_MODEL: "mock" };
const META_ENV = { META_MARKETING_APP_ID: "1234567890", META_MARKETING_APP_SECRET: "meta-secret-not-real" };

type Call = { url: string; method: string; body: string };
type Route = [(call: Call) => boolean, (call: Call) => { status?: number; body: unknown }];
/** A fake provider for global fetch: the first route whose test matches answers. Every call is kept. */
function fakeFetch(routes: Route[]) {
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

const dayIn = (at: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const DAY = 24 * 60 * 60 * 1000;

async function setup(t: T, subject = "owner-r", name = "Birch Cleaning") {
  const owner = await company(t, subject, name);
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(owner.companyId))!;
    await ctx.db.patch(owner.companyId, { businessSettings: { ...(row.businessSettings ?? {}), serviceAreas: ["78701", "78702"] } });
  });
  const serviceKey = await publish(owner.as, owner.companyId, homeSpec());
  return { t, ...owner, serviceKey };
}
type S = Awaited<ReturnType<typeof setup>>;

/** A Google Search campaign with every stage filled in and approved. */
async function approvedCampaign(s: S) {
  const campaignId = await s.as.mutation(api.marketing.createCampaign, { companyId: s.companyId, goal: "more_bookings", serviceKind: "residential_one_time", channel: "google_search" });
  const save = async (edit: Record<string, unknown>) => {
    const view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
    return s.as.mutation(api.marketing.saveStage, { companyId: s.companyId, campaignId, versionId: view.current!.id, revision: view.current!.revision, edit: edit as never });
  };
  await save({ stage: "goal", value: { goal: "more_bookings", serviceKind: "residential_one_time", serviceKeys: [s.serviceKey], why: "Fill weekday openings." } });
  await save({ stage: "audience", value: { postalCodes: ["78701", "78702"], cities: [], who: "Busy households who want a reliable deep clean.", exclusions: [] } });
  await save({ stage: "offer", value: { kind: "fast_quote", headline: "Your price in minutes", terms: "", problem: "No time to clean.", promise: "A spotless home, booked online.", proof: [], callToAction: "Get your price" } });
  await save({ stage: "channel", value: { channel: "google_search", destinationUrl: "https://birch.example.com/book", dailyBudgetCents: 2500, notes: "" } });
  await save({ stage: "creative", value: { primaryTexts: [], headlines: ["Home cleaning in Austin", "Book a deep clean online", "Local, careful cleaners"], descriptions: ["See your price and book a time that suits you.", "Kitchens, bathrooms and floors, done right."], assetIds: [], keywords: ["house cleaning austin", "deep cleaning service"], negativeKeywords: ["jobs"], keywordMatch: "phrase", callouts: [] } });
  await save({ stage: "tracking", value: { source: "google", medium: "cpc", salesNote: "They saw a fast online price. Answer within 10 minutes.", autoTagging: true, pixel: false } });
  const view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
  await s.as.mutation(api.marketing.approve, { companyId: s.companyId, campaignId, versionId: view.current!.id, revision: view.current!.revision });
  return campaignId;
}

/** A campaign the Owner says they launched, with the platform's campaign id. A Meta one is the same campaign moved to a Meta channel. */
async function launched(s: S, externalCampaignId: string, channel: "google_search" | "meta_to_booking" = "google_search") {
  const campaignId = await approvedCampaign(s);
  await s.as.mutation(api.marketing.markLaunched, { companyId: s.companyId, campaignId, externalCampaignId });
  if (channel !== "google_search") await s.t.run((ctx) => ctx.db.patch(campaignId, { channel }));
  return campaignId;
}

const rowsOf = (t: T, campaignId: Id<"marketingCampaigns">) => t.run(async (ctx) => (await ctx.db.query("marketingResults").collect()).filter((r) => r.campaignId === campaignId).sort((a, b) => `${a.source}${a.day}`.localeCompare(`${b.source}${b.day}`)));

describe("results typed in or imported", () => {
  let t: T;
  beforeEach(() => {
    for (const [name, value] of Object.entries(BASE_ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
  });

  it("takes a day by hand only for a launched campaign, one row per day, and refuses what can't be true", async () => {
    const s = await setup(t);
    const office = await addMember(t, s.as, s.companyId, "office-r", "office");
    const today = dayIn(Date.now());
    const draft = await approvedCampaign(s);
    const entry = { companyId: s.companyId, day: today, spendCents: 4250, impressions: 900, clicks: 30, platformLeads: 2 };
    expect(await refusal(s.as.mutation(api.marketingResults.enterResults, { ...entry, campaignId: draft }))).toMatch(/Record the launch first/);
    const campaignId = await launched(s, "1234567890");
    expect(await s.as.mutation(api.marketingResults.enterResults, { ...entry, campaignId })).toMatchObject({ created: true });
    expect(await s.as.mutation(api.marketingResults.enterResults, { ...entry, campaignId, spendCents: 5000 })).toMatchObject({ created: false });
    expect(await refusal(s.as.mutation(api.marketingResults.enterResults, { ...entry, campaignId, day: dayIn(Date.now() + 2 * DAY) }))).toMatch(/hasn't happened/);
    expect(await refusal(s.as.mutation(api.marketingResults.enterResults, { ...entry, campaignId, day: dayIn(Date.now() - 5 * DAY) }))).toMatch(/before you launched/);
    expect(await refusal(s.as.mutation(api.marketingResults.enterResults, { ...entry, campaignId, clicks: 1000 }))).toMatch(/more than impressions/);
    expect(await refusal(s.as.mutation(api.marketingResults.enterResults, { ...entry, campaignId, spendCents: -1 }))).toMatch(/negative/);
    expect(await refusal(s.as.mutation(api.marketingResults.enterResults, { ...entry, campaignId, day: "yesterday" }))).toMatch(/Choose a day/);
    await expect(office.mutation(api.marketingResults.enterResults, { ...entry, campaignId })).rejects.toThrow();
    const rows = await rowsOf(t, campaignId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: "manual", day: today, spendCents: 5000, impressions: 900, clicks: 30, platformLeads: 2 });
    // Another company can't see or touch it.
    const other = await setup(t, "owner-other", "Other Co");
    await expect(other.as.query(api.marketingResults.reported, { companyId: other.companyId, campaignId })).rejects.toThrow();
    await expect(other.as.mutation(api.marketingResults.removeResult, { companyId: other.companyId, resultId: rows[0]._id })).rejects.toThrow();
    // Office can read what was reported, not change it.
    expect(await office.query(api.marketingResults.reported, { companyId: s.companyId, campaignId })).toMatchObject({ platform: "google", canEdit: false, rows: [{ source: "manual", day: today }] });
  });

  it("imports a results file as data, replaces the same days on a second import, and removes only what a person added", async () => {
    const s = await setup(t);
    const campaignId = await launched(s, "1234567890");
    const today = dayIn(Date.now());
    const yesterday = dayIn(Date.now() - DAY);
    const tomorrow = dayIn(Date.now() + 2 * DAY);
    const text = ["Campaign name,Day,Amount spent (USD),Impressions,Link clicks,Results", `Spring,${yesterday},10.00,1000,20,1`, `Spring,${today},5.00,400,8,0`, `Spring,${tomorrow},1.00,10,1,0`, "Spring,=cmd|' /C calc'!A0,1,1,1,1"].join("\n");
    const first = await s.as.mutation(api.marketingResults.importResults, { companyId: s.companyId, campaignId, fileName: "meta\u0000export.csv", text });
    expect(first).toMatchObject({ days: 2, added: 2, replaced: 0, campaignsInFile: ["Spring"] });
    expect(first.problems.join(" ")).toMatch(/isn't a date/);
    expect(first.problems.join(" ")).toMatch(/1 row\(s\) dated in the future were skipped/);
    const again = await s.as.mutation(api.marketingResults.importResults, { companyId: s.companyId, campaignId, fileName: "again.csv", text });
    expect(again).toMatchObject({ days: 2, added: 0, replaced: 2 });
    expect(await refusal(s.as.mutation(api.marketingResults.importResults, { companyId: s.companyId, campaignId, fileName: "big.csv", text: "x".repeat(600 * 1024) }))).toMatch(/larger than 512 KB/);

    // What Google reports for the same day is stored apart, and can't be removed by hand.
    await t.mutation(internal.marketingResults.storeReported, { companyId: s.companyId, source: "google", rows: [{ campaignId, externalCampaignId: "1234567890", day: today, spendCents: 600, impressions: 410, clicks: 9, platformLeads: 1 }], statuses: [] });
    const view = await s.as.query(api.marketingResults.reported, { companyId: s.companyId, campaignId });
    expect(view.rows.map((r) => `${r.day}:${r.source}`).sort()).toEqual([`${today}:google`, `${today}:import`, `${yesterday}:import`].sort());
    expect(view.imports.map((i) => i.fileName)).toEqual(["again.csv", "metaexport.csv"]);
    expect(view.imports[0]).toMatchObject({ accepted: 0, replaced: 2 });
    const google = view.rows.find((r) => r.source === "google")!;
    expect(await refusal(s.as.mutation(api.marketingResults.removeResult, { companyId: s.companyId, resultId: google.id }))).toMatch(/can't be removed here/);
    const imported = view.rows.find((r) => r.source === "import" && r.day === today)!;
    expect(await s.as.mutation(api.marketingResults.removeResult, { companyId: s.companyId, resultId: imported.id })).toBeNull();
    expect((await rowsOf(t, campaignId)).map((r) => `${r.source}:${r.day}`)).toEqual([`google:${today}`, `import:${yesterday}`]);
  });

  it("credits a platform's rows only to the campaign id the Owner recorded, and keeps the platform's status as it said", async () => {
    const s = await setup(t);
    const campaignId = await launched(s, "1234567890");
    const today = dayIn(Date.now());
    const out = await t.mutation(internal.marketingResults.storeReported, {
      companyId: s.companyId,
      source: "google",
      rows: [
        { campaignId, externalCampaignId: "1234567890", day: today, spendCents: 1200, impressions: 300, clicks: 9, platformLeads: 1 },
        { campaignId, externalCampaignId: "5555555555", day: today, spendCents: 99999, impressions: 1, clicks: 1, platformLeads: 50 },
      ],
      statuses: [{ campaignId, status: "paused", detail: "Spring · status PAUSED" }],
    });
    expect(out).toEqual({ stored: 1 });
    expect(await rowsOf(t, campaignId)).toEqual([expect.objectContaining({ source: "google", spendCents: 1200, externalCampaignId: "1234567890" })]);
    let row = (await t.run((ctx) => ctx.db.get(campaignId)))!;
    expect(row.platform).toMatchObject({ status: "paused", source: "google", detail: "Spring · status PAUSED" });
    // Another company's campaign is never written through this company's read.
    const other = await setup(t, "owner-other", "Other Co");
    expect(await t.mutation(internal.marketingResults.storeReported, { companyId: other.companyId, source: "google", rows: [{ campaignId, externalCampaignId: "1234567890", day: today, spendCents: 1, impressions: 1, clicks: 1, platformLeads: 1 }], statuses: [{ campaignId, status: "ended", detail: "" }] })).toEqual({ stored: 0 });
    row = (await t.run((ctx) => ctx.db.get(campaignId)))!;
    expect(row.platform.status).toBe("paused");
    await t.mutation(internal.marketingResults.readFailed, { companyId: s.companyId, source: "google", campaignIds: [campaignId], why: "Google no longer accepts the connection.", lost: true });
    row = (await t.run((ctx) => ctx.db.get(campaignId)))!;
    expect(row.platform).toMatchObject({ status: "not_connected", detail: "Google no longer accepts the connection." });
  });
});

// ── Google: the existing connection, a read-only job ─────────────────────────────────────────────────

const b64url = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const idToken = (sub: string, email: string) => `${b64url({ alg: "none" })}.${b64url({ sub, email })}.sig`;

async function connectGoogleAds(s: S) {
  const { url } = await s.as.mutation(api.google.startConnect, { companyId: s.companyId, feature: "ads" });
  const state = new URL(url).searchParams.get("state")!;
  fakeFetch([[(c) => c.url.includes("oauth2.googleapis.com/token"), () => ({ body: { access_token: "a", refresh_token: "refresh-ads", scope: [SCOPE.openid, SCOPE.email, SCOPE.ads].join(" "), expires_in: 3600, id_token: idToken("google-sub-1", "owner@birch.test") } })]]);
  const response = await s.t.fetch(`/oauth/google/callback?state=${encodeURIComponent(state)}&code=auth-code`, { method: "GET" });
  const pending = new URL(response.headers.get("location") ?? "", "https://app.test").searchParams.get("pending");
  await s.as.mutation(api.google.confirmConnect, { companyId: s.companyId, token: pending! });
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  let accountResource: Id<"googleResources">;
  try {
    accountResource = await s.as.mutation(api.google.addResource, { companyId: s.companyId, kind: "ads_account", externalId: "1112223333", label: "Birch Ads" });
  } finally {
    vi.useRealTimers();
  }
  await s.t.run((ctx) => ctx.db.patch(accountResource, { access: "verified" }));
}

describe("Google Ads results, read only", () => {
  let t: T;
  beforeEach(() => {
    for (const [name, value] of Object.entries({ ...BASE_ENV, ...GOOGLE_ENV })) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("reads only through a connected account with a confirmed ad account, once per window, with GAQL reads and nothing that writes", async () => {
    const s = await setup(t);
    const manager = await addMember(t, s.as, s.companyId, "manager-r", "manager");
    const campaignId = await launched(s, "123-456-7890");
    const lsa = await launched(s, "4444444444");
    await t.run((ctx) => ctx.db.patch(lsa, { channel: "google_lsa" }));
    expect(await manager.mutation(api.marketingResults.readNow, { companyId: s.companyId })).toEqual({ google: 0, meta: 0, skipped: [expect.stringMatching(/Google Ads isn't connected/)] });
    expect(await s.as.query(api.marketingResults.connections, { companyId: s.companyId })).toMatchObject({ google: { available: true, connected: false }, meta: { available: false, status: null }, canConnect: true, canRead: true });

    await connectGoogleAds(s);
    expect((await manager.query(api.marketingResults.connections, { companyId: s.companyId })).google).toEqual({ available: true, connected: true, accounts: [{ id: "1112223333", label: "Birch Ads", verified: true }] });
    expect((await manager.query(api.marketingResults.connections, { companyId: s.companyId })).canConnect).toBe(false);
    // Local Services Ads aren't read: only the Search campaign is queued, and asking twice reads once.
    expect(await manager.mutation(api.marketingResults.readNow, { companyId: s.companyId })).toEqual({ google: 1, meta: 0, skipped: [] });
    expect(await manager.mutation(api.marketingResults.readNow, { companyId: s.companyId })).toMatchObject({ google: 0 });
    const jobs = (await t.run((ctx) => ctx.db.query("googleJobs").collect())).filter((j) => j.kind === "marketing_results");
    expect(jobs).toHaveLength(1);
    expect(JSON.parse(jobs[0].payload)).toMatchObject({ accountId: "1112223333", campaigns: [{ campaignId, externalId: "1234567890" }], to: dayIn(Date.now()) });

    const today = dayIn(Date.now());
    const calls = fakeFetch([
      [(c) => c.url.includes("oauth2.googleapis.com/token"), () => ({ body: { access_token: "access-ads", scope: [SCOPE.openid, SCOPE.email, SCOPE.ads].join(" "), expires_in: 3600 } })],
      [(c) => c.url.endsWith("/googleAds:search") && c.body.includes("metrics.cost_micros"), () => ({ body: { results: [{ campaign: { id: "1234567890" }, segments: { date: today }, metrics: { costMicros: "18500000", impressions: "700", clicks: "21", conversions: 2 } }, { campaign: { id: "9999999999" }, segments: { date: today }, metrics: { costMicros: "1" } }] } })],
      [(c) => c.url.endsWith("/googleAds:search") && c.body.includes("campaign.serving_status"), () => ({ body: { results: [{ campaign: { id: "1234567890", name: "Spring", status: "ENABLED", servingStatus: "SERVING" } }] } })],
    ]);
    await t.run((ctx) => ctx.db.patch(jobs[0]._id, { status: "running", attempts: 1 }));
    await t.action(internal.googleWork.run, { jobId: jobs[0]._id });
    expect((await t.run((ctx) => ctx.db.get(jobs[0]._id)))!.status).toBe("done");
    const google = calls.filter((c) => c.url.includes("googleads.googleapis.com"));
    expect(google).toHaveLength(2);
    expect(google.every((c) => c.url.endsWith("/customers/1112223333/googleAds:search") && !c.url.includes(":mutate"))).toBe(true);
    for (const c of google) expect((JSON.parse(c.body) as { query: string }).query).toMatch(/^SELECT /);
    expect(await rowsOf(t, campaignId)).toEqual([expect.objectContaining({ source: "google", day: today, spendCents: 1850, impressions: 700, clicks: 21, platformLeads: 2 })]);
    expect((await t.run((ctx) => ctx.db.get(campaignId)))!.platform).toMatchObject({ status: "active", source: "google" });
  });
});

// ── Meta: ads_read only, confirmed by the Owner who started ──────────────────────────────────────────

const metaRoutes = (overrides: Route[] = []): Route[] => [
  ...overrides,
  [(c) => c.url.includes("/oauth/access_token") && c.url.includes("code="), () => ({ body: { access_token: "EAAshortshortshortshort" } })],
  [(c) => c.url.includes("/oauth/access_token") && c.url.includes("fb_exchange_token"), () => ({ body: { access_token: "EAAlonglonglonglonglong", expires_in: 5_184_000 } })],
  [(c) => c.url.includes("/me/permissions"), () => ({ body: { data: [{ permission: "ads_read", status: "granted" }] } })],
  [(c) => c.url.includes("/me/adaccounts"), () => ({ body: { data: [{ account_id: "5550001", name: "Birch Ads", currency: "USD" }, { account_id: "5550002", name: "Old Ads" }] } })],
  [(c) => new URL(c.url).pathname.endsWith("/me"), () => ({ body: { id: "77", name: "Pat Owner" } })],
];

async function metaCallback(s: S, url: string, extra = "code=meta-code") {
  const state = new URL(url).searchParams.get("state")!;
  const response = await s.t.fetch(`/oauth/meta/callback?state=${encodeURIComponent(state)}&${extra}`, { method: "GET" });
  return new URL(response.headers.get("location") ?? "", "https://app.test");
}

describe("Meta results, read only", () => {
  let t: T;
  beforeEach(() => {
    for (const [name, value] of Object.entries(BASE_ENV)) vi.stubEnv(name, value);
    t = start();
  });
  afterEach(async () => {
    await drainScheduled(t);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("connects only for the Owner, asks for ads_read alone, and keeps the access waiting until the Owner who started confirms", async () => {
    const s = await setup(t);
    const manager = await addMember(t, s.as, s.companyId, "manager-r", "manager");
    expect(await refusal(s.as.mutation(api.marketingMeta.startConnect, { companyId: s.companyId }))).toMatch(/^Connecting Meta isn't available yet\. Enter results by hand/);
    for (const [name, value] of Object.entries(META_ENV)) vi.stubEnv(name, value);
    await expect(manager.mutation(api.marketingMeta.startConnect, { companyId: s.companyId })).rejects.toThrow();
    const campaignId = await launched(s, "120001", "meta_to_booking");

    const { url } = await s.as.mutation(api.marketingMeta.startConnect, { companyId: s.companyId });
    const auth = new URL(url);
    expect(auth.host).toBe("www.facebook.com");
    expect(auth.searchParams.get("scope")).toBe("ads_read");
    expect(auth.searchParams.get("redirect_uri")).toBe("https://deployment.convex.site.test/oauth/meta/callback");
    const calls = fakeFetch(metaRoutes());
    const back = await metaCallback(s, url);
    expect(back.pathname).toBe("/app/agents/marketing/results");
    expect(back.searchParams.get("meta")).toBe("confirm");
    const token = back.searchParams.get("pending")!;
    expect(calls.every((c) => c.method === "GET" && new URL(c.url).host === "graph.facebook.com")).toBe(true);
    // The same state can't be used twice.
    expect((await metaCallback(s, url)).searchParams.get("meta")).toBe("expired");

    // Nothing is connected yet; only the Owner who started sees what waits.
    expect((await s.as.query(api.marketingResults.connections, { companyId: s.companyId })).meta.status).toBeNull();
    expect(await manager.query(api.marketingMeta.pending, { companyId: s.companyId, token })).toBeNull();
    expect(await s.as.query(api.marketingMeta.pending, { companyId: s.companyId, token })).toEqual({ person: "Pat Owner", accounts: [{ id: "5550001", name: "Birch Ads", currency: "USD" }, { id: "5550002", name: "Old Ads" }], scopes: ["ads_read"] });
    const stored = (await t.run((ctx) => ctx.db.query("marketingConnections").collect()))[0];
    expect(stored.sealedToken).toBeTruthy();
    expect(stored.sealedToken).not.toContain("EAA");
    await expect(manager.mutation(api.marketingMeta.confirmConnect, { companyId: s.companyId, token, accountId: "5550001" })).rejects.toThrow();
    expect(await refusal(s.as.mutation(api.marketingMeta.confirmConnect, { companyId: s.companyId, token, accountId: "999" }))).toMatch(/Choose one of the ad accounts/);

    // Confirming queues the first read: GET requests for Insights and status, stored as Meta's rows.
    const today = dayIn(Date.now());
    const readCalls = fakeFetch([
      [(c) => c.url.includes("/120001/insights"), () => ({ body: { data: [{ campaign_id: "120001", date_start: today, spend: "9.99", impressions: "500", clicks: "30", inline_link_clicks: "12", actions: [{ action_type: "lead", value: "2" }] }] } })],
      [(c) => new URL(c.url).searchParams.has("ids"), () => ({ body: { "120001": { name: "Spring", effective_status: "PAUSED" } } })],
    ]);
    expect(await s.as.mutation(api.marketingMeta.confirmConnect, { companyId: s.companyId, token, accountId: "5550001" })).toEqual({ connected: true, account: "Birch Ads", reading: 1 });
    await drainScheduled(t);
    expect(readCalls.length).toBeGreaterThan(0);
    expect(readCalls.every((c) => c.method === "GET" && c.body === "" && new URL(c.url).searchParams.has("appsecret_proof"))).toBe(true);
    expect(await rowsOf(t, campaignId)).toEqual([expect.objectContaining({ source: "meta", day: today, spendCents: 999, impressions: 500, clicks: 12, platformLeads: 2, externalCampaignId: "120001" })]);
    expect((await t.run((ctx) => ctx.db.get(campaignId)))!.platform).toMatchObject({ status: "paused", source: "meta" });
    const view = await manager.query(api.marketingResults.connections, { companyId: s.companyId });
    expect(view.meta).toMatchObject({ available: true, status: "connected", person: "Pat Owner", accountId: "5550001", problem: null });
    expect(view.meta.lastReadAt).toBeGreaterThan(0);
    // Asking again within minutes reads once.
    expect((await manager.mutation(api.marketingResults.readNow, { companyId: s.companyId })).skipped).toEqual([expect.stringMatching(/asked a few minutes ago/)]);

    // Meta stops accepting the access: the connection needs the Owner, and the campaign says why.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("marketingConnections").collect())[0];
      await ctx.db.patch(row._id, { readQueuedAt: 0 });
    });
    fakeFetch([[() => true, () => ({ status: 400, body: { error: { code: 190, message: "Error validating access token: Session has expired" } } })]]);
    await manager.mutation(api.marketingResults.readNow, { companyId: s.companyId });
    await drainScheduled(t);
    expect((await manager.query(api.marketingResults.connections, { companyId: s.companyId })).meta).toMatchObject({ status: "needs_attention", problem: expect.stringMatching(/reconnects Meta/) });
    expect((await t.run((ctx) => ctx.db.get(campaignId)))!.platform).toMatchObject({ status: "not_connected", source: "meta" });

    // Disconnecting throws the access away and keeps what was read.
    await s.as.mutation(api.marketingMeta.disconnect, { companyId: s.companyId });
    const after = (await t.run((ctx) => ctx.db.query("marketingConnections").collect()))[0];
    expect(after).toMatchObject({ status: "disconnected", adAccounts: [] });
    expect(after.sealedToken).toBeUndefined();
    expect(await rowsOf(t, campaignId)).toHaveLength(1);
  });

  it("keeps nothing when the person declines or doesn't grant ads_read", async () => {
    const s = await setup(t);
    for (const [name, value] of Object.entries(META_ENV)) vi.stubEnv(name, value);
    const declined = await s.as.mutation(api.marketingMeta.startConnect, { companyId: s.companyId });
    expect((await metaCallback(s, declined.url, "error=access_denied")).searchParams.get("meta")).toBe("declined");
    const partial = await s.as.mutation(api.marketingMeta.startConnect, { companyId: s.companyId });
    fakeFetch(metaRoutes([[(c) => c.url.includes("/me/permissions"), () => ({ body: { data: [{ permission: "ads_read", status: "declined" }, { permission: "public_profile", status: "granted" }] } })]]));
    expect((await metaCallback(s, partial.url)).searchParams.get("meta")).toBe("no_permission");
    const rows = await t.run((ctx) => ctx.db.query("marketingConnections").collect());
    expect(rows.every((r) => !r.sealedToken && r.status !== "connected")).toBe(true);
    expect(await s.as.query(api.marketingMeta.pending, { companyId: s.companyId, token: "made-up" })).toBeNull();
  });
});
