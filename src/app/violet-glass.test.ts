/**
 * Violet Glass stays inside the signed-in shell. Its tokens reach portals by sitting on :root, so the one thing that
 * keeps them off setup, sign-in, booking and the public site is the scope marker on every rule. These checks hold it.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(path.resolve(__dirname, file), "utf8");
const css = read("violet-glass.css").replace(/\/\*[\s\S]*?\*\//g, "");

describe("Violet Glass", () => {
  it("scopes every rule on :root to the operator shell's marker", () => {
    const roots = [...css.matchAll(/^[ \t]*(:root[^{]*)\{/gm)].map((match) => match[1].trim());
    expect(roots.length).toBeGreaterThan(5);
    for (const selector of roots) expect(selector).toContain("[data-operator]");
  });

  it("styles component classes and markers, never a label, an id or an element", () => {
    const selectors = [...css.matchAll(/^[ \t]*([^\s@{}][^{};]*)\{/gm)].map((match) => match[1].trim());
    for (const selector of selectors) {
      expect(selector).not.toMatch(/aria-label|#[a-z]/);
      for (const part of selector.split(/,(?![^(]*\))/)) expect(part.trim()).toMatch(/^(:root|\.glass-|\[data-)/);
    }
    expect(css).not.toContain("!important");
  });

  it("is loaded once, and only the two signed-in shells carry the marker: setup shares the type marker alone", () => {
    expect(read("globals.css").match(/@import "\.\/violet-glass\.css"/g)).toHaveLength(1);
    expect(read("layout.tsx")).not.toContain("violet-glass");
    expect(read("../components/app/shell.tsx")).toContain("data-app-text data-operator");
    expect(read("../components/hq/shell.tsx")).toContain("data-app-text data-operator");
    expect(read("../components/staff/shell.tsx")).not.toContain("data-operator");
    expect(read("../components/app/gate.tsx")).not.toContain("data-operator");
  });
});
