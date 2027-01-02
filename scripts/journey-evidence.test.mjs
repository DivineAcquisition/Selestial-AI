import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { MAX_AGE_MS, MIN_CHECKS, preflight, testedSha, verifyReport } from "./journey-evidence.mjs";

const SHA = "ca2f592bb5906e94beee54c1beb43547822f45ba";
const NOW = Date.parse("2026-12-12T12:00:00Z");
const passing = (n) => Array.from({ length: n }, (_, i) => ({ name: `check ${i}`, ok: true }));
const report = (kind, extra = {}) => ({ kind, sha: SHA, at: new Date(NOW - 60_000).toISOString(), complete: true, results: passing(MIN_CHECKS[kind]), ...extra });
const verify = (kind, value, options = {}) => verifyReport(kind, value, { sha: SHA, now: NOW, ...options });

describe("journey evidence: the step CI runs", () => {
  it("knows every kind of report by its file's name, and no other", () => {
    const dir = mkdtempSync(join(tmpdir(), "evidence-"));
    const check = (file, value) => {
      writeFileSync(join(dir, file), JSON.stringify(value));
      const ran = spawnSync("node", ["scripts/journey-evidence.mjs", "verify", join(dir, file)], { encoding: "utf8", env: { ...process.env, GITHUB_SHA: SHA } });
      return [ran.status, ran.stdout + ran.stderr];
    };
    const at = new Date().toISOString();
    for (const kind of Object.keys(MIN_CHECKS)) expect(check(`${kind}.json`, report(kind, { at })), kind).toEqual([0, expect.stringContaining(`${kind}: ${MIN_CHECKS[kind]} checks passed`)]);
    expect(check("first-day.json", report("first-day", { at, results: passing(MIN_CHECKS["first-day"] - 1) }))).toEqual([1, expect.stringContaining("checks ran")]);
    expect(check("other.json", { ...report("first-day", { at }), kind: "other" })).toEqual([1, expect.stringContaining("nothing is known")]);
  });
});

describe("journey evidence: the development key", () => {
  it("refuses a missing, empty or whitespace key, so the job fails instead of passing without running", () => {
    for (const value of [undefined, "", "   "]) expect(preflight({ CLERK_SECRET_KEY: value })).toMatchObject({ ok: false, reason: expect.stringMatching(/not set/) });
  });

  it("refuses a production key and anything that is not a development key, without echoing it", () => {
    const live = preflight({ CLERK_SECRET_KEY: "sk_live_SECRETVALUE" });
    expect(live).toMatchObject({ ok: false, reason: expect.stringMatching(/production key/) });
    expect(live.reason).not.toContain("SECRETVALUE");
    expect(preflight({ CLERK_SECRET_KEY: "pk_test_abc" }).ok).toBe(false);
  });

  it("accepts a development key", () => {
    expect(preflight({ CLERK_SECRET_KEY: "sk_test_abc" })).toEqual({ ok: true });
  });

  it("fails the CLI step with no key, and prints no part of a key it refuses", () => {
    const run = (key) => spawnSync(process.execPath, ["scripts/journey-evidence.mjs", "preflight"], { encoding: "utf8", env: { PATH: process.env.PATH, ...(key === undefined ? {} : { CLERK_SECRET_KEY: key }) } });
    const missing = run(undefined);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toMatch(/not set/);
    const live = run("sk_live_SECRETVALUE");
    expect(live.status).toBe(1);
    expect(live.stdout + live.stderr).not.toContain("SECRETVALUE");
    expect(run("sk_test_x").status).toBe(0);
  });
});

