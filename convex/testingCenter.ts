/**
 * Staff › Operations › Testing Center (docs/reliability/40-coverage.md): what is proven to work, on what evidence, and
 * a set of sandbox checks anyone on staff can read and an authorized person can run.
 *
 *   overview   every advertised action and integration with its result, never above its evidence; the checks' latest runs
 *   run        one check's stages, for a support trace: ids, times and reasons, no content
 *   start      runs a check. Refused on production.
 *   retry      runs a failed or blocked one again. A check that passed is never replayed as a retry.
 *   smoke      the daily run of every check, only on the sandbox. A failure becomes one incident until it passes again.
 *
 * A check works on made-up records inside a transaction that always ends undone, so it can't touch a company's figures,
 * a bill or an ad platform, and it can't reach a provider.
 */
import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { modelReady } from "./agents/runtime/takeover";
import { EXECUTED_DECISIONS } from "./lib/executionLifecycle";
import { staffMutation, staffQuery } from "./lib/builders";
import { environment } from "./lib/environment";
import { notFound, userError } from "./lib/errors";
import { BUILT } from "./lib/integrations";
import { hunterStatus } from "./lib/prospector/providers/hunter";
import { sandboxEnvironment } from "./lib/presenter/identity";
import { allow } from "./lib/rateLimit";
import { capabilitiesOf } from "./lib/support/catalog";
import { capabilityRows, resultOf } from "./lib/testing/catalog";
import { CannotRun, SCENARIOS, scenarioOf, Trace, type Stage } from "./lib/testing/scenarios";
import { STAGE_LABELS } from "./lib/testing/schema";

const DAY = 86_400_000;
const HOUR = 3_600_000;
export const WINDOW_DAYS = 14;
/** Recent agent runs read for what agents did, and steps read of each. A run carries its whole conversation, so few. */
const RUNS = 80;
const STEPS = 40;
/** Checks one person may start in an hour. */
const PER_HOUR = 30;
const KEEP_MS = 90 * DAY;

const where = (): "production" | "non_production" => (environment() === "production" ? "production" : "non_production");
const build = () => process.env.SELESTIAL_RELEASE?.trim().slice(0, 40) || undefined;
const mayStart = () => where() !== "production";

type Seen = Map<string, { executedAt: number | null; failedAt: number | null }>;

/** When each action was last carried out or failed, from the runtime's own log. Whose work it was is not returned. */
async function actionsSeen(ctx: QueryCtx, since: number): Promise<{ seen: Seen; complete: boolean }> {
  const runs = await ctx.db
    .query("agentRuns")
    .withIndex("by_created", (q) => q.gte("createdAt", since))
    .order("desc")
    .take(RUNS + 1);
  const seen: Seen = new Map();
  for (const run of runs.slice(0, RUNS)) {
    const steps = await ctx.db
      .query("agentRunSteps")
      .withIndex("by_run_index", (q) => q.eq("runId", run._id))
      .take(STEPS);
    for (const step of steps) {
      if (!step.action || !step.decision) continue;
      const row = seen.get(step.action) ?? { executedAt: null, failedAt: null };
      if (EXECUTED_DECISIONS.has(step.decision)) row.executedAt = Math.max(row.executedAt ?? 0, step.at);
      if (step.decision === "error") row.failedAt = Math.max(row.failedAt ?? 0, step.at);
      seen.set(step.action, row);
    }
  }
  return { seen, complete: runs.length <= RUNS };
}

async function latestOf(ctx: QueryCtx, scenario: string) {
  return ctx.db
    .query("testRuns")
    .withIndex("by_scenario", (q) => q.eq("scenario", scenario))
    .order("desc")
    .first();
}

const shown = (row: Doc<"testRuns">) => ({
  id: row._id,
  status: row.status,
  startedAt: row.startedAt,
  elapsedMs: row.elapsedMs ?? null,
  attempt: row.attempt,
  reason: row.reason ?? null,
  build: row.build ?? null,
  environment: row.environment,
  by: row.startedBy ? ("person" as const) : ("daily" as const),
  stages: row.stages.map((stage) => ({ ...stage, label: STAGE_LABELS[stage.key] })),
});

export const overview = staffQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const { seen, complete } = await actionsSeen(ctx, now - WINDOW_DAYS * DAY);
    const hunter = hunterStatus();
    const rows = capabilityRows().map((row) => {
      const at = seen.get(row.key) ?? { executedAt: null, failedAt: null };
      const blocked = row.key === "prospector.find_contacts" && hunter.state !== "available";
      const result = resultOf(row, { environment: where(), ...at, blocked, configured: row.area === "integration" && BUILT.some((id) => `integration.${id}` === row.key) });
      return { ...row, result, executedAt: at.executedAt, failedAt: at.failedAt, next: row.planned ?? (blocked ? hunter.words : result === "failed" ? "Open Agent health for the run that failed." : result === "automated_tests_only" ? "No use recorded in this window. Try it on the sandbox." : result === "configured_only" || result === "no_activity" ? "Nothing proves it yet: no test names it and no use is recorded." : null) };
    });
    const checks = [];
    for (const scenario of SCENARIOS) {
      const last = await latestOf(ctx, scenario.key);
      checks.push({ key: scenario.key, label: scenario.label, proves: scenario.proves, covers: scenario.covers, last: last ? shown(last) : null });
    }
    return {
      now,
      windowDays: WINDOW_DAYS,
      complete,
      environment: where(),
      build: build() ?? null,
      modelReady: await modelReady(ctx),
      canStart: mayStart() && capabilitiesOf(ctx.staff).has("agents.recover"),
      startWords: mayStart() ? "Checks work on made-up records that are undone at the end. Nothing is sent, charged or counted." : "Checks run on the sandbox, never on the live backend. Here you can read what is proven.",
      rows,
      checks,
    };
  },
});

