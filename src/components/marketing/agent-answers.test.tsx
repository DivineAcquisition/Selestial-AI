/**
 * The Dispatch and Recruiter pages as answers to what owners search for: their headings and titles, both endings of a
 * call-out in the HTML itself, and every default they state checked against the code that decides it. And one set of plan
 * facts across every page that names a plan.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { POLICY_DEFAULTS, POLICY_LIMITS } from "../../../convex/lib/dispatch/policy";
import { AGENT_CATALOG, PUBLIC_MONTHLY_CENTS } from "../../../convex/lib/billing/publicCatalog";
import { releaseDefaults, pagePath } from "../../../convex/lib/docs/catalog";
import { agentsOn, plansWith, PLAN_PRICES } from "../../../convex/lib/docs/plans";
import { ACTIONS, initialLevel } from "../../../convex/lib/permissionCatalog";
import { recruiterSettings } from "../../../convex/lib/recruiter/settings";
import { SEED_PUBLIC_SNAPSHOT } from "../../../convex/lib/trust/seed";
import { hostMap } from "@/lib/hosts";
import * as campaign from "@/lib/campaign/ai-team";
import { ANSWERS } from "@/lib/marketing/agent-answers";
import { AGENT_PAGE_IDS, AGENT_PAGES, agentHeading, agentPagePath, agentSearchTitle } from "@/lib/marketing/agent-pages";
import { DEFAULT_SALE, availabilityOf, includesLine, pricesLine, trialLine } from "@/lib/marketing/catalog";
import { COMPARE_IDS, COMPETITORS } from "@/lib/marketing/compare";
import * as content from "@/lib/marketing/content";
import { saleOf } from "@/lib/pricing/sale";
import { pricingView } from "@/lib/pricing/view";
import { PERMISSIONS } from "@/lib/recruiter-offer/content";
import { RESOURCES } from "@/lib/resources/content";
import { robotsAllows, robotsFor } from "@/lib/seo/crawlers";
import { siteLlmsTxt } from "@/lib/seo/llms";
import { canonicalUrls, PUBLIC_PAGES } from "@/lib/seo/public-pages";
import { agentPageGraph } from "@/lib/seo/structured-data";

import { AgentPageView, AgentsIndex } from "./agent-page";
import { CompareDetailView } from "./compare-page";
import { TeamRows } from "./team";

vi.mock("server-only", () => ({}));

const LAUNCHED = {
  billingConnected: true,
  operateTrialDays: 7,
  launchTrialDays: 7,
  plans: [
    { id: "essentials", shown: true, cta: "checkout", monthlyCents: PUBLIC_MONTHLY_CENTS.essentials },
    { id: "operate", shown: true, cta: "checkout", monthlyCents: PUBLIC_MONTHLY_CENTS.operate },
    { id: "expand", shown: true, cta: "waitlist", monthlyCents: null },
    { id: "enterprise", shown: true, cta: "waitlist", monthlyCents: null },
  ],
} as unknown as Parameters<typeof pricingView>[0];
const launched = saleOf(pricingView(LAUNCHED, null));

const ENV = { NEXT_PUBLIC_SITE_ORIGIN: "https://www.example.test", DOCS_ORIGIN: "https://docs.example.test", VERCEL_ENV: "production" };
/** What a reader without JavaScript gets: the page's own words. */
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const page = (id: "dispatch" | "recruiter") => renderToStaticMarkup(<AgentPageView agent={AGENT_PAGES[id]} sale={launched} />);
const action = (key: string) => ACTIONS.find((row) => row.key === key)!;

