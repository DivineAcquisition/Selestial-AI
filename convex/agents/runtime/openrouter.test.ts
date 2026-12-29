/**
 * @vitest-environment edge-runtime
 *
 * The runtime on OpenRouter (providers/openrouter.ts): chosen when OPENROUTER_API_KEY is set and no provider is named,
 * the router's per-level model translated to OpenRouter's id, and the conversation sent and read back in OpenAI format.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { REGISTRY } from "../../lib/ai/registry";
import { chooseProvider, routeRun } from "../../intelligence/router";
import { envWith } from "../../lib/ai/claudeRoute";
import { agentProvider, agentProviderName } from "./providers";
import { openRouterModelId } from "./providers/openrouter";

afterEach(() => vi.unstubAllGlobals());

describe("the agent runtime on OpenRouter", () => {
  it("is chosen when only the OpenRouter key is set and no provider is named: Anthropic comes first", () => {
    expect(agentProviderName({ OPENROUTER_API_KEY: "or-key" })).toBe("openrouter");
    expect(agentProviderName({ OPENROUTER_API_KEY: "or-key", ANTHROPIC_API_KEY: "a" })).toBe("anthropic");
    expect(agentProviderName({ ANTHROPIC_API_KEY: "a" })).toBe("anthropic");
    expect(agentProviderName({ AGENT_LLM_PROVIDER: "openrouter", ANTHROPIC_API_KEY: "a", OPENROUTER_API_KEY: "or-key" })).toBe("openrouter");
    expect(agentProvider({})).toEqual({ ok: false, why: "No model key is set for the agent runtime." });
    expect(agentProvider({ AGENT_LLM_PROVIDER: "openrouter" })).toEqual({ ok: false, why: "No OpenRouter key is set for the agent runtime." });
  });

  it("uses the registry's models under OpenRouter's ids, with their known rates", () => {
    expect(openRouterModelId("claude-sonnet-5-5")).toBe("anthropic/claude-sonnet-5.5");
    expect(openRouterModelId("openai/gpt-5")).toBe("openai/gpt-5");
    const choice = agentProvider({ OPENROUTER_API_KEY: "or-key" });
    expect(choice.ok && choice.provider).toMatchObject({ name: "openrouter", model: "anthropic/claude-sonnet-5.5", rates: { inputPerMTok: REGISTRY.chat.primary.rates.inputPerMTok } });
    const routine = routeRun({ agent: "recruiter", trigger: { kind: "event", name: "application.received" } }, { OPENROUTER_API_KEY: "or-key" });
    expect(routine.model).toBe(REGISTRY.classify.primary.model);
    const routed = agentProvider({ OPENROUTER_API_KEY: "or-key", AGENT_LLM_MODEL: routine.model! });
    expect(routed.ok && routed.provider).toMatchObject({ model: openRouterModelId(REGISTRY.classify.primary.model), rates: { inputPerMTok: REGISTRY.classify.primary.rates.inputPerMTok } });
    // A model the deployment pins is kept.
    expect(routeRun({ agent: "recruiter", trigger: { kind: "event", name: "application.received" } }, { OPENROUTER_API_KEY: "or-key", OPENROUTER_AGENT_MODEL: "openai/gpt-5" }).model).toBeNull();
  });

  it("sends tools and tool results in OpenAI format and reads tool calls back", async () => {
    const sent: { url: string; body: Record<string, unknown>; auth: string | null }[] = [];
    vi.stubGlobal("fetch", async (url: URL | string, init: RequestInit) => {
      sent.push({ url: String(url), body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get("Authorization") });
      return new Response(JSON.stringify({ model: "anthropic/claude-sonnet-5.5", choices: [{ finish_reason: "tool_calls", message: { content: "Looking.", tool_calls: [{ id: "call_1", function: { name: "find_jobs", arguments: '{"day":"monday"}' } }] } }], usage: { prompt_tokens: 120, completion_tokens: 30 } }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const choice = agentProvider({ OPENROUTER_API_KEY: "or-key" });
    if (!choice.ok) throw new Error(choice.why);
    const reply = await choice.provider.chat({
      system: "You are Dispatch.",
      maxTokens: 500,
      tools: [{ name: "find_jobs", description: "Find jobs", input_schema: { type: "object", properties: { day: { type: "string" } } } }],
      messages: [
        { role: "user", text: "Who works Monday?" },
        { role: "assistant", text: "", toolCalls: [{ id: "call_0", name: "find_jobs", input: { day: "sunday" } }] },
        { role: "tool", results: [{ id: "call_0", content: "No jobs.", isError: false }] },
      ],
    });
    expect(sent[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(sent[0].auth).toBe("Bearer or-key");
    expect(sent[0].body).toMatchObject({
      model: "anthropic/claude-sonnet-5.5",
      max_tokens: 500,
      provider: { data_collection: "deny" },
      tools: [{ type: "function", function: { name: "find_jobs" } }],
      messages: [
        // Marked for the prompt cache: the tools and instructions are most of every turn.
        { role: "system", content: [{ type: "text", text: "You are Dispatch.", cache_control: { type: "ephemeral" } }] },
        { role: "user", content: "Who works Monday?" },
        { role: "assistant", content: null, tool_calls: [{ id: "call_0", type: "function", function: { name: "find_jobs", arguments: '{"day":"sunday"}' } }] },
        { role: "tool", tool_call_id: "call_0", content: "No jobs." },
      ],
    });
    expect(reply).toEqual({ stop: "tool_use", text: "Looking.", toolCalls: [{ id: "call_1", name: "find_jobs", input: { day: "monday" } }], usage: { inputTokens: 120, outputTokens: 30 }, model: "openrouter:anthropic/claude-sonnet-5.5" });
  });

  it("marks nothing for a model that caches by itself", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: URL | string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).messages[0]);
      return new Response(JSON.stringify({ choices: [{ message: { content: "Hi." } }] }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const choice = agentProvider({ OPENROUTER_API_KEY: "or-key", AGENT_LLM_MODEL: "google/gemini-3-pro" });
    if (!choice.ok) throw new Error(choice.why);
    await choice.provider.chat({ system: "You are Dispatch.", maxTokens: 10, tools: [], messages: [{ role: "user", text: "hi" }] });
    expect(sent).toEqual([{ role: "system", content: "You are Dispatch." }]);
  });

  it("says when the key is refused, and lets a busy provider be tried again", async () => {
    const choice = agentProvider({ OPENROUTER_API_KEY: "or-key" });
    if (!choice.ok) throw new Error(choice.why);
    const request = { system: "s", maxTokens: 10, tools: [], messages: [{ role: "user" as const, text: "hi" }] };
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 401 }));
    await expect(choice.provider.chat(request)).rejects.toMatchObject({ message: "The model provider refused the key.", retryable: false });
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 429 }));
    await expect(choice.provider.chat(request)).rejects.toMatchObject({ retryable: true });
  });

  it("copes with keys and model ids put in the wrong setting", async () => {
    // An OpenRouter key pasted into ANTHROPIC_API_KEY or AGENT_LLM_API_KEY is still OpenRouter's.
    expect(agentProviderName({ ANTHROPIC_API_KEY: "sk-or-v1-abc" })).toBe("openrouter");
    expect(agentProviderName({ AGENT_LLM_API_KEY: "sk-or-v1-abc" })).toBe("openrouter");
    expect(agentProviderName({ AGENT_LLM_API_KEY: "sk-or-v1-abc", ANTHROPIC_API_KEY: "sk-ant-x" })).toBe("openrouter");
    const misplaced = agentProvider({ ANTHROPIC_API_KEY: "sk-or-v1-abc" });
    expect(misplaced.ok).toBe(true);
    // Anthropic is sent its own id even when the setting holds OpenRouter's.
    const sent: Array<{ url: string; model: unknown }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input instanceof Request ? input.url : input), model: JSON.parse(String(init?.body)).model });
      return new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: "Hi." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const choice = agentProvider({ ANTHROPIC_API_KEY: "sk-ant-x", AGENT_LLM_MODEL: "anthropic/claude-sonnet-5.5" });
    if (!choice.ok) throw new Error(choice.why);
    await choice.provider.chat({ system: "s", maxTokens: 10, tools: [], messages: [{ role: "user", text: "hi" }] });
    expect(sent[0].url).toContain("api.anthropic.com");
    expect(sent[0].model).toBe("claude-sonnet-5-5");
  });
});

describe("the run's model laid over the deployment's settings", () => {
  // Convex's process.env reads by name but lists no keys, so a spread of it is empty (December 10, 2026).
  const unlisted = (values: Record<string, string>) =>
    new Proxy({} as Record<string, string | undefined>, { get: (_, key) => (typeof key === "string" ? values[key] : undefined), ownKeys: () => [] });

  it("keeps the keys of an env that lists none", () => {
    const env = unlisted({ ANTHROPIC_API_KEY: "sk-ant-x" });
    expect({ ...env }.ANTHROPIC_API_KEY).toBeUndefined();
    const choice = agentProvider(envWith(env, { AGENT_LLM_MODEL: "claude-haiku-5-5" }));
    expect(choice.ok && choice.provider).toMatchObject({ name: "anthropic", model: "claude-haiku-5-5" });
    const routed = chooseProvider(env, { agent: "recruiter", trigger: { kind: "manual", name: "chat" } });
    expect(routed.env.ANTHROPIC_API_KEY).toBe("sk-ant-x");
    expect(agentProvider(routed.env).ok).toBe(true);
  });
});
