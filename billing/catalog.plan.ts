/**
 * The Autumn catalog Selestial intends to have, as plain data: one versioned source for what `atmn push` sends
 * (billing/autumn.config.ts) and for the read-only drift check that must pass first (scripts/billing-catalog-check.mjs).
 *
 * Built from the app's own plan-to-agent mapping (convex/lib/billing/catalog.ts), so the app and Autumn cannot
 * disagree about what a plan includes. Approved prices live in the app catalog; the sandbox may override
 * included credits through the environment — this file never invents a commercial value.
 *
 * Non-destructive rules (atmn push --yes removes from Autumn any plan left out of the config):
 *   - every plan or feature that exists in Autumn's live catalog stays listed here, even when retired
 *     (RETIRED_FEATURES), so a push never deletes something a subscription or an invoice still names;
 *   - the drift check refuses a push that would remove a plan or feature, change a live price, or send sandbox
 *     test values with a live key. Changing a price is a new plan id or a new version, never an edit in place.
 */
import { AGENT_CATALOG, AGENT_IDS, APPROVED_INCLUDED_CREDITS, AUTUMN, CREDIT_PACKS, EARLY_OFFER, FOUNDING_PARTNER, PLAN_FEATURES, PLANS, RECRUITER_FREE, RECRUITER_INTRO, type PlanId } from "../convex/lib/billing/catalog";

/**
 * Bump when the planned catalog changes. Recorded in docs/billing/08-audit-2026-12.md with what changed.
 * 2026-12-13.1: adds the "essentials" plan ($129, 1,500 credits, Sales, Recruiter, Dispatch) and the client triage flag
 * (docs/billing/12-subscription-architecture-ledger.md). Planned only: nothing is pushed without the Owner's approval.
 * 2026-12-14.1: adds "operate_founding_partner" (Founding Partner: Operate's items and credits, no price), the complimentary
 * plan staff grant by invitation (convex/foundingPartners.ts). Nothing existing changes.
 * 2026-12-14.2: records that Prospector left Operate (Expand only, docs/billing/plan-access-matrix.md) and client triage
 * joined Operate and Expand. Pushed to live Autumn on December 14, 2026 with the Owner's approval, before the
 * Founding Partner addition above was pushed; the planned plans are unchanged from 2026-12-14.1.
 * 2026-12-16.1: Scenario B, the Owner's repricing of December 16, 2026 (APPROVED_REPRICES below): Recruiter $49 / 500 credits
 * (introductory month $39), Launch $149 / 1,500, Operate $349 / 4,000 (early-user $249 for 12 months), Expand $699 / 7,500.
 * Each changed price becomes a new Autumn version of the same plan id; subscribers move only by an approved migration.
 */
export const CATALOG_VERSION = "2026-12-16.1";

/**
 * Price changes the Owner approved, by Autumn plan id: the live price they replace and the new one, in cents. The drift
 * check reports exactly these as approved repricings instead of refusing them; any other price change still blocks a
 * push. Autumn keeps subscribers on the old version until a migration moves them (docs/billing/09-catalog-process.md).
 */
export const APPROVED_REPRICES: Record<string, { fromCents: number; toCents: number; approved: string }> = {
  recruiter: { fromCents: 39_00, toCents: 49_00, approved: "Scenario B, December 16, 2026" },
  recruiter_intro: { fromCents: 29_00, toCents: 39_00, approved: "Scenario B, December 16, 2026" },
  essentials: { fromCents: 129_00, toCents: 149_00, approved: "Scenario B, December 16, 2026" },
  operate: { fromCents: 299_00, toCents: 349_00, approved: "Scenario B, December 16, 2026" },
  operate_early: { fromCents: 199_00, toCents: 249_00, approved: "Scenario B, December 16, 2026" },
  expand: { fromCents: 499_00, toCents: 699_00, approved: "Scenario B, December 16, 2026" },
};

