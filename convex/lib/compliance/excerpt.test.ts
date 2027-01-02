import { describe, expect, it } from "vitest";

import { excerpt, KEPT_CHARS, keptText } from "./permissions";

describe("what a conversation keeps of a text", () => {
  it("is all of it, with any link taken out", () => {
    const long = `${"The dog is friendly. ".repeat(40)}Use the side gate.`;
    expect(keptText(`${long}\nMap: https://maps.example.com/abc`)).toBe(`${long} Map: [link]`);
  });

  it("is bounded, and says so", () => {
    const kept = keptText("a".repeat(KEPT_CHARS + 1));
    expect([kept.length, kept.at(-1)]).toEqual([KEPT_CHARS, "…"]);
  });
});

describe("the start of a text, for a task or a list", () => {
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
