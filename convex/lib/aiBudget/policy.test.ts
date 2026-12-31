import { describe, expect, it } from "vitest";

import { boundClip, boundCompletion, boundEmbedding, boundMessages, boundPicture, boundQuoted, boundUnits, boundWatch } from "./bounds";
import { admit, deniedWords, discretionaryAllowance, effectiveLimit, exposureOf, forecastExhaustion, HARD_LIMIT_MICROS, liableMonths, monthOf, OPERATING_LIMIT_MICROS, PLATFORM_LIMITS_MICROS, resumesOn, rollingSettled, stageOf, type DenyReason } from "./policy";
import { clipCost, completionCost, messagesCost, pictureCost, turnedAway, watchCost } from "./settle";
import { expiringTariffs, isFresh, openRouterMaxPrice, OTHER_TARIFFS, staleAt, TARIFF_VALID_DAYS, TOKEN_TARIFFS, tokenMicros, UNIT_TARIFFS } from "./tariffs";

const NOW = Date.UTC(2026, 11, 30, 12);
const DAY = 86_400_000;
const zero = { settledMicros: 0, openMicros: 0, unresolvedMicros: 0, adjustmentMicros: 0 };

describe("the ceiling itself", () => {
  it("is $50, with work stopping at $45, and nothing given to it raises either", () => {
    expect(HARD_LIMIT_MICROS).toBe(50_000_000);
    expect(OPERATING_LIMIT_MICROS).toBe(45_000_000);
    expect(effectiveLimit([])).toBe(45_000_000);
    expect(effectiveLimit([60_000_000, 1e15, null, undefined])).toBe(45_000_000);
    expect(effectiveLimit([20_000_000, 30_000_000])).toBe(20_000_000);
  });
  it("takes a limit that isn't a whole positive number as no room at all", () => {
    for (const bad of [NaN, Infinity, -1, 1.5, 0]) expect(effectiveLimit([bad])).toBe(0);
  });
  it("keeps every one of Selestial's own budgets under it too", () => {
    for (const micros of Object.values(PLATFORM_LIMITS_MICROS)) expect(effectiveLimit([micros])).toBeLessThanOrEqual(HARD_LIMIT_MICROS);
  });
  it("admits exactly to the limit and not one millionth past it", () => {
    const exposure = { settledMicros: 30_000_000, openMicros: 5_000_000, unresolvedMicros: 4_000_000, adjustmentMicros: 1_000_000 };
    expect(exposureOf(exposure)).toBe(40_000_000);
    const ask = (chargeMicros: number) => admit({ exposure, chargeMicros, limit: 45_000_000, work: "customer", now: NOW });
    expect(ask(5_000_000)).toEqual({ ok: true });
    // 5,000,001 would fit if the open calls came back, so it is worth asking again.
    expect(ask(5_000_001)).toEqual({ ok: false, reason: "busy" });
    expect(ask(10_000_001)).toEqual({ ok: false, reason: "too_large" });
  });
  it("refuses one request that is too large however little has been used", () => {
    expect(admit({ exposure: { ...zero, settledMicros: 4_500_000 }, chargeMicros: 41_000_000, limit: 45_000_000, work: "customer", now: NOW })).toEqual({ ok: false, reason: "too_large" });
  });
  it("refuses an amount that isn't a whole number", () => {
    for (const bad of [NaN, -1, 0.5, Infinity]) expect(admit({ exposure: zero, chargeMicros: bad, limit: 45_000_000, work: "customer", now: NOW }).ok).toBe(false);
  });
});

describe("months", () => {
  it("belong to the calendar in UTC, and a call that may cross midnight is held in both", () => {
    const last = Date.UTC(2026, 11, 31, 23, 58);
    expect(monthOf(last)).toBe("2026-12");
    expect(monthOf(last + 3 * 60_000)).toBe("2027-01");
    expect(liableMonths(last, 10 * 60_000)).toEqual(["2026-12", "2027-01"]);
    expect(liableMonths(last - DAY, 10 * 60_000)).toEqual(["2026-12"]);
    expect(resumesOn(last)).toBe("January 1");
  });
  it("shows what a calendar month allows at a boundary, and what a 30-day limit would stop", () => {
    // $45 on December 31 and $45 on January 1 is $90 in two days on a calendar month. The optional 30-day limit counts both.
    const december = { "2026-12-01": 1_000_000, "2026-12-31": 45_000_000 };
    const january = { "2027-01-01": 0 };
    const at = Date.UTC(2027, 0, 1, 6);
    expect(rollingSettled([january, december], at)).toBe(45_000_000);
    expect(admit({ exposure: zero, chargeMicros: 1, limit: 45_000_000, work: "customer", now: at }).ok).toBe(true);
    expect(admit({ exposure: zero, chargeMicros: 1, limit: 45_000_000, work: "customer", now: at, rolling: rollingSettled([january, december], at) }).ok).toBe(false);
    // Thirty days later the last day of December has left the window.
    expect(rollingSettled([january, december], Date.UTC(2027, 0, 30, 6))).toBe(0);
  });
});

