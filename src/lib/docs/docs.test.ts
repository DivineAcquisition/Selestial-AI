/**
 * The documentation's content checks (docs/docs-hub/00-architecture.md): every link, route and endpoint a page
 * names is real, every shipped agent is covered, unpublishing removes a page from every copy, the demonstrations
 * are labelled fictional, and the developer reference matches the code it describes.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "vitest";

import { FIELD_LABELS, GUESSES } from "../../../convex/lib/clients/importing";
import { DOC_PAGES, llmsIndex, pagePath, releaseDefaults, resolvePublished, searchIndex, searchPages, toMarkdown, TUTORIAL_COLLECTIONS } from "../../../convex/lib/docs/catalog";
import { CHANGELOG } from "../../../convex/lib/docs/changelog";
import { COVERAGE } from "../../../convex/lib/docs/coverage";
import { DEVELOPER_PAGES, LEAD_FORM_PATH } from "../../../convex/lib/docs/developers";
import { COLLECTIONS, REDIRECTS, type DocLink, type DocPage } from "../../../convex/lib/docs/model";
import { PRODUCT_PAGES } from "../../../convex/lib/docs/product";
import { AGENT_PROFILES } from "../../../convex/lib/departments";
import { TUTORIALS, type State } from "../../../convex/lib/tutorials/catalog";
import { BEFORE_AFTER, DECISIONS, TIMELINES, WALKTHROUGHS } from "./demos";
import { IMPORT_TEMPLATES } from "./templates";

const ROOT = path.resolve(__dirname, "../../..");
const NOW = Date.parse("2026-12-06T12:00:00Z");

/** Every page.tsx under the workspace, as a list of segments ("[id]" and "[[...x]]" match anything). */
function appRoutes(): string[][] {
  const base = path.join(ROOT, "src/app/(product)");
  const out: string[][] = [];
  const walk = (dir: string, segments: string[]) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full, name.startsWith("(") ? segments : [...segments, name]);
      else if (name === "page.tsx") out.push(segments);
    }
  };
  walk(base, []);
  return out;
}

const ROUTES = appRoutes();

