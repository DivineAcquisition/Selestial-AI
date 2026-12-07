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

describe("the confirmation kept for the tab", () => {
  it("reads back what was kept, and ignores anything malformed", async () => {
    const { readLast, factorsChanged } = await import("./sign-in-factors");
    const kept = { sessionId: "sess_1", at: 1_000_000, ages: [5, -1] as [number, number] };
    const back = readLast(JSON.stringify(kept));
    expect(back).toEqual(kept);
    // A reload a minute later, with the ages grown by the clock, does not confirm again.
    expect(factorsChanged(back, "sess_1", [6, -1], kept.at + 60_000)).toBe(false);
    // Another session does.
    expect(factorsChanged(back, "sess_2", [6, -1], kept.at + 60_000)).toBe(true);
    for (const bad of [null, "", "not json", "{}", JSON.stringify({ sessionId: "s", at: 1, ages: [1] }), JSON.stringify({ sessionId: 1, at: 1, ages: [1, 2] })]) expect(readLast(bad)).toBeNull();
  });
});
