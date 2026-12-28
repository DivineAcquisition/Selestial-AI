/**
 * One picture or clip on its own, on the same quote a set uses (docs/marketing/09-creative-sets.md, "One quote"): the
 * server prices it, the person approves that quote, and it is worked out again and compared before anything is queued.
 * A second press finds the first one's job.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { planGeneration, queueGeneration, type GenerationRequest } from "../ai/media";
import { pricing } from "../billing/access";
import { stableHash } from "../chat/fields";
import { notFound, userError } from "../errors";
import { fingerprintOf } from "./quoting";
import { rightsOf } from "./rights";
import type { QuoteLine } from "./schema";

const QUOTE_MS = 30 * 60_000;

async function buildSingle(ctx: MutationCtx, input: GenerationRequest) {
  const plan = await planGeneration(ctx, input);
  const price = pricing(plan.task, plan.units, plan.variant);
  if (!price.ok) throw userError(price.message, "limit");
  const stamps = [];
  for (const id of plan.sources) {
    const asset = await ctx.db.get(id);
    if (asset) stamps.push((await rightsOf(ctx, asset)).stamp);
  }
  const request = stableHash([input.kind, plan.prompt, plan.params, plan.sources]);
  const line: QuoteLine = {
    revision: 0,
    title: plan.prompt.slice(0, 60),
    status: "ready",
    problems: [],
    task: plan.task,
    variant: JSON.stringify(plan.variant),
    rate: price.rate,
    credits: price.credits,
    steps: [{ key: `single:${request}`, shot: "single", kind: input.kind, capability: plan.capability, provider: plan.model.provider, model: plan.model.model, prompt: plan.prompt, params: JSON.stringify(plan.params), after: [], images: plan.want.images, videos: plan.want.videos, estimateMicros: null, regularMicros: null, estimateLabel: "UNKNOWN" }],
    rights: stableHash(stamps),
    reuses: plan.sources.length,
  };
  const built = { lines: [line], credits: price.credits, images: plan.want.images, videos: plan.want.videos, rateCard: price.card.version, env: price.env as string };
  const scope = { kind: "single" as const, request };
  return { built, scope, fingerprint: fingerprintOf(input.company._id, JSON.stringify(scope), built) };
}

/** What a person sees before approving, and what they send back to approve it. */
export type SingleQuote = { quoteId: Id<"creativeQuotes">; fingerprint: string; credits: number; images: number; videos: number; expiresAt: number };

export async function quoteSingle(ctx: MutationCtx, member: Doc<"members">, input: GenerationRequest): Promise<SingleQuote> {
  const { built, scope, fingerprint } = await buildSingle(ctx, input);
  const now = Date.now();
  const previous = await ctx.db.query("creativeQuotes").withIndex("by_company_created", (q) => q.eq("companyId", input.company._id)).order("desc").first();
  const expiresAt = now + QUOTE_MS;
  const quoteId = await ctx.db.insert("creativeQuotes", { companyId: input.company._id, scope, number: (previous?.number ?? 0) + 1, state: "open", ...built, config: "none", fingerprint, createdBy: member._id, expiresAt, createdAt: now, updatedAt: now });
  return { quoteId, fingerprint, credits: built.credits, images: built.images, videos: built.videos, expiresAt };
}

/** Approves exactly that quote, once, and queues its one job. */
export async function approveSingle(ctx: MutationCtx, member: Doc<"members">, input: GenerationRequest & { promptVersion?: number }, approval: { quoteId: Id<"creativeQuotes">; fingerprint: string }): Promise<Id<"mediaJobs">> {
  const quote = await ctx.db.get(approval.quoteId);
  if (!quote || quote.companyId !== input.company._id || quote.scope.kind !== "single") notFound();
  if (quote.state === "authorized" && quote.jobId && quote.fingerprint === approval.fingerprint) return quote.jobId;
  const now = Date.now();
  if (quote.state !== "open" || quote.expiresAt <= now) throw userError("This price has expired. Check it again, then approve it.", "conflict");
  const again = await buildSingle(ctx, input);
  if (quote.fingerprint !== approval.fingerprint || again.fingerprint !== quote.fingerprint) throw userError("Something changed since this was priced. Check the new price, then approve it.", "conflict");
  const jobId = await queueGeneration(ctx, { ...input, member });
  const job = (await ctx.db.get(jobId))!;
  if (job.executionId) await ctx.db.patch(job.executionId, { quoteId: quote._id });
  await ctx.db.patch(quote._id, { state: "authorized", jobId, claimedBy: member._id, claimedAt: now, authorizedAt: now, updatedAt: now });
  return jobId;
}