describe("journey evidence: the reports", () => {
  it("passes complete, current, passing reports for this exact commit", () => {
    expect(verify("journeys", report("journeys"))).toMatchObject({ ok: true, checks: MIN_CHECKS.journeys });
    expect(verify("redesign-journeys", report("redesign-journeys"))).toMatchObject({ ok: true });
  });

  it("fails a missing, empty, unparseable or old-format report", () => {
    expect(verify("journeys", undefined).reason).toMatch(/no report/);
    expect(verify("journeys", "unparseable").reason).toMatch(/expected form/);
    expect(verify("journeys", report("journeys").results).reason).toMatch(/expected form/);
  });

  it("fails a report for another commit or another script, or when the commit under test is unknown", () => {
    expect(verify("journeys", report("journeys", { sha: "61c24db53e78949f6b46dbba2d488fdc64cc1022" })).reason).toMatch(/61c24db, not ca2f592/);
    expect(verify("journeys", report("redesign-journeys")).reason).toMatch(/not journeys/);
    expect(verifyReport("journeys", report("journeys"), { now: NOW }).reason).toMatch(/unknown/);
  });

  it("fails a stale or future-dated report", () => {
    expect(verify("journeys", report("journeys", { at: new Date(NOW - MAX_AGE_MS - 60_000).toISOString() })).reason).toMatch(/stale/);
    expect(verify("journeys", report("journeys", { at: new Date(NOW + 3_600_000).toISOString() })).reason).toMatch(/future/);
    expect(verify("journeys", report("journeys", { at: undefined })).reason).toMatch(/when/);
  });

  it("fails a partial run: not finished, or fewer checks than the script defines", () => {
    expect(verify("journeys", report("journeys", { complete: false })).reason).toMatch(/did not finish/);
    expect(verify("journeys", report("journeys", { results: passing(MIN_CHECKS.journeys - 1) })).reason).toMatch(/only 15 of at least 16/);
    expect(verify("journeys", report("journeys", { results: [] })).reason).toMatch(/only 0/);
  });

  it("fails when any check failed, naming it", () => {
    const results = passing(MIN_CHECKS.journeys);
    results[3] = { name: "a member of another company is refused", ok: false };
    expect(verify("journeys", report("journeys", { results })).reason).toMatch(/1 check\(s\) failed: a member of another company is refused/);
  });

  it("keeps the minimum in step with the checks each script defines", () => {
    for (const [kind, file] of [["journeys", "tests/backend/journeys.mjs"], ["redesign-journeys", "tests/backend/redesign-journeys.mjs"]]) {
      const defined = (readFileSync(file, "utf8").match(/await check\(/g) ?? []).length;
      expect(MIN_CHECKS[kind], kind).toBe(defined);
    }
    // A check named with the kind of link runs once for each of the four.
    const links = readFileSync("tests/backend/customer-links.mjs", "utf8");
    expect(MIN_CHECKS["customer-links"]).toBe((links.match(/await check\("/g) ?? []).length + 4 * (links.match(/await check\(`\$\{kind\}/g) ?? []).length);
    // Signing in by a link stands in for signing up on a machine without the key. Such a run writes no report.
    const day = readFileSync("tests/trial-owner/day.ts", "utf8");
    expect(MIN_CHECKS["first-day"]).toBe((day.match(/await step\("(?!sign in by link")/g) ?? []).length);
    expect(day).toContain("if (report && !signedInBy)");
  });

  it("verifies files from the CLI: fails on a missing file and passes good ones", () => {
    const dir = mkdtempSync(join(tmpdir(), "evidence-"));
    const env = { PATH: process.env.PATH, GITHUB_SHA: SHA };
    const fresh = (kind) => ({ ...report(kind), at: new Date().toISOString() });
    writeFileSync(join(dir, "journeys.json"), JSON.stringify(fresh("journeys")));
    const missing = spawnSync(process.execPath, ["scripts/journey-evidence.mjs", "verify", join(dir, "journeys.json"), join(dir, "redesign-journeys.json")], { encoding: "utf8", env });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toMatch(/redesign-journeys: no report/);
    writeFileSync(join(dir, "redesign-journeys.json"), JSON.stringify(fresh("redesign-journeys")));
    const good = spawnSync(process.execPath, ["scripts/journey-evidence.mjs", "verify", join(dir, "journeys.json"), join(dir, "redesign-journeys.json")], { encoding: "utf8", env });
    expect(good.status, good.stderr).toBe(0);
  });

  it("binds a report to CI's commit first, then the checkout's", () => {
    expect(testedSha({ GITHUB_SHA: SHA.toUpperCase() }, () => "other")).toBe(SHA);
    expect(testedSha({}, () => `${SHA}\n`)).toBe(SHA);
    expect(testedSha({}, () => null)).toBeNull();
  });
});

describe("the CI workflow", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const journeys = workflow.slice(workflow.indexOf("\n  journeys:\n"), workflow.indexOf("\n  first-day:\n"));

  // Without the key the job does not start (a skipped job, never a pass) and Release readiness reports missing
  // configuration; once started it fails closed: preflight first, then `verify` on SHA-bound reports
  // (scripts/release-readiness.test.mjs covers the wiring between the jobs).
  it("runs both journey scripts with their reports, then proves they ran on this commit", () => {
    expect(journeys).toContain("BACKEND_JOURNEYS_REPORT=journeys.json node tests/backend/journeys.mjs --configure");
    expect(journeys).toContain("REDESIGN_JOURNEYS_REPORT=redesign-journeys.json node tests/backend/redesign-journeys.mjs");
    expect(journeys).toContain("CUSTOMER_LINKS_REPORT=customer-links.json node tests/backend/customer-links.mjs");
    expect(journeys).toContain("node scripts/journey-evidence.mjs preflight");
    expect(journeys).toContain("node scripts/journey-evidence.mjs verify journeys.json redesign-journeys.json customer-links.json");
    expect(journeys).not.toMatch(/backend journeys did not run/);
  });

  it("holds no deploy key and no production setting", () => {
    expect(workflow).not.toMatch(/CONVEX_DEPLOY_KEY:\s*\$\{\{/);
    expect(workflow).not.toMatch(/VERCEL_ENV:\s*production/);
  });

  it("starts the throwaway backend from the current Convex image, pinned to a commit", () => {
    expect(journeys).toMatch(/CONVEX_BACKEND_IMAGE: ghcr\.io\/convex\/convex-backend:[0-9a-f]{40}/);
    expect(journeys).toContain('docker pull "$CONVEX_BACKEND_IMAGE"');
    expect(journeys).toContain('"$CONVEX_BACKEND_IMAGE"');
    expect(journeys).not.toContain("ghcr.io/get-convex/convex-backend");
    expect(journeys).not.toMatch(/convex-backend:latest/);
    expect(journeys).toContain("curl -sf http://127.0.0.1:3210/version");
    expect(journeys).toContain("npx convex env set CLERK_JWT_ISSUER_DOMAIN none");
    expect(journeys.indexOf("npx convex env set CLERK_JWT_ISSUER_DOMAIN none")).toBeLessThan(journeys.indexOf("npx convex deploy --yes"));
    expect(journeys).toContain("npx convex deploy --yes --codegen disable --typecheck disable");
  });
});
