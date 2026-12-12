/**
 * The holiday offer on the main site: a strip at the top in place of the announcement, the offer card above pricing,
 * and the pricing card's note naming the trial instead of "No trial". Without the offer the page reads as before.
 */
import { writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { holidayCopy, TRIAL_SIGNUP_PATH } from "@/lib/holiday/content";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { HolidayStrip } = await import("./strip");
const { HolidayOffer } = await import("./offer");
const { PricingPlans } = await import("@/components/marketing/sections");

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

  it("names the trial on the pricing card while the offer runs, and says no trial otherwise", () => {
    expect(renderToStaticMarkup(<PricingPlans holiday={holiday} />)).toContain("7-day free trial until January 31, 2027. No setup fee.");
    const without = renderToStaticMarkup(<PricingPlans />);
    expect(without).toContain("No trial, no setup fee.");
    expect(without).not.toContain("free trial");
  });

  it("uses the access host's offer card, linking to sign-up", () => {
    const html = renderToStaticMarkup(
      <div className="grid gap-8">
        <HolidayStrip holiday={holiday} signupHref={TRIAL_SIGNUP_PATH} />
        <HolidayOffer holiday={holiday} signupHref={TRIAL_SIGNUP_PATH} page="site" talk={<a href="/book-a-call">{copy.talk}</a>} />
        <PricingPlans holiday={holiday} />
      </div>,
    );
    expect(html).toContain("21 of 25 early-user places left");
    expect(html).toContain(`href="${trialHref}"`);
    if (process.env.HOLIDAY_SITE_PREVIEW) writeFileSync(process.env.HOLIDAY_SITE_PREVIEW, html);
  });
});
