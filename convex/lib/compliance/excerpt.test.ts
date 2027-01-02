import { describe, expect, it } from "vitest";

import { excerpt } from "./permissions";

describe("what is kept of a text someone sent", () => {
  it("is all of a short one, with any link taken out", () => {
    expect(excerpt("Use the side gate.\nMap: https://maps.example.com/abc")).toBe("Use the side gate. Map: [link]");
    expect(excerpt("a".repeat(200))).toBe("a".repeat(200));
  });

  it("says so when there was more", () => {
    const kept = excerpt(`${"The dog is friendly. ".repeat(12)}Use the side gate.`);
    expect(kept.length).toBeLessThanOrEqual(200);
    expect(kept).toMatch(/friendly\. The dog is.*…$/);
  });
});
