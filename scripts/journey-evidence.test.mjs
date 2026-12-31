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
    expect(verify("journeys", report("journeys", { results: passing(MIN_CHECKS.journeys - 1) })).reason).toMatch(/only 12 of at least 13/);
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
  const journeys = workflow.slice(workflow.indexOf("  journeys:"));

  // Without the key the job does not start (a skipped job, never a pass) and Release readiness reports missing
  // configuration; once started it fails closed: preflight first, then `verify` on SHA-bound reports
  // (scripts/release-readiness.test.mjs covers the wiring between the jobs).
  it("runs both journey scripts with their reports, then proves they ran on this commit", () => {
    expect(journeys).toContain("BACKEND_JOURNEYS_REPORT=journeys.json node tests/backend/journeys.mjs --configure");
    expect(journeys).toContain("REDESIGN_JOURNEYS_REPORT=redesign-journeys.json node tests/backend/redesign-journeys.mjs");
    expect(journeys).toContain("node scripts/journey-evidence.mjs preflight");
    expect(journeys).toContain("node scripts/journey-evidence.mjs verify journeys.json redesign-journeys.json");
    expect(journeys).not.toMatch(/backend journeys did not run/);
  });

  it("holds no deploy key and no production setting", () => {
    expect(workflow).not.toMatch(/CONVEX_DEPLOY_KEY:\s*\$\{\{/);
    expect(workflow).not.toMatch(/VERCEL_ENV:\s*production/);
  });

  it("signs journey people in, because a Backend API session reports a first factor that is never fresh", () => {
    const source = readFileSync("tests/backend/clerk-dev.mjs", "utf8");
    expect(source).toContain('"/sign_in_tokens"');
    expect(source).toContain("/v1/dev_browser");
    expect(source).toContain("__clerk_db_jwt");
    expect(source).not.toMatch(/api\("POST", "\/sessions"/);
  });

  it("starts the throwaway backend from Convex's current public image", () => {
    // ghcr.io/get-convex/convex-backend now answers denied; the image lives at ghcr.io/convex/convex-backend.
    expect(journeys).toContain("ghcr.io/convex/convex-backend:latest");
    expect(workflow).not.toContain("ghcr.io/get-convex/convex-backend");
  });

  it("sets CLERK_JWT_ISSUER_DOMAIN before deploying, because a new backend refuses code without it", () => {
    const setIssuer = journeys.indexOf("npx convex env set CLERK_JWT_ISSUER_DOMAIN none");
    const deploy = journeys.indexOf("npx convex deploy --yes --typecheck disable");
    expect(setIssuer).toBeGreaterThanOrEqual(0);
    expect(deploy).toBeGreaterThan(setIssuer);
  });
});
