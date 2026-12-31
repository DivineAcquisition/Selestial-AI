#!/usr/bin/env node
/**
 * Run by `npx convex deploy --cmd` on the production build and on a Preview build that holds a preview
 * deploy key (scripts/build.mjs). Convex runs this command BEFORE it
 * type-checks or pushes anything, and pushes only if it exits 0; Vercel publishes only after the whole build
 * exits 0. So this is where the release gate sits:
 *
 *   1. it makes sure the app connects on the deployment's own client address (scripts/convex-address.mjs);
 *   2. it starts `next build` AND the release gate (scripts/release-gate.mjs) at the same time, so the site
 *      compiles while CI is still checking the commit;
 *   3. it exits 0 only when both succeeded. A gate that fails (a failed, cancelled or missing check, a timeout, a
 *      superseded commit) stops the build at once, and nothing is pushed or published.
 *
 * Timings go to SELESTIAL_TIMINGS_FILE for build.mjs's release report. See docs/foundation/10-delivery-pipeline.md.
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

import { clientAddress } from "./convex-address.mjs";
import { deployKeyKind, isLiveBackend, previewBackendProblem } from "./preview-build.mjs";
import { gateSettings, waitForChecks } from "./release-gate.mjs";

const started = Date.now();
const timings = { startedAt: started };
const record = (extra) => {
  Object.assign(timings, extra);
  if (process.env.SELESTIAL_TIMINGS_FILE) {
    try {
      writeFileSync(process.env.SELESTIAL_TIMINGS_FILE, JSON.stringify(timings));
    } catch {
      // The report is a convenience; it never decides a release.
    }
  }
};

const chosen = await clientAddress({ given: process.env.NEXT_PUBLIC_CONVEX_URL, deployKey: process.env.CONVEX_DEPLOY_KEY, fallbackName: process.env.SELESTIAL_PRODUCTION_DEPLOYMENT, fetchImpl: fetch });
for (const line of chosen.log) console.log(line);
const previewDeploy = process.env.VERCEL_ENV === "preview" && deployKeyKind(process.env.CONVEX_DEPLOY_KEY) === "preview";
if (previewDeploy) {
  // A preview key does not name a deployment, so clientAddress cannot fall back to one. Convex still
  // hands --cmd the preview deployment's own address; that address is enough if it is not production.
  const previewUrl = (chosen.url ?? process.env.NEXT_PUBLIC_CONVEX_URL ?? "").trim().replace(/\/+$/, "");
  const previewProblem = previewBackendProblem(previewUrl, isLiveBackend);
  if (previewProblem) {
    console.error(`Preview build refused: ${previewProblem}`);
    process.exit(1);
  }
  chosen.url = previewUrl;
}
if (!chosen.url) process.exit(1);

// The gate runs on every production build. Only scripts/build.mjs's emergency bypass (inside waitForChecks) skips it.
const gated = process.env.VERCEL_ENV === "production";

let child;
const build = new Promise((resolve) => {
  const at = Date.now();
  // Its own process group, so a failed gate can stop the whole build (npx and the Next.js workers under it).
  child = spawn("npx", ["next", "build"], { stdio: "inherit", detached: true, env: { ...process.env, NEXT_PUBLIC_CONVEX_URL: chosen.url } });
  child.on("exit", (code, signal) => resolve({ ok: code === 0, code, signal, ms: Date.now() - at, endedAt: Date.now() }));
  child.on("error", (error) => resolve({ ok: false, code: 1, error: error.message, ms: Date.now() - at, endedAt: Date.now() }));
});

const gate = gated ? waitForChecks(gateSettings()).then((result) => ({ ...result, endedAt: Date.now() })) : Promise.resolve({ ok: true, outcome: "not gated", waitedMs: 0, polls: 0, requests: 0, endedAt: Date.now() });

// Whichever finishes first: a failed gate stops the build immediately (and frees the build machine).
const first = await Promise.race([build.then((result) => ({ kind: "build", result })), gate.then((result) => ({ kind: "gate", result }))]);
if (first.kind === "gate" && !first.result.ok) {
  record({ gate: first.result });
  try {
    if (child?.pid) process.kill(-child.pid, "SIGTERM");
  } catch {
    child?.kill("SIGTERM");
  }
  console.error(`Production build stopped by the release gate: ${first.result.reason} Nothing was deployed; the previous site and backend stay live.`);
  process.exit(1);
}
if (first.kind === "build" && !first.result.ok) {
  record({ build: first.result });
  console.error(`The site did not build (exit ${first.result.code ?? first.result.signal}). Nothing was deployed; the previous site and backend stay live.`);
  process.exit(1);
}

const [built, gateResult] = await Promise.all([build, gate]);
record({ build: built, gate: gateResult });
if (!built.ok) {
  console.error(`The site did not build (exit ${built.code ?? built.signal}). Nothing was deployed; the previous site and backend stay live.`);
  process.exit(1);
}
if (!gateResult.ok) {
  console.error(`Production build stopped by the release gate: ${gateResult.reason} Nothing was deployed; the previous site and backend stay live.`);
  process.exit(1);
}
if (gated) console.log(`Release gate passed after ${Math.round(gateResult.waitedMs / 1000)}s; the site build took ${Math.round(built.ms / 1000)}s alongside it. Pushing the backend next.`);
process.exit(0);
