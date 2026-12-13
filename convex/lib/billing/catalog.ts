/**
 * Selestial's plans and what each one includes: the one place that maps a plan to agents and platform
 * features. Autumn (with Stripe underneath) is the authority on which plan a company has; this file only
 * says what that plan means, and which agents are released at all.
 *
 * Five separate questions decide whether a piece of agent work may run (convex/lib/billing/access.ts):
 * is the agent released, does the company's verified plan include it, may this person ask for it, are
 * there enough credits, and is what it needs connected. Buying credits answers only the fourth. A plan
 * never answers the first.
 */
import { AGENT_PROFILES } from "../departments";

/**
 * Essentials (the Owner's pricing brief of December 2026, docs/billing/12-subscription-architecture-ledger.md) is the
 * entry into the full platform: Sales, Recruiter and Dispatch, $129 a month, 1,500 credits. It is listed first because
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

/** The Autumn ids. Stable: never renamed, so a subscription made today still means the same plan. */
export const AUTUMN = {
  credits: "selestial_credits",
  topUpPlan: "credit_top_up",
  /** The prepaid messaging balance, in units of $0.0001. One-off grants: it never resets with the monthly credits. */
  messaging: "messaging_balance",
  /** One-off purchase of messaging funds, priced $0.0001 per unit, bought in any validated quantity. */
  messagingTopUpPlan: "messaging_top_up",
  /** "essentials" is new (catalog 2026-12-13.1): planned in billing/catalog.plan.ts, pushed only with the Owner's approval. */
  plans: { essentials: "essentials", operate: "operate", expand: "expand", recruiter: "recruiter" } as Record<PlanId, string>,
  /**
   * The booked-demo introductory price of Recruiter: its own Autumn plan, $29 for the first month, same group
   * and items as "recruiter". The app reads it as Recruiter for every entitlement; only the price differs. A
   * company is moved to "recruiter" ($39) at the end of its first paid period (convex/recruiterOffer.ts),
   * exactly as operate_early moves to operate.
   */
  recruiterIntroPlan: "recruiter_intro",
  /**
   * The early-user Operate price (the Owner's approval of November 22, 2026): its own Autumn plan, $199 a
   * month, same group and items as Operate. The app reads it as Operate for every entitlement; only the
   * price differs. A company is moved to `operate` at the end of its 12th month (convex/earlyOffer.ts).
   */
  earlyPlan: "operate_early",
  /**
   * Recruiter Free: $0, the Recruiter agent and a small monthly credit allowance (RECRUITER_FREE), same group and
   * items as "recruiter". The self-serve start for a company that signs up on its own. The app reads it as
   * Recruiter for every entitlement; only the price and the allowance differ. Credit packs are not sold on it:
   * at the cap the Owner upgrades to Recruiter ($39) or starts the Operate trial.
   */
  recruiterFreePlan: "recruiter_free",
} as const;

/** The early-user offer: the first 25 companies whose first plan payment succeeds pay $199 a month for 12 months (raised from 15 by the Owner on November 22, 2026). */
/**
 * The booked-demo introductory Recruiter offer: $29 for the first month, then $39 a month, for companies with a
 * verified Selestial demo booking that never had Recruiter before. One introductory redemption per company.
 */
export const RECRUITER_INTRO = { firstMonthCents: 29_00, plan: "recruiter" as PlanId, offerId: "recruiter-demo-intro", version: "2026-11-28.1" } as const;

/**
 * Recruiter Free (the Owner's decision of December 10, 2026: Recruiter free with a monthly credit cap, about 100 to 150
 * credits, and an upgrade prompt at the cap). Free has no card and no invoice, so it is cancelled at once, never "at
 * the end of the cycle" (Autumn refuses that for a free plan).
 */
export const RECRUITER_FREE = { plan: "recruiter" as PlanId, credits: 150, offerId: "recruiter-free", version: "2026-12-10.1" } as const;

/**
 * What a company on Recruiter Free is told when its monthly credits run out, or when it asks for a credit pack. Essentials
 * is named only while it can be bought (the release control, convex/lib/subscriptions/release.ts), so the words never
 * offer a plan checkout would refuse.
 */
