/**
 * May this work run? Five questions, asked separately and answered in words, so a person can tell a plan
 * limit from an unreleased agent, an empty balance, a missing connection, their own role, or Autumn being
 * unreachable:
 *
 *   1. released      the agent or feature exists (catalog.ts), whatever anyone pays
 *   2. plan          the company's verified plan includes it (the copy of Autumn's record)
 *   3. permission    the person's role allows it (checked by the caller, which knows the action)
 *   4. credits       Autumn holds enough credits for it (only at reservation, in an action)
 *   5. integration   what it needs is connected (checked by the caller)
 *
 * Tenant isolation and roles never depend on billing: they are checked before any of this, by the
 * access builders, whether or not Autumn is reachable.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { autumnConfig, type AutumnEnv } from "./autumn";
import { AGENT_CATALOG, agentReleased, companyIncludesAgent, isFullPlan, PLAN_FEATURES, planIncludesFeature, PLANS, type AgentId, type PlanFeature, type PlanId } from "./catalog";
import { activeRateCard, priceOf, TASKS, withinSpec, type RateCard, type Task, type Variant } from "./rateCards";
import type { Block } from "./schema";
import { DEMO_UNSAFE, presenterEnvironment } from "../presenter/identity";

export type Verdict = { ok: true } | { ok: false; block: Block; message: string };
const no = (block: Block, message: string): Verdict => ({ ok: false, block, message });

/** The Autumn customer id for a company: derived here, on the server, from the company id alone. */
export function customerIdFor(companyId: Id<"companies">): string {
  return `company_${companyId}`;
}

/** The company's verified plan: what billing sync last copied from Autumn. Retired staff-set values grant nothing. */
export function verifiedPlan(company: Pick<Doc<"companies">, "plan">): PlanId | null {
  return company.plan === "essentials" || company.plan === "operate" || company.plan === "expand" || company.plan === "recruiter" ? company.plan : null;
}

export type BillingState =
  | { connected: false; message: string }
  | { connected: true; env: AutumnEnv; card: RateCard | null; problem: string | null };

/** Whether this deployment can charge for AI work at all, and with which rate card. */
/** Whether scheduled agent work needs a plan even for a company that never had one: always with live billing. */
export function planRequired(env: Record<string, string | undefined> = process.env): boolean {
  if (env.AGENT_PLAN_REQUIRED?.trim().toLowerCase() === "on") return true;
  const state = billingState();
  return state.connected && state.env === "production";
}

export function billingState(): BillingState {
  const config = autumnConfig();
  if (!config) return { connected: false, message: "AI work is paused while billing is being set up." };
  const card = activeRateCard();
  if (!card) return { connected: true, env: config.env, card: null, problem: "No rate card is selected (BILLING_RATE_CARD), so AI work cannot be priced." };
  if (card.fixture && config.env === "production") return { connected: true, env: config.env, card: null, problem: "The selected rate card holds test values and cannot be used with a live billing key." };
  return { connected: true, env: config.env, card, problem: null };
}

export async function accountFor(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, env: AutumnEnv): Promise<Doc<"billingAccounts"> | null> {
  return ctx.db
    .query("billingAccounts")
    .withIndex("by_company_env", (q) => q.eq("companyId", companyId).eq("env", env))
    .unique();
}

/**
 * Whether paid access has ended, as opposed to never begun: billing is connected, Selestial's copy of Autumn's
 * record exists for the company, and it shows no active plan. Billing clears the company's plan in both cases,
 * so "no plan" alone cannot tell a cancelled company from one still choosing (lib/messaging/policy.ts).
 */
export async function planEnded(ctx: QueryCtx | MutationCtx, company: Pick<Doc<"companies">, "_id" | "plan">): Promise<boolean> {
  const state = billingState();
  if (!state.connected || verifiedPlan(company)) return false;
  const account = await accountFor(ctx, company._id, state.env);
  return account !== null && account.plan === null;
}

