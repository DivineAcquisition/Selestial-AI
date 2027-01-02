/**
 * Nothing in the product may pay an AI provider except through the monthly ceiling (convex/lib/aiBudget/paid.ts). This reads
 * the source and fails when new code could go around it. It runs with every other test, so CI refuses the change.
 *
 * The backend's own fetch is the second line: a billable request without the ceiling's mark is refused as it leaves.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { AUTHORIZED, markAuthorized } from "./lib/aiBudget/paid";
import { installFirewall } from "./lib/presenter/identity";
import { bills, NOT_AUTHORIZED } from "./lib/presenter/sandboxAi";

const ROOT = path.resolve(__dirname, "..");
function files(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir)).flatMap((name) => {
    const at = path.join(dir, name);
    if (name === "_generated" || name === "node_modules") return [];
    if (statSync(path.join(ROOT, at)).isDirectory()) return files(at);
    return /\.(ts|tsx|mts|js|mjs)$/.test(name) && !/\.test\./.test(name) ? [at.split(path.sep).join("/")] : [];
  });
}
const code = (file: string) => readFileSync(path.join(ROOT, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const sources = [...files("convex"), ...files("src")].map((file) => ({ file, text: code(file) }));
const where = (pattern: RegExp) => sources.filter((row) => pattern.test(row.text)).map((row) => row.file).sort();

describe("only approved adapters can reach a provider that bills", () => {
  test("the Claude SDK is started in two places, both on the paid route", () => {
    expect(where(/new Anthropic\s*\(/)).toEqual(["convex/agents/runtime/providers/anthropic.ts", "convex/lib/ai/claude.ts"]);
    // The runtime's adapter can't be made without a fetch, and the only code that makes it hands over the paid one.
    expect(where(/anthropicProvider\s*\(\{/)).toEqual(["convex/agents/runtime/providers/index.ts"]);
    expect(code("convex/agents/runtime/providers/index.ts")).toMatch(/anthropicWithStandIn\(standIn, spend\.messagesFetch\(undefined, \{ timeoutMs: entry\.timeoutMs \}\)\) : spend\.messagesFetch\(undefined, \{ timeoutMs: entry\.timeoutMs \}\)/);
  });

  test("a provider's address appears only in its adapter", () => {
    const hosts = /https:\/\/(api\.anthropic\.com|openrouter\.ai\/api|api\.openai\.com|generativelanguage\.googleapis\.com|api\.elevenlabs\.io|api\.higgsfield\.ai|api\.x\.ai|api\.grok\.com|gateway\.ai\.cloudflare\.com|(queue\.)?fal\.run|api\.(mistral|groq|perplexity|cohere|deepseek|together|deepgram|assemblyai|replicate)\.)/;
    expect(where(hosts)).toEqual([
      "convex/agents/runtime/providers/openrouter.ts",
      "convex/googleChecks.ts", // Lists Google's models with a key: a read, which is free.
      "convex/lib/ai/claude.ts",
      "convex/lib/ai/elevenlabs.ts",
      "convex/lib/ai/gateway.ts",
      "convex/lib/ai/google.ts",
      "convex/lib/ai/higgsfield.ts",
      "convex/lib/ai/openai.ts",
      "convex/lib/ai/openrouter.ts",
      "convex/lib/keyHealth.ts", // Asks each provider whether a key works: reads, which are free.
      "convex/lib/research/grok.ts",
    ]);
  });

  test("a provider's key is read only by its adapter or a check that a key is there", () => {
    expect(where(/process\.env\.(OPENAI_API_KEY|GEMINI_API_KEY|ELEVENLABS_API_KEY|HF_API_KEY_SECRET|XAI_API_KEY)\b|env\.XAI_API_KEY/)).toEqual(["convex/googleChecks.ts", "convex/lib/ai/google.ts", "convex/lib/ai/higgsfield.ts", "convex/lib/ai/openai.ts", "convex/lib/research/grok.ts", "convex/providerHealth.ts"]);
  });

  test("no other AI provider's SDK is a dependency", () => {
    const { dependencies } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(Object.keys(dependencies).filter((name) => /openai|anthropic|genai|generative-ai|mistral|cohere|replicate|elevenlabs|langchain|^ai$|@ai-sdk/.test(name))).toEqual(["@anthropic-ai/sdk"]);
  });

  test("a handle that pays is made only by paidAi, and says who pays from the server's own records", () => {
    expect(where(/as unknown as PaidAi/)).toEqual(["convex/lib/aiBudget/paid.ts"]);
    expect(where(/markAuthorized\s*\(/)).toEqual(["convex/grokResearch.ts", "convex/lib/ai/higgsfield.ts", "convex/lib/ai/http.ts", "convex/lib/aiBudget/paid.ts"]);
    expect(where(/selestial\.ai\.authorized/)).toEqual(["convex/lib/aiBudget/paid.ts", "convex/lib/presenter/sandboxAi.ts"]);
    // Selestial's own budgets are named here. A company's work must never be filed under one of them.
    expect(where(/payer: \{ platform:/)).toEqual(["convex/aiGatewayPilot.ts", "convex/demoResearch.ts", "convex/evals.ts", "convex/growthAi.ts", "convex/prospectBrief.ts", "convex/providerHealth.ts"]);
  });

  test("a price for a test is given only by a test", () => {
    expect(where(/setUnitTariffForTests/)).toEqual(["convex/lib/aiBudget/tariffs.ts"]);
  });

  test("the ceiling's numbers are changed nowhere else, and no setting reaches them", () => {
    expect(where(/HARD_LIMIT_MICROS\s*=/)).toEqual(["convex/lib/aiBudget/policy.ts"]);
    for (const file of files("convex/lib/aiBudget")) expect(code(file)).not.toMatch(/process\.env/);
    expect(code("convex/aiBudget.ts")).not.toMatch(/process\.env/);
  });
});

describe("the backend's own fetch", () => {
  const guarded = () => {
    const sent: string[] = [];
    const target = { fetch: (async (input: unknown) => (sent.push(String(input)), new Response("{}"))) as typeof fetch };
    installFirewall(target);
    return { sent, go: target.fetch };
  };
  const paid = [
    "https://api.anthropic.com/v1/messages",
    "https://openrouter.ai/api/v1/messages",
    "https://openrouter.ai/api/v1/chat/completions",
    "https://api.openai.com/v1/images/generations",
    "https://api.openai.com/v1/embeddings",
    "https://generativelanguage.googleapis.com/v1beta/interactions",
    "https://api.elevenlabs.io/v1/speech-to-text",
    "https://api.higgsfield.ai/higgsfield-ai/soul/v2/standard",
    "https://api.x.ai/v1/responses",
    "https://api.grok.com/v1/responses",
    "https://gateway.ai.cloudflare.com/v1/a/b/anthropic/v1/messages",
  ];
  test.each(paid)("refuses %s without the ceiling's permission, and lets it go with it", async (url) => {
    const { sent, go } = guarded();
    await expect(go(url, { method: "POST", body: "{}" })).rejects.toThrow(NOT_AUTHORIZED);
    expect(sent).toEqual([]);
    await go(url, markAuthorized({ method: "POST", body: "{}" }, "attempt"));
    expect(sent).toEqual([url]);
  });
  test("lets reads, counts, prices and everyone else through", async () => {
    const { sent, go } = guarded();
    const free: [string, RequestInit][] = [
      ["https://api.anthropic.com/v1/messages/count_tokens", { method: "POST" }],
      ["https://api.openai.com/v1/models", { method: "GET" }],
      ["https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", {}],
      ["https://api.higgsfield.ai/estimate/higgsfield-ai/soul/v2/standard", { method: "POST" }],
      ["https://api.stripe.com/v1/charges", { method: "POST" }],
    ];
    for (const [url, init] of free) await go(url, init);
    expect(sent).toHaveLength(free.length);
  });
  test("an ordinary property can't stand in for the mark", () => {
    expect(bills("https://api.openai.com/v1/embeddings", { method: "POST" })).toBe(true);
    expect(Object.keys(markAuthorized({}, "x"))).toEqual([]);
    expect(typeof AUTHORIZED).toBe("symbol");
  });
});
