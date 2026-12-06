import { describe, expect, it } from "vitest";

import { factorsChanged } from "./sign-in-factors";

const MIN = 60_000;

describe("when the app confirms a session's factors again", () => {
  it("does on a new session, a first second factor, or a factor used again; not as the clock runs", () => {
    const last = { sessionId: "s1", at: 0, ages: [5, -1] as [number, number] };
    expect(factorsChanged(null, "s1", [5, -1], 0)).toBe(true);
    expect(factorsChanged(last, "s2", [5, -1], 0)).toBe(true);
    expect(factorsChanged(last, "s1", [8, -1], 3 * MIN)).toBe(false);
    expect(factorsChanged(last, "s1", [8, 0], 3 * MIN)).toBe(true);
    expect(factorsChanged(last, "s1", [0, -1], 3 * MIN)).toBe(true);
    const verified = { sessionId: "s1", at: 0, ages: [5, 2] as [number, number] };
    expect(factorsChanged(verified, "s1", [65, 62], 60 * MIN)).toBe(false);
    expect(factorsChanged(verified, "s1", [65, 0], 60 * MIN)).toBe(true);
  });
});
