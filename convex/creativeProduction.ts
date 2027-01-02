/**
 * The steps behind an approved creative set. Internal only; the screens call convex/creativeSets.ts.
 *
 *   priced     a premium provider's own price for each request, before anyone can approve it
 *   authorize  holds every ad's credits. Selestial's records and Autumn's can't change together, so this is a list of
 *              small steps that can be run again: nothing starts until every hold is verified, and if one can't be,
 *              every other hold and every reserved picture or clip is given back.
 *   render     hands an ad's pieces to the ad renderer, follows it and stores what comes back
 *   sweep      picks up anything whose worker stopped
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { estimate, klingBody, soulBody } from "./lib/ai/higgsfield";
import { isRealWork } from "./lib/ai/media";
import { dropRender, giveFile, openRender, readRender, renderWorker, startRender, takeOutput } from "./lib/ai/renderWorker";
import { settle } from "./lib/ai/usage";
import { finishExecution } from "./lib/billing/executions";
import { reserveExecution } from "./lib/billing/reserve";
import { stableHash } from "./lib/chat/fields";
import { assetsIn, brandOf, buildManifest, manifestProblems, renderPlan } from "./lib/creative/manifest";
import { advance, closeCost, dispatch, endItem, finishSet, jobsOf, sourcesOf } from "./lib/creative/production";
import { brandColor, fingerprintOf, overCeiling } from "./lib/creative/quoting";
import { adProblem } from "./lib/creative/rights";
import { vttOf, type Manifest } from "./lib/creative/scene";
import { LIMITS, type Ratio } from "./lib/creative/spec";
import type { QuoteStep } from "./lib/creative/schema";
import { recordEvent } from "./lib/events";
import { sniff } from "./lib/files/intake";
import { readStoredFile } from "./lib/files/read";

const MINUTE = 60_000;
/** Times a render is opened again after the worker lost it, before the ad is given up. */
const RENDER_TRIES = 3;
/** The longest a render is waited for. */
const RENDER_PATIENCE_MS = 20 * MINUTE;

// ── Premium prices ───────────────────────────────────────────────────────────────────────────────

/** The body a premium step would send. A clip's first frame doesn't exist yet, so a stand-in address holds its place; the real one is priced again before it is sent. */
export function premiumBody(step: Pick<QuoteStep, "kind" | "prompt" | "params">, frameUrl = "https://example.com/first-frame.png"): Record<string, unknown> {
  const params = JSON.parse(step.params) as { aspectRatio?: "1:1" | "3:4" | "9:16"; resolution?: "1080p"; durationSeconds?: number };
  return step.kind === "video_generate" ? klingBody({ prompt: step.prompt, imageUrl: frameUrl, seconds: params.durationSeconds ?? 6 }) : soulBody({ prompt: step.prompt, aspectRatio: params.aspectRatio ?? "1:1", resolution: params.resolution ?? "1080p" });
}
/** Names one exact request apart from where its first frame happens to be. */
export const bodyFingerprint = (endpoint: string, body: Record<string, unknown>) => stableHash({ endpoint, ...body, image_url: body.image_url ? "frame" : undefined });

export const checking = internalQuery({
  args: { quoteId: v.id("creativeQuotes") },
  handler: async (ctx, args) => {
    const quote = await ctx.db.get(args.quoteId);
    if (quote?.state !== "checking") return null;
    const steps = new Map(quote.lines.filter((line) => line.status === "ready").flatMap((line) => line.steps.filter((step) => step.provider === "higgsfield").map((step) => [step.key, step] as const)));
    return [...steps.values()];
  },
});

export const price = internalAction({
  args: { quoteId: v.id("creativeQuotes") },
  handler: async (ctx, args): Promise<null> => {
    const steps = await ctx.runQuery(internal.creativeProduction.checking, args);
    if (!steps) return null;
    const answers: { key: string; micros: number | null; regularMicros: number | null; at: number; config: string; fingerprint: string }[] = [];
    for (const step of steps) {
      const body = premiumBody(step);
      const answer = await estimate(step.model, body, Date.now());
      answers.push({ key: step.key, micros: answer.ok ? answer.micros : null, regularMicros: answer.ok ? answer.regularMicros : null, at: Date.now(), config: answer.ok ? answer.config : "none", fingerprint: bodyFingerprint(step.model, body) });
    }
    await ctx.runMutation(internal.creativeProduction.priced, { quoteId: args.quoteId, answers });
    return null;
  },
});

