/**
 * The access root (/ai-team) and its customer story: the hero keeps the owner's order (qualifier, headline, VSL,
 * subhead, CTA, supporting line, proof strip), every booking button targets the calendar straight after the hero,
 * and the case study shows only while approved and says "using Selestial" only when Selestial is the attribution.
 */
import { existsSync, writeFileSync } from "node:fs";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { WelcomeVideo } from "@/components/media/welcome-video";
import { BOOKING_ANCHOR, CALENDAR_ANCHOR, CASE_STUDY, caseStudyHeadline, CONTROL, HERO, MOVING, QUALIFIERS, WALKTHROUGH, type CaseStudy } from "@/lib/campaign/ai-team";
import { DEMO_VIDEO_720_URL } from "@/lib/demo/tracked-video";
import { AI_TEAM_VSL } from "@/lib/demo/video";

import { CaseStudySection } from "./case-study";
import { AiTeamPage } from "./page";

const html = renderToStaticMarkup(<AiTeamPage />);
// With VISUAL_OUT set, the page is also written there as HTML, to be looked at with the built styles.
if (process.env.VISUAL_OUT) {
  writeFileSync(`${process.env.VISUAL_OUT}/ai-team.html`, html);
  // The testimonial player as it mounts once near the screen, to check its 9:16 box.
  writeFileSync(`${process.env.VISUAL_OUT}/case-study-player.fragment`, renderToStaticMarkup(<WelcomeVideo source={CASE_STUDY.video} fallback={null} />));
}
const hero = html.slice(html.indexOf('id="hero"'), html.indexOf("</section>", html.indexOf('id="hero"')));
const afterHero = html.slice(html.indexOf("</section>", html.indexOf('id="hero"')) + "</section>".length);

describe("access hero", () => {
  it("shows the qualifier, headline, VSL, subhead, CTA, supporting line and proof strip in that order", () => {
    const marks = ['data-hero="qualifier"', "<h1", 'data-hero="vsl"', 'data-hero="subhead"', 'data-cta-position="hero"', 'data-hero="supporting"', 'data-hero="proof"'];
    const at = marks.map((mark) => hero.indexOf(mark));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The VSL is the very next thing after the headline.
    expect(hero.slice(hero.indexOf("</h1>"), hero.indexOf('data-hero="vsl"'))).not.toMatch(/<p|<a /);
  });

  it("uses the configured copy", () => {
    // The positioning headline, its end in violet as on the Recruiter page.
    expect(HERO.headline.endsWith(HERO.highlight)).toBe(true);
    expect(hero).toContain(HERO.headline.slice(0, -HERO.highlight.length));
    expect(hero).toContain(`<span class="text-[#6838ef]">${HERO.highlight}</span>`);
    expect(hero).toContain(HERO.qualifier);
    expect(HERO.qualifier).toBe(QUALIFIERS.team);
    expect(hero).toContain("Map Out My AI Team");
  });

  it("points every booking button at the calendar, in the booking section straight after the hero", () => {
    const hrefs = [...html.matchAll(/<a href="([^"]*)"[^>]*data-cta-position="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(2);
    expect(new Set(hrefs)).toEqual(new Set([`#${CALENDAR_ANCHOR}`]));
    expect(afterHero.startsWith(`<section id="${BOOKING_ANCHOR}"`)).toBe(true);
    expect(afterHero.slice(0, afterHero.indexOf("</section>"))).toContain('data-calendar-provider="cal"');
    expect(afterHero.slice(0, afterHero.indexOf("</section>"))).toContain(`id="${CALENDAR_ANCHOR}"`);
    for (const id of [BOOKING_ANCHOR, CALENDAR_ANCHOR]) expect(html.split(`id="${id}"`)).toHaveLength(2);
  });

  it("closes the page with one more booking button, after the questions", () => {
    const final = html.indexOf('data-cta-position="final"');
    expect(final).toBeGreaterThan(html.indexOf('id="questions"'));
    expect(html.indexOf('data-cta-position="final"', final + 1)).toBe(-1);
  });

  it("never names a setup time in days", () => {
    expect(html).not.toMatch(/\b\d+\s*(?:business\s+)?days? (?:to set up|setup|to go live)/i);
    expect(html).toContain("agreed with you on the call");
  });
});

describe("the two videos", () => {
  it("puts the demo film, with its thumbnail and captions, in the hero and the longer video once, further down", () => {
    if (AI_TEAM_VSL.kind !== "file") throw new Error("The demo film is a file");
    const { src, poster, captions } = AI_TEAM_VSL;
    expect(src).toBe(DEMO_VIDEO_720_URL);
    expect(captions).toHaveLength(1);
    expect(hero).toContain(`poster="${poster}"`);
    for (const file of [poster, captions?.[0].src]) expect(existsSync(`public${file}`)).toBe(true);
    for (const file of [src, captions?.[0].src]) expect(hero).toContain(`src="${file}"`);
    expect(hero).not.toContain("5lrpfxz8cn");
    expect(html.indexOf(`id="${WALKTHROUGH.id}"`)).toBeGreaterThan(html.indexOf(`id="${MOVING.id}"`));
    expect(html.indexOf(`id="${WALKTHROUGH.id}"`)).toBeLessThan(html.indexOf(`id="${CONTROL.id}"`));
  });
});

describe("case study", () => {
  const text = (study: CaseStudy) => renderToStaticMarkup(<CaseStudySection study={study} />);

  it("renders nothing while unapproved", () => {
    expect(text({ ...CASE_STUDY, approved: false })).toBe("");
  });

  it("shows the approved story straight after the calendar, with only the confirmed figures", () => {
    expect(CASE_STUDY.approved).toBe(true);
    const story = text(CASE_STUDY);
    expect(story).toContain("Will Cole");
    expect(story).toContain("Mean Cleaning &amp; Restoration");
    expect(story).toContain("Early Selestial user");
    expect(story).toContain("$16K");
    expect(story).toContain("42 days");
    expect(story).toMatch(/results vary/i);
    expect(story).toMatch(/not typical or guaranteed/i);
    const afterBooking = afterHero.slice(afterHero.indexOf("</section>") + "</section>".length);
    expect(afterBooking.startsWith('<section id="case-study"')).toBe(true);
  });

  it("never shows the unconfirmed figures anywhere on the page", () => {
    for (const unconfirmed of [/91[\s-]*days?/i, /21 new bookings/i, /\b41\s*%/, /football/i, /Will Coles/]) expect(html).not.toMatch(unconfirmed);
  });

  it("says 'using Selestial' only when Selestial is the attribution", () => {
    expect(caseStudyHeadline(CASE_STUDY)).toBe("Will Cole’s cleaning business generated $16K in new MRR in 42 days using Selestial.");
    expect(text(CASE_STUDY)).toMatch(/using Selestial/);
    const partner = text({ ...CASE_STUDY, attribution: "growth-partner" });
    expect(partner).not.toMatch(/using Selestial/i);
    expect(partner).not.toBe("");
  });

  it("keeps the testimonial at its own 9:16 shape", () => {
    expect(CASE_STUDY.video).toMatchObject({ kind: "wistia", mediaId: "6p65esjllh", portrait: true });
  });
});
