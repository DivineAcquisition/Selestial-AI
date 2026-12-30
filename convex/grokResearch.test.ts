/**
 * @vitest-environment edge-runtime
 *
 * Workstream 5 acceptance, with a mocked Grok Responses API (shapes from docs.grok.com, checked 2026-12-19):
 * "Find recently opened medical offices near Baltimore".
 *  - findings come back deduplicated, each with its source; two sources that disagree on an opening date are flagged;
 *  - an existing customer is left out; a source that isn't one of the request's citations isn't called verified;
 *  - searches and tokens are measured, one research brief is charged, an identical question is reused from the
 *    company's cache, and nobody is contacted;
 *  - without a key it says research isn't connected; a rate limit releases the hold and says why.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loseJob, NOW, sweepAfter, type T } from "../tests/harness";
import { setup } from "../tests/objectivesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { enqueueAgentRun } from "./agents/runtime/runs";
import { buildRequest, dedupe, extractFindings, parseResponse, providerCostMicros } from "./lib/research/grok";

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

const findingsJson = {
  findings: [
    { business: "Chesapeake Pediatrics", domain: "chesapeakepeds.example", fact: "Opened a new office on Charles St.", openedOn: "2026-11-03", publishedOn: "2026-11-04", geography: "Baltimore, MD", sourceUrl: "https://news.example/chesapeake-opens", sourceTitle: "New pediatric office opens", publisher: "Baltimore News", basis: "verified", nextAction: "Review for a walkthrough offer." },
    { business: "Chesapeake Pediatrics LLC", domain: "chesapeakepeds.example", fact: "Ribbon cutting for its Charles St. office.", openedOn: "2026-11-10", publishedOn: "2026-11-11", geography: "Baltimore, MD", sourceUrl: "https://chamber.example/ribbon", sourceTitle: "Ribbon cuttings", publisher: "Chamber", basis: "verified", nextAction: "Confirm the opening date." },
    { business: "Harbor Family Medicine", domain: null, fact: "Expanded to a second floor.", openedOn: null, publishedOn: "2026-10-01", geography: "Baltimore, MD", sourceUrl: "https://news.example/harbor", sourceTitle: "Harbor expands", publisher: "Baltimore News", basis: "verified", nextAction: "None." },
    { business: "Fells Point Dental", domain: "fpdental.example", fact: "Opening this winter. Call 410-555-0199 or email hi@fpdental.example.", openedOn: null, publishedOn: null, geography: "Baltimore, MD", sourceUrl: "https://blog.example/rumor", sourceTitle: "Rumor", publisher: null, basis: "verified", nextAction: "Check the source." },
  ],
};

const grokAnswer = {
  id: "resp_test",
  object: "response",
  model: "grok-4.7",
  output: [
    { type: "web_search_call", id: "ws1", status: "completed" },
    { type: "web_search_call", id: "ws2", status: "completed" },
    { type: "web_search_call", id: "ws3", status: "completed" },
    {
      type: "message",
      role: "assistant",
      content: [
        {
          type: "output_text",
          text: "```json\n" + JSON.stringify(findingsJson) + "\n```",
          annotations: [
            { type: "url_citation", url: "https://news.example/chesapeake-opens", title: "1", start_index: 0, end_index: 1 },
            { type: "url_citation", url: "https://chamber.example/ribbon", title: "2", start_index: 1, end_index: 2 },
            { type: "url_citation", url: "https://news.example/harbor", title: "3", start_index: 2, end_index: 3 },
          ],
        },
      ],
    },
  ],
  usage: { input_tokens: 12_000, input_tokens_details: { cached_tokens: 2_000 }, output_tokens: 900, output_tokens_details: { reasoning_tokens: 300 }, server_side_tool_usage_details: { x_posts_fetched: 0, x_users_fetched: 0 } },
};

describe("Grok research: the rules", () => {
  it("sends the question and the place only, bounded, with the documented tool shapes", () => {
    const body = buildRequest({ question: "Find recently opened medical offices", location: "Baltimore, MD", domains: ["https://www.baltimorecity.gov/permits"], includeX: true, fromDate: "2026-09-01" }, "grok-4.7");
    expect(body).toMatchObject({ model: "grok-4.7", max_turns: 5, reasoning: { effort: "low" }, tools: [{ type: "web_search", filters: { allowed_domains: ["www.baltimorecity.gov"] } }, { type: "x_search", from_date: "2026-09-01" }] });
    expect(JSON.stringify(body)).not.toMatch(/@|customer|applicant/i);
  });

  it("calls a finding verified only when a search ran and its source is a citation, and strips contact details", () => {
    const parsed = parseResponse(grokAnswer);
    expect(parsed).toMatchObject({ webCalls: 3, inputTokens: 12_000, cachedTokens: 2_000, outputTokens: 900 });
    const { findings } = extractFindings(parsed, NOW);
    const rumor = findings.find((f) => f.business === "Fells Point Dental")!;
    expect(rumor).toMatchObject({ basis: "inferred", validation: "citation_missing" });
    expect(rumor.fact).not.toMatch(/410-555|@/);
    const noSearch = extractFindings({ ...parsed, webCalls: 0, xCalls: 0 }, NOW).findings;
    expect(noSearch.every((f) => f.basis !== "verified")).toBe(true);
    // 10k fresh × $2/M + 2k cached × $0.50/M + 900 × $6/M + 3 searches × $0.005 = $0.0204 + $0.001 + $0.0054 + $0.015.
    expect(providerCostMicros(parsed)).toBe(20_000 + 1_000 + 5_400 + 15_000);
  });

  it("merges one business seen twice and flags the dates its sources disagree on", () => {
    const { findings } = extractFindings(parseResponse(grokAnswer), NOW);
    const out = dedupe(findings, { domains: new Set(), names: new Set(["harbor family medicine"]) });
    expect(out.skippedKnown).toBe(1);
    expect(out.merged).toBe(1);
    const clinic = out.findings.find((f) => f.domain === "chesapeakepeds.example")!;
    expect(clinic.alsoSeenAt).toEqual(["https://chamber.example/ribbon"]);
    expect(clinic.conflict).toMatch(/2026-11-03 and 2026-11-10/);
  });
});

describe("Grok research: end to end", () => {
  let calls = 0;
  let status = 200;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    calls = 0;
    status = 200;
    process.env.GROK_RESEARCH = "on";
    process.env.XAI_API_KEY = "xai-test-key";
    // Automatic agent runs need a model provider; the scripted stand-in keeps this off the network.
    process.env.AGENT_LLM_PROVIDER = "mock";
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.startsWith("https://api.grok.com/v1/responses")) throw new Error(`Unexpected network call to ${url}`);
      calls += 1;
      return new Response(status === 200 ? JSON.stringify(grokAnswer) : JSON.stringify({ error: "rate limited" }), { status, headers: { "content-type": "application/json" } });
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.GROK_RESEARCH;
    delete process.env.XAI_API_KEY;
    delete process.env.AGENT_LLM_PROVIDER;
  });

  async function prospectorRun() {
    const s = await setup({ plan: "expand" });
    await s.t.run((ctx) => ctx.db.insert("agentRuntimeSettings", { companyId: s.companyId, agent: "prospector", enabled: true, updatedAt: Date.now() }));
    await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Harbor Family Medicine", kind: "commercial", email: "office@harborfm.example" });
    const run = await s.t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId: s.companyId, agent: "prospector", trigger: { kind: "manual", name: "test" }, entityKey: "research:1", dedupKey: "research:1", goal: "Find recently opened medical offices near Baltimore." }));
    const call = (id: string, name: string, input: unknown) => s.t.mutation(internal.agents.runtime.loop.callTool, { runId: run!.runId as Id<"agentRuns">, call: { id, name, input } });
    return { ...s, call };
  }

  it("finds, dedupes, flags, skips the known customer, charges one brief, reuses the cache and contacts nobody", async () => {
    const s = await prospectorRun();
    const ask = { question: "Find recently opened medical offices", location: "Baltimore, MD" };
    const started = JSON.parse((await s.call("r1", "research_public", ask)).content);
    expect(started.status).toBe("done");
    await settle(s.t);
    const rows = await s.t.run((ctx) => ctx.db.query("publicResearchRuns").collect());
    expect(rows).toHaveLength(1);
    const run = rows[0];
    expect(run).toMatchObject({ state: "done", skippedKnown: 1, merged: 1, usage: { webCalls: 3 }, overUnit: false });
    expect(run.providerCostMicros).toBe(41_400);
    expect(run.findings.map((f) => f.business).sort()).toEqual(["Chesapeake Pediatrics", "Fells Point Dental"]);
    expect(run.findings.find((f) => f.business === "Chesapeake Pediatrics")!.conflict).toMatch(/disagree/);
    // One research brief, settled once.
    const execution = await s.t.run(async (ctx) => (await ctx.db.get(run.executionId!))!);
    expect(execution.task).toBe("research_brief");
    // The agent reads them back, with sources (the source drawer's data).
    const read = JSON.parse((await s.call("r2", "read_research", { researchId: run._id })).content);
    expect(read.result.findings[0].source).toMatch(/^https:/);
    // The same question today is reused from this company's cache: no second provider call, no second charge.
    const again = JSON.parse((await s.call("r3", "research_public", ask)).content);
    expect(again.result.cached).toBe(true);
    await settle(s.t);
    expect(calls).toBe(1);
    expect((await s.t.run((ctx) => ctx.db.query("aiExecutions").collect())).filter((row) => row.task === "research_brief")).toHaveLength(1);
    // Nobody was contacted: research is the only thing that happened.
    const steps = await s.t.run((ctx) => ctx.db.query("agentRunSteps").collect());
    expect(steps.filter((step) => step.decision === "executed" || step.decision === "executed_reported").map((step) => step.tool)).toEqual(["research_public", "research_public"]);
  }, 30_000);

  it("lets go of a look that stopped part way, and releases what it held", async () => {
    const s = await prospectorRun();
    await s.call("s1", "research_public", { question: "Recently opened offices", location: "Baltimore" });
    await loseJob(s.t, "grokResearch:run");
    await sweepAfter(s.t, 25 * 60_000);
    const [row] = await s.t.run((ctx) => ctx.db.query("publicResearchRuns").collect());
    expect(row).toMatchObject({ state: "failed", why: expect.stringContaining("Nothing was charged") });
    expect((await s.t.run(async (ctx) => (await ctx.db.get(row.executionId!))!)).state).toBe("failed");
    expect(calls).toBe(0);
  }, 30_000);

  it("says research isn't connected without a key, and releases the hold on a rate limit", async () => {
    const s = await prospectorRun();
    delete process.env.XAI_API_KEY;
    const off = JSON.parse((await s.call("u1", "research_public", { question: "Recently opened offices", location: "Baltimore" })).content);
    expect(off).toMatchObject({ status: "not_done", why: expect.stringMatching(/isn't connected/) });
    process.env.XAI_API_KEY = "xai-test-key";
    status = 429;
    await s.call("u2", "research_public", { question: "Recently opened offices", location: "Baltimore", fresh: true });
    await settle(s.t);
    const failed = (await s.t.run((ctx) => ctx.db.query("publicResearchRuns").collect())).find((row) => row.state === "failed")!;
    expect(failed.why).toMatch(/limiting requests.*Nothing was charged/);
    const execution = await s.t.run(async (ctx) => (await ctx.db.get(failed.executionId!))!);
    // The hold is released: a failed request is never a completed charge.
    expect(execution.state).not.toBe("completed");
  }, 30_000);
});
