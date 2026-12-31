/**
 * The most one request to a paid AI provider can cost, worked out from the exact bytes about to be sent. Pure.
 *
 * Nothing here is an estimate. Each part is a limit the provider itself enforces, or a count that can't be too small:
 *  - words: a token is never less than one byte of text, so the request's own length in bytes is a ceiling on its tokens;
 *  - pictures: each counts as at most the published maximum for the model, however large the file is;
 *  - a PDF: the provider's own count of this request with a margin (paid.ts asks for it, free), or else the whole context;
 *  - answers: `max_tokens`, which includes thinking, and which the provider enforces;
 *  - Anthropic's own fallback for a refused request bills again on another model, so every model it may use is added.
 *
 * A request this file doesn't fully understand is refused, not guessed at: an unknown field could change the price. So is
 * anything with no limit the provider enforces, such as a search billed for every post it reads.
 *
 * Work that searches is taken at its worst: every round it is allowed, each with the model's whole context. That is far more
 * than a real one costs, and the difference comes back as soon as the provider says what it used.
 */
import { clipTariff, isFresh, pictureTariff, TARIFF_VERSION, tariffFor, tokenMicros, unitTariff, watchTariff, WEB_SEARCH, type TokenRates, type TokenTariff } from "./tariffs";

export type BoundUnits = { inputTokens?: number; outputTokens?: number; seconds?: number; characters?: number };
export type Bound = { ok: true; provider: string; model: string; micros: number; tariff: string; units: BoundUnits } | { ok: false; provider: string; model: string; code: BlockedCode; why: string };
export type BlockedCode = "unknown_model" | "stale_rate" | "missing_rate" | "no_output_limit" | "unbounded_tool" | "unknown_option" | "unreadable_request" | "unbounded_input" | "too_large";

export const BLOCKED_WORDS: Record<BlockedCode, string> = {
  unknown_model: "No price is on record for this model.",
  stale_rate: "The price on record for this model is too old to authorize from.",
  missing_rate: "No price is on record for this work.",
  no_output_limit: "The request has no limit on its answer.",
  unbounded_tool: "The provider sets no limit on what this tool can cost.",
  unknown_option: "The request has an option whose price isn't known.",
  unreadable_request: "The request couldn't be read, so its cost couldn't be limited.",
  unbounded_input: "The size of what is sent couldn't be limited.",
  too_large: "The request is longer than the price on record covers.",
};

const no = (provider: string, model: string, code: BlockedCode, detail = ""): Bound => ({ ok: false, provider, model: model.slice(0, 100), code, why: detail ? `${BLOCKED_WORDS[code]} (${detail})` : BLOCKED_WORDS[code] });

const bytesOf = (text: string): number => new TextEncoder().encode(text).length;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** What the provider adds to a request with tools, or with an answer format. Published at 286 to 474 tokens; taken as more. */
const TOOL_OVERHEAD = 1_000;
const FORMAT_OVERHEAD = 1_000;
const REQUEST_OVERHEAD = 200;
/** The provider calls its own count an estimate that "might differ by a small amount", so it is raised by this before it is used. */
export const COUNT_MARGIN = 1.1;
export const COUNT_EXTRA = 1_000;

type Contents = { textBytes: number; pictures: number; documents: number; cached: "none" | "5m" | "1h"; linked: boolean; unknown: string | null };

const BLOCKS = new Set(["server_tool_use", "web_search_tool_result", "text", "image", "document", "tool_use", "tool_result", "thinking", "redacted_thinking", "fallback", "image_url", "file"]);

