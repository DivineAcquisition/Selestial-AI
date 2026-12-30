/**
 * Higgsfield (docs/marketing/10-higgsfield.md), written from its documentation as read on December 28, 2026:
 * docs.higgsfield.ai: headers, estimates, idempotency, polling, rate limits, requests, webhooks, retention, SOUL V2 and
 * Kling 4.5 Preview. NOT called live: no key was available in the build environment.
 *
 * Server only. A caller names one of the endpoints below; no address, model or option ever comes from a browser. Every
 * request is built here from checked values, estimated with the same body it is submitted with, and submitted under a key
 * saved first, so a lost answer is asked about again and never paid for twice.
 */
import { sandboxRefusal } from "../presenter/sandboxAi";
import { markAuthorized } from "../aiBudget/paid";
import type { AiErrorKind } from "./errors";
import type { Capability } from "./registry";

const BASE = "https://api.higgsfield.ai";
/** Changes whenever an endpoint, a limit or a published price below does. Kept with every estimate. */
export const HIGGSFIELD_CONFIG = "higgsfield-2026-12-28";
/** How long an estimate may stand before a request made on it is estimated again. */
export const ESTIMATE_FRESH_MS = 15 * 60_000;
/** Higgsfield keeps files seven days unless told otherwise. */
export const RETENTION_SECONDS = 604_800;
const MAX_FILE_BYTES = 200 * 1024 * 1024;

type Env = Record<string, string | undefined>;

const ASPECTS = ["9:16", "16:9", "4:3", "3:4", "1:1", "2:3", "3:2"] as const;
export type SoulInput = { prompt: string; aspectRatio: (typeof ASPECTS)[number]; resolution: "720p" | "1080p" };
export type KlingInput = { prompt: string; imageUrl: string; seconds: number };

export type Endpoint = {
  id: string;
  capability: Capability;
  kind: "image" | "video";
  modelVersion: string;
  /** The published price of a request, before any promotion. Null: none is published, so only an account estimate says. */
  regularMicros: (body: Record<string, unknown>) => number | null;
  retentionSeconds: number;
  limits: string;
};

/** Kling 4.5 Preview's published prices per second. A draft and its finishing are two charges. */
export const KLING_SECOND_MICROS = { draft: 49_000, finalize: 197_000, direct: 197_000 } as const;
export const klingMicros = (seconds: number, mode: "direct" | "draft" | "draft_then_finalize"): number => seconds * (mode === "direct" ? KLING_SECOND_MICROS.direct : mode === "draft" ? KLING_SECOND_MICROS.draft : KLING_SECOND_MICROS.draft + KLING_SECOND_MICROS.finalize);

/** The only requests Selestial makes. Adding one is a change to this file, a new config version and an evaluation. */
export const ENDPOINTS = {
  "higgsfield-ai/soul/v2/standard": {
    id: "higgsfield-ai/soul/v2/standard",
    capability: "image_premium",
    kind: "image",
    modelVersion: "SOUL V2 standard",
    regularMicros: () => null,
    retentionSeconds: RETENTION_SECONDS,
    limits: "One picture per request, 720p or 1080p, from words only. No reference pictures or characters.",
  },
  "kling-video/v4.5-preview/image-to-video": {
    id: "kling-video/v4.5-preview/image-to-video",
    capability: "video_premium",
    kind: "video",
    modelVersion: "Kling 4.5 Preview",
    regularMicros: (body) => klingMicros(Number(body.duration), body.resolution === "480p" ? "draft" : "direct"),
    retentionSeconds: RETENTION_SECONDS,
    limits: "One 1080p clip of 3 to 10 seconds from a made first frame. The clip takes the frame's shape. Drafts, last frames and longer clips are not offered.",
  },
} as const satisfies Record<string, Endpoint>;
export type EndpointId = keyof typeof ENDPOINTS;
export const endpointOf = (id: string): Endpoint | null => (Object.hasOwn(ENDPOINTS, id) ? ENDPOINTS[id as EndpointId] : null);

const refuse = (words: string): never => {
  throw new Error(words);
};

