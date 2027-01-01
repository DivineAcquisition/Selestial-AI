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
import { AGENT_CATALOG, AGENT_IDS, agentReleased, EARLY_OFFER, PLAN_IDS, PLAN_WORDS, PUBLIC_MONTHLY_CENTS, planOnSale, type AgentId, type PlanId } from "./publicCatalog";

// The browser-safe part of the catalog lives in publicCatalog.ts (no internal price); server code imports it from here.
export { AGENT_CATALOG, AGENT_IDS, EARLY_BONUS_AGENTS, EARLY_OFFER, FREE_TRIAL, HOLIDAY_OFFER, PLAN_IDS, PLAN_WORDS, PLANS_ON_SALE, PUBLIC_MONTHLY_CENTS, RETIRED_AGENT_IDS, RETIRED_AGENT_NAMES, STORED_AGENT_IDS, agentReleased, planOnSale, releaseAgentForTests, resetAgentReleasesForTests } from "./publicCatalog";
export type { AgentId, PlanId, PublicPricedPlan, StoredAgentId } from "./publicCatalog";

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
   * The booked-demo introductory price of Recruiter: its own Autumn plan, $39 for the first month, same group
   * and items as "recruiter". The app reads it as Recruiter for every entitlement; only the price differs. A
   * company is moved to "recruiter" ($69) at the end of its first paid period (convex/recruiterOffer.ts),
   * exactly as operate_early moves to operate.
   */
  recruiterIntroPlan: "recruiter_intro",
  /**
   * The early-user Operate price (the Owner's approval of November 22, 2026): its own Autumn plan, $249 a
   * month, same group and items as Operate. The app reads it as Operate for every entitlement; only the
   * price differs. A company is moved to `operate` at the end of its 12th month (convex/earlyOffer.ts).
   */
  earlyPlan: "operate_early_249",
  /**
   * The early-user price as it was sold before December 30, 2026: $199 a month, same terms. Never sold again, and never
   * repriced: a company that started on it keeps $199 for its 12 months. Read as the early-user price everywhere
   * (isEarlyAutumnPlan), at its own amount (earlyCentsOf).
   */
  earlyPlan199: "operate_early",
  /**
   * Recruiter Free: $0, the Recruiter agent and a small monthly credit allowance (RECRUITER_FREE), same group and
   * items as "recruiter". The self-serve start for a company that signs up on its own. The app reads it as
   * Recruiter for every entitlement; only the price and the allowance differ. Credit packs are not sold on it:
   * at the cap the Owner upgrades to Recruiter ($69) or starts a trial of Launch or Operate.
   */
  recruiterFreePlan: "recruiter_free",
  /**
   * Founding Partner: Operate at no charge, granted by Selestial staff to a named company by a signed invitation
   * (convex/foundingPartners.ts; FOUNDING_PARTNER below). Same group and items as "operate", Operate's monthly credits,
   * and no price at all, so nothing can be billed on it (its start still needs a card for the $1.00 check). The app reads it as Operate for
   * every entitlement. It is ended by Selestial when the grant's months are over (cancelled at once, as a free plan is);
   * continuing on Operate is a separate purchase the Owner confirms. Never counted as recurring revenue.
   */
  foundingPartnerPlan: "operate_founding_partner",
} as const;

/** The early-user offer: the first 25 companies whose first plan payment succeeds pay $249 a month for 12 months ($199 until December 30, 2026; raised from 15 places by the Owner on November 22, 2026). */
/**
 * The booked-demo introductory Recruiter offer: $39 for the first month, then $69 a month (December 30, 2026; $39 then $49 from December 18, $29 then $39 before), for companies with a
 * verified Selestial demo booking that never had Recruiter before. One introductory redemption per company.
 */
export const RECRUITER_INTRO = { firstMonthCents: 39_00, plan: "recruiter" as PlanId, offerId: "recruiter-demo-intro", version: "2026-12-30.1" } as const;

/**
 * Recruiter Free (the Owner's decision of December 10, 2026: Recruiter free with a monthly credit cap, about 100 to 150
 * credits, and an upgrade prompt at the cap). Free has no card and no invoice, so it is cancelled at once, never "at
 * the end of the cycle" (Autumn refuses that for a free plan).
 */
export const RECRUITER_FREE = { plan: "recruiter" as PlanId, credits: 150, /** Companies that can ever hold it (freePlaces.ts). */ places: 15, offerId: "recruiter-free", version: "2026-12-10.1" } as const;