/** Walks a conversation once: how much is words, how many pictures and PDFs, and whether any of it is written to the cache. */
function contentsOf(value: unknown): Contents {
  const found: Contents = { textBytes: 0, pictures: 0, documents: 0, cached: "none", linked: false, unknown: null };
  const seeCache = (row: Record<string, unknown>) => {
    if (!isRecord(row.cache_control)) return;
    found.cached = row.cache_control.ttl === "1h" || found.cached === "1h" ? "1h" : "5m";
  };
  const media = (row: Record<string, unknown>): { data: string; type: string } | null => {
    const source = isRecord(row.source) ? row.source : null;
    if (source?.type === "base64" && typeof source.data === "string") return { data: source.data, type: String(source.media_type ?? "") };
    if (source && (source.type === "url" || source.type === "file")) found.linked = true;
    const url = isRecord(row.image_url) ? row.image_url.url : isRecord(row.file) ? row.file.file_data : null;
    if (typeof url === "string") {
      const match = /^data:([^;,]+);base64,/.exec(url);
      if (match) return { data: url, type: match[1]! };
      found.linked = true;
    }
    return null;
  };
  const visit = (node: unknown, asBlock: boolean): void => {
    if (typeof node === "string") {
      found.textBytes += bytesOf(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, asBlock);
      return;
    }
    if (!isRecord(node)) {
      found.textBytes += 8;
      return;
    }
    seeCache(node);
    const type = typeof node.type === "string" ? node.type : null;
    if (asBlock && type !== null && !BLOCKS.has(type)) found.unknown ??= type;
    if (asBlock && (type === "image" || type === "image_url" || type === "document" || type === "file")) {
      const file = media(node);
      if (type === "image" || type === "image_url") found.pictures += 1;
      else if (file || !isRecord(node.source) || node.source.type !== "text") found.documents += 1;
      // Everything about the file except its bytes is still words the model reads.
      const rest = JSON.stringify(node, (_key, item: unknown) => (file && item === file.data ? "" : item));
      found.textBytes += bytesOf(rest ?? "");
      return;
    }
    if (asBlock && type === "tool_result") {
      visit(node.content ?? "", true);
      found.textBytes += bytesOf(JSON.stringify({ ...node, content: "" }));
      return;
    }
    found.textBytes += bytesOf(JSON.stringify(node));
  };
  if (Array.isArray(value)) {
    for (const message of value) {
      if (isRecord(message)) {
        seeCache(message);
        visit(message.content ?? "", true);
        found.textBytes += bytesOf(JSON.stringify({ ...message, content: "" }));
      } else visit(message, false);
    }
  } else visit(value ?? "", false);
  return found;
}

const wider = (a: Contents["cached"], b: Contents["cached"]): Contents["cached"] => (a === "1h" || b === "1h" ? "1h" : a === "5m" || b === "5m" ? "5m" : "none");

function ratesAt(tariff: TokenTariff, inputTokens: number): TokenRates {
  return tariff.long && inputTokens > tariff.long.above ? tariff.long : tariff;
}

/** What one pass of a model can bill at most: its input at the dearest way that input can be billed, and its whole answer. */
export function passMicros(tariff: TokenTariff, inputTokens: number, outputTokens: number, cached: Contents["cached"]): number {
  const r = ratesAt(tariff, inputTokens);
  const input = cached === "1h" ? Math.max(r.input, r.cacheWrite1h) : cached === "5m" ? Math.max(r.input, r.cacheWrite5m) : r.input;
  return tokenMicros(inputTokens, input) + tokenMicros(outputTokens, r.output);
}

const MESSAGE_FIELDS = new Set(["model", "max_tokens", "messages", "system", "tools", "tool_choice", "output_config", "fallbacks", "stream", "stop_sequences", "metadata", "thinking", "cache_control", "provider", "betas", "temperature", "top_p", "top_k"]);

/**
 * A request in Anthropic's Messages shape, to Anthropic or to OpenRouter's copy of that endpoint. `countedTokens` is the
 * provider's own count of this exact request, when it was asked for.
 */
