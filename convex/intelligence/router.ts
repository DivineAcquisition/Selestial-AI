/**
 * The Dynamic Compute Router for agent runtime runs (docs/intelligence/00-architecture.md, "Compute"). It sits on top
 * of the platform's existing routing (lib/ai/routing.ts tiers, lib/ai/registry.ts models) rather than beside it, and
 * adds the four reasoning levels the runtime's runs are sorted into:
 *
 *   1 Rapid        routine reads and status: the economical model, a small budget
 *   2 Operational  standard agent work (sweeps, follow-ups, most events): the balanced model
 *   3 Strategic    cross-agent work (handoffs) and events that carry risk: the balanced model, a larger budget;
 *                  moving up a tier still needs one of routing.ts's objective signals
 *   4 Deep         long-horizon analysis: the advanced model, only where the Owner turned deeper answers on
 *                  (the registry keeps "reasoning" off until then); otherwise level 3 with the reason said
 *
 * The level is decided from what started the run, never from a model's view of itself, and never widens authority:
 * the gate decides every action at the Owner's level whatever model answers. A model is switched only when the
 * runtime's own adapter can serve it (Anthropic, or OpenRouter under its own ids) and the deployment did not pin one (AGENT_LLM_MODEL).
 *
 * `mayRun` is the pre-run check the runtime calls at its checkpoint. It reads Selestial's own copy of the billing
 * record; it does not reserve or charge credits (that still happens only through lib/billing/executions.ts).
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { accountFor, agentMayAct, billingState, pricing } from "../lib/billing/access";
import { environment } from "../lib/environment";
import { agentProviderName, envWith } from "../lib/ai/claudeRoute";
import { tierModel, type Tier } from "../lib/ai/routing";
import type { Agent } from "../lib/statuses";
import { INTERNAL_TEST_WHY, isInternalCompany } from "./internal";

export const ROUTER_VERSION = "router-2026-12-10";
export const LEVELS = [1, 2, 3, 4] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_WORDS: Record<Level, string> = {
  1: "Rapid: routine reads and status",
  2: "Operational: standard agent work",
  3: "Strategic: cross-agent work and risky events",
  4: "Deep: long-horizon analysis",
};

const MINUTE = 60_000;
/** Each level's run limits. Never more than the runtime's own defaults (runs.ts DEFAULT_LIMITS: 12 steps, 500,000 µ$, 8 min). */
export const LEVEL_LIMITS: Record<Level, { maxSteps: number; maxCostMicros: number; timeoutMs: number }> = {
  1: { maxSteps: 4, maxCostMicros: 50_000, timeoutMs: 2 * MINUTE },
  2: { maxSteps: 8, maxCostMicros: 150_000, timeoutMs: 5 * MINUTE },
  3: { maxSteps: 10, maxCostMicros: 300_000, timeoutMs: 6 * MINUTE },
  4: { maxSteps: 12, maxCostMicros: 500_000, timeoutMs: 8 * MINUTE },
};

const LEVEL_TIER: Record<Level, Exclude<Tier, "deterministic" | "requested">> = { 1: "economical", 2: "balanced", 3: "balanced", 4: "advanced" };

/**
 * AGENT_LEVEL2_ECONOMICAL=on runs level 2 (routine sweeps and standard follow-ups) on the economical model, as level 1
 * already runs (docs/economics/04-agent-cost-analysis.md). Off by default; turn it on only after its quality evaluation passes.
 * Turning it off is the rollback. It changes the model only: the level's limits, tools and gate stay the same.
 */
export function levelTier(level: Level, env: Record<string, string | undefined> = process.env): Exclude<Tier, "deterministic" | "requested"> {
  if (level === 2 && env.AGENT_LEVEL2_ECONOMICAL?.trim().toLowerCase() === "on") return "economical";
  return LEVEL_TIER[level];
}

/** Events whose consequences reach a customer relationship or the schedule: they start at Strategic. */
const STRATEGIC_EVENTS = new Set(["care_request.opened", "care_request.needs_attention", "retention_case.opened", "retention_signal.raised", "assignment.declined", "assignment.no_show_suspected"]);
/** Events that only need a read and a short answer. */
const RAPID_EVENTS = new Set(["application.received"]);

