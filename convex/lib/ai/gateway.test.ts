/**
 * @vitest-environment edge-runtime
 *
 * The Cloudflare AI Gateway pilot (lib/ai/gateway.ts, lib/ai/gatewayPilot.ts): off unless asked for, never on the
 * production backend, only Anthropic requests moved, no cache, no stored bodies, no gateway retries, and the same
 * request and answer as the direct route. Every request here goes to a stand-in fetch; nothing reaches the network.
 */
import { describe, expect, it } from "vitest";

import { claudeClient } from "./claude";
import { gatewayFetch, gatewaySettings, type GatewayRoute } from "./gateway";
import { PILOT_SAMPLES, runGatewayPilot } from "./gatewayPilot";
import { usageMeter } from "./meter";
import { claudeReader } from "../retention/diagnose";
import { allowed } from "../../../tests/paid";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "test-gateway-token-not-real-0000";
const PILOT: Record<string, string> = {
  CF_AI_GATEWAY_ENABLED: "true",
  CF_AI_GATEWAY_TASKS: "retention.assessment",
  CF_ACCOUNT_ID: ACCOUNT,
  CF_AI_GATEWAY_ID: "selestial-dev",
  CF_AI_GATEWAY_TOKEN: TOKEN,
  CONVEX_CLOUD_URL: "https://happy-otter-123.convex.cloud",
  ANTHROPIC_API_KEY: "sk-ant-test-not-real",
};
const ROUTE: GatewayRoute = { base: `https://gateway.ai.cloudflare.com/v1/${ACCOUNT}/selestial-dev/anthropic`, token: TOKEN };

type Seen = { url: string; headers: Headers; body: Record<string, unknown>; redirect?: RequestRedirect };

/** A stand-in for Anthropic (direct or behind the gateway) that answers with `category`, or with `status`. */
function provider(seen: Seen[], answer: { category?: string; status?: number; cacheStatus?: string } = {}): typeof fetch {
  return async (input, init) => {
    seen.push({ url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body ?? "{}")), redirect: init?.redirect });
    if (answer.status && answer.status !== 200) return new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "busy" } }), { status: answer.status, headers: { "content-type": "application/json" } });
    const headers: Record<string, string> = { "content-type": "application/json", "request-id": `req_${seen.length}` };
    if (answer.cacheStatus) headers["cf-aig-cache-status"] = answer.cacheStatus;
    const text = JSON.stringify({ category: answer.category ?? "billing", areas: [] });
    return new Response(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 120, output_tokens: 18 } }), { status: 200, headers });
  };
}

