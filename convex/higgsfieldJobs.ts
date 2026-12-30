/**
 * Following a premium request from approval to a stored file (docs/marketing/10-higgsfield.md). Internal only.
 *
 * One function, `step`, looks at where a job is and does the next thing: prepare the request and save it with its key,
 * check the price again, send it, ask how it is going, or bring the file in. Every step can be repeated, and the webhook
 * only makes the next look happen sooner, so a webhook and a poll arriving together end the job once.
 *
 * Money rules:
 *  - A request and its key are saved before anything is sent. A lost answer is followed by the same request under the same
 *    key, which Higgsfield answers with the original. A second paid request is never made to replace an unknown one.
 *  - Once sent, a job is followed until its cost is known, even if the person stopped it or its ad already failed.
 *  - A finished file that couldn't be fetched is fetched again. It is never made again.
 */
import { v } from "convex/values";

import { deniedWords } from "./lib/aiBudget/policy";
import { release, reserve } from "./lib/aiBudget/ledger";
import { boundQuoted } from "./lib/aiBudget/bounds";
import { openMonth } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { bodyFingerprint, premiumBody } from "./creativeProduction";
import { cancelQueued, download, endpointOf, ESTIMATE_FRESH_MS, estimate, HIGGSFIELD_CONFIG, pollDelay, readStatus, submit, uploadFrame } from "./lib/ai/higgsfield";
import { higgsfieldSwitch } from "./lib/ai/premium";
import { settle } from "./lib/ai/usage";
import { closeCost, resolveCost, stepEnded } from "./lib/creative/production";
import { publicApiOrigin } from "./lib/environment";
import { recordEvent } from "./lib/events";
import { admitFile, sniff } from "./lib/files/intake";
import { readStoredFile } from "./lib/files/read";

const MINUTE = 60_000;
/** Times a request is sent under its key while the answer keeps getting lost. */
const SEND_TRIES = 6;
/** Times a finished file is fetched. */
const IMPORT_TRIES = 8;
/** An ad waits this long for a premium piece. After it the ad ends, uncharged, and the request is still followed for its cost. */
const PATIENCE_MS = 45 * MINUTE;
/** A sent request is followed this long at most: Higgsfield's own record outlives its files. */
const FOLLOW_MS = 8 * 24 * 60 * MINUTE;
/** Requests running at once across all companies, under the account's own limit. */
const concurrency = () => {
  const value = Number(process.env.HIGGSFIELD_CONCURRENCY);
  return Number.isInteger(value) && value > 0 && value <= 50 ? value : 4;
};

export const WEBHOOK_PATH = "/webhooks/higgsfield";
/** Webhooks are used only when their secret is set, so an address that can't check a signature is never given out. */
const webhookUrl = () => (process.env.HF_WEBHOOK_SECRET?.trim() && publicApiOrigin()?.startsWith("https://") ? `${publicApiOrigin()}${WEBHOOK_PATH}` : null);

type Job = Doc<"mediaJobs">;
const LIVE: readonly Job["state"][] = ["queued", "running", "cancel_requested"];
/** Still worth asking about: sent, and what it cost isn't settled. */
const following = (job: Job) => job.request?.sent === "accepted" && (job.cost?.state === "unresolved" || LIVE.includes(job.state));

export const at = internalQuery({
  args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.provider !== "higgsfield") return null;
    const source = job.sources[0] ? await ctx.db.get(job.sources[0]) : null;
    return { job, following: following(job), source: source ? { storageId: source.storageId, contentType: source.contentType } : null };
  },
});