export function boundMessages(provider: "anthropic" | "openrouter", body: unknown, now: number, countedTokens: number | null = null): Bound {
  if (!isRecord(body)) return no(provider, "unknown", "unreadable_request");
  const model = typeof body.model === "string" ? body.model : "unknown";
  const tariff = tariffFor(provider, model);
  if (!tariff) return no(provider, model, "unknown_model");
  if (!isFresh(tariff.verifiedOn, now)) return no(provider, model, "stale_rate", tariff.verifiedOn);
  for (const field of Object.keys(body)) if (!MESSAGE_FIELDS.has(field)) return no(provider, model, "unknown_option", field);
  const maxTokens = body.max_tokens;
  if (typeof maxTokens !== "number" || !Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > tariff.maxOutputTokens) return no(provider, model, "no_output_limit");
  const tools = Array.isArray(body.tools) ? body.tools : [];
  let atProvider = 0;
  let searches = 0;
  for (const tool of tools) {
    const type = isRecord(tool) ? tool.type : null;
    if (type === undefined || type === "custom" || type === "function") continue;
    if (type === "web_search_20260209" && provider === "anthropic" && isFresh(WEB_SEARCH.verifiedOn, now) && isRecord(tool)) {
      const uses = tool.max_uses;
      if (typeof uses !== "number" || !Number.isSafeInteger(uses) || uses < 1 || uses > 10) return no(provider, model, "unbounded_tool", "max_uses");
      searches += uses;
      continue;
    }
    // A tool with a type of its own runs at the provider. What it reads, and how often it goes round, have no limit the
    // provider publishes, so it needs a price for the most one whole request can cost.
    const whole = unitTariff(`${provider}:${String(type)}:request`);
    if (!whole || !isFresh(whole.verifiedOn, now)) return no(provider, model, "unbounded_tool", String(type));
    atProvider += whole.microsPerUnit;
  }
  const parts = [contentsOf(body.messages), contentsOf(isRecord(body.system) || typeof body.system === "string" ? body.system : { system: body.system ?? "" }), contentsOf({ tools })];
  // A cache mark inside the system prompt or a tool is found in its text as well as by its place.
  const marks = JSON.stringify([body.system ?? null, tools, body.cache_control ?? null]);
  let cached: Contents["cached"] = marks.includes('"cache_control"') || isRecord(body.cache_control) ? (/"ttl":\s*"1h"/.test(marks) ? "1h" : "5m") : "none";
  for (const part of parts) cached = wider(cached, part.cached);
  const strange = parts.find((part) => part.unknown)?.unknown;
  if (strange) return no(provider, model, "unknown_option", strange);
  const pictures = parts.reduce((sum, part) => sum + part.pictures, 0);
  const documents = parts.reduce((sum, part) => sum + part.documents, 0);
  if (pictures && tariff.imageTokens === null) return no(provider, model, "unbounded_input", "pictures");
  if (documents && !tariff.documents) return no(provider, model, "unbounded_input", "documents");
  const words = parts.reduce((sum, part) => sum + part.textBytes, 0) + bytesOf(JSON.stringify([body.output_config ?? null, body.tool_choice ?? null])) + REQUEST_OVERHEAD + (tools.length ? TOOL_OVERHEAD : 0) + (isRecord(body.output_config) && body.output_config.format ? FORMAT_OVERHEAD : 0);
  // A PDF's pages are pictures and words that can't be counted from outside, so on its own it is taken as the whole context.
  const own = documents ? tariff.contextTokens : words + pictures * (tariff.imageTokens ?? 0);
  if (tariff.refuseAbove !== undefined && own > tariff.refuseAbove) return no(provider, model, "too_large");
  const counted = countedTokens !== null && Number.isSafeInteger(countedTokens) && countedTokens > 0 ? Math.ceil(countedTokens * COUNT_MARGIN) + COUNT_EXTRA : Infinity;
  const inputTokens = Math.min(own, counted, tariff.contextTokens);
  // Each round reads everything found so far, up to the context, and may be written to the provider's own cache.
  if (searches && body.fallbacks !== undefined) return no(provider, model, "unbounded_tool", "fallbacks with a search");
  let micros = searches ? WEB_SEARCH.rounds * passMicros(tariff, tariff.contextTokens, maxTokens, "5m") + searches * WEB_SEARCH.micros : passMicros(tariff, inputTokens, maxTokens, cached) + atProvider;
  let billedOutput = maxTokens;
  if (body.fallbacks !== undefined) {
    if (provider !== "anthropic") return no(provider, model, "unknown_option", "fallbacks");
    for (const id of tariff.fallbacks) {
      const second = tariffFor("anthropic", id);
      if (!second || !isFresh(second.verifiedOn, now)) return no(provider, id, second ? "stale_rate" : "unknown_model");
      micros += passMicros(second, inputTokens, maxTokens, cached);
      billedOutput += maxTokens;
    }
  }
  return { ok: true, provider, model, micros, tariff: TARIFF_VERSION, units: { inputTokens, outputTokens: billedOutput } };
}

