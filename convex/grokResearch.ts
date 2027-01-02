/**
 * Running one public research request, with Grok or with Claude's web search (agent autonomy brief, workstream 5). The provider call happens here,
 * in an action, never inside a transaction; the rules are in lib/research/grok.ts.
 *
 * reserve credits → call the Responses API (bounded turns, timeout) → validate findings against the request's own
 * citations → leave out businesses already known → save, and settle one research-brief unit. A failure, a timeout or a
 * rate limit releases the hold and records why; what was found before a failure isn't invented after it.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { finishExecution } from "./lib/billing/executions";
import { reserveExecution } from "./lib/billing/reserve";
import { managerQuery } from "./lib/builders";
import { settleCharge } from "./lib/prospector/credits";
import { fileFindings, lookFailed } from "./lib/prospector/watches";
import { presenterEnvironment } from "./lib/presenter/identity";
import { boundUnits } from "./lib/aiBudget/bounds";
import { budgetDenial, markAuthorized, paidAi, type Ticket } from "./lib/aiBudget/paid";
import { turnedAway } from "./lib/aiBudget/settle";
import { buildRequest, dedupe, extractFindings, grokConfig, normalName, parseResponse, plainLink, providerCostMicros, researchPrice, SEARCHES_PER_UNIT, TIMEOUT_MS, withoutPoster, type Finding, type GrokConfig, type Parsed, type ResearchAsk } from "./lib/research/grok";
import { ResearchError, searchModel, searchWeb } from "./lib/services/webResearch";
import { usageMeter } from "./lib/ai/meter";
import { findingValidator } from "./lib/research/schema";

export const context = internalQuery({
  args: { researchId: v.id("publicResearchRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.researchId);
    if (!run) return null;
    // Businesses the company already knows: its customers and the accounts Prospector holds. Read here, compared in
    // the action, never sent to the provider.
    const customers = await ctx.db
      .query("customers")
      .withIndex("by_company_status", (q) => q.eq("companyId", run.companyId))
      .take(3000);
    const orgs = await ctx.db
      .query("prospectorOrganizations")
      .withIndex("by_company_updated", (q) => q.eq("companyId", run.companyId))
      .take(3000);
    return {
      run,
      knownNames: [...customers.map((c) => c.name), ...orgs.map((o) => o.name)].map(normalName).filter(Boolean),
      knownDomains: orgs.map((o) => o.domain ?? "").map((d) => d.toLowerCase().replace(/^www\./, "")).filter(Boolean),
    };
  },
});

export const mark = internalMutation({
  args: { researchId: v.id("publicResearchRuns"), state: v.union(v.literal("running"), v.literal("failed"), v.literal("held")), why: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.researchId);
    if (!run) return;
    const ended = args.state !== "running";
    await ctx.db.patch(run._id, { state: args.state, ...(args.why ? { why: args.why.slice(0, 400) } : {}), attempts: run.attempts + (args.state === "running" ? 1 : 0), ...(args.state === "running" && run.attempts === 0 ? { underCeiling: true } : {}), ...(ended ? { finishedAt: Date.now() } : {}) });
    if (ended && run.receiptId) await settleCharge(ctx, run.receiptId, { done: false, note: args.why });
    else if (ended && run.executionId) await finishExecution(ctx, run.executionId, { ended: "failed" });
    if (ended && run.watch) await lookFailed(ctx, run);
  },
});

export const save = internalMutation({
  args: {
    researchId: v.id("publicResearchRuns"),
    findings: v.array(findingValidator),
    skippedKnown: v.number(),
    merged: v.number(),
    citations: v.array(v.string()),
    usage: v.object({ webCalls: v.number(), xPosts: v.number(), xUsers: v.number(), inputTokens: v.number(), cachedTokens: v.number(), outputTokens: v.number(), reasoningTokens: v.number() }),
    providerCostMicros: v.number(),
    problem: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.researchId);
    if (!run || run.state !== "running") return;
    await ctx.db.patch(run._id, {
      state: "done",
      findings: args.findings,
      skippedKnown: args.skippedKnown,
      merged: args.merged,
      citations: args.citations.slice(0, 100),
      usage: args.usage,
      providerCostMicros: args.providerCostMicros,
      overUnit: args.usage.webCalls > SEARCHES_PER_UNIT,
      ...(args.problem ? { why: args.problem } : {}),
      finishedAt: Date.now(),
    });
    // A completed answer is one research brief, whatever it found ("a brief that finds nothing usable is still one unit").
    if (run.receiptId) await settleCharge(ctx, run.receiptId, { done: true, completedUnits: 1, costMicros: args.providerCostMicros, note: `A look for a watch: ${args.findings.length} found.` });
    else if (run.executionId) await finishExecution(ctx, run.executionId, { completedUnits: 1 });
    if (run.watch) await fileFindings(ctx, run, run.watch, args.findings);
  },
});

type Run = Doc<"publicResearchRuns">;
type Answered = { parsed: Parsed; costMicros: number } | { state: "held" | "failed"; why: string };
const askOf = (run: Run): ResearchAsk => ({ question: run.question, location: run.location, ...run.options, ...(run.watch ? { watch: run.watch } : {}) });
const spendFor = (ctx: ActionCtx, researchId: Id<"publicResearchRuns">, run: Run, once: boolean) => paidAi(ctx, { payer: { companyId: run.companyId }, agent: run.agent, what: "research.public_brief", ...(once ? { task: `research:${researchId}`, once: true } : {}), leaseMs: TIMEOUT_MS + 60_000 });

/**
 * The same question to Claude's web search, under the same instructions, while Grok has no limit it keeps to. What comes back
 * is read the same way: a finding counts only when its source is a page the search returned. It doesn't look at posts on X.
 */
