/**
 * Which model answers which kind of work (docs/ai/00-architecture.md). Screens never name a model: they
 * ask for a capability, and this registry says who serves it, whether that is verified and configured,
 * and what may stand in when the first choice is down.
 *
 * Every entry records how it was checked. "verified" means the model ID and endpoint were read in the
 * provider's current documentation on the date given. It does not mean a live call succeeded: no
 * provider key was available in the build environment (see docs/ai/02-status.md).
 *
 * Rates are USD per million tokens from the provider's published list on the verification date, used
 * only for estimates. A null rate is unknown and shown as unknown, never as zero.
 */
import { clipTariff, pictureTariff, watchTariff } from "../aiBudget/tariffs";
import { claudeRoute } from "./claudeRoute";
import { higgsfieldConfigured, higgsfieldSwitch } from "./premium";
import { renderWorker } from "./renderWorker";

/** "worker" is Selestial's own ad renderer (scripts/render-worker): isolated, and it calls no one. */
export const PROVIDERS = ["anthropic", "openai", "google", "openrouter", "elevenlabs", "higgsfield", "worker"] as const;
export type Provider = (typeof PROVIDERS)[number];

/** The environment variable that holds each provider's key, on the Convex deployment only. */
export const PROVIDER_KEYS: Record<Provider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GEMINI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  elevenlabs: "ELEVENLABS_API_KEY",
  higgsfield: "HF_API_KEY_ID",
  worker: "RENDER_WORKER_TOKEN",
};

export const PROVIDER_NAMES: Record<Provider, string> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google", openrouter: "OpenRouter", elevenlabs: "ElevenLabs", higgsfield: "Higgsfield", worker: "Selestial's ad renderer" };

/** The only hosts the AI layer may call. Output downloads are limited to the same list. */
export const PROVIDER_HOSTS: Record<Provider, readonly string[]> = {
  anthropic: ["api.anthropic.com"],
  openai: ["api.openai.com"],
  google: ["generativelanguage.googleapis.com"],
  openrouter: ["openrouter.ai"],
  elevenlabs: ["api.elevenlabs.io"],
  higgsfield: ["api.higgsfield.ai"],
  // Its address is the deployment's own setting (lib/ai/renderWorker.ts), never something a provider returned.
  worker: [],
};

