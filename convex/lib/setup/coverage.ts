/**
 * Which plan covers everything the Owner chose. Pure: the server resolves it from the verified plan, bonuses, who may
 * buy each plan today and the catalog, and the screens show exactly that answer.
 *
 * The rules, in order:
 *   1. A plan the company already has that covers every chosen outcome is kept. Nothing is recommended or charged.
 *   2. Otherwise the least expensive plan anyone can buy today that covers all of them, compared at each plan's regular
 *      monthly price (an introductory price ends, so it is shown but never decides).
 *   3. When no plan on sale covers all of them, nothing is picked for the Owner: each plan is listed with what it leaves
 *      out, and they either set those outcomes aside themselves or choose another plan.
 *
 * Which outcome comes first never matters here: it changes the order of the work, not what a plan must include.
 * Outcomes the Owner set aside (setup.deferred) are left out, and are never set aside for them.
 */
import { isUpgrade } from "../subscriptions/plans";
import { AGENT_CATALOG, agentReleased, companyIncludesAgent, FULL_PLANS, isFullPlan, planOnSale, PLANS, type AgentId, type PlanId } from "../billing/catalog";
import type { Releases } from "../billing/entitlements";
import { OUTCOMES, outcomeOf, type OutcomeId } from "./outcomes";
import type { Priority } from "./schema";

export type FullPlanId = (typeof FULL_PLANS)[number];

export type PlanOption = {
  plan: FullPlanId;
  name: string;
  /** The regular price. An offer, if the company has one, is shown beside it and never decides the recommendation. */
  monthlyCents: number;
  covers: OutcomeId[];
  leavesOut: OutcomeId[];
};

export type Coverage = {
  /** What the plan has to cover: chosen and not set aside, each once, in the order they were chosen. */
  needed: OutcomeId[];
  deferred: OutcomeId[];
  /**
   * covered      the verified plan covers all of it: no purchase
   * recommended  `recommended` covers all of it and can be bought today
   * no_single    no plan on sale covers all of it: `options` say what each would leave out
   * nothing      nothing chosen yet, or everything was set aside
   */
  state: "covered" | "recommended" | "no_single" | "nothing";
  current: { plan: PlanId; name: string; covers: OutcomeId[]; leavesOut: OutcomeId[] } | null;
  recommended: PlanOption | null;
  /** Every plan that can be bought today and adds something, cheapest first. */
  options: PlanOption[];
  /** Chosen outcomes no plan on sale opens at all (unreleased, or only on a waitlisted plan). */
  unavailable: OutcomeId[];
};

export type CoverageInput = {
  priority: Priority | null;
  secondary: readonly Priority[];
  deferred?: readonly Priority[];
  plan: PlanId | null;
  bonuses?: readonly { agent: string }[];
  /** Who may buy each plan now (lib/subscriptions/release.ts). Without it, the code's own on-sale list is read. */
  releases?: Releases;
};

/** The chosen outcomes to build now, in order: the first one, then the others that aren't set aside. */
export function activeSelection(input: Pick<CoverageInput, "priority" | "secondary" | "deferred">): Priority[] {
  const set = new Set((input.deferred ?? []).map(outcomeOf));
  const all = [input.priority, ...input.secondary].filter((value): value is Priority => Boolean(value));
  const seen = new Set<Priority>();
  return all.filter((value) => !seen.has(value) && (seen.add(value), true) && (value === input.priority || !set.has(outcomeOf(value))));
}

/** The secondary outcomes a build works on: everything but the first one and what was set aside. */
export function activeSecondary(input: Pick<CoverageInput, "priority" | "secondary" | "deferred">): Priority[] {
  return activeSelection(input).filter((value) => value !== input.priority);
}

const onSale = (plan: PlanId, releases: Releases | undefined) => (releases && plan !== "recruiter" ? releases[plan as keyof Releases] === "public" : planOnSale(plan));

export function coverageOf(input: CoverageInput): Coverage {
  const needed = [...new Set(activeSelection(input).map(outcomeOf))];
  const deferred = [...new Set((input.deferred ?? []).map(outcomeOf))].filter((id) => !needed.includes(id));
  const has = (plan: PlanId, id: OutcomeId) => agentReleased(OUTCOMES[id].agent) && companyIncludesAgent(plan, input.bonuses, OUTCOMES[id].agent);
  const split = (plan: PlanId) => ({ covers: needed.filter((id) => has(plan, id)), leavesOut: needed.filter((id) => !has(plan, id)) });

  const current = input.plan ? { plan: input.plan, name: PLANS[input.plan].name, ...split(input.plan) } : null;
  const options: PlanOption[] = FULL_PLANS.filter((plan) => onSale(plan, input.releases))
    // A plan the company already has, or a smaller one, is never offered as the way to get more.
    .filter((plan) => !input.plan || !isFullPlan(input.plan) || (plan !== input.plan && isUpgrade(input.plan, plan)))
    .map((plan) => ({ plan, name: PLANS[plan].name, monthlyCents: PLANS[plan].monthlyCents, ...split(plan) }))
    .filter((option) => option.covers.length > (current?.covers.length ?? 0))
    .sort((a, b) => a.monthlyCents - b.monthlyCents);
  const reachable = new Set([...(current?.covers ?? []), ...options.flatMap((option) => option.covers)]);
  const base = { needed, deferred, current, options, unavailable: needed.filter((id) => !reachable.has(id)) };
  if (!needed.length) return { ...base, state: "nothing", recommended: null };
  if (current && current.leavesOut.length === 0) return { ...base, state: "covered", recommended: null };
  const recommended = options.find((option) => option.leavesOut.length === 0) ?? null;
  return { ...base, state: recommended ? "recommended" : "no_single", recommended };
}

const titles = (ids: readonly OutcomeId[]) => {
  const names = ids.map((id) => AGENT_CATALOG[OUTCOMES[id].agent as AgentId].name);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

/** Why this plan, in one sentence the Owner can check against their own selection. */
export function coverageWords(coverage: Coverage): string {
  if (coverage.state === "nothing") return "Choose what you'd like help with, and we'll show the plan that covers it.";
  if (coverage.state === "covered") return `${coverage.current!.name} covers everything you chose: ${titles(coverage.needed)}. There's nothing to buy.`;
  if (coverage.recommended) {
    const { name } = coverage.recommended;
    const smaller = coverage.options.find((option) => option.leavesOut.length > 0 && option.monthlyCents < coverage.recommended!.monthlyCents);
    const why = coverage.current && coverage.current.leavesOut.length ? ` ${coverage.current.name}, your plan now, doesn't include ${titles(coverage.current.leavesOut)}.` : smaller ? ` ${smaller.name} costs less but leaves out ${titles(smaller.leavesOut)}.` : "";
    return `${name} is the least expensive plan that covers everything you chose: ${titles(coverage.needed)}.${why}`;
  }
  return `No plan you can buy today covers everything you chose.${coverage.unavailable.length ? ` ${titles(coverage.unavailable)} ${coverage.unavailable.length === 1 ? "isn't" : "aren't"} on a plan on sale.` : ""} Set those aside for later, or choose a plan for the rest.`;
}
