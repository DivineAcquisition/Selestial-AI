/** @vitest-environment edge-runtime */
/**
 * Live AI on the sandbox (docs/environments/04-live-ai.md): off until switched on twice (the deployment's
 * SANDBOX_LIVE_AI and a Founder's setting), inside caps nothing can go around, with an emergency pause.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import { callCents, DEFAULT_LIMITS } from "./sandboxAi";
import { modelChoice } from "./lib/presenter/identity";
import { transcribe } from "./lib/ai/elevenlabs";
import { SANDBOX_AI_OFF, sandboxModelFetch, sandboxRefusal, UNMEASURED_CALL_CENTS } from "./lib/presenter/sandboxAi";
import { person, refusal, start, type T } from "../tests/harness";
import { allowed } from "../tests/paid";

const founder = person("founder");
const developer = person("developer");

const SANDBOX_ENV = {
  CONVEX_CLOUD_URL: "https://quiet-sandbox-456.convex.cloud",
  CONVEX_SITE_URL: "https://quiet-sandbox-456.convex.site",
  SANDBOX: "on",
  SANDBOX_DEPLOYMENT: "quiet-sandbox-456",
  SANDBOX_FOUNDERS: "founder@example.com",
  SANDBOX_AI_SECRET: "sandbox-ai-test-secret-0123456789abcdef",
} as const;

let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries([...Object.keys(SANDBOX_ENV), "SANDBOX_LIVE_AI", "SALES_MODEL"].map((key) => [key, process.env[key]]));
  Object.assign(process.env, SANDBOX_ENV);
  delete process.env.SANDBOX_LIVE_AI;
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 17, 15, 0));
});
afterEach(() => {
  vi.useRealTimers();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function switchOn(t: T, change: Partial<{ monthlyCents: number; dailyCents: number; maxOutputTokensPerCall: number; models: string[] }> = {}) {
  process.env.SANDBOX_LIVE_AI = "on";
  await t.withIdentity(founder).mutation(api.sandboxAi.configure, { enabled: true, ...DEFAULT_LIMITS, models: [], ...change });
}

const check = (t: T, model = "claude-sonnet-5-5", maxTokens: number | null = 1000) => t.mutation(internal.sandboxAi.check, { host: "api.anthropic.com", model, maxTokens, bodyLength: 400 });

describe("the switch", () => {
  it("is off by default, and agents keep their prepared responses", async () => {
    const t = start();
    process.env.SALES_MODEL = "claude-sonnet-5-5";
    expect(modelChoice("SALES_MODEL")).toBe("mock");
    expect(await check(t)).toMatchObject({ ok: false, words: expect.stringContaining("SANDBOX_LIVE_AI") });
    process.env.SANDBOX_LIVE_AI = "on";
    expect(modelChoice("SALES_MODEL")).toBe("claude-sonnet-5-5");
    // The deployment's switch alone is not enough: a Founder must also switch it on.
    expect(await check(t)).toMatchObject({ ok: false, words: expect.stringContaining("switched off") });
    await switchOn(t);
    expect(await check(t)).toMatchObject({ ok: true });
  });

  it("is a Founder's to configure and to resume; any Developer may pause it", async () => {
    const t = start();
    await t.withIdentity(founder).mutation(api.internalAccess.invite, { email: developer.email, role: "developer" });
    expect(await refusal(t.withIdentity(developer).mutation(api.sandboxAi.configure, { enabled: true, ...DEFAULT_LIMITS, models: [] }))).not.toBe("");
    await switchOn(t);
    await t.withIdentity(developer).mutation(api.sandboxAi.pause, { reason: "runaway agent" });
    expect(await check(t)).toMatchObject({ ok: false, words: expect.stringContaining("runaway agent") });
    expect(await refusal(t.withIdentity(developer).mutation(api.sandboxAi.resume, {}))).not.toBe("");
    await t.withIdentity(founder).mutation(api.sandboxAi.resume, {});
    expect(await check(t)).toMatchObject({ ok: true });
    const history = await t.withIdentity(founder).query(api.internalAccess.history, {});
    expect(history.map((row) => row.action)).toEqual(expect.arrayContaining(["live_ai_configured_on", "live_ai_paused", "live_ai_resumed"]));
  });

  it("refuses caps above the hard limits", async () => {
    const t = start();
    expect(await refusal(t.withIdentity(founder).mutation(api.sandboxAi.configure, { enabled: true, monthlyCents: 10_000_000, dailyCents: 500, maxOutputTokensPerCall: 8000, models: [] }))).toMatch(/monthly cap/);
    expect(await refusal(t.withIdentity(founder).mutation(api.sandboxAi.configure, { enabled: true, monthlyCents: 1000, dailyCents: 2000, maxOutputTokensPerCall: 8000, models: [] }))).toMatch(/daily cap cannot be above/);
  });
});

describe("the limits", () => {
  it("stops at the daily cap, and pauses itself at the monthly cap", async () => {
    const t = start();
    await switchOn(t, { dailyCents: 10, monthlyCents: 20 });
    await t.mutation(internal.sandboxAi.record, { host: "api.anthropic.com", model: "unknown-model", measured: false, inputTokens: 0, outputTokens: 0 });
    await t.mutation(internal.sandboxAi.record, { host: "api.anthropic.com", model: "unknown-model", measured: false, inputTokens: 0, outputTokens: 0 });
    expect(await check(t)).toMatchObject({ ok: false, words: expect.stringContaining("Today's live-AI budget") });
    // The next day the daily cap is fresh, but the month's is reached after two more: live AI pauses itself.
    vi.setSystemTime(Date.UTC(2026, 11, 18, 15, 0));
    const next = await check(t);
    expect(next).toMatchObject({ ok: true });
    // The record takes the place of what the check set aside: one call, counted once.
    await t.mutation(internal.sandboxAi.record, { hold: (next as { hold: string }).hold, host: "api.anthropic.com", model: "unknown-model", measured: false, inputTokens: 0, outputTokens: 0 });
    await t.mutation(internal.sandboxAi.record, { host: "api.anthropic.com", model: "unknown-model", measured: false, inputTokens: 0, outputTokens: 0 });
    expect(await check(t)).toMatchObject({ ok: false, words: expect.stringContaining("monthly budget was reached") });
    const overview = await t.withIdentity(founder).query(api.sandboxAi.overview, {});
    expect(overview).toMatchObject({ monthCents: 4 * UNMEASURED_CALL_CENTS, calls: 4, unmeasured: 4, settings: { paused: true } });
  });

  it("holds each call to the model list and the output limit", async () => {
    const t = start();
    await switchOn(t, { models: ["claude-haiku-5-5"], maxOutputTokensPerCall: 2000 });
    expect(await check(t, "claude-opus-5-5")).toMatchObject({ ok: false, words: expect.stringContaining("not on the sandbox's model list") });
    expect(await check(t, "claude-haiku-5-5", 4000)).toMatchObject({ ok: false, words: expect.stringContaining("limit per call is 2000") });
    expect(await check(t, "claude-haiku-5-5", 1000)).toMatchObject({ ok: true });
  });

  it("counts calls started together before any of them has finished", async () => {
    const t = start();
    await switchOn(t, { dailyCents: 100, monthlyCents: 1000 });
    const answers = [];
    for (let i = 0; i < 6; i += 1) answers.push(await check(t, "a-model-nobody-knows", 4000)); // Each may cost up to 31 cents.
    expect(answers.map((row) => row.ok)).toEqual([true, true, true, true, false, false]);
    // They cost much less than they might have, so there is room again.
    for (const row of answers) if (row.ok) await t.mutation(internal.sandboxAi.record, { hold: row.hold, host: "api.anthropic.com", model: "a-model-nobody-knows", measured: true, inputTokens: 100, outputTokens: 100 });
    expect(await check(t, "a-model-nobody-knows", 4000)).toMatchObject({ ok: true });
  });

  it("never prices a call as free", () => {
    expect(callCents("api.anthropic.com", "anything", false, 0, 0)).toBe(UNMEASURED_CALL_CENTS);
    expect(callCents("api.anthropic.com", "a-model-nobody-knows", true, 1_000_000, 0)).toBe(1500);
    expect(callCents("api.anthropic.com", "a-model-nobody-knows", true, 1, 1)).toBe(1);
  });
});

describe("the network door", () => {
  const request = { method: "POST", body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 1000, messages: [] }) };

  it("refuses every model call while the deployment's switch is off, before anything leaves", async () => {
    const inner = vi.fn<typeof fetch>();
    await expect(sandboxModelFetch(inner, "https://api.anthropic.com/v1/messages", request, process.env)).rejects.toThrow(SANDBOX_AI_OFF);
    expect(inner).not.toHaveBeenCalled();
  });

  it("asks the budget first, sends only on a yes, and records what was used", async () => {
    const env = { ...process.env, SANDBOX_LIVE_AI: "on" };
    const calls: string[] = [];
    let allow = false;
    const inner = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/sandbox/ai/check")) {
        expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${SANDBOX_ENV.SANDBOX_AI_SECRET}`);
        return new Response(JSON.stringify(allow ? { ok: true, hold: "h1" } : { ok: false, words: "Live AI is paused." }), { headers: { "content-type": "application/json" } });
      }
      if (url.endsWith("/sandbox/ai/record")) return new Response("{}");
      return new Response(JSON.stringify({ model: "claude-sonnet-5-5", usage: { input_tokens: 100, output_tokens: 50 } }), { headers: { "content-type": "application/json" } });
    });
    await expect(sandboxModelFetch(inner, "https://api.anthropic.com/v1/messages", request, env)).rejects.toThrow(/paused/);
    expect(calls).toEqual(["https://quiet-sandbox-456.convex.site/sandbox/ai/check"]);
    allow = true;
    calls.length = 0;
    const answer = await sandboxModelFetch(inner, "https://api.anthropic.com/v1/messages", request, env);
    expect(answer.status).toBe(200);
    expect(calls).toEqual(["https://quiet-sandbox-456.convex.site/sandbox/ai/check", "https://api.anthropic.com/v1/messages", "https://quiet-sandbox-456.convex.site/sandbox/ai/record"]);
    const recorded = JSON.parse(String(inner.mock.calls.at(-1)![1]!.body));
    expect(recorded).toMatchObject({ hold: "h1", host: "api.anthropic.com", model: "claude-sonnet-5-5", measured: true, inputTokens: 100, outputTokens: 50 });
  });

  it("settles a call that never came back, and reads an embedding's usage", async () => {
    const env = { ...process.env, SANDBOX_LIVE_AI: "on" };
    const records: unknown[] = [];
    let answer: () => Response = () => {
      throw new TypeError("connection lost");
    };
    const inner = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/check")) return new Response(JSON.stringify({ ok: true, hold: "h2" }));
      if (String(input).endsWith("/record")) return records.push(JSON.parse(String(init?.body))), new Response("{}");
      return answer();
    }) as typeof fetch;
    await expect(sandboxModelFetch(inner, "https://api.anthropic.com/v1/messages", request, env)).rejects.toThrow(/connection lost/);
    answer = () => new Response(JSON.stringify({ object: "list", model: "text-embedding-3-small", usage: { prompt_tokens: 12, total_tokens: 12 } }), { headers: { "content-type": "application/json" } });
    await sandboxModelFetch(inner, "https://api.openai.com/v1/embeddings", { method: "POST", body: JSON.stringify({ model: "text-embedding-3-small", input: "Hello" }) }, env);
    expect(records).toMatchObject([{ hold: "h2", measured: false }, { hold: "h2", measured: true, inputTokens: 12, outputTokens: 0 }]);
  });

  it("is told to people as the limit it is, however a client library wraps it", async () => {
    const env = { ...process.env, SANDBOX_LIVE_AI: "on" };
    const inner = (async () => new Response(JSON.stringify({ ok: false, words: "Today's live-AI budget ($5.00) is spent." }))) as unknown as typeof fetch;
    const refused = await sandboxModelFetch(inner, "https://api.elevenlabs.io/v1/speech-to-text", request, env).catch((error: unknown) => error);
    expect(sandboxRefusal(new Error("Connection error.", { cause: refused }))).toBe("The sandbox's live-AI limits refused this. Today's live-AI budget ($5.00) is spent.");
    expect(sandboxRefusal(new Error("Connection error."))).toBeNull();
    const real = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw refused;
    }) as typeof fetch;
    process.env.ELEVENLABS_API_KEY = "test-key";
    try {
      expect(await transcribe(allowed(), { url: "https://files.example/a.webm", mimeType: "audio/webm" }, async () => 60)).toEqual({ ok: false, kind: "business_refusal", note: "The sandbox's live-AI limits refused this. Today's live-AI budget ($5.00) is spent. Nothing was charged." });
    } finally {
      globalThis.fetch = real;
      delete process.env.ELEVENLABS_API_KEY;
    }
  });
});

describe("off the sandbox", () => {
  it("does not exist on production, and its routes answer nobody", async () => {
    const t = start();
    process.env.CONVEX_CLOUD_URL = "https://stoic-gazelle-731.convex.cloud";
    expect(await refusal(t.withIdentity(founder).query(api.sandboxAi.overview, {}))).toBe("Not found.");
    expect(await t.mutation(internal.sandboxAi.check, { host: "api.anthropic.com", model: "x", maxTokens: null, bodyLength: 0 })).toMatchObject({ ok: false });
    const answer = await t.fetch("/sandbox/ai/check", { method: "POST", headers: { authorization: `Bearer ${SANDBOX_ENV.SANDBOX_AI_SECRET}` }, body: "{}" });
    expect(answer.status).toBe(404);
  });

  it("answers its own route only with the secret", async () => {
    const t = start();
    expect((await t.fetch("/sandbox/ai/check", { method: "POST", headers: { authorization: "Bearer wrong" }, body: "{}" })).status).toBe(404);
    const answer = await t.fetch("/sandbox/ai/check", { method: "POST", headers: { authorization: `Bearer ${SANDBOX_ENV.SANDBOX_AI_SECRET}` }, body: JSON.stringify({ model: "claude-sonnet-5-5", maxTokens: 100 }) });
    expect(await answer.json()).toMatchObject({ ok: false, words: expect.stringContaining("SANDBOX_LIVE_AI") });
  });
});