describe("headings and search titles", () => {
  it("Dispatch and Recruiter answer the question in their one main heading, and keep their short names everywhere else", () => {
    const expected = {
      dispatch: ["Find a replacement when a cleaner calls out", "Cleaner call-out coverage and dispatch software"],
      recruiter: ["Screen cleaner applicants and schedule interviews", "Cleaner hiring and onboarding software"],
    } as const;
    for (const id of ["dispatch", "recruiter"] as const) {
      const [heading, title] = expected[id];
      const html = page(id);
      expect([...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((match) => words(match[1]).trim())).toEqual([heading]);
      expect(agentSearchTitle(AGENT_PAGES[id])).toBe(title);
      expect(AGENT_PAGES[id].name).toBe(id === "dispatch" ? "Dispatch" : "Recruiter");
      expect(words(html)).toContain(`Agents / ${AGENT_PAGES[id].name}`);
      // The index card still uses the short name.
      expect(renderToStaticMarkup(<AgentsIndex sale={launched} />)).toContain(`>${AGENT_PAGES[id].name}<`);
    }
  });

  it("never repeats the site's name in a title, and says when an agent isn't released", () => {
    const titles = AGENT_PAGE_IDS.map((id) => agentSearchTitle(AGENT_PAGES[id]));
    expect(new Set(titles).size).toBe(titles.length);
    for (const title of titles) expect(title).not.toMatch(/selestial/i);
    expect(agentSearchTitle(AGENT_PAGES.sales)).toBe("Sales · AI agent for cleaning companies");
    const soon = { ...AGENT_PAGES.dispatch, status: "coming_soon" as const };
    expect(agentSearchTitle(soon)).toBe("Cleaner call-out coverage and dispatch software (coming soon)");
    expect(agentSearchTitle({ ...AGENT_PAGES.sales, status: "coming_soon" })).toBe("Sales (coming soon) · AI agent for cleaning companies");
    expect(agentHeading(AGENT_PAGES.sales)).toBe("Sales");
  });

  it("writes every description to be shown whole", () => {
    for (const id of AGENT_PAGE_IDS) {
      const { description } = AGENT_PAGES[id].search;
      expect(description.length, `${id}: ${description.length}`).toBeGreaterThan(80);
      expect(description.length, `${id}: ${description.length}`).toBeLessThanOrEqual(160);
    }
    expect(content.SITE_DESCRIPTION.length).toBeLessThanOrEqual(160);
  });

  it("publishes each page's metadata at its own sitemap address", async () => {
    const { generateMetadata } = await import("@/app/agents/[agent]/page");
    const listed = canonicalUrls(ENV, "https://fallback.example.test");
    for (const id of AGENT_PAGE_IDS) {
      const metadata = await generateMetadata({ params: Promise.resolve({ agent: id }) });
      expect(metadata.alternates?.canonical).toBe(agentPagePath(id));
      expect(metadata.title).toBe(agentSearchTitle(AGENT_PAGES[id]));
      // The whole share card, picture included: a page's own Open Graph words replace the layout's card.
      expect(metadata.openGraph).toMatchObject({ title: metadata.title, description: metadata.description, url: agentPagePath(id), siteName: "Selestial", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] });
      expect(metadata.twitter).toMatchObject({ card: "summary_large_image", title: metadata.title });
      expect(listed).toContain(`https://www.example.test${agentPagePath(id)}`);
      expect(metadata.robots).toBeUndefined();
    }
  });

  it("marks up only the heading and introduction the page shows", () => {
    for (const id of ["dispatch", "recruiter"] as const) {
      const [web, crumbs] = agentPageGraph(AGENT_PAGES[id], "https://www.example.test");
      const text = words(page(id));
      expect(web.name).toBe(agentHeading(AGENT_PAGES[id]));
      expect(text).toContain(String(web.name));
      expect(text).toContain(String(web.description));
      expect((crumbs.itemListElement as { name: string }[]).map((item) => item.name)).toEqual(["Agents", AGENT_PAGES[id].name]);
    }
  });
});

