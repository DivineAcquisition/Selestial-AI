import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FOOTER_COLUMNS } from "@/components/marketing/chrome";
import { ResourcesHub } from "@/components/resources/hub";
import { ResourcePageView } from "@/components/resources/resource-page";

import { landingSection } from "../../../convex/lib/searchVisibility/sources";
import { TEMPLATES } from "../../../convex/lib/services/templates";
import { trackingAllowedOn } from "../consent/pages";
import { hostMap, roleOfPath } from "../hosts";
import { siteLlmsTxt } from "../seo/llms";
import { PUBLIC_PAGES } from "../seo/public-pages";
import { sitemapEntries } from "../seo/sitemap";
import { jsonLd, resourceGraph, resourcesHubGraph } from "../seo/structured-data";
import { filled, MESSAGES, NO_BLANKS, planText, STEPS, TIME_LEFT } from "./call-out";
import { SITE_VISIT } from "./bid";
import { CHECKLISTS, DONE, LAST_LOOK } from "./checklists";
import { publishedResources, RESOURCE_IDS, resourcesForAgent, resourcePath, RESOURCES, RESOURCES_HUB, RESOURCES_PATH } from "./content";
import { FOLLOW_UPS, REPLIES } from "./follow-up";
import { LEAVE_OUT, QUESTIONS } from "./interview";

const ORIGIN = "https://www.selestial.io";
const all = RESOURCE_IDS.map((id) => RESOURCES[id]);
const pages = Object.fromEntries(all.map((resource) => [resource.id, renderToStaticMarkup(<ResourcePageView resource={resource} />)]));
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("the free resources", () => {
  it("puts the whole page in the server's HTML: one H1, the answer, the tool, the sources", () => {
    for (const resource of all) {
      const html = pages[resource.id];
      const text = words(html);
      expect(html.match(/<h1/g), resource.id).toHaveLength(1);
      expect(html.indexOf(resource.answer.slice(0, 40)), resource.id).toBeLessThan(html.indexOf('id="tool"'));
      for (const part of [resource.title, resource.answer, ...resource.mistakes.flatMap((row) => [row.title, row.body]), ...resource.questions.flatMap((row) => [row.q, row.a]), ...resource.sources.map((row) => row.label)]) expect(text, part).toContain(part);
      // Headings go down one level at a time.
      const levels = [...html.matchAll(/<h([1-6])/g)].map((match) => Number(match[1]));
      levels.forEach((level, index) => expect(level - (levels[index - 1] ?? 0), `${resource.id} heading ${index}`).toBeLessThanOrEqual(1));
    }
    const calculator = words(pages["house-cleaning-price-calculator"]);
    for (const part of ["$161.67 ÷ 0.80", "$202.09", "$205", "example numbers"]) expect(calculator).toContain(part);
    const lists = words(pages["cleaning-checklists"]);
    for (const list of CHECKLISTS) for (const task of list.rooms.flatMap((room) => room.tasks)) expect(lists, task.label).toContain(task.done);
    const plan = words(pages["cleaner-call-out-plan"]);
    for (const step of STEPS) expect(plan).toContain(step.body);
    for (const row of TIME_LEFT) expect(plan).toContain(row.first);
    const bid = words(pages["commercial-cleaning-bid-calculator"]);
    for (const part of ["$4,290", "5 a week × 52 weeks ÷ 12 months", "example numbers", ...SITE_VISIT.flatMap((group) => group.items)]) expect(bid, part).toContain(part);
    const interview = words(pages["cleaner-interview-questions"]);
    for (const part of [...QUESTIONS.flatMap((row) => [row.ask, row.good, row.listen]), ...LEAVE_OUT.flatMap((row) => [row.not, row.instead])]) expect(interview, part).toContain(part);
    const follow = words(pages["cleaning-quote-follow-up"]);
    for (const step of FOLLOW_UPS) expect(follow, step.title).toContain(step.title);
    for (const reply of REPLIES) expect(follow, reply.says).toContain(reply.says);
  });

  it("gives search a unique title and description, and a link from the hub, the footer and the agent's page", () => {
    const titles = [RESOURCES_HUB.metaTitle, ...all.map((resource) => resource.metaTitle)];
    const descriptions = [RESOURCES_HUB.description, ...all.map((resource) => resource.description)];
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(descriptions).size).toBe(descriptions.length);
    for (const title of titles) expect(title.length, title).toBeLessThanOrEqual(62);
    for (const description of descriptions) expect(description.length, description).toBeLessThanOrEqual(160);
    const hub = renderToStaticMarkup(<ResourcesHub />);
    for (const resource of publishedResources()) {
      expect(hub).toContain(`href="${resourcePath(resource.id)}"`);
      expect(resourcesForAgent(resource.agent).map((row) => row.id)).toContain(resource.id);
      expect(resource.related).not.toContain(resource.id);
    }
    expect(FOOTER_COLUMNS.find((column) => column.id === "resources")!.links.map((link) => link.href)).toContain(RESOURCES_PATH);
  });

  it("lists published pages, dated from a real check, and never a draft", () => {
    const entries = sitemapEntries(hostMap({}), ORIGIN, []);
    for (const resource of publishedResources()) expect(entries.find((entry) => entry.url === `${ORIGIN}${resourcePath(resource.id)}`)?.lastModified).toBe(resource.checkedOn);
    expect(entries.some((entry) => entry.url === `${ORIGIN}${RESOURCES_PATH}`)).toBe(true);
    const draft = { ...all[0], status: "draft" as const };
    expect(publishedResources([draft, all[1]])).toEqual([all[1]]);
    const offered = PUBLIC_PAGES.filter((page) => page.section === "resources" && page.path !== RESOURCES_PATH).map((page) => page.path);
    expect(offered).toEqual(publishedResources().map((resource) => resourcePath(resource.id)));
    expect(readFileSync(join(process.cwd(), "src/app/resources/[slug]/page.tsx"), "utf8")).toContain('resource.status === "draft" ? { robots: { index: false, follow: false } }');
    const llms = siteLlmsTxt(hostMap({}), ORIGIN);
    for (const resource of publishedResources()) expect(llms).toContain(`${ORIGIN}${resourcePath(resource.id)}`);
  });

  it("describes itself to search engines exactly as the page does", () => {
    for (const resource of all) {
      const graph = JSON.parse(jsonLd(resourceGraph(resource, ORIGIN)))["@graph"] as Record<string, unknown>[];
      expect(graph.map((node) => node["@type"])).toEqual(["WebPage", "BreadcrumbList", resource.kind === "Calculator" ? "WebApplication" : "Article"]);
      expect(graph[0].name).toBe(resource.title);
      expect(graph[0].dateModified).toBe(resource.checkedOn);
      expect(words(pages[resource.id])).toContain(resource.title);
      expect(JSON.stringify(graph)).not.toMatch(/FAQPage|aggregateRating|"review"|"Person"/);
    }
    expect(jsonLd(resourcesHubGraph(ORIGIN))).toContain("CollectionPage");
  });

  it("is a public page, not the partner portal's resources, and is counted on its own", () => {
    expect(roleOfPath("/resources")).toBe("public");
    expect(roleOfPath("/partners/resources")).toBe("partners");
    for (const path of [RESOURCES_PATH, ...all.map((resource) => resourcePath(resource.id))]) {
      expect(roleOfPath(path), path).toBe("public");
      expect(landingSection(path), path).toBe("resources");
      expect(trackingAllowedOn(path), path).toBe(true);
    }
  });

  it("names a source and the day it was read for every outside fact, and only official ones", () => {
    for (const resource of all) {
      expect(resource.sources.length, resource.id).toBeGreaterThan(0);
      for (const source of resource.sources) {
        expect(new URL(source.url).hostname, source.url).toMatch(/\.gov$/);
        expect(source.checkedOn <= resource.checkedOn).toBe(true);
      }
    }
  });

  it("claims no market price, average, wage, result or expert", () => {
    for (const resource of all) {
      const text = words(pages[resource.id]);
      expect(text, resource.id).not.toMatch(/industry (average|standard)|on average|typical(ly)? (costs?|charges?|pays?)|national average|most cleaners (charge|earn)|\bexperts? (say|agree|recommend)|studies show|proven|guarantee|\d+% of (cleaners|owners|customers|companies)|trusted by|as seen/i);
      expect(text, resource.id).not.toMatch(/—/);
    }
  });
});