/** Takes a place in the line and marks the job as being worked on. Null: not now. */
export const begin = internalMutation({
  args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args): Promise<"go" | "wait" | null> => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.state !== "queued" || !job.set) return null;
    const busy = (await Promise.all((["running", "cancel_requested"] as const).map((state) => ctx.db.query("mediaJobs").withIndex("by_state_heartbeat", (q) => q.eq("state", state)).take(300)))).flat().filter((row) => row.provider === "higgsfield");
    if (busy.length >= concurrency()) {
      await ctx.db.patch(job._id, { heartbeatAt: Date.now() });
      return "wait";
    }
    await ctx.db.patch(job._id, { state: "running", underCeiling: job.attempts === 0 || job.underCeiling, attempts: job.attempts + 1, heartbeatAt: Date.now() });
    return "go";
  },
});

/** Saves the exact request, its key and its fresh price, before it can be sent. Refuses one that costs more than was approved. */
export const prepare = internalMutation({
  args: { jobId: v.id("mediaJobs"), body: v.string(), estimateMicros: v.number(), regularMicros: v.union(v.number(), v.null()), at: v.number(), config: v.string(), fingerprint: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.state !== "running" || job.request) return false;
    // The approved ceiling already allowed for the regular price; a price above it needs the person to look again.
    if (job.ceilingMicros === undefined || Math.max(args.estimateMicros, args.regularMicros ?? 0) > job.ceilingMicros || args.config !== HIGGSFIELD_CONFIG) return false;
    await ctx.db.patch(job._id, {
      request: { endpoint: job.model, body: args.body, key: `sel-${job._id}`, webhook: webhookUrl(), attempts: 0, sent: "no", polls: 0, imports: 0 },
      cost: { state: "none", estimateMicros: args.estimateMicros, regularMicros: args.regularMicros, at: args.at, config: args.config, fingerprint: args.fingerprint },
      heartbeatAt: Date.now(),
    });
    return true;
  },
});

/** Marks a send as under way. From here until an answer is read, its cost is unresolved, never zero. */
export const sending = internalMutation({
  args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job?.request || !job.cost || (job.request.sent !== "no" && job.request.sent !== "unknown") || !LIVE.includes(job.state)) return null;
    // Stopped before anything was sent: nothing goes out.
    if (job.request.sent === "no" && job.state === "cancel_requested") return null;
    if (job.request.attempts >= SEND_TRIES) return null;
    // The monthly ceiling first, in the same step that marks it sent. The same request under the same key bills once, so a
    // repeat of a lost send uses what its first one set aside.
    let spendId = job.spendId;
    if (!spendId) {
      const bound = boundQuoted(job.provider, job.request.endpoint, Math.max(job.ceilingMicros ?? 0, job.cost.estimateMicros ?? 0, job.cost.regularMicros ?? 0), HIGGSFIELD_CONFIG);
      const allowed = bound.ok ? await reserve(ctx, { payer: { companyId: job.companyId }, key: `media:${job._id}:${Date.now()}`, task: `media:${job._id}`, once: true, claim: true, agent: "studio", what: `studio.premium_${job.kind}`, work: "customer", provider: job.provider, model: job.request.endpoint, fingerprint: job.cost.fingerprint ?? "", tariff: bound.tariff, boundMicros: bound.micros, leaseMs: PATIENCE_MS }, Date.now()) : ({ ok: false, reason: "blocked" } as const);
      if (!allowed.ok) return { denied: deniedWords(allowed.reason, Date.now()) };
      spendId = allowed.attemptId;
    }
    await ctx.db.patch(job._id, { spendId, request: { ...job.request, sent: "unknown", attempts: job.request.attempts + 1 }, cost: { ...job.cost, state: "unresolved", at: Date.now() }, heartbeatAt: Date.now() });
    return { endpointId: job.request.endpoint, body: job.request.body, idempotencyKey: job.request.key, webhookUrl: job.request.webhook, attempt: job.request.attempts + 1 };
  },
});

