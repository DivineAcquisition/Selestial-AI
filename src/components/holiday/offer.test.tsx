/**
 * The holiday offer on the access host: the campaign page's offer card and comparison, and Founding Access while the
 * offer runs (the trial instead of a claim that can't start, and no "no trial").
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The founding page's claim form reaches its server action, which only a server may load.
vi.mock("server-only", () => ({}));


import { AiTeamPage } from "@/components/campaign/page";
import { FoundingPage } from "@/components/founding/page";
import { FoundingStatusProvider } from "@/components/founding/status-context";
import { CALENDAR_ANCHOR, COMPARE } from "@/lib/campaign/ai-team";
import type { FoundingView } from "@/lib/founding/view";
import { holidayCopy, holidayLastDay, TRIAL_SIGNUP_PATH } from "@/lib/holiday/content";
import { OPERATE_SIGNUP_PATH } from "@/lib/marketing/content";

const holiday = { trialDays: 7, endsAt: Date.UTC(2027, 1, 1, 6), placesLeft: 21 };
const copy = holidayCopy(holiday.trialDays, holiday.endsAt);
const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/’/g, "’");
const trialHref = TRIAL_SIGNUP_PATH.replace(/&/g, "&amp;");

describe("holiday offer words", () => {
  it("are the billing rule's terms", () => {
    expect(TRIAL_SIGNUP_PATH).toBe(OPERATE_SIGNUP_PATH);
    expect(holidayLastDay()).toBe("January 31, 2027");
    expect(copy.cta).toBe("Start your 7-day free trial");
    expect(copy.body).toMatch(/\$199\/month for your first 12 months, then \$349\/month, for the first 25 companies/);
    expect(copy.points.join(" ")).toMatch(/\$1\.00 hold/);
    expect(copy.points.join(" ")).toMatch(/\$199\/month from day 8/);
    expect(copy.placesLeft(21)).toBe("21 of 25 early-user places left");
  });
});

describe("the access page", () => {
  const withOffer = renderToStaticMarkup(<AiTeamPage holiday={holiday} />);
  const without = renderToStaticMarkup(<AiTeamPage />);

  it("shows the offer card after the customer story, with the trial and a way to talk first", () => {
    const card = withOffer.indexOf('id="holiday"');
    expect(card).toBeGreaterThan(withOffer.indexOf('id="case-study"'));
    expect(card).toBeLessThan(withOffer.indexOf(`id="${COMPARE.id}"`));
    expect(withOffer).toContain(`href="${trialHref}" data-holiday-cta="holiday-card"`);
    expect(withOffer).toContain(escaped(copy.placesLeft(21)));
    expect(withOffer).toContain(`href="#${CALENDAR_ANCHOR}" data-cta-position="holiday"`);
    expect(withOffer).toContain('data-hero="holiday"');
  });

  it("shows nothing of the offer when the server says it isn't running", () => {
    expect(without).not.toContain('id="holiday"');
    expect(without).not.toContain("data-holiday-cta");
    expect(without).not.toContain('data-hero="holiday"');
  });

  it("compares the usual software pitch with what the agents take on, naming no other product", () => {
    const section = without.slice(without.indexOf(`id="${COMPARE.id}"`), without.indexOf("</section>", without.indexOf(`id="${COMPARE.id}"`)));
    expect(section).toContain("<table");
    for (const row of COMPARE.rows) {
      expect(section).toContain(row.usual);
      expect(section).toContain(row.selestial);
    }
    expect(section).not.toMatch(/Jobber|Housecall|BookingKoala/i);
  });
});

describe("Founding Access", () => {
  const view = (fields: Partial<FoundingView> = {}): FoundingView => ({ state: "not_open", startsAt: null, endsAt: null, timezone: "America/Chicago", serverNow: Date.UTC(2026, 11, 15), joined: 0, placesLeft: null, canClaim: false, holiday: null, ...fields });
  const render = (v: FoundingView) =>
    renderToStaticMarkup(
      <FoundingStatusProvider initial={v}>
        <FoundingPage holiday={v.holiday} />
      </FoundingStatusProvider>,
    );

  it("while the holiday offer runs, leads to the trial and never says there is no trial", () => {
    const html = render(view({ holiday }));
    expect(html).not.toMatch(/no trial/i);
    expect(html).not.toContain("Founding enrollment opens soon");
    expect(html).not.toContain('id="claim"');
    expect(html).toContain('id="holiday"');
    expect(html).toContain(copy.cta);
    expect(html).toContain(`href="${trialHref}"`);
    expect(html).toContain(escaped(copy.faq.q));
    expect(html).not.toContain("What happens after enrollment closes?");
  });

  it("reads as before once the offer has ended, with talk-first on the access host's booking page", () => {
    const html = render(view());
    expect(html).toContain("Founding enrollment opens soon");
    expect(html).toContain('id="claim"');
    expect(html).not.toContain('id="holiday"');
    expect(html).toContain('href="/ai-team/book"');
  });
});