export function freeCapWords(essentialsOnSale: boolean): string {
  const essentials = essentialsOnSale ? `, choose Essentials ($${PLANS.essentials.monthlyCents / 100} a month, ${APPROVED_INCLUDED_CREDITS.essentials.toLocaleString("en-US")} credits, with Sales and Dispatch too)` : "";
  return `Recruiter Free includes ${RECRUITER_FREE.credits} credits a month, and they’re used up. Upgrade to Recruiter ($${PLANS.recruiter.monthlyCents / 100} a month, ${APPROVED_INCLUDED_CREDITS.recruiter} credits)${essentials} or try Operate, and Recruiter carries on at once. Your free credits come back at the start of next month.`;
}

/** Whether Autumn's plan id is the free Recruiter plan. */
export function isFreeAutumnPlan(autumnPlanId: string | null | undefined): boolean {
  return autumnPlanId === AUTUMN.recruiterFreePlan;
}

/**
 * The card-required Operate trial (the Owner's decision of December 10, 2026): 14 days, a card collected first, billed
 * at the end unless cancelled. Sent with the purchase itself (Autumn's attach `free_trial`), so the catalog doesn't
 * change. Once per company, for a company that never paid for a full plan.
 */
export const OPERATE_TRIAL = { days: 14, plan: "operate" as PlanId, version: "2026-12-10.1" } as const;

/**
 * The holiday offer (the Owner's decision of December 11, 2026). Until January 31, 2027 at 11:59 PM Central:
 *   - the card-required Operate trial is 7 days instead of 14, with the same $1.00 card check;
 *   - a company that can have the early-user price gets it after the trial ($199 a month for 12 months, then $299,
 *     while places last), so the trial and that price go together; any other company gets Operate after the trial;
 *   - Selestial's own team sets the company up with the Owner (a team setup, convex/teamSetup.ts).
 * After `endsAt` the trial is 14 days again and the early-user price goes back to its own, without a trial, with no
 * change needed. HOLIDAY_OFFER=off ends it sooner.
 */
export const HOLIDAY_OFFER = { id: "holiday-2026", trialDays: 7, endsAt: Date.UTC(2027, 1, 1, 6, 0, 0), version: "2026-12-11.1" } as const;

/**
 * Plans that open the whole platform (records, booking, scheduling, invoicing, Company Chat). Essentials is one: it has
 * fewer agents and smaller team limits, not a smaller platform. Recruiter is a single-agent plan: Recruiter and nothing else.
 */
export const FULL_PLANS = ["essentials", "operate", "expand"] as const satisfies readonly PlanId[];
export function isFullPlan(plan: PlanId | null): boolean {
  return plan !== null && (FULL_PLANS as readonly PlanId[]).includes(plan);
}

export const EARLY_OFFER = { places: 25, monthlyCents: 199_00, months: 12, plan: "operate" as PlanId } as const;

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
  quality: { name: "Quality", department: "operations", plans: ["expand"] },
  // The front door for clients' requests on every full plan (the Owner's decision of November 25, 2026,
  // docs/care/00-architecture.md). On Essentials that front door is client inbox triage (PLAN_FEATURES.client_triage,
  // the Owner's decision of December 12, 2026), not the Care agent: full Care stays on Operate and Expand.
  "customer-care": { name: "Care", department: "operations", plans: ["operate", "expand"] },
  // Operate and Expand, charged in Selestial Credits under a monthly cap the Owner sets (the Owner's decision of
  // December 7, 2026, docs/prospector/01-decisions.md).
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
 *   prospector  coming soon (December 7, 2026): built and tested, not released. It follows its built flag in lib/departments.
 */
const RELEASED: Record<AgentId, boolean> = {
  dispatch: AGENT_PROFILES.dispatch.built,
  recruiter: AGENT_PROFILES.recruiter.built,
  sales: AGENT_PROFILES.sales.built,
  retention: AGENT_PROFILES.retention.built,
  marketing: AGENT_PROFILES.marketing.built,
  // Released with its workflows. Plan access is unchanged: the catalog above still puts Quality on Expand only.
  quality: AGENT_PROFILES.quality.built,
  // Released with its workflows on November 25, 2026 (docs/care/00-architecture.md).
  "customer-care": AGENT_PROFILES["customer-care"].built,
  // Commercial acquisition (docs/prospector/02-architecture.md). Coming soon: built and tested, not released
  // (the Owner's decision of December 7, 2026). It follows its built flag in lib/departments.
  prospector: AGENT_PROFILES.prospector.built,
};

/**
 * Tests of an agent's workflows that run before the agent is released (Prospector's) switch it on for the test file
 * only. Nothing outside a test calls this, and no Convex function exposes it.
 */
const releasedForTests = new Set<AgentId>();
export function releaseAgentForTests(agent: AgentId, released = true): void {
  if (released) releasedForTests.add(agent);
  else releasedForTests.delete(agent);
}