export const priced = internalMutation({
  args: { quoteId: v.id("creativeQuotes"), answers: v.array(v.object({ key: v.string(), micros: v.union(v.number(), v.null()), regularMicros: v.union(v.number(), v.null()), at: v.number(), config: v.string(), fingerprint: v.string() })) },
  handler: async (ctx, args) => {
    const quote = await ctx.db.get(args.quoteId);
    if (quote?.state !== "checking") return null;
    const byKey = new Map(args.answers.map((row) => [row.key, row]));
    const lines = quote.lines.map((line) => {
      if (line.status !== "ready") return line;
      const steps = line.steps.map((step): QuoteStep => {
        const answer = byKey.get(step.key);
        return answer ? { ...step, estimateMicros: answer.micros, regularMicros: answer.regularMicros ?? step.regularMicros, estimateLabel: answer.micros === null ? "UNKNOWN" : "ESTIMATED", quoted: { at: answer.at, config: answer.config, fingerprint: answer.fingerprint } } : step;
      });
      const unpriced = steps.some((step) => step.provider === "higgsfield" && step.estimateMicros === null);
      const next = { ...line, steps };
      if (!unpriced && !overCeiling(quote.rateCard, next)) return next;
      return { ...next, status: "unavailable" as const, credits: 0, rate: 0, problems: [{ words: unpriced ? "The premium look couldn't be priced just now. Try again, or use standard." : "The premium look isn't available for this ad right now. Standard is.", fix: "edit" as const }] };
    });
    const unique = new Map(lines.filter((line) => line.status === "ready").flatMap((line) => line.steps.map((step) => [step.key, step] as const)));
    const totals = { lines, credits: lines.reduce((sum, line) => sum + line.credits, 0), images: [...unique.values()].reduce((sum, step) => sum + step.images, 0), videos: [...unique.values()].reduce((sum, step) => sum + step.videos, 0) };
    await ctx.db.patch(quote._id, { ...totals, state: "open", fingerprint: fingerprintOf(quote.companyId, JSON.stringify(quote.scope), { ...totals, rateCard: quote.rateCard, env: quote.env }), updatedAt: Date.now() });
    return null;
  },
});

// ── Holding the credits ──────────────────────────────────────────────────────────────────────────

export const holds = internalQuery({
  args: { quoteId: v.id("creativeQuotes") },
  handler: async (ctx, args) => {
    const quote = await ctx.db.get(args.quoteId);
    if (quote?.state !== "claimed" || quote.scope.kind !== "set") return null;
    const items = (await ctx.db.query("creativeItems").withIndex("by_set", (q) => q.eq("setId", (quote.scope as { setId: Id<"creativeSets"> }).setId)).take(100)).filter((item) => item.quoteId === quote._id && item.state === "authorizing");
    return items.map((item) => item.executionId).filter((id): id is Id<"aiExecutions"> => id !== undefined);
  },
});

/** Holds each ad's credits in turn. The first that can't be verified gives everything back. Safe to run again. */
export const authorize = internalAction({
  args: { quoteId: v.id("creativeQuotes") },
  handler: async (ctx, args): Promise<null> => {
    const executions = await ctx.runQuery(internal.creativeProduction.holds, args);
    if (!executions) return null;
    for (const executionId of executions) {
      const held = await reserveExecution(ctx, executionId);
      if (!held.ok) {
        await ctx.runMutation(internal.creativeProduction.release, { quoteId: args.quoteId, words: held.message });
        return null;
      }
    }
    await ctx.runMutation(internal.creativeProduction.authorized, args);
    return null;
  },
});