export const accepted = internalMutation({
  args: { jobId: v.id("mediaJobs"), requestId: v.string(), correlationId: v.union(v.string(), v.null()), expiresAt: v.number() },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job?.request || job.request.sent === "accepted") return null;
    await ctx.db.patch(job._id, { providerRef: args.requestId, request: { ...job.request, sent: "accepted", acceptedAt: Date.now(), expiresAt: args.expiresAt, ...(args.correlationId ? { correlationId: args.correlationId } : {}) }, heartbeatAt: Date.now() });
    return null;
  },
});

/** The queue was full and nothing was made: the next send doesn't count as a lost one. */
export const busy = internalMutation({
  args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job?.request || job.request.sent !== "unknown" || !job.cost) return null;
    // Only a first try that was turned away is known to have made nothing. After an earlier lost answer it stays unknown.
    if (job.request.attempts === 1 && job.spendId) await release(ctx, job.spendId, "provider_queue_full", Date.now());
    if (job.request.attempts === 1) await ctx.db.patch(job._id, { spendId: undefined, request: { ...job.request, sent: "no", attempts: 0 }, cost: { ...job.cost, state: "none" }, heartbeatAt: Date.now() });
    else await ctx.db.patch(job._id, { heartbeatAt: Date.now() });
    return null;
  },
});

export const polled = internalMutation({
  args: { jobId: v.id("mediaJobs"), imported: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job?.request) return null;
    await ctx.db.patch(job._id, { request: { ...job.request, polls: job.request.polls + (args.imported ? 0 : 1), imports: job.request.imports + (args.imported ? 1 : 0) }, heartbeatAt: Date.now() });
    return { polls: job.request.polls + 1, imports: job.request.imports + (args.imported ? 1 : 0) };
  },
});

/**
 * The one ending for a premium request, whoever noticed it. The job's own state ends once; its cost may be learned later
 * and is filled in then. `billed`: the provider says it finished, so it is billed at the estimate.
 */
export const ended = internalMutation({
  args: { jobId: v.id("mediaJobs"), outcome: v.union(v.literal("completed"), v.literal("failed"), v.literal("moderated"), v.literal("canceled"), v.literal("refused"), v.literal("unknown"), v.literal("late"), v.literal("lost_file")), words: v.string(), output: v.optional(v.object({ storageId: v.id("_storage"), contentType: v.string(), size: v.number() })) },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job?.set || !job.cost) return null;
    const now = Date.now();
    const billed = args.outcome === "completed" || args.outcome === "lost_file";
    const free = args.outcome === "failed" || args.outcome === "moderated" || args.outcome === "canceled" || args.outcome === "refused";
    const estimated = job.cost.estimateMicros ?? 0;
    if (!LIVE.includes(job.state)) {
      // Its ad ended earlier. Only the cost is still open, and the file isn't kept.
      if (args.output) await ctx.storage.delete(args.output.storageId);
      if (job.cost.state === "unresolved" && (billed || free)) await resolveCost(ctx, job, billed ? "estimated" : "refunded", billed ? estimated : 0, billed ? "Finished after its ad had ended." : undefined);
      return null;
    }
    const wasStopped = job.state === "cancel_requested";
    const counted = billed || !free ? job.reserved : { images: 0, videos: 0 };
    if (args.outcome === "completed" && args.output) {
      const video = args.output.contentType.startsWith("video/");
      // Like any file that arrives from outside: checked before anything reads it.
      const admitted = await admitFile(ctx, { storageId: args.output.storageId, policy: "marketing_media", source: "creative.premium", companyId: job.companyId, fromLink: false });
      if ("refused" in admitted) {
        await ctx.storage.delete(args.output.storageId);
        await ctx.db.patch(job._id, { state: "failed", error: "The finished file wasn't one Selestial can use.", errorKind: "invalid_output", finishedAt: now });
      } else {
        const assetId = await ctx.db.insert("mediaAssets", { companyId: job.companyId, kind: video ? "video" : "image", origin: "generated", storageId: args.output.storageId, contentType: args.output.contentType, size: args.output.size, label: video ? "Generated video" : "Generated image", sources: job.sources.length ? job.sources : undefined, generation: { jobId: job._id, provider: job.provider, model: job.model, prompt: job.prompt, provenance: "Made with AI for this ad." }, component: true, createdBy: job.requestedBy, createdAt: now });
        await ctx.db.patch(job._id, { state: "completed", outputs: [assetId], finishedAt: now, ...(wasStopped ? { error: "It had already finished when it was stopped." } : {}) });
      }
    } else await ctx.db.patch(job._id, { state: args.outcome === "canceled" ? "cancelled" : args.outcome === "unknown" || args.outcome === "late" ? "uncertain" : "failed", error: args.words, errorKind: args.outcome === "moderated" ? "refusal" : args.outcome === "late" || args.outcome === "unknown" ? "uncertain" : "outage", finishedAt: now });
    await settle(ctx, job, counted);
    await closeCost(ctx, job, { outcome: billed ? "ok" : free ? "error" : "uncertain", units: job.kind === "video_generate" ? { videoSeconds: (JSON.parse(job.params) as { durationSeconds?: number }).durationSeconds } : { images: 1 }, micros: billed || !free ? job.cost.estimateMicros : 0, ...(billed ? {} : { errorKind: args.outcome }) });
    await recordEvent(ctx, { companyId: job.companyId, type: `media_job.${args.outcome === "completed" ? "completed" : args.outcome === "canceled" ? "cancelled" : args.outcome === "unknown" || args.outcome === "late" ? "uncertain" : "failed"}`, actor: { kind: "system" }, subject: { table: "mediaJobs", id: job._id }, data: { kind: args.outcome } });
    await stepEnded(ctx, job._id);
    return null;
  },
});

