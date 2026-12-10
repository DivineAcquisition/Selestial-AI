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
import { accountFor, agentMayAct, billingState } from "../lib/billing/access";
// Not "../agents/runtime/providers": this file is reachable from the schema, which must not load the provider clients.
import { agentProviderName } from "../agents/runtime/providerName";
import { tierModel, type Tier } from "../lib/ai/routing";
import type { Agent } from "../lib/statuses";

export const ROUTER_VERSION = "router-2026-12-09";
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

/** Events whose consequences reach a customer relationship or the schedule: they start at Strategic. */
const STRATEGIC_EVENTS = new Set(["care_request.opened", "care_request.needs_attention", "retention_case.opened", "retention_signal.raised", "assignment.declined", "assignment.no_show_suspected"]);
/** Events that only need a read and a short answer. */
const RAPID_EVENTS = new Set(["application.received"]);

export type RouteInput = {
  agent: Agent;
  trigger: { kind: "event" | "schedule" | "manual" | "resume"; name: string };
  /** The Owner turned deeper answers on for this company. Without it, level 4 runs as level 3. */
  deepAllowed?: boolean;
  /** Set by a caller that asked for deep work explicitly (an Owner's request for analysis). */
  requestDeep?: boolean;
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

/** The level for a run, from what started it. Pure. */
export function levelFor(input: RouteInput): { level: Level; why: string } {
  const { trigger } = input;
  if (input.requestDeep) return input.deepAllowed ? { level: 4, why: "Deep analysis was asked for." } : { level: 3, why: "Deep analysis was asked for, but deeper answers are off for this company." };
  if (trigger.name.startsWith("handoff.")) return { level: 3, why: "Work handed over by another agent." };
  if (trigger.kind === "event" && STRATEGIC_EVENTS.has(trigger.name)) return { level: 3, why: `"${trigger.name}" affects a customer or the schedule.` };
  if (trigger.kind === "event" && RAPID_EVENTS.has(trigger.name)) return { level: 1, why: `"${trigger.name}" needs a read and a short answer.` };
  if (trigger.kind === "schedule") return { level: 2, why: "A routine sweep." };
  return { level: 2, why: "Standard agent work." };
}

/**
 * The route for one run. `env` is the deployment's settings, so a pinned model (AGENT_LLM_MODEL) or another
 * provider is left alone. Pure.
 */
export function routeRun(input: RouteInput, env: Record<string, string | undefined> = process.env): Route {
  const { level, why } = levelFor(input);
  const tier = LEVEL_TIER[level];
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

/**
 * The runtime's hook: the provider settings for this run. It returns the env to pass to `agentProvider(env)` with the
 * routed model in AGENT_LLM_MODEL, and the route to record. The runtime keeps calling its own factory.
 */
export function chooseProvider(env: Record<string, string | undefined>, input: RouteInput): { env: Record<string, string | undefined>; route: Route } {
  const route = routeRun(input, env);
  return { env: route.model ? { ...env, AGENT_LLM_MODEL: route.model } : env, route };
}

export type MayRun = { ok: true; checked: "billing" | "unchecked"; why?: string } | { ok: false; why: string };

/**
 * Whether a run may take its next step, from the company's plan and Selestial's copy of its credit balance. Called by
 * the runtime's checkpoint before every turn. Fails closed on a known empty balance or an ended plan; where billing is
 * not connected on this deployment it says so (`unchecked`) rather than pretending a check happened.
 */
export async function mayRun(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, agent: Agent): Promise<MayRun> {
  const company: Doc<"companies"> | null = await ctx.db.get(companyId);
  if (!company || company.deletedAt !== undefined || company.closingAt !== undefined) return { ok: false, why: "This company is closed." };
  const plan = await agentMayAct(ctx, company, agent);
  if (!plan.ok) return { ok: false, why: plan.words };
  const state = billingState();
  if (!state.connected) return { ok: true, checked: "unchecked", why: "Billing is not connected on this deployment, so credits were not checked." };
  const account = await accountFor(ctx, companyId, state.env);
  if (!account || account.credits === null) return { ok: true, checked: "unchecked", why: "No credit balance is on file yet." };
  if (account.credits.remaining <= 0) return { ok: false, why: "The company has no credits left. Nothing is bought automatically." };
  return { ok: true, checked: "billing" };
}
