/**
 * The proposed three-plan line-up (docs/billing/06-cost-controls.md), kept apart from the live catalog
 * (lib/billing/catalog.ts) on purpose. Nothing here is sold, pushed to Autumn, shown on a pricing page, or
 * applied to an existing subscription: the live catalog decides what every company has today, and only an
 * approved change to it (and to billing/autumn.config.ts) changes that.
 *
 * `auditProposal` compares the proposal with the live catalog and lists every difference, so a
 * discrepancy is reported rather than papered over with an invented entitlement.
 */
import { AGENT_CATALOG, AGENT_IDS, AUTUMN, EARLY_BONUS_AGENTS, EARLY_OFFER, PLANS, PLANS_ON_SALE, PLAN_IDS, RECRUITER_INTRO, agentReleased, type AgentId, type PlanId } from "./catalog";

export const PROPOSAL_VERSION = "plans-proposal-2026-12-07";

export type ProposedPlanId = "essentials" | "operate" | "expand";

export type ProposedPlan = {
  id: ProposedPlanId;
  name: string;
  monthlyCents: number;
  /** How many agents the plan is meant to include. */
  agentCount: number;
  /** Which agents, where decided. Null: not decided, and never filled in by guesswork. */
  agents: readonly AgentId[] | null;
  monthlyCredits: number;
  /** approved: an owner-approved value already in force. provisional: awaiting the workload and cost evaluation. */
  creditsStatus: "approved" | "provisional";
  /** The credits the live catalog grants today, where the plan exists. */
  liveCredits: number | null;
};

/** The allowances approved on November 16, 2026 (docs/billing/README.md) and pushed to Autumn's live catalog. */
export const LIVE_CREDITS: Partial<Record<PlanId, number>> = { operate: 5_000, expand: 10_000 };

const liveAgents = (plan: PlanId): AgentId[] => AGENT_IDS.filter((agent) => AGENT_CATALOG[agent].plans.includes(plan));

export const PROPOSED_PLANS: readonly ProposedPlan[] = [
  { id: "essentials", name: "Essentials", monthlyCents: 129_00, agentCount: 3, agents: null, monthlyCredits: 1_500, creditsStatus: "provisional", liveCredits: null },
  // Operate keeps its approved 5,000 credits and its agents exactly as sold today: seven since Prospector joined on
  // December 7, 2026, one more than the proposal's six, which the audit reports rather than resolves.
  { id: "operate", name: "Operate", monthlyCents: 299_00, agentCount: 6, agents: liveAgents("operate"), monthlyCredits: 5_000, creditsStatus: "approved", liveCredits: LIVE_CREDITS.operate ?? null },
  // Expand's eight are the live catalog's: every released agent, Prospector (added December 7, 2026) included.
  { id: "expand", name: "Expand", monthlyCents: 499_00, agentCount: 8, agents: liveAgents("expand"), monthlyCredits: 12_000, creditsStatus: "provisional", liveCredits: LIVE_CREDITS.expand ?? null },
];

/**
 * A separately tracked allowance for a new company's first imports (knowledge, applicants, clients). Off, and
 * with no amount, until the owner approves one: the simulator can model it, nothing can grant it.
 */
export const SETUP_ALLOWANCE: { enabled: boolean; credits: number | null; months: number } = { enabled: false, credits: null, months: 1 };

/** Who keeps what, whatever the proposal says: none of these move without an explicit decision. */
export const PRESERVED = [
  `Early-user companies keep the ${EARLY_OFFER.monthlyCents / 100}-dollar Operate price (${AUTUMN.earlyPlan}) for ${EARLY_OFFER.months} months from their first payment, and the ${EARLY_BONUS_AGENTS.map((agent) => AGENT_CATALOG[agent].name).join(", ")} bonus for good.`,
  `Recruiter-only subscriptions (${AUTUMN.plans.recruiter}, and ${AUTUMN.recruiterIntroPlan} for the ${RECRUITER_INTRO.firstMonthCents / 100}-dollar first month) stay a separate single-agent plan.`,
  "Existing Operate and Expand subscriptions are not moved, repriced or given different allowances by this proposal.",
] as const;

export type Discrepancy = { plan: ProposedPlanId | "recruiter" | "early"; severity: "blocking" | "decision" | "note"; words: string };

/** Every difference between the proposal and the live catalog. Run in tests so a change to either is noticed. */
export function auditProposal(): Discrepancy[] {
  const out: Discrepancy[] = [];
  const released = AGENT_IDS.filter(agentReleased);
  for (const plan of PROPOSED_PLANS) {
    const live = (PLAN_IDS as readonly string[]).includes(plan.id) ? (plan.id as PlanId) : null;
    if (!live) {
      out.push({ plan: plan.id, severity: "blocking", words: `${plan.name} is not a plan in the live catalog: it has no plan id, no Autumn plan and no agent mapping.` });
    } else {
      if (PLANS[live].monthlyCents !== plan.monthlyCents) out.push({ plan: plan.id, severity: "decision", words: `${plan.name} is ${PLANS[live].monthlyCents / 100} dollars in the live catalog, ${plan.monthlyCents / 100} in the proposal.` });
      if (!PLANS_ON_SALE.includes(live)) out.push({ plan: plan.id, severity: "note", words: `${plan.name} is not on sale today (only ${PLANS_ON_SALE.join(", ")} is).` });
      const agents = liveAgents(live);
      if (agents.length !== plan.agentCount) out.push({ plan: plan.id, severity: "decision", words: `${plan.name} includes ${agents.length} agents in the live catalog (${agents.map((a) => AGENT_CATALOG[a].name).join(", ")}); the proposal says ${plan.agentCount}.` });
      if (plan.liveCredits !== null && plan.liveCredits !== plan.monthlyCredits) out.push({ plan: plan.id, severity: "decision", words: `${plan.name}'s approved allowance is ${plan.liveCredits.toLocaleString("en-US")} credits; the proposal says ${plan.monthlyCredits.toLocaleString("en-US")} (provisional).` });
      const positioning = PLANS[live].positioning.match(/with (\w+) AI agents/);
      const words: Record<string, number> = { three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
      if (positioning && words[positioning[1]] !== undefined && words[positioning[1]] !== agents.length) out.push({ plan: plan.id, severity: "note", words: `${plan.name}'s description says "${positioning[0]}", but the plan includes ${agents.length}.` });
    }
    if (plan.agents === null) out.push({ plan: plan.id, severity: "blocking", words: `Which ${plan.agentCount} agents ${plan.name} includes is not decided.` });
    if (plan.agentCount > released.length) out.push({ plan: plan.id, severity: "blocking", words: `${plan.name} is meant to include ${plan.agentCount} agents, but only ${released.length} are released (${released.map((a) => AGENT_CATALOG[a].name).join(", ")}). Team Coordinator was retired.` });
  }
  const early = [...liveAgents("operate"), ...EARLY_BONUS_AGENTS];
  out.push({ plan: "early", severity: "note", words: `Early-user companies have Operate plus ${EARLY_BONUS_AGENTS.map((a) => AGENT_CATALOG[a].name).join(", ")}: ${new Set(early).size} agents, at ${EARLY_OFFER.monthlyCents / 100} dollars, with Operate's allowance.` });
  out.push({ plan: "recruiter", severity: "note", words: "The Recruiter-only plan has no approved credit allowance (SELESTIAL_RECRUITER_CREDITS is a sandbox value only)." });
  return out;
}
