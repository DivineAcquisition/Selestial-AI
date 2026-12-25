import { readFileSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AnnouncementBar } from "@/components/marketing/announcement-bar";
import { HeroJob } from "@/components/marketing/home-screen";
import { ANNOUNCEMENT, HERO_JOB } from "@/lib/marketing/content";

describe("the announcement bar", () => {
  const html = renderToStaticMarkup(<AnnouncementBar />);

  it("renders visible on the server, with its link, a named close button and its region label", () => {
    expect(html).toContain('aria-label="Announcement"');
    expect(html).not.toMatch(/<aside[^>]*hidden/);
    expect(html).toContain(`href="${ANNOUNCEMENT.link.href}"`);
    expect(html).toContain('data-cta-position="announcement"');
    expect(html).toContain(`aria-label="${ANNOUNCEMENT.dismiss}"`);
  });

  it("hides itself before the first paint for a visitor who closed this message", () => {
    expect(html).toContain("<script");
    expect(html).toContain(ANNOUNCEMENT.id);
    expect(html).toContain("site-announcement");
  });

  it("is on every public page, above the header", () => {
    const page = readFileSync(join(process.cwd(), "src/components/trust/public-page.tsx"), "utf8");
    expect(page.indexOf("<AnnouncementBar />")).toBeGreaterThan(-1);
    expect(page.indexOf("<AnnouncementBar />")).toBeLessThan(page.indexOf("<SiteHeader"));
  });
});

describe("the hero picture", () => {
  const html = renderToStaticMarkup(<HeroJob />);

  it("tells the evening in order on the server, ending on the result, and says it is an example", () => {
    const told = [HERO_JOB.callout.text, HERO_JOB.dispatch.text, HERO_JOB.offer.text, HERO_JOB.offer.accepted, `>${HERO_JOB.title}<`, HERO_JOB.result.text].map((words) => html.indexOf(words));
    expect(told).not.toContain(-1);
    expect(told).toEqual([...told].sort((a, b) => a - b));
    expect(html).toContain("Example with fictional records");
  });

  it("shows the finished scene when motion is reduced: every animation is inside the no-preference query", () => {
    const css = readFileSync(join(process.cwd(), "src/app/evening.css"), "utf8");
    const still = css.slice(0, css.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(still).not.toMatch(/animation|opacity: 0;/);
  });

  it("makes no choice for the visitor and has nothing to press", () => {
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Approved");
  });
});
