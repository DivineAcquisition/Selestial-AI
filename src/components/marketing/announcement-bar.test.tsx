import { readFileSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AnnouncementBar } from "@/components/marketing/announcement-bar";
import { HomeScreen } from "@/components/marketing/home-screen";
import { ANNOUNCEMENT, HOME_SCREEN } from "@/lib/marketing/content";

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
  const html = renderToStaticMarkup(<HomeScreen />);

  it("is drawn waiting for the owner on the server, so it reads without JavaScript", () => {
    expect(html).toContain("Needs you");
    expect(html).not.toContain(`>${HOME_SCREEN.approved.label}<`);
    expect(html).toContain("Example with fictional records");
  });

  it("keeps the approved words hidden from screen readers until they apply", () => {
    expect(html).toMatch(new RegExp(`aria-hidden="true"[^>]*>${HOME_SCREEN.approved.detail}`));
  });
});
