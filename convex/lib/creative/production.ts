/**
 * Making approved ads: what happens when a piece finishes or fails, when an ad is ready to be put together, and what each
 * costs. Every change here is one database transaction, and each can run twice without doing anything twice.
 *
 * A customer pays for a finished ad and nothing else. What a piece cost Selestial is recorded on its own, whether or not
 * the ad was ever finished, and a cost that isn't known yet is marked unresolved, never zero.
 */
import { leave, release, settle as settleSpend } from "../aiBudget/ledger";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { REGISTRY, type Capability } from "../ai/registry";
import type { JobCost } from "../ai/schema";
import { reconcileUsage, recordUsage, settle, type UsageInput } from "../ai/usage";
import { finishExecution } from "../billing/executions";
import { recordEvent } from "../events";
import { assetsIn, shotAsset } from "./manifest";
import type { Manifest } from "./scene";
import { ACTIVE_ITEM } from "./spec";

export type Job = Doc<"mediaJobs">;
type Item = Doc<"creativeItems">;
const DONE: readonly Job["state"][] = ["completed", "failed", "uncertain", "cancelled"];
export const isDone = (job: Pick<Job, "state">) => DONE.includes(job.state);

export const jobsOf = (ctx: MutationCtx, quoteId: Id<"creativeQuotes">) => ctx.db.query("mediaJobs").withIndex("by_quote", (q) => q.eq("set.quoteId", quoteId)).take(500);

/** Sends one queued piece to the worker that makes it. */
export async function dispatch(ctx: MutationCtx, job: Job, delayMs = 0): Promise<void> {
  if (job.state === "waiting") await ctx.db.patch(job._id, { state: "queued", heartbeatAt: Date.now() });
  await ctx.scheduler.runAfter(delayMs, job.kind === "ad_render" ? internal.creativeProduction.renderStep : job.provider === "higgsfield" ? internal.higgsfieldJobs.step : internal.media.run, { jobId: job._id });
}

/** Records what a finished piece cost, once: on the job, and in the cost record every other AI cost is in. */
export async function closeCost(ctx: MutationCtx, job: Job, end: { outcome: "ok" | "error" | "uncertain"; units: UsageInput["units"]; raw?: string; errorKind?: string; micros?: number | null }): Promise<void> {
  const row = await ctx.db.get(job._id);
  if (!row?.set || row.usageId) return;
  const before: JobCost = row.cost ?? { state: "none", estimateMicros: null, regularMicros: null, at: Date.now() };
  const item = await ctx.db.get(row.set.itemIds[0]);
  const execution = item?.executionId ? await ctx.db.get(item.executionId) : null;
  // Unknown stays null here; the expected figure is used only for work that may have billed.
  const micros = end.outcome === "error" ? 0 : end.micros !== undefined ? end.micros : before.estimateMicros;
  const usageId = await recordUsage(ctx, { companyId: row.companyId, memberId: row.requestedBy, feature: row.kind, capability: row.capability as Capability, model: { ...REGISTRY[row.capability as Capability].primary, provider: row.provider as never, model: row.model }, jobId: row._id, units: end.units, ...(micros !== null || end.outcome === "error" ? { estimatedMicros: micros } : {}), raw: end.raw ? JSON.parse(end.raw) : undefined, outcome: end.outcome, errorKind: end.errorKind });
  const recorded = (await ctx.db.get(usageId))!.estimatedMicros;
  await ctx.db.patch(usageId, { agent: "studio", ...(execution ? { task: execution.task, executionId: execution._id, env: execution.env } : {}), ...(row.providerRef ? { requestId: row.providerRef } : {}) });
  if (row.spendId) {
    // The ledger follows the same ending: billed at the price the provider gave, never billed, or not known yet.
    if (end.outcome === "ok" && recorded !== null) await settleSpend(ctx, { attemptId: row.spendId, micros: Math.ceil(recorded), evidence: "provider_finished" }, Date.now());
    else if (end.outcome === "error") await release(ctx, row.spendId, "provider_did_not_bill", Date.now());
    else await leave(ctx, row.spendId, { why: "provider_outcome_unknown" }, Date.now());
  }
  await ctx.db.patch(row._id, { usageId, cost: { ...before, state: end.outcome === "ok" ? "estimated" : end.outcome === "uncertain" ? "unresolved" : row.providerRef ? "refunded" : "none", micros: recorded, at: Date.now() } });
}

