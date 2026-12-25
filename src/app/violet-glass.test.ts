/**
 * Violet Glass stays on Selestial's own pages: the signed-in shells and setup (data-operator) and the public site, docs, partners,
 * campaigns and sign-in (data-site-glass). Its tokens reach portals by sitting on :root, so the one thing that keeps them
 * off the pages in a customer's own brand is the scope marker on every rule. These checks hold it.
 */
import { readdirSync, readFileSync } from "node:fs";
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

  it("is loaded once, and only the signed-in shells and full-screen setup carry the marker", () => {
    expect(read("globals.css").match(/@import "\.\/violet-glass\.css"/g)).toHaveLength(1);
    expect(read("layout.tsx")).not.toContain("violet-glass");
    expect(read("../components/app/shell.tsx")).toContain("data-app-text data-operator");
    expect(read("../components/hq/shell.tsx")).toContain("data-app-text data-operator");
    expect(read("../components/staff/shell.tsx")).not.toContain("data-operator");
    expect(read("../components/app/gate.tsx").match(/data-app-text data-operator/g)).toHaveLength(1);
  });

  it("keeps the public pages' own rules to their marker, and loads them once", () => {
    const site = read("violet-glass-site.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const roots = [...site.matchAll(/^[ \t]*(:root[^{]*)\{/gm)].map((match) => match[1].trim());
    expect(roots.length).toBeGreaterThan(5);
    for (const selector of roots) expect(selector).toContain("[data-site-glass]");
    expect(site).not.toContain("!important");
    expect(read("globals.css").match(/@import "\.\/violet-glass-site\.css"/g)).toHaveLength(1);
  });

  it("marks Selestial's public frames, and no page in a customer's own brand", () => {
    for (const frame of ["trust/public-page", "auth/shell", "auth/page", "founding/page", "recruiter-offer/page", "campaign/page", "campaign/book-page", "partners/landing", "partners/documents", "partners/portal", "demo/confirmed"]) expect(read(`../components/${frame}.tsx`), frame).toContain("data-site-glass");
    expect(read("../components/docs/shell.tsx")).toContain("data-site-glass");
    const branded = ["b", "c", "apply", "p", "n", "g", "../components/booking", "../components/cleaner", "../components/applicant", "../components/public", "../components/pay", "../components/texting"];
    for (const folder of branded) {
      for (const file of readdirSync(path.resolve(__dirname, folder), { recursive: true, encoding: "utf8" })) {
        if (file.endsWith(".tsx")) expect(read(path.join(folder, file)), file).not.toMatch(/data-site-glass|icon-gradient|glass-(card|button|band|canvas)/);
      }
    }
  });
});
