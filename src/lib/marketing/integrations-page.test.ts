import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { BUILT } from "../../../convex/lib/integrations";
import { logoFile } from "@/components/app/integration-mark";
import { featuredIntegrations } from "@/components/marketing/integration-explorer";
import { INTEGRATIONS as CATALOG } from "@/lib/app/integrations";
import { HERO, INTEGRATIONS as HOME } from "./content";
import { integrationsByCategory } from "./integrations-page";

// Selestial's own number has no logo of its own. Quo's official mark isn't in the repository yet (its developer terms
// require "Powered by OpenPhone" attribution, and the asset should come from Quo): its card shows a plain glyph until then.
const SELESTIAL_OWN = new Set(["texting-number", "quo"]);
const logoExists = (id: string) => {
  const file = logoFile(id);
  return file !== null && existsSync(join(process.cwd(), "public", "integrations", file));
};
const built = (id: string) => (BUILT as readonly string[]).includes(id);

describe("the public Integrations page", () => {
  const live = integrationsByCategory(true).flatMap((category) => category.items);
  const planned = integrationsByCategory(false).flatMap((category) => category.items);

  it("lists every integration in the product exactly once", () => {
    expect([...live, ...planned].map((item) => item.id).sort()).toEqual(CATALOG.map((item) => item.id).sort());
  });

  it("calls an integration live exactly when the server lists it as built", () => {
    for (const item of live) expect(built(item.id), item.id).toBe(true);
    for (const item of planned) expect(built(item.id), item.id).toBe(false);
    // And the product's own list agrees: nothing live is still marked planned there.
    for (const item of CATALOG) expect(item.status.kind === "planned", item.id).toBe(!built(item.id));
  });

  it("shows each company's real logo, from a file that exists", () => {
    for (const item of CATALOG) if (!SELESTIAL_OWN.has(item.id)) expect(logoExists(item.id), item.id).toBe(true);
  });
});

describe("the home page's featured integrations", () => {
  const featured = featuredIntegrations();

  it("are real catalog entries, each once, live exactly when built", () => {
    expect(new Set(featured.map((item) => item.id)).size).toBe(featured.length);
    for (const item of featured) {
      expect(CATALOG.some((entry) => entry.id === item.id), item.id).toBe(true);
      expect(item.live, item.id).toBe(built(item.id));
    }
  });

  it("are all live today, with a logo, and say what stays in the original tool", () => {
    for (const item of featured) {
      expect(item.live, item.id).toBe(true);
      if (!SELESTIAL_OWN.has(item.id)) expect(logoExists(item.id), item.id).toBe(true);
      expect(item.stays.length, item.id).toBeGreaterThan(10);
    }
  });

  it("never claims a two-way sync, and states the limits that matter", () => {
    expect(JSON.stringify(HOME)).not.toMatch(/two-way|bi-?directional|syncs everything|real-time sync/i);
    const limit = (id: string) => featured.find((item) => item.id === id)?.limit ?? "";
    expect(limit("quickbooks-online")).toMatch(/connection only/i);
    expect(limit("google-ads")).toMatch(/changes only campaigns it created for you, inside your ad-spend authorization/i);
    expect(limit("google-sheets")).toMatch(/one-time, reviewed imports; no live sync/i);
  });

});

describe("the hero's Works with strip", () => {
  it("names only live integrations, each with its own logo", () => {
    expect(HERO.worksWith.ids.length).toBeGreaterThanOrEqual(4);
    for (const id of HERO.worksWith.ids) {
      expect(CATALOG.some((item) => item.id === id), id).toBe(true);
      expect(built(id), id).toBe(true);
      expect(logoExists(id), id).toBe(true);
    }
  });
});
