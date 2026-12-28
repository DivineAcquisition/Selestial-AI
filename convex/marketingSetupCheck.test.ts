/**
 * The setup check an operator runs on a deployment: it reports which settings are set without ever returning a
 * secret, asks Meta about Selestial's own app with the app's token, and asks Google whether the Ads API version
 * answers, without the developer token. Meta and Google are fakes here: mocked, not live.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { start } from "../tests/harness";
import { internal } from "./_generated/api";

const SECRET = "app-secret-value-not-real";
type Call = { url: string; method: string; headers: Record<string, string> };

function fake(meta: () => Response, google: () => Response) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", headers: Object.fromEntries(new Headers(init?.headers).entries()) });
      if (url.startsWith("https://graph.facebook.com/")) return meta();
      if (url.startsWith("https://googleads.googleapis.com/")) return google();
      return new Response("not faked", { status: 404 });
    }),
  );
  return calls;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("the Marketing setup check", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("reports a working setup without returning a secret, and only reads", async () => {
    for (const [name, value] of Object.entries({ BILLING_RATE_CARD: "2026-12a", MARKETING_MODEL: "claude", ANTHROPIC_API_KEY: "sk-not-real", META_MARKETING_APP_ID: "1234567890", META_MARKETING_APP_SECRET: SECRET, GOOGLE_ADS_DEVELOPER_TOKEN: "dev-token-not-real", GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret", MAILBOX_TOKEN_KEY: "key", CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test" })) vi.stubEnv(name, value);
    const calls = fake(
      () => json({ id: "1234567890", name: "Selestial Marketing" }),
      () => json({ error: { code: 401, status: "UNAUTHENTICATED" } }, 401),
    );
    const t = start();
    const report = await t.action(internal.marketingSetupCheck.run, {});
    expect(report.drafting).toEqual({ ok: true, detail: "Drafts run on the writer and cost 10 credits (rate card 2026-12a)." });
    expect(report.meta).toEqual({ ok: true, detail: 'Meta accepted META_MARKETING_APP_ID and META_MARKETING_APP_SECRET for "Selestial Marketing" on Graph v27.0.' });
    expect(report.google).toMatchObject({ ok: true });
    expect(report.metaRedirectUri).toBe("https://deployment.convex.site.test/oauth/meta/callback");
    expect(report.settings).toMatchObject({ META_MARKETING_APP_SECRET: "set", GOOGLE_ADS_DEVELOPER_TOKEN: "set", BILLING_RATE_CARD: "2026-12a" });
    // No secret comes back, and the developer token isn't sent to Google for this.
    for (const secret of [SECRET, "sk-not-real", "dev-token-not-real"]) expect(JSON.stringify(report)).not.toContain(secret);
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET"]);
    expect(calls[0].url).toMatch(/^https:\/\/graph\.facebook\.com\/v27\.0\/1234567890\?fields=id%2Cname&access_token=/);
    expect(calls[1].url).toBe("https://googleads.googleapis.com/v26/customers:listAccessibleCustomers");
    expect(calls[1].headers["developer-token"]).toBeUndefined();
    expect(calls[1].headers.authorization).toBeUndefined();
  });

  it("tells each Meta step apart, and never takes a valid app for a working feature", async () => {
    for (const [name, value] of Object.entries({ META_MARKETING_APP_ID: "1234567890", META_MARKETING_APP_SECRET: SECRET, META_LEAD_CAPTURE: "on", META_WEBHOOK_VERIFY_TOKEN: "verify-token-not-real", CONVEX_SITE_URL: "https://deployment.convex.site.test" })) vi.stubEnv(name, value);
    let callback = "https://somewhere.else.test/hook";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => (String(input).includes("/subscriptions") ? json({ data: [{ object: "page", callback_url: callback, active: true, fields: [{ name: "leadgen" }] }] }) : json({ id: "1234567890", name: "Selestial Marketing" }))),
    );
    const t = start();
    const steps = async () => Object.fromEntries((await t.action(internal.marketingSetupCheck.run, {})).metaSteps.map((s) => [`${s.capability}.${s.step}`, s]));
    const first = await steps();
    expect(first["leads.provider"].state).toBe("ok");
    expect(first["leads.permissions"].state).toBe("unproven");
    expect(first["leads.subscription"]).toMatchObject({ state: "failing", detail: expect.stringContaining("not https://deployment.convex.site.test/webhooks/meta/leadgen") });
    expect(first["leads.end_to_end"].state).toBe("unproven");
    expect(first["ads.configuration"].state).toBe("off");
    expect(first["conversions.configuration"].state).toBe("off");
    callback = "https://deployment.convex.site.test/webhooks/meta/leadgen";
    await t.run(async (ctx) => {
      const companyId = await ctx.db.insert("companies", { name: "Quiet Name Cleaning", timezone: "America/New_York", pausedAgents: [], createdBy: "user", createdAt: 0 } as never);
      await ctx.db.insert("marketingMetaGrants", { companyId, capability: "leads", status: "connected", appId: "1234567890", site: "", scopes: ["pages_show_list", "pages_read_engagement", "pages_manage_metadata", "pages_manage_ads", "leads_retrieval"], assets: [], assetId: "90001", assetName: "Quiet Page", metaUser: { id: "777", name: "Quiet Person" }, sealedToken: "sealed-value", subscription: { state: "on", kept: [] }, provenAt: 5, createdAt: 0, updatedAt: 0 });
    });
    const second = await steps();
    for (const step of ["permissions", "assets", "subscription", "end_to_end"]) expect(second[`leads.${step}`].state, step).toBe("ok");
    const text = JSON.stringify(await t.action(internal.marketingSetupCheck.run, {}));
    for (const secret of [SECRET, "verify-token-not-real", "sealed-value", "Quiet", "90001", "777"]) expect(text).not.toContain(secret);
  });

  it("says what is missing or wrong, in words", async () => {
    vi.stubEnv("META_MARKETING_APP_ID", "1234567890");
    vi.stubEnv("META_MARKETING_APP_SECRET", "wrong");
    fake(
      () => json({ error: { message: "Error validating client secret.", type: "OAuthException", code: 1 } }, 400),
      () => new Response("<html>Not Found</html>", { status: 404 }),
    );
    const t = start();
    const report = await t.action(internal.marketingSetupCheck.run, {});
    expect(report.drafting.ok).toBe(false);
    expect(report.meta).toEqual({ ok: false, detail: "Meta refused the app (invalid): Error validating client secret." });
    expect(report.google).toEqual({ ok: false, detail: "Google doesn't serve the Ads API on v26 any more. Set GOOGLE_ADS_API_VERSION to a current version." });
    expect(report.settings.GOOGLE_ADS_DEVELOPER_TOKEN).toBe("missing");
  });

  it("uses the deployment's existing Meta app when no separate Marketing app is set", async () => {
    vi.stubEnv("META_MARKETING_APP_ID", "");
    vi.stubEnv("META_MARKETING_APP_SECRET", "");
    vi.stubEnv("META_APP_ID", "9876543210");
    vi.stubEnv("META_APP_SECRET", SECRET);
    const calls = fake(
      () => json({ id: "9876543210", name: "Selestial" }),
      () => json({ error: { code: 401 } }, 401),
    );
    const t = start();
    const report = await t.action(internal.marketingSetupCheck.run, {});
    expect(report.meta).toEqual({ ok: true, detail: 'Meta accepted META_APP_ID and META_APP_SECRET for "Selestial" on Graph v27.0.' });
    expect(report.settings).toMatchObject({ META_APP_ID: "set", META_APP_SECRET: "set", META_MARKETING_APP_ID: "missing" });
    expect(calls[0].url).toMatch(/^https:\/\/graph\.facebook\.com\/v27\.0\/9876543210\?/);
    expect(JSON.stringify(report)).not.toContain(SECRET);
  });
});