describe("pace", () => {
  it("names the stages", () => {
    expect([0, 22_499_999, 22_500_000, 31_500_000, 38_250_000, 42_750_000, 45_000_000].map((x) => stageOf(x, 45_000_000))).toEqual([0, 0, 5_000, 7_000, 8_500, 9_500, 9_500]);
  });
  it("keeps the last 15% for what people ask, all month long", () => {
    expect(discretionaryAllowance(45_000_000, Date.UTC(2026, 11, 1))).toBe(9_000_000);
    expect(discretionaryAllowance(45_000_000, Date.UTC(2026, 11, 31, 23, 59, 59))).toBeLessThanOrEqual(38_250_000);
    const exposure = { ...zero, settledMicros: 38_300_000 };
    expect(admit({ exposure, chargeMicros: 10_000, limit: 45_000_000, work: "discretionary", now: NOW })).toEqual({ ok: false, reason: "paced" });
    expect(admit({ exposure, chargeMicros: 10_000, limit: 45_000_000, work: "customer", now: NOW })).toEqual({ ok: true });
  });
  it("says when the room runs out at the pace so far, and nothing when it lasts", () => {
    const tenth = Date.UTC(2026, 11, 11);
    expect(forecastExhaustion(30_000_000, 30_000_000, 45_000_000, tenth)).toBe(Date.UTC(2026, 11, 16));
    expect(forecastExhaustion(10_000_000, 10_000_000, 45_000_000, tenth)).toBeNull();
    expect(forecastExhaustion(45_000_000, 45_000_000, 45_000_000, tenth)).toBe(tenth);
    expect(forecastExhaustion(5_000_000, 5_000_000, 45_000_000, Date.UTC(2026, 11, 1, 3))).toBeNull();
  });
});

describe("what a person is told", () => {
  const all: DenyReason[] = ["exhausted", "too_large", "busy", "paced", "stopped", "reconciling", "blocked", "duplicate", "unavailable"];
  it("never names money, a provider or a model, and never offers credits as a way round it", () => {
    for (const reason of all) {
      const words = deniedWords(reason, NOW);
      expect(words).not.toMatch(/\$|dollar|cost|margin|budget|ceiling|anthropic|openai|claude|model|buy|upgrade/i);
      expect(words.length).toBeGreaterThan(20);
    }
    expect(deniedWords("exhausted", NOW)).toContain("January 1");
    expect(deniedWords("exhausted", NOW)).toContain("More credits don't change this limit");
  });
});

