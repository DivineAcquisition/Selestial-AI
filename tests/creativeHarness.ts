/**
 * What the creative set tests and the browser journey share: a fictional cleaning company with photos of its own, and
 * stand-ins at the network's edge for every provider a set can call. Each one speaks its documented protocol and keeps
 * what it was asked, so the real adapters, jobs, holds and records all run. Nothing here is loaded by the product.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { bytesToBase64 as b64 } from "../convex/lib/ai/http";
import { company, dispatchPlace, NOW, type T } from "./harness";
import { billing } from "./setupBilling";

export const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
/** The first bytes of an MP4, enough for the file check that reads a file's own signature. */
export const MP4 = new Uint8Array([0, 0, 0, 24, ...[..."ftypisom"].map((c) => c.charCodeAt(0)), ...new Array(40).fill(0)]);
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

export const CREATIVE_ENV: Record<string, string> = {
  CREATIVE_SETS: "on",
  BILLING_RATE_CARD: "fixture-2026-12s",
  OPENAI_API_KEY: "test",
  GEMINI_API_KEY: "test",
  ELEVENLABS_API_KEY: "test",
  ELEVENLABS_VOICE_ID: "testvoice0000001",
  RENDER_WORKER: "on",
  RENDER_WORKER_URL: "http://127.0.0.1:9",
  RENDER_WORKER_TOKEN: "test-token-that-is-long-enough-0001",
};
export const HIGGSFIELD_ENV: Record<string, string> = { HIGGSFIELD_IMAGE: "on", HIGGSFIELD_VIDEO: "on", HF_API_KEY_ID: "test-key-id", HF_API_KEY_SECRET: "test-key-secret", HF_OUTPUT_HOSTS: "cdn.higgsfield.test", HF_UPLOAD_HOSTS: "upload.higgsfield.test" };

export type Media = { picture: (seed: number) => Uint8Array | Promise<Uint8Array>; clip: (seed: number) => Uint8Array | Promise<Uint8Array>; voice: (seconds: number) => Uint8Array | Promise<Uint8Array> };
type Request = { id: string; key: string; endpoint: string; body: Record<string, unknown>; webhook: string | null; state: "queued" | "in_progress" | "completed" | "failed" | "nsfw" | "canceled"; polls: number };
type Call = { method: string; url: string; headers: Headers; body: string };

