/**
 * The presenter demo's build check, used by scripts/build.mjs (docs/presenter/04-hosting.md). Kept apart so it
 * can be tested without running a build.
 */

/** The shared work-in-progress backend. Keep convex/lib/presenter/identity.ts SHARED_WORK_DEPLOYMENTS the same. */
export const SHARED_WORK_DEPLOYMENTS = ["terrific-avocet-835"];
/** The live backend. Keep scripts/build.mjs and convex/lib/environment.ts the same. */
export const LIVE_DEPLOYMENTS = ["stoic-gazelle-731"];

/**
 * A presenter demo build (NEXT_PUBLIC_PRESENTER_DEMO=on) runs on the demo's own backend and nothing else. It is
 * refused when its address is missing, is the live backend or is the shared work-in-progress backend, and when
 * the deploy key it was given belongs to either. It never deploys a backend from the site build: the demo
 * backend is deployed on its own, with its own key, by a person. Returns the reason to refuse, or null.
 */
export function presenterDemoProblem(env, isLiveBackend) {
  if ((env.NEXT_PUBLIC_PRESENTER_DEMO ?? "").trim().toLowerCase() !== "on") return null;
  const url = (env.NEXT_PUBLIC_CONVEX_URL ?? "").trim();
  if (!url) return "NEXT_PUBLIC_CONVEX_URL is not set: a presenter demo build needs the demo backend's address.";
  if (isLiveBackend(url)) return "NEXT_PUBLIC_CONVEX_URL is the live backend. A presenter demo build may only use the demo's own backend.";
  const name = /^https?:\/\/([a-z0-9-]+)\.convex\.(?:cloud|site)/i.exec(url)?.[1]?.toLowerCase();
  if (name && SHARED_WORK_DEPLOYMENTS.includes(name)) return "NEXT_PUBLIC_CONVEX_URL is the shared work-in-progress backend. The demo needs its own deployment.";
  const keyName = /^[a-z]+:([a-z0-9-]+)\|/i.exec((env.CONVEX_DEPLOY_KEY ?? "").trim())?.[1]?.toLowerCase();
  if (keyName && (LIVE_DEPLOYMENTS.includes(keyName) || SHARED_WORK_DEPLOYMENTS.includes(keyName))) return "CONVEX_DEPLOY_KEY belongs to the live or the shared backend. Remove it from the demo project.";
  return null;
}

/**
 * The sandbox build (NEXT_PUBLIC_SANDBOX=on, sandbox.selestial.io: docs/environments/02-sandbox.md) runs on the
 * sandbox's own backend and nothing else, by the same rules as the demo build. A build that claims to be both the
 * demo and the sandbox is refused: a site is one or the other. Returns the reason to refuse, or null.
 */
export function sandboxBuildProblem(env, isLiveBackend) {
  const sandbox = (env.NEXT_PUBLIC_SANDBOX ?? "").trim().toLowerCase() === "on";
  const demo = (env.NEXT_PUBLIC_PRESENTER_DEMO ?? "").trim().toLowerCase() === "on";
  if (!sandbox) return null;
  if (demo) return "NEXT_PUBLIC_SANDBOX and NEXT_PUBLIC_PRESENTER_DEMO are both on. A site is the demo or the sandbox, never both.";
  const url = (env.NEXT_PUBLIC_CONVEX_URL ?? "").trim();
  if (!url) return "NEXT_PUBLIC_CONVEX_URL is not set: a sandbox build needs the sandbox backend's address.";
  if (isLiveBackend(url)) return "NEXT_PUBLIC_CONVEX_URL is the live backend. A sandbox build may only use the sandbox's own backend.";
  const name = /^https?:\/\/([a-z0-9-]+)\.convex\.(?:cloud|site)/i.exec(url)?.[1]?.toLowerCase();
  if (name && SHARED_WORK_DEPLOYMENTS.includes(name)) return "NEXT_PUBLIC_CONVEX_URL is the shared work-in-progress backend. The sandbox needs its own deployment.";
  const keyName = /^[a-z]+:([a-z0-9-]+)\|/i.exec((env.CONVEX_DEPLOY_KEY ?? "").trim())?.[1]?.toLowerCase();
  if (keyName && (LIVE_DEPLOYMENTS.includes(keyName) || SHARED_WORK_DEPLOYMENTS.includes(keyName))) return "CONVEX_DEPLOY_KEY belongs to the live or the shared backend. Remove it from the sandbox project.";
  return null;
}