const COMPLETION_FIELDS = new Set(["model", "messages", "tools", "tool_choice", "max_tokens", "max_completion_tokens", "provider", "stream", "temperature", "plugins"]);

/** A request in the chat-completions shape (OpenRouter). */
export function boundCompletion(body: unknown, now: number): Bound {
  if (!isRecord(body)) return no("openrouter", "unknown", "unreadable_request");
  const model = typeof body.model === "string" ? body.model : "unknown";
  const tariff = tariffFor("openrouter", model);
  if (!tariff) return no("openrouter", model, "unknown_model");
  if (!isFresh(tariff.verifiedOn, now)) return no("openrouter", model, "stale_rate", tariff.verifiedOn);
  for (const field of Object.keys(body)) if (!COMPLETION_FIELDS.has(field)) return no("openrouter", model, "unknown_option", field);
  // OpenRouter's own add-ons (web search, file reading) bill apart from the model.
  if (body.plugins !== undefined) return no("openrouter", model, "unbounded_tool", "plugins");
  const maxTokens = body.max_completion_tokens ?? body.max_tokens;
  if (typeof maxTokens !== "number" || !Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > tariff.maxOutputTokens) return no("openrouter", model, "no_output_limit");
  const messages = contentsOf(body.messages);
  if (messages.unknown) return no("openrouter", model, "unknown_option", messages.unknown);
  if (messages.pictures && tariff.imageTokens === null) return no("openrouter", model, "unbounded_input", "pictures");
  if (messages.documents && !tariff.documents) return no("openrouter", model, "unbounded_input", "documents");
  const tools = Array.isArray(body.tools) ? body.tools : [];
  const words = messages.textBytes + bytesOf(JSON.stringify(tools)) + REQUEST_OVERHEAD + (tools.length ? TOOL_OVERHEAD : 0);
  const own = messages.documents ? tariff.contextTokens : words + messages.pictures * (tariff.imageTokens ?? 0);
  if (tariff.refuseAbove !== undefined && own > tariff.refuseAbove) return no("openrouter", model, "too_large");
  const inputTokens = Math.min(own, tariff.contextTokens);
  return { ok: true, provider: "openrouter", model, micros: passMicros(tariff, inputTokens, maxTokens, messages.cached), tariff: TARIFF_VERSION, units: { inputTokens, outputTokens: maxTokens } };
}

/** Whether the request holds a PDF, whose size only the provider can count. */
export function hasDocument(body: unknown): boolean {
  return isRecord(body) && contentsOf(body.messages).documents > 0;
}

export function boundEmbedding(model: string, texts: readonly string[], now: number): Bound {
  const tariff = tariffFor("openai", model);
  if (!tariff) return no("openai", model, "unknown_model");
  if (!isFresh(tariff.verifiedOn, now)) return no("openai", model, "stale_rate", tariff.verifiedOn);
  const inputTokens = Math.min(texts.reduce((sum, text) => sum + bytesOf(text) + 8, 0), tariff.contextTokens);
  return { ok: true, provider: "openai", model, micros: tokenMicros(inputTokens, tariff.input), tariff: TARIFF_VERSION, units: { inputTokens, outputTokens: 0 } };
}

/** Work priced by the second or the character, where the amount is measured here before it is sent. */
export function boundUnits(id: string, amount: number, now: number): Bound {
  const [provider = "unknown", model = "unknown"] = id.split(":");
  const tariff = unitTariff(id);
  if (!tariff) return no(provider, model, "missing_rate");
  if (!isFresh(tariff.verifiedOn, now)) return no(provider, model, "stale_rate", tariff.verifiedOn);
  if (!Number.isFinite(amount) || amount < 0) return no(provider, model, "unbounded_input");
  const whole = Math.ceil(amount);
  return { ok: true, provider, model, micros: whole * tariff.microsPerUnit, tariff: TARIFF_VERSION, units: id.endsWith(":character") ? { characters: whole } : { seconds: whole } };
}