describe("the most a request can cost", () => {
  const ask = (body: object, counted: number | null = null) => boundMessages("anthropic", { model: "claude-sonnet-5-5", max_tokens: 1_000, messages: [{ role: "user", content: "Hello" }], ...body }, NOW, counted);
  const micros = (body: object, counted: number | null = null) => {
    const bound = ask(body, counted);
    if (!bound.ok) throw new Error(bound.code);
    return bound.micros;
  };
  it("covers the whole answer and at least one token for every byte sent", () => {
    const words = "é".repeat(5_000); // two bytes each
    const bound = ask({ messages: [{ role: "user", content: words }] });
    expect(bound).toMatchObject({ ok: true, units: { outputTokens: 1_000 } });
    expect(bound.ok && bound.units.inputTokens!).toBeGreaterThanOrEqual(10_000);
    expect(micros({ messages: [{ role: "user", content: words }] })).toBeGreaterThanOrEqual(10_000 * 2 + 1_000 * 10);
  });
  it("prices the input at the cache's higher price when any of it may be written there", () => {
    const system = "x".repeat(100_000);
    const plain = micros({ system });
    expect(micros({ system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }] })).toBeGreaterThan(plain * 1.2);
    expect(micros({ system: [{ type: "text", text: system, cache_control: { type: "ephemeral", ttl: "1h" } }] })).toBeGreaterThan(plain * 1.8);
  });
  it("adds every model the provider may fall back to", () => {
    expect(micros({ fallbacks: "default" })).toBeGreaterThanOrEqual(2 * 10_000);
    const opus = boundMessages("anthropic", { model: "claude-opus-5-5", max_tokens: 1_000, messages: [], fallbacks: "default" }, NOW);
    expect(opus.ok && opus.micros).toBeGreaterThanOrEqual(20_000 + 25_000 + 25_000);
  });
  it("uses Haiku's higher prices once the prompt may pass 100,000 tokens", () => {
    const at = (bytes: number) => boundMessages("anthropic", { model: "claude-haiku-5-5", max_tokens: 1_000, messages: [{ role: "user", content: "x".repeat(bytes) }] }, NOW);
    const [short, long] = [at(50_000), at(120_000)];
    expect(short.ok && short.micros).toBeLessThan(6_000);
    expect(long.ok && long.micros).toBeGreaterThan(60_000);
  });
  it("counts a picture at the most the model allows, whatever its size", () => {
    const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(4_000_000) } };
    const bound = ask({ messages: [{ role: "user", content: [picture, picture, { type: "text", text: "Look" }] }] });
    expect(bound.ok && bound.units.inputTokens!).toBeGreaterThanOrEqual(2 * 4_784);
    expect(bound.ok && bound.units.inputTokens!).toBeLessThan(11_000);
  });
  it("takes a PDF as the whole context unless the provider has counted it, and then adds a margin", () => {
    const pdf = { messages: [{ role: "user", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0" } }] }] };
    expect(ask(pdf)).toMatchObject({ ok: true, units: { inputTokens: 1_000_000 } });
    expect(ask(pdf, 20_000)).toMatchObject({ ok: true, units: { inputTokens: 23_000 } });
    // A count that can't be right is not used.
    for (const bad of [0, -5, 1.5, NaN]) expect(ask(pdf, bad)).toMatchObject({ units: { inputTokens: 1_000_000 } });
  });
  it("counts a PDF or a picture inside a tool's result", () => {
    const inside = { messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0" } }] }] }] };
    expect(ask(inside)).toMatchObject({ ok: true, units: { inputTokens: 1_000_000 } });
  });
  it("refuses what it can't limit, and says which", () => {
    const code = (body: object) => {
      const bound = ask(body);
      return bound.ok ? "ok" : bound.code;
    };
    expect(code({ model: "claude-something-new" })).toBe("unknown_model");
    expect(code({ max_tokens: undefined })).toBe("no_output_limit");
    expect(code({ max_tokens: 200_000 })).toBe("no_output_limit");
    expect(code({ max_tokens: 10.5 })).toBe("no_output_limit");
    expect(code({ speed: "fast" })).toBe("unknown_option");
    expect(code({ inference_geo: "us" })).toBe("unknown_option");
    expect(code({ mcp_servers: [] })).toBe("unknown_option");
    expect(code({ messages: [{ role: "user", content: [{ type: "container_upload", file_id: "x" }] }] })).toBe("unknown_option");
    expect(code({ tools: [{ type: "code_execution_20260521", name: "code_execution" }] })).toBe("unbounded_tool");
    const search = { type: "web_search_20260209", name: "web_search" };
    expect(code({ tools: [{ ...search, max_uses: 5 }] })).toBe("ok");
    expect(code({ tools: [search] })).toBe("unbounded_tool");
    expect(code({ tools: [{ ...search, max_uses: 50 }] })).toBe("unbounded_tool");
    expect(code({ tools: [{ ...search, max_uses: 5 }], fallbacks: "default" })).not.toBe("ok");
    expect(boundMessages("anthropic", null, NOW)).toMatchObject({ ok: false, code: "unreadable_request" });
  });
  it("limits a picture, a clip and a video that is watched by their published most", () => {
    const micros = (bound: ReturnType<typeof boundPicture>) => (bound.ok ? bound.micros : bound.code);
    const picture = { prompt: "", size: "1024x1024", n: 1, sources: 0 };
    // Quality max is 7,024 tokens at $30 a million, whatever was asked for, and 1,000 for the request around it.
    expect(micros(boundPicture("gpt-image-2.6-sunburst", picture, NOW))).toBe(210_720 + 1_000);
    expect(micros(boundPicture("gpt-image-2.6-sunburst", { ...picture, n: 2, sources: 1 }, NOW))).toBe(2 * 210_720 + 1_000 + 240_000);
    for (const bad of [{ size: "auto" }, { n: 0 }, { n: 11 }, { sources: NaN }]) expect(micros(boundPicture("gpt-image-2.6-flare", { ...picture, ...bad }, NOW))).toBe("unbounded_input");
    expect(micros(boundPicture("gpt-image-9", picture, NOW))).toBe("missing_rate");
    const clip = { prompt: "", seconds: 4, resolution: "720p", sources: 0 };
    expect(micros(boundClip("gemini-omni-1.2-flash", clip, NOW))).toBe(4 * 5_792 * 12 + 65_536 * 9 + 300);
    for (const bad of [{ seconds: 16 }, { seconds: 0 }, { resolution: "4k" }]) expect(micros(boundClip("gemini-omni-1.2-flash", { ...clip, ...bad }, NOW))).toBe("unbounded_input");
    expect(micros(boundWatch("gemini-3.8-flash", NOW))).toBe(1_572_864 + 983_040);
    for (const bound of [boundPicture("gpt-image-2.6-flare", picture, staleAt("2026-12-31")), boundClip("gemini-omni-1.2-flash", clip, staleAt("2026-12-31")), boundWatch("gemini-3.8-flash", staleAt("2026-12-31"))]) expect(micros(bound)).toBe("stale_rate");
  });
  it("counts what they used, and says it doesn't know when they don't say", () => {
    // What OpenAI reported for a real picture and a real edit on December 31, 2026.
    expect(pictureCost("gpt-image-2.6-sunburst", { usage: { input_tokens: 17, input_tokens_details: { text_tokens: 17, image_tokens: 0 }, output_tokens: 1_756 } })).toMatchObject({ micros: 52_765 });
    expect(pictureCost("gpt-image-2.6-sunburst", { usage: { input_tokens: 1_045, input_tokens_details: { text_tokens: 21, image_tokens: 1_024 }, output_tokens: 824 } })).toMatchObject({ micros: 33_017 });
    expect(pictureCost("gpt-image-2.6-sunburst", { data: [] })).toBeNull();
    expect(clipCost("gemini-omni-1.2-flash", { total_input_tokens: 1_000, total_output_tokens: 10_000, total_thought_tokens: 500 })).toMatchObject({ micros: 1_500 + 126_000 });
    expect(watchCost("gemini-3.8-flash", { total_input_tokens: 1_000, total_output_tokens: 1_000, total_thought_tokens: 1_000 })).toMatchObject({ micros: 1_500 + 15_000 });
    for (const bad of [null, {}, { total_input_tokens: "1" }]) expect([clipCost("gemini-omni-1.2-flash", bad), watchCost("gemini-3.8-flash", bad)]).toEqual([null, null]);
  });
  it("refuses a price that is too old to use", () => {
    const later = staleAt("2026-12-30");
    expect(later).toBe(Date.UTC(2026, 11, 30) + TARIFF_VALID_DAYS * DAY);
    expect(boundMessages("anthropic", { model: "claude-sonnet-5-5", max_tokens: 10, messages: [] }, later)).toMatchObject({ ok: false, code: "stale_rate" });
    expect(boundMessages("anthropic", { model: "claude-sonnet-5-5", max_tokens: 10, messages: [] }, later - 1)).toMatchObject({ ok: true });
    expect(isFresh("not a day", NOW)).toBe(false);
    expect(expiringTariffs(NOW)).toEqual([]);
    expect(expiringTariffs(later).length).toBe(TOKEN_TARIFFS.length + UNIT_TARIFFS.length + OTHER_TARIFFS.length);
  });
  it("limits OpenRouter requests, and refuses files to a model whose count of them isn't published", () => {
    const chat = (body: object) => boundCompletion({ model: "openai/gpt-6.1-sol", max_completion_tokens: 1_000, messages: [{ role: "user", content: "Hi" }], ...body }, NOW);
    expect(chat({})).toMatchObject({ ok: true });
    expect(chat({ messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }] })).toMatchObject({ ok: false, code: "unbounded_input" });
    expect(chat({ plugins: [{ id: "web" }] })).toMatchObject({ ok: false, code: "unbounded_tool" });
    // Chat's own tools alone are over 200 KB. Past the point where the maker charges more, the dearer price is set aside.
    const long = (bytes: number) => chat({ messages: [{ role: "user", content: "x".repeat(bytes) }] });
    expect(long(260_000)).toMatchObject({ ok: true, micros: expect.closeTo(260_230 * 2 * 1.055 + 10_550, -3) });
    expect(long(300_000)).toMatchObject({ ok: true, micros: expect.closeTo(300_230 * 4 * 1.055 + 15_825, -3) });
    expect(long(5_000_000)).toMatchObject({ ok: true, units: { inputTokens: 1_050_000 } });
    expect(chat({ model: "someone/unlisted" })).toMatchObject({ ok: false, code: "unknown_model" });
    // The same prices are asked of OpenRouter itself, without its fee.
    expect(openRouterMaxPrice("anthropic/claude-sonnet-5.5")).toEqual({ prompt: 2, completion: 10 });
  });
  it("prices embeddings, seconds, characters and a provider's own quote", () => {
    expect(boundEmbedding("text-embedding-3-small", ["a".repeat(1_000_000)], NOW)).toMatchObject({ ok: true, micros: 6_000 });
    expect(boundUnits("elevenlabs:scribe_v3:second", 60.2, NOW)).toMatchObject({ ok: true, micros: 61 * 56 });
    expect(boundUnits("elevenlabs:scribe_v3:second", NaN, NOW)).toMatchObject({ ok: false });
    expect(boundUnits("nobody:nothing:second", 1, NOW)).toMatchObject({ ok: false, code: "missing_rate" });
    expect(boundQuoted("higgsfield", "x", null, "c")).toMatchObject({ ok: false, code: "missing_rate" });
    expect(boundQuoted("higgsfield", "x", 94_000, "c")).toMatchObject({ ok: true, micros: 94_000 });
  });
  it("never works out a price from a number that isn't whole", () => {
    expect(tokenMicros(1, 1)).toBe(1);
    expect(tokenMicros(3, 500_000)).toBe(2);
    expect(() => tokenMicros(1.5, 1)).toThrow();
    expect(() => tokenMicros(-1, 1)).toThrow();
  });
});

