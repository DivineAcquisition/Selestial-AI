import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const runbook = read("docs/operations/11-disaster-recovery.md");
const catalog = read("convex/lib/operations/catalog.ts");
const kinds = new Set([...catalog.slice(catalog.indexOf("export const KINDS"), catalog.indexOf("export type Kind")).matchAll(/"([a-z_]+)"/g)].map((match) => match[1]));

describe("the disaster recovery runbooks", () => {
  it("cover every scenario section 37 names", () => {
    for (const heading of [
      "Sign-in outage",
      "Backend outage",
      "Stripe outage",
      "Messaging provider outage",
      "AI provider outage",
      "Failed deployment",
      "Corrupted or inconsistent records",
      "Accidental customer deletion",
      "Security incident",
      "Missing integration credentials",
    ])
      expect(runbook, heading).toMatch(new RegExp(`^### 2\\.\\d+ ${heading}`, "m"));
  });

  it("point only at files that exist", () => {
    const paths = [...runbook.matchAll(/`((?:convex|scripts|src|docs|\.github)\/[\w./-]+\.(?:ts|tsx|mjs|md|yml))`/g)].map((match) => match[1]);
    expect(paths.length).toBeGreaterThan(5);
    for (const path of paths) expect(existsSync(new URL(`../${path}`, import.meta.url)), path).toBe(true);
    const siblings = [...runbook.matchAll(/`(\d\d-[\w-]+\.md)`/g)].map((match) => match[1]);
    for (const name of siblings) expect(existsSync(new URL(`../docs/operations/${name}`, import.meta.url)), name).toBe(true);
  });

  it("name only incidents the operations catalog has", () => {
    const named = [...runbook.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((match) => match[1]).filter((name) => !/^(sign_in|not_set)/.test(name));
    expect(named.length).toBeGreaterThan(10);
    for (const name of named) expect(kinds.has(name), name).toBe(true);
  });

  it("name only restoration commands that exist", () => {
    const restoration = read("convex/restoration.ts");
    for (const [, name] of runbook.matchAll(/restoration:(\w+)/g)) expect(restoration, name).toMatch(new RegExp(`export const ${name} =`));
  });
});