export type PlannedFeature = { id: string; name: string; type: "boolean" | "metered" };
export type PlannedItem = { featureId: string; included?: number; reset?: "month"; price?: { amount: number; billingUnits: number; interval: "one_off"; billingMethod: "prepaid" } };
export type PlannedPlan = { id: string; name: string; group?: string; addOn?: boolean; monthlyCents?: number; items: PlannedItem[] };
export type PlannedCatalog = { version: string; features: PlannedFeature[]; plans: PlannedPlan[]; notes: string[] };

/**
 * Features that are retired in the app but still exist in Autumn's live catalog (read December 8, 2026). Kept so a
 * push never deletes them. Team Coordinator was retired on November 22, 2026; Expand's live version still lists it.
 */
export const RETIRED_FEATURES: PlannedFeature[] = [{ id: "agent_team_coordinator", name: "Team Coordinator agent (retired)", type: "boolean" }];

const agentFeature = (agent: string) => `agent_${agent.replace(/-/g, "_")}`;

function positive(env: Record<string, string | undefined>, name: string): number | null {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive whole number when set.`);
  return value;
}

export function plannedCatalog(env: Record<string, string | undefined> = process.env): PlannedCatalog {
  const notes: string[] = [];
  const operateCredits = positive(env, "SELESTIAL_OPERATE_CREDITS");
  if (operateCredits === null) throw new Error(`SELESTIAL_OPERATE_CREDITS is not set. Use the approved value (${APPROVED_INCLUDED_CREDITS.operate}) for production, or billing/sandbox.env.example for the sandbox.`);
  const expandCredits = positive(env, "SELESTIAL_EXPAND_CREDITS") ?? APPROVED_INCLUDED_CREDITS.expand;
  // Approved December 8, 2026 (catalog.ts). The variable overrides it for the sandbox only.
  const recruiterCredits = positive(env, "SELESTIAL_RECRUITER_CREDITS") ?? APPROVED_INCLUDED_CREDITS.recruiter;
  // The Owner's pricing brief (December 2026): 1,500 a month. The variable overrides it for the sandbox only.
  const essentialsCredits = positive(env, "SELESTIAL_ESSENTIALS_CREDITS") ?? APPROVED_INCLUDED_CREDITS.essentials;

  const features: PlannedFeature[] = [
    { id: AUTUMN.credits, name: "Selestial Credits", type: "metered" },
    // The prepaid messaging balance, in units of $0.0001. One-off grants only: never reset with monthly credits.
    { id: AUTUMN.messaging, name: "Messaging balance", type: "metered" },
    ...AGENT_IDS.map((agent) => ({ id: agentFeature(agent), name: `${AGENT_CATALOG[agent].name} agent`, type: "boolean" as const })),
    ...(Object.keys(PLAN_FEATURES) as (keyof typeof PLAN_FEATURES)[]).map((id) => ({ id: `feature_${id}`, name: PLAN_FEATURES[id].name, type: "boolean" as const })),
    ...RETIRED_FEATURES,
  ];

  // A free variant (monthlyCents null) has no price at all: Autumn treats it as a free plan.
  const subscription = (plan: PlanId, included: number, variant?: { id: string; name: string; monthlyCents: number | null; extraAgents?: readonly string[] }): PlannedPlan => ({
    id: variant?.id ?? AUTUMN.plans[plan],
    name: variant?.name ?? PLANS[plan].name,
    group: "selestial",
    ...(variant?.monthlyCents === null ? {} : { monthlyCents: variant?.monthlyCents ?? PLANS[plan].monthlyCents }),
    items: [
      // Included monthly credits, reset each billing period, no rollover.
      { featureId: AUTUMN.credits, included, reset: "month" },
      ...AGENT_IDS.filter((agent) => AGENT_CATALOG[agent].plans.includes(plan) || (variant?.extraAgents ?? []).includes(agent)).map((agent) => ({ featureId: agentFeature(agent) })),
      ...(Object.keys(PLAN_FEATURES) as (keyof typeof PLAN_FEATURES)[]).filter((key) => (PLAN_FEATURES[key].plans as readonly PlanId[]).includes(plan)).map((key) => ({ featureId: `feature_${key}` })),
      // Expand's live version names the retired Team Coordinator flag; it stays so the item is not dropped.
      ...(plan === "expand" ? [{ featureId: "agent_team_coordinator" }] : []),
    ],
  });

  const plans: PlannedPlan[] = [
    // Essentials (new in 2026-12-13.1): its own plan id in the same group, so moving between Recruiter, Essentials,
    // Operate and Expand is an upgrade or a scheduled downgrade of one subscription, never a second one.
    subscription("essentials", essentialsCredits),
    subscription("operate", operateCredits),
    // The early-user price of Operate ($199): same group, credits, agents and features as Operate, plus the
    // early-user bonus agent (catalog.ts EARLY_BONUS_AGENTS), which the live version already lists.
    subscription("operate", operateCredits, { id: AUTUMN.earlyPlan, name: "Operate (early-user)", monthlyCents: EARLY_OFFER.monthlyCents, extraAgents: ["quality"] }),
    subscription("expand", expandCredits),
    // No price: nothing can be billed on it. Operate's items and Operate's credits, exactly (FOUNDING_PARTNER).
    subscription(FOUNDING_PARTNER.plan, operateCredits, { id: AUTUMN.foundingPartnerPlan, name: "Operate (Founding Partner)", monthlyCents: null }),
  ];
  plans.push(subscription("recruiter", recruiterCredits));
  plans.push(subscription("recruiter", recruiterCredits, { id: AUTUMN.recruiterIntroPlan, name: "Recruiter (introductory month)", monthlyCents: RECRUITER_INTRO.firstMonthCents }));
  // Recruiter Free (December 10, 2026): no price, the Recruiter agent and its features, a small monthly allowance.
  const freeCredits = positive(env, "SELESTIAL_RECRUITER_FREE_CREDITS") ?? RECRUITER_FREE.credits;
  plans.push(subscription("recruiter", freeCredits, { id: AUTUMN.recruiterFreePlan, name: "Recruiter Free", monthlyCents: null }));
  // The approved credit packs (catalog.ts CREDIT_PACKS): one prepaid, one-off add-on each, where one billing unit is
  // the whole pack, so buying a pack is quantity = its credits and the charge is exactly its price. Credits only.
  for (const pack of CREDIT_PACKS) plans.push({ id: pack.planId, name: `${pack.credits.toLocaleString("en-US")} credits`, addOn: true, items: [{ featureId: AUTUMN.credits, price: { amount: pack.priceCents / 100, billingUnits: pack.credits, interval: "one_off", billingMethod: "prepaid" } }] });
  // Messaging funds: $1 buys 10,000 units ($0.0001 each), bought in whole dollars, one-off, never reset.
  plans.push({ id: AUTUMN.messagingTopUpPlan, name: "Messaging funds", addOn: true, items: [{ featureId: AUTUMN.messaging, price: { amount: 1, billingUnits: 10_000, interval: "one_off", billingMethod: "prepaid" } }] });

  return { version: CATALOG_VERSION, features, plans, notes };
}

// ── The drift check: what a push would change in a live catalog ───────────────────────────────────

export type LivePlan = { id: string; price?: { amount?: number; interval?: string } | null; items?: { feature_id?: string; included?: number | null; price?: { amount?: number; billing_units?: number } | null }[]; archived?: boolean };
export type LiveFeature = { id: string; archived?: boolean };
export type Drift = { blocking: string[]; warnings: string[]; additions: string[] };

/** Compares Autumn's live catalog with the planned one. Anything in `blocking` must stop a push. */
export function catalogDrift(planned: PlannedCatalog, live: { plans: LivePlan[]; features: LiveFeature[] }): Drift {
  const blocking: string[] = [];
  const warnings: string[] = [];
  const additions: string[] = [];
  const plannedPlans = new Map(planned.plans.map((plan) => [plan.id, plan]));
  const plannedFeatures = new Set(planned.features.map((feature) => feature.id));
  for (const feature of live.features) if (!feature.archived && !plannedFeatures.has(feature.id)) blocking.push(`Feature "${feature.id}" is live in Autumn but not in the planned catalog: a push would delete it.`);
  const enterprise = live.plans.filter((plan) => !plan.archived && plan.id.startsWith("enterprise_"));
  // Each company's own Enterprise plan is made by the app (convex/enterprise.ts), never by this file. A full `atmn push`
  // would delete them, so with any live, only a create-only push (`atmn push --safe`) is allowed.
  if (enterprise.length) warnings.push(`${enterprise.length} company Enterprise plan(s) are live in Autumn (${enterprise.map((plan) => plan.id).slice(0, 5).join(", ")}). A full push would delete them: push only with \`atmn push --safe\`, or change a plan with plans.update.`);
  for (const plan of live.plans) {
    if (plan.archived || plan.id.startsWith("enterprise_")) continue;
    const next = plannedPlans.get(plan.id);
    if (!next) {
      blocking.push(`Plan "${plan.id}" is live in Autumn but not in the planned catalog: a push would delete it.`);
      continue;
    }
    const liveCents = plan.price?.amount !== undefined ? Math.round(Number(plan.price.amount) * 100) : undefined;
    const reprice = APPROVED_REPRICES[plan.id];
    if (liveCents !== undefined && next.monthlyCents !== undefined && liveCents !== next.monthlyCents && reprice && reprice.fromCents === liveCents && reprice.toCents === next.monthlyCents) warnings.push(`Plan "${plan.id}" is repriced from ${liveCents / 100} to ${next.monthlyCents / 100} (approved: ${reprice.approved}). Autumn makes a new version; subscribers stay on the old one until an approved migration moves them.`);
    else if (liveCents !== undefined && next.monthlyCents !== undefined && liveCents !== next.monthlyCents) blocking.push(`Plan "${plan.id}" costs ${liveCents / 100} live and ${next.monthlyCents / 100} planned. Prices are never edited in place: use a new plan id or version, and an approved migration.`);
    const liveItems = new Map((plan.items ?? []).map((item) => [item.feature_id ?? "", item]));
    const nextItems = new Map(next.items.map((item) => [item.featureId, item]));
    for (const [featureId, item] of liveItems) {
      const planned = nextItems.get(featureId);
      if (!planned) warnings.push(`Plan "${plan.id}" lists "${featureId}" live; the planned catalog drops it.`);
      else if (planned.price && item.price && (Number(item.price.amount) !== planned.price.amount || Number(item.price.billing_units) !== planned.price.billingUnits)) blocking.push(`Plan "${plan.id}" sells "${featureId}" at ${item.price.amount} per ${item.price.billing_units} live and ${planned.price.amount} per ${planned.price.billingUnits} planned. Prices are never edited in place.`);
      else if (planned.included !== undefined && (item.included ?? 0) !== planned.included) warnings.push(`Plan "${plan.id}" includes ${item.included ?? 0} of "${featureId}" live and ${planned.included} planned (an included-allowance change).`);
    }
    for (const featureId of nextItems.keys()) if (!liveItems.has(featureId)) warnings.push(`Plan "${plan.id}" would gain "${featureId}".`);
  }
  const livePlanIds = new Set(live.plans.filter((plan) => !plan.archived).map((plan) => plan.id));
  for (const plan of planned.plans) if (!livePlanIds.has(plan.id)) additions.push(`New plan "${plan.id}" (${plan.name}).`);
  const liveFeatureIds = new Set(live.features.filter((feature) => !feature.archived).map((feature) => feature.id));
  for (const feature of planned.features) if (!liveFeatureIds.has(feature.id)) additions.push(`New feature "${feature.id}".`);
  return { blocking, warnings, additions };
}
