/**
 * Platform review (P2-108, P2-109, P2-110, P3-101, P3-102, P3-103): the Marketing agent's Meta connection, claims
 * check and research limits. Every provider is a fake: nothing reaches Meta, Google, a website or a model.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, drainScheduled, refusal, start, type T } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { homeSpec, publish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { SCOPE } from "./lib/google/features";
import { RESEARCH_DAILY_CAP } from "./marketingResearch";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 3)));
const ENV = {
  MAILBOX_TOKEN_KEY: KEY,
  CONVEX_SITE_URL: "https://deployment.convex.site.test",
  APP_ORIGIN: "https://app.selestial.test",
  MARKETING_MODEL: "mock",
  META_MARKETING_APP_ID: "1234567890",
  META_MARKETING_APP_SECRET: "meta-secret-not-real",
  GOOGLE_CLIENT_ID: "client-id.apps.test",
  GOOGLE_CLIENT_SECRET: "client-secret-not-real",
  GOOGLE_ADS_DEVELOPER_TOKEN: "dev-token-test",
};

type Call = { url: string; method: string; body: string };
type Route = [(call: Call) => boolean, (call: Call) => Response];
/** A fake provider for global fetch: the first route whose test matches answers. Every call is kept. */
function fakeFetch(routes: Route[]) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call: Call = { url: String(input), method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : "" };
      calls.push(call);
      const route = routes.find(([test]) => test(call));
      return route ? route[1](call) : new Response(JSON.stringify({ error: { message: `not faked: ${call.url}` } }), { status: 404 });
    }),
  );
  return calls;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** What a mutation answered: "accepted", or the refusal's words. */
async function outcomeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return "accepted";
  } catch (error) {
    const data = (error as { data?: { message?: unknown } }).data;
    if (data && typeof data.message === "string") return data.message;
    return error instanceof Error ? error.message : String(error);
  }
}

