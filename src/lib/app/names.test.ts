import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  AGENTS, AGENT_RUN_PAGES, BOOKING_PAGES, CLEANER_PAGES, FOOTER_ITEMS, HOME_ITEMS, MARKETING_PAGES, PERSISTENT_ITEMS,
  PROSPECTOR_PAGES, RECRUITER_PAGES, SALES_PAGES, SETTINGS_PAGES, SHARED_ITEMS,
} from "./navigation";

/**
 * One name per feature (docs/glossary.md). An owner told to open "Settings › Compliance" looks for a page called that, so
 * every title and every direction uses a name the sidebar or Settings really has.
 */
const titleAt = (path: string) => {
  const source = readFileSync(`src/app/(product)${path}/page.tsx`, "utf8");
  return /metadata: Metadata = \{ title: "([^"]+)"/.exec(source)?.[1];
};

describe("a page's title is its name", () => {
  it("in Settings", () => {
    // Shown inside another page (Plan & usage), or for companies with an earlier connection only.
    const own = SETTINGS_PAGES.filter((page) => page.path !== "/app/settings/ai");
    expect(own.length).toBeGreaterThan(10);
    for (const page of own) expect(titleAt(page.path), page.path).toBe(page.label);
  });

  it("in the sidebar", () => {
    const items = [...PERSISTENT_ITEMS, ...SHARED_ITEMS, ...FOOTER_ITEMS].filter((item) => item.path && item.path !== "/app");
    expect(items.length).toBeGreaterThan(8);
    // "Knowledge" sits under Library in the sidebar; on its own it is "Company knowledge".
    for (const item of items) expect(titleAt(item.path!), item.path!).toBe(item.id === "knowledge" ? "Company knowledge" : item.label);
  });

  it("under an agent, with whose page it is", () => {
    for (const agent of AGENTS) for (const tab of agent.tabs) expect(titleAt(tab.path), tab.path).toBe(`${tab.label} · ${agent.label}`);
  });
});

/** Everything shipped to owners, without comments. Staff and the demo studio talk about their own pages. */
function sentences(): { at: string; text: string }[] {
  const files = execFileSync("git", ["ls-files", "src", "convex"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n")
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|_generated|components\/(hq|staff)|app\/presenter|lib\/presenter/.test(file));
  return files.flatMap((file) => readFileSync(file, "utf8").split("\n").flatMap((line, index) =>
    /[›→]/.test(line) && !/^\s*(\/\/|\/\*|\*|\{\/\*)/.test(line) ? [{ at: `${file}:${index + 1}`, text: line.replaceAll("&amp;", "&").replaceAll("&rsquo;", "’") }] : []));
}

describe("a direction names a page that exists", () => {
  const lines = sentences();
  const wrong = (place: string, names: readonly string[], skip: (rest: string, text: string) => boolean = () => false) =>
    lines.flatMap(({ at, text }) => [...text.matchAll(new RegExp(`\\b${place} [›→] (.{0,60})`, "g"))]
      .filter((found) => !names.some((name) => found[1].startsWith(name)) && !skip(found[1], text))
      .map((found) => `${at}: ${place} › ${found[1]}`));

  it("in Settings", () => {
    // "Settings" in another company's own app.
    const theirs = (rest: string) => /^(API\b|Conversions API|Environment variables)/.test(rest);
    expect(lines.filter((line) => /Settings [›→] /.test(line.text)).length).toBeGreaterThan(50);
    expect(wrong("Settings", SETTINGS_PAGES.map((page) => page.label), theirs)).toEqual([]);
  });

  it("under an agent", () => {
    const pages = [...RECRUITER_PAGES, ...MARKETING_PAGES, ...PROSPECTOR_PAGES, ...SALES_PAGES, ...BOOKING_PAGES, ...AGENT_RUN_PAGES];
    // Sales is left out: Selestial's own sales pages (Sales › Search) are spoken of the same way in the same folders.
    for (const agent of AGENTS.filter((row) => row.id !== "sales")) {
      const names = [...agent.tabs.map((tab) => tab.label), ...pages.filter((page) => page.path.startsWith(`/app/agents/${agent.id}/`)).map((page) => page.label)];
      // A workflow is named the same way: "Dispatch › Cover a cleaner callout".
      expect(wrong(agent.label, names, (_, text) => /workflow/i.test(text)), agent.label).toEqual([]);
    }
    expect(wrong("Cleaners", CLEANER_PAGES.map((page) => page.label))).toEqual([]);
    expect(HOME_ITEMS.length).toBeGreaterThan(0);
  });

  it("never by a name the feature no longer has", () => {
    const old = /\b[Bb]ooking [Ee]xperiences?\b|\bAdjust strategy\b|\bCare setup\b|Calls & messages/;
    const files = execFileSync("git", ["grep", "-nE", "[Bb]ooking [Ee]xperience|Adjust strategy|Care setup|Calls & messages", "--", "src/components/app", "src/lib/app", "src/app/(product)", "convex"], { encoding: "utf8" }).split("\n")
      .filter((line) => line && !/\.test\.|_generated|^[^:]+:\d+:\s*(\/\/|\/\*|\*|\{\/\*)/.test(line) && old.test(line.replace(/\/\/.*$/, "")));
    expect(files).toEqual([]);
  });
});
