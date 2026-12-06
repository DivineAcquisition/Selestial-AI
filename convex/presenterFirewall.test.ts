/**
 * The presenter demo's network firewall (convex/lib/presenter/identity.ts installFirewall) is installed by the
 * first module that imports identity.ts. Convex loads each function file on its own, so every function file must
 * reach identity.ts through its imports; otherwise a function in it could reach the network on the demo.
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { installFirewall } from "./lib/presenter/identity";

const ROOT = path.join(process.cwd(), "convex");
const TARGET = path.join(ROOT, "lib/presenter/identity.ts");

function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = path.resolve(path.dirname(from), spec);
  for (const candidate of [base, `${base}.ts`, path.join(base, "index.ts")]) if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  return null;
}

const imports = new Map<string, string[]>();
function importsOf(file: string): string[] {
  if (!imports.has(file)) {
    const source = readFileSync(file, "utf8");
    const found: string[] = [];
    // Type-only imports are erased and install nothing.
    for (const match of source.matchAll(/^\s*(import|export)\s+(?!type\s)[^;]*?from\s+["']([^"']+)["']/gm)) {
      const target = resolve(file, match[2]);
      if (target) found.push(target);
    }
    for (const match of source.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) {
      const target = resolve(file, match[1]);
      if (target) found.push(target);
    }
    imports.set(file, found);
  }
  return imports.get(file)!;
}

function reaches(file: string): boolean {
  const seen = new Set<string>();
  const queue = [file];
  while (queue.length) {
    const next = queue.pop()!;
    if (next === TARGET) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...importsOf(next));
  }
  return false;
}

describe("the presenter firewall", () => {
  it("is reached by every function file", () => {
    const entries = readdirSync(ROOT).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts") && !["schema.ts", "auth.config.ts", "convex.config.ts", "crons.ts"].includes(name) && !name.startsWith("presenter"));
    expect(entries.length).toBeGreaterThan(50);
    const missing = entries.filter((name) => !reaches(path.join(ROOT, name)));
    expect(missing).toEqual([]);
  });

  it("refuses every request on the demo and passes them through elsewhere", async () => {
    const calls: string[] = [];
    const target = { fetch: (async (input: unknown) => {
      calls.push(String(input));
      return new Response("ok");
    }) as typeof fetch };
    installFirewall(target);
    const saved = { url: process.env.CONVEX_CLOUD_URL, flag: process.env.PRESENTER_DEMO, name: process.env.DEMO_DEPLOYMENT };
    try {
      delete process.env.PRESENTER_DEMO;
      delete process.env.DEMO_DEPLOYMENT;
      expect(await (await target.fetch("https://example.com/a")).text()).toBe("ok");
      process.env.CONVEX_CLOUD_URL = "https://juniper-demo-123.convex.cloud";
      process.env.PRESENTER_DEMO = "on";
      process.env.DEMO_DEPLOYMENT = "juniper-demo-123";
      await expect(target.fetch("https://api.telnyx.com/v2/messages")).rejects.toThrow(/never reaches an outside service/);
      // Unsafe settings refuse too.
      process.env.DEMO_DEPLOYMENT = "someone-else";
      await expect(target.fetch("https://api.stripe.com")).rejects.toThrow(/never reaches an outside service/);
      expect(calls).toEqual(["https://example.com/a"]);
      // Installing twice wraps once.
      const before = target.fetch;
      installFirewall(target);
      expect(target.fetch).toBe(before);
    } finally {
      for (const [key, value] of [["CONVEX_CLOUD_URL", saved.url], ["PRESENTER_DEMO", saved.flag], ["DEMO_DEPLOYMENT", saved.name]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