/** Gives back every hold, every reserved picture and clip, and returns the ads to the plan as they were. */
async function giveBack(ctx: MutationCtx, quote: Doc<"creativeQuotes">, words: string) {
  if (quote.scope.kind !== "set") return;
  const now = Date.now();
  await ctx.db.patch(quote._id, { state: "released", notice: words, updatedAt: now });
  for (const job of await jobsOf(ctx, quote._id)) {
    if (job.state !== "waiting") continue;
    await ctx.db.patch(job._id, { state: "cancelled", error: "Its credits weren't held, so nothing was sent.", finishedAt: now });
    await settle(ctx, job, { images: 0, videos: 0 });
  }
  const setId = quote.scope.setId;
  for (const item of await ctx.db.query("creativeItems").withIndex("by_set", (q) => q.eq("setId", setId)).take(100)) {
    if (item.quoteId !== quote._id || item.state !== "authorizing") continue;
    if (item.executionId) await finishExecution(ctx, item.executionId, { ended: "canceled" });
    await ctx.db.patch(item._id, { state: item.version > 0 ? "delivered" : "planned", executionId: undefined, updatedAt: now });
  }
  await ctx.db.patch(setId, { state: "planning", notice: words, updatedAt: now });
  await finishSet(ctx, setId);
}

export const release = internalMutation({
  args: { quoteId: v.id("creativeQuotes"), words: v.string() },
  handler: async (ctx, args) => {
    const quote = await ctx.db.get(args.quoteId);
    if (quote?.state === "claimed") await giveBack(ctx, quote, args.words);
    return null;
  },
});

/** Starts the work, only if every hold is verified at this moment. */
export const authorized = internalMutation({
  args: { quoteId: v.id("creativeQuotes") },
  handler: async (ctx, args) => {
    const quote = await ctx.db.get(args.quoteId);
    if (quote?.state !== "claimed" || quote.scope.kind !== "set") return null;
    const setId = quote.scope.setId;
    const items = (await ctx.db.query("creativeItems").withIndex("by_set", (q) => q.eq("setId", setId)).take(100)).filter((item) => item.quoteId === quote._id && item.state === "authorizing");
    const now = Date.now();
    for (const item of items) {
      const execution = item.executionId ? await ctx.db.get(item.executionId) : null;
      if (item.executionId && (execution?.state !== "reserved" || (execution.lockExpiresAt ?? 0) <= now)) {
        await giveBack(ctx, quote, "Your credits couldn't be held for every ad, so nothing was started and nothing was charged.");
        return null;
      }
    }
    await ctx.db.patch(quote._id, { state: "authorized", authorizedAt: now, updatedAt: now });
    await ctx.db.patch(setId, { state: "producing", notice: undefined, updatedAt: now });
    for (const item of items) await ctx.db.patch(item._id, { state: "making", problem: undefined, updatedAt: now });
    for (const job of await jobsOf(ctx, quote._id)) if (job.state === "waiting" && !job.set!.after.length) await dispatch(ctx, job);
    // An ad that needs nothing new goes straight to being put together.
    for (const item of items) await ctx.scheduler.runAfter(0, internal.creativeProduction.advanceItem, { itemId: item._id });
    await recordEvent(ctx, { companyId: quote.companyId, type: "creative.set_started", actor: quote.claimedBy ? { kind: "member", memberId: quote.claimedBy } : { kind: "system" }, subject: { table: "creativeSets", id: setId }, data: { ads: items.length, credits: quote.credits } });
    return null;
  },
});

export const advanceItem = internalMutation({
  args: { itemId: v.id("creativeItems") },
  handler: async (ctx, args) => {
    await advance(ctx, args.itemId);
    return null;
  },
});

/**
 * Whether one piece may be sent now: an ad still wants it, that ad's credits are still held, and nothing in it is real
 * work going to a generator. Asked right before every request that could cost money.
 */
