/** Every function a Supervisor can call, by name. Opening another is a decision: add it here with the reason it holds no money, terms or settings. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const OPEN: Record<string, readonly string[]> = {
  branches: ["list"],
  // Shifts, who is on them, who could take one, and the building's crew and closed days. Pay is the Owner's alone in each.
  // `work` is one shift's steps, without what a cleaner wrote when they called out; `happened` is who did what at the building.
  // Neither carries pay (convex/buildingScreens.test.ts).
  commercialFacilities: ["board", "view", "replacements", "work", "happened", "ask", "save"],
  dispatchOps: ["recordCannotAttend"],
  // What was agreed to be done, and when. No price is in either.
  commercialContracts: ["forSetup", "month"],
  commercialInspections: ["forProperty", "forJob", "save"],
  // Counts and requests. Unit costs and purchases are left out for everyone but the Owner.
  commercialSupplies: ["overview", "forPlace", "record", "transfer"],
  commercialWorkOrders: ["list", "create", "decide", "receive", "finish", "cancel"],
};

it("opens these functions to Supervisors and no others", () => {
  const found: Record<string, string[]> = {};
  for (const file of readdirSync(join(process.cwd(), "convex")).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))) {
    const source = readFileSync(join(process.cwd(), "convex", file), "utf8");
    for (const match of source.matchAll(/export const (\w+) = \w+\(\{([\s\S]*?)handler:/g)) if (/\n\s+supervisor: true,/.test(match[2]!)) (found[file.slice(0, -3)] ??= []).push(match[1]!);
  }
  expect(found).toEqual(OPEN);
});
