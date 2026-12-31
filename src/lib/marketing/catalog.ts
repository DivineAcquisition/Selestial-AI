/**
 * What the public site may say about agents, plans and prices, read from the product's own definitions
 * instead of retyped: departments and agents from convex/lib/departments.ts, plan inclusions, the early-user
 * offer and public prices from convex/lib/billing/publicCatalog.ts. Copy in content.ts describes; this file decides.
 *
 * This file reaches the browser, so it imports publicCatalog.ts and never catalog.ts: the internal Expand price must not
 * be in any bundle a visitor downloads (convex/lib/billing/publicCatalog.test.ts checks).
 *
 * "Built" is not the same as "every production prerequisite is met" (docs/website/00-refresh-audit.md lists
 * what still needs verification), so availability here only ever says what the code releases and sells.
 */
import { AGENT_PROFILES, DEPARTMENTS, type DepartmentId } from "../../../convex/lib/departments";
import { AGENT_CATALOG, EARLY_BONUS_AGENTS, EARLY_OFFER, PLANS_ON_SALE, PUBLIC_MONTHLY_CENTS, agentReleased, type AgentId, type PublicPricedPlan } from "../../../convex/lib/billing/publicCatalog";
import { PLAN_NAMES } from "../../../convex/lib/subscriptions/names";

export type { AgentId, DepartmentId };

/** How a visitor can get an agent today. Exactly one applies. */
export type Availability =
  /** Released and included in the plan on sale. */
  | { kind: "included"; plan: string; label: string }
  /** Released, not in the plan on sale, but given with an early-user place (and in a plan no longer sold). */
  | { kind: "early_bonus"; plan: string; label: string }
  /** Released, but only in a plan that is not on sale. */
  | { kind: "not_on_sale"; label: string }
  | { kind: "not_released"; label: string };