export const mayRun = internalQuery({
  args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args): Promise<{ ok: true } | { ok: false; message: string }> => {
    const job = await ctx.db.get(args.jobId);
    if (!job?.set) return { ok: false, message: "This piece is no longer needed." };
    const now = Date.now();
    let wanted = false;
    let held = false;
    for (const itemId of job.set.itemIds) {
      const item = await ctx.db.get(itemId);
      if (!item || item.quoteId !== job.set.quoteId || (item.state !== "making" && item.state !== "rendering")) continue;
      wanted = true;
      const execution = item.executionId ? await ctx.db.get(item.executionId) : null;
      if (!item.executionId || (execution?.state === "reserved" && (execution.lockExpiresAt ?? 0) > now + MINUTE)) held = true;
    }
    if (!wanted) return { ok: false, message: "This was stopped before it was sent. Nothing was charged." };
    if (!held) return { ok: false, message: "The credits held for this ad ran out of time before it could be made. Nothing was charged. Approve it again to make it." };
    if (job.kind !== "ad_render") {
      for (const sourceId of job.sources) {
        const source = await ctx.db.get(sourceId);
        if (!source || source.companyId !== job.companyId || (await isRealWork(ctx, source))) return { ok: false, message: "Real job photos are never sent to a picture maker, so this wasn't sent. Nothing was charged." };
      }
    }
    return { ok: true };
  },
});

// ── Putting an ad together ───────────────────────────────────────────────────────────────────────

/** Claims a render and works out what to draw, from the records as they are now. */
export const renderInput = internalMutation({
  args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job?.set || job.kind !== "ad_render" || (job.state !== "queued" && job.state !== "running")) return null;
    const item = await ctx.db.get(job.set.itemIds[0]);
    const set = await ctx.db.get(job.set.setId);
    const company = await ctx.db.get(job.companyId);
    const now = Date.now();
    const stop = async (words: string) => {
      await ctx.db.patch(job._id, { state: "failed", error: words, errorKind: "business_refusal", finishedAt: now });
      if (item) await endItem(ctx, item, "failed", words);
      return null;
    };
    if (!item || !set || !company || item.renderJobId !== job._id || item.state !== "rendering") {
      await ctx.db.patch(job._id, { state: "cancelled", finishedAt: now, error: "Stopped." });
      return null;
    }
    if (now - job.createdAt > RENDER_PATIENCE_MS || job.attempts >= RENDER_TRIES) return stop("Putting this ad together kept failing, so it was stopped. Nothing was charged.");
    const kinds = new Map<string, Doc<"mediaAssets">["kind"]>();
    const files: { id: Id<"mediaAssets">; storageId: Id<"_storage"> }[] = [];
    const logo = set.brief.logoAssetId ? await ctx.db.get(set.brief.logoAssetId) : null;
    const logoOk = logo && (await adProblem(ctx, logo, job.companyId)) === null && logo.kind !== "video" && logo.kind !== "audio";
    const voice = item.format === "narrated" && item.voice?.script === item.content.narration ? await ctx.db.get(item.voice.assetId) : null;
    for (const id of [...new Set([...job.sources, ...(logoOk ? [logo._id] : []), ...(voice ? [voice._id] : [])])]) {
      const asset = await ctx.db.get(id);
      const problem = await adProblem(ctx, asset, job.companyId);
      if (problem || !asset) return stop(`${problem ?? "A picture in this ad is gone."} Nothing was charged.`);
      kinds.set(asset._id, asset.kind);
      files.push({ id: asset._id, storageId: asset.storageId });
    }
    if (item.format === "narrated" && !voice?.timing) return stop("The voice for this ad is missing. Nothing was charged.");
    const brand = brandOf({ name: company.name, color: await brandColor(ctx, company._id), logoAssetId: logoOk ? logo._id : null });
    const manifests = item.content.ratios.map((ratio) => buildManifest({ format: item.format, content: item.content, ratio, brand, kinds, audio: voice?.timing ? { assetId: voice._id, durationMs: voice.timing.durationMs } : null, captions: voice?.timing?.captions ?? [] }));
    const problems = [...new Set(manifests.flatMap((manifest) => manifestProblems(manifest, LIMITS.maxVideoSeconds)))];
    if (problems.length) return stop(`${problems[0]} Nothing was charged.`);
    await ctx.db.patch(job._id, { state: "running", attempts: job.attempts + 1, heartbeatAt: now, params: JSON.stringify({ manifests }) });
    return { files: files.filter((file) => manifests.some((manifest) => assetsIn(manifest).includes(file.id))), plans: manifests.map((manifest, index) => renderPlan(manifest, `r${index}`)) };
  },
});