async function askClaude(ctx: ActionCtx, researchId: Id<"publicResearchRuns">, run: Run): Promise<Answered> {
  const ask = { ...askOf(run), includeX: false };
  const [system, user] = (buildRequest(ask, "claude").input as { content: string }[]).map((row) => row.content);
  try {
    const model = searchModel(await ctx.runQuery(internal.aiBudget.left, { payer: { companyId: run.companyId } }));
    const found = await searchWeb({ system: system!, user: user!, maxSearches: SEARCHES_PER_UNIT, domains: ask.domains, excludeDomains: ask.excludeDomains, model }, usageMeter(spendFor(ctx, researchId, run, false)));
    return {
      parsed: { text: found.text, citations: found.pages.map((page) => ({ url: page.url, title: page.title })), webCalls: found.searches, xCalls: 0, xPosts: 0, xUsers: 0, inputTokens: found.usage.inputTokens, cachedTokens: 0, outputTokens: found.usage.outputTokens, reasoningTokens: 0 },
      costMicros: found.costMicros,
    };
  } catch (error) {
    if (error instanceof ResearchError) return { state: "failed", why: error.message };
    throw error;
  }
}

async function askGrok(ctx: ActionCtx, researchId: Id<"publicResearchRuns">, run: Run, config: Extract<GrokConfig, { ok: true }>): Promise<Answered> {
  let pass: Ticket;
  try {
    pass = await spendFor(ctx, researchId, run, true).attempt(boundUnits(researchPrice(config.model), 1, Date.now()));
  } catch (error) {
    const denied = budgetDenial(error);
    if (!denied) throw error;
    return { state: "held", why: denied.words };
  }
  const body = buildRequest(askOf(run), config.model);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}/responses`, markAuthorized({ method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${config.key}` }, body: JSON.stringify(body), signal: controller.signal }, pass.attemptId));
  } catch (error) {
    clearTimeout(timer);
    await pass.leave("no_answer");
    const timedOut = error instanceof Error && error.name === "AbortError";
    return { state: "failed", why: timedOut ? "The research took too long and was stopped. Nothing was charged." : "Grok couldn't be reached. Nothing was charged." };
  }
  clearTimeout(timer);
  if (!response.ok) {
    await (turnedAway(response.status) ? pass.release(`http_${response.status}`) : pass.leave(`http_${response.status}`));
    const why =
      response.status === 429
        ? "Grok is limiting requests right now. Nothing was charged; try again later."
        : response.status === 401 || response.status === 403
          ? "Grok refused Selestial's developer key. Nothing was charged."
          : `Grok answered ${response.status}. Nothing was charged.`;
    return { state: "failed", why };
  }
  const answer: unknown = await response.json().catch(() => null);
  const parsed = parseResponse(answer);
  // An answer with no usage says nothing about its cost, so everything it could have cost stays set aside.
  if ((answer as { usage?: unknown } | null)?.usage) await pass.settle(providerCostMicros(parsed), "usage_reported", { used: { inputTokens: parsed.inputTokens, outputTokens: parsed.outputTokens } });
  else await pass.leave("no_usage_reported");
  return { parsed, costMicros: providerCostMicros(parsed) };
}