/** Every outside service a set can reach. Anything else goes to `rest`, which in tests refuses it. */
export function creativeNetwork(options: { media?: Partial<Media>; rest?: typeof fetch; worker?: "fake" | "pass" } = {}) {
  const media: Media = { picture: () => PNG, clip: () => MP4, voice: () => new Uint8Array([0xff, 0xfb, 0x90, 0x00]), ...options.media };
  const state = {
    calls: [] as Call[],
    /** What the providers would have billed, by provider: the truth a cost record is compared with. */
    billed: [] as { provider: string; what: string }[],
    openai: { fail: [] as ("error" | "lost" | "moderation")[] },
    google: { pollsToFinish: 2, fail: [] as ("error" | "lost")[], videos: new Map<string, { prompt: string; polls: number }>() },
    voice: { fail: [] as ("error" | "lost")[] },
    higgsfield: {
      requests: new Map<string, Request>(),
      /** What the next submissions do instead of answering. "lost_accepted": made, but the answer never arrived. */
      submit: [] as ("lost_accepted" | "lost_before" | "busy" | "refused" | "error_accepted")[],
      /** How each new request ends. */
      ends: [] as ("completed" | "failed" | "nsfw" | "hang")[],
      estimate: { "higgsfield-ai/soul/v2/standard": "0.094", "kling-video/v4.5-preview/image-to-video": "1.182" } as Record<string, string | number | null>,
      estimateStatus: 200,
      downloads: [] as ("broken" | "html" | "gone")[],
      outputHost: "cdn.higgsfield.test",
      pollsToFinish: 2,
      /** Requests that may not be canceled any more. */
      started: false,
      /** Keeps every request in line, as when the account is at its limit. */
      waiting: false,
    },
    worker: { renders: new Map<string, { plans: { name: string; kind: string; width: number; height: number; durationMs: number; frames: { images: { file: string }[] }[]; audio: string | null }[]; have: string[]; started: number; reads: number }>(), fail: [] as ((plans: { frames: unknown[]; kind: string }[]) => boolean)[], lose: 0, down: false, wrongSize: false },
  };
  let seed = 0;
  const lost = () => {
    throw new TypeError("network connection lost");
  };

  async function openai() {
    const how = state.openai.fail.shift();
    if (how === "moderation") return json(400, { error: { code: "moderation_blocked", type: "image_generation_user_error" } });
    if (how === "error") return json(400, { error: { code: "bad_request" } });
    state.billed.push({ provider: "openai", what: "image" });
    if (how === "lost") lost();
    return json(200, { data: [{ b64_json: b64(await media.picture((seed += 1))) }], usage: { input_tokens: 20, output_tokens: 4000 } });
  }
  async function google(call: Call) {
    if (call.method === "POST") {
      const how = state.google.fail.shift();
      if (how === "lost") lost();
      const id = `int_${state.google.videos.size + 1}`;
      state.google.videos.set(id, { prompt: call.body, polls: how === "error" ? -1 : 0 });
      if (how !== "error") state.billed.push({ provider: "google", what: "clip" });
      return json(200, { id, status: "in_progress" });
    }
    const id = call.url.split("/").pop()!;
    const row = state.google.videos.get(id)!;
    if (row.polls === -1) return json(200, { id, status: "failed", error: { message: "no" } });
    row.polls += 1;
    return json(200, row.polls < state.google.pollsToFinish ? { id, status: "in_progress" } : { id, status: "completed", output_video: { data: b64(await media.clip((seed += 1))), mime_type: "video/mp4" } });
  }
  async function voice(call: Call) {
    const how = state.voice.fail.shift();
    if (how === "error") return json(400, { detail: "no" });
    const { text } = JSON.parse(call.body) as { text: string };
    state.billed.push({ provider: "elevenlabs", what: `${text.length} characters` });
    if (how === "lost") lost();
    const step = 0.06;
    const characters = [...text];
    return json(200, { audio_base64: b64(await media.voice(characters.length * step)), alignment: { characters, character_start_times_seconds: characters.map((_, i) => i * step), character_end_times_seconds: characters.map((_, i) => (i + 1) * step) } });
  }

  const hf = state.higgsfield;
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  async function higgsfield(call: Call) {
    const url = new URL(call.url);
    if (call.headers.get("authorization") !== "Key test-key-id:test-key-secret") return json(401, { detail: "Invalid credentials" });
    const correlated = { "x-correlation-id": `corr-${state.calls.length}` };
    if (url.pathname.startsWith("/estimate/")) {
      const usd = hf.estimate[url.pathname.slice("/estimate/".length)];
      return hf.estimateStatus === 200 ? json(200, usd === null ? {} : { usd }, correlated) : json(hf.estimateStatus, { detail: "no" }, correlated);
    }
    if (url.pathname === "/files/generate-upload-url") return json(200, { public_url: `https://cdn.higgsfield.test/in/${(seed += 1)}.png`, upload_url: `https://upload.higgsfield.test/put/${seed}`, content_type: "image/png", upload_headers: { "Content-Type": "image/png", "x-amz-tagging": "retention=temporary" } });
    const status = /^\/requests\/([0-9a-f-]+)\/(status|cancel)$/.exec(url.pathname);
    if (status) {
      const row = hf.requests.get(status[1]);
      if (!row) return json(404, { detail: "Request not found" }, correlated);
      if (status[2] === "cancel") {
        if (row.state !== "queued" || hf.started) return json(400, { detail: "started" });
        row.state = "canceled";
        return new Response(null, { status: 202 });
      }
      row.polls += 1;
      if (row.state === "queued" && row.polls > 1 && !hf.waiting) row.state = "in_progress";
      if (row.state === "in_progress" && row.polls >= hf.pollsToFinish) finish(row);
      const video = row.endpoint.startsWith("kling");
      const file = `https://${hf.outputHost}/out/${row.id}.${video ? "mp4" : "png"}`;
      return json(200, { status: row.state, request_id: row.id, ...(row.state === "completed" ? { expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(), ...(video ? { video: { url: file } } : { images: [{ url: file }] }) } : {}) }, correlated);
    }
    // A submission. The same key and body find the first one; the same key with another body is refused, as documented.
    const key = call.headers.get("idempotency-key")!;
    const endpoint = url.pathname.slice(1);
    const body = JSON.parse(call.body) as Record<string, unknown>;
    const accept = () => {
      const known = [...hf.requests.values()].find((row) => row.key === key);
      if (known) return known;
      const row: Request = { id: uuid(hf.requests.size + 1), key, endpoint, body, webhook: url.searchParams.get("hf_webhook"), state: "queued", polls: 0 };
      hf.requests.set(row.id, row);
      return row;
    };
    const how = hf.submit.shift();
    if (how === "busy") return json(429, { detail: { code: "account_queue_full", retryable: true } }, { ...correlated, "retry-after": "7" });
    if (how === "refused") return json(422, { detail: "bad" }, correlated);
    if (how === "lost_before") lost();
    const known = [...hf.requests.values()].find((row) => row.key === key);
    if (known && JSON.stringify(known.body) !== JSON.stringify(body)) return json(422, { detail: "Idempotency-Key was already used with different request parameters" }, correlated);
    const row = accept();
    if (how === "lost_accepted") lost();
    if (how === "error_accepted") return json(500, { detail: "oops" }, correlated);
    return json(200, { status: "queued", request_id: row.id, status_url: "x", cancel_url: "x", expires_after: 604_800 }, correlated);
  }
  function finish(row: Request) {
    const end = hf.ends.shift() ?? "completed";
    if (end === "hang") {
      hf.ends.unshift("hang");
      return;
    }
    row.state = end;
    if (end === "completed") state.billed.push({ provider: "higgsfield", what: row.endpoint });
  }
  async function higgsfieldFile(call: Call) {
    const how = hf.downloads.shift();
    if (how === "broken") return new Response("no", { status: 503 });
    if (how === "gone") return new Response("no", { status: 404 });
    if (how === "html") return new Response("<!doctype html><script>1</script>", { status: 200 });
    const bytes = call.url.endsWith(".mp4") ? await media.clip((seed += 1)) : await media.picture((seed += 1));
    return new Response(bytes.slice().buffer, { status: 200, headers: { "content-length": String(bytes.length) } });
  }

  /** The renderer's protocol with made-up files, for tests that aren't about drawing. The journey uses the real one. */
  function worker(call: Call): Response {
    const at = state.worker;
    if (at.down) lost();
    const [, key, part, name] = /\/renders\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(new URL(call.url).pathname)!;
    const row = at.renders.get(key);
    if (call.method === "PUT" && !part) {
      const { plans } = JSON.parse(call.body);
      at.renders.set(key, { plans, have: [], started: 0, reads: 0 });
      return json(200, { needs: [...new Set((plans as { frames: { images: { file: string }[] }[]; audio: string | null }[]).flatMap((plan) => [...plan.frames.flatMap((frame) => frame.images.map((image) => image.file)), ...(plan.audio ? [plan.audio] : [])]))] });
    }
    if (!row) return json(404, {});
    if (part === "files") return row.have.push(name), json(200, {});
    if (part === "start") return (row.started += 1), json(202, {});
    if (call.method === "DELETE") return at.renders.delete(key), json(200, {});
    if (part === "outputs") return new Response((name.endsWith(".mp4") ? MP4 : PNG).slice().buffer, { status: 200 });
    row.reads += 1;
    if (at.lose > 0) {
      at.lose -= 1;
      at.renders.delete(key);
      return json(404, {});
    }
    if (row.reads < 2) return json(200, { state: "working", outputs: [] });
    if (at.fail.some((test) => test(row.plans))) return json(200, { state: "failed", outputs: [] });
    return json(200, { state: "done", outputs: row.plans.flatMap((plan) => (plan.kind === "carousel" ? plan.frames.map((_, index) => `${plan.name}-${index}.png`) : [`${plan.name}.${plan.kind === "video" ? "mp4" : "png"}`]).map((file) => ({ name: file, contentType: "x", size: 1, width: at.wrongSize ? 10 : plan.width, height: plan.height, durationMs: plan.durationMs }))) });
  }

  const handler = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const call: Call = { url, method: init?.method ?? "GET", headers: new Headers(init?.headers), body: typeof init?.body === "string" ? init.body : "" };
    const host = new URL(url).hostname;
    const known = ["api.openai.com", "generativelanguage.googleapis.com", "api.elevenlabs.io", "api.higgsfield.ai", hf.outputHost, "upload.higgsfield.test"].includes(host) || host === "127.0.0.1";
    if (known) state.calls.push(call);
    if (host === "api.openai.com" && url.endsWith("/v1/images/generations")) return openai();
    if (host === "generativelanguage.googleapis.com") return google(call);
    if (host === "api.elevenlabs.io") return voice(call);
    if (host === "api.higgsfield.ai") return higgsfield(call);
    if (host === hf.outputHost) return higgsfieldFile(call);
    if (host === "upload.higgsfield.test") return new Response(null, { status: 200 });
    if (host === "127.0.0.1" && options.worker !== "pass" && /\/renders\//.test(url)) return worker(call);
    if (options.rest) return options.rest(input, init);
    throw new Error(`Nothing stands in for ${call.method} ${url}`);
  }) as typeof fetch;
  return { state, fetch: handler, paid: (host: string) => state.calls.filter((call) => call.method === "POST" && call.url.includes(host) && !call.url.includes("/estimate/") && !call.url.includes("/files/") && !call.url.includes("/cancel")) };
}
export type Network = ReturnType<typeof creativeNetwork>;

