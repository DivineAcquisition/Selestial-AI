import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BookCallLine, EarlyAccessLink, FOOTER_COLUMNS } from "@/components/marketing/chrome";
import { isDocsPath } from "@/lib/hosts";
import { SITE_NAV } from "./nav";
import { BOOK_CALL_PATH, FINAL_CTA, HERO, HOME_SECTIONS, PRIMARY_CTA, SIGNUP_PATH, TRIAL_SIGNUP_PATH } from "./content";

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
  if (href === TRIAL_SIGNUP_PATH) return routeExists(SIGNUP_PATH);
  if (href.startsWith("mailto:")) return /^mailto:[^@\s]+@selestial\.io$/.test(href);
  if (href.startsWith("/#")) return HOME_IDS.has(href.slice(2));
  if (isDocsPath(href)) return routeExists(href);
  return routeExists(href);
}

const navLinks = [...SITE_NAV.menus.flatMap((menu) => [...menu.columns.flatMap((column) => column.items.map((item) => item.href)), ...(menu.footer ? [menu.footer.href] : [])]), SITE_NAV.pricing.href, SITE_NAV.signIn.href, SITE_NAV.cta.href];
const footerLinks = FOOTER_COLUMNS.flatMap((column) => column.links.map((link) => link.href));

describe("navigation and footer links", () => {
  it("have the menus the brief names, in order", () => {
    // The Owner kept Integrations as its own menu (Dec 19, 2026).
    expect(SITE_NAV.menus.map((menu) => menu.label)).toEqual(["How it works", "AI team", "Integrations", "Resources"]);
    expect(SITE_NAV.pricing.label).toBe("Pricing");
    const hrefs = (id: string) => SITE_NAV.menus.find((menu) => menu.id === id)!.columns.flatMap((column) => column.items.map((item) => item.href));
    for (const href of [`/#${HOME_SECTIONS.demo}`, `/#${HOME_SECTIONS.control}`, `/#${HOME_SECTIONS.results}`, `/#${HOME_SECTIONS.platform}`]) expect(hrefs("platform")).toContain(href);
    for (const href of ["/integrations", `/#${HOME_SECTIONS.connections}`, `/#${HOME_SECTIONS.setup}`]) expect(hrefs("integrations")).toContain(href);
    expect(SITE_NAV.menus.find((menu) => menu.id === "agents")!.columns.map((column) => column.title)).toEqual(["Growth", "Operations", "Team"]);
    const resources = SITE_NAV.menus.find((menu) => menu.id === "resources")!.columns.flatMap((column) => column.items.map((item) => item.label));
    for (const label of ["Using Selestial", "Walkthroughs", "Developers", "What’s new", "Help"]) expect(resources).toContain(label);
  });

  it("all go to a page, a home section or a docs page that exists", () => {
    for (const href of [...navLinks, ...footerLinks]) expect(resolves(href), href).toBe(true);
    // The check itself can fail.
    for (const href of ["/no-such-page", "/#no-such-section", "/agents/nobody/else"]) expect(resolves(href), href).toBe(false);
  });

  it("keep the footer to the links the Owner chose, with the demo film in place of the interactive demo (Dec 26, 2026)", () => {
    const product = FOOTER_COLUMNS.find((column) => column.id === "product")!.links;
    expect(product.map((link) => link.label)).toEqual(["Watch Demo", "Integrations", "Compare", "Getting set up", "Pricing", "Book a call"]);
    expect(product.filter((link) => link.film).map((link) => link.label)).toEqual(["Watch Demo"]);
  });

  it("send docs pages to the docs host's paths, not a guessed URL", () => {
    const docs = [...navLinks, ...footerLinks].filter((href) => isDocsPath(href));
    expect(docs).toEqual(expect.arrayContaining(["/using-selestial", "/walkthroughs", "/developers", "/using-selestial/get-help"]));
    // What's new is the weekly updates page, which has a host of its own.
    expect(navLinks).toContain("/updates");
    expect(footerLinks).toContain("/updates");
  });

  it("put the nav and mobile calls to action on the free trial, with a call one menu away", () => {
    expect(SITE_NAV.cta.href).toBe(TRIAL_SIGNUP_PATH);
    expect([...navLinks, ...footerLinks]).toContain(BOOK_CALL_PATH);
    expect(SITE_NAV.cta.label).toBe(PRIMARY_CTA.short);
    const nav = readFileSync(join(process.cwd(), "src/components/marketing/site-nav.tsx"), "utf8");
    expect(nav).toContain('data-cta-position="nav"');
    expect(nav).not.toMatch(/four working agents|\$\d/);
  });
});

describe("calls to action", () => {
  it("go to the free trial's sign-up with their position marked, in the shared button shape", () => {
    const html = renderToStaticMarkup(<EarlyAccessLink position="hero">{HERO.primaryCta}</EarlyAccessLink>);
    expect(html).toContain(`href="${TRIAL_SIGNUP_PATH}"`);
    expect(html).toContain('data-cta-position="hero"');
    expect(html).toContain("h-12!");
    expect(html).toContain("rounded-lg!");
    expect(html).toContain(">Start free trial<");
    expect(renderToStaticMarkup(<BookCallLine position="hero-call" />)).toContain(`href="${BOOK_CALL_PATH}"`);
  });

  it("name the audience and tell the free trial apart from the demo film", () => {
    expect(HERO.pill).toBe("The first agentic AI platform for cleaning companies");
    expect(HERO.headline).toEqual(["Grow your cleaning company.", "Your AI team runs the office."]);
    expect(HERO.supporting).toBe("Selestial is AI office software for cleaning companies. It helps teams respond to leads, hire cleaners and cover last-minute schedule changes.");
    expect(HERO.control).toBe("You set the prices and decide what needs your approval.");
    expect(HERO.primaryCta).toBe("Start free trial");
    expect(HERO.primaryNote).toBe("7 days free on Launch or Operate. Card required.");
    expect(HERO.secondaryCta).toBe("Watch Demo");
    expect(FINAL_CTA.cta).toBe(PRIMARY_CTA.short);
    expect(FINAL_CTA.headline).toBe("What’s the first thing you’d hand off?");
  });

  it("keep every legacy homepage address on the page", () => {
    const landing = readFileSync(join(process.cwd(), "src/components/marketing/landing.tsx"), "utf8");
    for (const legacy of ["problem", "philosophy", "how-agents-work"]) expect(landing, legacy).toContain(`<LegacyAnchor id="${legacy}" />`);
    for (const key of ["DEMO.id", "CONTROL.id", "TEAM.id", "COORDINATION.id", "WEEKLY.id", "PLATFORM.id", "SETUP.id", "INTEGRATIONS.id", "PRICING.id", "FAQ.id", "FINAL_CTA.id"]) expect(landing, key).toMatch(new RegExp(`id=\\{${key.replace(".", "\\.")}\\}`));
    expect(Object.values(HOME_SECTIONS)).toEqual(expect.arrayContaining(["see-it-work", "agents", "how-it-works", "control", "platform", "connections", "setup", "pricing", "faq", "early-access"]));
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
