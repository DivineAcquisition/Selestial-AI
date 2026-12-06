/**
 * The presenter demo (docs/presenter/00-architecture.md). True only in a build made for the demo
 * (NEXT_PUBLIC_PRESENTER_DEMO=on). This only decides whether the browser asks the backend about the demo and
 * keeps the demo's pages private and unindexed: whether a backend IS the demo, and who may use it, is decided by
 * the backend alone (convex/lib/presenter/identity.ts). A production build never sets the flag, and setting it
 * against any other backend shows nothing, because that backend answers "off".
 */
export function presenterDemoBuild(env: Record<string, string | undefined> = { NEXT_PUBLIC_PRESENTER_DEMO: process.env.NEXT_PUBLIC_PRESENTER_DEMO }): boolean {
  return env.NEXT_PUBLIC_PRESENTER_DEMO?.trim().toLowerCase() === "on";
}

/** The pages a presenter demo build serves. Everything else (the marketing site, docs) goes to the workspace. */
export const PRESENTER_DEMO_PATHS = ["/app", "/c", "/work", "/apply", "/b", "/n", "/login", "/signup", "/sign-in", "/sign-up", "/auth", "/forgot-password", "/reset-password", "/__clerk", "/api", "/robots.txt"] as const;

export function presenterDemoServes(pathname: string): boolean {
  return PRESENTER_DEMO_PATHS.some((base) => pathname === base || pathname.startsWith(`${base}/`));
}