/** The exact body for an endpoint. Defaults are written out, so what is estimated, sent and retried is the same text. */
export function soulBody(input: SoulInput): Record<string, unknown> {
  const prompt = input.prompt.trim();
  if (!prompt || prompt.length > 2_000) refuse("The description must be 1 to 2,000 characters.");
  if (!ASPECTS.includes(input.aspectRatio)) refuse("That shape isn't offered.");
  if (input.resolution !== "720p" && input.resolution !== "1080p") refuse("That size isn't offered.");
  return { prompt, aspect_ratio: input.aspectRatio, resolution: input.resolution, enhance_prompt: false, batch_size: 1 };
}
export function klingBody(input: KlingInput): Record<string, unknown> {
  const prompt = input.prompt.trim();
  if (!prompt || prompt.length > 2_000) refuse("The description must be 1 to 2,000 characters.");
  if (!Number.isInteger(input.seconds) || input.seconds < 3 || input.seconds > 10) refuse("A clip is 3 to 10 whole seconds.");
  if (!/^https:\/\//.test(input.imageUrl)) refuse("The first frame isn't ready.");
  return { image_url: input.imageUrl, prompt, duration: input.seconds, resolution: "1080p", draft: false };
}

/**
 * A decimal dollar amount as millionths of a dollar, rounded up, worked out on the digits so no binary fraction can lose
 * part of a cent. Null for anything that isn't a plain, non-negative decimal string.
 */
export function usdToMicrosUp(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,7})(?:\.(\d{1,18}))?$/.exec(value.trim());
  if (!match) return null;
  const fraction = (match[2] ?? "").padEnd(6, "0");
  const micros = Number(match[1]) * 1_000_000 + Number(fraction.slice(0, 6));
  return /[1-9]/.test(fraction.slice(6)) ? micros + 1 : micros;
}

// ── The network ──────────────────────────────────────────────────────────────────────────────────

export type Answer = { status: number; body: unknown; correlationId: string | null; retryAfterMs: number | null };
type Sent = { ok: true; answer: Answer } | { ok: false; why: "not_configured" | "sandbox" | "lost"; words?: string };

const safeId = (value: string | null) => (value && /^[\w.:-]{1,128}$/.test(value) ? value : null);

async function call(path: string, init: { method: "GET" | "POST"; body?: string; headers?: Record<string, string>; timeoutMs: number; /** Set only where the ceiling has allowed this send (convex/higgsfieldJobs.ts sending). */ allowed?: string }): Promise<Sent> {
  const id = process.env.HF_API_KEY_ID?.trim();
  const secret = process.env.HF_API_KEY_SECRET?.trim();
  if (!id || !secret) return { ok: false, why: "not_configured" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs);
  try {
    const request: RequestInit = { method: init.method, body: init.body, signal: controller.signal, redirect: "error", headers: { Authorization: `Key ${id}:${secret}`, ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}), ...init.headers } };
    const response = await fetch(`${BASE}${path}`, init.allowed ? markAuthorized(request, init.allowed) : request);
    const text = (await response.text()).slice(0, 256_000);
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    const after = Number(response.headers.get("retry-after"));
    const answer = { status: response.status, body, correlationId: safeId(response.headers.get("x-correlation-id")), retryAfterMs: Number.isFinite(after) && after > 0 ? Math.min(after, 3_600) * 1000 : null };
    // The status and Higgsfield's own reference only: an error's text can repeat the description.
    if (!response.ok) console.error(`Higgsfield answered ${response.status} to ${init.method} ${path.split("/").slice(0, 3).join("/")} (${answer.correlationId ?? "no reference"})`);
    return { ok: true, answer };
  } catch (error) {
    const refused = sandboxRefusal(error);
    return refused ? { ok: false, why: "sandbox", words: refused } : { ok: false, why: "lost" };
  } finally {
    clearTimeout(timer);
  }
}

/** What a refusal means. 403 is an empty balance here, not a bad key. */
export function kindOf(status: number): AiErrorKind {
  if (status === 401 || status === 404) return "not_configured";
  if (status === 403) return "provider_account";
  if (status === 429) return "rate_limited";
  if (status === 400 || status === 409 || status === 422) return "rejected_input";
  return "outage";
}

export type Estimated = { ok: true; micros: number; regularMicros: number | null; at: number; config: string } | { ok: false; kind: AiErrorKind; words: string };

/** What this exact request would cost on Selestial's own account. A missing, odd or zero answer is no estimate. */
export async function estimate(endpointId: string, body: Record<string, unknown>, now: number): Promise<Estimated> {
  const endpoint = endpointOf(endpointId);
  if (!endpoint) return { ok: false, kind: "business_refusal", words: "That way of making it isn't approved." };
  const sent = await call(`/estimate/${endpoint.id}`, { method: "POST", body: JSON.stringify(body), timeoutMs: 20_000 });
  if (!sent.ok) return { ok: false, kind: sent.why === "lost" ? "outage" : "not_configured", words: sent.words ?? (sent.why === "lost" ? "The price couldn't be checked just now." : "This way of making it isn't set up.") };
  if (sent.answer.status !== 200) return { ok: false, kind: kindOf(sent.answer.status), words: "The price couldn't be checked just now." };
  const micros = usdToMicrosUp((sent.answer.body as { usd?: unknown } | null)?.usd);
  if (micros === null || micros === 0) return { ok: false, kind: "invalid_output", words: "The price that came back couldn't be read." };
  return { ok: true, micros, regularMicros: endpoint.regularMicros(body), at: now, config: HIGGSFIELD_CONFIG };
}

