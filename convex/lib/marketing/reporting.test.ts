/**
 * Marketing's read-only reporting adapters against fakes: results files from Ads Manager and Google Ads, Google
 * Ads queries (GAQL reads only) and Meta's Graph API (GET only, ads_read only). Nothing here reaches a network:
 * every call goes to a fake that records it. These are mocked API tests; none of them verifies a live provider.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { writesToGoogle } from "../google/http";
import { csvCells, csvDay, csvNumber, parseResultsCsv } from "./csv";
import { campaignDaily, campaignStatuses as googleStatuses, googleCampaignIds, keywordIdeas } from "./googleReports";
import { adAccounts, campaignInsights, campaignStatuses as metaStatuses, exchangeCode, META_SCOPES, metaApp, metaAuthUrl, MetaError, whoAndScopes, type MetaApp } from "./meta";

type Call = { url: string; method: string; body: string; headers: Record<string, string> };

/** A fake provider: the first route whose test matches answers, and every call is kept. */
function fake(routes: [(call: Call) => boolean, (call: Call) => { status?: number; body: unknown }][]) {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = { url: String(input), method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : "", headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])) };
    calls.push(call);
    const route = routes.find(([test]) => test(call));
    if (!route) return new Response(JSON.stringify({ error: { message: `not faked: ${call.url}` } }), { status: 404 });
    const reply = route[1](call);
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

