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

  it("states the result before the steps that led to it, on the server and without motion", () => {
    expect(html.indexOf(HERO_JOB.title)).toBeGreaterThan(-1);
    for (const step of HERO_JOB.steps) expect(html.indexOf(step.text), step.id).toBeGreaterThan(html.indexOf(HERO_JOB.title));
    expect(html).toContain(HERO_JOB.visit);
    expect(html).toContain("Example with fictional records");
    expect(html).not.toMatch(/animate-|transition/);
  });

  it("makes no choice for the visitor and has nothing to press", () => {
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Approved");
  });
});
