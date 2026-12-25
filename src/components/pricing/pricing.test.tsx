import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PricingExperience } from "@/components/pricing/pricing";
import { pricingView, signupPath } from "@/lib/pricing/view";

import type { PublicFoundingStatus } from "../../../convex/founding";
import type { PublicPlan, PublicPricing } from "../../../convex/subscriptions";

const plan = (id: PublicPlan["id"], fields: Partial<PublicPlan>): PublicPlan => ({ id, shown: true, cta: "checkout", monthlyCents: null, monthlyCredits: null, ...fields });

/** The backend's answer before Essentials launches: Operate sold, Expand and Enterprise on waitlists. */
const beforeLaunch: PublicPricing = {
  plans: [plan("essentials", { shown: false, cta: "none", monthlyCredits: 1500 }), plan("operate", { monthlyCents: 34900, monthlyCredits: 5000 }), plan("expand", { cta: "waitlist", monthlyCredits: 10000 }), plan("enterprise", { cta: "waitlist" })],
  billingConnected: true,
  operateTrialDays: 7,
  launchTrialDays: 7,
};
const launched: PublicPricing = { ...beforeLaunch, plans: [plan("essentials", { monthlyCents: 14900, monthlyCredits: 1500 }), ...beforeLaunch.plans.slice(1)] };

const status = (fields: Partial<PublicFoundingStatus>): PublicFoundingStatus => ({ offer: { id: "founding", version: "1", capacity: 25, foundingMonthlyCents: 19900, foundingMonths: 12, renewalMonthlyCents: 34900 }, campaign: null, checkoutOn: true, joined: 3, placesUsed: 4, holiday: null, ...fields }) as PublicFoundingStatus;

const html = (pricing: PublicPricing | null, founding: PublicFoundingStatus | null = null, compact = false) => renderToStaticMarkup(<PricingExperience view={pricingView(pricing, founding)} compact={compact} />);

describe("the pricing page", () => {
  it("shows only plans the backend opens: before Essentials launches, Operate and the Expand waitlist", () => {
    const view = pricingView(beforeLaunch, null);
    expect(view.cards.map((card) => card.id)).toEqual(["operate", "expand"]);
    // The comparison compares the plans on the page and no other.
    expect(view.comparison.plans.map((plan) => plan.id)).toEqual(["operate", "expand"]);
    expect(pricingView(null, null).comparison.plans.map((plan) => plan.id)).toEqual(["operate", "expand"]);
    expect(view.cards.find((card) => card.id === "expand")).toMatchObject({ price: null, cta: { label: "Join the Expand Waitlist", href: "/waitlist/expand", kind: "waitlist" }, badge: "Coming Soon" });
  });

  it("shows the three cards once Essentials is public, with their prices and calls to action", () => {
    const view = pricingView(launched, null);
    expect(view.cards.map((card) => [card.id, card.price?.text ?? null, card.cta.label, card.cta.href])).toEqual([
      ["essentials", "$149", "Get Started with Launch", signupPath("essentials")],
      ["operate", "$349", "Get Started with Operate", signupPath("operate")],
      ["expand", null, "Join the Expand Waitlist", "/waitlist/expand"],
    ]);
    const page = html(launched);
    expect(page).toContain("Choose how much of your business you want to delegate.");
    expect(page).toContain("PLANS BUILT AROUND YOUR BUSINESS");
    expect(page).toContain("Get established.");
    expect(page).toContain("Delegate your daily operations.");
    expect(page).toContain("Expand with confidence.");
    expect(page).toContain("Recommended");
    expect(page).not.toMatch(/most popular/i);
    // The real agent faces: three on Essentials, seven on Operate (Prospector included), all eight on Expand.
    expect(page.match(/data-agent-avatar="/g)!.length).toBeGreaterThanOrEqual(3 + 7 + 8);
  });

  it("never puts Expand's internal price, or any Enterprise price, in the page", () => {
    for (const page of [html(beforeLaunch), html(launched), html(null), html(launched, status({}), true)]) {
      expect(page).not.toMatch(/\$\s?499|49900|499\/|499 a month/);
      expect(page).toContain("Join the Enterprise Waitlist");
      expect(page).toContain('href="/waitlist/enterprise"');
      expect(page).toContain('href="/book-a-call"');
    }
    const view = pricingView(launched, null);
    expect(JSON.stringify(view)).not.toMatch(/49900/);
  });

  it("shows Operate's early-user price inside the card while a place is open, without a counter", () => {
    const page = html(launched, status({ placesUsed: 24 }));
    expect(page).toContain("for your first 12 months, then $349/month.");
    expect(page).toContain("Early-user pricing for the first 25 companies. While places last.");
    expect(page).toMatch(/\$199/);
    expect(page).not.toMatch(/\d+ (of \d+ )?(places|spots|seats) left|countdown|ends in \d|hurry|only \d+ left/i);
  });

  it("follows the backend's offers: the 7-day trial on Launch and Operate, before the early price while places last, and none when off", () => {
    const early = html(launched, status({}));
    expect(early).toContain("Starts with a 7-day free trial.");
    expect(early.split("7-day free trial for new companies. Card required.")).toHaveLength(2); // Launch's card
    const full = html(launched, status({ placesUsed: 25 }));
    expect(full).not.toContain("Early-user pricing");
    expect(full.split("7-day free trial for new companies. Card required.")).toHaveLength(3); // Launch and Operate
    // Expand never carries one, and switched off on the backend nothing promises one.
    expect(pricingView(launched, status({})).cards.find((card) => card.id === "expand")!.offer).toBeNull();
    expect(html({ ...launched, operateTrialDays: null, launchTrialDays: null }, status({}))).not.toContain("free trial");
    // Early-user offer switched off on the backend: no early price at all.
    expect(html(launched, status({ checkoutOn: false }))).not.toContain("$199");
  });

  it("works without the backend: the code defaults, Operate at its public price, no offer", () => {
    const view = pricingView(null, null);
    expect(view.cards.map((card) => card.id)).toEqual(["operate", "expand"]);
    expect(view.cards[0]).toMatchObject({ price: { text: "$349" }, offer: { kind: "none" } });
  });

  it("compares plans in collapsible groups with the Owner's decided rows", () => {
    const page = html(launched);
    expect(page.match(/<details/g)).toHaveLength(12);
    expect(page).toContain("AI workforce");
    // Quality joined Operate (December 19, 2026), so no row needs an early-user note.
    expect(page).not.toContain("Included for early-user companies");
    expect(page).toContain("Client inbox triage");
    expect(page).toContain("Coming soon");
    // The homepage version leaves the comparison to the pricing page.
    expect(html(launched, null, true)).not.toContain("<details");
    expect(html(launched, null, true)).toContain('href="/pricing#compare"');
  });

  it("keeps Recruiter apart, below the plans", () => {
    const page = html(launched);
    expect(page).toContain("Only need help hiring cleaners?");
    expect(page).toContain('href="/recruiter"');
  });
});