const STOPPED = "Stopped. Nothing was charged.";
const TROUBLE = "This picture or clip couldn't be made. Nothing was charged.";

export const step = internalAction({
  args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args): Promise<null> => {
    const read = await ctx.runQuery(internal.higgsfieldJobs.at, args);
    if (!read) return null;
    const { job } = read;
    const again = async (ms: number) => {
      await ctx.scheduler.runAfter(ms, internal.higgsfieldJobs.step, args);
      return null;
    };
    const end = async (outcome: "completed" | "failed" | "moderated" | "canceled" | "refused" | "unknown" | "late" | "lost_file", words: string, output?: { storageId: Id<"_storage">; contentType: string; size: number }) => {
      await ctx.runMutation(internal.higgsfieldJobs.ended, { jobId: args.jobId, outcome, words, ...(output ? { output } : {}) });
      return null;
    };

    // ── Already with Higgsfield: ask, whatever became of the ad ──
    if (job.request?.sent === "accepted") {
      if (!read.following) return null;
      return follow(ctx, job, again, end);
    }
    if (job.state === "queued") {
      const turn = await ctx.runMutation(internal.higgsfieldJobs.begin, args);
      return turn === "go" ? again(0) : turn === "wait" ? again(15_000 + Math.round(Math.random() * 5_000)) : null;
    }
    if (job.state !== "running" && job.state !== "cancel_requested") return null;

    // ── Not sent yet: price this exact request, save it, then send it ──
    if (!job.request) {
      if (job.state === "cancel_requested") return end("canceled", STOPPED);
      const allowed = await ctx.runQuery(internal.creativeProduction.mayRun, args);
      if (!allowed.ok) return end("refused", allowed.message);
      const endpoint = endpointOf(job.model);
      if (!endpoint || !higgsfieldSwitch(endpoint.kind)) return end("refused", "The premium look was switched off before this was sent. Nothing was charged.");
      let frame: string | undefined;
      if (job.kind === "video_generate") {
        const file = read.source ? await readStoredFile(ctx, read.source.storageId) : null;
        if (!file?.ok) return end("refused", file && !file.ok ? `${file.words} Nothing was charged.` : TROUBLE);
        const placed = await uploadFrame(new Uint8Array(await file.blob.arrayBuffer()), read.source!.contentType);
        if (!placed.ok) return Date.now() - job.createdAt < 10 * MINUTE && placed.retry ? again(20_000) : end("refused", TROUBLE);
        frame = placed.url;
      }
      const body = premiumBody(job as never, frame);
      const priced = await estimate(job.model, body, Date.now());
      if (!priced.ok) return Date.now() - job.createdAt < 10 * MINUTE && (priced.kind === "outage" || priced.kind === "rate_limited") ? again(30_000) : end("refused", "Its price couldn't be checked, so it wasn't sent. Nothing was charged.");
      const saved = await ctx.runMutation(internal.higgsfieldJobs.prepare, { jobId: args.jobId, body: JSON.stringify(body), estimateMicros: priced.micros, regularMicros: priced.regularMicros, at: priced.at, config: priced.config, fingerprint: bodyFingerprint(job.model, body) });
      return saved ? again(0) : end("refused", "What this takes to make changed since you approved it, so it wasn't sent. Nothing was charged. Check the new price to try again.");
    }

    // A saved request waits for its price to be fresh, unless it may already have been accepted: then only the same request may go.
    if (job.request.sent === "no") {
      if (job.state === "cancel_requested") return end("canceled", STOPPED);
      const allowed = await ctx.runQuery(internal.creativeProduction.mayRun, args);
      if (!allowed.ok) return end("refused", allowed.message);
      if (Date.now() - job.cost!.at > ESTIMATE_FRESH_MS) {
        const fresh = await estimate(job.model, JSON.parse(job.request.body), Date.now());
        if (!fresh.ok) return Date.now() - job.createdAt < PATIENCE_MS ? again(60_000) : end("refused", TROUBLE);
        if (Math.max(fresh.micros, fresh.regularMicros ?? 0) > (job.ceilingMicros ?? 0)) return end("refused", "What this takes to make changed since you approved it, so it wasn't sent. Nothing was charged. Check the new price to try again.");
      }
    }
    await openMonth(ctx, { companyId: job.companyId });
    const sending = await ctx.runMutation(internal.higgsfieldJobs.sending, args);
    if (!sending) return job.request.sent === "unknown" ? end("unknown", "We lost track of one piece of this ad, so it was stopped. Nothing was charged.") : end("canceled", STOPPED);
    if (sending.denied !== undefined) return end("refused", sending.denied);
    const { attempt, ...request } = sending;
    const answer = await submit(request);
    if (answer.kind === "accepted") {
      await ctx.runMutation(internal.higgsfieldJobs.accepted, { jobId: args.jobId, requestId: answer.requestId, correlationId: answer.correlationId, expiresAt: Date.now() + answer.expiresAfterSeconds * 1000 });
      return again(pollDelay(0, null));
    }
    if (answer.kind === "busy") {
      await ctx.runMutation(internal.higgsfieldJobs.busy, args);
      return Date.now() - job.createdAt < PATIENCE_MS ? again(answer.retryAfterMs + Math.round(Math.random() * 2_000)) : end(attempt > 1 ? "unknown" : "refused", "The premium look is busy right now, so this was stopped. Nothing was charged.");
    }
    if (answer.kind === "unknown") return again(Math.min(60_000, 3_000 * 2 ** attempt));
    // Refused outright. On a first try nothing was made; after a lost one the original may still exist, so its cost stays open.
    return attempt > 1 ? end("unknown", TROUBLE) : end("refused", TROUBLE);
  },
});

