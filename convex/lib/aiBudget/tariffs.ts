/**
 * What a paid AI provider charges, in whole millionths of a dollar, for the one job of working out the MOST a call can cost
 * before it is sent (bounds.ts) and what it did cost afterwards (settle.ts). docs/economics/11-ai-ceiling.md.
 *
 * lib/ai/registry.ts keeps the estimates staff see. This file is stricter, because money is authorized from it:
 *  - a row says when and where its price was read, and stops being usable once it is older than TARIFF_VALID_DAYS;
 *  - a model that isn't here has no price, so it is refused. A missing price is never zero and never guessed;
 *  - a new reading is a new TARIFF_VERSION. Attempts keep the version they were authorized under.
 */
export const TARIFF_VERSION = "tariff-2026-12-31";
/** A price not read again within this many days is stale, and work that needs it is refused. */
export const TARIFF_VALID_DAYS = 120;
/** Staff are told this many days before a price goes stale, so nothing stops by surprise. */
export const TARIFF_WARN_DAYS = 30;

const DAY = 86_400_000;

/** Millionths of a dollar per million tokens: $2.00 per MTok is 2,000,000. */
export type TokenRates = { input: number; cacheWrite5m: number; cacheWrite1h: number; cacheRead: number; output: number };

export type TokenTariff = TokenRates & {
  provider: "anthropic" | "openrouter" | "openai";
  model: string;
  /** The most the provider accepts as input. A request over it is refused, so input can never bill above it. */
  contextTokens: number;
  maxOutputTokens: number;
  /** Prices for the whole request once its prompt is over `above` tokens. */
  long?: TokenRates & { above: number };
  /** The most one picture can count as. Null: not published for this model, so a picture can't be sent to it. */
  imageTokens: number | null;
  /** Whether a PDF can be sent. Its size in tokens is asked of the provider, or taken as the whole context. */
  documents: boolean;
  /** Models the provider itself may run as well, when a request asks for its server-side fallback. Each bills on its own. */
  fallbacks: readonly string[];
  verifiedOn: string;
  source: string;
};

const usd = (perMTok: number) => Math.round(perMTok * 1_000_000);
const rates = (input: number, cacheWrite5m: number, cacheWrite1h: number, cacheRead: number, output: number): TokenRates => ({ input: usd(input), cacheWrite5m: usd(cacheWrite5m), cacheWrite1h: usd(cacheWrite1h), cacheRead: usd(cacheRead), output: usd(output) });

const ANTHROPIC = { verifiedOn: "2026-12-30", source: "platform.claude.com/docs/en/about-claude/pricing, build-with-claude/vision, refusals-and-fallback/reference/fallback-models" } as const;
const claude = (model: string, r: TokenRates, fallbacks: readonly string[] = [], long?: TokenTariff["long"]): TokenTariff => ({ provider: "anthropic", model, ...r, contextTokens: 1_000_000, maxOutputTokens: 128_000, imageTokens: 4_784, documents: true, fallbacks, ...(long ? { long } : {}), ...ANTHROPIC });

const SONNET_5_5 = claude("claude-sonnet-5-5", rates(2, 2.5, 4, 0.1, 10), ["claude-sonnet-5"]);
const HAIKU_5_5 = claude("claude-haiku-5-5", rates(0.1, 0.125, 0.2, 0.01, 0.5), [], { above: 100_000, ...rates(0.5, 0.625, 1, 0.05, 2.5) });
const OPUS_5_5 = claude("claude-opus-5-5", rates(4, 5, 8, 0.2, 20), ["claude-opus-5", "claude-opus-4-8"]);

/**
 * OpenRouter. Every request carries `provider.max_price` at these prices (bounds.ts), so OpenRouter refuses to route it to a
 * dearer host. The fee it charges for buying credit is added to each price, so it is inside what is authorized. That fee
 * is 5.5% by card, with a $0.80 minimum: credit has to be bought $15 or more at a time for this to hold.
 */
const OPENROUTER_FEE = 1.055;
const OPENROUTER = { verifiedOn: "2026-12-31", source: "openrouter.ai/api/v1/models and openrouter.ai/docs/faq (credit fee)" } as const;
const withFee = (r: TokenRates): TokenRates => ({ input: Math.ceil(r.input * OPENROUTER_FEE), cacheWrite5m: Math.ceil(r.cacheWrite5m * OPENROUTER_FEE), cacheWrite1h: Math.ceil(r.cacheWrite1h * OPENROUTER_FEE), cacheRead: Math.ceil(r.cacheRead * OPENROUTER_FEE), output: Math.ceil(r.output * OPENROUTER_FEE) });
const routed = (model: string, base: TokenTariff): TokenTariff => ({ ...base, ...withFee(base), provider: "openrouter", model, fallbacks: [], ...(base.long ? { long: { above: base.long.above, ...withFee(base.long) } } : {}), ...OPENROUTER });
const words = (input: number, output: number): TokenRates => rates(input, input * 1.25, input * 2, input, output);
/** Another maker's model through OpenRouter: words only. What a picture or a PDF counts as there isn't published, so neither is sent. */
const other = (model: string, contextTokens: number, input: number, output: number, long?: { above: number; input: number; output: number }): TokenTariff => ({
  provider: "openrouter", model, ...withFee(words(input, output)), ...(long ? { long: { above: long.above, ...withFee(words(long.input, long.output)) } } : {}), contextTokens, maxOutputTokens: 128_000, imageTokens: null, documents: false, fallbacks: [], ...OPENROUTER,
});

