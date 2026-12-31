#!/usr/bin/env node
/**
 * The build. On Vercel's production build (a merge to main), when the project holds the live backend's
 * deploy key, the Convex backend is deployed in the same step as the site. The order is Convex's, not ours
 * (`npx convex deploy --cmd`): it runs the command FIRST, with the live backend's address, and only if
 * that succeeds bundles, checks and pushes the functions and schema. The command (scripts/next-build.mjs)
 * builds the site while the release gate waits for CI on this exact commit, and succeeds only when both have.
 * Vercel publishes the site after this script exits. So:
 *
 *  - nothing is pushed or published until CI has passed on this commit (scripts/release-gate.mjs);
 *  - a site that does not build pushes nothing; a backend that fails its schema check fails the
 *    build, and the site that was just built is not published;
 *  - the new backend is live BEFORE the new site: for a minute or two, and for every tab already open, the
 *    previous site calls the new backend. Every release must keep its functions compatible with the previous
 *    site: never remove or rename a function or a required argument in the same release as the site change
 *    that stops using it, and keep schema changes additive. See docs/foundation/06-deployments.md.
 *
 * A Vercel Preview build with a Convex preview deploy key creates or updates that branch's own Convex
 * preview deployment and builds the site against it. A preview never deploys to the live backend, even
 * if a production key is visible to it. Without a preview key it is still the plain `next build`.
 * Local builds, CI, and production without the key stay a plain `next build`.
 * See docs/foundation/06-deployments.md.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildPlan, releaseReport } from "./build-plan.mjs";
import { presenterDemoProblem, sandboxBuildProblem } from "./presenter-demo-build.mjs";
import { deployKeyKind, previewBuildProblem, productionKeyProblem } from "./preview-build.mjs";

/** The live backend. Keep convex/lib/environment.ts's copy the same (convex/environment.test.ts checks). */
const PRODUCTION_DEPLOYMENTS = ["stoic-gazelle-731"];
/** Its custom domains. Keep convex/lib/environment.ts's DEPLOYMENT_DOMAINS the same (convex/environment.test.ts checks). */
const DEPLOYMENT_DOMAINS = { "api.selestial.io": "stoic-gazelle-731" };

/**
 * Whether an address belongs to the live backend, by either of its own addresses (<name>.convex.cloud or
 * <name>.convex.site) or a custom domain. The same rule as isLiveBackend() in src/lib/app/server-backend.ts.
 * On December 4, 2026 Preview's address was the live backend's .convex.site, which an earlier check
 * (.convex.cloud only) let through into a preview's browser code.
 */
function isLiveBackend(url) {
  const host = /^https?:\/\/([a-z0-9.-]+?)(?::\d+)?(?:\/.*)?$/i.exec((url ?? "").trim())?.[1].toLowerCase();
  if (!host) return false;
  const name = /^([a-z0-9-]+)\.convex\.(?:cloud|site)$/.exec(host)?.[1] ?? DEPLOYMENT_DOMAINS[host];
  return name !== undefined && PRODUCTION_DEPLOYMENTS.includes(name);
}

const production = process.env.VERCEL_ENV === "production";
const preview = process.env.VERCEL_ENV === "preview";
const key = process.env.CONVEX_DEPLOY_KEY?.trim();

const productionProblem = productionKeyProblem(process.env);
if (productionProblem) {
  console.error(`Production build refused: ${productionProblem}`);
  process.exit(1);
}
const previewProblem = previewBuildProblem(process.env);
if (previewProblem) {
  console.error(`Preview build refused: ${previewProblem}`);
  process.exit(1);
}

// A presenter demo build runs on the demo's own backend only (scripts/presenter-demo-build.mjs).
const demoProblem = presenterDemoProblem(process.env, isLiveBackend);
if (demoProblem) {
  console.error(`Presenter demo build refused: ${demoProblem}`);
  process.exit(1);
}
// So does a sandbox build, on the sandbox's own backend (docs/environments/02-sandbox.md).
const sandboxProblem = sandboxBuildProblem(process.env, isLiveBackend);
if (sandboxProblem) {
  console.error(`Sandbox build refused: ${sandboxProblem}`);
  process.exit(1);
}
const demoBuild = (process.env.NEXT_PUBLIC_PRESENTER_DEMO ?? "").trim().toLowerCase() === "on";
const sandboxSite = (process.env.NEXT_PUBLIC_SANDBOX ?? "").trim().toLowerCase() === "on";

const scriptStartedAt = Date.now();
const run = (command, args) => {
  const result = spawnSync(command, args, { stdio: "inherit", env: process.env });
  process.exit(result.status ?? 1);
};