type End = (outcome: "completed" | "failed" | "moderated" | "canceled" | "late" | "lost_file", words: string, output?: { storageId: Id<"_storage">; contentType: string; size: number }) => Promise<null>;

async function follow(ctx: ActionCtx, job: Job, again: (ms: number) => Promise<null>, end: End): Promise<null> {
  const live = LIVE.includes(job.state);
  const requestId = job.providerRef!;
  const state = await readStatus(requestId);
  const counted = await ctx.runMutation(internal.higgsfieldJobs.polled, { jobId: job._id });
  const polls = counted?.polls ?? 1;
  const age = Date.now() - (job.request!.acceptedAt ?? job.createdAt);
  switch (state.state) {
    case "failed":
      return end("failed", TROUBLE);
    case "moderated":
      return end("moderated", "The picture maker's safety check turned this down. Change the description and try again. Nothing was charged.");
    case "canceled":
      return end("canceled", STOPPED);
    case "completed": {
      if (!live) return end("completed", "");
      const url = state.outputs[0]?.url;
      const file = url ? await download(url) : { ok: false as const, retry: false, words: TROUBLE };
      if (file.ok) {
        const type = sniff(file.bytes.subarray(0, 512));
        const right = job.kind === "video_generate" ? type === "video/mp4" : type === "image/png" || type === "image/jpeg" || type === "image/webp";
        if (!right) return end("lost_file", "What came back wasn't a picture or a clip. Nothing was charged.");
        const storageId = await ctx.storage.store(new Blob([file.bytes.slice().buffer], { type }));
        return end("completed", "", { storageId, contentType: type, size: file.bytes.length });
      }
      const tries = (await ctx.runMutation(internal.higgsfieldJobs.polled, { jobId: job._id, imported: true }))?.imports ?? IMPORT_TRIES;
      const gone = state.expiresAt !== null && Date.now() > state.expiresAt;
      return file.retry && tries < IMPORT_TRIES && !gone ? again(Math.min(5 * MINUTE, 5_000 * 2 ** tries)) : end("lost_file", "The finished piece couldn't be brought in. Nothing was charged.");
    }
    case "queued":
      // Stopped while it still waits its turn: it can be dropped, and Higgsfield refunds it. Once it runs, it can't.
      if (job.state !== "running" && (await cancelQueued(requestId)) === "canceled") return again(1_000);
    // falls through
    case "missing":
    case "running":
    case "unreadable": {
      // The ad has waited long enough. It ends uncharged; the request is still followed, less often, until its cost is known.
      if (live && age > PATIENCE_MS) await end("late", "This took too long, so it was stopped. Nothing was charged.");
      if (age > FOLLOW_MS) return null;
      const asked = state.state === "unreadable" ? state.retryAfterMs : null;
      return again(age > PATIENCE_MS ? Math.max(asked ?? 0, Math.min(6 * 60 * MINUTE, age / 4)) : pollDelay(polls, asked));
    }
  }
}

