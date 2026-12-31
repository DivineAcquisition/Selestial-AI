/**
 * The part of the commercial catalog that may reach a visitor's browser: plan ids, the plans on sale by default, the
 * early-user offer, the agents and which plans include them, whether each agent is released, and the prices that are
 * public. It holds no internal price: Expand's is in catalog.ts only, and browser code (the public site's
 * src/lib/marketing/catalog.ts) imports this file, never catalog.ts, so the browser bundle never carries it.
 *
 * catalog.ts re-exports everything here, so server code keeps one import. Nothing here may import catalog.ts or any
 * module that holds an internal price (publicCatalog.test.ts walks every browser entry's imports).
 */
import { AGENT_PROFILES } from "../departments";

/**
 * Essentials (the Owner's pricing brief of December 2026, docs/billing/12-subscription-architecture-ledger.md) is the
 * entry into the full platform: Sales, Recruiter and Dispatch, $149 a month, 1,500 credits. It is listed first because
 * screens list plans in this order, cheapest full plan first.
 */
export const PLAN_IDS = ["essentials", "operate", "expand", "recruiter"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

/**
 * The plans a company can buy by default, before any staff release control (convex/lib/subscriptions/release.ts) says
 * otherwise. Operate is sold. Essentials starts in internal testing: it opens to the public once its Autumn plan exists
 * and checkout is verified, by the audited release control, never by editing this line. Expand stays a known plan id so
 * a company already on it keeps it, and its usage and invoices still read correctly; new companies can only join its
 * waitlist, and nothing public shows its price (docs/launch/readiness.md, "Offer accuracy").
 */
export const PLANS_ON_SALE: readonly PlanId[] = ["operate"];
export function planOnSale(plan: PlanId): boolean {
  return PLANS_ON_SALE.includes(plan);
}

/**
 * Launch $149 from December 17, 2026 (the Owner's decision; $129 before). Operate $299 from December 31, 2026 (the Owner's
 * decision; $349 from December 17, $299 before). Recruiter $69 from December 30, 2026 (the Owner's decision; $49 from
 * December 18, $39 before).
 * The prices a prospective customer may be shown, in cents a month. Expand's is not here: it is internal
 * (catalog.ts PLANS) and never public (convex/lib/subscriptions/plans.ts priceVisible).
 */
export const PUBLIC_MONTHLY_CENTS = { essentials: 149_00, operate: 299_00, recruiter: 69_00 } as const satisfies Partial<Record<PlanId, number>>;
export type PublicPricedPlan = keyof typeof PUBLIC_MONTHLY_CENTS;

/** Each plan's name and its one-line descriptions in the app. Its price is in PUBLIC_MONTHLY_CENTS when public. */
export const PLAN_WORDS: Record<PlanId, { name: string; positioning: string; summary: string }> = {
  essentials: {
    name: "Launch",
    positioning: "Get established with three AI agents.",
    summary: "Generate bookings, hire cleaners and coordinate your schedule with Sales, Recruiter and Dispatch.",
  },
  operate: {
    name: "Operate",
    positioning: "Delegate your daily operations with eight AI agents.",
    summary: "Sales, hiring, scheduling, customer care, retention, marketing, commercial prospecting and quality checks, handled by your AI team while you keep control.",
  },
  recruiter: {
    name: "Recruiter",
    positioning: "Recruiter on its own: applicants, screening, interviews, offers and onboarding.",
    summary: "Recruiter-only access. Other agents, Company Chat and platform features need Operate.",
  },
  expand: {
    name: "Expand",
    positioning: "Everything in Operate, with advanced approval routing and template governance.",
    summary: "Waitlist only: not open to new companies yet.",
  },
};

/**
 * The free trial (the Owner's decision of December 25, 2026, which brought a trial back after December 18 retired it):
 * 7 days, on Launch ("essentials") and Operate only. A card is needed first, with the $1.00 check; the plan's first
 * payment is taken when the trial ends unless it is cancelled before then. One trial per company, for a company that
 * never paid for a full plan (lib/billing/trial.ts). FREE_TRIAL=off in Convex stops offering it.
 */
export const FREE_TRIAL = { days: 7, plans: ["essentials", "operate"] as readonly PlanId[], version: "2026-12-25.1" } as const;

/**
 * The holiday offer, retired December 18, 2026 (lib/billing/trial.ts holidayOfferOn). What it was
 * (the Owner's decision of December 11, 2026). Until January 31, 2027 at 11:59 PM Central:
 *   - the card-required Operate trial is 7 days instead of 14, with the same $1.00 card check;
 *   - a company that can have the early-user price gets it after the trial ($249 a month for 12 months, then $299,
 *     while places last), so the trial and that price go together; any other company gets Operate after the trial;
 *   - Selestial's own team sets the company up with the Owner (a team setup, convex/teamSetup.ts).
 * After `endsAt` the trial is 14 days again and the early-user price goes back to its own, without a trial, with no
 * change needed. HOLIDAY_OFFER=off ends it sooner.
 */
export const HOLIDAY_OFFER = { id: "holiday-2026", trialDays: 7, endsAt: Date.UTC(2027, 1, 1, 6, 0, 0), version: "2026-12-11.1" } as const;

export const EARLY_OFFER = { places: 25, monthlyCents: 249_00, months: 12, plan: "operate" as PlanId } as const;

export const AGENT_IDS = ["sales", "retention", "recruiter", "dispatch", "marketing", "quality", "customer-care", "prospector"] as const;
export type AgentId = (typeof AGENT_IDS)[number];
/**
 * Team Coordinator was planned for Expand and never released. It was retired on November 22, 2026: Recruiter
 * owns onboarding through readiness and Dispatch owns visit coordination, both in every plan, so nothing it
 * would have done sits behind an upgrade. Its id stays readable on older usage rows; nothing new is filed
 * under it.
 */
export const RETIRED_AGENT_IDS = ["team-coordinator"] as const;
export const STORED_AGENT_IDS = [...AGENT_IDS, ...RETIRED_AGENT_IDS] as const;
export type StoredAgentId = (typeof STORED_AGENT_IDS)[number];
export const RETIRED_AGENT_NAMES: Record<(typeof RETIRED_AGENT_IDS)[number], string> = { "team-coordinator": "Team Coordinator (retired)" };

export const AGENT_CATALOG: Record<AgentId, { name: string; department: "growth" | "operations" | "team"; plans: readonly PlanId[] }> = {
  // Essentials' three agents (the Owner's pricing brief, December 2026): Sales, Recruiter and Dispatch.
  sales: { name: "Sales", department: "growth", plans: ["essentials", "operate", "expand"] },
  retention: { name: "Retention", department: "growth", plans: ["operate", "expand"] },
  recruiter: { name: "Recruiter", department: "team", plans: ["essentials", "operate", "expand", "recruiter"] },
  dispatch: { name: "Dispatch", department: "operations", plans: ["essentials", "operate", "expand"] },
  // Operate and Expand, by the Owner's decision of December 5, 2026 (docs/marketing/00-architecture.md).
  marketing: { name: "Marketing", department: "growth", plans: ["operate", "expand"] },
  // Operate and Expand (the Owner's decision of December 19, 2026: "Put Quality on Operate", for every Operate company,
  // existing ones included; the matching Autumn change is the Owner's). Launch and Recruiter don't include it.
  quality: { name: "Quality", department: "operations", plans: ["operate", "expand"] },
  // The front door for clients' requests on every full plan (the Owner's decision of November 25, 2026,
  // docs/care/00-architecture.md). On Essentials that front door is client inbox triage (PLAN_FEATURES.client_triage,
  // the Owner's decision of December 12, 2026), not the Care agent: full Care stays on Operate and Expand.
  "customer-care": { name: "Care", department: "operations", plans: ["operate", "expand"] },
  // Operate and Expand (the Owner's general-release decision of December 18, 2026, which supersedes Expand only of
  // December 14). Launch and Recruiter don't include it. Charged in Selestial Credits under a monthly cap the Owner sets
  // (docs/prospector/01-decisions.md). Prices did not change.
  prospector: { name: "Prospector", department: "growth", plans: ["operate", "expand"] },
};

/**
 * Whether the agent does its work today, from what is actually implemented (checked November 16, 2026):
 *
 *   dispatch    released: offers, coverage, live jobs and cleaner action links run end to end.
 *   recruiter   released: the hiring inbox, invitations, applicant pages, screening, interviews, offers
 *               and onboarding through readiness approval run end to end, with its own screens under Team › Recruiter.
 *   sales, retention   released: each follows its own built flag in lib/departments.
 *   quality, customer-care   released: each follows its own built flag in lib/departments.
 *   marketing   released December 5, 2026: campaign drafts, launch packages, content plans and read-only results
 *               (docs/marketing/00-architecture.md). It follows its built flag in lib/departments.
 *   prospector  released December 17, 2026 (docs/prospector/04-launch.md). It follows its built flag in lib/departments.
 */
const RELEASED: Record<AgentId, boolean> = {
  dispatch: AGENT_PROFILES.dispatch.built,
  recruiter: AGENT_PROFILES.recruiter.built,
  sales: AGENT_PROFILES.sales.built,
  retention: AGENT_PROFILES.retention.built,
  marketing: AGENT_PROFILES.marketing.built,
  // Released with its workflows. Plan access is in the catalog above: Operate and Expand.
  quality: AGENT_PROFILES.quality.built,
  // Released with its workflows on November 25, 2026 (docs/care/00-architecture.md).
  "customer-care": AGENT_PROFILES["customer-care"].built,
  // Commercial acquisition (docs/prospector/02-architecture.md). Released December 17, 2026, by the Owner's decision.
  // It follows its built flag in lib/departments.
  prospector: AGENT_PROFILES.prospector.built,
};

/**
 * Tests of an agent's workflows that run before the agent is released (Prospector's) switch it on for the test file
 * only. Nothing outside a test calls this, and no Convex function exposes it.
 */
const releasedForTests = new Set<AgentId>();
/** A released agent's tests of the not-released gate (Prospector's "while not released") hold it back for the test only. */
const withheldForTests = new Set<AgentId>();
export function releaseAgentForTests(agent: AgentId, released = true): void {
  if (released) {
    releasedForTests.add(agent);
    withheldForTests.delete(agent);
  } else {
    releasedForTests.delete(agent);
    withheldForTests.add(agent);
  }
}

/** Back to the catalog's own answer for every agent, after a test released or withheld one. */
export function resetAgentReleasesForTests(): void {
  releasedForTests.clear();
  withheldForTests.clear();
}

export function agentReleased(agent: AgentId): boolean {
  if (withheldForTests.has(agent)) return false;
  return RELEASED[agent] || releasedForTests.has(agent);
}

/** Agents an early-user place brings beyond the plan. Kept once the place was claimed, also after the 12 months. */
export const EARLY_BONUS_AGENTS = ["quality"] as const satisfies readonly AgentId[];