/**
 * What a company on Recruiter Free is told when its monthly credits run out, or when it asks for a credit pack. Essentials
 * is named only while it can be bought (the release control, convex/lib/subscriptions/release.ts), so the words never
 * offer a plan checkout would refuse.
 */
export function freeCapWords(essentialsOnSale: boolean): string {
  const essentials = essentialsOnSale ? `, choose Launch ($${PLANS.essentials.monthlyCents / 100} a month, ${APPROVED_INCLUDED_CREDITS.essentials.toLocaleString("en-US")} credits, with Sales and Dispatch too)` : "";
  return `Recruiter Free includes ${RECRUITER_FREE.credits} credits a month, and they’re used up. Upgrade to Recruiter ($${PLANS.recruiter.monthlyCents / 100} a month, ${APPROVED_INCLUDED_CREDITS.recruiter} credits)${essentials} or try Operate, and Recruiter carries on at once. Your free credits come back at the start of next month.`;
}

/** What each early-user plan charges a month. The one on sale is EARLY_OFFER's price; an earlier one keeps its own. */
const EARLY_PLAN_CENTS: Readonly<Record<string, number>> = { [AUTUMN.earlyPlan]: EARLY_OFFER.monthlyCents, [AUTUMN.earlyPlan199]: 199_00 };

/** Whether Autumn's plan id is Operate at an early-user price, the one on sale or an earlier one. */
export function isEarlyAutumnPlan(autumnPlanId: string | null | undefined): boolean {
  return typeof autumnPlanId === "string" && Object.hasOwn(EARLY_PLAN_CENTS, autumnPlanId);
}

/** The monthly price of an early-user plan, so a company is only ever told the price it bought at. */
export function earlyCentsOf(autumnPlanId: string | null | undefined): number {
  return (autumnPlanId ? EARLY_PLAN_CENTS[autumnPlanId] : undefined) ?? EARLY_OFFER.monthlyCents;
}

/** The Autumn plan an early-user purchase was priced from. One made before purchases recorded it was priced at $199. */
export function earlyPlanOf(intent: { offerPlanId?: string | null } | null | undefined): string {
  return intent?.offerPlanId ?? AUTUMN.earlyPlan199;
}

/** Whether Autumn's plan id is the free Recruiter plan. */
export function isFreeAutumnPlan(autumnPlanId: string | null | undefined): boolean {
  return autumnPlanId === AUTUMN.recruiterFreePlan;
}

/**
 * The Founding Partner grant (the Owner's decision of December 14, 2026): six months of Operate at no charge, with Operate's
 * full entitlements and included monthly credits, for a company Selestial invites by name. A card is needed for the $1.00 check. The months start when
 * Autumn shows the plan active on the company (activation), not when the invitation is sent. When they end the plan is
 * cancelled; nothing renews or charges unless the Owner chooses a plan themselves. One grant per email and per company.
 */
/**
 * Founding Partner terms. `months` is the default length; staff choose 1 to 24 per invitation and can change it later.
 * Each Founding Partner gets a Selestial Partners referral account at activation, active at once, at `partnerRateBps`.
 */
export const FOUNDING_PARTNER = { plan: "operate" as PlanId, months: 6, minMonths: 1, maxMonths: 24, offerId: "founding-partner", version: "2026-12-14.1", reminderDays: 30, partnerRateBps: 2500 } as const;

/** Whether Autumn's plan id is the complimentary Founding Partner plan. */
export function isComplimentaryAutumnPlan(autumnPlanId: string | null | undefined): boolean {
  return autumnPlanId === AUTUMN.foundingPartnerPlan;
}

/** A plan with no price and no billing cycle (Recruiter Free, Founding Partner): Autumn ends it at once, never "at the end of the cycle". */
export function isNoChargeAutumnPlan(autumnPlanId: string | null | undefined): boolean {
  return isFreeAutumnPlan(autumnPlanId) || isComplimentaryAutumnPlan(autumnPlanId);
}

/**
 * Plans that open the whole platform (records, booking, scheduling, invoicing, Company Chat). Essentials is one: it has
 * fewer agents and smaller team limits, not a smaller platform. Recruiter is a single-agent plan: Recruiter and nothing else.
 */