export const renderAt = internalQuery({
  args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    return job && job.kind === "ad_render" ? { state: job.state, createdAt: job.createdAt, startedAt: job.providerRef ? Number(job.providerRef) : null, manifests: (JSON.parse(job.params) as { manifests?: Manifest[] }).manifests ?? [], polls: job.request?.polls ?? 0 } : null;
  },
});

export const renderBeat = internalMutation({
  args: { jobId: v.id("mediaJobs"), started: v.optional(v.boolean()), again: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.state !== "running") return null;
    await ctx.db.patch(job._id, { heartbeatAt: Date.now(), ...(args.started ? { providerRef: String(Date.now()) } : {}), ...(args.again ? { providerRef: undefined, state: "queued" as const } : {}) });
    return null;
  },
});

/** One step of a render: open and hand over, or look and wait, or take the result. Each run can be repeated. */
export const renderStep = internalAction({
  args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args): Promise<null> => {
    const at = await ctx.runQuery(internal.creativeProduction.renderAt, args);
    if (!at || (at.state !== "queued" && at.state !== "running")) return null;
    const worker = renderWorker();
    const key = `j${args.jobId}`;
    const later = (ms: number) => ctx.scheduler.runAfter(ms, internal.creativeProduction.renderStep, args).then(() => null);
    if (!worker) {
      await ctx.runMutation(internal.creativeProduction.renderFailed, { jobId: args.jobId, words: "Selestial can't put ads together right now. Nothing was charged." });
      return null;
    }
    if (at.startedAt === null) {
      const input = await ctx.runMutation(internal.creativeProduction.renderInput, args);
      if (!input) return null;
      const opened = await openRender(worker, key, input.plans);
      if (opened.ok) {
        let given = true;
        for (const id of opened.needs) {
          const file = input.files.find((row) => row.id === id);
          const read = file ? await readStoredFile(ctx, file.storageId) : null;
          if (read && !read.ok) {
            await ctx.runMutation(internal.creativeProduction.renderFailed, { jobId: args.jobId, words: `${read.words} Nothing was charged.` });
            return null;
          }
          given = given && read !== null && read.ok && (await giveFile(worker, key, id, read.blob));
        }
        if (given && (await startRender(worker, key))) {
          await ctx.runMutation(internal.creativeProduction.renderBeat, { jobId: args.jobId, started: true });
          return later(3_000);
        }
      } else if (!opened.retry) {
        await ctx.runMutation(internal.creativeProduction.renderFailed, { jobId: args.jobId, words: "This ad couldn't be put together. Nothing was charged." });
        return null;
      }
      await ctx.runMutation(internal.creativeProduction.renderBeat, { jobId: args.jobId, again: true });
      return later(20_000);
    }
    if (Date.now() - at.createdAt > RENDER_PATIENCE_MS) {
      await ctx.runMutation(internal.creativeProduction.renderFailed, { jobId: args.jobId, words: "Putting this ad together took too long, so it was stopped. Nothing was charged." });
      return null;
    }
    const state = await readRender(worker, key);
    if (state.state === "failed") {
      await ctx.runMutation(internal.creativeProduction.renderFailed, { jobId: args.jobId, words: `${state.words} Nothing was charged.` });
      return null;
    }
    if (state.state !== "done") {
      // A worker that restarted lost its files: they are handed over again, a few times at most.
      await ctx.runMutation(internal.creativeProduction.renderBeat, { jobId: args.jobId, again: state.state === "missing" });
      return later(state.state === "unreachable" ? 15_000 : 4_000);
    }
    const outputs: { storageId: Id<"_storage">; contentType: string; size: number; plan: number; slide: number | null; width: number; height: number; durationMs: number }[] = [];
    let wrong = false;
    for (const output of state.outputs) {
      const named = /^r(\d+)(?:-(\d+))?\.(png|mp4)$/.exec(output.name);
      const manifest = named ? at.manifests[Number(named[1])] : undefined;
      const bytes = manifest ? await takeOutput(worker, key, output.name) : null;
      const type = named?.[3] === "mp4" ? "video/mp4" : "image/png";
      // The file itself is checked, not what the worker says about it: its kind, its size on screen and its length.
      if (!manifest || !bytes || sniff(bytes.subarray(0, 512)) !== type || output.width !== manifest.width || output.height !== manifest.height || (manifest.kind === "video" && Math.abs(output.durationMs - manifest.durationMs) > 350)) {
        wrong = true;
        break;
      }
      outputs.push({ storageId: await ctx.storage.store(new Blob([bytes.slice().buffer], { type })), contentType: type, size: bytes.length, plan: Number(named![1]), slide: named![2] === undefined ? null : Number(named![2]), width: output.width, height: output.height, durationMs: output.durationMs });
    }
    const wanted = at.manifests.reduce((sum, manifest) => sum + (manifest.kind === "carousel" ? manifest.scenes.length : 1), 0);
    if (wrong || outputs.length !== wanted) {
      for (const output of outputs) await ctx.storage.delete(output.storageId);
      await ctx.runMutation(internal.creativeProduction.renderFailed, { jobId: args.jobId, words: "The finished file wasn't right, so it wasn't kept. Nothing was charged." });
    } else await ctx.runMutation(internal.creativeProduction.deliver, { jobId: args.jobId, outputs });
    await dropRender(worker, key);
    return null;
  },
});

