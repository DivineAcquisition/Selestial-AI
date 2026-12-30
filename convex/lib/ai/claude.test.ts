/**
 * @vitest-environment edge-runtime
 *
 * Reaching Claude through OpenRouter (lib/ai/claude.ts): which way is used, and what the SDK's request becomes.
 */
import { afterEach, describe, expect, it } from "vitest";

import { claudeClient, claudeKey, claudeRoute, nativeClaudeId, openRouterModelId } from "./claude";
import { usageMeter } from "./meter";
import { providerConfigured } from "./registry";
import { openRouterMaxPrice } from "../aiBudget/tariffs";
import { allowed } from "../../../tests/paid";

afterEach(() => {
  for (const name of ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "CLAUDE_PROVIDER"]) delete process.env[name];
});

describe("Claude's route", () => {
  it("puts Anthropic first, and uses OpenRouter when only its key is set or it is named", () => {
    expect(claudeRoute({})).toBeNull();
    expect(claudeRoute({ ANTHROPIC_API_KEY: "a" })).toBe("anthropic");
    expect(claudeRoute({ OPENROUTER_API_KEY: "o" })).toBe("openrouter");
    expect(claudeRoute({ OPENROUTER_API_KEY: "o", ANTHROPIC_API_KEY: "a" })).toBe("anthropic");
    expect(claudeRoute({ OPENROUTER_API_KEY: "o", ANTHROPIC_API_KEY: "a", CLAUDE_PROVIDER: "openrouter" })).toBe("openrouter");
    expect(claudeRoute({ OPENROUTER_API_KEY: "o", CLAUDE_PROVIDER: "anthropic" })).toBeNull();
    // An OpenRouter key pasted into ANTHROPIC_API_KEY is OpenRouter's, never sent to Anthropic.
    expect(claudeRoute({ ANTHROPIC_API_KEY: "sk-or-v1-abc" })).toBe("openrouter");
    expect(claudeKey({ ANTHROPIC_API_KEY: "sk-or-v1-abc" })).toBe("sk-or-v1-abc");
    expect(claudeKey({ OPENROUTER_API_KEY: " o ", ANTHROPIC_API_KEY: "a" })).toBe("a");
    expect(claudeKey({ OPENROUTER_API_KEY: " o " })).toBe("o");
  });

  it("counts Claude as configured with only the OpenRouter key", () => {
    expect(providerConfigured("anthropic")).toBe(false);
    process.env.OPENROUTER_API_KEY = "o";
    expect(providerConfigured("anthropic")).toBe(true);
  });

  it("translates model ids both ways", () => {
    expect(openRouterModelId("claude-haiku-5-5")).toBe("anthropic/claude-haiku-5.5");
    expect(nativeClaudeId("anthropic/claude-haiku-5.5")).toBe("claude-haiku-5-5");
    expect(nativeClaudeId("openai/gpt-5")).toBe("openai/gpt-5");
  });

  it("sends the SDK's request to OpenRouter's Messages endpoint, without Anthropic-only extras, and meters it under the registry's id", async () => {
    process.env.OPENROUTER_API_KEY = "or-key";
    const seen: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
    const base: typeof fetch = async (input, init) => {
      seen.push({ url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "anthropic/claude-haiku-5.5", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 12, output_tokens: 3 } }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const meter = usageMeter(allowed(), base);
    const client = claudeClient({ spend: allowed(), apiKey: claudeKey()!, maxRetries: 0, fetch: meter.fetch });
    const message = await client.beta.messages.create({ model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }], betas: ["server-side-fallback-2026-07-01"], ...({ fallbacks: "default" } as object) });
    expect(message.content[0]).toMatchObject({ type: "text", text: "ok" });
    expect(seen[0].url).toBe("https://openrouter.ai/api/v1/messages");
    expect(seen[0].headers.get("authorization")).toBe("Bearer or-key");
    expect(seen[0].headers.get("x-api-key")).toBeNull();
    expect(seen[0].headers.get("anthropic-beta")).toBeNull();
    expect(seen[0].body).toMatchObject({ model: "anthropic/claude-haiku-5.5", max_tokens: 10 });
    expect(seen[0].body.fallbacks).toBeUndefined();
    // Only hosts that don't keep the data, and none dearer than the price on record.
    expect(seen[0].body.provider).toEqual({ data_collection: "deny", max_price: openRouterMaxPrice("anthropic/claude-haiku-5.5") });
    expect(meter.calls[0]).toMatchObject({ model: "claude-haiku-5-5", inputTokens: 12, outputTokens: 3, ok: true });
  });

  it("leaves Anthropic's own client alone when Anthropic is the route", async () => {
    process.env.ANTHROPIC_API_KEY = "a-key";
    const seen: string[] = [];
    const client = claudeClient({ spend: allowed(), apiKey: claudeKey()!, maxRetries: 0, fetch: (async (input: Parameters<typeof fetch>[0]) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch });
    await client.messages.create({ model: "claude-haiku-5-5", max_tokens: 5, messages: [{ role: "user", content: "hi" }] });
    expect(seen[0]).toBe("https://api.anthropic.com/v1/messages");
  });

  it("sends a request Anthropic can't answer now through OpenRouter, but never a refusal or a bad request", async () => {
    process.env.ANTHROPIC_API_KEY = "a-key";
    process.env.OPENROUTER_API_KEY = "or-key";
    const seen: { url: string; auth: string | null; key: string | null; model: unknown; provider?: unknown }[] = [];
    let anthropicStatus = 529;
    const ok = (model: string) => new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model, content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    const base: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      seen.push({ url: String(input), auth: headers.get("authorization"), key: headers.get("x-api-key"), model: JSON.parse(String(init?.body)).model, provider: JSON.parse(String(init?.body)).provider });
      if (String(input).startsWith("https://openrouter.ai/")) return ok("anthropic/claude-haiku-5.5");
      return anthropicStatus === 200 ? ok("claude-haiku-5-5") : new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), { status: anthropicStatus, headers: { "content-type": "application/json" } });
    };
    const client = claudeClient({ spend: allowed(), apiKey: claudeKey()!, maxRetries: 0, fetch: base });
    const ask = () => client.messages.create({ model: "claude-haiku-5-5", max_tokens: 5, messages: [{ role: "user", content: "hi" }] });

    await expect(ask()).resolves.toMatchObject({ content: [{ text: "ok" }] });
    expect(seen.map((row) => row.url)).toEqual(["https://api.anthropic.com/v1/messages", "https://openrouter.ai/api/v1/messages"]);
    expect(seen[1]).toMatchObject({ auth: "Bearer or-key", key: null, model: "anthropic/claude-haiku-5.5", provider: { data_collection: "deny" } });
    expect(seen[0].provider).toBeUndefined();

    seen.length = 0;
    anthropicStatus = 400;
    await expect(ask()).rejects.toThrow();
    expect(seen.map((row) => row.url)).toEqual(["https://api.anthropic.com/v1/messages"]);

    seen.length = 0;
    anthropicStatus = 200;
    await ask();
    expect(seen).toHaveLength(1);
  });

  it("asks OpenRouter when Anthropic refuses the account (bad key, no credit), not when the request itself is bad", async () => {
    process.env.ANTHROPIC_API_KEY = "a-key";
    process.env.OPENROUTER_API_KEY = "or-key";
    const hosts: string[] = [];
    let anthropic: { status: number; message: string } = { status: 401, message: "invalid x-api-key" };
    const base: typeof fetch = async (input) => {
      hosts.push(new URL(String(input)).host);
      if (String(input).startsWith("https://openrouter.ai/")) return new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "anthropic/claude-haiku-5.5", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: anthropic.message } }), { status: anthropic.status, headers: { "content-type": "application/json" } });
    };
    const client = claudeClient({ spend: allowed(), apiKey: claudeKey()!, maxRetries: 0, fetch: base });
    const ask = () => client.messages.create({ model: "claude-haiku-5-5", max_tokens: 5, messages: [{ role: "user", content: "hi" }] });
    await expect(ask()).resolves.toMatchObject({ content: [{ text: "ok" }] });
    expect(hosts).toEqual(["api.anthropic.com", "openrouter.ai"]);
    hosts.length = 0;
    anthropic = { status: 400, message: "Your credit balance is too low to access the Anthropic API." };
    await expect(ask()).resolves.toMatchObject({ content: [{ text: "ok" }] });
    expect(hosts).toEqual(["api.anthropic.com", "openrouter.ai"]);
    hosts.length = 0;
    anthropic = { status: 400, message: "messages: at least one message is required" };
    await expect(ask()).rejects.toThrow();
    expect(hosts).toEqual(["api.anthropic.com"]);
  });
});
