/**
 * Counting what an agent's model calls used, for Selestial's own cost records (aiUsage). The agent readers call
 * Anthropic's SDK directly; a meter is handed to the SDK as its `fetch`, so every attempt it makes, retries
 * included, is seen once. Only the response's `model` and `usage` numbers and its request id are kept: never a
 * prompt, a message, an answer or a header. A run records its meter afterwards (convex/agentUsage.ts).
 */
import type { PaidAi } from "../aiBudget/paid";
import { nativeClaudeId } from "./claudeRoute";

export type MeteredCall = {
  provider: "anthropic";
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** The provider answered with a usage report. A failed attempt is kept, with no tokens, so retries show. */
  ok: boolean;
  status: number;
  requestId?: string;
};

export type UsageMeter = {
  calls: MeteredCall[];
  fetch: typeof fetch;
  /** Who pays for the calls it counts, and whether they may (lib/aiBudget/paid.ts). */
  spend: PaidAi;
};

const MAX_CALLS = 50;

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0);

/** Reads only the usage numbers out of a Messages API response body. */
export function usageOf(body: unknown): Pick<MeteredCall, "model" | "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens"> | null {
  if (!body || typeof body !== "object") return null;
  const row = body as { model?: unknown; usage?: Record<string, unknown> };
  if (!row.usage || typeof row.usage !== "object") return null;
  return {
    // A model OpenRouter served ("anthropic/claude-sonnet-5.5") is recorded under the registry's id, so its rates are known.
    model: typeof row.model === "string" ? nativeClaudeId(row.model).slice(0, 100) : "unknown",
    inputTokens: count(row.usage.input_tokens),
    outputTokens: count(row.usage.output_tokens),
    cacheReadTokens: count(row.usage.cache_read_input_tokens),
    cacheWriteTokens: count(row.usage.cache_creation_input_tokens),
  };
}

/** A fresh meter for one run, paid for by `spend`. `base` is the fetch the reader would otherwise use (tests pass their own). */
export function usageMeter(spend: PaidAi, base?: typeof fetch): UsageMeter {
  const calls: MeteredCall[] = [];
  const inner = base ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const metered: typeof fetch = async (input, init) => {
    const response = await inner(input, init);
    if (calls.length >= MAX_CALLS) return response;
    let path = "";
    try {
      path = new URL(urlOf(input)).pathname;
    } catch {
      return response;
    }
    if (!/\/v1\/messages$/.test(path)) return response;
    const requestId = response.headers.get("request-id")?.slice(0, 100) ?? undefined;
    if (!response.ok || !(response.headers.get("content-type") ?? "").includes("application/json")) {
      calls.push({ provider: "anthropic", model: "unknown", inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, ok: false, status: response.status, requestId });
      return response;
    }
    try {
      const usage = usageOf(await response.clone().json());
      if (usage) calls.push({ provider: "anthropic", ...usage, ok: true, status: response.status, requestId });
    } catch {
      // A body that isn't JSON: the reader handles it; there's nothing to count.
    }
    return response;
  };
  return { calls, fetch: metered, spend };
}

/** The meter's fetch, or the reader's own when no meter was given. */
export const fetchFor = (meter: UsageMeter | undefined, own?: typeof fetch): typeof fetch | undefined => meter?.fetch ?? own;
