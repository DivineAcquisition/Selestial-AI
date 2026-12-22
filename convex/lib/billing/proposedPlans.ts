/**
 * The three-plan line-up (docs/billing/06-cost-controls.md), as the simulator (lib/billing/simulator.ts) models it, kept
 * apart from the live catalog (lib/billing/catalog.ts) on purpose. Nothing here is sold, pushed to Autumn, shown on a
 * pricing page, or applied to an existing subscription: the live catalog decides what every company has today.
 *
 * Since the Owner's pricing brief (December 2026) the live catalog has absorbed the proposal: Essentials is a plan id
 * with its three agents and 1,500 credits, Operate has eight released agents (Prospector joined it December 18, 2026, Quality December 19), and Expand keeps all eight with
 * its approved 7,500 credits (December 18, 2026), provisionally, until its consumption costs are validated. Each row reads the live catalog,
 * so the two can't drift, and `auditProposal` reports whatever still differs instead of papering over it.
 */
import { AGENT_CATALOG, AGENT_IDS, APPROVED_INCLUDED_CREDITS, AUTUMN, EARLY_BONUS_AGENTS, EARLY_OFFER, PLANS, PLANS_ON_SALE, PLAN_IDS, RECRUITER_INTRO, agentReleased, type AgentId, type PlanId } from "./catalog";

export const PROPOSAL_VERSION = "plans-2026-12-13";

export type ProposedPlanId = "essentials" | "operate" | "expand";

export type ProposedPlan = {
  id: ProposedPlanId;
  name: string;
  monthlyCents: number;
  /** How many RELEASED agents the plan is meant to include. Agents that are coming soon are named apart. */
  agentCount: number;
  /** Which agents, from the live catalog. Null: not decided, and never filled in by guesswork. */
  agents: readonly AgentId[] | null;
  monthlyCredits: number;
  /** approved: an owner-approved value in force. provisional: kept until the workload and cost evaluation confirms it. */
  creditsStatus: "approved" | "provisional";
  /** The credits the live catalog grants today, where the plan exists. */
  liveCredits: number | null;
};

/** The allowances in the live catalog: Essentials 1,500 and Operate 5,000 (kept December 17, 2026), Expand 7,500 (December 18, 2026). */
export const LIVE_CREDITS: Partial<Record<PlanId, number>> = { essentials: APPROVED_INCLUDED_CREDITS.essentials, operate: APPROVED_INCLUDED_CREDITS.operate, expand: APPROVED_INCLUDED_CREDITS.expand };

const liveAgents = (plan: PlanId): AgentId[] => AGENT_IDS.filter((agent) => AGENT_CATALOG[agent].plans.includes(plan));

export const PROPOSED_PLANS: readonly ProposedPlan[] = [
  // Sales, Recruiter and Dispatch (the Owner's pricing brief, December 2026), with client inbox triage as a plan feature.
  { id: "essentials", name: "Launch", monthlyCents: PLANS.essentials.monthlyCents, agentCount: 3, agents: liveAgents("essentials"), monthlyCredits: 1_500, creditsStatus: "approved", liveCredits: LIVE_CREDITS.essentials ?? null },
  // Eight released agents: Prospector joined Operate at its general release (December 18, 2026), Quality on December 19, 2026.
  { id: "operate", name: "Operate", monthlyCents: PLANS.operate.monthlyCents, agentCount: 8, agents: liveAgents("operate"), monthlyCredits: APPROVED_INCLUDED_CREDITS.operate, creditsStatus: "approved", liveCredits: LIVE_CREDITS.operate ?? null },
  // Every agent: eight released, Prospector since December 17, 2026. 7,500 credits (December 18, 2026), kept provisionally.
  { id: "expand", name: "Expand", monthlyCents: PLANS.expand.monthlyCents, agentCount: 8, agents: liveAgents("expand"), monthlyCredits: APPROVED_INCLUDED_CREDITS.expand, creditsStatus: "provisional", liveCredits: LIVE_CREDITS.expand ?? null },
];

/**
 * A separately tracked allowance for a new company's first imports (knowledge, applicants, clients). Off, and
 * with no amount, until the owner approves one: the simulator can model it, nothing can grant it.
 */
export const SETUP_ALLOWANCE: { enabled: boolean; credits: number | null; months: number } = { enabled: false, credits: null, months: 1 };

