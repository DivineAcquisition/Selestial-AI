/**
 * Key health (convex/lib/keyHealth.ts, convex/keyHealth.ts): each key gets a verdict from one harmless request,
 * nothing a provider returned beyond a status and short code is kept, and only staff can run or read it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { company, drainScheduled, NOW, person, refusal, start } from "../tests/harness";
import { api } from "./_generated/api";
import { KEY_CHECKS, runKeyChecks } from "./lib/keyHealth";

const SECRET = "sk_test_SUPERSECRETVALUE1234567890";
const KEY32 = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));

/** A provider that answers every request with one status and body, recording what was asked. */
function provider(status: number, body: unknown = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

const byKey = async (env: Record<string, string>, fetcher: typeof fetch) => Object.fromEntries((await runKeyChecks(env, fetcher)).map((row) => [row.key, row]));

describe("key checks", () => {
  it("reports every check as not set on an empty backend, without calling any provider", async () => {
    const { fetcher, calls } = provider(200);
    const results = await runKeyChecks({}, fetcher);
    expect(results).toHaveLength(KEY_CHECKS.length);
    expect(new Set(results.map((row) => row.key)).size).toBe(results.length);
    expect(results.every((row) => row.state === "not_set")).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it("passes a key the provider accepts and fails one it refuses", async () => {
    const env = { ANTHROPIC_API_KEY: SECRET, TELNYX_API_KEY: SECRET };
    expect((await byKey(env, provider(200).fetcher)).anthropic.state).toBe("passed");
    const refused = await byKey(env, provider(401, { error: { type: "authentication_error" } }).fetcher);
    expect(refused.anthropic.state).toBe("failed");
    expect(refused.telnyx.state).toBe("failed");
    expect((await byKey(env, provider(503).fetcher)).anthropic.state).toBe("warning");
  });

  it("only reads: every request is a GET, or a POST the provider refuses before acting", async () => {
    const env: Record<string, string> = Object.fromEntries(KEY_CHECKS.flatMap((check) => check.names).map((name) => [name, SECRET]));
    env.CLERK_JWT_ISSUER_DOMAIN = "https://clerk.example.com";
    const { fetcher, calls } = provider(200);
    await runKeyChecks(env, fetcher);
    expect(calls.length).toBeGreaterThan(10);
    const posts = calls.filter((call) => (call.init?.method ?? "GET") !== "GET").map((call) => new URL(call.url).hostname + new URL(call.url).pathname);
    // OAuth refreshes with a made-up token, an empty route request and a lookup of a customer that doesn't exist.
    for (const post of posts) expect(post).toMatch(/oauth|token|routes|customers/i);
  });

  it("accepts an OAuth app on invalid_grant and fails it only on invalid_client", async () => {
    const env = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: SECRET };
    expect((await byKey(env, provider(400, { error: "invalid_grant" }).fetcher)).google_oauth.state).toBe("passed");
    expect((await byKey(env, provider(401, { error: "invalid_client" }).fetcher)).google_oauth.state).toBe("failed");
    // A bare 401 with no verdict on the client isn't proof the app is wrong.
    expect((await byKey(env, provider(401, {}).fetcher)).google_oauth.state).toBe("warning");
  });

  it("treats a sending-only Resend key as working", async () => {
    const results = await byKey({ RESEND_API_KEY: SECRET }, provider(401, { name: "restricted_api_key", message: "This API key is restricted to only send emails" }).fetcher);
    expect(results.resend.state).toBe("passed");
  });

  it("catches a Stripe publishable key in the other mode, and a live key on a test backend", async () => {
    const mismatched = await byKey({ STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_PUBLISHABLE_KEY: "pk_live_abc" }, provider(200).fetcher);
    expect(mismatched.stripe.state).toBe("failed");
    const { fetcher, calls } = provider(200);
    const live = await byKey({ STRIPE_SECRET_KEY: "sk_live_abc", STRIPE_PUBLISHABLE_KEY: "pk_live_abc", CONVEX_CLOUD_URL: "https://terrific-avocet-835.convex.cloud" }, fetcher);
    expect(live.stripe.state).toBe("warning");
    expect(calls).toHaveLength(0);
  });

  it("catches two Stripe keys of the same mode from different accounts, which would leave customers without a card form", async () => {
    const key = (kind: string, account: string) => `${kind}_test_5${account.repeat(16)}${"x".repeat(24)}`;
    const crossed = await byKey({ STRIPE_SECRET_KEY: key("sk", "A"), STRIPE_PUBLISHABLE_KEY: key("pk", "B") }, provider(200).fetcher);
    expect(crossed.stripe.state).toBe("failed");
    expect(crossed.stripe.detail).toContain("two different Stripe accounts");
    expect(crossed.stripe.detail).not.toMatch(/A{16}|B{16}/);
    expect((await byKey({ STRIPE_SECRET_KEY: key("rk", "A"), STRIPE_PUBLISHABLE_KEY: key("pk", "A") }, provider(200).fetcher)).stripe.state).toBe("passed");
    // An older key doesn't say which account it is from: nothing is claimed.
    expect((await byKey({ STRIPE_SECRET_KEY: key("sk", "A"), STRIPE_PUBLISHABLE_KEY: "pk_test_old" }, provider(200).fetcher)).stripe.state).toBe("passed");
  });

  it("says when Stripe's keys and Autumn's key are different modes, since Autumn charges through the same Stripe account", async () => {
    const same = await byKey({ STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_PUBLISHABLE_KEY: "pk_test_abc", AUTUMN_SECRET_KEY: "am_sk_test_abc" }, provider(200).fetcher);
    expect(same.stripe.state).toBe("passed");
    const crossed = await byKey({ STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_PUBLISHABLE_KEY: "pk_test_abc", AUTUMN_SECRET_KEY: "am_sk_live_abc" }, provider(200).fetcher);
    expect(crossed.stripe.state).toBe("warning");
    expect(crossed.stripe.detail).toContain("Autumn's live key");
  });

  it("reads Hunter's free account endpoint: the plan, credits left, and whether Prospector may use it yet", async () => {
    const account = { data: { plan_name: "Free", reset_date: "2027-01-08", requests: { credits: { used: 12, available: 50 } } } };
    const { fetcher, calls } = provider(200, account);
    const waiting = (await byKey({ HUNTER_API_KEY: SECRET }, fetcher)).hunter;
    expect(waiting).toMatchObject({ state: "warning" });
    expect(waiting.detail).toContain("plan: Free");
    expect(waiting.detail).toContain("38 credits left. They renew on 2027-01-08.");
    expect(waiting.detail).toMatch(/HUNTER_PLATFORM_USE isn't "approved"/);
    expect(calls[0]!.url).toBe("https://api.hunter.io/v2/account");
    // The key goes in a header, never in the address.
    expect(calls[0]!.url).not.toContain(SECRET);
    expect(new Headers(calls[0]!.init?.headers).get("X-API-KEY")).toBe(SECRET);
    expect((await byKey({ HUNTER_API_KEY: SECRET, HUNTER_PLATFORM_USE: "approved" }, provider(200, account).fetcher)).hunter.state).toBe("passed");
    const spent = { data: { plan_name: "Free", requests: { credits: { used: 50, available: 50 } } } };
    expect((await byKey({ HUNTER_API_KEY: SECRET, HUNTER_PLATFORM_USE: "approved" }, provider(200, spent).fetcher)).hunter.detail).toMatch(/no credits are left/);
    expect((await byKey({ HUNTER_API_KEY: SECRET }, provider(401).fetcher)).hunter.state).toBe("failed");
  });

  it("proves the sealing key by sealing and opening a value, and refuses a short one", async () => {
    expect((await byKey({ MAILBOX_TOKEN_KEY: KEY32 }, provider(200).fetcher)).sealing.state).toBe("passed");
    expect((await byKey({ MAILBOX_TOKEN_KEY: btoa("short") }, provider(200).fetcher)).sealing.state).toBe("failed");
    expect((await byKey({ ACTION_LINK_SECRET: "short" }, provider(200).fetcher)).link_secret.state).toBe("failed");
  });

  it("never puts a key or a provider's message in a result", async () => {
    const env: Record<string, string> = Object.fromEntries(KEY_CHECKS.flatMap((check) => check.names).map((name) => [name, SECRET]));
    for (const answer of [provider(401, { error: { message: `bad key ${SECRET}`, type: "x" } }), provider(400, { error: `leak ${SECRET}` }), provider(200, { secret: SECRET })]) {
      const text = JSON.stringify(await runKeyChecks(env, answer.fetcher));
      expect(text).not.toContain("SUPERSECRET");
      expect(text).not.toContain("bad key");
    }
  });

  it("turns a check that throws into a warning instead of failing the run", async () => {
    const fetcher = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const results = await byKey({ ANTHROPIC_API_KEY: SECRET }, fetcher);
    expect(results.anthropic.state).toBe("warning");
  });
});

describe("key health for staff", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("runs on request for staff, keeps only verdicts, and is hidden from everyone else", async () => {
    const t = start();
    vi.stubGlobal("fetch", provider(200).fetcher);
    await t.run(async (ctx) => {
      await ctx.db.insert("staff", { userId: "staff-ops", email: "staff-ops@example.com", name: "Ops", role: "admin", status: "active", addedAt: NOW, addedBy: "console" });
    });
    const staff = t.withIdentity(person("staff-ops"));
    expect((await staff.query(api.keyHealth.latest, {})).run).toBeNull();

    const id = await staff.mutation(api.keyHealth.start, {});
    // A second press while it runs reuses the run instead of starting another.
    expect(await staff.mutation(api.keyHealth.start, {})).toBe(id);
    await drainScheduled(t);

    const { run } = await staff.query(api.keyHealth.latest, {});
    expect(run?.status).toBe("done");
    expect(run?.results).toHaveLength(KEY_CHECKS.length);
    for (const row of run!.results) expect(Object.keys(row).sort()).toEqual(["detail", "group", "key", "label", "names", "state"]);

    const owner = await company(t, "owner-not-staff", "Ortiz Cleaning");
    expect(await refusal(owner.as.query(api.keyHealth.latest, {}))).toBeTruthy();
    expect(await refusal(owner.as.mutation(api.keyHealth.start, {}))).toBeTruthy();
  });
});

describe("what a check can and can't prove", () => {
  const env = (extra: Record<string, string>) => ({ CONVEX_CLOUD_URL: "https://test.convex.cloud", ...extra });
  const answering = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  const only = async (key: string, vars: Record<string, string>, status: number, body: unknown) => (await runKeyChecks(env(vars), answering(status, body))).find((row) => row.key === key)!;
  const meta = { META_PIXEL_ID: "1", META_CONVERSIONS_API_ACCESS_TOKEN: "t" };
  const square = { SQUARE_APPLICATION_ID: "sandbox-x", SQUARE_APPLICATION_SECRET: "s" };

  it("a send-only Meta token refused a read is not called broken; an expired one is", async () => {
    expect(await only("meta", meta, 400, { error: { type: "OAuthException", code: 100 } })).toMatchObject({ state: "untestable", detail: expect.stringContaining("only for sending") });
    expect(await only("meta", meta, 400, { error: { type: "OAuthException", code: 190 } })).toMatchObject({ state: "failed" });
    expect(await only("meta", meta, 200, { id: "1" })).toMatchObject({ state: "passed" });
  });
  it("a bare 401 to a made-up token proves neither the app nor a fault in it", async () => {
    expect(await only("square", square, 401, { type: "service.not_authorized" })).toMatchObject({ state: "warning", detail: expect.stringContaining("made-up token") });
    expect(await only("square", square, 401, { error: "invalid_client" })).toMatchObject({ state: "failed" });
    expect(await only("square", square, 400, { error: "invalid_grant" })).toMatchObject({ state: "passed" });
  });
});
