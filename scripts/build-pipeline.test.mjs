/**
 * The production build's order and exit codes, run for real with a stand-in `npx` (no Next.js, no Convex, no
 * network): what reaches Vercel's "publish" step decides what goes live, so every failure must exit non-zero.
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const SHA = "a".repeat(40);
const dir = mkdtempSync(join(tmpdir(), "build-pipeline-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(
  join(dir, "npx"),
  `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: process.argv.slice(2), pid: process.pid }) + "\\n");
if (process.env.FAKE_NPX === "hang") setTimeout(() => {}, 60000);
else if (process.argv[3] === "run" && process.env.FAKE_NPX_RUN) process.exit(Number(process.env.FAKE_NPX_RUN));
else process.exit(Number(process.env.FAKE_NPX ?? 0));
`,
);
chmodSync(join(dir, "npx"), 0o755);

let n = 0;
function env(extra) {
  const log = join(dir, `log-${++n}.jsonl`);
  writeFileSync(log, "");
  // A clean environment: only what the scenario names, the stand-in npx first on PATH.
  return { log, env: { PATH: `${dir}:${process.env.PATH}`, HOME: process.env.HOME ?? dir, FAKE_LOG: log, NEXT_TELEMETRY_DISABLED: "1", ...extra } };
}
const calls = (log) => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
const node = (script, scenario) => spawnSync("node", [script], { env: scenario.env, encoding: "utf8", timeout: 60_000 });
const production = { VERCEL_ENV: "production", CONVEX_DEPLOY_KEY: "prod:stoic-gazelle-731|not-a-real-key", VERCEL_GIT_COMMIT_SHA: SHA, VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r", VERCEL_GIT_COMMIT_REF: "main" };

describe("scripts/build.mjs on a production build", () => {
  it("hands the site build and the release gate to Convex's --cmd, with type checks proved by CI", () => {
    const scenario = env({ ...production, FAKE_NPX: "0" });
    const result = node("scripts/build.mjs", scenario);
    expect(result.status).toBe(0);
    const [call] = calls(scenario.log);
    expect(call.args.slice(0, 4)).toEqual(["convex", "deploy", "--cmd", "node scripts/next-build.mjs"]);
    expect(call.args).toEqual(expect.arrayContaining(["--typecheck", "disable", "--message", `Vercel production build of ${SHA.slice(0, 12)}`]));
    expect(result.stdout).toContain("Release report");
  });

  it("fails the build when the Convex deploy fails, so Vercel publishes nothing and the previous release stays live", () => {
    const scenario = env({ ...production, FAKE_NPX: "1" });
    expect(node("scripts/build.mjs", scenario).status).toBe(1);
    // Launch's one-time release runs only after a deploy that went live.
    expect(calls(scenario.log).map((call) => call.args[1])).toEqual(["deploy"]);
  });

  it("runs Launch's one-time release after the backend deploys, and never fails a live deploy over it", () => {
    const released = env({ ...production, FAKE_NPX: "0" });
    expect(node("scripts/build.mjs", released).status).toBe(0);
    expect(calls(released.log).map((call) => call.args)[1]).toEqual(["convex", "run", "subscriptions:launchEssentialsOnce", "{}"]);

    const failed = env({ ...production, FAKE_NPX: "0", FAKE_NPX_RUN: "1" });
    const result = node("scripts/build.mjs", failed);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("Launch's one-time release did not run");
  });

  it("checks the backend's types itself when the gate is bypassed", () => {
    const scenario = env({ ...production, RELEASE_GATE_BYPASS: SHA, FAKE_NPX: "0" });
    node("scripts/build.mjs", scenario);
    expect(calls(scenario.log)[0].args).toEqual(expect.arrayContaining(["--typecheck", "enable"]));
  });

  it("never deploys a backend from a preview that holds the production key", () => {
    const scenario = env({ ...production, VERCEL_ENV: "preview", FAKE_NPX: "0" });
    const result = node("scripts/build.mjs", scenario);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/preview deploy key/);
    expect(calls(scenario.log)).toEqual([]);
  });

  it("deploys a Convex preview deployment when Preview holds a preview deploy key", () => {
    const scenario = env({ VERCEL_ENV: "preview", CONVEX_DEPLOY_KEY: "preview:selestial:selestial-ai|not-a-real-key", VERCEL_GIT_COMMIT_SHA: SHA, FAKE_NPX: "0" });
    expect(node("scripts/build.mjs", scenario).status).toBe(0);
    const [call] = calls(scenario.log);
    expect(call.args.slice(0, 4)).toEqual(["convex", "deploy", "--cmd", "node scripts/next-build.mjs"]);
    expect(call.args).toEqual(expect.arrayContaining(["--cmd-url-env-var-name", "NEXT_PUBLIC_CONVEX_URL", "--typecheck", "enable"]));
    expect(call.args.join(" ")).not.toMatch(/launchEssentialsOnce/);
  });

  it("refuses a preview Clerk production key before talking to Convex", () => {
    const scenario = env({ VERCEL_ENV: "preview", NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_live_example", FAKE_NPX: "0" });
    expect(node("scripts/build.mjs", scenario).status).toBe(1);
    expect(calls(scenario.log)).toEqual([]);
  });

  it("refuses a preview deploy key on Production, so the live backend is never replaced by a preview", () => {
    const scenario = env({ ...production, CONVEX_DEPLOY_KEY: "preview:selestial:selestial-ai|not-a-real-key", FAKE_NPX: "0" });
    expect(node("scripts/build.mjs", scenario).status).toBe(1);
    expect(calls(scenario.log)).toEqual([]);
  });

  it("passes a failed preview build through", () => {
    const scenario = env({ VERCEL_ENV: "preview", FAKE_NPX: "3" });
    expect(node("scripts/build.mjs", scenario).status).toBe(3);
  });
});

describe("scripts/next-build.mjs (inside Convex's --cmd)", () => {
  const address = { NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:9" };

  it("stops the site build at once when the release gate fails, and exits non-zero so nothing is pushed", async () => {
    // No commit SHA: the gate cannot be set up, which must stop the build, not wave it through.
    const scenario = env({ ...address, VERCEL_ENV: "production", VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r", FAKE_NPX: "hang" });
    const started = Date.now();
    const child = spawn("node", ["scripts/next-build.mjs"], { env: scenario.env });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const code = await new Promise((resolve) => child.on("exit", resolve));
    expect(code).toBe(1);
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(stderr).toMatch(/stopped by the release gate/);
    // The stand-in build (started, possibly not yet past start-up) was killed with its process group, not left
    // running on the build machine.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const running = spawnSync("ps", ["-eo", "args"], { encoding: "utf8" }).stdout.split("\n").filter((line) => line.includes(join(dir, "npx")));
    expect(running).toEqual([]);
    for (const build of calls(scenario.log)) expect(() => process.kill(build.pid, 0)).toThrow();
  });

  it("exits non-zero when the site does not build, and zero when it does (no gate outside production)", () => {
    expect(node("scripts/next-build.mjs", env({ ...address, VERCEL_ENV: "preview", FAKE_NPX: "2" })).status).toBe(1);
    expect(node("scripts/next-build.mjs", env({ ...address, VERCEL_ENV: "preview", FAKE_NPX: "0" })).status).toBe(0);
  });

  it("refuses to build a preview against the live backend or the sandbox", () => {
    const previewKey = { VERCEL_ENV: "preview", CONVEX_DEPLOY_KEY: "preview:selestial:selestial-ai|not-a-real-key", FAKE_NPX: "0" };
    expect(node("scripts/next-build.mjs", env({ ...previewKey, NEXT_PUBLIC_CONVEX_URL: "https://stoic-gazelle-731.convex.cloud" })).status).toBe(1);
    expect(node("scripts/next-build.mjs", env({ ...previewKey, NEXT_PUBLIC_CONVEX_URL: "https://terrific-avocet-835.convex.cloud" })).status).toBe(1);
    expect(node("scripts/next-build.mjs", env({ ...previewKey, NEXT_PUBLIC_CONVEX_URL: "https://happy-otter-123.convex.cloud" })).status).toBe(0);
  });

  it("with the emergency bypass for this exact commit, the build result alone decides", () => {
    const scenario = env({ ...address, ...production, CONVEX_DEPLOY_KEY: "", RELEASE_GATE_BYPASS: SHA, FAKE_NPX: "0" });
    const result = node("scripts/next-build.mjs", scenario);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("RELEASE GATE BYPASSED");
  });
});