export const TOKEN_TARIFFS: readonly TokenTariff[] = [
  SONNET_5_5,
  HAIKU_5_5,
  OPUS_5_5,
  // Reached only as Anthropic's own fallback for a refused request.
  claude("claude-sonnet-5", rates(2, 2.5, 4, 0.2, 10)),
  claude("claude-opus-5", rates(5, 6.25, 10, 0.5, 25)),
  claude("claude-opus-4-8", rates(5, 6.25, 10, 0.5, 25)),
  routed("anthropic/claude-sonnet-5.5", SONNET_5_5),
  routed("anthropic/claude-haiku-5.5", HAIKU_5_5),
  routed("anthropic/claude-opus-5.5", OPUS_5_5),
  // Twice the price for the whole request past 272,000 tokens.
  other("openai/gpt-6.1-sol", 1_050_000, 2, 10, { above: 272_000, input: 4, output: 15 }),
  // Google doubles this model on January 1, 2027, and OpenRouter follows Google. The dearer price is used from the start.
  other("google/gemini-3.8-flash", 1_048_576, 1.65, 8.25),
  // The price past 200,000 tokens, which is twice the ordinary one, is used for every request.
  other("x-ai/grok-4.7", 500_000, 4, 12),
  other("deepseek/deepseek-v4.1-flash", 1_048_576, 0.14, 0.42),
  other("moonshotai/kimi-k3.1-pro", 1_048_576, 0.3, 8.4023),
  { provider: "openai", model: "text-embedding-3-small", ...rates(0.02, 0.02, 0.02, 0.02, 0), contextTokens: 300_000, maxOutputTokens: 0, imageTokens: null, documents: false, fallbacks: [], verifiedOn: "2026-12-31", source: "developers.openai.com/api/docs/pricing (was lib/ai/registry.ts); 300,000 tokens is the API's limit for one request" },
];

/**
 * Work priced by something other than tokens, named "provider:model:unit". What isn't listed has no price, so it is off.
 * Grok's own search is one: asked on December 31, 2026 for four turns of one search each, it made seven, so nothing it is given
 * limits what a request costs. Lookups go through Claude's search instead (convex/lib/services/webResearch.ts).
 */
export type UnitTariff = { id: string; provider: string; microsPerUnit: number; unit: string; verifiedOn: string; source: string };
export const UNIT_TARIFFS: readonly UnitTariff[] = [
  // $0.20 an hour is 55.6 millionths a second; rounded up.
  { id: "elevenlabs:scribe_v3:second", provider: "elevenlabs", microsPerUnit: 56, unit: "second of audio", verifiedOn: "2026-12-31", source: "elevenlabs.io/pricing/api: $0.20 an hour" },
  { id: "elevenlabs:eleven_v4:character", provider: "elevenlabs", microsPerUnit: 80, unit: "character", verifiedOn: "2026-12-31", source: "elevenlabs.io/pricing/api: $0.08 for 1,000 characters" },
  { id: "higgsfield:kling-video/v4.5-preview/image-to-video:second", provider: "higgsfield", microsPerUnit: 197_000, unit: "second of 1080p video", verifiedOn: "2026-12-28", source: "docs.higgsfield.ai, Kling 4.5 Preview" },
];

/**
 * Pictures, video and searches: priced by tokens, with a most for one request worked out from what the provider publishes
 * (bounds.ts). Micros per million tokens. A model that isn't here stays off.
 */
const read = "2026-12-31";
export type PictureTariff = { model: string; text: number; imageInput: number; output: number; /** The most output one picture can be, at the highest quality there is, by size. */ outputTokens: Record<string, number>; verifiedOn: string; source: string };
const PICTURE = { text: usd(5), imageInput: usd(8), output: usd(30), outputTokens: { "1024x1024": 7_024, "1536x1024": 5_488, "1024x1536": 5_488 }, verifiedOn: read, source: "developers.openai.com/api/docs/guides/image-generation#calculating-costs, quality max" } as const;
export const PICTURE_TARIFFS: readonly PictureTariff[] = [{ model: "gpt-image-2.6-sunburst", ...PICTURE }, { model: "gpt-image-2.6-flare", ...PICTURE }];

export type ClipTariff = { model: string; input: number; textOutput: number; video: number; tokensPerSecond: Record<string, number>; maxSeconds: number; maxOutputTokens: number; verifiedOn: string; source: string };
export const CLIP_TARIFFS: readonly ClipTariff[] = [{ model: "gemini-omni-1.2-flash", input: usd(1.5), textOutput: usd(9), video: usd(12), tokensPerSecond: { "720p": 5_792, "1080p": 8_688 }, maxSeconds: 15, maxOutputTokens: 65_536, verifiedOn: read, source: "ai.google.dev/gemini-api/docs/pricing#gemini-omni-1.2-flash" }];