/** What an unresolved or estimated cost turned out to be. Replaces the figure; never adds a second one. */
export async function resolveCost(ctx: MutationCtx, job: Job, state: "estimated" | "measured" | "refunded", micros: number, note?: string): Promise<void> {
  if (!job.cost || (job.cost.state === state && job.cost.micros === micros)) return;
  await ctx.db.patch(job._id, { cost: { ...job.cost, state, micros, at: Date.now(), ...(note ? { note } : {}) } });
  if (job.usageId) await reconcileUsage(ctx, job.usageId, micros);
  if (job.spendId) await (state === "refunded" ? release(ctx, job.spendId, "provider_did_not_bill", Date.now()) : settleSpend(ctx, { attemptId: job.spendId, micros: Math.ceil(micros), evidence: "provider_finished" }, Date.now()));
}

/** A piece finished or stopped: its result goes to every ad waiting on it, and whatever was waiting for it starts. */
export async function stepEnded(ctx: MutationCtx, jobId: Id<"mediaJobs">): Promise<void> {
  const job = await ctx.db.get(jobId);
  if (!job?.set || !isDone(job) || job.kind === "ad_render") return;
  const now = Date.now();
  const made = job.state === "completed" ? job.outputs[0] : undefined;
  if (made) {
    for (const itemId of job.set.itemIds) {
      const item = await ctx.db.get(itemId);
      if (!item) continue;
      // Only a shot still asking for exactly this gets it: one edited meanwhile keeps its new words.
      const shots = item.content.shots.map((shot) => ((shot.source.kind === "image" && job.kind === "image_generate") || (shot.source.kind === "clip" && job.kind === "video_generate")) && shot.source.prompt === job.prompt && shot.made?.prompt !== job.prompt ? { ...shot, made: { assetId: made, prompt: job.prompt } } : shot);
      await ctx.db.patch(item._id, { content: { ...item.content, shots }, ...(job.kind === "speech_generate" && item.content.narration === job.prompt ? { voice: { assetId: made, script: job.prompt } } : {}), updatedAt: now });
    }
  }
  const all = await jobsOf(ctx, job.set.quoteId);
  const byId = new Map(all.map((row) => [row._id, row]));
  for (const row of all) {
    if (row.state !== "waiting" || !row.set!.after.includes(job._id)) continue;
    const before = row.set!.after.map((id) => byId.get(id));
    if (before.every((dep) => dep?.state === "completed")) {
      await ctx.db.patch(row._id, { sources: before.flatMap((dep) => dep!.outputs.slice(0, 1)) });
      await dispatch(ctx, row);
    }
  }
  for (const itemId of job.set.itemIds) await advance(ctx, itemId);
}

