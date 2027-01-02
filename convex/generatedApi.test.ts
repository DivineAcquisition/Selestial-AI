/**
 * How many files convex/_generated/api.d.ts may list. Past about 1,637, TypeScript gives up on the type that is built from
 * them and `internal` becomes `never`: thousands of "Property … does not exist on type 'never'", and none says why (found
 * December 29, 2026). `npx convex dev` writes every file under convex/ into it, helpers included, so after running it, keep
 * the committed list to what it was plus your new files: only a file with functions of its own is ever reached through it.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

const LIMIT = 1_625;

it("lists few enough files for TypeScript to hold, with functions in each new one", () => {
  const text = readFileSync(fileURLToPath(new URL("./_generated/api.d.ts", import.meta.url)), "utf8");
  const listed = [...text.matchAll(/^import type \* as \w+ from "\.\.\/(.+)\.js";$/gm)].map((match) => match[1]);
  expect(listed.length, "Leave files with no Convex functions of their own out of convex/_generated/api.d.ts: see the note at the top of this test.").toBeLessThanOrEqual(LIMIT);
  expect(new Set(listed).size).toBe(listed.length);
});
