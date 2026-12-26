/**
 * What the pricing page shows, worked out once, on the server, from:
 *   - the commercial catalog (convex/lib/subscriptions/plans.ts): words, highlights, agents, limits and the comparison;
 *   - the backend's public read (convex/subscriptions.ts pricing): which plans are shown, how, and the prices a
 *     prospective customer may see;
 *   - the offers in force (convex/founding.ts status): the free trial and whether the early-user price is open.
 *
 * The result is plain data for the page's components. It never holds a price the backend didn't send, so Expand's
 * internal price and an Enterprise price can't reach the page, its HTML or its scripts. Without the backend (unreachable,
 * or a build without one) the page shows Operate as the code default says, and no offer.
 */
import type { PublicFoundingStatus } from "../../../convex/founding";
import { EARLY_OFFER, PLANS } from "../../../convex/lib/billing/catalog";
import type { AgentId } from "../../../convex/lib/billing/catalog";
import { cardHighlights, comingSoonAgents, comparisonGroups, CORE_PLANS, ENTERPRISE_CAPABILITIES, ENTERPRISE_CONSULTATION, planAgents, PRICING_HERO, RECRUITER_SECTION, RELEASE_DEFAULTS, TIER_COPY, type ComparisonGroup, type CorePlanId, type Highlight, type ReleaseState } from "../../../convex/lib/subscriptions/plans";
import type { PublicPricing } from "../../../convex/subscriptions";

import { includedIn, type Included } from "./included";
import { waitlistPath } from "./paths";

export { COMPARE_ID, PRICING_PATH, waitlistPath } from "./paths";

/** Where each plan's call to action leads. Sign-up keeps `next` through every step (src/lib/auth/routes.ts safeNext). */
export const signupPath = (plan: "essentials" | "operate") => `/signup?next=${encodeURIComponent(`/app/settings/billing?plan=${plan}`)}`;

export type Money = { cents: number; text: string };
const money = (cents: number): Money => ({ cents, text: `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}` });

/** A plan's offer (Operate's, or Launch's free trial) as it stands now, from the backend. Never a counter or a deadline countdown. */
export type OperateOffer =
  | { kind: "early"; price: Money; regular: Money; months: number; places: number; trialDays: number | null }
  | { kind: "trial"; trialDays: number; regular: Money }
  | { kind: "none" };

export type PlanCard = {
  id: CorePlanId;
  name: string;
  tagline: string;
  description: string;
  badge: string | null;
  /** Null: no public price (Expand on its waitlist). */
  price: Money | null;
  offer: OperateOffer | null;
  agents: { id: AgentId; name: string; comingSoon: boolean }[];
  highlights: Highlight[];
  /** Everything besides the agents: the office software, how much room, and what only this plan adds. */
  included: Included;
  cta: { label: string; href: string; kind: "checkout" | "waitlist" };
  emphasis: "standard" | "featured" | "premium";
};

export type PricingView = {
  hero: typeof PRICING_HERO;
  cards: PlanCard[];
  enterprise: { shown: boolean; headline: string; description: string; positioning: string; capabilities: typeof ENTERPRISE_CAPABILITIES; cta: { label: string; href: string }; consultation: { label: string; href: string } };
  recruiter: typeof RECRUITER_SECTION;
  comparison: { plans: { id: CorePlanId; name: string }[]; groups: ComparisonGroup[] };
};

/** The offers a new company can start now, from the backend's public status. */
export function operateOfferFrom(status: PublicFoundingStatus | null, regularCents: number | null, trialDays: number | null): OperateOffer | null {
  if (regularCents === null) return null;
  const regular = money(regularCents);
  const earlyOpen = status !== null && status.checkoutOn && status.placesUsed !== null && status.placesUsed < EARLY_OFFER.places;
  if (earlyOpen) return { kind: "early", price: money(EARLY_OFFER.monthlyCents), regular, months: EARLY_OFFER.months, places: EARLY_OFFER.places, trialDays };
  if (trialDays) return { kind: "trial", trialDays, regular };
  return { kind: "none" };
}

export function pricingView(pricing: PublicPricing | null, status: PublicFoundingStatus | null): PricingView {
  const states: Record<string, ReleaseState> = {};
  const plan = (id: CorePlanId | "enterprise") => pricing?.plans.find((row) => row.id === id) ?? null;
  for (const id of [...CORE_PLANS, "enterprise"] as const) {
    const row = plan(id);
    // Without the backend, the code defaults: Operate sold, Expand and Enterprise on waitlists, Essentials hidden.
    states[id] = row ? (row.shown ? (row.cta === "waitlist" ? "waitlist" : "public") : "draft") : RELEASE_DEFAULTS[id];
  }
  const groups = comparisonGroups(states as Partial<Record<CorePlanId, ReleaseState>>);
  const cards: PlanCard[] = [];
  for (const id of CORE_PLANS) {
    const row = plan(id);
    const shown = row ? row.shown : RELEASE_DEFAULTS[id] === "public" || RELEASE_DEFAULTS[id] === "waitlist";
    if (!shown) continue;
    const waitlist = row ? row.cta === "waitlist" : RELEASE_DEFAULTS[id] === "waitlist";
    const copy = TIER_COPY[id];
    // A price only when the backend sent one. Without the backend, a plan public by default shows its catalog price;
    // Expand's never shows.
    const cents = row ? row.monthlyCents : RELEASE_DEFAULTS[id] === "public" ? PLANS[id].monthlyCents : null;
    const coming = new Set(comingSoonAgents(id).map((agent) => agent.id));
    cards.push({
      id,
      name: copy.name,
      tagline: copy.tagline,
      description: copy.description,
      badge: copy.badge,
      price: cents === null ? null : money(cents),
      offer: id === "operate" && !waitlist ? operateOfferFrom(status, cents, pricing?.operateTrialDays ?? null) : id === "essentials" && !waitlist && cents !== null && pricing?.launchTrialDays ? { kind: "trial", trialDays: pricing.launchTrialDays, regular: money(cents) } : null,
      agents: planAgents(id).map((agent) => ({ id: agent.id, name: agent.name, comingSoon: coming.has(agent.id) })),
      highlights: cardHighlights(id),
      included: includedIn(id, groups),
      // Only Expand and Enterprise have waitlists. A plan held back any other way leads to a call with the team.
      cta: !waitlist ? { label: copy.cta.label, href: signupPath(id as "essentials" | "operate"), kind: "checkout" } : id === "expand" ? { label: TIER_COPY.expand.cta.label, href: waitlistPath("expand"), kind: "waitlist" } : { label: "Talk to us", href: ENTERPRISE_CONSULTATION.href, kind: "waitlist" },
      emphasis: id === "operate" ? "featured" : id === "expand" ? "premium" : "standard",
    });
  }
  const enterpriseRow = plan("enterprise");
  return {
    hero: PRICING_HERO,
    cards,
    enterprise: {
      shown: enterpriseRow ? enterpriseRow.shown : true,
      headline: TIER_COPY.enterprise.tagline,
      description: TIER_COPY.enterprise.description,
      positioning: TIER_COPY.enterprise.positioning,
      capabilities: ENTERPRISE_CAPABILITIES,
      cta: { label: TIER_COPY.enterprise.cta.label, href: waitlistPath("enterprise") },
      consultation: { ...ENTERPRISE_CONSULTATION },
    },
    recruiter: RECRUITER_SECTION,
    // The comparison has a column for each plan with a card, and no other: a plan not yet released is never compared.
    comparison: { plans: cards.map((card) => ({ id: card.id, name: TIER_COPY[card.id].name })), groups },
  };
}
