import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EarlyAccessLink, FOOTER_COLUMNS } from "@/components/marketing/chrome";
import { isDocsPath } from "@/lib/hosts";
import { SITE_NAV } from "./nav";
import { BOOK_CALL_PATH, FINAL_CTA, HERO, HOME_SECTIONS, PRIMARY_CTA } from "./content";

const APP = join(process.cwd(), "src", "app");
const HOME_IDS = new Set<string>([...Object.values(HOME_SECTIONS), "problem", "philosophy"]);

/** Whether a path has a page under src/app, looking through route groups, dynamic and optional catch-all segments. */
function routeExists(path: string, dir = APP): boolean {
  const [head, ...rest] = path.split("/").filter(Boolean);
  const entries = readdirSync(dir).filter((name) => statSync(join(dir, name)).isDirectory());
  const hasPage = (at: string) => ["page.tsx", "page.ts", "route.ts"].some((file) => existsSync(join(at, file)));
  if (entries.some((name) => name.startsWith("[[...") && hasPage(join(dir, name)))) return true;
  if (head === undefined) return hasPage(dir) || entries.some((name) => name.startsWith("(") && routeExists("", join(dir, name)));
  if (entries.includes(head) && routeExists(rest.join("/"), join(dir, head))) return true;
  for (const name of entries) {
    if (name.startsWith("(") && routeExists(path, join(dir, name))) return true;
    if (name.startsWith("[") && !name.startsWith("[[") && routeExists(rest.join("/"), join(dir, name))) return true;
  }
  return false;
}

function resolves(href: string): boolean {
  if (href === "cookies") return true; // the Cookie preferences dialog
  if (href.startsWith("mailto:")) return /^mailto:[^@\s]+@selestial\.io$/.test(href);
  if (href.startsWith("/#")) return HOME_IDS.has(href.slice(2));
  if (isDocsPath(href)) return routeExists(href);
  return routeExists(href);
}

const navLinks = [...SITE_NAV.menus.flatMap((menu) => [...menu.columns.flatMap((column) => column.items.map((item) => item.href)), ...(menu.footer ? [menu.footer.href] : [])]), SITE_NAV.pricing.href, SITE_NAV.signIn.href, SITE_NAV.cta.href];
const footerLinks = FOOTER_COLUMNS.flatMap((column) => column.links.map((link) => link.href));

describe("navigation and footer links", () => {
  it("have the menus the brief names, in order", () => {
    expect(SITE_NAV.menus.map((menu) => menu.label)).toEqual(["Agents", "Platform", "Integrations", "Resources"]);
    expect(SITE_NAV.menus.find((menu) => menu.id === "agents")!.columns.map((column) => column.title)).toEqual(["Growth", "Operations", "Team"]);
    const resources = SITE_NAV.menus.find((menu) => menu.id === "resources")!.columns.flatMap((column) => column.items.map((item) => item.label));
    for (const label of ["Using Selestial", "Walkthroughs", "Developers", "What’s new", "Help"]) expect(resources).toContain(label);
  });

  it("all go to a page, a home section or a docs page that exists", () => {
    for (const href of [...navLinks, ...footerLinks]) expect(resolves(href), href).toBe(true);
    // The check itself can fail.
    for (const href of ["/no-such-page", "/#no-such-section", "/agents/nobody/else"]) expect(resolves(href), href).toBe(false);
  });

  it("send docs pages to the docs host's paths, not a guessed URL", () => {
    const docs = [...navLinks, ...footerLinks].filter((href) => isDocsPath(href));
    expect(docs).toEqual(expect.arrayContaining(["/using-selestial", "/walkthroughs", "/developers", "/changelog", "/using-selestial/get-help"]));
  });

  it("put the nav and mobile calls to action on the booked-call route", () => {
    expect(SITE_NAV.cta.href).toBe(BOOK_CALL_PATH);
    expect(SITE_NAV.cta.label).toBe(PRIMARY_CTA.short);
    const nav = readFileSync(join(process.cwd(), "src/components/marketing/site-nav.tsx"), "utf8");
    expect(nav).toContain('data-cta-position="nav"');
    expect(nav).not.toMatch(/four working agents|\$\d/);
  });
});

describe("calls to action", () => {
  it("go to the booked-call route with their position marked, in the preserved button shape", () => {
    const html = renderToStaticMarkup(<EarlyAccessLink position="hero">{HERO.primaryCta}</EarlyAccessLink>);
    expect(html).toContain(`href="${BOOK_CALL_PATH}"`);
    expect(html).toContain('data-cta-position="hero"');
    expect(html).toContain("h-12!");
    expect(html).toContain("rounded-[8px]!");
    expect(html).toContain(">Find the right setup<");
  });

  it("use the brief's hero words, with the note under the primary button", () => {
    expect(HERO.headline).toBe("Run your cleaning business without carrying every role yourself.");
    expect(HERO.primaryCta).toBe("Find the right setup");
    expect(HERO.primaryNote).toBe("Book a call with our team.");
    expect(HERO.secondaryCta).toBe("Watch the agents work");
    expect(FINAL_CTA.cta).toBe(PRIMARY_CTA.label);
  });

  it("mark each homepage call to action once, and fire no conversion on click", () => {
    const landing = readFileSync(join(process.cwd(), "src/components/marketing/landing.tsx"), "utf8");
    for (const position of ["hero", "hero-demo", "final"]) expect(landing.match(new RegExp(`position(?:=|: )"${position}"|data-cta-position="${position}"`, "g")), position).toHaveLength(1);
    expect(landing).toContain(`href={\`#\${DEMO.id}\`}`);
    for (const file of ["landing.tsx", "chrome.tsx", "site-nav.tsx", "sections.tsx"]) {
      const source = readFileSync(join(process.cwd(), "src/components/marketing", file), "utf8");
      expect(source, file).not.toMatch(/trackConfirmedBooking|fbq\(|gtag\(|trackCampaign/);
    }
  });
});
