/**
 * The build's public settings and the checks that keep one build on one backend. Every value here is compiled into the
 * app and is public; secrets never come through this file (mobile/.env.example).
 */
export type AppEnv = "development" | "preview";

/** Backends this app must never talk to: production by deployment name and by its custom domains. */
export const PRODUCTION_DEPLOYMENTS = ["stoic-gazelle-731"];
export const PRODUCTION_HOSTS = ["api.selestial.io", "app.selestial.io", "selestial.io", "www.selestial.io"];

export type PublicConfig = { appEnv: AppEnv; clerkKey: string; convexUrl: string; webOrigin: string };

export function readConfig(env: Record<string, string | undefined>): PublicConfig {
  const appEnv = env.EXPO_PUBLIC_APP_ENV === "preview" ? "preview" : "development";
  return {
    appEnv,
    clerkKey: (env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "").trim(),
    convexUrl: (env.EXPO_PUBLIC_CONVEX_URL ?? "").trim().replace(/\/+$/, ""),
    webOrigin: (env.EXPO_PUBLIC_WEB_ORIGIN ?? "").trim().replace(/\/+$/, ""),
  };
}

/** The Clerk Frontend API host a publishable key names (pk_test_<base64 of "host$">), or null. */
export function clerkHostOf(publishableKey: string): string | null {
  const match = /^pk_(test|live)_([A-Za-z0-9+/=_-]+)$/.exec(publishableKey);
  if (!match) return null;
  try {
    const decoded = globalThis.atob(match[2].replace(/-/g, "+").replace(/_/g, "/"));
    const host = decoded.replace(/\$$/, "");
    return /^[a-z0-9.-]+$/i.test(host) ? host.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Everything wrong with this build's settings, in words for the tester. Empty when the build may start. */
export function configProblems(config: PublicConfig): string[] {
  const problems: string[] = [];
  if (!config.clerkKey) problems.push("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY is not set.");
  else if (!config.clerkKey.startsWith("pk_test_")) problems.push("The Clerk key must be a development key (pk_test_). This app has no production build.");
  else if (!clerkHostOf(config.clerkKey)) problems.push("The Clerk key is not a valid publishable key.");
  let convexHost: string | null = null;
  try {
    const url = new URL(config.convexUrl);
    convexHost = url.hostname.toLowerCase();
    if (url.protocol !== "https:" && !/^(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(convexHost)) problems.push("EXPO_PUBLIC_CONVEX_URL must use https.");
  } catch {
    problems.push("EXPO_PUBLIC_CONVEX_URL is not set to a Convex deployment URL.");
  }
  if (convexHost && (PRODUCTION_HOSTS.includes(convexHost) || PRODUCTION_DEPLOYMENTS.some((name) => convexHost === `${name}.convex.cloud`))) {
    problems.push("EXPO_PUBLIC_CONVEX_URL points at production. Use the development or sandbox deployment.");
  }
  if (config.webOrigin) {
    try {
      const web = new URL(config.webOrigin);
      if (PRODUCTION_HOSTS.includes(web.hostname.toLowerCase())) problems.push("EXPO_PUBLIC_WEB_ORIGIN points at the production web app. Use the sandbox or a local web app.");
    } catch {
      problems.push("EXPO_PUBLIC_WEB_ORIGIN is not a valid URL.");
    }
  }
  return problems;
}

/**
 * Whether the backend trusts the same Clerk application this build signs in with. The backend lists its accepted
 * issuers (api.mobilePublic.environment); a build with another application's key would sign in and then be refused everywhere.
 */
export function issuerMatches(publishableKey: string, issuers: readonly string[]): boolean {
  const host = clerkHostOf(publishableKey);
  if (!host) return false;
  return issuers.some((issuer) => {
    try {
      return new URL(issuer).hostname.toLowerCase() === host;
    } catch {
      return false;
    }
  });
}

/** Values Metro inlines at build time. Read through process.env.EXPO_PUBLIC_* names only so they are inlined. */
export const CONFIG: PublicConfig = readConfig({
  EXPO_PUBLIC_APP_ENV: process.env.EXPO_PUBLIC_APP_ENV,
  EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY,
  EXPO_PUBLIC_CONVEX_URL: process.env.EXPO_PUBLIC_CONVEX_URL,
  EXPO_PUBLIC_WEB_ORIGIN: process.env.EXPO_PUBLIC_WEB_ORIGIN,
});