/** A check's recent runs, newest first. */
export const history = staffQuery({
  args: { scenario: v.string() },
  handler: async (ctx, args) => {
    if (!scenarioOf(args.scenario)) notFound();
    const rows = await ctx.db
      .query("testRuns")
      .withIndex("by_scenario", (q) => q.eq("scenario", args.scenario))
      .order("desc")
      .take(20);
    return rows.map(shown);
  },
});

type Verdict = { status: "passed" | "failed" | "blocked"; stages: Stage[]; reason?: string };

/** Runs one check and always throws its verdict, so every write it made is undone with it. */
export const attempt = internalMutation({
  args: { scenario: v.string() },
  handler: async (ctx, args): Promise<never> => {
    const scenario = scenarioOf(args.scenario);
    if (!scenario || !mayStart()) throw new ConvexError({ verdict: { status: "blocked", stages: [], reason: "This check doesn't run here." } });
    const trace = new Trace();
    let verdict: Verdict;
    try {
      await scenario.run(ctx, trace);
      verdict = { status: "passed", stages: trace.finished() };
    } catch (error) {
      if (error instanceof CannotRun) verdict = { status: "blocked", stages: trace.finished(), reason: error.message };
      else {
        const failed = trace.stages.find((stage) => stage.state === "failed");
        // An error of its own may carry a record's contents: only that it happened is kept.
        verdict = { status: "failed", stages: trace.finished(), reason: failed?.detail ?? `The check stopped on an error (${error instanceof Error ? error.name : "unknown"}). See the backend's log.` };
      }
    }
    throw new ConvexError({ verdict });
  },
});

async function perform(ctx: MutationCtx, input: { scenario: string; startedBy?: Id<"staff">; retryOf?: Doc<"testRuns"> }): Promise<{ id: Id<"testRuns">; status: Verdict["status"] }> {
  const startedAt = Date.now();
  let verdict: Verdict = { status: "failed", stages: [], reason: "The check gave no answer." };
  try {
    await ctx.runMutation(internal.testingCenter.attempt, { scenario: input.scenario });
  } catch (error) {
    const data = error instanceof ConvexError ? (error.data as { verdict?: Verdict }) : null;
    if (data?.verdict) verdict = data.verdict;
  }
  const id = await ctx.db.insert("testRuns", {
    scenario: input.scenario,
    status: verdict.status,
    environment: sandboxEnvironment().state === "sandbox" ? "sandbox" : where(),
    ...(build() ? { build: build() } : {}),
    stages: verdict.stages,
    ...(verdict.reason ? { reason: verdict.reason.slice(0, 300) } : {}),
    startedAt,
    elapsedMs: Date.now() - startedAt,
    attempt: input.retryOf ? input.retryOf.attempt + 1 : 0,
    ...(input.retryOf ? { retryOf: input.retryOf._id } : {}),
    ...(input.startedBy ? { startedBy: input.startedBy } : {}),
  });
  return { id, status: verdict.status };
}

export const start = staffMutation({
  args: { scenario: v.string() },
  capability: "agents.recover",
  handler: async (ctx, args) => {
    if (!scenarioOf(args.scenario)) notFound();
    if (!mayStart()) throw userError("Checks run on the sandbox, never on the live backend.");
    if (!(await allow(ctx, `testing-center:${ctx.staff._id}`, PER_HOUR, HOUR))) return { id: null, status: "limited" as const };
    return perform(ctx, { scenario: args.scenario, startedBy: ctx.staff._id });
  },
});

export const retry = staffMutation({
  args: { runId: v.id("testRuns") },
  capability: "agents.recover",
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.runId);
    if (!row) notFound();
    if (!mayStart()) throw userError("Checks run on the sandbox, never on the live backend.");
    if (row.status === "passed") throw userError("This check passed. Run it as a new check instead of retrying it.");
    const latest = await latestOf(ctx, row.scenario);
    if (latest && latest._id !== row._id) throw userError("A newer run of this check exists. Retry that one.");
    if (!(await allow(ctx, `testing-center:${ctx.staff._id}`, PER_HOUR, HOUR))) return { id: null, status: "limited" as const };
    return perform(ctx, { scenario: row.scenario, startedBy: ctx.staff._id, retryOf: row });
  },
});

/** Once a day, only on the sandbox. Its failures become one incident per check (lib/operations/detectors.ts). */
export const smoke = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (sandboxEnvironment().state !== "sandbox") return 0;
    for (const scenario of SCENARIOS) await perform(ctx, { scenario: scenario.key });
    const old = await ctx.db
      .query("testRuns")
      .withIndex("by_started", (q) => q.lt("startedAt", Date.now() - KEEP_MS))
      .take(200);
    for (const row of old) await ctx.db.delete(row._id);
    return SCENARIOS.length;
  },
});