describe("a call-out, told to both endings", () => {
  const { example } = ANSWERS.dispatch!;
  const text = words(page("dispatch"));

  it("puts every step of both endings in the HTML, labelled as an example", () => {
    expect(example!.endings.map((ending) => ending.id)).toEqual(["accepted", "uncovered"]);
    for (const step of [...example!.start, ...example!.endings.flatMap((ending) => ending.steps)]) expect(text).toContain(step.text);
    expect(text).toContain(example!.label);
    expect(example!.label).toMatch(/example/i);
  });

  it("says what is true when nobody accepts: it comes back to a person, uncovered, and no replacement was promised", () => {
    const uncovered = example!.endings[1].steps.map((step) => step.text).join(" ");
    expect(uncovered).toMatch(/comes back to you for a decision/);
    expect(uncovered).toMatch(/with no cleaner/);
    expect(text).toMatch(/can’t promise a replacement/);
    expect(text).not.toMatch(/guarantee|always covered|never miss|automatically (tell|notif)/i);
    expect(text).toMatch(/Dispatch doesn’t message them about a new cleaner or an open visit/);
  });

  it("states the product's own defaults", () => {
    expect(POLICY_DEFAULTS.backupOfferWindowMinutes).toBe(20);
    expect(POLICY_LIMITS.backupOfferWindowMinutes).toMatchObject({ min: 5, max: 240 });
    expect(text).toMatch(/20 minutes for cover to start with\. You can set 5 minutes to 4 hours/);
    expect(POLICY_DEFAULTS).toMatchObject({ ranking: "familiar", broadcastEnabled: false });
    // Cover offers and a texted call-out wait for a person until the owner changes it.
    for (const key of ["dispatch.run_backup_coverage", "dispatch.send_replacement_offer", "dispatch.act_on_cleaner_reply"]) expect(initialLevel(action(key)), key).toBe("propose");
    expect(text).toMatch(/Cover offers start on Ask me first/);
  });
});

describe("hiring, step by step", () => {
  const text = words(page("recruiter"));

  it("covers intake, requirements, missing answers, the interview, the offer and readiness", () => {
    for (const step of ANSWERS.recruiter!.path!) expect(text).toContain(step.body);
    const defaults = recruiterSettings({ name: "Example" } as never);
    expect(defaults).toMatchObject({ followUpHours: [48, 120], maxFollowUps: 2, interviewReminderHours: 24 });
    expect(text).toMatch(/two reminders to start with, two and five days after the link/);
    expect(text).toMatch(/A reminder goes out the day before/);
  });

  it("keeps the decisions with people and claims nothing the product doesn't do", () => {
    expect(action("recruiter.send_offer").ceiling).toBe("propose");
    for (const key of ["recruiter.follow_up", "recruiter.decline_fixed_requirement"]) expect(initialLevel(action(key)), key).toBe("propose");
    expect(text).toMatch(/doesn’t post jobs or connect to job boards/);
    expect(text).toMatch(/Find applicants for you, check ID or work eligibility, or run background checks/);
    expect(text).toMatch(/Being hired isn’t enough by itself/);
    expect(text).not.toMatch(/Indeed|ZipRecruiter|guarantee|hires? faster|\d+%/i);
  });
});

describe("links between the pages", () => {
  const paths = new Set(PUBLIC_PAGES.map((entry) => entry.path));
  const guides = new Set(releaseDefaults(Date.now()).map(pagePath));

  it("lead only to public pages and published guides, and the two agents link each other", () => {
    for (const id of ["dispatch", "recruiter"] as const) {
      const html = page(id);
      for (const link of ANSWERS[id]!.links) {
        expect(html).toContain(`href="${link.href}"`);
        expect(link.href.startsWith("/using-selestial/") ? guides.has(link.href) : paths.has(link.href), link.href).toBe(true);
      }
      expect(html).toContain(`href="${agentPagePath(ANSWERS[id]!.together.agent)}"`);
      expect(html).toContain("Start free trial");
    }
    expect(RESOURCES["cleaner-call-out-plan"].agent).toBe("dispatch");
    expect(RESOURCES["cleaner-interview-questions"].agent).toBe("recruiter");
  });

  it("keeps the staff record of AI recommendations out of every crawler's reach", () => {
    expect(PUBLIC_PAGES.some((entry) => entry.path.startsWith("/sales"))).toBe(false);
    for (const token of ["Googlebot", "OAI-SearchBot", "PerplexityBot", "GPTBot"]) expect(robotsAllows(robotsFor({ host: "www.example.test", env: ENV }), token, "/sales/search"), token).toBe(false);
    expect(siteLlmsTxt(hostMap(ENV), "https://fallback.example.test", launched)).not.toMatch(/\/sales\/|AI recommendations/);
  });
});

