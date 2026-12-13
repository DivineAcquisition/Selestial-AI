import { writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { holidayCopy, TRIAL_SIGNUP_PATH } from "@/lib/holiday/content";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { HolidayStrip } = await import("./strip");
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

  it("shows only standard pricing when the trial is unavailable", () => {
    const html = renderToStaticMarkup(<PricingPlans holiday={null} />);
    expect(html).toContain("No trial, no setup fee.");
    expect(html).toContain("Sign up for $199/month");
    expect(html).not.toContain("data-holiday-offer");
  });

  it("replaces the standard card with one trial signup and keeps usage details", () => {
    const html = renderToStaticMarkup(<PricingPlans holiday={holiday} />);
    expect(html.split(`href="${trialHref}"`)).toHaveLength(2);
    expect(html).not.toContain("Sign up for $199/month");
    expect(html).not.toContain("No trial");
    expect(html).toContain("What uses credits?");
    expect(html).toContain("Text messages, calls and other outside services");
    expect(html).toContain("21 of 25 early-user places left");
    expect(html).toContain(`href="${trialHref}"`);
    if (process.env.HOLIDAY_SITE_PREVIEW) writeFileSync(process.env.HOLIDAY_SITE_PREVIEW, html);
  });
});
