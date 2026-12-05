/**
 * Where a checklist comes from, as the Dispatch checklist editor shows it: a published service's own list, or a list
 * saved by name in Dispatch that customizes it. `templateSources` must agree with `currentTemplate`, which a new visit
 * uses: between the two, the one saved last wins.
 */
import { describe, expect, it } from "vitest";

import type { Id } from "../../_generated/dataModel";
import { isServiceTemplateKey, templateSources } from "./templates";

const id = (value: string) => value as Id<"checklistTemplates">;
const row = (value: string, key: string, serviceType: string, createdAt: number, retiredAt?: number) => ({ _id: id(value), serviceKey: key, serviceType, createdAt, ...(retiredAt !== undefined ? { retiredAt } : {}) });

describe("checklist sources: a service's own list, and a list customized in Dispatch", () => {
  it("uses a service's list when nothing customizes it", () => {
    const sources = templateSources([row("s1", "svc:deep", "Deep clean", 100)]);
    expect(sources.get("s1")).toEqual({ source: "service", nameKey: "deep clean", serviceRef: "deep", inUse: true, customizedBy: null, customizes: 0, customizing: 0 });
    expect(isServiceTemplateKey("svc:deep")).toBe(true);
    expect(isServiceTemplateKey("deep clean")).toBe(false);
  });

  it("lets a newer list saved by the same name customize the service, and says so on both", () => {
    const sources = templateSources([row("s1", "svc:deep", "Deep clean", 100), row("c1", "deep clean", "deep clean", 200)]);
    expect(sources.get("s1")).toMatchObject({ source: "service", inUse: false, customizedBy: "c1" });
    expect(sources.get("c1")).toMatchObject({ source: "custom", inUse: true, customizes: 1, customizing: 1 });
  });

  it("goes back to the service's list once the service publishes newer tasks, and keeps the customization", () => {
    const sources = templateSources([row("s1", "svc:deep", "Deep clean", 300), row("c1", "deep clean", "Deep clean", 200)]);
    expect(sources.get("s1")).toMatchObject({ inUse: true, customizedBy: null });
    // Still used for visits named "Deep clean" that were not booked from the service.
    expect(sources.get("c1")).toMatchObject({ inUse: true, customizes: 1, customizing: 0 });
  });

  it("restores the service's list when the customization is retired", () => {
    const sources = templateSources([row("s1", "svc:deep", "Deep clean", 100), row("c1", "deep clean", "Deep clean", 200, 250)]);
    expect(sources.get("s1")).toMatchObject({ inUse: true, customizedBy: null });
    expect(sources.get("c1")).toMatchObject({ source: "custom", inUse: false, customizing: 0 });
  });

  it("treats a list saved by name with no service of that name as the company's own", () => {
    const sources = templateSources([row("c1", "standard", "Standard", 100)]);
    expect(sources.get("c1")).toEqual({ source: "custom", nameKey: "standard", serviceRef: null, inUse: true, customizedBy: null, customizes: 0, customizing: 0 });
  });
});