describe("one set of plan facts", () => {
  it("takes the plans on sale from the pricing page's own view", () => {
    expect(launched.map(({ id, name, price, trialDays }) => ({ id, name, price, trialDays }))).toEqual([
      { id: "essentials", name: "Launch", price: "$149", trialDays: 7 },
      { id: "operate", name: "Operate", price: "$349", trialDays: 7 },
    ]);
    // Waitlisted plans are never on sale, and without the backend only the code default is.
    expect(saleOf(pricingView(null, null)).map((plan) => plan.id)).toEqual(DEFAULT_SALE.map((plan) => plan.id));
    expect(trialLine(launched)).toBe("New companies can try Launch or Operate free for 7 days. A card is required.");
    expect(trialLine(DEFAULT_SALE)).toBeNull();
  });

  it("names the same plans for an agent on its page, the index, the homepage and llms.txt", () => {
    const llms = siteLlmsTxt(hostMap(ENV), "https://fallback.example.test", launched);
    const index = renderToStaticMarkup(<AgentsIndex sale={launched} />);
    const team = renderToStaticMarkup(<TeamRows sale={launched} />);
    for (const id of AGENT_PAGE_IDS) {
      const label = AGENT_CATALOG[id].plans.includes("essentials") ? "Included in Launch and Operate" : "Included in Operate";
      expect(availabilityOf(id, launched).label, id).toBe(label);
      expect(renderToStaticMarkup(<AgentPageView agent={AGENT_PAGES[id]} sale={launched} />), id).toContain(label);
      expect(llms.split("\n").find((line) => line.startsWith(`- [${AGENT_PAGES[id].name}](`)), id).toContain(`Status: Available. ${label}.`);
      const row = team.slice(team.indexOf(`data-team-agent="${id}"`));
      expect(row.slice(0, row.indexOf("</h3>")), id).toContain(label);
    }
    expect(index).toContain(includesLine(launched));
    expect(includesLine(launched)).toBe("Launch includes Sales, Dispatch and Recruiter. Operate includes Marketing, Prospector, Sales, Retention, Dispatch, Quality, Care and Recruiter.");
  });

  it("states every plan's price on the comparisons and in llms.txt", () => {
    const llms = siteLlmsTxt(hostMap(ENV), "https://fallback.example.test", launched);
    for (const plan of launched) expect(llms).toContain(`- ${plan.name}: ${plan.price}/month.`);
    expect(llms).toContain(trialLine(launched)!);
    for (const id of COMPARE_IDS) expect(words(renderToStaticMarkup(<CompareDetailView c={COMPETITORS[id]} sale={launched} />)), id).toContain(pricesLine(launched));
  });

  it("labels the guides from the catalog", () => {
    const guides = releaseDefaults(Date.now());
    for (const [slug, agent] of [["dispatch-agent", "dispatch"], ["recruiter-agent", "recruiter"], ["sales-agent", "sales"], ["cleaner-links", "dispatch"], ["quality-agent", "quality"]] as const) expect(guides.find((guide) => guide.slug === slug)?.plans, slug).toBe(plansWith(agent));
    expect(plansWith("dispatch")).toBe("Launch, Operate and Expand");
    expect(agentsOn("essentials")).toBe("Sales, Recruiter and Dispatch");
    expect(PLAN_PRICES).toBe("Launch is $149 a month. Operate is $349 a month. Recruiter is $69 a month.");
    expect(JSON.stringify(guides)).toContain(PLAN_PRICES);
  });
});

describe("one set of permission names", () => {
  it("uses the product's four names on every page we write", () => {
    const names = Object.values(content.LEVEL_WORDS).map((level) => level.label);
    expect(names).toEqual(["Off", "Ask me first", "Act and notify me", "Act automatically"]);
    expect(PERMISSIONS.levels.map((level) => level.label)).toEqual(names);
    const text = JSON.stringify([content, campaign, PERMISSIONS, ANSWERS, SEED_PUBLIC_SNAPSHOT.claims]);
    expect(text).not.toMatch(/Execute and report|Act & report|\bOff, propose|or Execute\b/i);
    expect(JSON.stringify(SEED_PUBLIC_SNAPSHOT.claims)).toContain(`${names.slice(0, 3).join(", ")}, or ${names[3]}`);
  });
});