/** Runs everything scheduled, however long each step waits. */
export const settleAll = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

/**
 * Bright Oak Cleaning (fictional): an Expand company with cities on file, a logo, and photos from two finished jobs that
 * it may use in marketing. `permission: false` leaves the photos without it.
 */
export async function brightOak(t: T, options: { subject?: string; name?: string; permission?: boolean; pairs?: number; picture?: (seed: number) => Uint8Array | Promise<Uint8Array>; /** A verified plan with this many credits, where a plan is needed before anything can be added. */ credits?: number } = {}) {
  const { as, companyId } = await company(t, options.subject ?? "owner-a", options.name ?? "Bright Oak Cleaning");
  const picture = options.picture ?? (() => PNG);
  if (options.credits !== undefined) {
    billing.seed(companyId, { plan: "expand", grant: options.credits });
    await t.action(internal.billing.syncCompany, { companyId });
    // An established company: its getting-started setup is behind it.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("companySetups").collect()) if (row.companyId === companyId) await ctx.db.delete(row._id);
    });
  }
  const place = await dispatchPlace(as, companyId);
  const pairs: { before: Id<"mediaAssets">; after: Id<"mediaAssets"> }[] = [];
  for (let index = 0; index < (options.pairs ?? 2); index += 1) {
    const jobId = await as.mutation(api.jobs.create, { companyId, ...place, serviceType: "standard", scope: "Kitchen and two bathrooms", startsAt: NOW + (index + 1) * 86_400_000, endsAt: NOW + (index + 1) * 86_400_000 + 7_200_000 });
    const bytes = { before: await picture(index * 2 + 1), after: await picture(index * 2 + 2) };
    await t.run(async (ctx) => {
      const cleanerId = await ctx.db.insert("cleaners", { companyId, name: "Rosa", engagement: "contractor", status: "ready", skills: [], serviceAreas: [], createdAt: NOW });
      const assignmentId = await ctx.db.insert("assignments", { companyId, jobId, cleanerId, status: "accepted", scope: "x", payCents: 8000, offeredAt: NOW, respondBy: NOW + 1 });
      for (const kind of ["before", "after"] as const) {
        const storageId = await ctx.storage.store(new Blob([bytes[kind].slice().buffer], { type: "image/png" }));
        await ctx.db.insert("evidence", { companyId, jobId, assignmentId, cleanerId, kind, storageId, clientKey: `${kind}-${index}`, uploadedAt: NOW });
      }
    });
    await as.mutation(api.creative.importJobPhotos, { companyId, jobId });
  }
  const photos = await t.run((ctx) => ctx.db.query("mediaAssets").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).collect());
  for (const photo of photos) if (options.permission !== false) await as.mutation(api.creative.grantMarketingPermission, { companyId, assetId: photo._id, note: "Client agreed by email." });
  for (const jobId of new Set(photos.map((photo) => photo.jobId!))) {
    const mine = photos.filter((photo) => photo.jobId === jobId);
    pairs.push({ before: mine.find((photo) => photo.label.startsWith("Before"))!._id, after: mine.find((photo) => photo.label.startsWith("After"))!._id });
  }
  const logo = await picture(99);
  const logoId = await t.run(async (ctx) => {
    const owner = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
    const storageId = await ctx.storage.store(new Blob([logo.slice().buffer], { type: "image/png" }));
    await ctx.db.insert("marketingSetups", { companyId, goals: [], serviceKinds: [], focusServiceKeys: [], postalCodes: ["78701"], cities: ["Austin", "Round Rock"], channels: [], voice: "", avoid: [], claims: [], maxPercentOff: 20, prefilled: [], revision: 1, createdAt: NOW, updatedAt: NOW });
    return ctx.db.insert("mediaAssets", { companyId, kind: "logo", origin: "original", storageId, contentType: "image/png", size: logo.length, label: "Logo", createdBy: owner._id, createdAt: NOW });
  });
  return { as, companyId, pairs, logoId };
}

