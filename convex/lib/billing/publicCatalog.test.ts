/**
 * Expand's price is internal (the Owner's pricing brief, December 2026): it must never reach a visitor, not even inside
 * the JavaScript a page downloads. Browser code gets plans, agents, offers and public prices from publicCatalog.ts, and
 * nothing it imports, directly or through other files, may hold Expand's price or import catalog.ts.
 *
 * This walks each browser entry's relative and "@/" imports as written in the source. The built-bundle check is the
 * smoke run's (tests/e2e/smoke.mjs), which reads the scripts a public page loads.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { PLANS } from "./catalog";
import { PLAN_IDS, PLAN_WORDS, PUBLIC_MONTHLY_CENTS } from "./publicCatalog";

const ROOT = path.resolve(__dirname, "../../..");
const INTERNAL_PRICE = /\b499_00\b|\b49900\b|\$499\b/;

/** Browser-facing modules: the public site's content, the holiday and partner pages, the waitlist form and plan names. */
const BROWSER_ENTRIES = [
  "convex/lib/billing/publicCatalog.ts",
  "src/lib/marketing/catalog.ts",
  "src/lib/marketing/content.ts",
  "src/lib/marketing/nav.ts",
  "src/lib/holiday/content.ts",
  "src/lib/partners/content.ts",
  "src/components/pricing/waitlist-form.tsx",
  "convex/lib/subscriptions/names.ts",
  "convex/lib/subscriptions/waitlistOptions.ts",
];

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(ROOT, "src", spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (existsSync(candidate) && /\.tsx?$/.test(candidate)) return candidate;
  }
  return null;
}

/** Every source file a module reaches through its value imports (type-only imports never reach a bundle). */
function closure(entry: string): string[] {
  const seen = new Set<string>();
  const queue = [path.join(ROOT, entry)];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/^\s*(import|export)\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gm)) {
      const next = resolveImport(file, match[2]);
      if (next && !next.includes("/_generated/")) queue.push(next);
    }
  }
  return [...seen].map((file) => path.relative(ROOT, file));
}

describe("Expand's price never reaches the browser", () => {
  it.each(BROWSER_ENTRIES)("%s reaches neither catalog.ts nor Expand's price", (entry) => {
    const files = closure(entry);
    expect(files).not.toContain("convex/lib/billing/catalog.ts");
    expect(files.filter((file) => INTERNAL_PRICE.test(readFileSync(path.join(ROOT, file), "utf8")))).toEqual([]);
  });

  it("keeps one price per plan: the public prices are the catalog's, and Expand has none in public", () => {
    expect(Object.keys(PUBLIC_MONTHLY_CENTS)).not.toContain("expand");
    for (const [plan, cents] of Object.entries(PUBLIC_MONTHLY_CENTS)) expect(PLANS[plan as keyof typeof PUBLIC_MONTHLY_CENTS].monthlyCents).toBe(cents);
    for (const plan of PLAN_IDS) expect(PLANS[plan]).toMatchObject(PLAN_WORDS[plan]);
  });
});
