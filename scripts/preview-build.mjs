/**
 * Guards for a Vercel Preview build (docs/foundation/06-deployments.md).
 *
 * A preview may deploy only to a Convex preview deployment of its own branch, never to production
 * (`stoic-gazelle-731`) or the shared sandbox (`terrific-avocet-835`). The production build path does
 * not call this: production still deploys only when VERCEL_ENV is production and CONVEX_DEPLOY_KEY is
 * the live backend's production key.
 */

/** Shared development backend, also the sandbox. Keep scripts/presenter-demo-build.mjs the same. */
export const SHARED_WORK_DEPLOYMENTS = ["terrific-avocet-835"];
/** The live backend. Keep convex/lib/environment.ts and scripts/build.mjs the same. */
export const PRODUCTION_DEPLOYMENTS = ["stoic-gazelle-731"];
export const DEPLOYMENT_DOMAINS = { "api.selestial.io": "stoic-gazelle-731" };

/** Whether an address belongs to the live backend. Same rule as scripts/build.mjs. */
export function isLiveBackend(url) {
  const host = /^https?:\/\/([a-z0-9.-]+?)(?::\d+)?(?:\/.*)?$/i.exec((url ?? "").trim())?.[1].toLowerCase();
  if (!host) return false;
  const name = /^([a-z0-9-]+)\.convex\.(?:cloud|site)$/.exec(host)?.[1] ?? DEPLOYMENT_DOMAINS[host];
  return name !== undefined && PRODUCTION_DEPLOYMENTS.includes(name);
}

/**
 * What kind of Convex deploy key this is. Preview keys are `preview:<team>:<project>|…`.
 * Production keys are `prod:<deployment>|…`. Development keys are `dev:<deployment>|…`.
 */
export function deployKeyKind(key) {
  const value = (key ?? "").trim();
  if (!value) return null;
  if (value.startsWith("preview:")) return "preview";
  if (value.startsWith("prod:")) return "prod";
  if (value.startsWith("dev:")) return "dev";
  return "unknown";
}

/** The deployment a production or development key names, or null. */
export function namedDeploymentFromKey(key) {
  const match = /^(?:prod|dev):([a-z0-9-]+)\|/i.exec((key ?? "").trim());
  return match ? match[1].toLowerCase() : null;
}

function clerkPublishable(env) {
  return (env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? env.CLERK_PUBLISHABLE_KEY ?? "").trim();
}

/**
 * Why this Preview build must stop before it talks to Convex, or null when it may continue.
 * A Preview with no deploy key is allowed: it builds the site only, as before, and never deploys.
 */
export function previewBuildProblem(env) {
  if ((env.VERCEL_ENV ?? "").trim() !== "preview") return null;

  const key = (env.CONVEX_DEPLOY_KEY ?? "").trim();
  if (key) {
    const kind = deployKeyKind(key);
    if (kind !== "preview") {
      return "CONVEX_DEPLOY_KEY on Preview must be a Convex preview deploy key (preview:…). A production or development key is refused so a preview can never deploy to the live backend or the sandbox.";
    }
  }

  const publishable = clerkPublishable(env);
  if (publishable.startsWith("pk_live_")) {
    return "Preview must use a Clerk development publishable key (pk_test_), never the production key.";
  }
  const secret = (env.CLERK_SECRET_KEY ?? "").trim();
  if (secret.startsWith("sk_live_")) {
    return "Preview must use a Clerk development secret key (sk_test_), never the production key.";
  }
  return null;
}

/**
 * After `npx convex deploy` on Preview, the site must be pointed at a non-production backend that is
 * not the shared sandbox. Returns the reason to refuse, or null.
 */
export function previewBackendProblem(url, isLiveBackend) {
  const address = (url ?? "").trim();
  if (!address) return "Preview deploy finished without NEXT_PUBLIC_CONVEX_URL. The site would have no backend.";
  if (isLiveBackend(address)) return "Preview deploy pointed at the live backend. Refusing to publish.";
  const name = /^https?:\/\/([a-z0-9-]+)\.convex\.(?:cloud|site)/i.exec(address)?.[1]?.toLowerCase();
  if (name && SHARED_WORK_DEPLOYMENTS.includes(name)) {
    return "Preview deploy pointed at the shared sandbox backend. Each preview needs its own Convex preview deployment.";
  }
  if (!/^https:\/\/[a-z0-9-]+\.convex\.cloud\/?$/i.test(address)) {
    return "Preview backend address must be the deployment's own https://<name>.convex.cloud address.";
  }
  return null;
}

/** Production must keep using the live backend's production deploy key. */
export function productionKeyProblem(env) {
  if ((env.VERCEL_ENV ?? "").trim() !== "production") return null;
  const key = (env.CONVEX_DEPLOY_KEY ?? "").trim();
  if (!key) return null;
  const kind = deployKeyKind(key);
  if (kind === "preview" || kind === "dev") {
    return "CONVEX_DEPLOY_KEY on Production must be the live backend's production deploy key, never a preview or development key.";
  }
  const named = namedDeploymentFromKey(key);
  if (named && named !== "stoic-gazelle-731") {
    return "CONVEX_DEPLOY_KEY on Production does not belong to the live backend.";
  }
  return null;
}