export const FULL_PLANS = ["essentials", "operate", "expand"] as const satisfies readonly PlanId[];
export function isFullPlan(plan: PlanId | null): boolean {
  return plan !== null && (FULL_PLANS as readonly PlanId[]).includes(plan);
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
  client_triage: { name: "Client inbox triage", plans: ["essentials", "operate", "expand"], built: true },
  customer_portal: { name: "Customer portal", plans: ["expand"], built: false },
  /** The company's own domain (for example book.theircompany.com) for booking pages, instead of link.selestial.io. */
  custom_domain: { name: "Your own domain for booking pages", plans: ["expand"], built: false },
  /** Workflows a company makes or publishes itself: on Operate too since December 28, 2026, the Owner's decision. */
  advanced_workflows: { name: "Advanced workflow customization", plans: ["operate", "expand"], built: true },
  advanced_approvals: { name: "Advanced approval routing", plans: ["expand"], built: true },
  template_governance: { name: "Agreement template governance", plans: ["expand"], built: true },
  team_governance: { name: "Advanced team and location governance", plans: ["expand"], built: false },
  /**
   * A team signing in through its company's own identity provider (docs/foundation/11-single-sign-on.md): Expand and
   * Enterprise, the Owner's decision of December 31, 2026. Built, and not released until it has been gone through once
   * against the real sign-in service; until then staff can offer it to one company by hand.
   */
  single_sign_on: { name: "Single sign-on", plans: ["expand"], built: false },
  /** Image and video generation: Marketing's work, so on Operate and Expand with Marketing (the Owner's decision of December 5, 2026). */
  creative_studio: { name: "Creative Studio", plans: ["operate", "expand"], built: true },
  /**
   * Commercial cleaning (the Owner's brief and decisions of December 26, 2026). Every full plan keeps commercial clients,
   * walkthroughs, proposals with their task list, agreements and recurring service; these two add to them.
   */
  commercial_estimating: { name: "Commercial bid estimates", plans: ["operate", "expand"], built: true },
  commercial_contracts: { name: "Contract scope and shift checklists", plans: ["operate", "expand"], built: true },
  commercial_facilities: { name: "Building crews and shift coverage", plans: ["operate", "expand"], built: true },
  commercial_quality: { name: "Site inspections and client reports", plans: ["operate", "expand"], built: true },
  commercial_billing: { name: "Fixed monthly fees, contract margins and renewals", plans: ["operate", "expand"], built: true },
  /**
   * Expand's commercial extensions (docs/commercial/05-expand.md). The code is there and tested, but none is released:
   * `built: false` refuses them on every plan and leaves them out of the plan comparison. Releasing one is the Owner's
   * decision. A backend on Autumn's sandbox can open them for trying (UNRELEASED_FEATURES, lib/billing/access.ts).
   */
  commercial_supplies: { name: "Site supplies, equipment and work orders", plans: ["expand"], built: false },
  commercial_portal: { name: "Facility portal for clients", plans: ["expand"], built: false },
  commercial_commitments: { name: "Response and resolution commitments", plans: ["expand"], built: false },
  commercial_portfolio: { name: "Portfolio analytics", plans: ["expand"], built: false },
} as const satisfies Record<string, { name: string; plans: readonly PlanId[]; built: boolean }>;
export type PlanFeature = keyof typeof PLAN_FEATURES;

/**
 * The features Autumn's catalog has, as `feature_<key>` (billing/catalog.plan.ts). Autumn refuses a plan that names one it
 * doesn't have, so a feature that isn't here is never sent: not in an Enterprise contract's plan, not in a planned push.
 * A company still gets it, because access is decided from its plan here (lib/billing/access.ts), not from Autumn's list.
 */
export const AUTUMN_FEATURES = ["client_triage", "customer_portal", "custom_domain", "advanced_workflows", "advanced_approvals", "template_governance", "team_governance", "creative_studio"] as const satisfies readonly PlanFeature[];

/**
 * Each plan's price and its one-line description in the app. Expand's price is internal: it bills a company already on
 * Expand and prices an invited purchase, and is never shown to a prospective customer (convex/lib/subscriptions/plans.ts
 * priceVisible). What customers are told about each plan beyond this line lives in that file.
 */
export const PLANS: Record<PlanId, { name: string; monthlyCents: number; positioning: string; summary: string }> = {
  essentials: { ...PLAN_WORDS.essentials, monthlyCents: PUBLIC_MONTHLY_CENTS.essentials },
  operate: { ...PLAN_WORDS.operate, monthlyCents: PUBLIC_MONTHLY_CENTS.operate },
  recruiter: { ...PLAN_WORDS.recruiter, monthlyCents: PUBLIC_MONTHLY_CENTS.recruiter },
  // Internal: never in publicCatalog.ts, so never in a bundle a visitor downloads.
  expand: { ...PLAN_WORDS.expand, monthlyCents: 699_00 },
};