export function agentReleased(agent: AgentId): boolean {
  return RELEASED[agent] || releasedForTests.has(agent);
}

/** Platform features that differ by plan. Everything not listed here is in every full plan. */
export const PLAN_FEATURES = {
  /**
   * Client inbox triage (the Owner's decision of December 12, 2026): answers routine client questions from the company's
   * knowledge base, passes booking changes and reschedules to Dispatch, and escalates everything else to a person. It is
   * Essentials' front door for client requests; it is not branded as Care and not counted as an agent. Metered in credits
   * and held to the same five checks as agent work (lib/billing/access.ts). On Operate and Expand, Care does this and more.
   * Not built until its workflow and tests exist (convex/lib/subscriptions/triage.ts).
   */
  client_triage: { name: "Client inbox triage", plans: ["essentials", "operate", "expand"], built: false },
  customer_portal: { name: "Customer portal", plans: ["expand"], built: false },
  /** The company's own domain (for example book.theircompany.com) for booking pages, instead of link.selestial.io. */
  custom_domain: { name: "Your own domain for booking pages", plans: ["expand"], built: false },
  advanced_workflows: { name: "Advanced workflow customization", plans: ["expand"], built: false },
  advanced_approvals: { name: "Advanced approval routing", plans: ["expand"], built: true },
  template_governance: { name: "Agreement template governance", plans: ["expand"], built: true },
  team_governance: { name: "Advanced team and location governance", plans: ["expand"], built: false },
  /** Image and video generation: Marketing's work, so on Operate and Expand with Marketing (the Owner's decision of December 5, 2026). */
  creative_studio: { name: "Creative Studio", plans: ["operate", "expand"], built: true },
} as const satisfies Record<string, { name: string; plans: readonly PlanId[]; built: boolean }>;
export type PlanFeature = keyof typeof PLAN_FEATURES;

/**
 * Each plan's price and its one-line description in the app. Expand's price is internal: it bills a company already on
 * Expand and prices an invited purchase, and is never shown to a prospective customer (convex/lib/subscriptions/plans.ts
 * priceVisible). What customers are told about each plan beyond this line lives in that file.
 */
export const PLANS: Record<PlanId, { name: string; monthlyCents: number; positioning: string; summary: string }> = {
  essentials: {
    name: "Essentials",
    monthlyCents: 129_00,
    positioning: "Get established with three AI agents.",
    summary: "Generate bookings, hire cleaners and coordinate your schedule with Sales, Recruiter and Dispatch.",
  },
  operate: {
    name: "Operate",
    monthlyCents: 299_00,
    positioning: "Delegate your daily operations with six AI agents.",
    summary: "Sales, hiring, scheduling, customer care, retention and marketing, handled by your AI team while you keep control.",
  },
  recruiter: {
    name: "Recruiter",
    monthlyCents: 39_00,
    positioning: "Recruiter on its own: applicants, screening, interviews, offers and onboarding.",
    summary: "Recruiter-only access. Other agents, Company Chat and platform features need Operate.",
  },
  expand: {
    name: "Expand",
    monthlyCents: 499_00,
    positioning: "Everything in Operate, with Quality, advanced approval routing and template governance.",
    summary: "Waitlist only: not open to new companies yet.",
  },
};

/**
 * Monthly Selestial Credits included in each plan, as approved by the Owner: Operate 5,000 and Expand 10,000 (November 16,
 * 2026, pushed to Autumn); Recruiter 650 (December 8, 2026: Operate's credits per dollar at $39); Essentials 1,500 (the
 * Owner's pricing brief, December 2026). Expand's 10,000 is kept provisionally until its consumption costs are validated
 * (docs/billing/07-plan-simulation.md). Shown before payment; Autumn's balance remains the authority on what a company
 * actually holds.
 */
export const APPROVED_INCLUDED_CREDITS: Record<PlanId, number> = { essentials: 1_500, operate: 5_000, expand: 10_000, recruiter: 650 };

/** The words with the default release states (Essentials not on sale yet). Callers that know the live state use freeCapWords. */
export const FREE_CAP_WORDS = freeCapWords(planOnSale("essentials"));

