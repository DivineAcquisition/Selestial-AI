/**
 * Selestial's catalog in Autumn, for the `atmn` CLI (https://docs.useautumn.com/cli/config):
 *
 *   cd billing && npx atmn push          preview
 *   cd billing && npx atmn push --yes    apply
 *
 * Built from the same plan-to-agent mapping the app checks (convex/lib/billing/catalog.ts), so the two
 * cannot disagree. Prices are the approved $299 and $499, and the approved $199 early-user price of Operate. Credit allowances and top-up prices are NOT
 * approved yet, so they are read from the environment and this file refuses to build without them;
 * nothing here invents a commercial value. For Autumn's sandbox, load billing/sandbox.env.example (test
 * values only). For production, Selestial supplies the approved values.
 *
 * Careful: each list below is the complete list. `atmn push` deletes from Autumn any feature or plan that
 * is not in it.
 */
import { atmn, feature, plan } from "atmn";

import { AGENT_CATALOG, AGENT_IDS, AUTUMN, EARLY_OFFER, PLAN_FEATURES, PLANS, RECRUITER_INTRO, type PlanId } from "../convex/lib/billing/catalog";

function required(name: string): number {
  const value = Number(process.env[name]);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} is not set. Credit values are not approved; set it from the approved commercial values (or the sandbox test file).`);
  return value;
}

const operateCredits = required("SELESTIAL_OPERATE_CREDITS");
// The starting design: Expand gets twice Operate's allowance, unless a different value is approved.
const expandCredits = process.env.SELESTIAL_EXPAND_CREDITS ? required("SELESTIAL_EXPAND_CREDITS") : operateCredits * 2;
const topUpPrice = process.env.SELESTIAL_TOP_UP_PRICE ? Number(process.env.SELESTIAL_TOP_UP_PRICE) : null;
const topUpUnits = process.env.SELESTIAL_TOP_UP_UNITS ? required("SELESTIAL_TOP_UP_UNITS") : null;

export const credits = feature({ featureId: AUTUMN.credits, name: "Selestial Credits", type: "metered", consumable: true });
/**
 * The prepaid messaging balance, counted in units of $0.0001 (approved launch rate card msg-2026-11). Only
 * one-off grants: it never resets with the monthly credits, and purchased funds carry forward.
 */
export const messaging = feature({ featureId: AUTUMN.messaging, name: "Messaging balance", type: "metered", consumable: true });

const agentFeatures = AGENT_IDS.map((agent) => feature({ featureId: `agent_${agent.replace(/-/g, "_")}`, name: `${AGENT_CATALOG[agent].name} agent`, type: "boolean" }));
const platformFeatures = (Object.keys(PLAN_FEATURES) as (keyof typeof PLAN_FEATURES)[]).map((id) => feature({ featureId: `feature_${id}`, name: PLAN_FEATURES[id].name, type: "boolean" }));

function subscription(id: PlanId, included: number, variant?: { planId: string; name: string; monthlyCents: number }) {
  return plan({
    planId: variant?.planId ?? AUTUMN.plans[id],
    versionSlug: "v1",
    active: true,
    name: variant?.name ?? PLANS[id].name,
    group: "selestial",
    price: { amount: (variant?.monthlyCents ?? PLANS[id].monthlyCents) / 100, interval: "month" },
    items: [
      // Included monthly credits, reset each billing period, no rollover.
      { featureId: credits.featureId, included, reset: { interval: "month" } },
      ...AGENT_IDS.filter((agent) => AGENT_CATALOG[agent].plans.includes(id)).map((agent) => ({ featureId: `agent_${agent.replace(/-/g, "_")}` })),
      ...(Object.keys(PLAN_FEATURES) as (keyof typeof PLAN_FEATURES)[]).filter((key) => (PLAN_FEATURES[key].plans as readonly PlanId[]).includes(id)).map((key) => ({ featureId: `feature_${key}` })),
    ],
  });
}

/**
 * The early-user price of Operate (approved November 22, 2026): $199 a month, the same group, credits,
 * agents and features as Operate, so moving to "operate" after 12 months changes only the price. Selestial
 * attaches it only to a company holding a place (convex/lib/billing/earlyOffer.ts); it is never shown on a
 * public pricing table. No trial, here or on any plan.
 */
const operateEarly = subscription("operate", operateCredits, { planId: AUTUMN.earlyPlan, name: "Operate (early-user price)", monthlyCents: EARLY_OFFER.monthlyCents });

// Every plan in use stays listed: operate and expand carry existing subscriptions, and push deletes what is missing.
const plans = [subscription("operate", operateCredits), operateEarly, subscription("expand", expandCredits)];

/**
 * Recruiter on its own ($39 a month) and its booked-demo introductory price ($29 for the first month, then moved
 * to "recruiter" by convex/recruiterOffer.ts): same group, so buying Operate later replaces it, and the same
 * items (the Recruiter agent and a monthly credit allowance), so the move changes only the price. Built only
 * when SELESTIAL_RECRUITER_CREDITS is set: no Recruiter allowance is approved, and this file never invents one.
 * Careful: once pushed, both must stay listed (push deletes plans that are missing).
 */
if (process.env.SELESTIAL_RECRUITER_CREDITS) {
  const recruiterCredits = required("SELESTIAL_RECRUITER_CREDITS");
  plans.push(subscription("recruiter", recruiterCredits));
  plans.push(subscription("recruiter", recruiterCredits, { planId: AUTUMN.recruiterIntroPlan, name: "Recruiter (introductory month)", monthlyCents: RECRUITER_INTRO.firstMonthCents }));
}
if (topUpPrice !== null && topUpUnits !== null) {
  // A prepaid, one-off add-on: it adds credits and nothing else.
  plans.push(plan({ planId: AUTUMN.topUpPlan, versionSlug: "v1", active: true, name: "Credit top-up", addOn: true, items: [{ featureId: credits.featureId, price: { amount: topUpPrice, billingUnits: topUpUnits, interval: "one_off", billingMethod: "prepaid" } }] }));
}

// Messaging funds: $1 buys 10,000 units ($0.0001 each), bought in whole dollars, one-off, never reset.
// Both plans use the same messaging rates; the funds are the company's, whichever plan it is on.
plans.push(plan({ planId: AUTUMN.messagingTopUpPlan, versionSlug: "v1", active: true, name: "Messaging funds", addOn: true, items: [{ featureId: messaging.featureId, price: { amount: 1, billingUnits: 10_000, interval: "one_off", billingMethod: "prepaid" } }] }));

export default atmn({ features: [credits, messaging, ...agentFeatures, ...platformFeatures], plans });