export const run = internalAction({
  args: { researchId: v.id("publicResearchRuns") },
  handler: async (ctx, args) => {
    const read = await ctx.runQuery(internal.grokResearch.context, args);
    if (!read || read.run.state !== "queued" || !read.run.executionId) return;
    const config = grokConfig(process.env, presenterEnvironment().state !== "off");
    if (!config.ok) return void (await ctx.runMutation(internal.grokResearch.mark, { researchId: args.researchId, state: "held", why: config.why }));
    const reserved = await reserveExecution(ctx, read.run.executionId);
    if (!reserved.ok) return void (await ctx.runMutation(internal.grokResearch.mark, { researchId: args.researchId, state: "held", why: `Research didn't run: ${reserved.message}` }));
    await ctx.runMutation(internal.grokResearch.mark, { researchId: args.researchId, state: "running" });
    const answered = config.via === "grok" ? await askGrok(ctx, args.researchId, read.run, config) : await askClaude(ctx, args.researchId, read.run);
    if ("state" in answered) return void (await ctx.runMutation(internal.grokResearch.mark, { researchId: args.researchId, ...answered }));
    const { parsed, costMicros } = answered;
    const now = Date.now();
    const extracted = extractFindings(parsed, now);
    const known = { domains: new Set(read.knownDomains), names: new Set(read.knownNames) };
    // Two bids from one city, or two posts, are two findings: only businesses are merged and matched to known ones.
    const bySource = read.run.watch === "bids" || read.run.watch === "x_requests";
    const { findings, skippedKnown, merged } = bySource ? { findings: read.run.watch === "x_requests" ? extracted.findings.map(withoutPoster) : extracted.findings, skippedKnown: 0, merged: 0 } : dedupe(extracted.findings, known);
    await ctx.runMutation(internal.grokResearch.save, {
      researchId: args.researchId,
      findings: findings as Finding[],
      skippedKnown,
      merged,
      citations: parsed.citations.map((c) => plainLink(c.url)),
      usage: { webCalls: parsed.webCalls, xPosts: parsed.xPosts, xUsers: parsed.xUsers, inputTokens: parsed.inputTokens, cachedTokens: parsed.cachedTokens, outputTokens: parsed.outputTokens, reasoningTokens: parsed.reasoningTokens },
      providerCostMicros: costMicros,
      ...(extracted.problem ? { problem: extracted.problem } : config.via === "claude" && read.run.options.includeX ? { problem: "Posts on X weren't searched: only web pages were." } : parsed.webCalls + parsed.xCalls === 0 ? { problem: "No search ran, so nothing here is verified as current." } : {}),
    });
  },
});

/** Research runs for the company's screens: findings with their sources (the source drawer). Provider cost is staff-only. */
export const runs = managerQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("publicResearchRuns")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(Math.min(Math.max(Math.floor(args.limit ?? 20), 1), 50));
    return rows.map((row: Doc<"publicResearchRuns">) => ({
      id: row._id,
      agent: row.agent,
      question: row.question,
      location: row.location,
      state: row.state,
      why: row.why ?? null,
      findings: row.findings,
      skippedKnown: row.skippedKnown ?? 0,
      searches: row.usage?.webCalls ?? null,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt ?? null,
    }));
  },
});
