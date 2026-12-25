/**
 * @vitest-environment edge-runtime
 *
 * The agents' own tools: every send or money tool runs under a catalog action of its own agent that the gate
 * treats as an outsider or money action, and each agent completes a run end to end with a mocked model using its
 * real tools, seeing only its own lane.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchJob, dispatchPlace, readyMessaging, start, type T } from "../../tests/harness";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { releaseAgentForTests, resetAgentReleasesForTests } from "../lib/billing/catalog";
import { actionDef } from "../lib/permissionCatalog";
import type { Agent } from "../lib/statuses";
import { mockAgentLLM, resetMockAgentLLM } from "./runtime/providers/mock";
import { AGENT_TOOLS, toolsFor } from "./runtime/registry";
import { enqueueAgentRun } from "./runtime/runs";

const AGENTS = Object.keys(AGENT_TOOLS) as Agent[];

describe("agent tools", () => {
  describe("the registry", () => {
    it("gives every agent tools of its own", () => {
      for (const agent of AGENTS) {
        expect(AGENT_TOOLS[agent].length, agent).toBeGreaterThan(0);
        for (const tool of AGENT_TOOLS[agent]) expect(tool.agent, tool.name).toBe(agent);
      }
    });

    it("runs every send and money tool under its own agent's catalog action, marked for outsiders or money", () => {
      for (const agent of AGENTS) {
        for (const tool of AGENT_TOOLS[agent]) {
          if (tool.risk === "read") {
            expect(tool.action, tool.name).toBeUndefined();
            continue;
          }
          if (tool.risk !== "external_send" && tool.risk !== "money") continue;
          const def = actionDef(tool.action!);
          expect(def, `${tool.name} → ${tool.action}`).toBeTruthy();
          expect(def!.agent, tool.name).toBe(agent);
          expect(tool.risk === "money" ? def!.money : def!.outsider, tool.name).toBe(true);
        }
      }
    });

    it("names each tool once in a run", () => {
      for (const agent of AGENTS) {
        const names = toolsFor(agent).map((t) => t.name);
        expect(new Set(names).size, agent).toBe(names.length);
      }
    });

    it("gives Marketing and Prospector no tool that sends, spends or publishes", () => {
      for (const agent of ["marketing", "prospector"] as const) {
        expect(AGENT_TOOLS[agent].filter((t) => t.risk === "external_send" || t.risk === "money"), agent).toEqual([]);
      }
    });
  });

  describe("a run per agent with a mocked model", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      process.env.AGENT_LLM_PROVIDER = "mock";
      process.env.AGENT_RUNTIME_PROSPECTOR = "on";
      resetMockAgentLLM();
    });
    afterEach(() => {
      vi.useRealTimers();
      delete process.env.AGENT_LLM_PROVIDER;
      delete process.env.AGENT_RUNTIME_PROSPECTOR;
    });

    async function setup() {
      const t = start();
      const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
      await t.run((ctx) => ctx.db.patch(companyId, { plan: "expand" }));
      await readyMessaging(t, companyId);
      return { t, as, companyId };
    }

    const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

    async function runOnce(t: T, companyId: Id<"companies">, agent: Agent, script: typeof mockAgentLLM.script) {
      await t.run((ctx) => ctx.db.insert("agentRuntimeSettings", { companyId, agent, enabled: true, updatedAt: Date.now() }));
      mockAgentLLM.script = script;
      const queued = await t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent, trigger: { kind: "manual", name: "test" }, entityKey: `${agent}:1`, dedupKey: `${agent}:e1`, goal: "Look and report." }));
      if (!queued || typeof queued === "string") throw new Error(`not queued: ${String(queued)}`);
      await settle(t);
      const run = await t.run(async (ctx) => (await ctx.db.get(queued.runId))!);
      const steps = await t.run((ctx) => ctx.db.query("agentRunSteps").withIndex("by_run_index", (q) => q.eq("runId", queued.runId)).collect());
      return { run, steps };
    }

    const READS: Record<Agent, { name: string; input: Record<string, unknown> }> = {
      recruiter: { name: "read_hiring_inbox", input: {} },
      sales: { name: "read_opportunity", input: { opportunityId: "nope" } },
      dispatch: { name: "inspect_visit", input: { jobId: "nope" } },
      "customer-care": { name: "read_care_request", input: { requestId: "nope" } },
      retention: { name: "find_quiet_customers", input: {} },
      quality: { name: "cleaner_pass_rates", input: {} },
      marketing: { name: "read_marketing_context", input: {} },
      prospector: { name: "list_accounts", input: { stage: "new" } },
    };

    for (const agent of AGENTS) {
      it(`${agent}: reads with its own tool, sees only its lane, and finishes`, async () => {
        const { t, companyId } = await setup();
        const read = READS[agent];
        const { run, steps } = await runOnce(t, companyId, agent, [{ text: "Looking.", toolCalls: [{ name: read.name, input: read.input }] }, { text: "Nothing needs doing." }]);
        expect(run, run.error).toMatchObject({ status: "done", result: "Nothing needs doing.", turns: 2 });
        expect(steps.map((s) => `${s.kind}:${s.decision ?? ""}`)).toEqual(["model:", "tool:read", "model:"]);
        const seen = mockAgentLLM.seen[0].tools;
        for (const tool of AGENT_TOOLS[agent]) expect(seen).toContain(tool.name);
        for (const other of AGENTS.filter((a) => a !== agent)) for (const tool of AGENT_TOOLS[other]) if (!AGENT_TOOLS[agent].some((t) => t.name === tool.name)) expect(seen).not.toContain(tool.name);
      });
    }

    it("dispatch: reads the visit its goal names, copied with or without its table, and says so when there is none", async () => {
      const { t, as, companyId } = await setup();
      const jobId = await dispatchJob(as, companyId, await dispatchPlace(as, companyId), { startsAt: Date.now() + 3 * 86_400_000, endsAt: Date.now() + 3 * 86_400_000 + 3 * 3_600_000 });
      const named = `jobs:${jobId}`;
      const { steps } = await runOnce(t, companyId, "dispatch", [
        { toolCalls: [{ name: "inspect_visit", input: { jobId: named } }, { name: "read_offer_responses", input: { jobId } }, { name: "look_up", input: { tool: "inspect_visit_staffing", arguments: JSON.stringify({ jobId: named }) } }, { name: "inspect_visit", input: { jobId: `customers:${companyId}` } }] },
        { text: "Read it." },
      ]);
      const tools = steps.filter((s) => s.kind === "tool");
      expect(tools.map((s) => [s.tool, s.decision, JSON.parse(s.output!).ok])).toEqual([["inspect_visit", "read", true], ["read_offer_responses", "read", true], ["look_up", "read", true], ["inspect_visit", "read", false]]);
      expect(tools[0].input).toBe(JSON.stringify({ jobId }));
    });

    it("marketing: drafts a post into the content queue on its own, and flags an unconfirmed claim", async () => {
      const { t, companyId } = await setup();
      const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
      const { run, steps } = await runOnce(t, companyId, "marketing", [
        { toolCalls: [{ name: "draft_post", input: { day, channel: "facebook", format: "photo", pillar: "tips", title: "Spring kitchen tips", caption: "We are the #1 rated cleaners in town. Here are three kitchen tips." } }] },
        { text: "Drafted one post." },
      ]);
      expect(run.status).toBe("done");
      expect(steps.find((s) => s.kind === "tool")!.decision).toBe("executed");
      const posts = await t.run((ctx) => ctx.db.query("marketingContentItems").collect());
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({ state: "draft", origin: "agent" });
      expect(posts[0].needs.join(" ")).toContain("Fix before approving");
    });

    it("prospector: before its release, never offered while its rollout flag is off", async () => {
      delete process.env.AGENT_RUNTIME_PROSPECTOR;
      releaseAgentForTests("prospector", false);
      try {
        const { t, companyId } = await setup();
        await t.run((ctx) => ctx.db.insert("agentRuntimeSettings", { companyId, agent: "prospector", enabled: true, updatedAt: Date.now() }));
        const queued = await t.run((ctx) => enqueueAgentRun(ctx as unknown as MutationCtx, { companyId, agent: "prospector", trigger: { kind: "manual", name: "test" }, entityKey: "p:1", dedupKey: "p:e1", goal: "Research." }));
        expect(queued).toBeNull();
      } finally {
        resetAgentReleasesForTests();
      }
    });
  });
});