/** A price as the site writes it. */
function dollars(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

/**
 * A plan a company can buy now, as the pricing page shows it. Which plans are on sale is a staff release setting in the
 * backend (convex/lib/subscriptions/release.ts), not a line of code: Launch opened that way. So a page that names a plan
 * or a price reads them from the pricing page's own view (src/lib/pricing/sale.ts) and passes them here. Without them
 * (the backend unreachable, or a page that doesn't ask) the answer is the code default, which has no plan opened since.
 */
export type SalePlan = { id: PublicPricedPlan; name: string; price: string; trialDays: number | null; early: { price: string; months: number; places: number } | null };
export type Sale = readonly SalePlan[];

export const DEFAULT_SALE: Sale = PLANS_ON_SALE.map((id) => {
  const plan = id as PublicPricedPlan;
  const early = plan === EARLY_OFFER.plan ? { price: dollars(EARLY_OFFER.monthlyCents), months: EARLY_OFFER.months, places: EARLY_OFFER.places } : null;
  return { id: plan, name: PLAN_NAMES[plan], price: dollars(PUBLIC_MONTHLY_CENTS[plan]), trialDays: null, early };
});

export function availabilityOf(agent: AgentId, sale: Sale = DEFAULT_SALE): Availability {
  if (!agentReleased(agent)) return { kind: "not_released", label: "Not available yet" };
  const plans = sale.filter((plan) => AGENT_CATALOG[agent].plans.includes(plan.id)).map((plan) => plan.name);
  if (plans.length > 0) return { kind: "included", plan: listNames(plans), label: `Included in ${listNames(plans)}` };
  if ((EARLY_BONUS_AGENTS as readonly string[]).includes(agent)) return { kind: "early_bonus", plan: listNames(sale.map((plan) => plan.name)), label: "Early-user bonus" };
  return { kind: "not_on_sale", label: "Not in the current plan" };
}

/** The agent's name as the product writes it ("Care", not "customer-care"). */
export function agentDisplayName(agent: AgentId): string {
  return AGENT_PROFILES[agent].name;
}

export type DepartmentView = { id: DepartmentId; name: string; purpose: string; agents: { id: AgentId; name: string; availability: Availability }[] };

/** The departments in the product's order, each with its agents in the product's order. */
export const DEPARTMENT_VIEWS: readonly DepartmentView[] = DEPARTMENTS.map((department) => ({
  id: department.id,
  name: department.name,
  purpose: department.purpose,
  agents: department.agents.map((id) => ({ id: id as AgentId, name: agentDisplayName(id as AgentId), availability: availabilityOf(id as AgentId) })),
}));

export const ALL_AGENTS: readonly AgentId[] = DEPARTMENT_VIEWS.flatMap((department) => department.agents.map((agent) => agent.id));

/** Agents included in the plan on sale, and the bonus agents an early-user place adds. */
export const INCLUDED_AGENTS: readonly AgentId[] = ALL_AGENTS.filter((id) => availabilityOf(id).kind === "included");
export const BONUS_AGENTS: readonly AgentId[] = ALL_AGENTS.filter((id) => availabilityOf(id).kind === "early_bonus");

/** The one plan on sale and its approved early-user price, as the pricing section writes them. */
export const PLAN_FACTS = (() => {
  // Only a plan with a public price can be the plan on sale: the site never states an internal price
  // (content.test.ts checks the price shown is the catalog's).
  const planId = PLANS_ON_SALE[0] as PublicPricedPlan;
  return {
    id: planId,
    name: PLAN_NAMES[planId],
    price: dollars(PUBLIC_MONTHLY_CENTS[planId]),
    early: {
      price: dollars(EARLY_OFFER.monthlyCents),
      months: EARLY_OFFER.months,
      places: EARLY_OFFER.places,
      /** The early price applies to the plan on sale only. */
      appliesTo: PLAN_NAMES[EARLY_OFFER.plan],
    },
  };
})();

/** "Marketing, Sales, Retention, Dispatch, Care and Recruiter": a list in plain English. */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** "Launch includes Sales, Dispatch and Recruiter. Operate includes ...": each plan on sale with its released agents. */
export function includesLine(sale: Sale = DEFAULT_SALE): string {
  const agentsIn = (plan: SalePlan) => ALL_AGENTS.filter((id) => agentReleased(id) && AGENT_CATALOG[id].plans.includes(plan.id)).map(agentDisplayName);
  return sale.map((plan) => `${plan.name} includes ${listNames(agentsIn(plan))}.`).join(" ");
}

/** "Launch is $149 a month. Operate is $299 a month; the first 25 companies pay $249 a month for their first 12 months." */
export function pricesLine(sale: Sale = DEFAULT_SALE): string {
  return sale.map((plan) => `${plan.name} is ${plan.price} a month${plan.early ? `; the first ${plan.early.places} companies pay ${plan.early.price} a month for their first ${plan.early.months} months` : ""}.`).join(" ");
}

/** "New companies can try Launch or Operate free for 7 days. A card is required." Null while no trial is offered. */
export function trialLine(sale: Sale = DEFAULT_SALE): string | null {
  const trials = sale.filter((plan) => plan.trialDays);
  if (trials.length === 0) return null;
  const same = trials.every((plan) => plan.trialDays === trials[0].trialDays);
  const which = same ? `${trials.map((plan) => plan.name).join(" or ")} free for ${trials[0].trialDays} days` : listNames(trials.map((plan) => `${plan.name} free for ${plan.trialDays} days`));
  return `New companies can try ${which}. A card is required.`;
}

/** One line on whether and how a company gets the agent today, for agent pages and cards. */
export function planLine(agent: AgentId, sale: Sale = DEFAULT_SALE): string {
  const availability = availabilityOf(agent, sale);
  switch (availability.kind) {
    case "included":
      return `Included in ${availability.plan}.`;
    case "early_bonus":
      return `Included for companies on the ${PLAN_FACTS.early.price} early-user price, and kept after the ${PLAN_FACTS.early.months} months.`;
    case "not_on_sale":
      return "Not in the plan on sale today.";
    case "not_released":
      return "Not released yet.";
  }
}