describe("AI Gateway pilot settings", () => {
  it("is off unless every setting is there", () => {
    expect(gatewaySettings("retention.assessment", {})).toMatchObject({ ok: false });
    expect(gatewaySettings("retention.assessment", { ...PILOT, CF_AI_GATEWAY_ENABLED: "yes" })).toMatchObject({ ok: false });
    expect(gatewaySettings("retention.assessment", { ...PILOT, CF_AI_GATEWAY_TASKS: "" })).toMatchObject({ ok: false });
    expect(gatewaySettings("retention.assessment", { ...PILOT, CF_ACCOUNT_ID: "not-an-account" })).toMatchObject({ ok: false });
    expect(gatewaySettings("retention.assessment", { ...PILOT, CF_AI_GATEWAY_ID: "Bad Name!" })).toMatchObject({ ok: false });
    expect(gatewaySettings("retention.assessment", { ...PILOT, CF_AI_GATEWAY_TOKEN: "" })).toMatchObject({ ok: false });
    expect(gatewaySettings("retention.assessment", PILOT)).toEqual({ ok: true, route: ROUTE });
  });

  it("never runs on the production backend, by name or by its custom domain", () => {
    expect(gatewaySettings("retention.assessment", { ...PILOT, CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud" })).toEqual({ ok: false, why: "The AI Gateway pilot never runs on the production backend." });
    expect(gatewaySettings("retention.assessment", { ...PILOT, CONVEX_CLOUD_URL: "https://api.selestial.io" })).toMatchObject({ ok: false });
  });

  it("never runs on a backend it can't name", () => {
    for (const url of [undefined, "", "https://convex.somewhere.example", "http://127.0.0.1:3210"]) expect(gatewaySettings("retention.assessment", { ...PILOT, CONVEX_CLOUD_URL: url as string })).toMatchObject({ ok: false });
  });

  it("carries only the pilot's task, even when another is listed", () => {
    const listed = { ...PILOT, CF_AI_GATEWAY_TASKS: "retention.assessment,chat_response_standard" };
    expect(gatewaySettings("chat_response_standard", listed)).toEqual({ ok: false, why: "This task is not part of the AI Gateway pilot." });
    expect(gatewaySettings("retention.assessment", listed).ok).toBe(true);
  });

  it("never puts a setting's value in its reason", () => {
    const refused = gatewaySettings("retention.assessment", { ...PILOT, CF_AI_GATEWAY_TOKEN: "short" });
    expect(JSON.stringify(refused)).not.toContain("short");
    expect(JSON.stringify(gatewaySettings("retention.assessment", { ...PILOT, CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud" }))).not.toContain(TOKEN);
  });
});

describe("the gateway's fetch", () => {
  it("moves an Anthropic request onto the gateway: no cache, no stored bodies, no gateway retries, no redirects", async () => {
    const seen: Seen[] = [];
    const send = gatewayFetch(ROUTE, provider(seen));
    await send("https://api.anthropic.com/v1/messages?beta=true", { method: "POST", headers: { "x-api-key": "sk-ant-test-not-real", authorization: "Bearer stray", "cf-aig-cache-ttl": "3600", "cf-aig-metadata": "{}" }, body: "{}" });
    expect(seen[0].url).toBe(`${ROUTE.base}/v1/messages?beta=true`);
    expect(seen[0].headers.get("cf-aig-authorization")).toBe(`Bearer ${TOKEN}`);
    expect(seen[0].headers.get("x-api-key")).toBe("sk-ant-test-not-real");
    expect(seen[0].headers.get("authorization")).toBeNull();
    expect(seen[0].headers.get("cf-aig-skip-cache")).toBe("true");
    expect(seen[0].headers.get("cf-aig-collect-log-payload")).toBe("false");
    expect(seen[0].headers.get("cf-aig-max-attempts")).toBe("1");
    expect(seen[0].headers.get("cf-aig-no-wholesale")).toBe("true");
    expect(seen[0].headers.get("cf-aig-cache-ttl")).toBeNull();
    expect(seen[0].headers.get("cf-aig-metadata")).toBeNull();
    expect(seen[0].redirect).toBe("error");
  });

  it("leaves every other request alone, and never hands it the gateway token", async () => {
    const seen: Seen[] = [];
    const send = gatewayFetch(ROUTE, provider(seen));
    await send("https://openrouter.ai/api/v1/messages", { method: "POST", headers: { authorization: "Bearer or-key" }, body: "{}" });
    await send("http://api.anthropic.com/v1/messages", { method: "POST", body: "{}" });
    await send("https://api.anthropic.com.evil.example/v1/messages", { method: "POST", body: "{}" });
    expect(seen.map((row) => row.url)).toEqual(["https://openrouter.ai/api/v1/messages", "http://api.anthropic.com/v1/messages", "https://api.anthropic.com.evil.example/v1/messages"]);
    for (const row of seen) expect(row.headers.get("cf-aig-authorization")).toBeNull();
    expect(seen[0].headers.get("authorization")).toBe("Bearer or-key");
  });

  it("sends the same request through the gateway as straight to Anthropic, and the meter counts both", async () => {
    const direct: Seen[] = [];
    const through: Seen[] = [];
    const directMeter = usageMeter(allowed(), provider(direct, { category: "quality_miss" }));
    const gatewayMeter = usageMeter(allowed(), provider(through, { category: "quality_miss" }));
    const env = { ANTHROPIC_API_KEY: "sk-ant-test-not-real" };
    const words = PILOT_SAMPLES[0].words;
    const a = await claudeReader("sk-ant-test-not-real", directMeter, { env }).read(words);
    const b = await claudeReader("sk-ant-test-not-real", gatewayMeter, { env, fetch: gatewayFetch(ROUTE, gatewayMeter.fetch) }).read(words);
    expect(a).toEqual(b);
    expect(a?.category).toBe("quality_miss");
    expect(direct[0].url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/);
    expect(through[0].url).toMatch(new RegExp(`^${ROUTE.base.replace(/[.]/g, "\\.")}/v1/messages`));
    expect(through[0].body).toEqual(direct[0].body);
    expect(direct[0].headers.get("cf-aig-authorization")).toBeNull();
    expect(directMeter.calls).toHaveLength(1);
    expect(gatewayMeter.calls).toEqual([expect.objectContaining({ ok: true, inputTokens: 120, outputTokens: 18 })]);
  });

  it("with the OpenRouter stand-in set, a gateway outage goes to OpenRouter without the gateway token", async () => {
    const seen: Seen[] = [];
    let first = true;
    const base: typeof fetch = async (input, init) => {
      if (first) {
        first = false;
        seen.push({ url: String(input), headers: new Headers(init?.headers), body: {} });
        return new Response("{}", { status: 503, headers: { "content-type": "application/json" } });
      }
      return provider(seen)(input, init);
    };
    const client = claudeClient({ spend: allowed(), apiKey: "sk-ant-test-not-real", maxRetries: 0, fetch: gatewayFetch(ROUTE, base) }, { ANTHROPIC_API_KEY: "sk-ant-test-not-real", OPENROUTER_API_KEY: "or-key" });
    await client.messages.create({ model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] });
    expect(seen[0].url).toMatch(/^https:\/\/gateway\.ai\.cloudflare\.com\//);
    expect(seen[1].url).toBe("https://openrouter.ai/api/v1/messages");
    expect(seen[1].headers.get("cf-aig-authorization")).toBeNull();
    expect(seen[1].headers.get("authorization")).toBe("Bearer or-key");
  });
});

describe("the pilot's comparison", () => {
  it("refuses on production and when the pilot is off, without calling anyone", async () => {
    let calls = 0;
    const counting: typeof fetch = async () => {
      calls += 1;
      return new Response("{}");
    };
    expect(await runGatewayPilot({ spend: allowed(), env: { ...PILOT, CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud" }, fetchImpl: counting })).toMatchObject({ ran: false });
    expect(await runGatewayPilot({ spend: allowed(), env: { ...PILOT, CF_AI_GATEWAY_ENABLED: "" }, fetchImpl: counting })).toMatchObject({ ran: false });
    expect(await runGatewayPilot({ spend: allowed(), env: { ...PILOT, ANTHROPIC_API_KEY: "" }, fetchImpl: counting })).toMatchObject({ ran: false });
    expect(calls).toBe(0);
  });

  it("compares the two routes on made-up messages, keeps no text, and never uses the stand-in", async () => {
    const seen: Seen[] = [];
    const fake = provider(seen, { category: "billing", cacheStatus: "MISS" });
    let clock = 0;
    const result = await runGatewayPilot({ spend: allowed(), env: { ...PILOT, OPENROUTER_API_KEY: "or-key" }, fetchImpl: fake, now: () => (clock += 100) });
    if (!result.ran) throw new Error(result.why);
    expect(result.samples).toHaveLength(PILOT_SAMPLES.length);
    expect(result.agreed).toBe(PILOT_SAMPLES.length);
    expect(result.cacheHits).toBe(0);
    expect(result.samples[2]).toMatchObject({ id: "billing", direct: { category: "billing", matched: true, attempts: 1, statuses: [200] }, gateway: { category: "billing", matched: true, cacheStatuses: ["MISS"] } });
    expect(seen.some((row) => row.url.includes("openrouter"))).toBe(false);
    expect(seen.filter((row) => row.url.startsWith("https://gateway.ai.cloudflare.com/"))).toHaveLength(PILOT_SAMPLES.length);
    const out = JSON.stringify(result);
    for (const sample of PILOT_SAMPLES) expect(out).not.toContain(sample.words.slice(0, 20));
    expect(out).not.toContain(TOKEN);
  });
});