export const CAPABILITIES = [
  "chat",
  "reasoning",
  "classify",
  "image_understanding",
  "video_understanding",
  "image_generate",
  "image_edit",
  "image_fast",
  "video_generate",
  "embed",
  "video_edit",
  "transcribe",
  "speech",
  "document_ocr",
  "rerank",
  "image_premium",
  "video_premium",
  "ad_render",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** Used only inside creative sets. Staff see them on the AI models page; a company is never shown who makes what. */
export const SET_CAPABILITIES: readonly Capability[] = ["image_premium", "video_premium", "speech", "ad_render"];

export type Rates = {
  inputPerMTok: number | null;
  outputPerMTok: number | null;
  cacheReadPerMTok?: number | null;
  /** Writing a prefix to the 5-minute prompt cache. Unset: unknown, so a call that wrote to the cache has an unknown cost. */
  cacheWritePerMTok?: number | null;
  /**
   * Higher prices for a request whose whole prompt (uncached input, cache reads and cache writes) is above `aboveInputTokens`
   * (Claude Haiku 5.5 above 100,000 tokens). The whole request is priced at these rates, as the provider bills it.
   */
  longContext?: { aboveInputTokens: number; inputPerMTok: number; outputPerMTok: number; cacheReadPerMTok: number; cacheWritePerMTok: number };
  perImage?: number | null;
  perVideoSecond?: number | null;
  perAudioHour?: number | null;
  /** Speech made from words, in dollars per thousand characters. */
  perThousandCharacters?: number | null;
};

export type ModelEntry = {
  provider: Provider;
  /** The provider's own model ID. An OpenRouter or fal ID is not interchangeable with a direct one. */
  model: string;
  apiVersion?: string;
  verification: { state: "verified" | "unverified"; on: string | null; how: string };
  rates: Rates;
  timeoutMs: number;
  /** OpenRouter only: read PDFs with OpenRouter's own text extraction, for a model without native PDF input. */
  pdfEngine?: "pdf-text";
};

export type CapabilityEntry = {
  capability: Capability;
  label: string;
  /** Optional capabilities are off until a feature needs them and an adapter, key, terms and tests exist. */
  optional: boolean;
  /** Whether Selestial has code that can call it. An optional capability without one is never shown as connected. */
  implemented: boolean;
  /** Being switched on isn't enough: staff must also have approved it after an evaluation. */
  needsApproval?: boolean;
  primary: ModelEntry;
  /**
   * What may answer instead, and only for these failures. Never for a refusal or a processing
   * restriction: a different model is not a way around a "no".
   */
  fallbacks: (ModelEntry & { when: readonly ("outage" | "rate_limit")[] })[];
  inputs: readonly string[];
  outputs: readonly string[];
  aspectRatios?: readonly string[];
  durations?: readonly string[];
  editModes?: readonly string[];
  formats?: readonly string[];
  cancellation: "stops_stream" | "provider_finishes_and_bills" | "not_applicable";
  dataNote: string;
};

const VERIFIED_ON = "2026-11-16";
/** Anthropic's prices were read again on this date, with cache writes and Haiku's long-context prices (docs/economics/02-provider-cost-registry.md). */
export const ANTHROPIC_PRICES_ON = "2026-12-16";
const anthropicPrices = (how: string): ModelEntry["verification"] => ({ state: "verified", on: ANTHROPIC_PRICES_ON, how: `${how}; prices from platform.claude.com/docs/en/about-claude/pricing` });
const docs = (how: string): ModelEntry["verification"] => ({ state: "verified", on: VERIFIED_ON, how });
const unverified = (how: string): ModelEntry["verification"] => ({ state: "unverified", on: null, how });

/** Names the published rates below. Change it whenever a rate changes, so a cost estimated earlier says which rates it used. */
export const RATES_VERSION = "rates-2026-12-16";

/** The model entry Selestial knows for a provider's model ID, for its published rates. Null when it isn't one. */
export function knownModel(provider: string, model: string): ModelEntry | null {
  for (const entry of Object.values(REGISTRY)) for (const row of [entry.primary, ...entry.fallbacks]) if (row.provider === provider && row.model === model) return row;
  return null;
}

/**
 * The capability a model answers for, for labeling its cost record. The first match in a fixed order: the
 * economical, balanced and advanced text capabilities first, so Sonnet reads as chat and Opus as reasoning.
 */
export function capabilityOf(provider: string, model: string): Capability | null {
  for (const capability of ["classify", "chat", "reasoning", ...CAPABILITIES] as Capability[]) {
    const entry = REGISTRY[capability];
    if ([entry.primary, ...entry.fallbacks].some((row) => row.provider === provider && row.model === model)) return capability;
  }
  return null;
}

const SONNET: ModelEntry = { provider: "anthropic", model: "claude-sonnet-5-5", verification: anthropicPrices("Anthropic model overview and SDK reference"), rates: { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1, cacheWritePerMTok: 2.5 }, timeoutMs: 120_000 };
const HAIKU: ModelEntry = {
  provider: "anthropic",
  model: "claude-haiku-5-5",
  verification: anthropicPrices("Anthropic model overview"),
  rates: { inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125, longContext: { aboveInputTokens: 100_000, inputPerMTok: 0.5, outputPerMTok: 2.5, cacheReadPerMTok: 0.05, cacheWritePerMTok: 0.625 } },
  timeoutMs: 60_000,
};
const OPUS: ModelEntry = { provider: "anthropic", model: "claude-opus-5-5", verification: anthropicPrices("Anthropic model overview"), rates: { inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2, cacheWritePerMTok: 5 }, timeoutMs: 180_000 };

/**
 * OpenRouter answers chat when the chosen model's own provider is down or rate limited (never after a
 * refusal). The default stand-in is Claude Sonnet 5.5 through OpenRouter, which can reach it through
 * other hosts when Anthropic's own API is down; OPENROUTER_CHAT_MODEL names a different one. The ID was
 * read from OpenRouter's public model list on 2026-11-16.
 */
export const DEFAULT_OPENROUTER_CHAT_MODEL = "anthropic/claude-sonnet-5.5";
export function openRouterChatModel(): ModelEntry | null {
  const model = process.env.OPENROUTER_CHAT_MODEL?.trim() || DEFAULT_OPENROUTER_CHAT_MODEL;
  const known = model === DEFAULT_OPENROUTER_CHAT_MODEL;
  return {
    provider: "openrouter",
    model,
    verification: known ? docs("OpenRouter public model list") : unverified("Set by the deployment; confirm the ID in OpenRouter's model list"),
    rates: known ? { inputPerMTok: 2, outputPerMTok: 10 } : { inputPerMTok: null, outputPerMTok: null },
    timeoutMs: 120_000,
  };
}

export const REGISTRY: Record<Capability, CapabilityEntry> = {
  chat: {
    capability: "chat",
    label: "Company chat and agent reasoning",
    optional: false,
    implemented: true,
    primary: SONNET,
    fallbacks: [],
    inputs: ["text", "image", "pdf", "tools"],
    outputs: ["text", "tool calls"],
    cancellation: "stops_stream",
    dataNote: "Anthropic, with a backup model that can finish a reply if Anthropic is down. Anything already done is never repeated.",
  },
  reasoning: {
    capability: "reasoning",
    label: "Difficult planning and synthesis",
    optional: true,
    implemented: true,
    primary: OPUS,
    fallbacks: [],
    inputs: ["text", "image", "pdf", "tools"],
    outputs: ["text"],
    cancellation: "stops_stream",
    dataNote: "Anthropic. Off until an owner turns on deeper answers; budgeted per run.",
  },
  classify: {
    capability: "classify",
    label: "Routine classification and extraction",
    optional: false,
    implemented: true,
    primary: HAIKU,
    fallbacks: [],
    inputs: ["text"],
    outputs: ["structured JSON"],
    cancellation: "not_applicable",
    dataNote: "Anthropic. Recruiter's hiring-mail reader; the rules reader answers whenever the model cannot.",
  },
  image_understanding: {
    capability: "image_understanding",
    label: "Photo understanding",
    optional: false,
    implemented: true,
    primary: SONNET,
    fallbacks: [],
    inputs: ["image"],
    outputs: ["structured JSON"],
    cancellation: "not_applicable",
    dataNote: "Anthropic. Job evidence photos stay in Selestial storage and are sent only for the review asked for.",
  },
  video_understanding: {
    capability: "video_understanding",
    label: "Uploaded video understanding",
    optional: false,
    implemented: true,
    primary: { provider: "google", model: "gemini-3.8-flash", verification: docs("Gemini 3.8 Flash model page and video understanding guide (Interactions API)"), rates: { inputPerMTok: null, outputPerMTok: null }, timeoutMs: 300_000 },
    fallbacks: [],
    inputs: ["video/mp4", "video/mov", "video/webm", "video/mpeg"],
    outputs: ["text with MM:SS timestamps"],
    cancellation: "not_applicable",
    dataNote: "Google. Videos over 18 MB go through Google's Files API, which keeps them for a limited time.",
  },
  image_generate: {
    capability: "image_generate",
    label: "Detailed image creation",
    optional: false,
    implemented: true,
    primary: { provider: "openai", model: "gpt-image-2.6-sunburst", verification: docs("OpenAI image generation guide: /v1/images/generations, b64_json output"), rates: { inputPerMTok: null, outputPerMTok: null, perImage: null }, timeoutMs: 180_000 },
    fallbacks: [],
    inputs: ["text"],
    outputs: ["png", "jpeg", "webp"],
    aspectRatios: ["1024x1024", "1536x1024", "1024x1536"],
    formats: ["png", "jpeg", "webp"],
    cancellation: "provider_finishes_and_bills",
    dataNote: "OpenAI. The prompt is sent; no job photo is sent for a generated image.",
  },
  image_edit: {
    capability: "image_edit",
    label: "Image editing",
    optional: false,
    implemented: true,
    primary: { provider: "openai", model: "gpt-image-2.6-sunburst", verification: docs("OpenAI image generation guide: /v1/images/edits multipart"), rates: { inputPerMTok: null, outputPerMTok: null, perImage: null }, timeoutMs: 180_000 },
    fallbacks: [],
    inputs: ["text", "image"],
    outputs: ["png", "jpeg", "webp"],
    aspectRatios: ["1024x1024", "1536x1024", "1024x1536"],
    editModes: ["prompt edit of a chosen image"],
    formats: ["png", "jpeg", "webp"],
    cancellation: "provider_finishes_and_bills",
    dataNote: "OpenAI. Real job photos are never sent for editing: an edit of a real photo would no longer be evidence.",
  },
  image_fast: {
    capability: "image_fast",
    label: "Fast image variants",
    optional: false,
    implemented: true,
    primary: { provider: "openai", model: "gpt-image-2.6-flare", verification: docs("OpenAI image generation guide (edit example names gpt-image-2.6-flare)"), rates: { inputPerMTok: null, outputPerMTok: null, perImage: null }, timeoutMs: 120_000 },
    fallbacks: [],
    inputs: ["text"],
    outputs: ["png", "jpeg", "webp"],
    aspectRatios: ["1024x1024", "1536x1024", "1024x1536"],
    formats: ["png", "jpeg", "webp"],
    cancellation: "provider_finishes_and_bills",
    dataNote: "OpenAI.",
  },
  video_generate: {
    capability: "video_generate",
    label: "Generated video",
    optional: false,
    implemented: true,
    primary: { provider: "google", model: "gemini-omni-1.2-flash", verification: docs("Gemini Omni docs: POST /v1beta/interactions, response_format video"), rates: { inputPerMTok: null, outputPerMTok: null, perVideoSecond: null }, timeoutMs: 600_000 },
    fallbacks: [],
    inputs: ["text", "image"],
    outputs: ["video/mp4"],
    aspectRatios: ["16:9", "9:16"],
    durations: ["4s", "6s", "8s", "10s"],
    formats: ["mp4"],
    cancellation: "provider_finishes_and_bills",
    dataNote: "Google. Every generated video carries Google's SynthID watermark, and Selestial labels it as generated.",
  },
  embed: {
    capability: "embed",
    label: "Knowledge search embeddings",
    optional: false,
    implemented: true,
    primary: { provider: "openai", model: "text-embedding-3-small", verification: docs("OpenAI embeddings API (1536 dimensions)"), rates: { inputPerMTok: 0.02, outputPerMTok: null }, timeoutMs: 30_000 },
    fallbacks: [],
    inputs: ["text"],
    outputs: ["1536-dimension vector"],
    cancellation: "not_applicable",
    dataNote: "OpenAI. Only confirmed company knowledge and a member's own drafts are embedded.",
  },
  // ── Optional extensions: contracts only, off by default, never shown as connected ──
  video_edit: optionalEntry("video_edit", "Editing existing video", { provider: "google", model: "gemini-omni-1.2-flash" }, "Runway Aleph 2.0 or Gemini Omni edit mode. No adapter yet."),
  transcribe: {
    capability: "transcribe",
    label: "Recorded-audio transcription",
    optional: false,
    implemented: true,
    // Chosen by the owner on December 6, 2026 for voice notes and training recordings in Company Knowledge.
    primary: { provider: "elevenlabs", model: "scribe_v3", verification: { state: "verified", on: "2026-12-06", how: "ElevenLabs models overview and POST /v1/speech-to-text reference; API pricing page" }, rates: { inputPerMTok: null, outputPerMTok: null, perAudioHour: 0.2 }, timeoutMs: 540_000 },
    fallbacks: [],
    inputs: ["audio", "video"],
    outputs: ["text with speakers and timestamps"],
    cancellation: "provider_finishes_and_bills",
    dataNote: "ElevenLabs. The recording is sent once, by a short-lived link, and the words come back; Selestial keeps the words and deletes the recording unless the person chose to keep it.",
  },
  speech: {
    capability: "speech",
    label: "Narration",
    optional: true,
    implemented: true,
    primary: { provider: "elevenlabs", model: "eleven_v4", verification: { state: "verified", on: "2026-12-28", how: "ElevenLabs models overview, POST /v1/text-to-speech/{voice_id}/with-timestamps reference and API pricing page" }, rates: { inputPerMTok: null, outputPerMTok: null, perThousandCharacters: 0.08 }, timeoutMs: 120_000 },
    fallbacks: [],
    inputs: ["text"],
    outputs: ["mp3 with word timing"],
    cancellation: "provider_finishes_and_bills",
    dataNote: "ElevenLabs. The approved script is sent; the voice is one Selestial is licensed to use (ELEVENLABS_VOICE_ID).",
  },
  // ── Premium routes: off until their switch is on, a key is set and staff have approved them after an evaluation ──
  image_premium: {
    capability: "image_premium",
    label: "Premium ad pictures",
    optional: true,
    implemented: true,
    needsApproval: true,
    primary: { provider: "higgsfield", model: "higgsfield-ai/soul/v2/standard", verification: { state: "verified", on: "2026-12-28", how: "docs.higgsfield.ai: SOUL V2 text to image. The account's own access and price were not checked: no key was available" }, rates: { inputPerMTok: null, outputPerMTok: null, perImage: null }, timeoutMs: 600_000 },
    fallbacks: [],
    inputs: ["text"],
    outputs: ["png", "jpeg", "webp"],
    aspectRatios: ["9:16", "3:4", "1:1"],
    cancellation: "provider_finishes_and_bills",
    dataNote: "Higgsfield. Only a description is sent. It keeps files up to seven days; Selestial copies the result at once.",
  },
  video_premium: {
    capability: "video_premium",
    label: "Premium ad clips",
    optional: true,
    implemented: true,
    needsApproval: true,
    primary: { provider: "higgsfield", model: "kling-video/v4.5-preview/image-to-video", verification: { state: "verified", on: "2026-12-28", how: "docs.higgsfield.ai: Kling 4.5 Preview image to video, with its published price. The account's own access was not checked: no key was available" }, rates: { inputPerMTok: null, outputPerMTok: null, perVideoSecond: 0.197 }, timeoutMs: 2_700_000 },
    fallbacks: [],
    inputs: ["text", "a made first frame"],
    outputs: ["video/mp4"],
    aspectRatios: ["the first frame's shape"],
    durations: ["3s to 10s"],
    cancellation: "provider_finishes_and_bills",
    dataNote: "Higgsfield, which sends it to Kling. Only a description and a made first frame are sent, never a real job photo.",
  },
  ad_render: {
    capability: "ad_render",
    label: "Putting ads together",
    optional: true,
    implemented: true,
    primary: { provider: "worker", model: "selestial-ad-1", verification: { state: "verified", on: "2026-12-28", how: "Selestial's own worker (scripts/render-worker): FFmpeg and sharp, run in its tests" }, rates: { inputPerMTok: null, outputPerMTok: null }, timeoutMs: 900_000 },
    fallbacks: [],
    inputs: ["approved pictures and clips", "words", "narration"],
    outputs: ["png", "mp4", "vtt"],
    aspectRatios: ["1:1", "4:5", "9:16"],
    cancellation: "not_applicable",
    dataNote: "Selestial's own worker. It holds one ad's files while it works, deletes them after, and has no way to reach the internet.",
  },
  document_ocr: optionalEntry("document_ocr", "Scanned-document OCR", { provider: "openai", model: "unset" }, "Mistral OCR 4.1 candidate. PDFs with a text layer are read by Claude without OCR. No adapter yet."),
  rerank: optionalEntry("rerank", "Search reranking", { provider: "openai", model: "unset" }, "Voyage rerank-3-lite candidate. Would reorder only already-authorized results. No adapter yet."),
};

function optionalEntry(capability: Capability, label: string, model: { provider: Provider; model: string }, note: string): CapabilityEntry {
  return {
    capability,
    label,
    optional: true,
    implemented: false,
    primary: { ...model, verification: unverified("Not implemented"), rates: { inputPerMTok: null, outputPerMTok: null }, timeoutMs: 60_000 },
    fallbacks: [],
    inputs: [],
    outputs: [],
    cancellation: "not_applicable",
    dataNote: note,
  };
}

export function providerConfigured(provider: Provider): boolean {
  // Claude counts as configured when it can be reached either way: Anthropic's key or OpenRouter's (lib/ai/claude.ts).
  if (provider === "anthropic") return claudeRoute() !== null;
  if (provider === "higgsfield") return higgsfieldConfigured();
  if (provider === "worker") return renderWorker() !== null;
  return Boolean(process.env[PROVIDER_KEYS[provider]]?.trim());
}

export type Override = { enabled: boolean; evaluation: "not_evaluated" | "evaluating" | "approved" | "rejected" };

export type Resolved =
  | { ready: true; entry: CapabilityEntry; model: ModelEntry; fallbacks: ModelEntry[] }
  | { ready: false; entry: CapabilityEntry; reason: "not_implemented" | "disabled" | "not_configured" | "not_priced"; words: string };

/**
 * Work whose most possible cost isn't known, so the monthly ceiling can't allow it (lib/aiBudget/tariffs.ts). It is shown as
 * not available, before anyone asks for it or a credit is held, until its price is on record there.
 */
const HAS_PRICE: Partial<Record<Capability, (model: string) => boolean>> = {
  image_generate: (model) => pictureTariff(model) !== null,
  image_edit: (model) => pictureTariff(model) !== null,
  image_fast: (model) => pictureTariff(model) !== null,
  video_generate: (model) => clipTariff(model) !== null,
  video_understanding: (model) => watchTariff(model) !== null,
};

/**
 * Who serves a capability right now. An optional capability is on only when an administrator turned it
 * on; any capability is off when an administrator turned it off; none is "ready" without its key.
 */
export function resolve(capability: Capability, override?: Override | null): Resolved {
  const entry = REGISTRY[capability];
  if (!entry.implemented) return { ready: false, entry, reason: "not_implemented", words: `${entry.label} is not built in Selestial yet.` };
  const enabled = override ? override.enabled : !entry.optional;
  if (!enabled) return { ready: false, entry, reason: "disabled", words: `${entry.label} is switched off for Selestial right now.` };
  if (entry.needsApproval && override?.evaluation !== "approved") return { ready: false, entry, reason: "disabled", words: `${entry.label} hasn’t been approved yet.` };
  if ((capability === "image_premium" && !higgsfieldSwitch("image")) || (capability === "video_premium" && !higgsfieldSwitch("video"))) return { ready: false, entry, reason: "disabled", words: `${entry.label} is switched off for Selestial right now.` };
  if (!providerConfigured(entry.primary.provider)) {
    return { ready: false, entry, reason: "not_configured", words: `${entry.label} isn’t available yet.` };
  }
  const priced = HAS_PRICE[capability];
  if (priced && !priced(entry.primary.model)) return { ready: false, entry, reason: "not_priced", words: `${entry.label} isn’t available right now.` };
  const extra = capability === "chat" ? [openRouterChatModel()].filter((row): row is ModelEntry => row !== null) : [];
  const fallbacks = [...entry.fallbacks, ...extra].filter((row) => providerConfigured(row.provider));
  return { ready: true, entry, model: entry.primary, fallbacks };
}

/**
 * An estimate in micro-dollars from published token rates. Null when a rate is unknown.
 *
 * `inputTokens` is the uncached input (the provider's own `input_tokens`); cache reads and cache writes are separate. A
 * cache read without its own rate is priced at the input rate (an over-estimate, never an under-estimate); a cache write
 * without a known write rate makes the whole estimate unknown, because a write costs more than plain input.
 */
export function estimateMicros(model: ModelEntry, usage: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number }): number | null {
  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  const read = usage.cacheReadTokens ?? 0;
  const write = usage.cacheWriteTokens ?? 0;
  const long = model.rates.longContext && input + read + write > model.rates.longContext.aboveInputTokens ? model.rates.longContext : null;
  const inputPerMTok = long ? long.inputPerMTok : model.rates.inputPerMTok;
  const outputPerMTok = long ? long.outputPerMTok : model.rates.outputPerMTok;
  const cacheReadPerMTok = long ? long.cacheReadPerMTok : model.rates.cacheReadPerMTok;
  const cacheWritePerMTok = long ? long.cacheWritePerMTok : model.rates.cacheWritePerMTok;
  if (inputPerMTok === null || (output && outputPerMTok === null)) return null;
  if (write && (cacheWritePerMTok === null || cacheWritePerMTok === undefined)) return null;
  // Rates are dollars per million tokens, so rate × tokens is already micro-dollars.
  const micros = input * inputPerMTok + output * (outputPerMTok ?? 0) + read * (cacheReadPerMTok ?? inputPerMTok) + write * (cacheWritePerMTok ?? 0);
  return Math.round(micros);
}
