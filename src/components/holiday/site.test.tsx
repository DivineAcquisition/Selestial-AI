import { writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { holidayCopy, TRIAL_SIGNUP_PATH } from "@/lib/holiday/content";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { HolidayStrip } = await import("./strip");
const { PricingExperience } = await import("@/components/pricing/pricing");
const { pricingView } = await import("@/lib/pricing/view");

const holiday = { trialDays: 7, endsAt: Date.UTC(2027, 1, 1, 6), placesLeft: 21 };
const copy = holidayCopy(holiday.trialDays, holiday.endsAt);
const trialHref = TRIAL_SIGNUP_PATH.replace(/&/g, "&amp;");

describe("the holiday offer on the main site", () => {
  it("shows a strip with the offer and a link to the trial", () => {
    const html = renderToStaticMarkup(<HolidayStrip holiday={holiday} signupHref={TRIAL_SIGNUP_PATH} />);
    expect(html).toContain("Holiday offer");
    expect(html).toContain("Try Selestial free for 7 days, then $199/month for your first 12 months. Offer ends January 31, 2027.");
    expect(html).toContain("7-day free trial · ends January 31");
    expect(html).toContain(`href="${trialHref}"`);
    expect(html).toContain('data-cta-position="holiday-strip"');
    expect(html).toContain(copy.cta);
  });

  // The homepage's pricing is the plan cards (src/components/pricing/pricing.tsx): the holiday offer shows inside Operate's
  // card, read from the backend, never as a counter or a countdown.
  const founding = (holidayOn: boolean) => ({ offer: { id: "founding", version: "1", capacity: 25, foundingMonthlyCents: 19900, foundingMonths: 12, renewalMonthlyCents: 29900 }, campaign: null, checkoutOn: true, joined: 3, placesUsed: 4, holiday: holidayOn ? { trialDays: holiday.trialDays, endsAt: holiday.endsAt } : null }) as never;
  const pricing = { plans: [{ id: "essentials", shown: false, cta: "none", monthlyCents: null, monthlyCredits: 1500 }, { id: "operate", shown: true, cta: "checkout", monthlyCents: 29900, monthlyCredits: 5000 }, { id: "expand", shown: true, cta: "waitlist", monthlyCents: null, monthlyCredits: 10000 }, { id: "enterprise", shown: true, cta: "waitlist", monthlyCents: null, monthlyCredits: null }], billingConnected: true, operateTrialDays: 7, launchTrialDays: 7 } as never;

  it("shows the early-user price after the free trial, and no holiday words, when the holiday offer is off", () => {
    const html = renderToStaticMarkup(<PricingExperience view={pricingView(pricing, founding(false))} compact />);
    expect(html).toContain("for your first 12 months, then $299/month.");
    expect(html).toContain("Starts with a 7-day free trial.");
    expect(html).not.toContain("data-holiday-offer");
  });

  it("shows the holiday trial inside Operate's card, with one signup link for Operate", () => {
    const html = renderToStaticMarkup(<PricingExperience view={pricingView(pricing, founding(true))} compact />);
    expect(html).toContain(`Starts with a ${holiday.trialDays}-day free trial.`);
    expect(html.split(`href="${trialHref}"`)).toHaveLength(2);
    expect(html).not.toMatch(/\d+ of \d+ early-user places left/);
    if (process.env.HOLIDAY_SITE_PREVIEW) writeFileSync(process.env.HOLIDAY_SITE_PREVIEW, html);
  });
});