/** Watching a video. Google doubled this price on January 1, 2027; the later price is used throughout. */
export type WatchTariff = { model: string; input: number; output: number; contextTokens: number; maxOutputTokens: number; verifiedOn: string; source: string };
export const WATCH_TARIFFS: readonly WatchTariff[] = [{ model: "gemini-3.8-flash", input: usd(1.5), output: usd(7.5), contextTokens: 1_048_576, maxOutputTokens: 65_536, verifiedOn: read, source: "ai.google.dev/gemini-api/docs/pricing#gemini-3.8-flash, price from January 1, 2027" }];

/** Claude's web search: $10 for 1,000, and how often one request may go round before it stops and hands back. */
export const WEB_SEARCH = { micros: 10_000, rounds: 10, verifiedOn: read, source: "platform.claude.com web-search-tool and handling-stop-reasons (10 iterations for each request)" } as const;

const pick = <T extends { model: string }>(rows: readonly T[]) => (model: string): T | null => rows.find((row) => row.model === model) ?? null;
export const pictureTariff = pick(PICTURE_TARIFFS);
export const clipTariff = pick(CLIP_TARIFFS);
export const watchTariff = pick(WATCH_TARIFFS);

/** Every price here that isn't in the two lists above, by name, for the staff page and the alerts. */
export const OTHER_TARIFFS: readonly { id: string; verifiedOn: string; source: string }[] = [
  ...PICTURE_TARIFFS.map((row) => ({ id: `openai:${row.model}`, verifiedOn: row.verifiedOn, source: row.source })),
  ...CLIP_TARIFFS.map((row) => ({ id: `google:${row.model}`, verifiedOn: row.verifiedOn, source: row.source })),
  ...WATCH_TARIFFS.map((row) => ({ id: `google:${row.model}`, verifiedOn: row.verifiedOn, source: row.source })),
  { id: "anthropic:web_search", verifiedOn: WEB_SEARCH.verifiedOn, source: WEB_SEARCH.source },
];

export function tariffFor(provider: string, model: string): TokenTariff | null {
  return TOKEN_TARIFFS.find((row) => row.provider === provider && row.model === model) ?? null;
}
const forTests = new Map<string, UnitTariff>();
/** Tests of work that is off here give it a made-up price first. Nothing outside a test calls this, and no Convex function exposes it. */
export function setUnitTariffForTests(id: string, microsPerUnit: number | null): void {
  if (microsPerUnit === null) forTests.delete(id);
  else forTests.set(id, { id, provider: id.split(":")[0]!, microsPerUnit, unit: "test unit", verifiedOn: new Date().toISOString().slice(0, 10), source: "A test." });
}
export function unitTariff(id: string): UnitTariff | null {
  return forTests.get(id) ?? UNIT_TARIFFS.find((row) => row.id === id) ?? null;
}

const listed = (micros: number) => Number((micros / OPENROUTER_FEE / 1_000_000).toFixed(4));
/** The dearest host OpenRouter may send a request to, in dollars per million tokens, the way it asks for it. Null: the model has no price here. */
export function openRouterMaxPrice(model: string): { prompt: number; completion: number } | null {
  const row = TOKEN_TARIFFS.find((one) => one.provider === "openrouter" && one.model === model);
  return row ? { prompt: listed(row.input), completion: listed(row.output) } : null;
}

export const staleAt = (verifiedOn: string): number => Date.parse(`${verifiedOn}T00:00:00Z`) + TARIFF_VALID_DAYS * DAY;
/** Whether a price read on this day may still be used. A day that can't be read is never fresh. */
export const isFresh = (verifiedOn: string, now: number): boolean => now < staleAt(verifiedOn);

/** Prices that go stale soon, for the staff alert. */
export function expiringTariffs(now: number): { id: string; staleAt: number }[] {
  return [...TOKEN_TARIFFS.map((row) => ({ id: `${row.provider}:${row.model}`, staleAt: staleAt(row.verifiedOn) })), ...UNIT_TARIFFS.map((row) => ({ id: row.id, staleAt: staleAt(row.verifiedOn) })), ...OTHER_TARIFFS.map((row) => ({ id: row.id, staleAt: staleAt(row.verifiedOn) }))].filter((row) => row.staleAt - now < TARIFF_WARN_DAYS * DAY);
}

/** Tokens at a price, rounded up to a whole millionth. Null for a count that isn't a safe whole number. */
export function tokenMicros(tokens: number, microsPerMTok: number): number {
  if (!Number.isSafeInteger(tokens) || tokens < 0 || !Number.isSafeInteger(microsPerMTok) || microsPerMTok < 0) throw new Error("An AI cost needs whole, non-negative numbers.");
  const micros = (BigInt(tokens) * BigInt(microsPerMTok) + BigInt(999_999)) / BigInt(1_000_000);
  return Number(micros);
}