/** A signed notice about one request: written down once, then the next look happens now. It is believed for nothing else. */
export const noticed = internalMutation({
  args: { deliveryId: v.string(), requestId: v.string() },
  handler: async (ctx, args) => {
    if (await ctx.db.query("mediaWebhooks").withIndex("by_delivery", (q) => q.eq("deliveryId", args.deliveryId)).first()) return null;
    await ctx.db.insert("mediaWebhooks", { deliveryId: args.deliveryId, requestId: args.requestId, at: Date.now() });
    const job = await ctx.db.query("mediaJobs").withIndex("by_provider_ref", (q) => q.eq("providerRef", args.requestId)).first();
    if (job?.provider === "higgsfield" && following(job)) await ctx.scheduler.runAfter(0, internal.higgsfieldJobs.step, { jobId: job._id });
    return null;
  },
});

/** Hourly: anything sent whose cost is still open, in case its own next look was lost. */
export const reconcile = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const job of await ctx.db.query("mediaJobs").withIndex("by_cost_state", (q) => q.eq("cost.state", "unresolved").gt("createdAt", now - FOLLOW_MS)).take(200)) {
      if (job.provider === "higgsfield" && job.request?.sent === "accepted" && !LIVE.includes(job.state)) await ctx.scheduler.runAfter(0, internal.higgsfieldJobs.step, { jobId: job._id });
    }
    return null;
  },
});
