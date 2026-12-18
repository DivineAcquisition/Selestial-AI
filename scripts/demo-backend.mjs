/**
 * Deploys the presenter demo's backend (docs/environments/01-demo.md, 05-release.md). Run by the "Demo backend"
 * workflow when `release/demo` moves, with the demo's own deploy key and nothing else. The demo runs on the development
 * deployment of its own Convex project, `selestial-demo` (a production key of that project is accepted too):
 *
 *   CONVEX_DEPLOY_KEY=<the demo deployment's key> DEMO_PRESENTERS=<emails> node scripts/demo-backend.mjs
 *
 * It refuses a key that is not a development or production deploy key, or that belongs to the live or the shared backend. It sets the
 * demo's settings on that deployment (identity, addresses, sign-in issuer, bootstrap Founders), makes the two link
 * secrets once if they are missing (new random values, never printed and never copied from anywhere), then deploys.
 * Provider credentials are never set here: the demo refuses every outside service.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { LIVE_DEPLOYMENTS, SHARED_WORK_DEPLOYMENTS } from "./presenter-demo-build.mjs";

export const DEMO_ORIGIN = "https://demo.selestial.io";
/** The "Selestial Demo" Clerk application's production instance (invitation only). */
export const DEMO_CLERK_ISSUER = "https://clerk.demo.selestial.io";
/** Made once per deployment when missing, and never replaced: links already sent keep working. */
export const GENERATED_SECRETS = ["ACTION_LINK_SECRET", "PUBLIC_FORM_SECRET"];

/**
 * What to set on the demo deployment, or why not. `env` holds CONVEX_DEPLOY_KEY and DEMO_PRESENTERS (optional when the
 * deployment already has them). Returns { problem } or { deployment, settings }.
 */
export function demoBackendPlan(env) {
  const key = (env.CONVEX_DEPLOY_KEY ?? "").trim();
  if (!key) return { problem: "CONVEX_DEPLOY_KEY is not set. Add the selestial-demo project's development deploy key as the repository secret CONVEX_DEMO_DEPLOY_KEY." };
  const match = /^([a-z-]+):([a-z0-9-]+)\|/i.exec(key);
  if (!match) return { problem: "CONVEX_DEPLOY_KEY is not a deploy key for one deployment (expected dev:<name>|… or prod:<name>|…)." };
  const [, kind, raw] = match;
  const deployment = raw.toLowerCase();
  if (!["dev", "prod"].includes(kind.toLowerCase())) return { problem: `CONVEX_DEPLOY_KEY is a ${kind} key. The demo runs on one deployment of its own project: use its development deploy key.` };
  if (LIVE_DEPLOYMENTS.includes(deployment)) return { problem: "CONVEX_DEPLOY_KEY belongs to the live backend. The demo needs its own deployment." };
  if (SHARED_WORK_DEPLOYMENTS.includes(deployment)) return { problem: "CONVEX_DEPLOY_KEY belongs to the shared work-in-progress backend. The demo needs its own deployment." };
  const presenters = (env.DEMO_PRESENTERS ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  if (presenters.some((email) => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email))) return { problem: "DEMO_PRESENTERS must be email addresses separated by commas." };
  const settings = {
    PRESENTER_DEMO: "on",
    DEMO_DEPLOYMENT: deployment,
    CLERK_JWT_ISSUER_DOMAIN: DEMO_CLERK_ISSUER,
    LINK_ORIGIN: DEMO_ORIGIN,
    SITE_ORIGIN: DEMO_ORIGIN,
    APP_ORIGIN: DEMO_ORIGIN,
    ...(presenters.length ? { DEMO_PRESENTERS: presenters.join(",") } : {}),
  };
  return { deployment, kind: kind.toLowerCase(), settings };
}

function convex(args, { quiet = false } = {}) {
  return execFileSync("npx", ["convex", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", quiet ? "pipe" : "inherit"] });
}

/** The names of the deployment's settings that have a value. Values are read only to drop them, never printed. */
function namesSet() {
  return new Set(
    convex(["env", "list"], { quiet: true })
      .split("\n")
      .map((line) => /^([A-Z][A-Z0-9_]*)=(.+)$/.exec(line.trim()))
      .filter(Boolean)
      .map((match) => match[1]),
  );
}

function main() {
  const plan = demoBackendPlan(process.env);
  if (plan.problem) {
    console.error(`Demo backend: refused. ${plan.problem}`);
    process.exit(1);
  }
  const { deployment, kind, settings } = plan;
  console.log(`Demo backend: ${deployment} (https://${deployment}.convex.cloud).`);
  const existing = namesSet();
  if (!settings.DEMO_PRESENTERS && !existing.has("DEMO_PRESENTERS")) {
    console.error("Demo backend: refused. DEMO_PRESENTERS is not set on the deployment; set the repository variable DEMO_PRESENTERS to the bootstrap Founders' emails.");
    process.exit(1);
  }
  for (const [name, value] of Object.entries(settings)) {
    convex(["env", "set", name, value], { quiet: true });
    console.log(`  ${name}: set${name === "DEMO_PRESENTERS" ? ` (${value.split(",").length} address(es))` : ` to ${value}`}`);
  }
  for (const name of GENERATED_SECRETS) {
    if (existing.has(name)) {
      console.log(`  ${name}: already set, kept`);
      continue;
    }
    const value = randomBytes(32).toString("hex");
    if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${value}`);
    convex(["env", "set", name, value], { quiet: true });
    console.log(`  ${name}: made (a new random value, not shown)`);
  }
  // A development deployment takes a one-off push; a production one a deploy.
  execFileSync("npx", kind === "dev" ? ["convex", "dev", "--once"] : ["convex", "deploy", "--yes"], { stdio: "inherit" });
  console.log(`Demo backend deployed. The selestial-demo site uses NEXT_PUBLIC_CONVEX_URL=https://${deployment}.convex.cloud and NEXT_PUBLIC_CONVEX_SITE_URL=https://${deployment}.convex.site.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