export type Oak = Awaited<ReturnType<typeof brightOak>>;
/** Plans a set the way the screen does: from the company's own records, with an offer the Owner typed. */
export async function planned(oak: Oak, over: { offer?: string; mode?: "full" | "economical"; goal?: "recurring_home" } = {}) {
  const start = await oak.as.query(api.creativeSets.start, { companyId: oak.companyId, goal: over.goal ?? "recurring_home" });
  return oak.as.mutation(api.creativeSets.create, { companyId: oak.companyId, brief: { ...start.brief, offer: over.offer ?? "$40 off your first visit" }, mode: over.mode });
}
export const setOf = (oak: Oak, setId: Id<"creativeSets">) => oak.as.query(api.creativeSets.get, { companyId: oak.companyId, setId });
/** The Owner confirms each before-and-after pair the plan suggested. */
export async function confirmPairs(oak: Oak, setId: Id<"creativeSets">) {
  for (const item of (await setOf(oak, setId)).items) {
    if (item.format !== "before_after") continue;
    const [before, after] = item.content.shots.map((shot) => (shot.source.kind === "asset" ? shot.source.assetId : null));
    if (before && after) await oak.as.mutation(api.creativeSets.confirmOrder, { companyId: oak.companyId, itemId: item.itemId, revision: item.revision, before, after });
  }
}
export async function quoted(oak: Oak, setId: Id<"creativeSets">) {
  await oak.as.mutation(api.creativeSets.quote, { companyId: oak.companyId, setId });
  return (await setOf(oak, setId)).quote!;
}
export const approve = (oak: Oak, quote: { quoteId: Id<"creativeQuotes">; fingerprint: string }) => oak.as.mutation(api.creativeSets.approve, { companyId: oak.companyId, quoteId: quote.quoteId, fingerprint: quote.fingerprint });
/** Staff switch on what is off by default, as they would on the AI models page. */
export async function allowCapabilities(t: T, names: ("speech" | "ad_render" | "image_premium" | "video_premium")[]) {
  await t.run(async (ctx) => {
    const staff = (await ctx.db.query("staff").first())?._id ?? (await ctx.db.insert("staff", { userId: "staff-ai", email: "staff-ai@example.com", name: "Staff", role: "admin", status: "active", addedAt: NOW, addedBy: "console" }));
    for (const capability of names) {
      const row = await ctx.db.query("aiSettings").withIndex("by_capability", (q) => q.eq("capability", capability)).first();
      const fields = { enabled: true, evaluation: "approved" as const, updatedBy: staff, updatedAt: NOW };
      if (row) await ctx.db.patch(row._id, fields);
      else await ctx.db.insert("aiSettings", { capability, ...fields });
    }
  });
}
