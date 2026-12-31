/**
 * Starting one public research request (agent autonomy brief, workstream 5), inside the caller's transaction.
 *
 * In order: is research available on this deployment (rollout, key, demo environment); is the same question already
 * answered for this company within a day (reused, at no charge, unless fresh facts were asked for); then the charge is
 * opened under the approved "research brief" rate card through the existing AI-execution path, which checks the plan,
 * the company's spending controls and its credits. Only then is the provider call scheduled, outside the transaction.
 * Anything that stops it is recorded on the run with the reason, so the agent can say exactly what's missing.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { internal } from "../../_generated/api";
import { openExecution } from "../billing/executions";
import { openCharge } from "../prospector/credits";
import { presenterEnvironment } from "../presenter/identity";
import type { Agent } from "../statuses";
import { CACHE_MS, cacheKey, grokConfig, RESEARCH_TASK, type ResearchAsk } from "./grok";

export type Started = { researchId: Id<"publicResearchRuns">; state: Doc<"publicResearchRuns">["state"]; cached: boolean; why: string | null };

export async function startResearch(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; agent: Agent; ask: ResearchAsk; runId?: Id<"agentRuns">; memberId?: Id<"members">; autonomous: boolean; fresh?: boolean; /** Prospector's monthly limit: the charge is a Prospector receipt inside it. */ cap?: number },
): Promise<Started> {
  const now = Date.now();
  const key = cacheKey(input.ask);
  if (!input.fresh) {
    const recent = await ctx.db
      .query("publicResearchRuns")
      .withIndex("by_company_key", (q) => q.eq("companyId", input.company._id).eq("cacheKey", key).gte("createdAt", now - CACHE_MS))
      .order("desc")
      .first();
    if (recent && (recent.state === "done" || recent.state === "queued" || recent.state === "running")) return { researchId: recent._id, state: recent.state, cached: true, why: null };
  }
  const base = {
    companyId: input.company._id,
    agent: input.agent,
    ...(input.runId ? { runId: input.runId } : {}),
    provider: "grok" as const,
    question: input.ask.question.slice(0, 400),
    location: input.ask.location.slice(0, 80),
    options: { domains: (input.ask.domains ?? []).slice(0, 5), excludeDomains: (input.ask.excludeDomains ?? []).slice(0, 5), includeX: Boolean(input.ask.includeX), ...(input.ask.fromDate ? { fromDate: input.ask.fromDate } : {}), ...(input.ask.toDate ? { toDate: input.ask.toDate } : {}) },
    ...(input.ask.watch ? { watch: input.ask.watch } : {}),
    cacheKey: key,
    findings: [],
    attempts: 0,
    createdAt: now,
  };
  const config = grokConfig(process.env, presenterEnvironment().state !== "off");
  if (!config.ok) {
    const researchId = await ctx.db.insert("publicResearchRuns", { ...base, state: "unavailable", why: config.why, finishedAt: now });
    return { researchId, state: "unavailable", cached: false, why: config.why };
  }
  const researchId = await ctx.db.insert("publicResearchRuns", { ...base, state: "queued" });
  const opened = input.cap !== undefined ? await chargeProspector(ctx, input.company, input.cap, researchId) : await openExecution(ctx, {
    company: input.company,
    key: `grok-research:${researchId}`,
    agent: input.agent,
    task: RESEARCH_TASK,
    units: 1,
    autonomous: input.autonomous,
    ...(input.memberId ? { memberId: input.memberId } : {}),
    source: { table: "publicResearchRuns", id: researchId },
    origin: input.autonomous ? "automatic" : "chat",
  });
  if (!opened.ok) {
    const why = `Research didn't run: ${opened.message}`;
    await ctx.db.patch(researchId, { state: "held", why, finishedAt: now });
    return { researchId, state: "held", cached: false, why };
  }
  await ctx.db.patch(researchId, { executionId: opened.executionId, ...("receiptId" in opened ? { receiptId: opened.receiptId } : {}), model: config.model, provider: config.via });
  await ctx.scheduler.runAfter(0, internal.grokResearch.run, { researchId });
  return { researchId, state: "queued", cached: false, why: null };
}

/** The same brief, charged as one of Prospector's own steps, so its monthly limit covers it. */
async function chargeProspector(ctx: MutationCtx, company: Doc<"companies">, cap: number, researchId: Id<"publicResearchRuns">) {
  const opened = await openCharge(ctx, { company, cap, key: `watch:${researchId}`, task: RESEARCH_TASK, units: 1, funding: "platform" });
  if (!opened.ok) return { ok: false as const, message: opened.reason };
  return { ok: true as const, executionId: opened.receipt.executionId!, receiptId: opened.receipt._id };
}
