/**
 * Enterprise contracts (the Owner's decisions of December 14, 2026):
 *
 *   - all released agents: an active contract reads as Expand for every agent and feature, and Expand lists every agent;
 *   - limits per contract, never below Expand's (ENTERPRISE_FLOOR);
 *   - a custom Autumn plan per company at the negotiated price, with its monthly credits;
 *   - created, offered and ended by staff admins only; the company's Owner accepts and pays in Plan & Usage;
 *   - when a contract ends, the company has no plan ("Choose a plan"); its records stay readable.
 *
 * Autumn stays the authority on whether the company is paying: a contract grants nothing until billing sync reads its
 * Autumn plan on the company's active subscription (convex/enterprise.ts onSynced).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import { OBJECTIVES, PLAN_LIMITS, type LimitedResource } from "../subscriptions/plans";
import { AGENT_CATALOG, AGENT_IDS, AUTUMN, ENTERPRISE_PREFIX, PLAN_FEATURES, type PlanFeature } from "./catalog";

export { ENTERPRISE_PREFIX };

export type ContractLimits = Record<LimitedResource | "objectives", number>;

/** No contract goes below Expand. */
export const ENTERPRISE_FLOOR: ContractLimits = { ...PLAN_LIMITS.expand!, objectives: OBJECTIVES.limits.expand };

/** Contracts beyond these are a typing mistake, not a negotiation: write to engineering first. */
const CEILING: ContractLimits = { office_users: 5000, active_cleaners: 50_000, locations: 1000, objectives: 1000 };
const MAX_MONTHLY_CENTS = 1_000_000_00;
const MAX_CREDITS = 10_000_000;

export const LIMIT_WORDS: Record<keyof ContractLimits, string> = { office_users: "office users", active_cleaners: "active cleaners", locations: "locations", objectives: "running objectives" };

/** Whether Autumn's plan id is one company's Enterprise plan. */
export function isEnterpriseAutumnPlan(planId: string | null | undefined): boolean {
  return typeof planId === "string" && planId.startsWith(ENTERPRISE_PREFIX) && planId.length > ENTERPRISE_PREFIX.length;
}

export type ContractTerms = { monthlyCents: number; includedCredits: number; limits: ContractLimits; startsAt: number; endsAt?: number; note?: string };

/** The terms as staff typed them, checked: whole numbers, a price, Expand as the floor, an end after the start. */
export function checkTerms(terms: ContractTerms, now: number): ContractTerms {
  const whole = (value: number) => Number.isInteger(value) && value >= 0;
  if (!whole(terms.monthlyCents) || terms.monthlyCents < 100 || terms.monthlyCents > MAX_MONTHLY_CENTS) throw userError("Enter the negotiated monthly price in whole dollars and cents, at least $1.");
  if (!whole(terms.includedCredits) || terms.includedCredits > MAX_CREDITS) throw userError("Enter the AI credits included each month as a whole number.");
  for (const key of Object.keys(ENTERPRISE_FLOOR) as (keyof ContractLimits)[]) {
    const value = terms.limits[key];
    if (!whole(value)) throw userError(`Enter ${LIMIT_WORDS[key]} as a whole number.`);
    if (value < ENTERPRISE_FLOOR[key]) throw userError(`Enterprise allows at least Expand's ${ENTERPRISE_FLOOR[key]} ${LIMIT_WORDS[key]}.`);
    if (value > CEILING[key]) throw userError(`${value} ${LIMIT_WORDS[key]} is more than a contract can set here. Check the number.`);
  }
  if (!Number.isFinite(terms.startsAt) || terms.startsAt < now - 31 * 86_400_000) throw userError("Choose a start date no more than a month ago.");
  if (terms.endsAt !== undefined && (!Number.isFinite(terms.endsAt) || terms.endsAt <= terms.startsAt + 86_400_000)) throw userError("The end date must be at least a day after the start.");
  const note = terms.note?.trim().slice(0, 1000);
  return { monthlyCents: terms.monthlyCents, includedCredits: terms.includedCredits, limits: { office_users: terms.limits.office_users, active_cleaners: terms.limits.active_cleaners, locations: terms.limits.locations, objectives: terms.limits.objectives }, startsAt: terms.startsAt, ...(terms.endsAt !== undefined ? { endsAt: terms.endsAt } : {}), ...(note ? { note } : {}) };
}

type Ctx = QueryCtx | MutationCtx;

/** The company's contract in one state, the most recent first. */
export async function contractIn(ctx: Ctx, companyId: Id<"companies">, state: Doc<"enterpriseContracts">["state"]): Promise<Doc<"enterpriseContracts"> | null> {
  return await ctx.db
    .query("enterpriseContracts")
    .withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", state))
    .order("desc")
    .first();
}

/** The contract that decides this company's access and limits now, if any. */
export async function activeContract(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"enterpriseContracts"> | null> {
  return await contractIn(ctx, companyId, "active");
}

/** The contract in progress (draft, being made or offered): at most one at a time. */
export async function openContract(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"enterpriseContracts"> | null> {
  for (const state of ["draft", "creating", "offered"] as const) {
    const row = await contractIn(ctx, companyId, state);
    if (row) return row;
  }
  return null;
}

/** A new, never reused Autumn plan id for this company's contract. */
export function autumnPlanIdFor(companyId: Id<"companies">, contractId: Id<"enterpriseContracts">): string {
  const clean = (value: string) => value.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return `${ENTERPRISE_PREFIX}${clean(companyId).slice(-10)}_${clean(contractId).slice(-8)}`;
}

/**
 * The body of Autumn's POST /v1/plans.create for a contract: its own plan in Selestial's group (so it replaces any other
 * plan the company has), at the negotiated monthly price, with its monthly credits and every agent and feature Expand has.
 */
export function autumnPlanBody(contract: Pick<Doc<"enterpriseContracts">, "monthlyCents" | "includedCredits" | "autumnPlanId">, companyName: string): Record<string, unknown> {
  const agentFeature = (agent: string) => `agent_${agent.replace(/-/g, "_")}`;
  return {
    plan_id: contract.autumnPlanId,
    group: "selestial",
    name: `Enterprise · ${companyName}`.slice(0, 120),
    description: "Selestial Enterprise, negotiated for one company.",
    price: { amount: contract.monthlyCents / 100, interval: "month" },
    items: [
      { feature_id: AUTUMN.credits, included: contract.includedCredits, reset: { interval: "month" } },
      ...AGENT_IDS.filter((agent) => AGENT_CATALOG[agent].plans.includes("expand")).map((agent) => ({ feature_id: agentFeature(agent) })),
      ...(Object.keys(PLAN_FEATURES) as PlanFeature[]).filter((key) => (PLAN_FEATURES[key].plans as readonly string[]).includes("expand")).map((key) => ({ feature_id: `feature_${key}` })),
    ],
    metadata: { selestial: "enterprise", contract: String(contract.autumnPlanId) },
  };
}