export type Submitted =
  | { kind: "accepted"; requestId: string; correlationId: string | null; expiresAfterSeconds: number }
  | { kind: "refused"; error: AiErrorKind }
  /** Nothing was made: the queue is full. Ask again after the wait with the same key. */
  | { kind: "busy"; retryAfterMs: number }
  /** It may or may not have been accepted. Only the same request under the same key may be sent again. */
  | { kind: "unknown" };

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function submit(input: { endpointId: string; body: string; idempotencyKey: string; webhookUrl: string | null }): Promise<Submitted> {
  const endpoint = endpointOf(input.endpointId);
  if (!endpoint) return { kind: "refused", error: "business_refusal" };
  const query = input.webhookUrl ? `?hf_webhook=${encodeURIComponent(input.webhookUrl)}` : "";
  const sent = await call(`/${endpoint.id}${query}`, { method: "POST", body: input.body, headers: { "Idempotency-Key": input.idempotencyKey }, timeoutMs: 45_000, allowed: input.idempotencyKey });
  if (!sent.ok) return sent.why === "lost" ? { kind: "unknown" } : { kind: "refused", error: sent.why === "sandbox" ? "business_refusal" : "not_configured" };
  const { status, body, correlationId, retryAfterMs } = sent.answer;
  if (status >= 200 && status < 300) {
    const row = body as { request_id?: unknown; expires_after?: unknown } | null;
    // Accepted, but unreadable: it may be running and billing. Asking again with the same key returns the same request.
    if (typeof row?.request_id !== "string" || !REQUEST_ID.test(row.request_id)) return { kind: "unknown" };
    return { kind: "accepted", requestId: row.request_id, correlationId, expiresAfterSeconds: typeof row.expires_after === "number" && row.expires_after > 0 ? row.expires_after : endpoint.retentionSeconds };
  }
  if (status === 429) return { kind: "busy", retryAfterMs: retryAfterMs ?? 30_000 };
  // 423 and 503 say nothing was admitted; other 5xx answers leave it open.
  if (status === 423 || (status === 503 && (body as { detail?: { retryable?: unknown } } | null)?.detail?.retryable === true)) return { kind: "busy", retryAfterMs: retryAfterMs ?? 60_000 };
  if (status >= 500 || status === 408) return { kind: "unknown" };
  return { kind: "refused", error: kindOf(status) };
}

export type Output = { url: string };
export type State =
  | { state: "queued" | "running" }
  | { state: "completed"; outputs: Output[]; expiresAt: number | null }
  | { state: "failed" | "moderated" | "canceled" }
  | { state: "missing" }
  | { state: "unreadable"; retryAfterMs: number | null };

const urls = (value: unknown): Output[] => (Array.isArray(value) ? value : [value]).flatMap((row) => (typeof (row as { url?: unknown } | null)?.url === "string" ? [{ url: (row as { url: string }).url }] : []));

/** A request's state, from Higgsfield itself. Repeating it changes nothing. */
export async function readStatus(requestId: string): Promise<State> {
  if (!REQUEST_ID.test(requestId)) return { state: "missing" };
  const sent = await call(`/requests/${requestId}/status`, { method: "GET", timeoutMs: 30_000 });
  if (!sent.ok) return { state: "unreadable", retryAfterMs: null };
  if (sent.answer.status === 404) return { state: "missing" };
  if (sent.answer.status !== 200) return { state: "unreadable", retryAfterMs: sent.answer.retryAfterMs };
  const row = sent.answer.body as { status?: unknown; request_id?: unknown; images?: unknown; video?: unknown; expires_at?: unknown } | null;
  // An answer about another request is not an answer about this one.
  if (row?.request_id !== undefined && row.request_id !== requestId) return { state: "unreadable", retryAfterMs: null };
  switch (row?.status) {
    case "queued":
      return { state: "queued" };
    case "in_progress":
      return { state: "running" };
    case "completed": {
      const expires = typeof row.expires_at === "string" ? Date.parse(row.expires_at) : NaN;
      return { state: "completed", outputs: [...urls(row.images ?? []), ...(row.video ? urls(row.video) : [])], expiresAt: Number.isFinite(expires) ? expires : null };
    }
    case "failed":
      return { state: "failed" };
    case "nsfw":
      return { state: "moderated" };
    case "canceled":
      return { state: "canceled" };
    default:
      return { state: "unreadable", retryAfterMs: null };
  }
}

/** Asks for a request that hasn't started to be dropped. "started": it is running and may bill. */
export async function cancelQueued(requestId: string): Promise<"canceled" | "started" | "unknown"> {
  if (!REQUEST_ID.test(requestId)) return "unknown";
  const sent = await call(`/requests/${requestId}/cancel`, { method: "POST", timeoutMs: 20_000 });
  if (!sent.ok) return "unknown";
  return sent.answer.status === 202 ? "canceled" : sent.answer.status === 400 ? "started" : "unknown";
}