export const renderFailed = internalMutation({
  args: { jobId: v.id("mediaJobs"), words: v.string() },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job?.set || (job.state !== "running" && job.state !== "queued")) return null;
    await ctx.db.patch(job._id, { state: "failed", error: args.words, errorKind: "outage", finishedAt: Date.now() });
    // The worker's own time is a cost whether or not an ad came of it.
    if (job.attempts > 0) await closeCost(ctx, job, { outcome: "ok", units: {}, micros: null, errorKind: "render_failed" });
    const item = await ctx.db.get(job.set.itemIds[0]);
    if (item && item.renderJobId === job._id) await endItem(ctx, item, "failed", args.words);
    return null;
  },
});

/** Microdollars per second of render, from the worker's own hosting bill (RENDER_MICROS_PER_SECOND). Unset: unknown. */
const renderRate = () => {
  const value = Number(process.env.RENDER_MICROS_PER_SECOND);
  return Number.isInteger(value) && value > 0 ? value : null;
};

/** Stores a finished ad and settles its credits, once. Permission is checked one last time before anything is kept. */
export const deliver = internalMutation({
  args: { jobId: v.id("mediaJobs"), outputs: v.array(v.object({ storageId: v.id("_storage"), contentType: v.string(), size: v.number(), plan: v.number(), slide: v.union(v.number(), v.null()), width: v.number(), height: v.number(), durationMs: v.number() })) },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    const item = job?.set ? await ctx.db.get(job.set.itemIds[0]) : null;
    const now = Date.now();
    const discard = async () => {
      for (const output of args.outputs) await ctx.storage.delete(output.storageId);
      return null;
    };
    if (!job?.set || job.state !== "running" || !item || item.renderJobId !== job._id || item.state !== "rendering") return discard();
    const { manifests } = JSON.parse(job.params) as { manifests: Manifest[] };
    for (const id of new Set(manifests.flatMap((manifest) => sourcesOf(ctx, manifest)))) {
      const problem = await adProblem(ctx, await ctx.db.get(id), job.companyId);
      if (!problem) continue;
      await discard();
      await ctx.db.patch(job._id, { state: "failed", error: problem, errorKind: "business_refusal", finishedAt: now });
      await endItem(ctx, item, "failed", `${problem} Nothing was charged.`);
      return null;
    }
    const version = item.version + 1;
    const seconds = Math.ceil(args.outputs.reduce((sum, output) => sum + output.durationMs, 0) / 1000);
    const assets: Id<"mediaAssets">[] = [];
    for (const output of args.outputs) {
      const manifest = manifests[output.plan];
      const video = manifest.kind === "video";
      assets.push(
        await ctx.db.insert("mediaAssets", {
          companyId: job.companyId,
          kind: video ? "video" : "image",
          origin: "composed",
          storageId: output.storageId,
          contentType: output.contentType,
          size: output.size,
          label: `${item.content.title}${manifests.length > 1 ? ` · ${manifest.ratio}` : ""}${output.slide !== null ? ` · ${output.slide + 1}` : ""}`.slice(0, 120),
          sources: sourcesOf(ctx, manifest),
          layout: JSON.stringify(manifest),
          ad: { setId: item.setId, itemId: item._id, version, ratio: manifest.ratio as Ratio, code: item.code, width: output.width, height: output.height, durationMs: output.durationMs, ...(output.slide !== null ? { slide: output.slide } : {}) },
          ...(manifest.captions.length ? { captions: vttOf(manifest.captions) } : {}),
          createdBy: job.requestedBy,
          createdAt: now,
        }),
      );
    }
    await ctx.db.patch(job._id, { state: "completed", outputs: assets, finishedAt: now });
    const rate = renderRate();
    await closeCost(ctx, job, { outcome: "ok", units: { renderSeconds: seconds }, micros: rate === null ? null : rate * Math.max(1, seconds) });
    // One finished ad, charged once at the price approved. Work done after its hold ended is delivered and not charged.
    if (item.executionId) await finishExecution(ctx, item.executionId, { completedUnits: 1 });
    await ctx.db.patch(item._id, { state: "delivered", version, outputs: assets, deliveredRevision: item.revision, problem: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId: job.companyId, type: "creative.ad_delivered", actor: { kind: "system" }, subject: { table: "creativeItems", id: item._id }, data: { version, files: assets.length } });
    await finishSet(ctx, item.setId);
    return null;
  },
});

