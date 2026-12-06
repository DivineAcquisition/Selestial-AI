import { describe, expect, it } from "vitest";

import { presenterDemoBuild, presenterDemoServes } from "./presenter-demo";

describe("the presenter demo build", () => {
  it("is on only when the build says so", () => {
    expect(presenterDemoBuild({})).toBe(false);
    expect(presenterDemoBuild({ NEXT_PUBLIC_PRESENTER_DEMO: "off" })).toBe(false);
    expect(presenterDemoBuild({ NEXT_PUBLIC_PRESENTER_DEMO: "on" })).toBe(true);
  });

  it("serves the workspace and link pages, never the public site", () => {
    for (const path of ["/app", "/app/agents/sales", "/c/offer/abc", "/login", "/robots.txt"]) expect(presenterDemoServes(path), path).toBe(true);
    for (const path of ["/", "/pricing", "/developers", "/using-selestial/approvals", "/staff/operations", "/application"]) expect(presenterDemoServes(path), path).toBe(false);
  });
});