/**
 * What a caller can observe about the work before it starts. Each one is a fact about the task, never a model's opinion:
 *   routine              a read and a short answer (classifying a message, a status)
 *   follow_up            a standard follow-up on a record already in progress
 *   conflicting_context  the records the agent will read disagree (two prices, two schedules)
 *   cross_agent          the work plans across more than one agent's lane
 *   consequential        money moves, or the schedule or a customer relationship changes
 */
export const SIGNALS = ["routine", "follow_up", "conflicting_context", "cross_agent", "consequential"] as const;
export type Signal = (typeof SIGNALS)[number];

export type RouteInput = {
  agent: Agent;
  trigger: { kind: "event" | "schedule" | "manual" | "resume"; name: string };
  /** Deep is allowed for this request: an Owner asked for it themselves (the Owner's decision of December 10, 2026). */
  deepAllowed?: boolean;
  /** Set by a caller that asked for deep work explicitly (an Owner's request for analysis). */
  requestDeep?: boolean;
  signals?: readonly Signal[];
};

export type Route = {
  level: Level;
  tier: Exclude<Tier, "deterministic" | "requested">;
  /** The model to use, or null to keep the deployment's own. */
  model: string | null;
  limits: { maxSteps: number; maxCostMicros: number; timeoutMs: number };
  why: string;
  version: string;
};

/** The level for a run, from what started it and what the caller could observe about it. Pure. */
export function levelFor(input: RouteInput): { level: Level; why: string } {
  const { trigger } = input;
  const signals = new Set(input.signals ?? []);
  if (input.requestDeep) return input.deepAllowed ? { level: 4, why: "The Owner asked for deeper analysis." } : { level: 3, why: "Deeper analysis was asked for, but only the Owner can ask for it, so it runs at Strategic instead." };
  if (trigger.name.startsWith("handoff.")) return { level: 3, why: "Work handed over by another agent." };
  if (signals.has("cross_agent")) return { level: 3, why: "The work plans across more than one agent's lane." };
  if (signals.has("conflicting_context")) return { level: 3, why: "The records it will read disagree, so it has to weigh them." };
  if (signals.has("consequential")) return { level: 3, why: "Money, the schedule or a customer relationship is affected." };
  if (trigger.kind === "event" && STRATEGIC_EVENTS.has(trigger.name)) return { level: 3, why: `"${trigger.name}" affects a customer or the schedule.` };
  if (trigger.kind === "event" && RAPID_EVENTS.has(trigger.name)) return { level: 1, why: `"${trigger.name}" needs a read and a short answer.` };
  if (signals.has("routine")) return { level: 1, why: "A read and a short answer." };
  if (signals.has("follow_up")) return { level: 2, why: "A standard follow-up." };
  if (trigger.kind === "schedule") return { level: 2, why: "A routine sweep." };
  return { level: 2, why: "Standard agent work." };
}

/**
 * The route for one run. `env` is the deployment's settings, so a pinned model (AGENT_LLM_MODEL) or another
 * provider is left alone. Pure.
 */
export function routeRun(input: RouteInput, env: Record<string, string | undefined> = process.env): Route {
  const { level, why } = levelFor(input);
  const tier = levelTier(level, env);
  const entry = tierModel(tier);
  const provider = agentProviderName(env);
  const pinned = Boolean(env.AGENT_LLM_MODEL?.trim() || (provider === "openrouter" && env.OPENROUTER_AGENT_MODEL?.trim()));
  let model: string | null = null;
  let note = "";
  if (pinned) note = " The deployment pins its model, so it is kept.";
  // OpenRouter serves the registry's Anthropic models under its own ids (providers/openrouter.ts), so the level's model still applies.
  else if (provider === "openrouter" && entry.provider === "anthropic") model = entry.model;
  else if (provider !== entry.provider) note = ` The runtime's provider is ${provider}, so its own model is kept.`;
  else model = entry.model;
  return { level, tier, model, limits: LEVEL_LIMITS[level], why: `${LEVEL_WORDS[level]}. ${why}${note}`, version: ROUTER_VERSION };
}