/**
 * Whether an agent's own work may take steps for this company, or only keep what arrives on file for a person
 * (the Owner's decision of December 1, 2026: "record only"). A verified plan that doesn't include the agent, or
 * a subscription that ended, is record only. A company still choosing its plan is not stopped here: AI work
 * still needs a plan through billing (lib/billing/executions.ts).
 */
export async function agentMayAct(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, agent: AgentId): Promise<{ ok: true } | { ok: false; words: string }> {
  // A backend whose presenter demo settings are unsafe takes no agent steps at all (convex/lib/presenter/identity.ts).
  if (presenterEnvironment().state === "unsafe") return { ok: false, words: DEMO_UNSAFE };
  if (verifiedPlan(company)) {
    const verdict = agentVerdict(company, agent);
    return verdict.ok ? { ok: true } : { ok: false, words: verdict.message };
  }
  if (await planEnded(ctx, company)) return { ok: false, words: `The subscription has ended, so ${AGENT_CATALOG[agent].name} takes no steps.` };
  // With live billing, a company with no plan gets no agent work on a schedule either: what a plan opens is never
  // handed out for free (docs/launch/readiness.md, "Rules-based agent work ignores the plan"). The sandbox and local
  // development keep working without a plan, as before, unless AGENT_PLAN_REQUIRED=on asks for the live rule.
  if (planRequired()) return { ok: false, words: `${AGENT_CATALOG[agent].name} needs an active plan.` };
  return { ok: true };
}

/** Questions 1 and 2 for an agent. A paid plan never makes an unreleased agent available. */
export function agentVerdict(company: Pick<Doc<"companies">, "plan"> & Partial<Pick<Doc<"companies">, "agentBonuses">>, agent: AgentId): Verdict {
  const name = AGENT_CATALOG[agent].name;
  if (!agentReleased(agent)) return no("not_released", `${name} is not released yet. No plan or purchase makes it available before then.`);
  const plan = verifiedPlan(company);
  if (!plan) return no("plan", `${name} needs an active plan.`);
  if (!companyIncludesAgent(plan, company.agentBonuses, agent)) return no("plan", `${name} isn't part of the ${PLANS[plan].name} plan.`);
  return { ok: true };
}

/**
 * Whether a company whose plan is known may use the platform's own AI work (Selestial AI's answers among it), which no agent
 * covers. Asked when work is charged (executions.ts) and to say so in Chat before anyone writes (convex/chatHistory.ts).
 */
export function platformVerdict(company: Pick<Doc<"companies">, "plan">, work: "chat" | "studio" | "services" | "knowledge"): Verdict {
  const plan = verifiedPlan(company);
  if (work === "chat" && plan === null) return no("plan", "Company Chat needs an active plan.");
  if (plan !== null && !isFullPlan(plan)) return no("plan", "This isn't part of the Recruiter plan. Operate includes Company Chat and the rest of the platform.");
  return { ok: true };
}

/** Questions 1 and 2 for a platform feature that differs by plan. */
/**
 * Features that aren't released yet but may be tried on this backend: UNRELEASED_FEATURES, a comma-separated list. It works
 * only while billing is connected to Autumn's sandbox, so nothing set by mistake can open one in production. The company
 * still needs a plan that has the feature.
 */
export function openForTesting(feature: PlanFeature, env: Record<string, string | undefined> = process.env): boolean {
  if (!env.UNRELEASED_FEATURES?.split(",").some((name) => name.trim() === feature)) return false;
  const state = billingState();
  return state.connected && state.env !== "production";
}

export function featureVerdict(company: Pick<Doc<"companies">, "plan">, feature: PlanFeature): Verdict {
  const entry = PLAN_FEATURES[feature];
  if (!entry.built && !openForTesting(feature)) return no("not_released", `${entry.name} is not available yet. No plan or purchase makes it available before then.`);
  const plan = verifiedPlan(company);
  if (!plan) return no("plan", `${entry.name} isn't part of the plan Selestial offers today.`);
  if (!planIncludesFeature(plan, feature)) return no("plan", `${entry.name} isn't part of the ${PLANS[plan].name} plan.`);
  return { ok: true };
}