const hosts = (value: string | undefined, fallback: readonly string[]) => {
  const listed = (value ?? "").split(",").map((host) => host.trim().toLowerCase()).filter((host) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host));
  return listed.length ? listed : fallback;
};
/** Where finished files may be fetched from. The documentation names one host; HF_OUTPUT_HOSTS adds the ones a live test shows. */
export const outputHosts = (env: Env = process.env) => hosts(env.HF_OUTPUT_HOSTS, ["cdn.higgsfield.ai"]);
/** Where a first frame may be put. The documentation names none, so clips wait until HF_UPLOAD_HOSTS says. */
export const uploadHosts = (env: Env = process.env) => hosts(env.HF_UPLOAD_HOSTS, []);

export function allowedHost(url: string, allowed: readonly string[]): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.port && allowed.includes(parsed.hostname.toLowerCase()) ? parsed : null;
  } catch {
    return null;
  }
}

export type Fetched = { ok: true; bytes: Uint8Array } | { ok: false; retry: boolean; words: string };

/** Fetches a finished file: an allowed host, no redirects, a size limit counted as it arrives. No key is sent. */
export async function download(url: string, maxBytes: number = MAX_FILE_BYTES): Promise<Fetched> {
  const target = allowedHost(url, outputHosts());
  if (!target) return { ok: false, retry: false, words: "The finished file was at an address Selestial doesn't fetch from." };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const response = await fetch(target, { redirect: "error", signal: controller.signal });
    if (!response.ok || !response.body) return { ok: false, retry: response.status >= 500 || response.status === 429, words: "The finished file couldn't be fetched." };
    if (Number(response.headers.get("content-length") ?? 0) > maxBytes) return { ok: false, retry: false, words: "The finished file is larger than Selestial keeps." };
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        return { ok: false, retry: false, words: "The finished file is larger than Selestial keeps." };
      }
      parts.push(value);
    }
    const expected = Number(response.headers.get("content-length") ?? 0);
    if (!size || (expected && expected !== size)) return { ok: false, retry: true, words: "The finished file arrived incomplete." };
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
      bytes.set(part, at);
      at += part.length;
    }
    return { ok: true, bytes };
  } catch {
    return { ok: false, retry: true, words: "The finished file couldn't be fetched." };
  } finally {
    clearTimeout(timer);
  }
}

/** Puts a made first frame where Kling can read it. Only made pictures come here; the key never goes to the storage address. */
export async function uploadFrame(bytes: Uint8Array, contentType: string): Promise<{ ok: true; url: string } | { ok: false; retry: boolean }> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(contentType)) return { ok: false, retry: false };
  const sent = await call("/files/generate-upload-url", { method: "POST", body: JSON.stringify({ content_type: contentType }), timeoutMs: 20_000 });
  if (!sent.ok || sent.answer.status !== 200) return { ok: false, retry: true };
  const row = sent.answer.body as { public_url?: unknown; upload_url?: unknown; upload_headers?: Record<string, unknown> } | null;
  const allowed = uploadHosts();
  const to = typeof row?.upload_url === "string" ? allowedHost(row.upload_url, allowed) : null;
  if (!to || typeof row?.public_url !== "string" || !/^https:\/\//.test(row.public_url)) return { ok: false, retry: false };
  const headers = Object.fromEntries(Object.entries(row.upload_headers ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string" && !/^(authorization|cookie|host)$/i.test(entry[0])));
  try {
    const put = await fetch(to, { method: "PUT", body: bytes.slice().buffer, headers: { "Content-Type": contentType, ...headers }, redirect: "error" });
    return put.ok ? { ok: true, url: row.public_url } : { ok: false, retry: true };
  } catch {
    return { ok: false, retry: true };
  }
}

/** What a webhook names, or null when it isn't the documented shape. Only the request is used: its state is always read from Higgsfield. */
export function webhookRequest(body: string): string | null {
  try {
    const row = JSON.parse(body) as { request_id?: unknown; status?: unknown };
    return typeof row.request_id === "string" && REQUEST_ID.test(row.request_id) && ["completed", "failed", "nsfw"].includes(row.status as string) ? row.request_id : null;
  } catch {
    return null;
  }
}

/** The wait before poll number `polls`: two seconds growing to thirty, spread out so jobs don't ask together. */
export const pollDelay = (polls: number, asked: number | null, random: () => number = Math.random): number => Math.max(asked ?? 0, Math.min(30_000, Math.round(2_000 * 1.5 ** Math.min(polls, 12)))) + Math.round(random() * 1_000);