async function setup(t: T, subject = "owner-z", name = "Birch Cleaning") {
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

const HEADLINES = ["Home cleaning in Austin", "Book a deep clean online", "Local, careful cleaners"];

/** A Google Search campaign with every stage filled in, ready to approve. Returns the version to approve. */
async function filledCampaign(s: S, headlines: string[] = HEADLINES) {
  const campaignId = await s.as.mutation(api.marketing.createCampaign, { companyId: s.companyId, goal: "more_bookings", serviceKind: "residential_one_time", channel: "google_search" });
  const save = async (edit: Record<string, unknown>) => {
    const view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
    return s.as.mutation(api.marketing.saveStage, { companyId: s.companyId, campaignId, versionId: view.current!.id, revision: view.current!.revision, edit: edit as never });
  };
  await save({ stage: "goal", value: { goal: "more_bookings", serviceKind: "residential_one_time", serviceKeys: [s.serviceKey], why: "Fill weekday openings." } });
  await save({ stage: "audience", value: { postalCodes: ["78701", "78702"], cities: [], who: "Busy households who want a reliable deep clean.", exclusions: [] } });
  await save({ stage: "offer", value: { kind: "fast_quote", headline: "Your price in minutes", terms: "", problem: "No time to clean.", promise: "A spotless home, booked online.", proof: [], callToAction: "Get your price" } });
  await save({ stage: "channel", value: { channel: "google_search", destinationUrl: "https://birch.example.com/book", dailyBudgetCents: 2500, notes: "" } });
  await save({ stage: "creative", value: { primaryTexts: [], headlines, descriptions: ["See your price and book a time that suits you.", "Kitchens, bathrooms and floors, done right."], assetIds: [], keywords: ["house cleaning austin", "deep cleaning service"], negativeKeywords: ["jobs"], keywordMatch: "phrase", callouts: [] } });
  await save({ stage: "tracking", value: { source: "google", medium: "cpc", salesNote: "They saw a fast online price. Answer within 10 minutes.", autoTagging: true, pixel: false } });
  const view = await s.as.query(api.marketing.campaign, { companyId: s.companyId, campaignId });
  return { campaignId, versionId: view.current!.id, revision: view.current!.revision };
}

/** A campaign the Owner says they launched with a Meta campaign id. */
async function launchedOnMeta(s: S, externalCampaignId: string) {
  const { campaignId, versionId, revision } = await filledCampaign(s);
  await s.as.mutation(api.marketing.approve, { companyId: s.companyId, campaignId, versionId, revision });
  await s.as.mutation(api.marketing.markLaunched, { companyId: s.companyId, campaignId, externalCampaignId });
  await s.t.run((ctx) => ctx.db.patch(campaignId, { channel: "meta_to_booking" }));
  return campaignId;
}

const metaRoutes = (): Route[] => [
  [(c) => c.url.includes("/oauth/access_token") && c.url.includes("code="), () => json({ access_token: "EAAshortshortshortshort" })],
  [(c) => c.url.includes("/oauth/access_token") && c.url.includes("fb_exchange_token"), () => json({ access_token: "EAAlonglonglonglonglong", expires_in: 5_184_000 })],
  [(c) => c.url.includes("/me/permissions"), () => json({ data: [{ permission: "ads_read", status: "granted" }] })],
  [(c) => c.url.includes("/me/adaccounts"), () => json({ data: [{ account_id: "5550001", name: "Birch Ads", currency: "USD" }] })],
  [(c) => new URL(c.url).pathname.endsWith("/me"), () => json({ id: "77", name: "Pat Owner" })],
];

/** The Owner signs in with Meta and comes back: returns the one-time value the confirm screen uses. */
async function signInWithMeta(s: S) {
  const { url } = await s.as.mutation(api.marketingMeta.startConnect, { companyId: s.companyId });
  fakeFetch(metaRoutes());
  const state = new URL(url).searchParams.get("state")!;
  const response = await s.t.fetch(`/oauth/meta/callback?state=${encodeURIComponent(state)}&code=meta-code`, { method: "GET" });
  const token = new URL(response.headers.get("location") ?? "", "https://app.test").searchParams.get("pending");
  if (!token) throw new Error("setup: Meta sign-in did not come back for confirmation");
  return token;
}

const b64url = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function connectGoogleAds(s: S) {
  const { url } = await s.as.mutation(api.google.startConnect, { companyId: s.companyId, feature: "ads" });
  fakeFetch([[(c) => c.url.includes("oauth2.googleapis.com/token"), () => json({ access_token: "a", refresh_token: "refresh-ads", scope: [SCOPE.openid, SCOPE.email, SCOPE.ads].join(" "), expires_in: 3600, id_token: `${b64url({ alg: "none" })}.${b64url({ sub: "google-sub-z", email: "owner@birch.test" })}.sig` })]]);
  const back = await s.t.fetch(`/oauth/google/callback?state=${encodeURIComponent(new URL(url).searchParams.get("state")!)}&code=auth-code`, { method: "GET" });
  await s.as.mutation(api.google.confirmConnect, { companyId: s.companyId, token: new URL(back.headers.get("location") ?? "", "https://x.test").searchParams.get("pending")! });
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  let resource: Id<"googleResources">;
  try {
    resource = await s.as.mutation(api.google.addResource, { companyId: s.companyId, kind: "ads_account", externalId: "1112223333", label: "Birch Ads" });
  } finally {
    vi.useRealTimers();
  }
  await s.t.run((ctx) => ctx.db.patch(resource, { access: "verified" }));
}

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

describe("Meta disconnect only looks at a company's first 20 connection rows", () => {
  // P2-108. Before the repair: disconnect read only the oldest 20 connection rows and every Connect click added one
  // that was never removed, so after 20 attempts the connected row kept its status and sealed token.
  it("throws away the Meta access on disconnect even after 20 earlier connect attempts", async () => {
    const s = await setup(t);
    // Twenty sign-ins that were started and never finished (a closed tab, a declined screen, a Reconnect click).
    for (let i = 0; i < 20; i += 1) await s.as.mutation(api.marketingMeta.startConnect, { companyId: s.companyId });
    const token = await signInWithMeta(s);
    expect(await s.as.mutation(api.marketingMeta.confirmConnect, { companyId: s.companyId, token, accountId: "5550001" })).toMatchObject({ connected: true });
    expect((await s.as.query(api.marketingResults.connections, { companyId: s.companyId })).meta.status).toBe("connected");

    await s.as.mutation(api.marketingMeta.disconnect, { companyId: s.companyId });

    const rows = await t.run((ctx) => ctx.db.query("marketingConnections").collect());
    expect(rows).toHaveLength(21);
    expect(rows.map((r) => r.status).filter((status) => status !== "disconnected")).toEqual([]);
    expect(rows.filter((r) => r.sealedToken !== undefined).length).toBe(0);
    expect((await s.as.query(api.marketingResults.connections, { companyId: s.companyId })).meta.status).not.toBe("connected");
  });
});

describe("The claims check sees only the first match of each kind in a text", () => {
  // P2-109. Before the repair: the claims check looked only at the first phrase of each kind, so an unconfirmed "#1"
  // passed behind a confirmed "Award-winning".
  it("refuses to approve a campaign whose headlines add an unconfirmed #1 next to a confirmed award claim", async () => {
    const s = await setup(t);
    await s.as.mutation(api.marketing.confirmClaim, { companyId: s.companyId, kind: "other", text: "Award-winning home cleaning" });
    const { campaignId, versionId, revision } = await filledCampaign(s, ["Award-winning home cleaning", "Austin's #1 house cleaners", "Book a deep clean online"]);
    // The same "#1" on its own is refused, so the rule exists.
    const alone = await filledCampaign(s, ["Austin's #1 house cleaners", "Book a deep clean online", "Local, careful cleaners"]);
    expect(await refusal(s.as.mutation(api.marketing.approve, { companyId: s.companyId, ...alone }))).toMatch(/#1/);

    expect(await outcomeOf(s.as.mutation(api.marketing.approve, { companyId: s.companyId, campaignId, versionId, revision }))).toMatch(/#1/);
  });

  // P2-110. Before the repair: only the first quote was compared with the confirmed claims, so an invented customer
  // quote after a real review was approved.
  it("refuses to approve a post that quotes an invented customer after a real, confirmed review", async () => {
    const s = await setup(t);
    await s.as.mutation(api.marketing.confirmClaim, { companyId: s.companyId, kind: "other", text: "They were on time and so careful with our floors" });
    const post = { companyId: s.companyId, day: "2027-01-12", channel: "facebook" as const, format: "text" as const, pillar: "tips" as const, title: "What customers say", assetIds: [], needs: [] };
    // An invented quote alone is refused, so the rule exists.
    const lone = await s.as.mutation(api.marketingContent.saveItem, { ...post, caption: '"Best cleaners in all of Texas, hands down" says Ana.' });
    expect(await refusal(s.as.mutation(api.marketingContent.approveItem, { companyId: s.companyId, itemId: lone, revision: 0 }))).toMatch(/customer's words/);

    const itemId = await s.as.mutation(api.marketingContent.saveItem, { ...post, caption: '"They were on time and so careful with our floors" says Sam. "Best cleaners in all of Texas, hands down" says Ana.' });
    expect(await outcomeOf(s.as.mutation(api.marketingContent.approveItem, { companyId: s.companyId, itemId, revision: 0 }))).toMatch(/customer's words/);
  });
});

describe("The research daily limit", () => {
  // P3-101. Before the repair: a repeated check reused its finished run and was counted once, so the same check or
  // keyword seeds ran without limit.
  it("counts each repeat of the same website check toward the 20-a-day research limit", async () => {
    const s = await setup(t);
    const calls = fakeFetch([[() => true, () => new Response("<title>Birch Cleaning</title><h1>Homes, cleaned</h1>", { status: 200, headers: { "content-type": "text/html" } })]]);
    for (let i = 0; i < RESEARCH_DAILY_CAP; i += 1) {
      const started = await s.as.mutation(api.marketingResearch.startSiteCheck, { companyId: s.companyId, url: "https://birch.example.com/" });
      expect(started.repeated).toBe(false);
      await drainScheduled(t);
      expect((await t.run((ctx) => ctx.db.get(started.runId)))!.state).toBe("complete");
    }
    expect(calls.length).toBeGreaterThanOrEqual(RESEARCH_DAILY_CAP);
    expect(await outcomeOf(s.as.mutation(api.marketingResearch.startSiteCheck, { companyId: s.companyId, url: "https://birch.example.com/" }))).toMatch(/daily limit/);
  });
});

describe("A keyword ideas run whose Google job never runs", () => {
  // P3-102. Before the repair: a cancelled keyword job left its research run "running" for good, and asking again
  // returned the dead run and queued nothing.
  it("ends the keyword ideas run when its Google job is cancelled by a disconnect", async () => {
    const s = await setup(t);
    await connectGoogleAds(s);
    const { runId } = await s.as.mutation(api.marketingResearch.startKeywordIdeas, { companyId: s.companyId, seeds: ["house cleaning"] });
    const job = (await t.run((ctx) => ctx.db.query("googleJobs").collect())).find((j) => j.kind === "marketing_keywords")!;
    expect(job.status).toBe("queued");

    fakeFetch([[() => true, () => json({})]]);
    await s.as.mutation(api.google.disconnect, { companyId: s.companyId, feature: "ads" });
    await drainScheduled(t);
    expect((await t.run((ctx) => ctx.db.get(job._id)))!.status).toBe("cancelled");

    expect((await t.run((ctx) => ctx.db.get(runId)))!.state).not.toBe("running");
  });
});

describe("Meta's first read while Marketing is paused", () => {
  // P3-103. Before the repair: confirming the Meta connection queued a results read with no check of the agent's
  // pause or of reading results being switched on.
  it("does not read from Meta on confirm while Marketing is paused", async () => {
    const s = await setup(t);
    await launchedOnMeta(s, "120001");
    await t.run((ctx) => ctx.db.patch(s.companyId, { pausedAgents: ["marketing"] }));
    // A person's own "Read now" is refused while paused.
    expect(await refusal(s.as.mutation(api.marketingResults.readNow, { companyId: s.companyId }))).toMatch(/paused/);

    const token = await signInWithMeta(s);
    const calls = fakeFetch([[() => true, () => json({ data: [] })]]);
    const out = await s.as.mutation(api.marketingMeta.confirmConnect, { companyId: s.companyId, token, accountId: "5550001" });
    await drainScheduled(t);
    expect(out).toMatchObject({ connected: true });
    expect({ reading: out.reading, metaCalls: calls.filter((c) => c.url.includes("graph.facebook.com")).length }).toEqual({ reading: 0, metaCalls: 0 });
  });
});
