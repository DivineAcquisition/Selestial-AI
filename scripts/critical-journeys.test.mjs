import { existsSync, readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { cleanEnv, plan, unknownOptions } from "./critical-journeys.mjs";
import { MANUAL_CHECKS } from "./release-readiness.mjs";

describe("the local critical journeys", () => {
  it("start with none of this shell's keys", () => {
    const kept = cleanEnv({ PATH: "/bin", HOME: "/root", CONVEX_PROD_DEPLOY_KEY: "x", CONVEX_DEV_URL: "x", STRIPE_SECRET_KEY: "x", GH_TOKEN: "x", CLERK_SECRET_KEY: "x", SOME_API_KEY: "x", FILE_SCAN_TOKEN: "x", VERCEL_ENV: "production", NEXT_PUBLIC_CONVEX_URL: "x", BOOKING_KEEP_BUILD: "1", STRESS: "2" });
    expect(Object.keys(kept).sort()).toEqual(["BOOKING_KEEP_BUILD", "HOME", "PATH", "STRESS"]);
  });

  it("name files that exist, run the browser suites unless asked not to, and stress only when asked", () => {
    const files = (args) => plan(args).flatMap((suite) => suite.args).filter((arg) => arg.includes("/"));
    for (const file of files(["--stress"])) expect(existsSync(file), file).toBe(true);
    expect(files([])).toHaveLength(4);
    expect(files(["--quick"])).toHaveLength(2);
    expect(files(["--stress"])).toHaveLength(5);
  });

  it("starts nothing for an option it doesn't know", () => {
    expect(unknownOptions(["--quick", "--stress"])).toEqual([]);
    expect(unknownOptions(["--help", "--quick"])).toEqual(["--help"]);
  });
});

describe("the browser suites, in CI and by hand", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  const byHand = readFileSync(".github/workflows/browser-journeys.yml", "utf8");
  // Every folder under tests/ with a runner of its own. tests/sandbox calls real test accounts, so it is never started here.
  // tests/collab's config is only the backend its own runner serves pages from, and CI starts that runner on every pull request.
  const suites = readdirSync("tests", { withFileTypes: true }).filter((row) => row.isDirectory() && existsSync(`tests/${row.name}/vitest.config.ts`)).map((row) => row.name).filter((name) => name !== "sandbox" && name !== "collab");

  it("don't include the agents' conversations, because CI runs those", () => {
    expect(ci).toMatch(/^\s+run: node tests\/collab\/run\.mjs/m);
  });

  it("are each either in CI or left out of it, and the release summary says which were left out", () => {
    const leftOut = { stress: /Crowds on the booking pages/, load: /ten thousand applicants/ };
    expect(suites.sort()).toEqual(["booking", "journey", "load", "stress"]);
    for (const name of suites) {
      expect(byHand, name).toContain(`tests/${name}/vitest.config.ts`);
      expect(ci.includes(`tests/${name}/vitest.config.ts`), name in leftOut ? `${name} runs in CI now: take it out of what the summary says CI leaves out` : `CI must run ${name}`).toBe(!(name in leftOut));
      if (name in leftOut) expect(MANUAL_CHECKS.some(([words]) => leftOut[name].test(words)), name).toBe(true);
    }
  });

  it("hold no secret, no schedule and nothing that could deploy", () => {
    expect(byHand).not.toMatch(/secrets\./);
    expect(byHand).not.toMatch(/schedule:|pull_request|push:/);
    expect(byHand).toContain("CONVEX_DEPLOY_KEY:-");
    expect(byHand).not.toContain("tests/sandbox");
  });
});