describe("what a call did cost", () => {
  it("is never more than the most it was allowed, over many made-up requests", () => {
    let seed = 7;
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    for (let i = 0; i < 3_000; i += 1) {
      const model = (["claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5"] as const)[Math.floor(random() * 3)]!;
      const text = "x".repeat(Math.floor(random() ** 3 * 200_000));
      const cached = random() > 0.5;
      const body = { model, max_tokens: 1 + Math.floor(random() * 16_000), system: cached ? [{ type: "text", text, cache_control: { type: "ephemeral" } }] : text, messages: [{ role: "user", content: "go" }], ...(random() > 0.5 ? { fallbacks: "default" } : {}) };
      const bound = boundMessages("anthropic", body, NOW);
      if (!bound.ok) throw new Error(bound.code);
      // The provider can count no more tokens than bytes, splits them any way it likes, and may run every model it is allowed.
      const tokens = Math.floor(random() * text.length);
      const written = cached ? Math.floor(random() * tokens) : 0;
      const pass = (id: string) => ({ type: "message", model: id, input_tokens: tokens - written, cache_creation_input_tokens: written, cache_read_input_tokens: 0, output_tokens: Math.floor(random() * body.max_tokens) });
      const others = body.fallbacks ? (TOKEN_TARIFFS.find((row) => row.model === model)!.fallbacks as string[]) : [];
      const cost = messagesCost("anthropic", model, { model, usage: { ...pass(model), iterations: [pass(model), ...others.map(pass)] } });
      expect(cost!.micros).toBeLessThanOrEqual(bound.micros);
    }
  });
  it("adds up every attempt the provider reports, and gives up on one it has no price for", () => {
    const usage = { input_tokens: 1_000, output_tokens: 100 };
    expect(messagesCost("anthropic", "claude-sonnet-5-5", { model: "claude-sonnet-5-5", usage })).toMatchObject({ micros: 3_000 });
    expect(messagesCost("anthropic", "claude-sonnet-5-5", { model: "claude-sonnet-5", usage: { ...usage, iterations: [{ type: "message", model: "claude-sonnet-5-5", ...usage }, { type: "fallback_message", model: "claude-sonnet-5", ...usage }] } })).toMatchObject({ micros: 6_000 });
    expect(messagesCost("anthropic", "claude-sonnet-5-5", { model: "claude-unheard-of", usage })).toBeNull();
    expect(messagesCost("anthropic", "claude-sonnet-5-5", { usage: { ...usage, server_tool_use: { code_execution_requests: 1 } } })).toBeNull();
    expect(messagesCost("anthropic", "claude-sonnet-5-5", { content: [] })).toBeNull();
  });
  it("believes OpenRouter's own figure when it is higher", () => {
    const usage = { prompt_tokens: 1_000, completion_tokens: 100 };
    expect(completionCost("anthropic/claude-sonnet-5.5", { usage })!.micros).toBe(2_110 + 1_055);
    expect(completionCost("anthropic/claude-sonnet-5.5", { usage: { ...usage, cost: 0.01 } })!.micros).toBe(10_550);
    expect(completionCost("anthropic/claude-sonnet-5.5", {})).toBeNull();
  });
  it("takes only an answer that proves nothing was started as free", () => {
    expect([400, 401, 402, 403, 404, 413, 422, 429, 503, 529].every(turnedAway)).toBe(true);
    expect([408, 409, 500, 502, 504, 200].some(turnedAway)).toBe(false);
  });
});