/**
 * AI credit packs, approved by the Owner on December 8, 2026: priced from Operate's credits per dollar ($299 for
 * 5,000, about 16.7 a dollar) with a bonus that grows with the pack (10%, 15%, 20%, 25%), rounded. Each pack is its
 * own one-off Autumn add-on plan (prepaid, one billing unit = the whole pack), so it can be bought again and again
 * and its price can never be edited in place. Purchased credits are used after the month's included credits and do
 * not reset. A price change is a new plan id, never an edit (docs/billing/09-catalog-process.md).
 */
export const CREDIT_PACKS = [
  { planId: "credit_pack_10", priceCents: 1_000, credits: 185, bonusPercent: 10 },
  { planId: "credit_pack_25", priceCents: 2_500, credits: 480, bonusPercent: 15 },
  { planId: "credit_pack_50", priceCents: 5_000, credits: 1_000, bonusPercent: 20 },
  { planId: "credit_pack_100", priceCents: 10_000, credits: 2_090, bonusPercent: 25 },
] as const;
export type CreditPack = (typeof CREDIT_PACKS)[number];

/** Every Autumn plan that sells credits: the packs, and the unpriced generic top-up id kept for old records. */
export const CREDIT_PURCHASE_PLANS: ReadonlySet<string> = new Set([AUTUMN.topUpPlan, ...CREDIT_PACKS.map((pack) => pack.planId)]);

/** In every full plan (Essentials, Operate, Expand). Credits pay for the AI work inside them, not for the features. */
export const BOTH_PLANS_INCLUDE = [
  "Company Chat",
  "Customer, applicant, cleaner and job records",
  "Standard scheduling and operational workflows",
  "Cleaner text-message action pages (offers, acceptance, jobs, delays, evidence)",
  "Agreements storage and templates",
  "AI-guided agreement drafting, using credits",
  "Review and signature workflows, where built",
  "Standard reporting and activity history",
  "Essential permissions, security and audit history",
] as const;

export function planIncludesAgent(plan: PlanId | null, agent: AgentId): boolean {
  return plan !== null && AGENT_CATALOG[agent].plans.includes(plan);
}

/** Agents an early-user place brings beyond the plan. Kept once the place was claimed, also after the 12 months. */
export const EARLY_BONUS_AGENTS = ["quality"] as const satisfies readonly AgentId[];

/** Whether a company with this plan and these bonuses has the agent. A bonus needs an active plan too. */
export function companyIncludesAgent(plan: PlanId | null, bonuses: readonly { agent: string }[] | undefined, agent: AgentId): boolean {
  return plan !== null && (planIncludesAgent(plan, agent) || (bonuses ?? []).some((bonus) => bonus.agent === agent));
}

export function planIncludesFeature(plan: PlanId | null, feature: PlanFeature): boolean {
  return plan !== null && (PLAN_FEATURES[feature].plans as readonly PlanId[]).includes(plan);
}

/** The app's plan for an Autumn plan id. The early-user price is Operate in every respect but its price. */
export function planIdFromAutumn(planId: string | null | undefined): PlanId | null {
  if (planId === AUTUMN.earlyPlan) return EARLY_OFFER.plan;
  if (planId === AUTUMN.recruiterIntroPlan) return RECRUITER_INTRO.plan;
  if (planId === AUTUMN.recruiterFreePlan) return RECRUITER_FREE.plan;
  return (PLAN_IDS as readonly string[]).includes(planId ?? "") ? (planId as PlanId) : null;
}

/** What Autumn's plan id charges a month, in cents: $199 for the early-user price, otherwise the plan's price. */
export function monthlyCentsOf(autumnPlanId: string | null | undefined): number | null {
  if (autumnPlanId === AUTUMN.earlyPlan) return EARLY_OFFER.monthlyCents;
  if (autumnPlanId === AUTUMN.recruiterIntroPlan) return RECRUITER_INTRO.firstMonthCents;
  if (autumnPlanId === AUTUMN.recruiterFreePlan) return 0;
  const plan = planIdFromAutumn(autumnPlanId);
  return plan ? PLANS[plan].monthlyCents : null;
}

/** What moving from one plan to another removes, for the confirmation before a downgrade. */
export function lostOnChange(from: PlanId, to: PlanId): { agents: string[]; features: string[] } {
  return {
    agents: AGENT_IDS.filter((agent) => planIncludesAgent(from, agent) && !planIncludesAgent(to, agent)).map((agent) => AGENT_CATALOG[agent].name),
    features: (Object.keys(PLAN_FEATURES) as PlanFeature[]).filter((feature) => planIncludesFeature(from, feature) && !planIncludesFeature(to, feature)).map((feature) => PLAN_FEATURES[feature].name),
  };
}
