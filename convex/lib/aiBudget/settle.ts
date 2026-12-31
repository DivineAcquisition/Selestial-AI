/**
 * What a finished call cost, from the usage the provider reported. Pure. An answer that doesn't say what it used, or names a
 * model with no price on record, has no verified cost: it returns null, and the caller keeps the whole amount held.
 */
import { clipTariff, pictureTariff, tariffFor, tokenMicros, watchTariff, type TokenTariff } from "./tariffs";

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.ceil(value) : 0);

export type Used = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
const NOTHING: Used = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

function passCost(tariff: TokenTariff, usage: Row): { micros: number; used: Used } {
  const input = count(usage.input_tokens);
  const output = count(usage.output_tokens);
  const read = count(usage.cache_read_input_tokens);
  const write = count(usage.cache_creation_input_tokens);
  const split = isRow(usage.cache_creation) ? usage.cache_creation : null;
  const hour = Math.min(write, count(split?.ephemeral_1h_input_tokens));
  const r = tariff.long && input + read + write > tariff.long.above ? tariff.long : tariff;
  return { micros: tokenMicros(input, r.input) + tokenMicros(read, r.cacheRead) + tokenMicros(write - hour, r.cacheWrite5m) + tokenMicros(hour, r.cacheWrite1h) + tokenMicros(output, r.output), used: { inputTokens: input, outputTokens: output, cacheReadTokens: read, cacheWriteTokens: write } };
}

const native = (provider: "anthropic" | "openrouter", model: string): string => {
  if (provider !== "openrouter" || model.includes("/")) return model;
  const match = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(model);
  return match ? `anthropic/claude-${match[1]}-${match[2]}.${match[3]}` : model;
};

/**
 * A Messages answer. `usage.iterations` lists every attempt the provider made and bills for (its own fallback for a refused
 * request included), so it is added up when it is there. Refusals are counted as billed: some are, and the answer doesn't say.
 */
export function messagesCost(provider: "anthropic" | "openrouter", requestedModel: string, message: unknown): { micros: number; used: Used } | null {
  if (!isRow(message) || !isRow(message.usage)) return null;
  const usage = message.usage;
  if (typeof usage.input_tokens !== "number" || typeof usage.output_tokens !== "number") return null;
  const tools = isRow(usage.server_tool_use) ? usage.server_tool_use : {};
  // A web search is $10 per 1,000, and the code that sorts its results is free. Any other tool has no price here, so the cost isn't known.
  const free = new Set(["web_search_requests", "web_fetch_requests", ...(count(tools.web_search_requests) > 0 ? ["code_execution_requests"] : [])]);
  if (Object.entries(tools).some(([name, value]) => !free.has(name) && count(value) > 0)) return null;
  const searches = count(tools.web_search_requests) * 10_000;
  const answered = typeof message.model === "string" ? message.model : requestedModel;
  const passes = Array.isArray(usage.iterations) && usage.iterations.length > 0 ? usage.iterations : [{ ...usage, model: answered }];
  let micros = searches;
  const used = { ...NOTHING };
  for (const pass of passes) {
    if (!isRow(pass)) return null;
    const model = typeof pass.model === "string" ? pass.model : pass.type === "fallback_message" ? answered : requestedModel;
    // A model OpenRouter served under a dated id is still the one that was asked for, at the price that was capped.
    const tariff = tariffFor(provider, native(provider, model)) ?? (provider === "openrouter" ? tariffFor(provider, native(provider, requestedModel)) : null);
    if (!tariff) return null;
    const cost = passCost(tariff, pass);
    micros += cost.micros;
    for (const key of Object.keys(used) as (keyof Used)[]) used[key] += cost.used[key];
  }
  return { micros, used };
}

/** A chat-completions answer. OpenRouter's own figure for the cost is used when it is higher than ours. */
export function completionCost(requestedModel: string, body: unknown): { micros: number; used: Used } | null {
  if (!isRow(body) || !isRow(body.usage)) return null;
  const usage = body.usage;
  if (typeof usage.prompt_tokens !== "number" || typeof usage.completion_tokens !== "number") return null;
  const tariff = tariffFor("openrouter", requestedModel);
  if (!tariff) return null;
  const details = isRow(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {};
  const read = count(details.cached_tokens);
  const write = count(details.cache_write_tokens);
  const cost = passCost(tariff, { input_tokens: Math.max(0, usage.prompt_tokens - read - write), output_tokens: usage.completion_tokens, cache_read_input_tokens: read, cache_creation_input_tokens: write });
  const reported = typeof usage.cost === "number" && Number.isFinite(usage.cost) && usage.cost > 0 ? Math.ceil(usage.cost * 1_000_000 * 1.055) : 0;
  return { micros: Math.max(cost.micros, reported), used: cost.used };
}

export function embeddingCost(model: string, body: unknown): { micros: number; used: Used } | null {
  if (!isRow(body) || !isRow(body.usage) || typeof body.usage.prompt_tokens !== "number") return null;
  const tariff = tariffFor("openai", model);
  return tariff ? passCost(tariff, { input_tokens: body.usage.prompt_tokens, output_tokens: 0 }) : null;
}

type Cost = { micros: number; used: Partial<Used> & { seconds?: number } } | null;

export function pictureCost(model: string, body: unknown): Cost {
  const tariff = pictureTariff(model);
  if (!tariff || !isRow(body) || !isRow(body.usage) || typeof body.usage.output_tokens !== "number" || typeof body.usage.input_tokens !== "number") return null;
  const details = isRow(body.usage.input_tokens_details) ? body.usage.input_tokens_details : null;
  const input = count(body.usage.input_tokens);
  // Without the split, every token is taken as the dearer kind.
  const words = details ? Math.min(input, count(details.text_tokens)) : 0;
  const output = count(body.usage.output_tokens);
  return { micros: tokenMicros(words, tariff.text) + tokenMicros(input - words, tariff.imageInput) + tokenMicros(output, tariff.output), used: { inputTokens: input, outputTokens: output } };
}

/** Gemini's own count for a finished interaction. Thinking and anything a tool read are billed too. */
function geminiUsed(usage: unknown): { input: number; output: number } | null {
  if (!isRow(usage) || typeof usage.total_input_tokens !== "number" || typeof usage.total_output_tokens !== "number") return null;
  return { input: count(usage.total_input_tokens) + count(usage.total_tool_use_tokens), output: count(usage.total_output_tokens) + count(usage.total_thought_tokens) };
}
/** All output is taken at the video price, which is the dearer one. */
export function clipCost(model: string, usage: unknown): Cost {
  const tariff = clipTariff(model);
  const used = geminiUsed(usage);
  return tariff && used ? { micros: tokenMicros(used.input, tariff.input) + tokenMicros(used.output, tariff.video), used: { inputTokens: used.input, outputTokens: used.output } } : null;
}
export function watchCost(model: string, usage: unknown): Cost {
  const tariff = watchTariff(model);
  const used = geminiUsed(usage);
  return tariff && used ? { micros: tokenMicros(used.input, tariff.input) + tokenMicros(used.output, tariff.output), used: { inputTokens: used.input, outputTokens: used.output } } : null;
}

/**
 * Whether an error answer proves nothing was billed. The provider turned the request away before starting on it: it was
 * malformed, not allowed, over a rate limit, or the service said it had no room. Any other failure may have been billed.
 */
export const turnedAway = (status: number): boolean => (status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 499) || status === 503 || status === 529;
