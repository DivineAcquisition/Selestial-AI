import { describe, expect, it } from "vitest";

import { hostMap } from "../hosts";
import { AGENT_PAGE_IDS, AGENT_PAGES } from "../marketing/agent-pages";
import { PLAN_FACTS, availabilityOf } from "../marketing/catalog";
import { robotsAllows, robotsFor } from "./crawlers";
import { siteLlmsTxt } from "./llms";

const ENV = { NEXT_PUBLIC_SITE_ORIGIN: "https://www.example.test", DOCS_ORIGIN: "https://docs.example.test", FOUNDING_ORIGIN: "https://access.example.test", VERCEL_ENV: "production" };
const text = siteLlmsTxt(hostMap(ENV), "https://fallback.example.test");
const links = [...text.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((match) => match[1]);

describe("the public site's llms.txt", () => {
  it("is Markdown with one title and a summary", () => {
    expect(text.startsWith("# Selestial\n\n> ")).toBe(true);
    expect(text.match(/^# /gm)).toHaveLength(1);
  });

  it("links every agent's page and says whether it is available, from the billing catalog", () => {
    for (const id of AGENT_PAGE_IDS) {
      const line = text.split("\n").find((row) => row.startsWith(`- [${AGENT_PAGES[id].name}](https://www.example.test/agents/${id})`));
      expect(line, id).toBeDefined();
      const released = availabilityOf(id).kind !== "not_released";
      expect(line!.includes("Status: Available."), id).toBe(released && availabilityOf(id).kind !== "not_on_sale");
      expect(line!.includes("Coming soon"), id).toBe(!released);
    }
  });

  it("states the price the pricing page states", () => {
    expect(text).toContain(`${PLAN_FACTS.name}: ${PLAN_FACTS.price}/month`);
    expect(text).toContain(`${PLAN_FACTS.early.price}/month for your first ${PLAN_FACTS.early.months} months`);
  });

  it("names other products only in its comparison section, never as integrations, and claims no result", () => {
    const start = text.indexOf("## Compared with other software");
    const end = text.indexOf("## ", start + 3);
    expect(start).toBeGreaterThan(0);
    const outside = text.slice(0, start) + text.slice(end).replace(/^- \[Compare\].*$/m, "");
    for (const name of ["Jobber", "Housecall", "BookingKoala"]) {
      expect(outside.toLowerCase(), name).not.toContain(name.toLowerCase());
      expect(text.slice(start, end), name).toContain(name);
    }
    // Migration sources without a comparison page are not named at all.
    for (const name of ["Launch27", "ZenMaid"]) expect(text.toLowerCase(), name).not.toContain(name.toLowerCase());
    const connections = text.slice(text.indexOf("## Connections"), text.indexOf("## ", text.indexOf("## Connections") + 3));
    expect(connections).not.toMatch(/jobber|housecall|bookingkoala|launch27|zenmaid/i);
    // No percentages, star ratings or counts of customers.
    expect(text).not.toMatch(/\d+(\.\d+)?\s?%|★|\b\d+\+? (customers|companies use)/i);
  });

  it("links only public pages crawlers may read, at their canonical hosts", () => {
    expect(links.length).toBeGreaterThan(15);
    for (const link of links) {
      const url = new URL(link);
      expect(["www.example.test", "docs.example.test", "updates.example.test"]).toContain(url.host);
      expect(url.search).toBe("");
      expect(robotsAllows(robotsFor({ host: url.host, env: ENV }), "OAI-SearchBot", url.pathname), link).toBe(true);
    }
  });

  it("points to the docs index only when the docs have their own host", () => {
    expect(text).toContain("https://docs.example.test/llms.txt");
    const bare = siteLlmsTxt(hostMap({ NEXT_PUBLIC_SITE_ORIGIN: "https://www.example.test" }), "https://fallback.example.test");
    expect(bare).not.toContain("/llms.txt)");
    expect(bare).toContain("https://www.example.test/llms-full.txt");
  });
});
