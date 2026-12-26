import { afterEach, describe, expect, it, vi } from "vitest";

import { trackResource, trackResourceUsed } from "./analytics";

afterEach(() => vi.unstubAllGlobals());

describe("resource counts", () => {
  it("does nothing when consent has loaded no tool", () => {
    vi.stubGlobal("window", {});
    expect(() => trackResource("resource_copied", "cleaning-checklists")).not.toThrow();
  });

  it("says which resource and nothing else, and counts use once a visit", () => {
    const va = vi.fn();
    const gtag = vi.fn();
    vi.stubGlobal("window", { va, gtag });
    trackResourceUsed("cleaner-call-out-plan");
    trackResourceUsed("cleaner-call-out-plan");
    trackResource("resource_product_link", "cleaner-call-out-plan", "agent");
    expect(gtag.mock.calls).toEqual([
      ["event", "resource_used", { resource: "cleaner-call-out-plan" }],
      ["event", "resource_product_link", { resource: "cleaner-call-out-plan", link: "agent" }],
    ]);
    expect(va).toHaveBeenCalledTimes(2);
  });

  it("never stops the page when a tool throws", () => {
    vi.stubGlobal("window", { va: () => { throw new Error("blocked"); } });
    expect(() => trackResource("resource_printed", "cleaning-checklists")).not.toThrow();
  });
});
