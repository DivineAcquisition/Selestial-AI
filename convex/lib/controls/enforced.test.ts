/**
 * A permission the Owner can set must be read by the code that acts. An implemented action whose key appears nowhere but
 * the catalog is a switch connected to nothing: it is either enforced, marked unavailable, or listed here with why.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

import { ACTIONS } from "../permissionCatalog";
import { capabilityOf } from "./capabilities";

/** Files that describe actions without carrying any out. */
const DESCRIBES = /permissionCatalog|lib\/controls\/|lib\/testing\/|lib\/presenter\/|lib\/docs\/|lib\/objectives\/|runtime\/takeover|actionReadiness|_generated|\.test\.ts$/;

/** Only ever done by a person pressing it, so an agent's level has nothing to hold back. */
const BY_A_PERSON: Record<string, string> = {
  "quality.prepare_correction": "A manager proposes each correction (convex/quality.ts proposeCorrectionAction).",
  "marketing.gather_research": "Each gathering is a manager's press (convex/marketingResearch.ts); Marketing starts none by itself.",
};

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sources(path, out);
    else if (path.endsWith(".ts") && !DESCRIBES.test(path)) out.push(path);
  }
  return out;
}

test("every implemented permission is read by the code that acts on it", () => {
  const code = sources("convex").map((path) => readFileSync(path, "utf8")).join("\n");
  const unread = ACTIONS.filter((def) => capabilityOf(def.key).implemented && !def.key.endsWith(".app_action") && !BY_A_PERSON[def.key] && !code.includes(`"${def.key}"`)).map((def) => def.key);
  expect(unread).toEqual([]);
});

test("the exceptions are still implemented actions", () => {
  for (const key of Object.keys(BY_A_PERSON)) expect(capabilityOf(key).implemented, key).toBe(true);
});
