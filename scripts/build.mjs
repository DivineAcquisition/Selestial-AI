#!/usr/bin/env node
/**
 * The build. On Vercel's production build (a merge to main), when the project holds the live backend's
 * deploy key, the Convex backend is deployed in the same step as the site. The order is Convex's, not ours
 * (`npx convex deploy --cmd`): it runs the site build FIRST, with the live backend's address, and only if
 * that succeeds type-checks and pushes the functions and schema. Vercel publishes the site after this
 * script exits. So:
 *
 *  - a site that does not build pushes nothing; a backend that fails its type or schema check fails the
 *    build, and the site that was just built is not published;
 *  - the new backend is live BEFORE the new site: for a minute or two, and for every tab already open, the
 *    previous site calls the new backend. Every release must keep its functions compatible with the previous
 *    site: never remove or rename a function or a required argument in the same release as the site change
 *    that stops using it, and keep schema changes additive. See docs/foundation/06-deployments.md.
 *
 * Everywhere else (preview builds, local builds, CI, or production without the key) it is the plain
 * `next build` it always was. A preview never deploys a backend, even if the key is visible to it,
 * because only `main` may change what the live site runs on. See docs/foundation/06-deployments.md.
 */
import { spawnSync } from "node:child_process";

import { presenterDemoProblem } from "./presenter-demo-build.mjs";
import { gateSettings, waitForChecks } from "./release-gate.mjs";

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
const key = process.env.CONVEX_DEPLOY_KEY?.trim();

// A presenter demo build runs on the demo's own backend only (scripts/presenter-demo-build.mjs).
const demoProblem = presenterDemoProblem(process.env, isLiveBackend);
if (demoProblem) {
  console.error(`Presenter demo build refused: ${demoProblem}`);
  process.exit(1);
}
const demoBuild = (process.env.NEXT_PUBLIC_PRESENTER_DEMO ?? "").trim().toLowerCase() === "on";

const run = (command, args) => {
  const result = spawnSync(command, args, { stdio: "inherit", env: process.env });
  process.exit(result.status ?? 1);
};

/**
 * A preview must never read or write the live record. Vercel gives previews the production backend address
 * unless its Preview setting says otherwise, so a preview built against the live backend is built with no
 * backend at all: its signed-in and link pages say Selestial isn't available, and nothing reaches real data.
 * Point Preview's NEXT_PUBLIC_CONVEX_URL at the test backend to get working previews.
 */
if (process.env.VERCEL_ENV === "preview" && isLiveBackend(process.env.NEXT_PUBLIC_CONVEX_URL)) {
  console.log("Preview build: NEXT_PUBLIC_CONVEX_URL is the live backend, so it is left out. This preview shows no live data.");
  delete process.env.NEXT_PUBLIC_CONVEX_URL;
  delete process.env.NEXT_PUBLIC_CONVEX_SITE_URL;
}

if (demoBuild) {
  console.log("Presenter demo build: building the site only, against the demo's own backend. The backend is deployed separately.");
  run("npx", ["next", "build"]);
} else if (production && key) {
  // Nothing goes live until this exact commit's required CI checks have passed (scripts/release-gate.mjs).
  const gate = await waitForChecks(gateSettings());
  if (!gate.ok) {
    console.error(`Production build stopped by the release gate: ${gate.reason} Nothing was deployed; the previous site and backend stay live.`);
    process.exit(1);
  }
  console.log("Production build: building the site, then deploying the Convex backend it was built for.");
  // The app's own connection always uses the deployment's own address, never a custom domain (scripts/convex-address.mjs).
  process.env.SELESTIAL_PRODUCTION_DEPLOYMENT = PRODUCTION_DEPLOYMENTS[0];
  const deployed = spawnSync("npx", ["convex", "deploy", "--cmd", "node scripts/next-build.mjs", "--cmd-url-env-var-name", "NEXT_PUBLIC_CONVEX_URL"], { stdio: "inherit", env: process.env });
  if (deployed.status === 0) {
    // Launch's first public release (convex/subscriptions.ts launchEssentialsOnce). A no-op once Launch has ever been
    // public; a failure here is reported and never fails a deploy that already went live.
    const launched = spawnSync("npx", ["convex", "run", "subscriptions:launchEssentialsOnce", "{}"], { stdio: "inherit", env: process.env });
    if (launched.status !== 0) console.warn("Launch's one-time release did not run; staff can release it in Staff › Subscriptions › Releases.");
  }
  process.exit(deployed.status ?? 1);
} else {
  if (production) console.log("Production build without CONVEX_DEPLOY_KEY: building the site only. The backend is not deployed.");
  else if (key) console.log(`Not a production build (${process.env.VERCEL_ENV ?? "local"}): the backend is not deployed.`);
  run("npx", ["next", "build"]);
}
