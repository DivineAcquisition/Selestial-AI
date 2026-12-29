/**
 * No test may reach a real provider. Every provider in the backend sends through `fetch`, either the
 * global one or a transport a test swaps in (setAutumnTransportForTests, setStripeTransportForTests,
 * tests/fakeGoogle.ts, vi.stubGlobal("fetch", …)). This replaces the global `fetch` with one that refuses
 * every request, so a code path a test forgot to mock fails instead of calling Google, Stripe, Telnyx,
 * Resend or anyone else with whatever credentials happen to be in the environment.
 *
 * A refused request also fails the test that made it, even if the code under test caught the error and
 * carried on: a silently swallowed live call is exactly what this guard exists to surface.
 *
 * The live evaluations are the one exception (convex/ai.eval.test.ts, convex/lib/quality/readerEval.test.ts): with AI_EVAL=1
 * set by hand, which nothing in CI does, requests to the model providers go out. Everything else stays refused.
 *
 * Tests that stub fetch themselves are unaffected: vi.stubGlobal replaces this guard for the test and
 * vi.unstubAllGlobals puts it back.
 */
import { afterEach, beforeEach } from "vitest";

const blocked: string[] = [];

function describeRequest(input: unknown, init?: { method?: string }): string {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const url = input instanceof Request ? input.url : input instanceof URL ? input.href : String(input);
  return `${method} ${url}`;
}

/** Where the request came from: the repository's own frames, so the failure names the code that tried. */
function origin(): string {
  const frames = (new Error().stack ?? "").split("\n").slice(2).filter((line) => line.includes("/convex/") && !line.includes("node_modules"));
  return frames.length ? `\n    from ${frames.slice(0, 3).map((line) => line.trim().replace(/^at /, "")).join("\n         ")}` : "";
}

const EVALUATED = new Set(["openrouter.ai", "api.anthropic.com", "api.openai.com"]);
function evaluated(input: unknown): boolean {
  if (process.env.AI_EVAL !== "1") return false;
  try {
    return EVALUATED.has(new URL(input instanceof Request ? input.url : String(input)).hostname);
  } catch {
    return false;
  }
}

const realFetch = globalThis.fetch;
const guard = ((input: unknown, init?: { method?: string }) => {
  if (evaluated(input)) return realFetch(input as RequestInfo, init as RequestInit);
  const request = describeRequest(input, init);
  blocked.push(`${request}${origin()}`);
  return Promise.reject(new Error(`Blocked an unmocked network request in a test: ${request}. Use the provider's fake transport.`));
}) as typeof fetch;

globalThis.fetch = guard;

beforeEach(() => {
  blocked.length = 0;
  // A test file that assigned globalThis.fetch directly and never put it back must not leak the real one.
  if (globalThis.fetch === realFetch) globalThis.fetch = guard;
});

afterEach(() => {
  if (blocked.length === 0) return;
  const seen = [...new Set(blocked)];
  blocked.length = 0;
  throw new Error(`This test tried to reach the network ${seen.length === 1 ? "once" : `${seen.length} ways`}; nothing was sent:\n${seen.join("\n")}`);
});
