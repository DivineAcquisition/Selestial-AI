/**
 * The offer card says what a company gets: each agent the plan includes, with what it does, the early-user bonus
 * agent and the workspace, from the billing catalog. The public sites' headlines start every word with a capital.
 */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { AGENT_CATALOG, agentReleased, EARLY_BONUS_AGENTS } from "../../../convex/lib/billing/catalog";
import { AGENT_PROFILES } from "../../../convex/lib/departments";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { HolidayOffer } = await import("./offer");
const { AiTeamPage } = await import("@/components/campaign/page");
const { HERO, FAQ } = await import("@/lib/campaign/ai-team");

const holiday = { trialDays: 7, endsAt: Date.UTC(2027, 1, 1, 6), placesLeft: 21 };
const included = (Object.keys(AGENT_CATALOG) as (keyof typeof AGENT_CATALOG)[]).filter((id) => agentReleased(id) && AGENT_CATALOG[id].plans.includes("operate"));
const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");

describe("what the holiday offer gives", () => {
  const html = renderToStaticMarkup(<HolidayOffer holiday={holiday} signupHref="/signup" page="site" talk={null} />);

  it("shows every agent the plan includes, and no separate bonus while the plan includes every bonus agent", () => {
    expect(included.length).toBeGreaterThan(4);
    expect(html).toContain("What you get");
    for (const id of included) {
      expect(html, id).toContain(`data-agent-avatar="${id}"`);
      expect(html, id).toContain(escaped(AGENT_PROFILES[id].name));
    }
    // Quality, the early-user bonus, is part of Operate since December 19, 2026: shown with the plan's agents, not as a bonus.
    for (const id of EARLY_BONUS_AGENTS) expect(html).toContain(`data-agent-avatar="${id}"`);
    expect(html).not.toContain("Early-user bonus");
    expect(html).toContain("Also included");
    expect(html).toContain("A monthly allowance of Selestial Credits for AI work");
  });

  it("names the same agents on the access page", () => {
    const proof = HERO.proof.find((item) => item.icon === "team")!;
    for (const id of included) expect(proof.body).toContain(AGENT_PROFILES[id].name);
    expect(proof.title).not.toMatch(/^Five /);
    const price = FAQ.items.map((item) => item.a).find((answer) => answer.startsWith("The Operate plan is"))!;
    for (const id of included) expect(price).toContain(AGENT_PROFILES[id].name);
  });
});

describe("public site headlines", () => {
  it("start every word with a capital on the main site, the access pages and Founding Access", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.site-headlines :is\(h1, h2\),\s*\.site-headlines \[data-headline\] \{\s*text-transform: capitalize;/);
    expect(renderToStaticMarkup(<AiTeamPage />)).toContain("site-headlines");
    for (const file of ["src/components/trust/public-page.tsx", "src/components/campaign/book-page.tsx", "src/components/founding/page.tsx", "src/components/recruiter-offer/page.tsx"]) {
      expect(readFileSync(file, "utf8"), file).toContain("site-headlines");
    }
  });
});