// ── Recovery ─────────────────────────────────────────────────────────────────────────────────────

/** Every few minutes: quotes nobody approved, approvals whose holds stopped part-way, and ads whose next step was lost. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const state of ["open", "checking"] as const) {
      for (const quote of await ctx.db.query("creativeQuotes").withIndex("by_state_updated", (q) => q.eq("state", state).lt("updatedAt", now - 10 * MINUTE)).take(100)) if (quote.expiresAt < now) await ctx.db.patch(quote._id, { state: "expired", updatedAt: now });
    }
    for (const quote of await ctx.db.query("creativeQuotes").withIndex("by_state_updated", (q) => q.eq("state", "claimed").lt("updatedAt", now - 4 * MINUTE)).take(50)) {
      // Asked again twice; a third time everything is given back rather than left half held.
      if (now - (quote.claimedAt ?? now) > 15 * MINUTE) await giveBack(ctx, quote, "Your credits couldn't be held in time, so nothing was started and nothing was charged.");
      else {
        await ctx.db.patch(quote._id, { updatedAt: now });
        await ctx.scheduler.runAfter(0, internal.creativeProduction.authorize, { quoteId: quote._id });
      }
    }
    for (const item of await ctx.db.query("creativeItems").withIndex("by_state_updated", (q) => q.eq("state", "making").lt("updatedAt", now - 10 * MINUTE)).take(100)) await ctx.scheduler.runAfter(0, internal.creativeProduction.advanceItem, { itemId: item._id });
    // A queued piece whose start was lost is sent on again. One already claimed isn't touched (convex/media.ts sweep follows it).
    for (const job of await ctx.db.query("mediaJobs").withIndex("by_state_heartbeat", (q) => q.eq("state", "queued").lt("heartbeatAt", now - 10 * MINUTE)).take(100)) {
      if (!job.set) continue;
      await ctx.db.patch(job._id, { heartbeatAt: now });
      await dispatch(ctx, job);
    }
    for (const row of await ctx.db.query("mediaWebhooks").withIndex("by_at", (q) => q.lt("at", now - 14 * 24 * 60 * MINUTE)).take(200)) await ctx.db.delete(row._id);
    return null;
  },
});