// Whether `next build` and Convex check types here, or rely on CI's checks of this exact commit (scripts/build-plan.mjs).
const plan = buildPlan(process.env);
if (plan.typecheck === "skip") process.env.SELESTIAL_BUILD_TYPECHECK = "skip";
else if (plan.typecheck === "run") delete process.env.SELESTIAL_BUILD_TYPECHECK;
console.log(`Build: ${plan.kind}. Site type check ${process.env.SELESTIAL_BUILD_TYPECHECK === "skip" ? "skipped" : "runs here"}${plan.convexTypecheck ? `, backend type check ${plan.convexTypecheck === "disable" ? "skipped" : "runs here"}` : ""} (${plan.why}).`);

/**
 * A preview must never read or write the live record. Vercel may still give Preview the production backend
 * address, so that address is stripped before anything else. A preview with a Convex preview deploy key then
 * receives its own deployment's address from `npx convex deploy`. Without that key the preview is built with
 * no backend at all.
 */
if (process.env.VERCEL_ENV === "preview" && isLiveBackend(process.env.NEXT_PUBLIC_CONVEX_URL)) {
  console.log("Preview build: NEXT_PUBLIC_CONVEX_URL is the live backend, so it is left out. This preview shows no live data.");
  delete process.env.NEXT_PUBLIC_CONVEX_URL;
  delete process.env.NEXT_PUBLIC_CONVEX_SITE_URL;
}

// Whether Cloudflare knows this build's Turnstile secret (scripts/turnstile-secret-check.mjs). Silent while it's off.
if (spawnSync("node", ["scripts/turnstile-secret-check.mjs"], { stdio: "inherit", env: process.env }).status !== 0) process.exit(1);

if (demoBuild || sandboxSite) {
  console.log(`${demoBuild ? "Presenter demo" : "Sandbox"} build: building the site only, against its own backend. The backend is deployed separately.`);
  run("npx", ["next", "build"]);
} else if (preview && key && deployKeyKind(key) === "preview") {
  console.log("Preview build: deploying this branch's own Convex preview deployment, then building the site against it. Production is not touched.");
  const sha = process.env.VERCEL_GIT_COMMIT_SHA ?? "";
  const result = spawnSync(
    "npx",
    ["convex", "deploy", "--cmd", "node scripts/next-build.mjs", "--cmd-url-env-var-name", "NEXT_PUBLIC_CONVEX_URL", "--typecheck", "enable", "--message", `Vercel preview build of ${sha.slice(0, 12) || "an unknown commit"}`],
    { stdio: "inherit", env: process.env },
  );
  process.exit(result.status ?? 1);
} else if (production && key) {
  console.log("Production build: building the site while the release gate waits for CI, then deploying the Convex backend it was built for.");
  // The app's own connection always uses the deployment's own address, never a custom domain (scripts/convex-address.mjs).
  process.env.SELESTIAL_PRODUCTION_DEPLOYMENT = PRODUCTION_DEPLOYMENTS[0];
  const sha = process.env.VERCEL_GIT_COMMIT_SHA ?? "";
  const timingsFile = join(tmpdir(), `selestial-release-${process.pid}.json`);
  process.env.SELESTIAL_TIMINGS_FILE = timingsFile;
  // Nothing goes live until this exact commit's required CI checks have passed: scripts/next-build.mjs runs the
  // release gate inside --cmd, which Convex runs before it pushes anything.
  const result = spawnSync(
    "npx",
    ["convex", "deploy", "--cmd", "node scripts/next-build.mjs", "--cmd-url-env-var-name", "NEXT_PUBLIC_CONVEX_URL", "--typecheck", plan.convexTypecheck ?? "enable", "--message", `Vercel production build of ${sha.slice(0, 12) || "an unknown commit"}`],
    { stdio: "inherit", env: process.env },
  );
  const deployEndedAt = Date.now();
  if (result.status === 0) {
    // Launch's first public release (convex/subscriptions.ts launchEssentialsOnce). A no-op once Launch has ever been
    // public; a failure here is reported and never fails a deploy that already went live.
    const launched = spawnSync("npx", ["convex", "run", "subscriptions:launchEssentialsOnce", "{}"], { stdio: "inherit", env: process.env });
    if (launched.status !== 0) console.warn("Launch's one-time release did not run; staff can release it in Staff › Subscriptions › Releases.");
  }
  let timings = {};
  try {
    timings = JSON.parse(readFileSync(timingsFile, "utf8"));
    rmSync(timingsFile, { force: true });
  } catch {
    timings = {};
  }
  console.log(releaseReport({ ...timings, scriptStartedAt, deployEndedAt }, { sha, typecheck: process.env.SELESTIAL_BUILD_TYPECHECK === "skip" ? "skip" : "run", convexTypecheck: plan.convexTypecheck }));
  process.exit(result.status ?? 1);
} else {
  if (production) console.log("Production build without CONVEX_DEPLOY_KEY: building the site only. The backend is not deployed.");
  else if (preview) console.log("Preview build without a Convex preview deploy key: building the site only. Add a preview CONVEX_DEPLOY_KEY to give this pull request its own backend.");
  else if (key) console.log(`Not a production build (${process.env.VERCEL_ENV ?? "local"}): the backend is not deployed.`);
  run("npx", ["next", "build"]);
}
