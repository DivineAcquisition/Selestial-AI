/**
 * Every table is defined once. The schema spreads each area's tables into one object, so two areas naming a table the
 * same would silently replace one with the other; a build would only show it as type errors somewhere else.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

function schemas(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) schemas(path, out);
    else if (/(^|\/)schema\.ts$/.test(path)) out.push(path);
  }
  return out;
}

test("no two areas define a table with the same name", () => {
  const seen = new Map<string, string>();
  const twice: string[] = [];
  for (const path of schemas("convex")) {
    for (const [, name] of readFileSync(path, "utf8").matchAll(/^\s{2}([A-Za-z0-9]+): defineTable\(/gm)) {
      if (seen.has(name)) twice.push(`${name}: ${seen.get(name)} and ${path}`);
      seen.set(name, path);
    }
  }
  expect(seen.size).toBeGreaterThan(200);
  expect(twice).toEqual([]);
});
