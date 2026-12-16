/**
 * The model behind the agent runtime, behind one interface so the provider can change without touching agent
 * logic. Messages are provider-neutral: each adapter translates them to its own API and back. A provider only
 * ever returns text and tool calls; it writes nothing. Tools do, after the gate (gate.ts).
 *
 * Chosen by deployment settings (providers/index.ts):
 *   AGENT_LLM_PROVIDER  "anthropic" | "openrouter" | "mock" | "off"; unset: Anthropic when its key is set, else OpenRouter (which also stands in when Anthropic is down)
 *   AGENT_LLM_MODEL     the provider's model id; defaults to the registry's chat model
 *   AGENT_LLM_API_KEY   the provider's key; falls back to the provider's usual key (ANTHROPIC_API_KEY)
 *
 * A new provider is one adapter file plus a case in providers/index.ts.
 */
import { estimateMicros, type ModelEntry, type Rates } from "../../lib/ai/registry";

export type ToolCall = { id: string; name: string; input: unknown };

/**
 * A picture the model is shown. The stored conversation keeps only the file's id; the loop reads the file and
 * hands the adapter its bytes just before each request (loop.ts withImages), so a transcript stays small.
 */
export type ImageRef = { storageId: string } | { mediaType: string; data: string };
export type ToolResult = { id: string; content: string; isError: boolean; images?: ImageRef[] };

export type LLMMessage =
  | { role: "user"; text: string; images?: ImageRef[] }
  | { role: "assistant"; text: string; toolCalls: ToolCall[] }
  | { role: "tool"; results: ToolResult[] };

export type LLMTool = { name: string; description: string; input_schema: Record<string, unknown> };

export type LLMRequest = {
  system: string;
  messages: LLMMessage[];
  tools: LLMTool[];
  maxTokens: number;
  signal?: AbortSignal;
  /** Streaming is optional: an adapter that streams calls this as text arrives. */
  onText?: (delta: string) => void;
};

export type LLMReply = {
  /** end: answered. tool_use: wants tools run. max_tokens: cut off. refusal: declined. */
  stop: "end" | "tool_use" | "max_tokens" | "refusal";
  text: string;
  toolCalls: ToolCall[];
  /**
   * `inputTokens` is the whole prompt, cached parts included. `cacheReadTokens` and `cacheWriteTokens` say how much
   * of it was read from or written to the provider's prompt cache, which are priced differently; unset when the
   * provider does not say.
   */
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number };
  model: string;
};

export interface LLMProvider {
  /** "anthropic", "mock", ... */
  readonly name: string;
  readonly model: string;
  /** USD per million tokens, for the cost estimate and budgets. Null: unknown, counted as zero and shown as unknown. */
  readonly rates: Rates;
  chat(request: LLMRequest): Promise<LLMReply>;
}

/** A failure the run records in words. `retryable`: the same request may succeed later. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

/** The reply's usage split the way the provider prices it: uncached input, cache reads, cache writes, output. */
export function pricedUsage(usage: LLMReply["usage"]) {
  const cacheReadTokens = Math.max(0, usage.cacheReadTokens ?? 0);
  const cacheWriteTokens = Math.max(0, usage.cacheWriteTokens ?? 0);
  return { inputTokens: Math.max(0, usage.inputTokens - cacheReadTokens - cacheWriteTokens), outputTokens: usage.outputTokens, cacheReadTokens, cacheWriteTokens };
}

/**
 * Estimated cost of one reply in millionths of a dollar, or null when a rate it needs is unknown. The cost record
 * (aiUsage) keeps the null; it is never written down as zero.
 */
export function estimatedCostMicros(rates: Rates, usage: LLMReply["usage"]): number | null {
  if (rates.inputPerMTok == null) return null;
  return estimateMicros({ rates } as ModelEntry, pricedUsage(usage));
}

/**
 * Cost of one reply for the run's own budget, in millionths of a dollar. Cache-aware when the rates are known.
 * When a rate is unknown the known parts still count and the unknown part counts as zero (the run's budget can
 * only use what is known); the cost record keeps the unknown as unknown (`estimatedCostMicros`).
 */
export function costMicros(rates: Rates, usage: LLMReply["usage"]): number {
  const estimate = estimatedCostMicros(rates, usage);
  if (estimate !== null) return estimate;
  const input = (rates.inputPerMTok ?? 0) * usage.inputTokens;
  const output = (rates.outputPerMTok ?? 0) * usage.outputTokens;
  // rate is $ per 1e6 tokens, so rate * tokens is already micro-dollars.
  return Math.round(input + output);
}
