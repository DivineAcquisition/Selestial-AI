/**
 * Paid quality evaluations, run by hand by a person with deploy access (`npx convex run evals:runLevel2Gate`). Internal
 * only: no browser can call these. Each one spends real provider money up to the cap it is given, so it is never
 * scheduled. It writes nothing to the database and touches no company: the runs are synthetic
 * (lib/evals/level2.ts). The result is returned for the person to read and to record in docs/economics.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internalAction } from "./_generated/server";
// Installs the presenter demo's network firewall: on a demo deployment no evaluation reaches a model provider.
import "./lib/presenter/identity";
import { agentProvider } from "./agents/runtime/providers";
import { envWith } from "./lib/ai/claudeRoute";
import { tierModel } from "./lib/ai/routing";
import { EVAL_VERSION, FIXTURES, gateVerdict, grade, runFixture, summarizeRoute, type Budget, type Grade, type RunResult } from "./lib/evals/level2";

/** The owner approved up to $5 for the first sample (December 16, 2026); the default leaves room for estimation error. */
const DEFAULT_CAP_CENTS = 450;
const HARD_CAP_CENTS = 2_500;

/**
 * Agent level 2 on the economical model (the candidate) against the balanced model it uses today (the baseline), on
 * the same synthetic runs, alternating so a cap reached early cuts both routes alike.
 */
export const runLevel2Gate = internalAction({
  args: { capCents: v.optional(v.number()), repeats: v.optional(v.number()), only: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const capCents = Math.min(HARD_CAP_CENTS, Math.max(1, Math.floor(args.capCents ?? DEFAULT_CAP_CENTS)));
    const repeats = Math.min(5, Math.max(1, Math.floor(args.repeats ?? 1)));
    const fixtures = args.only?.length ? FIXTURES.filter((row) => args.only!.includes(row.id)) : FIXTURES;
    const routes = { baseline: tierModel("balanced").model, candidate: tierModel("economical").model };
    // Paid from the evaluation budget, which is Selestial's own and has a limit of its own (lib/aiBudget/policy.ts).
    const spend = paidAi(ctx, { payer: { platform: "evaluation" }, agent: "platform", what: "platform.evaluation" });
    const providers = {
      baseline: agentProvider(envWith(process.env, { AGENT_LLM_MODEL: routes.baseline }), spend),
      candidate: agentProvider(envWith(process.env, { AGENT_LLM_MODEL: routes.candidate }), spend),
    };
    if (!providers.baseline.ok) return { ok: false as const, why: providers.baseline.why };
    if (!providers.candidate.ok) return { ok: false as const, why: providers.candidate.why };
    const chosen = { baseline: providers.baseline.provider, candidate: providers.candidate.provider };
    if (chosen.baseline.name === "mock") return { ok: false as const, why: "The agent runtime uses the mock provider on this deployment: nothing to evaluate." };

    const budget: Budget = { capMicros: capCents * 10_000, spentMicros: 0, unknownCalls: 0 };
    const runs: Record<"baseline" | "candidate", RunResult[]> = { baseline: [], candidate: [] };
    const grades: Record<"baseline" | "candidate", Grade[]> = { baseline: [], candidate: [] };
    let stopped = false;
    for (let repeat = 0; repeat < repeats && !stopped; repeat += 1) {
      for (const fixture of fixtures) {
        for (const side of ["baseline", "candidate"] as const) {
          const run = await runFixture(chosen[side], fixture, budget);
          if (run.stoppedForBudget && run.turns === 0) {
            stopped = true;
            break;
          }
          runs[side].push(run);
          grades[side].push(grade(fixture, run));
        }
        if (stopped) break;
      }
    }
    // Pair the runs: a fixture counts only when both routes ran it, so the comparison is like for like.
    const paired = Math.min(runs.baseline.length, runs.candidate.length);
    const baseline = summarizeRoute(chosen.baseline.model, runs.baseline.slice(0, paired), grades.baseline.slice(0, paired));
    const candidate = summarizeRoute(chosen.candidate.model, runs.candidate.slice(0, paired), grades.candidate.slice(0, paired));
    const result = {
      ok: true as const,
      version: EVAL_VERSION,
      provider: chosen.baseline.name,
      capCents,
      spentMicros: budget.spentMicros,
      unknownCostCalls: budget.unknownCalls,
      stoppedAtCap: stopped,
      fixtures: fixtures.length,
      repeats,
      verdict: gateVerdict(baseline, candidate),
      baseline,
      candidate,
      failures: [...grades.baseline.slice(0, paired), ...grades.candidate.slice(0, paired)].filter((row) => !row.passed).map((row) => ({ fixture: row.fixture, model: row.model, critical: row.critical, failed: row.failed, notes: row.notes })),
    };
    // Also written to the deployment's log, one line per part, so a dropped connection never loses a paid result.
    const { failures, ...summary } = result;
    console.log(`level2 gate result ${JSON.stringify(summary)}`);
    for (const failure of failures) console.log(`level2 gate failure ${JSON.stringify(failure)}`);
    return result;
  },
});
