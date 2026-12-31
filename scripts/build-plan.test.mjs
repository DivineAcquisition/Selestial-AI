import { describe, expect, it } from "vitest";

import { buildPlan, releaseReport } from "./build-plan.mjs";

const SHA = "a".repeat(40);
const productionEnv = (extra = {}) => ({ VERCEL_ENV: "production", CONVEX_DEPLOY_KEY: "prod:stoic-gazelle-731|key", VERCEL_GIT_COMMIT_SHA: SHA, VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r", ...extra });

describe("what each kind of build checks", () => {
  it("production skips both type checks only because the release gate requires CI's aggregate on this commit", () => {
    expect(buildPlan(productionEnv())).toMatchObject({ kind: "production", typecheck: "skip", convexTypecheck: "disable" });
  });

  it("production checks types itself under the emergency bypass: no CI result vouches for that commit", () => {
    expect(buildPlan(productionEnv({ RELEASE_GATE_BYPASS: SHA }))).toMatchObject({ typecheck: "run", convexTypecheck: "enable" });
  });

  it("production checks types itself when the gate cannot be set up", () => {
    expect(buildPlan(productionEnv({ VERCEL_GIT_COMMIT_SHA: "" }))).toMatchObject({ typecheck: "run", convexTypecheck: "enable" });
  });

  it("production checks what the gate's required checks do not cover", () => {
    expect(buildPlan(productionEnv({ RELEASE_GATE_CHECKS: "Lint" }))).toMatchObject({ typecheck: "run", convexTypecheck: "enable" });
    expect(buildPlan(productionEnv({ RELEASE_GATE_CHECKS: "Type-check the app" }))).toMatchObject({ typecheck: "skip", convexTypecheck: "enable" });
  });

  it("production without the deploy key, and presenter demos, always check types", () => {
    expect(buildPlan({ VERCEL_ENV: "production" })).toMatchObject({ typecheck: "run" });
    expect(buildPlan(productionEnv({ NEXT_PUBLIC_PRESENTER_DEMO: "on" }))).toMatchObject({ kind: "demo", typecheck: "run" });
  });

  it("the sandbox leaves types to CI, and its switch never loosens a build that holds a deploy key", () => {
    expect(buildPlan({ VERCEL_ENV: "production", NEXT_PUBLIC_SANDBOX: "on" })).toMatchObject({ kind: "sandbox", typecheck: "skip" });
    expect(buildPlan({ VERCEL_ENV: "production", NEXT_PUBLIC_SANDBOX: "off" })).toMatchObject({ kind: "production-no-key", typecheck: "run" });
    expect(buildPlan(productionEnv({ NEXT_PUBLIC_SANDBOX: "on" }))).toEqual(buildPlan(productionEnv()));
    expect(buildPlan({ VERCEL_ENV: "production", NEXT_PUBLIC_SANDBOX: "on", NEXT_PUBLIC_PRESENTER_DEMO: "on" })).toMatchObject({ kind: "demo", typecheck: "run" });
  });

  it("keeps previews apart from production: type check opt-in, never the production deploy path", () => {
    expect(buildPlan({ VERCEL_ENV: "preview", CONVEX_DEPLOY_KEY: "preview:team:project|y" })).toMatchObject({ kind: "preview", typecheck: "skip" });
    expect(buildPlan({ VERCEL_ENV: "preview", CONVEX_DEPLOY_KEY: "prod:x|y" })).toMatchObject({ kind: "preview", typecheck: "skip" });
    expect(buildPlan({ VERCEL_ENV: "preview", SELESTIAL_PREVIEW_TYPECHECK: "on" })).toMatchObject({ typecheck: "run" });
    expect(buildPlan({ VERCEL_ENV: "preview" }).convexTypecheck).toBeUndefined();
  });

  it("leaves CI and local builds as the caller set them", () => {
    expect(buildPlan({})).toMatchObject({ kind: "local", typecheck: "inherit" });
  });
});

describe("the release report in the build log", () => {
  it("shows each stage, the critical path and the slowest stage", () => {
    const t = { scriptStartedAt: 0, gate: { waitedMs: 240_000, outcome: "passed", polls: 40, requests: 45, endedAt: 250_000 }, build: { ms: 60_000, endedAt: 70_000 }, deployEndedAt: 270_000 };
    const report = releaseReport(t, { sha: SHA, typecheck: "skip", convexTypecheck: "disable" });
    expect(report).toContain("Release gate");
    expect(report).toContain("4m 00s");
    expect(report).toContain("skipped, proved by CI");
    expect(report).toMatch(/CI is the critical path/);
    expect(report).toMatch(/Slowest stage: Release gate/);
  });

  it("copes with a build that stopped early", () => {
    expect(releaseReport({}, {})).toContain("n/a");
  });
});
