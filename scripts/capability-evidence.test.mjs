/** The generated list of tests behind each action stays true to the tests (scripts/capability-evidence.mjs). */
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

import { render } from "./capability-evidence.mjs";

test("convex/lib/testing/evidence.ts matches the tests as they are", () => {
  expect(readFileSync("convex/lib/testing/evidence.ts", "utf8"), "run node scripts/capability-evidence.mjs").toBe(render());
});