const priced = (provider: string, model: string, micros: number, units: BoundUnits): Bound => ({ ok: true, provider, model, micros, tariff: TARIFF_VERSION, units });

/**
 * A picture given to be changed counts one token for each 32-pixel square (measured December 31, 2026: 1,024 for a 1024 × 1024
 * picture), and OpenAI refuses one over 30,000 squares.
 */
const PICTURE_INPUT_TOKENS = 30_000;
/** One picture made or changed, at the most its size can be whatever its quality. */
export function boundPicture(model: string, input: { prompt: string; size: string; n: number; sources: number }, now: number): Bound {
  const tariff = pictureTariff(model);
  if (!tariff) return no("openai", model, "missing_rate");
  if (!isFresh(tariff.verifiedOn, now)) return no("openai", model, "stale_rate", tariff.verifiedOn);
  const each = tariff.outputTokens[input.size];
  if (each === undefined || !Number.isSafeInteger(input.n) || input.n < 1 || input.n > 10 || !Number.isSafeInteger(input.sources) || input.sources < 0) return no("openai", model, "unbounded_input", "size");
  const text = bytesOf(input.prompt) + REQUEST_OVERHEAD;
  const pictures = input.sources * PICTURE_INPUT_TOKENS;
  return priced("openai", model, tokenMicros(text, tariff.text) + tokenMicros(pictures, tariff.imageInput) + tokenMicros(each * input.n, tariff.output), { inputTokens: text + pictures, outputTokens: each * input.n });
}

/** The most one of our source pictures counts as for Gemini, at any resolution setting. */
const GEMINI_PICTURE_TOKENS = 2_240;
/** One clip: its seconds, which the request fixes, and all the words the model could write or think besides. */
export function boundClip(model: string, input: { prompt: string; seconds: number; resolution: string; sources: number }, now: number): Bound {
  const tariff = clipTariff(model);
  if (!tariff) return no("google", model, "missing_rate");
  if (!isFresh(tariff.verifiedOn, now)) return no("google", model, "stale_rate", tariff.verifiedOn);
  const perSecond = tariff.tokensPerSecond[input.resolution];
  if (perSecond === undefined || !Number.isFinite(input.seconds) || input.seconds <= 0 || input.seconds > tariff.maxSeconds) return no("google", model, "unbounded_input", "length");
  const text = bytesOf(input.prompt) + REQUEST_OVERHEAD + input.sources * GEMINI_PICTURE_TOKENS;
  const video = perSecond * Math.ceil(input.seconds);
  return priced("google", model, tokenMicros(text, tariff.input) + tokenMicros(video, tariff.video) + tokenMicros(tariff.maxOutputTokens, tariff.textOutput), { inputTokens: text, outputTokens: video + tariff.maxOutputTokens, seconds: Math.ceil(input.seconds) });
}

/** Watching one video: the most the model takes in, and its longest answer with as much thinking again. */
export function boundWatch(model: string, now: number): Bound {
  const tariff = watchTariff(model);
  if (!tariff) return no("google", model, "missing_rate");
  if (!isFresh(tariff.verifiedOn, now)) return no("google", model, "stale_rate", tariff.verifiedOn);
  return priced("google", model, tokenMicros(tariff.contextTokens, tariff.input) + tokenMicros(2 * tariff.maxOutputTokens, tariff.output), { inputTokens: tariff.contextTokens, outputTokens: 2 * tariff.maxOutputTokens });
}

/** Work the provider itself priced for this exact request just before it is sent. `micros` is its answer, never ours. */
export function boundQuoted(provider: string, model: string, micros: number | null | undefined, config: string): Bound {
  if (typeof micros !== "number" || !Number.isSafeInteger(micros) || micros <= 0) return no(provider, model, "missing_rate");
  return { ok: true, provider, model, micros, tariff: config, units: {} };
}

/** Work with no price, or no limit the provider enforces. It stays off until it has both. */
export const unavailable = (provider: string, model: string, code: BlockedCode, detail: string): Bound => no(provider, model, code, detail);
