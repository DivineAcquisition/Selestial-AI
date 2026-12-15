import { describe, expect, it } from "vitest";

import { ARTIFACTS, parseSplit, SPLIT } from "./artifact";

describe("work preview", () => {
  it("keeps a stored width within bounds and falls back to the default", () => {
    expect(parseSplit(null)).toBe(SPLIT.initial);
    expect(parseSplit("abc")).toBe(SPLIT.initial);
    expect(parseSplit("12")).toBe(SPLIT.min);
    expect(parseSplit("95")).toBe(SPLIT.max);
    expect(parseSplit("61.4")).toBe(61);
  });

  it("gives the conversation 42% and the preview 58% by default", () => {
    expect(SPLIT.initial).toBe(58);
  });

  it("names every kind of output it can frame", () => {
    expect(Object.keys(ARTIFACTS).sort()).toEqual(["application", "estimate", "execution", "records", "results"]);
  });
});