/** Who asked for the run, as the runtime knows it, and what they asked for. */
export type Reasoning = { deep?: boolean; requestedBy?: Id<"members">; signals?: readonly Signal[] };

/**
 * The route for a run being created (agents/runtime/runs.ts enqueueAgentRun). It resolves the one thing `routeRun` can't
 * know by itself: whether a Deep request came from the company's Owner. A Manager's request, a request from another
 * company's member, and a request from an event or a schedule all run at Strategic, and the route says why. Nothing here
 * widens authority: the gate decides every action at the Owner's levels whatever model answers.
 */
export async function routeFor(ctx: QueryCtx | MutationCtx, input: { companyId: Id<"companies">; agent: Agent; trigger: RouteInput["trigger"]; reasoning?: Reasoning }, env: Record<string, string | undefined> = process.env): Promise<Route> {
  const reasoning = input.reasoning ?? {};
  let deepAllowed = false;
  if (reasoning.deep && reasoning.requestedBy && input.trigger.kind === "manual") {
    const member = await ctx.db.get(reasoning.requestedBy);
    deepAllowed = member !== null && member.companyId === input.companyId && member.role === "owner" && member.status === "active";
  }
  return routeRun({ agent: input.agent, trigger: input.trigger, requestDeep: reasoning.deep === true, deepAllowed, signals: reasoning.signals }, env);
}

/**
 * The runtime's hook: the provider settings for this run. It returns the env to pass to `agentProvider(env)` with the
 * routed model in AGENT_LLM_MODEL, and the route to record. The runtime keeps calling its own factory.
 */
export function chooseProvider(env: Record<string, string | undefined>, input: RouteInput): { env: Record<string, string | undefined>; route: Route } {
  const route = routeRun(input, env);
  return { env: route.model ? envWith(env, { AGENT_LLM_MODEL: route.model }) : env, route };
}

export type MayRun = { ok: true; checked: "billing" | "unchecked"; why?: string } | { ok: false; why: string };

/**
 * Whether a run may take its next step, from the company's plan and Selestial's copy of its credit balance. Called by
 * the runtime's checkpoint before every turn, so it is also the last stop before each model call. Fails closed on a
 * known empty balance or an ended plan.
 *
 * Production never runs agent work it cannot meter (the Owner's decision of December 10, 2026): billing not
 * connected, no rate card, no published `agent_run` price, or no credit balance on file stops the run with the reason.
 * Any other deployment says so (`unchecked`) and goes ahead, as test work that charges nothing.
 */
export async function mayRun(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, agent: Agent): Promise<MayRun> {
  const company: Doc<"companies"> | null = await ctx.db.get(companyId);
  if (!company || company.deletedAt !== undefined || company.closingAt !== undefined) return { ok: false, why: "This company is closed." };
  const plan = await agentMayAct(ctx, company, agent);
  if (!plan.ok) return { ok: false, why: plan.words };
  const state = billingState();
  const production = environment() === "production";
  // An internal test company's unpriced work runs as test work (internal.ts); the plan and release checks above still held.
  const internalTest = production && (await isInternalCompany(ctx, companyId));
  if (!state.connected) {
    if (internalTest) return { ok: true, checked: "unchecked", why: INTERNAL_TEST_WHY };
    return production ? { ok: false, why: "Agent work is paused: billing is not connected, so it can't be metered." } : { ok: true, checked: "unchecked", why: "Billing is not connected on this deployment, so credits were not checked." };
  }
  if (production) {
    const price = pricing("agent_run", 1);
    if (!price.ok) return internalTest ? { ok: true, checked: "unchecked", why: INTERNAL_TEST_WHY } : { ok: false, why: `Agent work is paused: ${price.message}` };
  }
  const account = await accountFor(ctx, companyId, state.env);
  if ((!account || account.credits === null) && internalTest) return { ok: true, checked: "unchecked", why: INTERNAL_TEST_WHY };
  if (!account || account.credits === null) return production ? { ok: false, why: "No credit balance is on file yet, so agent work waits for billing to sync." } : { ok: true, checked: "unchecked", why: "No credit balance is on file yet." };
  if (account.credits.remaining <= 0) return { ok: false, why: "The company has no credits left. Nothing is bought automatically." };
  return { ok: true, checked: "billing" };
}