function routeExists(href: string): boolean {
  const parts = href.split(/[?#]/)[0].split("/").filter(Boolean);
  return ROUTES.some((route) => {
    for (let i = 0; i < route.length; i += 1) {
      if (route[i].startsWith("[[...")) return true;
      if (i >= parts.length) return false;
      if (route[i].startsWith("[")) continue;
      if (route[i] !== parts[i]) return false;
    }
    return route.length === parts.length;
  });
}

const ids = new Set(DOC_PAGES.map((page) => page.id));
const linksOf = (page: DocPage): DocLink[] => [...(page.openIn ? [page.openIn] : []), ...(page.next ? [page.next] : []), ...page.related];

function states(entries: [string, State][]): Map<string, State> {
  return new Map(entries);
}

describe("documentation pages", () => {
  test("ids and addresses are unique", () => {
    expect(ids.size).toBe(DOC_PAGES.length);
    const paths = DOC_PAGES.map(pagePath);
    expect(new Set(paths).size).toBe(paths.length);
    for (const page of DOC_PAGES) expect(page.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  test("every page sits in a collection of its own audience", () => {
    for (const page of DOC_PAGES) {
      const collection = COLLECTIONS.find((row) => row.id === page.collection);
      expect(collection, page.id).toBeDefined();
      expect(collection!.audience, page.id).toBe(page.audience);
    }
    for (const id of Object.keys(TUTORIAL_COLLECTIONS)) expect(TUTORIALS.some((tutorial) => tutorial.id === id), id).toBe(true);
  });

  test("every link to another page names a real page, and every workspace link a real route", () => {
    for (const page of DOC_PAGES) {
      for (const link of linksOf(page)) {
        if (link.href.startsWith("doc:")) expect(ids.has(link.href.slice(4)), `${page.id} → ${link.href}`).toBe(true);
        else if (link.href.startsWith("/app")) expect(routeExists(link.href), `${page.id} → ${link.href}`).toBe(true);
        else expect(link.href, page.id).toMatch(/^(\/|https:\/\/)/);
      }
      for (const route of page.routes) expect(routeExists(route), `${page.id} route ${route}`).toBe(true);
    }
    for (const entry of CHANGELOG) for (const link of entry.links) if (link.href.startsWith("doc:")) expect(ids.has(link.href.slice(4)), entry.id).toBe(true);
    for (const decision of Object.values(DECISIONS))
      for (const node of Object.values(decision.nodes))
        for (const option of node.options) {
          if (option.answer?.link) expect(routeExists(option.answer.link.href), option.answer.link.href).toBe(true);
          if (option.next) expect(decision.nodes[option.next], option.next).toBeDefined();
        }
  });

  test("redirects lead to a page that exists", () => {
    const paths = new Set(DOC_PAGES.map(pagePath));
    for (const [from, to] of Object.entries(REDIRECTS)) {
      expect(paths.has(from), from).toBe(false);
      expect(paths.has(to), to).toBe(true);
    }
  });

  test("every page written for the docs records its check, owner and plain-text words", () => {
    for (const page of [...PRODUCT_PAGES, ...DEVELOPER_PAGES]) {
      expect(page.verifiedOn, page.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(page.verifiedAgainst, page.id).toMatch(/^[0-9a-f]{7,40}$/);
      expect(page.owner, page.id).toBeTruthy();
      expect(page.visibility, page.id).toBe("public");
      expect(JSON.stringify(page), page.id).not.toMatch(/<[a-z][^>]*>/i);
    }
  });

  test("a page about something not available says so up front, and no product page calls planned work available", () => {
    for (const page of DOC_PAGES) {
      if (page.availability.status !== "available") expect(page.availability.note.length, page.id).toBeGreaterThan(10);
      expect(`${page.title} ${page.summary}`.toLowerCase(), page.id).not.toMatch(/coming soon|launching soon|now available in beta/);
    }
  });
});

describe("agents", () => {
  test("every agent has a page with the same parts", () => {
    const agentPages = PRODUCT_PAGES.filter((page) => page.agent);
    for (const agent of Object.keys(AGENT_PROFILES)) {
      const page = agentPages.find((row) => row.agent === agent);
      expect(page, agent).toBeDefined();
      expect(page!.steps.length, agent).toBeGreaterThan(0);
      expect(page!.control?.selestial.length, agent).toBeGreaterThan(0);
      expect(page!.control?.you.length, agent).toBeGreaterThan(0);
      expect(page!.verify.length, agent).toBeGreaterThan(0);
      expect(page!.problems.length, agent).toBeGreaterThan(0);
      expect(page!.sections.some((section) => section.id === "pause"), agent).toBe(true);
      expect(page!.openIn?.href, agent).toBe(`/app/agents/${agent}`);
      expect(page!.visual, agent).not.toBeNull();
    }
  });

  test("the coverage register names real guides and routes, and covers every agent", () => {
    for (const row of COVERAGE) {
      if (row.guide) expect(ids.has(row.guide), row.feature).toBe(true);
      expect(routeExists(row.route), `${row.feature} ${row.route}`).toBe(true);
    }
    for (const agent of Object.keys(AGENT_PROFILES)) {
      const page = PRODUCT_PAGES.find((row) => row.agent === agent)!;
      expect(COVERAGE.some((row) => row.guide === page.id), agent).toBe(true);
    }
    expect(new Set(COVERAGE.map((row) => row.feature)).size).toBe(COVERAGE.length);
  });
});

describe("publication", () => {
  const sales = "docs-agent-sales";

  test("the release defaults publish the pages written for this release", () => {
    const pages = releaseDefaults(NOW);
    expect(pages.some((page) => page.id === sales)).toBe(true);
    expect(pages.some((page) => page.id === "dev-google-lead-forms")).toBe(true);
  });

  test("withdrawing a page removes it from the pages, search, Markdown, llms.txt and other pages' links", () => {
    for (const state of ["needs_update", "retired", "draft", "ready_for_review"] as State[]) {
      const after = resolvePublished({ states: states([[sales, state]]), contents: new Map(), now: NOW });
      expect(after.some((page) => page.id === sales), state).toBe(false);
      expect(searchPages(searchIndex(after), "sales agent quotes leads").some((entry) => entry.id === sales), state).toBe(false);
      expect(llmsIndex(after, "https://docs.example.com")).not.toContain("/using-selestial/sales-agent");
      for (const page of after) {
        expect(linksOf(page).some((link) => link.href === `doc:${sales}`), `${page.id} still links`).toBe(false);
        expect(toMarkdown(page, "https://docs.example.com")).not.toContain("/using-selestial/sales-agent");
      }
    }
  });

  test("a help guide past its review date is not shown", () => {
    const later = NOW + 400 * 86_400_000;
    const guide = TUTORIALS.find((tutorial) => tutorial.library && tutorial.defaultState === "published");
    if (!guide) return;
    expect(releaseDefaults(later).some((page) => page.id === guide.id)).toBe(false);
  });

  test("search covers only what it is given, by audience", () => {
    const index = searchIndex(releaseDefaults(NOW));
    expect(searchPages(index, "google lead form", "developers")[0]?.id).toBe("dev-google-lead-forms");
    expect(searchPages(index, "google lead form", "product").every((entry) => entry.audience === "product")).toBe(true);
    expect(searchPages(index, "   ")).toEqual([]);
  });
});

describe("demonstrations", () => {
  test("every demonstration uses fictional records only", () => {
    const text = JSON.stringify({ WALKTHROUGHS, TIMELINES, BEFORE_AFTER, DECISIONS });
    for (const email of text.match(/[\w.+-]+@[\w.-]+\.[a-z]+/gi) ?? []) expect(email.endsWith("@example.com"), email).toBe(true);
    // Phone numbers, if any, are 555 numbers.
    for (const phone of text.match(/\(?\d{3}\)?[ -.]\d{3}[ -.]\d{4}/g) ?? []) expect(phone, phone).toMatch(/555/);
    expect(text).toMatch(/\(example\)/);
  });

  test("every visual a page names exists", () => {
    for (const page of DOC_PAGES) {
      const visual = page.visual;
      if (!visual) continue;
      if (visual.kind === "walkthrough") expect(WALKTHROUGHS[visual.id], page.id).toBeDefined();
      if (visual.kind === "timeline") expect(TIMELINES[visual.id], page.id).toBeDefined();
      if (visual.kind === "before_after") expect(BEFORE_AFTER[visual.id], page.id).toBeDefined();
      if (visual.kind === "decision") expect(DECISIONS[visual.id], page.id).toBeDefined();
      if (visual.kind === "video") {
        const tutorial = TUTORIALS.find((row) => row.id === visual.tutorialId);
        expect(tutorial?.media && tutorial.transcript && tutorial.interfaceVerifiedOn, page.id).toBeTruthy();
        for (const file of [tutorial!.media!.video, tutorial!.media!.captions, tutorial!.media!.poster]) expect(existsSync(path.join(ROOT, "public", file.split("?")[0])), file).toBe(true);
      }
    }
  });

  test("no walkthrough is offered as a way to check the real setup", () => {
    for (const page of DOC_PAGES) for (const item of page.verify) expect(item.toLowerCase(), page.id).not.toMatch(/walkthrough|watch|video/);
  });
});

describe("developer reference", () => {
  const http = readFileSync(path.join(ROOT, "convex/http.ts"), "utf8");
  const developerText = JSON.stringify(DEVELOPER_PAGES);

  test("the lead-form endpoint is the one Selestial serves", () => {
    expect(http).toContain(`path: "${LEAD_FORM_PATH}"`);
    expect(developerText).toContain(LEAD_FORM_PATH);
  });

  test("no internal endpoint, backend address, real key or SDK appears", () => {
    expect(developerText).not.toMatch(/convex\.(cloud|site)/);
    expect(developerText).not.toMatch(/\/api\/(?!address)/);
    expect(developerText).not.toMatch(/npm install|yarn add|pnpm add|pip install/);
    expect(developerText).not.toMatch(/sk_live|pk_live|whsec_|Bearer [A-Za-z0-9]{12,}/);
    // Every other webhook Selestial receives belongs to a provider, never to customers.
    for (const provider of ["/webhooks/stripe", "/webhooks/telnyx", "/webhooks/resend", "/webhooks/cal", "/clerk"]) expect(developerText).not.toContain(provider);
  });

  test("the import templates' columns are the files' header rows", () => {
    for (const template of IMPORT_TEMPLATES) {
      const header = readFileSync(path.join(ROOT, "public/templates", template.file), "utf8").split(/\r?\n/)[0];
      expect(header.split(",").map((cell) => cell.trim().replace(/^"|"$/g, "")), template.file).toEqual([...template.columns]);
    }
    expect(readdirSync(path.join(ROOT, "public/templates")).filter((file) => file.endsWith(".csv")).sort()).toEqual(IMPORT_TEMPLATES.map((template) => template.file).sort());
  });

  test("every client import field has a label and header names", () => {
    for (const field of Object.keys(FIELD_LABELS) as (keyof typeof FIELD_LABELS)[]) {
      expect(GUESSES[field]?.length, field).toBeGreaterThan(0);
    }
  });
});
