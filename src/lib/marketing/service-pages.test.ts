import { describe, expect, it } from "vitest";

import { AGENT_CATALOG, PLAN_FEATURES } from "../../../convex/lib/billing/catalog";
import { CLEAN_KINDS } from "../app/clean-suggestion";
import { safeNext } from "../auth/routes";
import { RESOURCES } from "../resources/content";
import { PUBLIC_PAGES } from "../seo/public-pages";
import { SERVICE_PAGE_IDS, SERVICE_PAGES, servicePagePath, servicePageSignup } from "./service-pages";

describe("the pages for each kind of cleaning", () => {
  it("says only what the product does today, on the plans that have it", () => {
    const { commercial, residential } = SERVICE_PAGES;
    for (const feature of ["commercial_estimating", "commercial_contracts"] as const) {
      expect(PLAN_FEATURES[feature].built).toBe(true);
      expect((PLAN_FEATURES[feature].plans as readonly string[]).includes("essentials")).toBe(false);
    }
    expect(commercial.plan).toContain("are on Operate");
    // Comparing labor with the bid isn't built yet (docs/commercial/00-architecture.md).
    expect(JSON.stringify(commercial)).not.toMatch(/track labor|against the bid|branded portal|inventory/i);
    expect(PLAN_FEATURES.team_governance.built).toBe(false);
    expect(AGENT_CATALOG.retention.plans).not.toContain("essentials");
    expect(residential.plan).toContain("Retention is on Operate");
  });

  it("describes the work and never guarantees how a visit turns out", () => {
    expect(JSON.stringify(SERVICE_PAGES)).not.toMatch(/guarantee|every time|gets covered|always|never miss/i);
  });

  it("never shows a price that isn't public", () => {
    expect(JSON.stringify(SERVICE_PAGES)).not.toMatch(/699|Expand/);
  });

  it("is listed for search, links to a published tool, and carries its kind of cleaning through sign-up", () => {
    for (const id of SERVICE_PAGE_IDS) {
      expect(PUBLIC_PAGES.some((page) => page.path === servicePagePath(id))).toBe(true);
      expect(RESOURCES[SERVICE_PAGES[id].secondary.resource].status).toBe("published");
      const next = new URL(servicePageSignup(id), "https://x.test").searchParams.get("next");
      expect(safeNext(next)).toBe(`/app/settings/billing?clean=${SERVICE_PAGES[id].kind}`);
      expect(CLEAN_KINDS).toContain(SERVICE_PAGES[id].kind);
    }
  });
});
