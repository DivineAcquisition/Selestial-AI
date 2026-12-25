import { describe, expect, it } from "vitest";

import { AGENTS } from "./navigation";
import { agentsFor, asksWhoIsFree, dayAfter, destinationsFor, findDestinations, findSettings, freeCleanersHref, isPaletteKey } from "./palette";

const all = AGENTS.map((agent) => ({ agent: agent.id, state: "included" }));
const without = (id: string, state: string) => all.map((row) => (row.agent === id ? { ...row, state } : row));

describe("what the palette offers", () => {
  it("lists only pages that open, each once", () => {
    const rows = destinationsFor({ role: "owner", access: all }, true);
    expect(rows.length).toBeGreaterThan(20);
    for (const row of rows) expect(row.href).toMatch(/^\/app/);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    // Search is the palette itself: it has no page to go to.
    expect(rows.some((row) => row.key === "search")).toBe(false);
  });

  it("follows the person's role and their workflow powers", () => {
    const keys = (role: "owner" | "office", workflows: boolean) => destinationsFor({ role, access: all }, workflows).map((row) => row.key);
    expect(keys("owner", true)).toContain("finance");
    expect(keys("office", false)).not.toContain("finance");
    expect(keys("office", false)).not.toContain("workflows");
    expect(keys("office", true)).toContain("workflows");
    expect(findSettings({ role: "office" }, "billing").map((row) => row.href)).toEqual([]);
  });

  it("leaves out an agent the plan doesn't run, with all of its pages, and every agent until the plan is known", () => {
    for (const state of ["upgrade", "waitlist", "unavailable", "needs_plan"]) {
      const viewer = { role: "owner" as const, access: without("dispatch", state) };
      expect(agentsFor(viewer).map((agent) => agent.id)).not.toContain("dispatch");
      expect(destinationsFor(viewer, true).filter((row) => row.agent === "dispatch")).toEqual([]);
    }
    expect(destinationsFor({ role: "owner" }, true).filter((row) => row.agent)).toEqual([]);
  });

  it("puts a page whose name matches before one that only mentions it", () => {
    const rows = destinationsFor({ role: "owner", access: all }, true);
    expect(findDestinations(rows, "sched")[0]!.label).toBe("Schedule");
    expect(findDestinations(rows, "clients")[0]!.key).toBe("customers");
    expect(findDestinations(rows, "zzzz")).toEqual([]);
  });
});

describe("who is free", () => {
  it("reads a request for free cleaners, and not a page name", () => {
    expect(asksWhoIsFree("find available cleaners tomorrow")).toBe("tomorrow");
    expect(asksWhoIsFree("who's free today")).toBe("today");
    expect(asksWhoIsFree("cleaners")).toBeNull();
    expect(asksWhoIsFree("free trial")).toBeNull();
  });

  it("opens the Cleaners page's own filter, on the next calendar day whatever the clocks do", () => {
    expect(dayAfter("2026-03-07")).toBe("2026-03-08");
    expect(dayAfter("2026-12-31")).toBe("2027-01-01");
    expect(freeCleanersHref("2026-12-15")).toBe("/app/cleaners?avail=2026-12-15%2C09%3A00%2C13%3A00");
  });
});

describe("the shortcut", () => {
  const key = (over: object = {}) => ({ key: "k", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...over });
  it("is Command-K on a Mac and Control-K elsewhere", () => {
    expect(isPaletteKey(key({ metaKey: true }), true, false)).toBe(true);
    expect(isPaletteKey(key({ ctrlKey: true }), true, false)).toBe(false);
    expect(isPaletteKey(key({ ctrlKey: true }), false, false)).toBe(true);
  });
  it("gives way to rich text, a word being composed and another handler", () => {
    expect(isPaletteKey(key({ ctrlKey: true }), false, true)).toBe(false);
    expect(isPaletteKey(key({ ctrlKey: true, isComposing: true }), false, false)).toBe(false);
    expect(isPaletteKey(key({ ctrlKey: true, defaultPrevented: true }), false, false)).toBe(false);
  });
});