/**
 * What a person or a job is trying to do with a capability. Each caller asks for the least it needs, so viewing a
 * record never needs what running an agent needs.
 *
 *   view, export       records already there: open on every plan, so a company that left a plan keeps its history
 *   create, edit       new or changed records in the capability's own workspace
 *   configure          the capability's settings and connections
 *   execute, publish   starting work, or making something live
 *   background         a scheduled or provider-driven step taken without a person in the loop
 */
export const OPERATIONS = ["view", "export", "create", "edit", "configure", "execute", "publish", "background"] as const;
export type Operation = (typeof OPERATIONS)[number];

/** A capability: an agent, or a platform feature that differs by plan (lib/billing/entitledModules.ts Requirement). */
export type Capability = { agent: AgentId } | { feature: PlanFeature };

/**
 * Questions 1 and 2 for one operation on one capability. Reads and exports are never refused by plan; every other
 * operation needs the agent or feature released and on the verified plan (or an explicit grant). Background work
 * also answers to agentMayAct, which knows whether a plan has ended; callers that run in the background ask that too.
 */
export function operationVerdict(company: Pick<Doc<"companies">, "plan"> & Partial<Pick<Doc<"companies">, "agentBonuses">>, capability: Capability, operation: Operation): Verdict {
  if (operation === "view" || operation === "export") return { ok: true };
  return "agent" in capability ? agentVerdict(company, capability.agent) : featureVerdict(company, capability.feature);
}

/** Whether a task can be priced right now, and at what. */
export function pricing(task: Task, units: number, variant: Variant = {}): { ok: true; card: RateCard; env: AutumnEnv; rate: number; credits: number } | { ok: false; block: Block; message: string } {
  const state = billingState();
  if (!state.connected) return no("not_connected", state.message) as { ok: false; block: Block; message: string };
  if (!state.card) return no("not_approved", state.problem ?? "AI work cannot be priced yet.") as { ok: false; block: Block; message: string };
  if (!TASKS[task].available) return no("not_released", `${TASKS[task].label} is not available yet.`) as { ok: false; block: Block; message: string };
  if (!withinSpec(state.card, task, variant)) return no("not_approved", `${state.card.specs?.[task]?.describe ?? "This setup"} Other settings have no published credit price yet, so this cannot run.`) as { ok: false; block: Block; message: string };
  const credits = priceOf(state.card, task, units, variant);
  const rate = priceOf(state.card, task, 1, variant);
  if (credits === null || rate === null) return no("not_approved", `The credit price for ${TASKS[task].label.toLowerCase()} has not been approved yet, so it cannot run.`) as { ok: false; block: Block; message: string };
  return { ok: true, card: state.card, env: state.env, rate, credits };
}

/** Words for each kind of block, for screens that only have the kind. */
export const BLOCK_WORDS: Record<Block, string> = {
  not_connected: "Billing is not connected",
  not_approved: "Credit prices are not approved yet",
  not_released: "Not released yet",
  plan: "Not in this plan",
  permission: "Your role cannot do this",
  credits: "Out of credits",
  integration: "Needs a connection",
  billing_unavailable: "Billing is unreachable right now",
  budget: "Over the spending limit",
  needs_authorization: "Needs the Owner's go-ahead",
  ai_limit: "The month's AI work is used",
};

/**
 * Whether a company may use a plan feature now, for code that isn't a gated module's own write: the same answer as
 * entitledBuilders gives, including development and the sandbox, where a company with no plan yet behaves as before.
 * `unreleased`: not released on any plan, so screens leave it out instead of explaining it.
 */
export async function featureOpen(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, feature: PlanFeature): Promise<{ ok: true } | { ok: false; words: string; unreleased: boolean }> {
  const verdict = featureVerdict(company, feature);
  if (verdict.ok) return { ok: true };
  if (verdict.block === "plan" && !verifiedPlan(company) && !planRequired() && !(await planEnded(ctx, company))) return { ok: true };
  return { ok: false, words: verdict.message, unreleased: verdict.block === "not_released" };
}