describe("results files", () => {
  it("reads cells with quotes, commas and tabs", () => {
    expect(csvCells('"Spring, 2026",12,"say ""hi"""')).toEqual(["Spring, 2026", "12", 'say "hi"']);
    expect(csvCells("a\tb")).toEqual(["a", "b"]);
  });

  it("reads only unambiguous dates and plain counts", () => {
    expect(csvDay("2026-11-03")).toBe("2026-11-03");
    expect(csvDay("11/3/2026")).toBe("2026-11-03");
    expect(csvDay("3.11.2026")).toBeNull();
    expect(csvDay("2026-02-30")).toBeNull();
    expect(csvDay("Total")).toBeNull();
    expect(csvNumber("$1,234.50")).toBe(1234.5);
    expect(csvNumber("--")).toBe(0);
    expect(csvNumber("")).toBe(0);
    expect(csvNumber("12.5%")).toBeNull();
    expect(csvNumber("-3")).toBeNull();
    expect(csvNumber("=HYPERLINK(1)")).toBeNull();
  });

  it("reads a Meta Ads Manager export, adding up rows split by ad set", () => {
    const text = ["Campaign name,Day,Amount spent (USD),Impressions,Link clicks,Results", "Spring,2026-11-03,10.50,1000,20,2", "Spring,2026-11-03,4.50,500,5,1", "Spring,2026-11-04,8,800,10,--", ",Total,23.00,2300,35,3"].join("\n");
    const out = parseResultsCsv(text);
    expect(out.rows).toEqual([
      { day: "2026-11-03", spendCents: 1500, impressions: 1500, clicks: 25, platformLeads: 3 },
      { day: "2026-11-04", spendCents: 800, impressions: 800, clicks: 10, platformLeads: 0 },
    ]);
    expect(out).toMatchObject({ read: 3, problems: [], campaigns: ["Spring"] });
  });

  it("finds the header under a Google Ads title and date range, and reports rows it couldn't read instead of guessing", () => {
    const text = ["Campaign report", "November 1, 2026 - November 30, 2026", "Day,Campaign,Cost,Impr.,Clicks,Conversions", "11/3/2026,Search A,$12.00,300,9,1.00", "3.11.2026,Search A,$1.00,10,1,0", "11/4/2026,Search B,12%,10,1,0", "Total: Account,,$13.00,310,10,1"].join("\r\n");
    const out = parseResultsCsv(text);
    expect(out.rows).toEqual([{ day: "2026-11-03", spendCents: 1200, impressions: 300, clicks: 9, platformLeads: 1 }]);
    expect(out.read).toBe(1);
    expect(out.problems).toHaveLength(2);
    expect(out.problems[0]).toMatch(/Row 5: "3.11.2026" isn't a date/);
    expect(out.problems[1]).toMatch(/Row 6: a number couldn't be read/);
    // A row that couldn't be read names no campaign.
    expect(out.campaigns).toEqual(["Search A"]);
  });

  it("refuses a file with no day column, and says when there is no spend column", () => {
    expect(parseResultsCsv("Campaign,Spend\nA,10")).toMatchObject({ rows: [], read: 0, problems: [expect.stringMatching(/No column for the day/)] });
    expect(parseResultsCsv("Date,Clicks\n2026-11-03,4").problems).toEqual([expect.stringMatching(/No spend column/)]);
    expect(parseResultsCsv("x".repeat(600 * 1024)).problems[0]).toMatch(/larger than 512 KB/);
  });
});

describe("Google Ads, read only", () => {
  const ok = (call: Call) => call.url.endsWith("/googleAds:search");

  it("puts only digits in a query and turns cost micros into cents", async () => {
    expect(googleCampaignIds(["123-456-7890", "customers/111/campaigns/98765", "1 OR 1=1", "12"])).toEqual(["1234567890", "98765"]);
    const { calls, fetcher } = fake([[ok, () => ({ body: { results: [{ campaign: { id: "1234567890" }, segments: { date: "2026-11-03" }, metrics: { costMicros: "12345678", impressions: "400", clicks: "12", conversions: 2.6 } }, { campaign: { id: "1234567890" }, segments: { date: "bad" } }] } })]]);
    const rows = await campaignDaily("token", "dev", "1112223333", ["123-456-7890", "1 OR 1=1"], "2026-11-01", "2026-11-30", null, fetcher);
    expect(rows).toEqual([{ externalCampaignId: "1234567890", day: "2026-11-03", spendCents: 1235, impressions: 400, clicks: 12, platformLeads: 3 }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    const query = (JSON.parse(calls[0].body) as { query: string }).query;
    expect(query).toBe("SELECT campaign.id, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions FROM campaign WHERE campaign.id IN (1234567890) AND segments.date BETWEEN '2026-11-01' AND '2026-11-30'");
    expect(calls[0].headers["developer-token"]).toBe("dev");
    await expect(campaignDaily("token", "dev", "1112223333", ["1234567890"], "2026-11-01'; DROP", "2026-11-30", null, fetcher)).rejects.toThrow(/dates/);
    expect(await campaignDaily("token", "dev", "1112223333", ["x"], "2026-11-01", "2026-11-30", null, fetcher)).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("reports each campaign's status as Google says it, and a missing campaign as not found", async () => {
    const { fetcher } = fake([[ok, () => ({ body: { results: [{ campaign: { id: "1111", name: "A", status: "ENABLED", servingStatus: "SERVING" } }, { campaign: { id: "2222", status: "PAUSED" } }, { campaign: { id: "3333", status: "ENABLED", servingStatus: "ENDED" } }, { campaign: { id: "4444", status: "REMOVED" } }] } })]]);
    const out = await googleStatuses("token", "dev", "1112223333", ["1111", "2222", "3333", "4444", "5555"], null, fetcher);
    expect(Object.fromEntries([...out].map(([id, s]) => [id, s.status]))).toEqual({ "1111": "active", "2222": "paused", "3333": "ended", "4444": "ended", "5555": "not_found" });
    expect(out.get("1111")!.detail).toBe("A · status ENABLED");
  });

  it("asks Keyword Planner for ideas, which reads and never writes", async () => {
    const { calls, fetcher } = fake([[(c) => c.url.endsWith(":generateKeywordIdeas"), () => ({ body: { results: [{ text: "house cleaning austin", keywordIdeaMetrics: { avgMonthlySearches: "880", competition: "HIGH", lowTopOfPageBidMicros: "2500000", highTopOfPageBidMicros: "9100000" } }, { text: "maid service" }] } })]]);
    const ideas = await keywordIdeas("token", "dev", "111-222-3333", ["House Cleaning", "house cleaning", "x"], ["1026201"], "999-888-7777", fetcher);
    expect(ideas).toEqual([
      { text: "house cleaning austin", monthlySearches: 880, competition: "HIGH", lowBidCents: 250, highBidCents: 910 },
      { text: "maid service", monthlySearches: null, competition: null, lowBidCents: null, highBidCents: null },
    ]);
    expect(calls[0].url).toMatch(/\/customers\/1112223333:generateKeywordIdeas$/);
    expect(JSON.parse(calls[0].body)).toMatchObject({ keywordSeed: { keywords: ["house cleaning"] }, geoTargetConstants: ["geoTargetConstants/1026201"] });
    expect(calls[0].headers["login-customer-id"]).toBe("9998887777");
    expect(writesToGoogle(calls[0].url, "POST")).toBe(false);
    expect(writesToGoogle("https://googleads.googleapis.com/v26/customers/1112223333/campaigns:mutate", "POST")).toBe(true);
    expect(writesToGoogle("https://googleads.googleapis.com/v26/customers/1112223333/campaignBudgets:mutate", "POST")).toBe(true);
  });
});

describe("Meta, read only", () => {
  const APP: MetaApp = { appId: "1234567890", appSecret: "app-secret-not-real", version: "v27.0" };
  beforeEach(() => vi.unstubAllEnvs());
  afterEach(() => vi.unstubAllEnvs());

  it("is set up only with a numeric app id and a secret, and asks for ads_read and nothing else", () => {
    vi.stubEnv("META_MARKETING_APP_ID", "");
    vi.stubEnv("META_MARKETING_APP_SECRET", "s");
    expect(metaApp()).toBeNull();
    vi.stubEnv("META_MARKETING_APP_ID", "not-a-number");
    expect(metaApp()).toBeNull();
    vi.stubEnv("META_MARKETING_APP_ID", "1234567890");
    vi.stubEnv("META_MARKETING_GRAPH_VERSION", "latest");
    expect(metaApp()).toEqual({ appId: "1234567890", appSecret: "s", version: "v27.0" });
    // Without a separate Marketing app, the deployment's existing Meta app is used; the two pairs never mix.
    vi.stubEnv("META_MARKETING_APP_ID", "");
    vi.stubEnv("META_MARKETING_APP_SECRET", "");
    vi.stubEnv("META_APP_ID", "5555555555");
    vi.stubEnv("META_APP_SECRET", "app");
    expect(metaApp()).toEqual({ appId: "5555555555", appSecret: "app", version: "v27.0" });
    vi.stubEnv("META_MARKETING_APP_ID", "1234567890");
    expect(metaApp()).toBeNull();
    expect(META_SCOPES).toEqual(["ads_read"]);
    const url = new URL(metaAuthUrl(APP, { redirectUri: "https://x.convex.site/oauth/meta/callback", state: "st" }));
    expect(url.host).toBe("www.facebook.com");
    expect(url.searchParams.get("scope")).toBe("ads_read");
    expect(url.searchParams.get("state")).toBe("st");
  });

  it("exchanges the sign-in code, then reads who signed in and their ad accounts with GET only and a proof of the app secret", async () => {
    const { calls, fetcher } = fake([
      [(c) => c.url.includes("/oauth/access_token") && c.url.includes("code=abc"), () => ({ body: { access_token: "EAAshortshortshort" } })],
      [(c) => c.url.includes("/oauth/access_token") && c.url.includes("fb_exchange_token"), () => ({ body: { access_token: "EAAlonglonglonglong", expires_in: 5_184_000 } })],
      [(c) => c.url.includes("/me/permissions"), () => ({ body: { data: [{ permission: "ads_read", status: "granted" }, { permission: "email", status: "declined" }] } })],
      [(c) => c.url.includes("/me/adaccounts"), () => ({ body: { data: [{ account_id: "5550001", name: "Cedar Ads", currency: "USD" }, { account_id: "act_bad", name: "x" }] } })],
      [(c) => new URL(c.url).pathname.endsWith("/me"), () => ({ body: { id: "77", name: "Pat Owner" } })],
    ]);
    const { token, expiresAt } = await exchangeCode(APP, "abc", "https://x/cb", fetcher);
    expect(token).toBe("EAAlonglonglonglong");
    expect(expiresAt).toBeGreaterThan(Date.now());
    expect(await whoAndScopes(APP, token, fetcher)).toEqual({ id: "77", name: "Pat Owner", granted: ["ads_read"] });
    expect(await adAccounts(APP, token, fetcher)).toEqual([{ id: "5550001", name: "Cedar Ads", currency: "USD" }]);
    expect(calls.every((c) => c.method === "GET" && c.body === "")).toBe(true);
    expect(calls.every((c) => new URL(c.url).host === "graph.facebook.com")).toBe(true);
    const signed = calls.filter((c) => new URL(c.url).searchParams.has("access_token"));
    expect(signed).toHaveLength(3);
    for (const c of signed) expect(new URL(c.url).searchParams.get("appsecret_proof")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("reads daily Insights for each campaign, counting Meta's leads once, and statuses with a missing campaign as not found", async () => {
    const { calls, fetcher } = fake([
      [(c) => c.url.includes("/120001/insights"), () => ({ body: { data: [{ campaign_id: "120001", date_start: "2026-11-03", spend: "12.34", impressions: "900", clicks: "40", inline_link_clicks: "25", actions: [{ action_type: "lead", value: "3" }, { action_type: "onsite_conversion.lead_grouped", value: "3" }, { action_type: "link_click", value: "25" }] }, { date_start: "nope" }] } })],
      [(c) => new URL(c.url).searchParams.has("ids"), () => ({ body: { "120001": { name: "Spring", effective_status: "ACTIVE" }, "120002": { effective_status: "ACTIVE", stop_time: "2020-01-01T00:00:00+0000" } } })],
    ]);
    const rows = await campaignInsights(APP, "EAAtokentokentoken", ["120001"], "2026-11-01", "2026-11-30", fetcher);
    expect(rows).toEqual([{ externalCampaignId: "120001", day: "2026-11-03", spendCents: 1234, impressions: 900, clicks: 25, platformLeads: 3 }]);
    expect(new URL(calls[0].url).searchParams.get("time_increment")).toBe("1");
    const statuses = await metaStatuses(APP, "EAAtokentokentoken", ["120001", "120002", "120003"], fetcher);
    expect(Object.fromEntries([...statuses].map(([id, s]) => [id, s.status]))).toEqual({ "120001": "active", "120002": "ended", "120003": "not_found" });
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("says an expired token needs reconnecting, a refusal is a refusal, and never repeats a token in an error", async () => {
    const expired = fake([[() => true, () => ({ status: 400, body: { error: { code: 190, message: "Error validating access token EAAsecretsecretsecret: expired" } } })]]);
    const error = await whoAndScopes(APP, "EAAsecretsecretsecret", expired.fetcher).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MetaError);
    expect((error as MetaError).kind).toBe("auth");
    expect((error as MetaError).message).not.toContain("EAAsecret");
    const refused = fake([[() => true, () => ({ status: 403, body: { error: { code: 200, message: "Requires ads_read permission" } } })]]);
    await expect(adAccounts(APP, "EAAsecretsecretsecret", refused.fetcher)).rejects.toMatchObject({ kind: "forbidden" });
    const slow = fake([[() => true, () => ({ status: 400, body: { error: { code: 17, message: "User request limit reached" } } })]]);
    const limited = (await adAccounts(APP, "EAAsecretsecretsecret", slow.fetcher).catch((e: unknown) => e)) as MetaError;
    expect(limited.kind).toBe("rate_limited");
    expect(limited.retryable).toBe(true);
    await expect(campaignInsights(APP, "t", ["120001"], "yesterday", "2026-11-30", slow.fetcher)).rejects.toMatchObject({ kind: "invalid" });
  });
});