/**
 * Monthly Selestial Credits included in each plan, as approved by the Owner: Launch 1,500 at $149 and Operate 5,000 at
 * $349 (kept December 17, 2026); Recruiter 500 at $69 (December 30, 2026; $49 from December 18, and 650 at
 * $39 before) and Expand 7,500 at $699 (December 18, 2026, from the Owner's Scenario B; before that 10,000 at $499). Expand's allowance is kept provisionally until
 * its consumption costs are validated (docs/billing/07-plan-simulation.md). Shown before payment; Autumn's balance
 * remains the authority on what a company actually holds.
 */
export const APPROVED_INCLUDED_CREDITS: Record<PlanId, number> = { essentials: 1_500, operate: 5_000, expand: 7_500, recruiter: 500 };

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

/** Whether a company with this plan and these bonuses has the agent. A bonus needs an active plan too. */
export function companyIncludesAgent(plan: PlanId | null, bonuses: readonly { agent: string }[] | undefined, agent: AgentId): boolean {
  return plan !== null && (planIncludesAgent(plan, agent) || (bonuses ?? []).some((bonus) => bonus.agent === agent));
}

export function planIncludesFeature(plan: PlanId | null, feature: PlanFeature): boolean {
  return plan !== null && (PLAN_FEATURES[feature].plans as readonly PlanId[]).includes(plan);
}

/** The app's plan for an Autumn plan id. The early-user price is Operate in every respect but its price. */
export function planIdFromAutumn(planId: string | null | undefined): PlanId | null {
  if (isEarlyAutumnPlan(planId)) return EARLY_OFFER.plan;
  // One company's Enterprise plan (lib/billing/enterprise.ts): every agent and feature Expand has, its limits per contract.
  if (typeof planId === "string" && planId.startsWith(ENTERPRISE_PREFIX) && planId.length > ENTERPRISE_PREFIX.length) return "expand";
  if (planId === AUTUMN.recruiterIntroPlan) return RECRUITER_INTRO.plan;
  if (planId === AUTUMN.recruiterFreePlan) return RECRUITER_FREE.plan;
  if (planId === AUTUMN.foundingPartnerPlan) return FOUNDING_PARTNER.plan;
  return (PLAN_IDS as readonly string[]).includes(planId ?? "") ? (planId as PlanId) : null;
}

/** The prefix of every company's own Enterprise plan in Autumn (lib/billing/enterprise.ts). */
export const ENTERPRISE_PREFIX = "enterprise_";

/** What Autumn's plan id charges a month, in cents: the early-user price the company bought at, otherwise the plan's price. */
export function monthlyCentsOf(autumnPlanId: string | null | undefined): number | null {
  // Negotiated per contract: read from the contract (convex/enterprise.ts), never from a list price.
  if (typeof autumnPlanId === "string" && autumnPlanId.startsWith(ENTERPRISE_PREFIX)) return null;
  if (isEarlyAutumnPlan(autumnPlanId)) return earlyCentsOf(autumnPlanId);
  if (autumnPlanId === AUTUMN.recruiterIntroPlan) return RECRUITER_INTRO.firstMonthCents;
  if (autumnPlanId === AUTUMN.recruiterFreePlan) return 0;
  if (autumnPlanId === AUTUMN.foundingPartnerPlan) return 0;
  const plan = planIdFromAutumn(autumnPlanId);
  return plan ? PLANS[plan].monthlyCents : null;
}

/**
 * What moving from one plan to another removes, for the confirmation before a downgrade: only what the company can use
 * today. An agent that isn't released, or a feature that isn't built, is nothing to lose; an agent the company keeps
 * through its own grant (the early-user Quality grant) is not lost either.
 */
export function lostOnChange(from: PlanId, to: PlanId, bonuses: readonly { agent: string }[] = []): { agents: string[]; features: string[] } {
  return {
    agents: lostAgentsOnChange(from, to, bonuses).map((agent) => AGENT_CATALOG[agent].name),
    features: (Object.keys(PLAN_FEATURES) as PlanFeature[]).filter((feature) => PLAN_FEATURES[feature].built && planIncludesFeature(from, feature) && !planIncludesFeature(to, feature)).map((feature) => PLAN_FEATURES[feature].name),
  };
}

/** The released agents a company has on one plan and would not have on the other, its own grants counted. */
export function lostAgentsOnChange(from: PlanId, to: PlanId, bonuses: readonly { agent: string }[] = []): AgentId[] {
  return AGENT_IDS.filter((agent) => agentReleased(agent) && companyIncludesAgent(from, bonuses, agent) && !companyIncludesAgent(to, bonuses, agent));
}