/** Moves an ad on when all its pieces are in, or ends it when one can't be made. */
export async function advance(ctx: MutationCtx, itemId: Id<"creativeItems">): Promise<void> {
  const item = await ctx.db.get(itemId);
  if (!item || item.state !== "making" || !item.quoteId) return;
  const mine = (await jobsOf(ctx, item.quoteId)).filter((job) => job.set!.itemIds.includes(item._id) && job.kind !== "ad_render");
  const broken = mine.find((job) => job.state === "failed" || job.state === "uncertain" || job.state === "cancelled");
  if (broken) return endItem(ctx, item, "failed", broken.error ?? "One of its pieces couldn't be made.");
  if (mine.some((job) => !isDone(job))) return;
  const quote = (await ctx.db.get(item.quoteId))!;
  const now = Date.now();
  const model = REGISTRY.ad_render.primary;
  const jobId = await ctx.db.insert("mediaJobs", {
    companyId: item.companyId,
    requestedBy: quote.claimedBy ?? quote.createdBy,
    kind: "ad_render",
    capability: "ad_render",
    provider: model.provider,
    model: model.model,
    prompt: item.content.title,
    promptVersion: item.revision,
    sources: [...new Set(item.content.shots.map(shotAsset).filter((id): id is string => id !== null))].map((id) => ctx.db.normalizeId("mediaAssets", id)!),
    params: "{}",
    state: "queued",
    attempts: 0,
    reserved: { images: 0, videos: 0 },
    settled: true,
    outputs: [],
    set: { setId: item.setId, quoteId: item.quoteId, itemIds: [item._id], step: "render", after: [] },
    cost: { state: "none", estimateMicros: null, regularMicros: null, at: now },
    heartbeatAt: now,
    createdAt: now,
  });
  await ctx.db.patch(item._id, { state: "rendering", renderJobId: jobId, updatedAt: now });
  await dispatch(ctx, (await ctx.db.get(jobId))!);
}

/**
 * An ad that won't be finished: its credits go back, nothing is charged, and its other pieces stop if no other ad needs
 * them. Work already sent keeps being followed so its cost is known. Its finished neighbors are untouched.
 */
export async function endItem(ctx: MutationCtx, item: Item, state: "failed" | "canceled", words: string): Promise<void> {
  if (!ACTIVE_ITEM.includes(item.state)) return;
  const now = Date.now();
  await ctx.db.patch(item._id, { state, problem: words.slice(0, 400), renderJobId: undefined, updatedAt: now });
  if (item.executionId) await finishExecution(ctx, item.executionId, { ended: state });
  if (item.quoteId) {
    for (const job of await jobsOf(ctx, item.quoteId)) {
      if (isDone(job) || !job.set!.itemIds.includes(item._id)) continue;
      const others = await Promise.all(job.set!.itemIds.filter((id) => id !== item._id).map((id) => ctx.db.get(id)));
      if (others.some((other) => other && ACTIVE_ITEM.includes(other.state) && other.quoteId === item.quoteId)) continue;
      if (job.state === "waiting" || (job.state === "queued" && !job.request)) {
        await ctx.db.patch(job._id, { state: "cancelled", error: "Stopped before anything was sent.", finishedAt: now });
        await settle(ctx, job, { images: 0, videos: 0 });
      } else if (job.cancelRequestedAt === undefined) {
        // With a provider already: asked to stop, and followed until its cost is known.
        await ctx.db.patch(job._id, { state: "cancel_requested", cancelRequestedAt: now });
        if (job.provider === "higgsfield") await ctx.scheduler.runAfter(0, internal.higgsfieldJobs.step, { jobId: job._id });
      }
    }
  }
  await recordEvent(ctx, { companyId: item.companyId, type: `creative.ad_${state}`, actor: { kind: "system" }, subject: { table: "creativeItems", id: item._id } });
  await finishSet(ctx, item.setId);
}

/** A set with nothing left on the way is ready to look at, whatever finished. */
export async function finishSet(ctx: MutationCtx, setId: Id<"creativeSets">): Promise<void> {
  const set = await ctx.db.get(setId);
  if (!set || (set.state !== "producing" && set.state !== "authorizing")) return;
  const items = await ctx.db.query("creativeItems").withIndex("by_set", (q) => q.eq("setId", setId)).take(100);
  if (items.some((item) => ACTIVE_ITEM.includes(item.state))) return;
  const done = items.some((item) => !item.removed && item.version > 0);
  await ctx.db.patch(setId, { state: done ? "ready" : "planning", updatedAt: Date.now() });
}

/** The assets an ad was put together from, for its record. */
export const sourcesOf = (ctx: MutationCtx, manifest: Manifest): Id<"mediaAssets">[] => assetsIn(manifest).map((id) => ctx.db.normalizeId("mediaAssets", id)).filter((id): id is Id<"mediaAssets"> => id !== null);