/** Who keeps what, whatever the line-up says: none of these move without an explicit decision. */
export const PRESERVED = [
  `Early-user companies keep the ${EARLY_OFFER.monthlyCents / 100}-dollar Operate price (${AUTUMN.earlyPlan}) for ${EARLY_OFFER.months} months from their first payment, and the ${EARLY_BONUS_AGENTS.map((agent) => AGENT_CATALOG[agent].name).join(", ")} bonus for good.`,
  `Recruiter-only subscriptions (${AUTUMN.plans.recruiter}, and ${AUTUMN.recruiterIntroPlan} for the ${RECRUITER_INTRO.firstMonthCents / 100}-dollar first month) stay a separate single-agent plan.`,
  "Existing Operate and Expand subscriptions keep their team-limit exemption while they stay on Operate or higher. They are repriced only by the Owner's decision and an approved Autumn migration (the December 2026 repricing moved the one paying company, the Owner's test company).",
] as const;

export type Discrepancy = { plan: ProposedPlanId | "recruiter" | "early"; severity: "blocking" | "decision" | "note"; words: string };

/** Every difference between the line-up and the live catalog. Run in tests so a change to either is noticed. */
export function auditProposal(): Discrepancy[] {
  const out: Discrepancy[] = [];
  const words: Record<string, number> = { three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
  for (const plan of PROPOSED_PLANS) {
    const live = (PLAN_IDS as readonly string[]).includes(plan.id) ? (plan.id as PlanId) : null;
    if (!live) {
      out.push({ plan: plan.id, severity: "blocking", words: `${plan.name} is not a plan in the live catalog: it has no plan id, no Autumn plan and no agent mapping.` });
      continue;
    }
    if (PLANS[live].monthlyCents !== plan.monthlyCents) out.push({ plan: plan.id, severity: "decision", words: `${plan.name} is ${PLANS[live].monthlyCents / 100} dollars in the live catalog, ${plan.monthlyCents / 100} in the line-up.` });
    if (!PLANS_ON_SALE.includes(live)) out.push({ plan: plan.id, severity: "note", words: `${plan.name} is not on sale by default (only ${PLANS_ON_SALE.join(", ")} is); its release state decides who can buy it.` });
    const agents = liveAgents(live);
    const released = agents.filter(agentReleased);
    const coming = agents.filter((agent) => !agentReleased(agent));
    if (released.length !== plan.agentCount) out.push({ plan: plan.id, severity: "decision", words: `${plan.name} includes ${released.length} released agents in the live catalog (${released.map((a) => AGENT_CATALOG[a].name).join(", ")}); the line-up says ${plan.agentCount}.` });
    if (coming.length) out.push({ plan: plan.id, severity: "note", words: `${plan.name} also lists ${coming.map((a) => AGENT_CATALOG[a].name).join(", ")}, coming soon: shown as coming soon, never counted or opened.` });
    if (plan.liveCredits !== null && plan.liveCredits !== plan.monthlyCredits) out.push({ plan: plan.id, severity: "decision", words: `${plan.name}'s live allowance is ${plan.liveCredits.toLocaleString("en-US")} credits; the line-up says ${plan.monthlyCredits.toLocaleString("en-US")}.` });
    if (plan.creditsStatus === "provisional") out.push({ plan: plan.id, severity: "note", words: `${plan.name}'s ${plan.monthlyCredits.toLocaleString("en-US")} credits are kept provisionally, until its consumption costs are validated (docs/billing/07-plan-simulation.md).` });
    const positioning = PLANS[live].positioning.match(/with (\w+) AI agents/);
    if (positioning && words[positioning[1]] !== undefined && words[positioning[1]] !== released.length) out.push({ plan: plan.id, severity: "note", words: `${plan.name}'s description says "${positioning[0]}", but the plan includes ${released.length} released agents.` });
    if (plan.agents === null) out.push({ plan: plan.id, severity: "blocking", words: `Which ${plan.agentCount} agents ${plan.name} includes is not decided.` });
  }
  const early = [...liveAgents("operate").filter(agentReleased), ...EARLY_BONUS_AGENTS];
  out.push({ plan: "early", severity: "note", words: `Early-user companies have Operate plus ${EARLY_BONUS_AGENTS.map((a) => AGENT_CATALOG[a].name).join(", ")}: ${new Set(early).size} released agents, at ${EARLY_OFFER.monthlyCents / 100} dollars, with Operate's allowance.` });
  return out;
}