describe("the checklists", () => {
  it("are the product's own starting scopes, with a finish line for every task", () => {
    const used = new Set<string>();
    for (const [index, template] of ["res-standard", "res-deep", "res-move", "str-turnover", "com-office", "com-retail", "com-common"].entries()) {
      const spec = TEMPLATES.find((row) => row.id === template)!.spec;
      const tasks = CHECKLISTS[index].rooms.flatMap((room) => room.tasks);
      expect(tasks.map((task) => task.label)).toEqual(spec.included.map((item) => item.label));
      expect(CHECKLISTS[index].notIncluded).toEqual(spec.excluded);
      for (const task of tasks) expect(task.done, task.label).toMatch(/\.$/);
      for (const item of spec.included) used.add(`${item.section}: ${item.label}` in DONE ? `${item.section}: ${item.label}` : item.label);
      expect(new Set(tasks.map((task) => task.id)).size).toBe(tasks.length);
    }
    expect(Object.keys(DONE).filter((label) => !used.has(label))).toEqual([]);
    expect(LAST_LOOK.length).toBeGreaterThan(0);
  });
});

describe("the call-out plan", () => {
  it("fills in what's typed and marks what isn't", () => {
    const covered = MESSAGES.find((message) => message.id === "covered")!.text;
    expect(filled(covered, { cleaner: "Sam", backup: "Jo", customer: "Alex", time: "10am", company: "Bright Oak" })).toBe("Hi Alex, it’s Bright Oak. Your clean is still on for 10am. Jo is coming today instead of Sam, and has your notes.");
    for (const message of MESSAGES) {
      expect(filled(message.text, NO_BLANKS)).not.toMatch(/[{}]|undefined/);
      // What a cleaner is out with stays private.
      if (message.to !== "cleaner") expect(message.text).not.toMatch(/\b(sick|ill|unwell|health)\b/i);
    }
    expect(MESSAGES).toHaveLength(7);
    expect(STEPS).toHaveLength(6);
    expect(planText({ ...NO_BLANKS, customer: "$&" })).toContain("Hi $&, it’s [your company]");
  });
});

describe("what reaches the browser", () => {
  it("keeps the product's service templates on the server, and stores or sends nothing", () => {
    const dir = join(process.cwd(), "src/components/resources");
    const browser = readdirSync(dir).filter((file) => readFileSync(join(dir, file), "utf8").startsWith('"use client"'));
    expect(browser.length).toBeGreaterThan(3);
    const text = [...browser.map((file) => join(dir, file)), ...["price", "bid", "numbers", "call-out", "interview", "follow-up"].map((name) => join(process.cwd(), `src/lib/resources/${name}.ts`))].map((file) => readFileSync(file, "utf8")).join("\n");
    expect(text).not.toMatch(/fetch\(|sendBeacon|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|pushState|replaceState|gtag|fbq|convex\/react/);
    expect(text).not.toMatch(/^import \{[^}]*\} from "@\/lib\/resources\/(checklists|content)"/m);
  });
});
