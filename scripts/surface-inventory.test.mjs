import { describe, expect, it } from "vitest";

import { addressOf, functionsIn, inventory, namedIn, opensPage } from "./surface-inventory.mjs";

describe("counting what can be reached", () => {
  it("reads each function's module, name and who may call it, and leaves helpers out", () => {
    const source = `export const list = companyQuery({});\nexport const run = internalMutation({});\nexport const pay: Thing = salesLinkMutation<Args, Result>({});\nexport const kinds = v.union();\nexport const LIMIT = 3;\nconst hidden = ownerMutation({});\n`;
    expect(functionsIn("convex/agents/tools/x.ts", source)).toEqual([
      { module: "agents.tools.x", name: "list", builder: "companyQuery", caller: "company members" },
      { module: "agents.tools.x", name: "run", builder: "internalMutation", caller: "internal" },
      { module: "agents.tools.x", name: "pay", builder: "salesLinkMutation", caller: "links and public pages" },
    ]);
  });

  it("counts a function as named by its reference or the bridge's address, and not by a longer name", () => {
    const named = namedIn(`await as.mutation(api.jobs.create, {});\nbridge.lose = { name: "setup:save" };\nawait t.mutation(internal.agents.runtime.loop.sweep, {});`);
    for (const name of ["jobs.create", "setup.save", "agents.runtime.loop.sweep"]) expect(named.functions.has(name), name).toBe(true);
    for (const name of ["jobs.cre", "jobs.createMany", "setup.state"]) expect(named.functions.has(name), name).toBe(false);
  });

  it("matches a page by its address, whatever stands in for each id", () => {
    expect(addressOf("src/app/(product)/app/services/imports/[id]/page.tsx")).toBe("/app/services/imports/[id]");
    const named = namedIn('await page.goto("/app/services/imports/abc?tab=1"); await page.goto(`/b/${handle}/${slug}`); await page.waitForURL("**/app/setup*");');
    expect(opensPage(named, "/app/services/imports/[id]")).toBe(true);
    expect(opensPage(named, "/b/[handle]/[slug]")).toBe(true);
    expect(opensPage(named, "/app/services/imports")).toBe(false);
    expect(opensPage(named, "/b/[handle]/[slug]/embed")).toBe(false);
  });

  it("gives every surface a total and says which have no test", () => {
    const files = { "convex/http.ts": 'http.route({ path: "/health" });', "convex/crons.ts": 'crons.interval("a", { minutes: 5 }, internal.jobs.sweep, {});', "convex/jobs.ts": "export const create = companyMutation({});\nexport const sweep = internalMutation({});\n", "convex/jobs.test.ts": "api.jobs.create", "src/app/(product)/app/page.tsx": "", "src/app/api/ping/route.ts": "" };
    const found = inventory((file) => files[file], Object.keys(files));
    expect(found.functions.map((fn) => [fn.name, fn.named])).toEqual([["create", true], ["sweep", false]]);
    expect(found).toMatchObject({ http: ["/health"], crons: [{ address: "jobs.sweep", named: false }], pages: [{ address: "/app", named: false }], routes: [{ address: "/api/ping" }], tests: 1 });
  });
});
